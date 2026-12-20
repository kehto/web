/**
 * Browser binding for the experimental WASM Web projection. The trusted host
 * supplies `prepareWasm` from `@napplet/wasm`. Ordinary HTML hosts need no toolkit or
 * guest worker in their bundle.
 *
 * @module
 */
import type { NappletMessage, NostrEvent } from '@napplet/core';
import type { Runtime } from '@kehto/runtime';
import type { ShellAdapter } from './types.js';
import type { EndpointRegistry, RoutedEndpoint } from './shell-endpoints.js';

/** The subset of the toolkit's verified manifest needed for Kehto admission. */
export interface WasmManifest {
  readonly hash: string;
  readonly publisher: string | null;
  readonly id: string | null;
  readonly required: readonly string[];
  readonly optional: readonly string[];
  readonly surface: 'rgba8' | 'none';
}

/** A toolkit envelope. Operations and payloads keep their owning NAP schemas. */
export type WasmEnvelope = { readonly type: string; readonly [key: string]: unknown };

/** A single interruptible guest, started by the trusted toolkit. */
export interface WasmEndpoint {
  /** Check live exposure, exact encoding and queue room without sending. */
  canDeliver(message: WasmEnvelope): boolean;
  send(message: WasmEnvelope): void;
  close(): void;
}

/** Controls for the guest surface and worker, selected by the host. */
export interface WasmHostOptions {
  readonly canvas?: HTMLCanvasElement;
  readonly workerFactory?: () => Worker;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

/** The toolkit starts the worker only after the bridge approves the domains. */
export interface WasmStartOptions extends WasmHostOptions {
  readonly domains: readonly string[];
  readonly onMessage: (message: WasmEnvelope, endpoint: WasmEndpoint) => void;
  readonly onClose: (error?: Error) => void;
}

/** Verified module waiting for policy admission. */
export interface PreparedWasm {
  readonly manifest: WasmManifest;
  /** Check declared domains and exact encoding before the worker connects. */
  canDeliver(message: WasmEnvelope): boolean;
  start(options: WasmStartOptions): Promise<WasmEndpoint>;
}

/** One verification route, chosen before handing the input to the toolkit. */
export type WasmVerification = { bytes: Uint8Array; manifest: unknown } & (
  | { verifyEvent: (event: unknown) => Promise<boolean> }
  | { trustedLocalHash: string }
);

/** Host-owned inputs for one explicit WASM mount. */
export interface WasmMountOptions extends WasmHostOptions {
  /** Supply `prepareWasm` from the host's trusted `@napplet/wasm` package. */
  readonly prepareWasm: (input: WasmVerification) => Promise<PreparedWasm>;
  readonly bytes: Uint8Array;
  readonly manifest: unknown;
  /** Only for a trusted local bundle. Never derive this from downloaded metadata. */
  readonly trustedLocalHash?: string;
  /** Restrict live, declared domains. Required unless a grant or approval policy is configured. */
  readonly domains?: readonly string[];
  /** A binding failure after admission. The endpoint is already retired. */
  readonly onFailure?: (error: Error) => void;
}

/** An admitted instance, identified by an opaque host key. */
export interface WasmMount {
  readonly windowId: string;
  readonly domains: readonly string[];
  close(): void;
}

/** A trusted peer napplet shipped as part of the shell. Only INC is exposed. */
export interface HostPeerOptions {
  readonly dTag: string;
  /** The trusted peer's lowercase SHA-256 digest. */
  readonly aggregateHash: string;
  readonly signal?: AbortSignal;
}

/** A private host-owned port accepting INC envelopes only. */
export interface HostPeer extends WasmMount {
  readonly port: MessagePort;
}

const DIGEST = /^[0-9a-f]{64}$/;

function wasmIdentity(manifest: WasmManifest, pin: string | undefined) {
  const { publisher, id, hash } = manifest;
  if (!DIGEST.test(hash)) throw new Error('Invalid verified WASM artifact digest');
  if (pin !== undefined) {
    if (pin !== hash || publisher !== null || id !== null) throw new Error('Invalid local WASM identity');
    const target = `wasm:local:${hash}`;
    return {
      dTag: target, aggregateHash: hash,
      permissionPrincipal: { kind: 'development' as const, target, artifactHash: hash },
    };
  }
  if (!publisher || !DIGEST.test(publisher) || !id || !DIGEST.test(id)) throw new Error('Missing signed WASM identity');
  const manifestKey = `wasm:1063:${publisher}:${id}`;
  return {
    dTag: manifestKey, aggregateHash: hash,
    permissionPrincipal: { kind: 'verified' as const, manifestKey, artifactHash: hash },
  };
}

function handle(binding: RoutedEndpoint): WasmMount {
  return Object.freeze({ windowId: binding.windowId, domains: binding.domains, close: binding.close });
}

export async function mountWasm(
  registry: EndpointRegistry, runtime: Runtime, hooks: ShellAdapter, options: WasmMountOptions,
): Promise<WasmMount> {
  const { prepareWasm, bytes, manifest, trustedLocalHash, canvas, workerFactory, timeoutMs, signal, onFailure } = options;
  // A host domain list, a per-identity policy or scoped approvals must opt in.
  const ceiling = options.domains ? [...options.domains]
    : hooks.permissions || hooks.capabilities?.resolveEnvironment ? undefined : [];
  signal?.throwIfAborted();
  registry.assertOpen();
  const prepared = await prepareWasm(trustedLocalHash === undefined
    ? { bytes, manifest, verifyEvent: (event) => hooks.crypto.verifyEvent(structuredClone(event) as NostrEvent) }
    : { bytes, manifest, trustedLocalHash });
  const verified = prepared.manifest;
  if (verified.surface === 'rgba8' && !canvas) throw new Error('A WASM surface needs a host canvas');
  const binding = await registry.admit(runtime, {
    provenance: 'wasm', identity: wasmIdentity(verified, trustedLocalHash),
    required: verified.required, optional: verified.optional, ceiling, signal, onFailure,
    canDeliver: (event) => prepared.canDeliver(event as WasmEnvelope),
  });
  let connected: WasmEndpoint | undefined;
  function connect(guest: WasmEndpoint): void {
    if (connected === guest) return;
    if (connected) {
      guest.close();
      throw new Error('WASM toolkit replaced a live endpoint');
    }
    connected = guest;
    binding.connect({
      canDeliver: (event) => guest.canDeliver(event as WasmEnvelope),
      send: (envelope) => guest.send(envelope as WasmEnvelope),
      close: () => guest.close(),
    });
  }
  try {
    binding.signal.throwIfAborted();
    const guest = await prepared.start({
      domains: binding.domains, canvas, workerFactory, timeoutMs, signal: binding.signal,
      onMessage(message, endpoint) {
        // The toolkit installs its receiver before a guest can send during boot.
        connect(endpoint);
        binding.receive(message);
      },
      onClose: (error) => binding.fail(error ?? new Error('WASM guest closed')),
    });
    connect(guest);
    binding.signal.throwIfAborted();
    return handle(binding);
  } catch (error) {
    binding.close();
    throw error;
  }
}

export async function attachHostPeer(
  registry: EndpointRegistry, runtime: Runtime, options: HostPeerOptions,
): Promise<HostPeer> {
  const { dTag, aggregateHash, signal } = options;
  if (!DIGEST.test(aggregateHash) || !dTag?.trim() || dTag.length > 256 || /[\u0000-\u001f\u007f]/.test(dTag)) {
    throw new Error('A host peer needs a stable name and artifact digest');
  }
  const target = `host-peer:${dTag}`;
  const binding = await registry.admit(runtime, {
    provenance: 'host-peer', required: ['inc'], optional: [], ceiling: ['inc'], signal,
    identity: { dTag: target, aggregateHash, permissionPrincipal: { kind: 'development', target, artifactHash: aggregateHash } },
  });
  try {
    const { port1, port2 } = new MessageChannel();
    binding.connect({
      send: (message) => port1.postMessage(message),
      close() {
        port1.onmessage = null;
        port1.close();
        port2.close();
      },
    });
    port1.onmessage = (event: MessageEvent<NappletMessage>) => binding.receive(event.data);
    port1.addEventListener('close', binding.close);
    port1.addEventListener('messageerror', binding.close);
    return Object.freeze({ ...handle(binding), port: port2 });
  } catch (error) {
    binding.close();
    throw error;
  }
}

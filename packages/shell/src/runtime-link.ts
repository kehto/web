/**
 * Link protocol between the frame host (main thread) and a runtime worker
 * (kehto/web#568, phase 1).
 *
 * The link is one ordered `MessagePort` pair: the `Worker` itself, or a
 * `MessageChannel` in tests. It carries control messages, napplet port
 * handoffs, mirrored host state and calls to APIs that only exist on a
 * `Window`. It never carries NAP envelopes to or from a napplet: those travel
 * only on the napplet's own port, which the worker owns after `bind`.
 *
 * @module
 */

import type { NappletMessage } from '@napplet/core';
import type { Capability, FlowCloseReason, FlowInboundMessage, RuntimeConfigOverrides, ServiceDescriptor } from '@kehto/runtime';
import type { NappletRevocationReason, ShellEnvironment } from './types.js';

/** Where the runtime runs. `'main'` is the in-thread default. */
export type RuntimePlacement = 'main' | 'worker';

/**
 * Where one service runs (kehto/web#568, phase 2). `'runtime'` (default) keeps
 * phase 1 behaviour; `'worker'` runs it in its own dedicated worker.
 */
export type ServicePlacement = 'runtime' | 'worker';

/** One worker-placed service's end of its dedicated link, handed to the runtime worker. */
export interface PlacedServiceLink {
  readonly name: string;
  readonly port: MessagePort;
}

/** Timing policy for a runtime worker. Every value has a hard ceiling. */
export interface RuntimeWorkerPolicy {
  /** How long a call from the worker to a main-thread API may take. Default 60000, ceiling 600000. */
  readonly rpcTimeoutMs: number;
  /** How long the frame host waits for `revoked` before terminating the worker. Default 2000, ceiling 30000. */
  readonly revokeDeadlineMs: number;
  /** Shortest gap between two `activity` reports for nested-context checks. Default 16, ceiling 1000. */
  readonly activityIntervalMs: number;
  /** How long the runtime worker waits for a worker-placed service to start. Default 10000, ceiling 60000. */
  readonly serviceStartTimeoutMs: number;
  /** How long a worker-placed relay service may take to plan one operation. Default 10000, ceiling 120000. */
  readonly servicePlanTimeoutMs: number;
  /**
   * Request reply routes kept per worker-placed service. Past this, the oldest
   * request route is dropped and a late reply for it goes to its window's latest
   * route. Relay executions don't count: each lives until its abort, close or
   * window destroy. Default 4096, ceiling 65536.
   */
  readonly maxPendingServiceRequests: number;
}

/** Default runtime worker timings. */
export const DEFAULT_RUNTIME_WORKER_POLICY: Readonly<RuntimeWorkerPolicy> = Object.freeze({
  rpcTimeoutMs: 60_000,
  revokeDeadlineMs: 2_000,
  activityIntervalMs: 16,
  serviceStartTimeoutMs: 10_000,
  servicePlanTimeoutMs: 10_000,
  maxPendingServiceRequests: 4_096,
});

/** Hard ceilings a host setting can't exceed. */
export const RUNTIME_WORKER_POLICY_CEILINGS: Readonly<RuntimeWorkerPolicy> = Object.freeze({
  rpcTimeoutMs: 600_000,
  revokeDeadlineMs: 30_000,
  activityIntervalMs: 1_000,
  serviceStartTimeoutMs: 60_000,
  servicePlanTimeoutMs: 120_000,
  maxPendingServiceRequests: 65_536,
});

/**
 * Fill in defaults and clamp each value to `[0, ceiling]`. A non-finite value
 * keeps the default.
 *
 * @param policy - Host-supplied overrides
 * @returns The effective policy
 * @example
 * ```ts
 * resolveRuntimeWorkerPolicy({ rpcTimeoutMs: 5_000 }).rpcTimeoutMs; // 5000
 * ```
 */
export function resolveRuntimeWorkerPolicy(policy: Partial<RuntimeWorkerPolicy> = {}): RuntimeWorkerPolicy {
  const pick = (key: keyof RuntimeWorkerPolicy): number => {
    const value = policy[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_RUNTIME_WORKER_POLICY[key];
    return Math.min(Math.max(0, value), RUNTIME_WORKER_POLICY_CEILINGS[key]);
  };
  return Object.freeze({
    rpcTimeoutMs: pick('rpcTimeoutMs'),
    revokeDeadlineMs: pick('revokeDeadlineMs'),
    activityIntervalMs: pick('activityIntervalMs'),
    serviceStartTimeoutMs: pick('serviceStartTimeoutMs'),
    servicePlanTimeoutMs: pick('servicePlanTimeoutMs'),
    // At least one route, or no reply could ever be routed.
    maxPendingServiceRequests: Math.max(1, Math.floor(pick('maxPendingServiceRequests'))),
  });
}

/** Host values the worker reads synchronously. The frame host pushes changes. */
export interface HostSnapshot {
  readonly userPubkey: string | null;
  readonly hasSigner: boolean;
  readonly nappUpdateBehavior: 'auto-grant' | 'banner' | 'silent-reprompt';
  readonly relayConfig: { discovery: string[]; super: string[]; outbox: string[] };
  readonly nip66Suggestions: unknown;
  /** `selectRelayTier([])`: the host's default tier. Filter-specific selection needs a worker relay pool. */
  readonly defaultRelayTier: readonly string[];
  readonly relayPoolAvailable: boolean;
  readonly workerRelayAvailable: boolean;
  readonly workerRelayCount: boolean;
  readonly relayPoolCount: boolean;
  readonly dmAvailable: boolean;
  readonly configOverrides?: RuntimeConfigOverrides;
  readonly aclDefaultPolicy?: 'permissive' | 'restrictive';
  /** Optional observer hooks the host defined, so the worker only reports to hooks that exist. */
  readonly observers: readonly ('onAclCheck' | 'onFirewallEvent' | 'onHashMismatch' | 'getFocusContext')[];
}

/** A host service the worker reaches through a proxy handler. */
export interface ServiceProxyDescriptor {
  readonly name: string;
  readonly descriptor: ServiceDescriptor;
  readonly messageCapabilities?: Readonly<Record<string, Capability | null>>;
  readonly pushCapabilities?: Readonly<Record<string, Capability | null>>;
  /** Optional lifecycle methods the host service implements. */
  readonly hooks: readonly string[];
}

/** Main-thread members that a worker-placed runtime must get from the setup module. */
export interface MainOnlyHooks {
  readonly permissions: boolean;
  readonly legacyFirewall: boolean;
  readonly filterNappletMessage: boolean;
}

/** What the frame host knows about one napplet when it hands the port over. */
export interface BindRegistration {
  readonly registrationId: number;
  readonly origin: string;
  readonly dTag: string;
  readonly aggregateHash: string;
  readonly permissionPrincipal?: unknown;
  readonly environment: ShellEnvironment;
}

/** Messages from the frame host to the runtime worker. */
export type HostToWorker =
  | { t: 'init'; snapshot: HostSnapshot; policy: RuntimeWorkerPolicy; setupModule?: string;
    services: readonly ServiceProxyDescriptor[]; mainOnly: MainOnlyHooks; persisted: ReadonlyArray<readonly [string, string]>;
    placed: readonly PlacedServiceLink[] }
  | { t: 'bind'; windowId: string; port: MessagePort; registration: BindRegistration }
  | { t: 'confirm-bind'; windowId: string; registrationId: number }
  | { t: 'revoke'; windowId: string; reason: NappletRevocationReason }
  | { t: 'state'; patch: Partial<HostSnapshot> }
  | { t: 'focus'; windowId: string; focus: { focused: boolean; msSinceFocusGain?: number } }
  | { t: 'rpc-result'; id: number; ok: boolean; value?: unknown; error?: string }
  | { t: 'stream-item'; id: number; item: unknown }
  | { t: 'stream-end'; id: number; error?: string }
  | { t: 'post'; windowId: string; message: unknown }
  | { t: 'svc-send'; windowId: string; name: string; message: NappletMessage }
  | { t: 'svc-push'; name: string; windowId: string; message: NappletMessage }
  | { t: 'flow'; windowId: string; registrationId: number; message: FlowInboundMessage }
  | { t: 'consent-handler' }
  | { t: 'consent-result'; id: number; allowed: boolean }
  | { t: 'publish'; kind: 'theme' | 'identity'; envelope: NappletMessage }
  | { t: 'inject'; topic: string; payload: unknown }
  | { t: 'release-ok'; windowId: string; ok: boolean }
  | { t: 'stats'; id: number }
  | { t: 'service-failed'; name: string; detail: string }
  | { t: 'media-port'; name: string; port: MessagePort }
  | { t: 'destroy' };

/** Messages from the runtime worker to the frame host. */
export type WorkerToHost =
  | { t: 'ready' }
  | { t: 'bound'; windowId: string; registrationId: number; flowGranted?: boolean; confirm?: boolean }
  | { t: 'flow-fault'; windowId: string; registrationId: number; flowId: string; reason: FlowCloseReason; pullId?: string }
  | { t: 'revoked'; windowId: string }
  | { t: 'revoke-request'; windowId: string; reason: NappletRevocationReason }
  | { t: 'activity'; windowIds: string[] }
  | { t: 'release-check'; windowId: string }
  | { t: 'rpc'; id: number; method: string; args: unknown[]; windowId?: string }
  | { t: 'rpc-cancel'; id: number }
  | { t: 'notify'; method: string; args: unknown[] }
  | { t: 'stream-open'; id: number; method: string; args: unknown[]; windowId?: string }
  | { t: 'stream-close'; id: number }
  | { t: 'svc'; name: string; op: 'message' | 'denied' | 'revoked' | 'destroyed' | 'capability-revoked';
    windowId: string; message?: NappletMessage; reason?: unknown; capability?: Capability | null }
  | { t: 'persist'; seq: number; op: 'set' | 'remove'; key: string; value?: string }
  | { t: 'consent'; id: number; request: Record<string, unknown> }
  | { t: 'stats-result'; id: number; busyMs: number; messages: number; uptimeMs: number }
  | { t: 'fatal'; code: string; detail: string };

/** One end of the link: a `Worker`, a worker's global scope, or a `MessagePort`. */
export interface LinkEndpoint {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  /** `message` carries the link; a `Worker` also reports `error`. */
  addEventListener(type: 'message' | 'error', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message' | 'error', listener: (event: MessageEvent) => void): void;
}

/** localStorage key prefixes the runtime's own persistence uses. Only these are copied into the worker. */
export const PERSISTED_KEY_PREFIXES: readonly string[] = Object.freeze(['napplet', 'napp-state:']);

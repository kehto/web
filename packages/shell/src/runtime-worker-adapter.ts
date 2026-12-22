/**
 * The `ShellAdapter` a runtime worker builds for itself (kehto/web#568).
 *
 * Synchronous hooks read a mirror of host values that the frame host keeps
 * current. Hooks that return a promise, or nothing, become calls over the link.
 * Storage is an in-memory copy whose writes the frame host saves in order.
 *
 * @module
 */

import type { NostrEvent, NostrFilter } from '@napplet/core';
import type { HostSnapshot, WorkerToHost } from './runtime-link.js';
import type { StorageLike } from './hooks-adapter.js';
import type { WorkerRpc } from './runtime-worker-rpc.js';
import type { RelayPoolLike, ShellAdapter, WorkerRelayLike } from './types.js';

/** Mutable host mirror held by the worker. */
export interface HostMirror {
  snapshot: HostSnapshot;
  readonly focus: Map<string, { focused: boolean; msSinceFocusGain?: number }>;
}

/** The mirror before `init` arrives. Nothing reads it: control messages wait for init. */
export const EMPTY_HOST_SNAPSHOT: HostSnapshot = Object.freeze({
  userPubkey: null,
  hasSigner: false,
  nappUpdateBehavior: 'banner',
  relayConfig: { discovery: [], super: [], outbox: [] },
  nip66Suggestions: null,
  defaultRelayTier: [],
  relayPoolAvailable: false,
  workerRelayAvailable: false,
  workerRelayCount: false,
  relayPoolCount: false,
  dmAvailable: false,
  observers: [],
});

/**
 * An in-memory `Storage` copy. Each write is applied at once and then sent to
 * the frame host in write order, so reads in the worker never wait.
 *
 * @param entries - Persisted entries copied at worker start
 * @param post - Sends one write to the frame host
 * @returns The storage copy
 * @example
 * ```ts
 * const storage = createMirroredStorage([['napplet:acl', '[]']], (m) => self.postMessage(m));
 * storage.setItem('napplet:acl', '[["a"]]');
 * ```
 */
export function createMirroredStorage(
  entries: ReadonlyArray<readonly [string, string]>,
  post: (message: WorkerToHost) => void,
): StorageLike {
  const data = new Map<string, string>(entries);
  let seq = 0;
  return {
    get length() { return data.size; },
    key(index: number): string | null { return Array.from(data.keys())[index] ?? null; },
    getItem(key: string): string | null { return data.get(key) ?? null; },
    setItem(key: string, value: string): void {
      data.set(key, value);
      post({ t: 'persist', seq: ++seq, op: 'set', key, value });
    },
    removeItem(key: string): void {
      if (!data.delete(key)) return;
      post({ t: 'persist', seq: ++seq, op: 'remove', key });
    },
  };
}

/** A relay pool whose subscriptions run on the frame host and stream back. */
function createRelayPoolProxy(rpc: WorkerRpc, mirror: HostMirror): RelayPoolLike {
  return {
    subscription(relayUrls: string[], filters: unknown) {
      return {
        subscribe(observer: (item: unknown) => void) {
          const close = rpc.stream('relayPool.subscription', [relayUrls, filters], observer, () => { /* host ended */ });
          return { unsubscribe: close };
        },
      };
    },
    publish(relayUrls: string[], event: unknown) {
      return rpc.call('relayPool.publish', [relayUrls, event]) as Promise<void>;
    },
    request(relayUrls: string[], filters: unknown) {
      return {
        subscribe(observer: { next: (event: unknown) => void; complete: () => void; error: () => void }) {
          const close = rpc.stream('relayPool.request', [relayUrls, filters], observer.next,
            (error) => { if (error) observer.error(); else observer.complete(); });
          return { unsubscribe: close };
        },
      };
    },
    ...(mirror.snapshot.relayPoolCount
      ? { count: (relayUrls: string[], filters: NostrFilter[]) => rpc.call('relayPool.count', [relayUrls, filters]) as Promise<number> }
      : {}),
  };
}

function createWorkerRelayProxy(rpc: WorkerRpc, mirror: HostMirror): WorkerRelayLike {
  return {
    event: (event: NostrEvent) => rpc.call('workerRelay.event', [event]),
    query: (req: unknown) => rpc.call('workerRelay.query', [req]) as Promise<NostrEvent[]>,
    ...(mirror.snapshot.workerRelayCount ? { count: (req: unknown) => rpc.call('workerRelay.count', [req]) as Promise<number> } : {}),
  };
}

const SIGNER_METHODS = ['getPublicKey', 'signEvent', 'getRelays'] as const;
const CIPHER_METHODS = ['encrypt', 'decrypt'] as const;

/** A NIP-07 signer whose every method is a call to the host's signer for that window. */
function createSignerProxy(rpc: WorkerRpc, windowId: string | undefined): Record<string, unknown> {
  const signer: Record<string, unknown> = {};
  for (const method of SIGNER_METHODS) {
    signer[method] = (...args: unknown[]) => rpc.call('signer', [method, args], windowId);
  }
  for (const scheme of ['nip04', 'nip44'] as const) {
    const cipher: Record<string, unknown> = {};
    for (const method of CIPHER_METHODS) {
      cipher[method] = (...args: unknown[]) => rpc.call('signer', [`${scheme}.${method}`, args], windowId);
    }
    signer[scheme] = cipher;
  }
  return signer;
}

/** Report only to the observer hooks the host defined: each report costs a link message. */
function observerHooks(rpc: WorkerRpc, mirror: HostMirror): Partial<ShellAdapter> {
  const has = (name: HostSnapshot['observers'][number]): boolean => mirror.snapshot.observers.includes(name);
  return {
    ...(has('onAclCheck') ? { onAclCheck: (event) => rpc.notify('onAclCheck', [event]) } : {}),
    ...(has('onFirewallEvent') ? { onFirewallEvent: (event) => rpc.notify('onFirewallEvent', [event]) } : {}),
    ...(has('onHashMismatch')
      ? { onHashMismatch: (dTag: string, claimed: string, computed: string) => rpc.notify('onHashMismatch', [dTag, claimed, computed]) }
      : {}),
    // Pushed by the frame host at bind and with every activity batch.
    ...(has('getFocusContext') ? { getFocusContext: (windowId: string) => mirror.focus.get(windowId) ?? { focused: false } } : {}),
  };
}

/**
 * Build the worker's `ShellAdapter`. Services, permissions, the firewall and
 * the message filter are added by the caller.
 *
 * @param rpc - The worker's call client
 * @param mirror - Host values the frame host keeps current
 * @returns A `ShellAdapter` usable with `adaptHooks`
 * @example
 * ```ts
 * const adapter = createWorkerShellAdapter(rpc, mirror);
 * ```
 */
export function createWorkerShellAdapter(rpc: WorkerRpc, mirror: HostMirror): ShellAdapter {
  const scopedTrackers = new Map<string, () => void>();
  return {
    relayPool: {
      getRelayPool: () => (mirror.snapshot.relayPoolAvailable ? createRelayPoolProxy(rpc, mirror) : null),
      // Cleanups are worker functions; the worker keeps them and the host never sees them.
      trackSubscription: (subKey, cleanup) => { scopedTrackers.set(subKey, cleanup); },
      untrackSubscription: (subKey) => { scopedTrackers.delete(subKey); },
      openScopedRelay: (windowId, relayUrl, subId, filters) => {
        rpc.stream('relayPool.openScopedRelay', [windowId, relayUrl, subId, filters], () => { /* posts arrive as `post` */ }, () => { /* closed */ }, windowId);
      },
      closeScopedRelay: (windowId) => rpc.notify('relayPool.closeScopedRelay', [windowId]),
      publishToScopedRelay: (windowId, event) => rpc.call('relayPool.publishToScopedRelay', [windowId, event], windowId) as Promise<boolean>,
      selectRelayTier: () => [...mirror.snapshot.defaultRelayTier],
    },
    relayConfig: {
      addRelay: (tier, url) => rpc.notify('relayConfig.addRelay', [tier, url]),
      removeRelay: (tier, url) => rpc.notify('relayConfig.removeRelay', [tier, url]),
      getRelayConfig: () => structuredClone(mirror.snapshot.relayConfig),
      getNip66Suggestions: () => mirror.snapshot.nip66Suggestions,
    },
    // The runtime never reads the result; the host still gets the request.
    windowManager: { createWindow: (options) => { rpc.notify('windowManager.createWindow', [options]); return null; } },
    auth: {
      getUserPubkey: () => mirror.snapshot.userPubkey,
      getSigner: (windowId) => (mirror.snapshot.hasSigner ? createSignerProxy(rpc, windowId) : null),
    },
    config: { getNappUpdateBehavior: () => mirror.snapshot.nappUpdateBehavior },
    hotkeys: { executeHotkeyFromForward: (event) => rpc.notify('hotkeys.executeHotkeyFromForward', [event]) },
    workerRelay: { getWorkerRelay: () => (mirror.snapshot.workerRelayAvailable ? createWorkerRelayProxy(rpc, mirror) : null) },
    crypto: { verifyEvent: (event) => rpc.call('crypto.verifyEvent', [event]) as Promise<boolean> },
    ...(mirror.snapshot.dmAvailable
      ? { dm: { sendDm: (recipient: string, message: string) => rpc.call('dm.sendDm', [recipient, message]) as ReturnType<NonNullable<ShellAdapter['dm']>['sendDm']> } }
      : {}),
    ...observerHooks(rpc, mirror),
    getConfigOverrides: () => mirror.snapshot.configOverrides ?? {},
    ...(mirror.snapshot.aclDefaultPolicy ? { aclDefaultPolicy: mirror.snapshot.aclDefaultPolicy } : {}),
  };
}

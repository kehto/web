/**
 * hooks-adapter.ts — Converts ShellAdapter (browser-facing) to RuntimeAdapter (environment-agnostic).
 *
 * The adapter bridges the gap between the shell's browser-oriented ShellAdapter interfaces
 * (Window references, localStorage, postMessage) and the runtime's abstract RuntimeAdapter
 * (windowId strings, persistence interfaces, sendToNapplet callbacks).
 */

import type { NostrEvent, NostrFilter } from '@napplet/core';
import { randomUUID } from './random-uuid.js';
import type {
  RuntimeAdapter,
  RelayPoolAdapter,
  CacheAdapter,
  AuthAdapter,
  Signer,
  ConfigAdapter,
  HotkeyAdapter,
  AclPersistence,
  ManifestPersistence,
  StatePersistence,
  CryptoAdapter,
  WindowManagerAdapter,
  RelayConfigAdapter,
  DmAdapter,
  SendToNapplet,
  RelaySubscriptionHandle,
  ShellSecretPersistence,
  GuidPersistence,
} from '@kehto/runtime';

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16);
  }
  return bytes;
}
import type { ShellAdapter } from './types.js';
import type { originRegistry as OriginRegistryType } from './origin-registry.js';
import type { manifestCache as ManifestCacheType } from './manifest-cache.js';
import type { aclStore as AclStoreType } from './acl-store.js';
import type { audioManager as AudioManagerType } from './audio-manager.js';
import type { sessionRegistry as SessionRegistryType } from './session-registry.js';

/**
 * Browser-specific singletons that the adapter bridges to the runtime.
 * These use browser APIs (Window, localStorage, postMessage, CustomEvent)
 * that the runtime cannot access directly.
 */
export interface BrowserDeps {
  /** Port delivery. A runtime worker passes its own port table with the same two methods. */
  originRegistry: Pick<typeof OriginRegistryType, 'postToNapplet' | 'getNappletTarget'>;
  manifestCache: typeof ManifestCacheType;
  aclStore: typeof AclStoreType;
  audioManager: typeof AudioManagerType;
  nappKeyRegistry: typeof SessionRegistryType;
  /**
   * Storage behind the runtime's ACL, manifest, state, secret and GUID persistence.
   * Defaults to `localStorage`. A runtime worker passes an in-memory copy whose
   * writes the frame host saves in order (kehto/web#568).
   */
  storage?: StorageLike;
}

/** The part of the Web Storage API the runtime's persistence uses. */
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

type StorageSource = () => StorageLike;

function createSendToNapplet(originRegistry: BrowserDeps['originRegistry']): SendToNapplet {
  return (windowId, msg) => {
    // NIP-5D: NAP messages travel only over the port bound by napplet.hello.
    // Report a missing port so NAP-INC can close a channel it cannot deliver on.
    return originRegistry.postToNapplet(windowId, msg);
  };
}

function createRelayPoolAdapter(
  shellHooks: ShellAdapter,
  originRegistry: BrowserDeps['originRegistry'],
): RelayPoolAdapter {
  return {
    subscribeToRelays(
      relayUrls: readonly string[],
      filters: NostrFilter[],
      callback: (item: NostrEvent | 'EOSE') => void,
    ): RelaySubscriptionHandle {
      const pool = shellHooks.relayPool.getRelayPool();
      if (!pool) return { unsubscribe() { /* no-op */ } };
      const sub = pool.subscription([...relayUrls], filters).subscribe((item) => {
        callback(item === 'EOSE' ? 'EOSE' : item as NostrEvent);
      });
      return { unsubscribe: () => sub.unsubscribe() };
    },

    publishToRelays(relayUrls: readonly string[], event: NostrEvent): void | Promise<void> {
      const pool = shellHooks.relayPool.getRelayPool();
      if (!pool) return;
      return pool.publish([...relayUrls], event);
    },

    subscribe(
      filters: NostrFilter[],
      callback: (item: NostrEvent | 'EOSE') => void,
      relayUrls?: string[],
    ): RelaySubscriptionHandle {
      const pool = shellHooks.relayPool.getRelayPool();
      if (!pool) return { unsubscribe() { /* no-op */ } };

      const urls = relayUrls ?? shellHooks.relayPool.selectRelayTier(filters);
      const sub = pool.subscription(urls, filters).subscribe((item) => {
        if (item === 'EOSE') callback('EOSE');
        else callback(item as NostrEvent);
      });
      return { unsubscribe: () => sub.unsubscribe() };
    },

    publish(event: NostrEvent): void | Promise<void> {
      const pool = shellHooks.relayPool.getRelayPool();
      if (!pool) return;
      const relayUrls = shellHooks.relayPool.selectRelayTier([]);
      return pool.publish(relayUrls, event);
    },

    selectRelayTier(filters: NostrFilter[]): string[] {
      return shellHooks.relayPool.selectRelayTier(filters);
    },

    trackSubscription(subKey: string, cleanup: () => void): void {
      shellHooks.relayPool.trackSubscription(subKey, cleanup);
    },

    untrackSubscription(subKey: string): void {
      shellHooks.relayPool.untrackSubscription(subKey);
    },

    openScopedRelay(
      windowId: string,
      relayUrl: string,
      subId: string,
      filters: NostrFilter[],
      _sendFn: SendToNapplet,
    ): void {
      const target = originRegistry.getNappletTarget(windowId);
      if (target) shellHooks.relayPool.openScopedRelay(windowId, relayUrl, subId, filters, target);
    },

    closeScopedRelay(windowId: string): void {
      shellHooks.relayPool.closeScopedRelay(windowId);
    },

    publishToScopedRelay(windowId: string, event: NostrEvent): boolean | Promise<boolean> {
      return shellHooks.relayPool.publishToScopedRelay(windowId, event);
    },

    isAvailable(): boolean {
      return shellHooks.relayPool.getRelayPool() !== null;
    },
  };
}

function createCacheAdapter(shellHooks: ShellAdapter): CacheAdapter {
  return {
    async query(filters: NostrFilter[]): Promise<NostrEvent[]> {
      const workerRelay = shellHooks.workerRelay.getWorkerRelay();
      if (!workerRelay) return [];
      const subId = randomUUID();
      return workerRelay.query(['REQ', subId, ...filters]);
    },

    store(event: NostrEvent): void {
      const workerRelay = shellHooks.workerRelay.getWorkerRelay();
      if (!workerRelay) return;
      try { workerRelay.event(event)?.catch?.(() => { /* best-effort */ }); } catch { /* best-effort */ }
    },

    isAvailable(): boolean {
      return shellHooks.workerRelay.getWorkerRelay() !== null;
    },
  };
}

function createAuthAdapter(shellHooks: ShellAdapter): AuthAdapter {
  return {
    getUserPubkey(): string | null {
      return shellHooks.auth.getUserPubkey();
    },
    getSigner(windowId?: string): Signer | null {
      return shellHooks.auth.getSigner(windowId);
    },
  };
}

function createConfigAdapter(shellHooks: ShellAdapter): ConfigAdapter {
  return {
    getNappUpdateBehavior(): 'auto-grant' | 'banner' | 'silent-reprompt' {
      return shellHooks.config.getNappUpdateBehavior();
    },
  };
}

function createHotkeyAdapter(shellHooks: ShellAdapter): HotkeyAdapter {
  return {
    executeHotkeyFromForward(event): void {
      shellHooks.hotkeys.executeHotkeyFromForward(event);
    },
  };
}

function createCryptoAdapter(shellHooks: ShellAdapter): CryptoAdapter {
  return {
    async verifyEvent(event: NostrEvent): Promise<boolean> {
      return shellHooks.crypto.verifyEvent(event);
    },
    randomUUID(): string {
      return randomUUID();
    },
    randomBytes(length: number): Uint8Array {
      const bytes = new Uint8Array(length);
      crypto.getRandomValues(bytes);
      return bytes;
    },
  };
}

function createAclPersistence(store: StorageSource): AclPersistence {
  return {
    persist(data: string): void {
      store().setItem('napplet:acl', data);
    },
    load(): string | null {
      try { return store().getItem('napplet:acl'); } catch { return null; }
    },
  };
}

function createManifestPersistence(store: StorageSource): ManifestPersistence {
  return {
    persist(data: string): void {
      try { store().setItem('napplet:manifest-cache', data); } catch { /* best-effort */ }
    },
    load(): string | null {
      try { return store().getItem('napplet:manifest-cache'); } catch { return null; }
    },
  };
}

function createStatePersistence(store: StorageSource): StatePersistence {
  return {
    get(scopedKey: string): string | null {
      try { return store().getItem(scopedKey); } catch { return null; }
    },
    set(scopedKey: string, value: string): boolean {
      try { store().setItem(scopedKey, value); return true; } catch { return false; }
    },
    remove(scopedKey: string): void {
      try { store().removeItem(scopedKey); } catch { /* best-effort */ }
    },
    clear(prefix: string): void {
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < store().length; i++) {
          const key = store().key(i);
          if (key?.startsWith(prefix)) keysToRemove.push(key);
        }
        for (const key of keysToRemove) store().removeItem(key);
      } catch { /* best-effort */ }
    },
    keys(prefix: string): string[] {
      try {
        const result: string[] = [];
        for (let i = 0; i < store().length; i++) {
          const key = store().key(i);
          if (key?.startsWith(prefix)) result.push(key);
        }
        return result;
      } catch { return []; }
    },
    calculateBytes(prefix: string, excludeKey?: string): number {
      try {
        let total = 0;
        for (let i = 0; i < store().length; i++) {
          const key = store().key(i);
          if (!key?.startsWith(prefix)) continue;
          if (excludeKey && key === excludeKey) continue;
          const value = store().getItem(key) ?? '';
          total += new TextEncoder().encode(key + value).length;
        }
        return total;
      } catch { return 0; }
    },
  };
}

function createWindowManagerAdapter(shellHooks: ShellAdapter): WindowManagerAdapter {
  return {
    createWindow(options): string | null {
      return shellHooks.windowManager.createWindow(options);
    },
  };
}

function createRelayConfigAdapter(shellHooks: ShellAdapter): RelayConfigAdapter {
  return {
    addRelay(tier: string, url: string): void {
      shellHooks.relayConfig.addRelay(tier, url);
    },
    removeRelay(tier: string, url: string): void {
      shellHooks.relayConfig.removeRelay(tier, url);
    },
    getRelayConfig(): { discovery: string[]; super: string[]; outbox: string[] } {
      return shellHooks.relayConfig.getRelayConfig();
    },
    getNip66Suggestions(): unknown {
      return shellHooks.relayConfig.getNip66Suggestions();
    },
  };
}

function createShellSecretPersistence(store: StorageSource): ShellSecretPersistence {
  return {
    get(): Uint8Array | null {
      try {
        const hex = store().getItem('napplet-shell-secret');
        if (!hex) return null;
        return hexToBytes(hex);
      } catch { return null; }
    },
    set(secret: Uint8Array): void {
      try {
        store().setItem('napplet-shell-secret', bytesToHex(secret));
      } catch { /* localStorage unavailable */ }
    },
  };
}

function createGuidPersistence(store: StorageSource): GuidPersistence {
  return {
    get(windowId: string): string | null {
      try {
        return store().getItem(`napplet-guid:${windowId}`);
      } catch { return null; }
    },
    set(windowId: string, guid: string): void {
      try {
        store().setItem(`napplet-guid:${windowId}`, guid);
      } catch { /* localStorage unavailable */ }
    },
    remove(windowId: string): void {
      try {
        store().removeItem(`napplet-guid:${windowId}`);
      } catch { /* localStorage unavailable */ }
    },
  };
}

function createDmAdapter(shellHooks: ShellAdapter): DmAdapter | undefined {
  return shellHooks.dm
    ? {
        sendDm(recipientPubkey: string, message: string) {
          return shellHooks.dm!.sendDm(recipientPubkey, message);
        },
      }
    : undefined;
}

/**
 * Convert ShellAdapter (browser-facing) into RuntimeAdapter (environment-agnostic).
 *
 * The adapter is the single translation layer between browser APIs and the
 * runtime's abstract interfaces. It:
 * - Converts Window references to windowId strings via originRegistry
 * - Wraps localStorage-backed singletons into persistence interfaces
 * - Translates relay pool API shapes (Observable → callback)
 *
 * @param shellHooks - The browser-oriented ShellAdapter provided by the host app
 * @param deps - Browser-specific singletons (originRegistry, aclStore, etc.)
 * @returns RuntimeAdapter suitable for createRuntime()
 *
 * @example
 * ```ts
 * const runtimeHooks = adaptHooks(shellHooks, {
 *   originRegistry, manifestCache, aclStore, audioManager, nappKeyRegistry,
 * });
 * const runtime = createRuntime(runtimeHooks);
 * ```
 */
export function adaptHooks(shellHooks: ShellAdapter, deps: BrowserDeps): RuntimeAdapter {
  const { originRegistry } = deps;
  const store: StorageSource = () => deps.storage ?? localStorage;

  return {
    permissions: shellHooks.permissions,
    sendToNapplet: createSendToNapplet(originRegistry),
    relayPool: createRelayPoolAdapter(shellHooks, originRegistry),
    cache: createCacheAdapter(shellHooks),
    auth: createAuthAdapter(shellHooks),
    config: createConfigAdapter(shellHooks),
    hotkeys: createHotkeyAdapter(shellHooks),
    crypto: createCryptoAdapter(shellHooks),
    aclPersistence: createAclPersistence(store),
    manifestPersistence: createManifestPersistence(store),
    statePersistence: createStatePersistence(store),
    windowManager: createWindowManagerAdapter(shellHooks),
    relayConfig: createRelayConfigAdapter(shellHooks),
    dm: createDmAdapter(shellHooks),
    shellSecretPersistence: createShellSecretPersistence(store),
    guidPersistence: createGuidPersistence(store),
    onAclCheck: shellHooks.onAclCheck,
    legacyFirewall: shellHooks.legacyFirewall,
    onFirewallEvent: shellHooks.onFirewallEvent,
    getFocusContext: shellHooks.getFocusContext,
    onHashMismatch: shellHooks.onHashMismatch,
    services: shellHooks.services,
    getConfigOverrides: shellHooks.getConfigOverrides,
    aclDefaultPolicy: shellHooks.aclDefaultPolicy,
  };
}

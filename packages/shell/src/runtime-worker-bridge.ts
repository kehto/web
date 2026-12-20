/**
 * `ShellBridge` for worker placement (kehto/web#568, phase 1).
 *
 * @module
 */

import type { ConsentRequest } from '@kehto/runtime';
import type { NappletMessage } from '@napplet/core';
import type { Theme } from '@napplet/nap/theme/types';
import { mainOnlyHooks, type PlacedServices, type RuntimeWorkerOptions } from './runtime-worker-host.js';
import { createWorkerTransport } from './runtime-worker-transport.js';
import type { ShellBridge } from './shell-bridge.js';
import type { ShellAdapter } from './types.js';

/** Warning id when the host's `onNappletMessage` can't run because the runtime is in a worker. */
export const RUNTIME_WORKER_OBSERVER_WARNING_ID = 'KEHTO_RUNTIME_WORKER_OBSERVER_IGNORED';

let observerWarned = false;

/**
 * Check what worker placement can't do with this adapter. Policy hooks fail
 * closed; the observation hook only warns.
 */
function assertWorkerPlaceable(hooks: ShellAdapter, options: RuntimeWorkerOptions): void {
  const mainOnly = mainOnlyHooks(hooks);
  const missing = Object.entries(mainOnly).filter(([, present]) => present).map(([name]) => name);
  if (missing.length > 0 && !options.setupModule) {
    throw new Error(`[KEHTO_RUNTIME_WORKER_UNSUPPORTED_HOOK] runtimePlacement 'worker' can't call ShellAdapter ${missing.join(', ')} on the main thread. Supply ${missing.length > 1 ? 'them' : 'it'} from runtimeWorker.setupModule, or use runtimePlacement 'main'.`);
  }
  if (hooks.onNappletMessage && !options.setupModule && !observerWarned) {
    observerWarned = true;
    console.warn(`[${RUNTIME_WORKER_OBSERVER_WARNING_ID}] ShellAdapter.onNappletMessage is not called in runtimePlacement 'worker': envelopes reach the worker, not the main thread. Export onNappletMessage from runtimeWorker.setupModule instead. Warned once per page.`);
  }
}

/**
 * Create a bridge whose runtime runs in a worker.
 *
 * @param hooks - The host adapter
 * @param options - Worker placement options
 * @returns The bridge
 * @example
 * ```ts
 * const bridge = createShellBridge(hooks, { experimental: { runtimePlacement: 'worker' } });
 * ```
 */
export function createWorkerShellBridge(hooks: ShellAdapter, options: RuntimeWorkerOptions, placed?: PlacedServices): ShellBridge {
  assertWorkerPlaceable(hooks, options);
  const transport = createWorkerTransport(hooks, options, placed);
  const { host } = transport;

  return {
    async mountWasm() {
      throw new Error("[KEHTO_WASM_REQUIRES_MAIN] mountWasm requires runtimePlacement 'main'");
    },
    async attachHostPeer() {
      throw new Error("[KEHTO_WASM_REQUIRES_MAIN] attachHostPeer requires runtimePlacement 'main'");
    },
    handleMessage: transport.handleMessage,
    injectEvent(topic: string, payload: unknown): void {
      host.post({ t: 'inject', topic, payload });
    },
    destroy(): void {
      transport.destroy();
    },
    registerConsentHandler(handler: (request: ConsentRequest) => void): void {
      host.registerConsentHandler(handler);
    },
    publishTheme(theme: Theme): void {
      host.post({ t: 'publish', kind: 'theme', envelope: { type: 'theme.changed', theme } as NappletMessage });
    },
    publishIdentityChanged(pubkey: string): void {
      host.syncHostState();
      host.post({ t: 'publish', kind: 'identity', envelope: { type: 'identity.changed', pubkey } as NappletMessage });
    },
    observeFrame: transport.observeFrame,
    revokeNapplet: transport.revokeNapplet,
    releaseDeferred: transport.releaseDeferred,
    get runtime(): never {
      throw new Error('[KEHTO_RUNTIME_IN_WORKER] bridge.runtime is unavailable in runtimePlacement \'worker\': the runtime runs in the runtime worker. Use the bridge methods, or runtimeWorker.setupModule for worker-side access.');
    },
    runtimePlacement: 'worker',
    syncHostState: () => host.syncHostState(),
    getRuntimeWorkerStats: () => host.stats(),
    getServiceWorkerStats: () => host.serviceStats(),
    attachMediaPort: (target, name, port) => host.attachMediaPort(target, name, port),
  };
}

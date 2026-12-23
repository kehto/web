/**
 * The host's runtime worker setup module (kehto/web#568).
 *
 * A host function can't cross into a worker, so a host that places the runtime
 * in a worker names an ES module the worker imports. It exports
 * `setupRuntimeWorker(context)`, which returns the worker-native parts:
 * services that run in the worker, the permission adapter, the legacy firewall,
 * and the message filter and observer. Without a module, worker placement runs
 * with no filter, and host services are reached through proxies.
 *
 * @module
 */

import type { LegacyFirewallAdapter, PermissionAdapter, ServiceRegistry } from '@kehto/runtime';
import type { NappletMessage } from '@napplet/core';
import type { RuntimeWorkerPolicy } from './runtime-link.js';
import type { NappletMessageDecision, ShellAdapter } from './types.js';

/** What the worker hands the setup module. */
export interface RuntimeWorkerSetupContext {
  /**
   * Call a function the host registered in `runtimeWorker.hostFunctions`, on
   * the main thread. Rejects on the host's error or after `rpcTimeoutMs`.
   */
  callHost(name: string, ...args: unknown[]): Promise<unknown>;
  /** Call a host function without waiting for a result. */
  notifyHost(name: string, ...args: unknown[]): void;
  /** Dispatch a window's deferred envelopes after the frame host re-checks the frame. */
  releaseDeferred(windowId: string): Promise<number>;
  /** The effective timing policy. */
  readonly policy: RuntimeWorkerPolicy;
  /** A port the host handed over with `bridge.attachMediaPort('runtime', name, port)`, such as an `AudioWorkletNode.port`. */
  mediaPort(name: string): MessagePort | undefined;
  /** Called for every media port handed over, including ones that arrived earlier. Returns an unsubscribe. */
  onMediaPort(listener: (name: string, port: MessagePort) => void): () => void;
}

/** The worker-native parts a setup module returns. Every member is optional. */
export interface RuntimeWorkerSetup {
  /** Run after the worker owns a verified port and its immutable environment. */
  readonly onNappletBound?: ShellAdapter['onNappletBound'];
  /** Services that run in the worker. They win over a host service of the same name. */
  readonly services?: ServiceRegistry;
  /** Required in worker placement when the host's `ShellAdapter` has `permissions`. */
  readonly permissions?: PermissionAdapter;
  /** Required in worker placement when the host's `ShellAdapter` has `legacyFirewall`. */
  readonly legacyFirewall?: LegacyFirewallAdapter;
  /** Worker-side `filterNappletMessage`. Required when the host's `ShellAdapter` has one. */
  readonly filterNappletMessage?: (windowId: string, message: NappletMessage) => NappletMessageDecision;
  /** Worker-side `onNappletMessage`: every inbound envelope. */
  readonly onNappletMessage?: (windowId: string, message: NappletMessage) => void;
  /** Every envelope the worker posts to a napplet port. Observability only. */
  readonly onSendToNapplet?: (windowId: string, message: NappletMessage) => void;
}

/** The export a setup module provides. */
export type RuntimeWorkerSetupFunction = (context: RuntimeWorkerSetupContext) => RuntimeWorkerSetup | Promise<RuntimeWorkerSetup>;

/**
 * Import the host's setup module and run it. No module means an empty setup.
 *
 * @param url - The module URL from `runtimeWorker.setupModule`
 * @param context - What the module receives
 * @returns The worker-native parts
 * @example
 * ```ts
 * const setup = await loadRuntimeWorkerSetup('/runtime-setup.js', context);
 * ```
 */
export async function loadRuntimeWorkerSetup(url: string | undefined, context: RuntimeWorkerSetupContext): Promise<RuntimeWorkerSetup> {
  if (!url) return {};
  const module = await import(/* @vite-ignore */ url) as { setupRuntimeWorker?: RuntimeWorkerSetupFunction };
  if (typeof module.setupRuntimeWorker !== 'function') {
    throw new Error(`runtime worker setup module ${url} does not export setupRuntimeWorker`);
  }
  return await module.setupRuntimeWorker(context);
}

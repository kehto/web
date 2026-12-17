/**
 * Link protocol for services in their own workers (kehto/web#568, phase 2).
 *
 * Each worker-placed service has one dedicated, ordered `MessageChannel`
 * between the runtime worker and the service worker. The runtime worker owns
 * the napplet ports, so every reply leaves through it. Requests, relay plans,
 * relay executions and lifecycle calls share that one channel, so they arrive
 * in the order the runtime issued them.
 *
 * The main thread starts each service worker, makes the channel, and keeps a
 * control link (the `Worker` itself) for setup, host calls, stats and failure.
 *
 * @module
 */

import type { Capability, RelayOperationPlan, ServiceDescriptor } from '@kehto/runtime';
import type { NappletMessage } from '@napplet/core';
import type { RuntimeWorkerPolicy } from './runtime-link.js';

/** Runtime worker → service worker, on the dedicated link. */
export type RuntimeToService =
  | { t: 'message'; id: number; windowId: string; message: NappletMessage }
  | { t: 'denied'; id: number; windowId: string; message: NappletMessage; reason: unknown }
  | { t: 'revoked'; windowId: string }
  | { t: 'capability-revoked'; windowId: string; capability: Capability | null }
  | { t: 'destroyed'; windowId: string }
  | { t: 'plan'; id: number; windowId: string; message: NappletMessage }
  | { t: 'exec'; id: number; windowId: string; message: NappletMessage; plan: RelayOperationPlan }
  | { t: 'abort'; id: number }
  | { t: 'window'; windowId: string; dTag: string | null };

/** What a service worker reports once its service is ready. */
export interface PlacedServiceDescription {
  readonly descriptor: ServiceDescriptor;
  readonly messageCapabilities?: Readonly<Record<string, Capability | null>>;
  readonly pushCapabilities?: Readonly<Record<string, Capability | null>>;
  /** Optional lifecycle methods the service implements. */
  readonly hooks: readonly string[];
  /** The service plans and executes relay operations (`RelayPlanningServiceHandler`). */
  readonly relayPlanning: boolean;
}

/** Service worker → runtime worker, on the dedicated link. */
export type ServiceToRuntime =
  | { t: 'ready'; service: PlacedServiceDescription }
  | { t: 'reply'; id: number; windowId: string; message: NappletMessage }
  | { t: 'plan-result'; id: number; ok: boolean; plan?: RelayOperationPlan; error?: string }
  | { t: 'push'; windowId: string; message: NappletMessage }
  | { t: 'failed'; detail: string };

/** Main thread → service worker, on its control link. */
export type HostToService =
  | { t: 'init'; name: string; module?: string; policy: RuntimeWorkerPolicy; link: MessagePort }
  | { t: 'rpc-result'; id: number; ok: boolean; value?: unknown; error?: string }
  | { t: 'media-port'; name: string; port: MessagePort }
  | { t: 'stats'; id: number };

/** Service worker → main thread, on its control link. */
export type ServiceToHost =
  | { t: 'rpc'; id: number; method: string; args: unknown[] }
  | { t: 'rpc-cancel'; id: number }
  | { t: 'notify'; method: string; args: unknown[] }
  | { t: 'stats-result'; id: number; busyMs: number; messages: number; uptimeMs: number }
  | { t: 'fatal'; code: string; detail: string };

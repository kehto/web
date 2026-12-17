/**
 * Forwarding service for a service in its own worker (kehto/web#568, phase 2).
 *
 * Runs in the runtime worker. The runtime routes to it like any service; it
 * passes `(windowId, message)` to the service worker over a dedicated ordered
 * link and delivers the replies through the runtime's own `send` callbacks, on
 * napplet ports the runtime worker owns. Lifecycle calls travel on the same
 * link, so a revoke the runtime issues after a request reaches the service
 * after that request.
 *
 * Every request gets its own reply route, keyed by a correlation id: one
 * window can hold several relay subscriptions, each gated on its own entry.
 *
 * A relay service also plans through the link (`planRelayOperationAsync`), so
 * filter-specific relay selection runs next to the pool that owns the sockets.
 * If the service worker fails, open relay operations end with `relay service
 * unavailable`, never with a denial (NAP-RELAY napplet/naps#2 @ 9f30b35: every
 * request gets a result or lifecycle message).
 *
 * @module
 */

import {
  RELAY_SERVICE_UNAVAILABLE,
  type RelayOperationPlan,
  type RelayPlanningServiceHandler,
  type ServiceHandler,
  type ServiceRuntimeContext,
} from '@kehto/runtime';
import type { NappletMessage } from '@napplet/core';
import type { RuntimeWorkerPolicy } from './runtime-link.js';
import type { PlacedServiceDescription, RuntimeToService, ServiceToRuntime } from './runtime-service-link.js';

/** Warning id when a worker-placed service drops reply routes past `maxPendingServiceRequests`. */
export const SERVICE_ROUTES_EVICTED_WARNING_ID = 'KEHTO_SERVICE_WORKER_ROUTES_EVICTED';
/** Warning id when a message reaches a worker-placed service whose worker failed. */
export const SERVICE_WORKER_FAILED_WARNING_ID = 'KEHTO_SERVICE_WORKER_FAILED';

/** A worker-placed service, as the runtime worker sees it. */
export interface ForwardedService {
  readonly name: string;
  /** Register this with the runtime under `name`. A relay service also has `planRelayOperationAsync`. */
  readonly handler: ServiceHandler & Partial<RelayPlanningServiceHandler>;
  /** Tell the service worker a window was bound (`dTag`) or is gone (`null`). */
  window(windowId: string, dTag: string | null): void;
  /** End every open request: the service worker failed. Idempotent. */
  fail(detail: string): void;
}

interface Route {
  readonly windowId: string;
  readonly send: (message: NappletMessage) => void;
  /** A relay execution: what to end if the worker fails. */
  readonly exec?: NappletMessage;
}

interface PendingPlan {
  readonly resolve: (plan: RelayOperationPlan) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout> | undefined;
}

/**
 * The lifecycle message that ends one relay execution with `reason`.
 *
 * @param message - The forwarded execution
 * @param reason - Transport reason, never a denial
 * @returns `relay.closed` for a subscribe, a failed `*.result` for a publish, or null
 * @example
 * ```ts
 * relayExecutionFailure({ type: 'relay.subscribe', subId: 's1' } as NappletMessage, 'relay service unavailable');
 * ```
 */
export function relayExecutionFailure(message: NappletMessage, reason: string): NappletMessage | null {
  const m = message as NappletMessage & { subId?: unknown; id?: unknown };
  if (message.type === 'relay.subscribe' && typeof m.subId === 'string') {
    return { type: 'relay.closed', subId: m.subId, reason } as NappletMessage;
  }
  if (message.type === 'relay.publish' || message.type === 'relay.publishEncrypted') {
    return { type: `${message.type}.result`, id: typeof m.id === 'string' ? m.id : '', ok: false, error: reason } as NappletMessage;
  }
  return null;
}

const warned = new Set<string>();
function warnOnce(id: string, text: string): void {
  if (warned.has(id)) return;
  warned.add(id);
  console.warn(`[${id}] ${text} Warned once per page.`);
}

function waitForReady(port: MessagePort, name: string, timeoutMs: number): Promise<PlacedServiceDescription> {
  return new Promise((resolve, reject) => {
    const timer = timeoutMs > 0
      ? setTimeout(() => finish(new Error(`service ${name} did not start within ${timeoutMs} ms`)), timeoutMs)
      : undefined;
    function finish(outcome: Error | PlacedServiceDescription): void {
      clearTimeout(timer);
      port.onmessage = null;
      if (outcome instanceof Error) reject(outcome);
      else resolve(outcome);
    }
    port.onmessage = (event: MessageEvent) => {
      const message = event.data as ServiceToRuntime;
      if (message.t === 'ready') finish(message.service);
      else if (message.t === 'failed') finish(new Error(`service ${name} failed to start: ${message.detail}`));
    };
  });
}

/**
 * Wait for a worker-placed service to start, then build its forwarding service.
 * Rejects when the service worker fails to start or misses `serviceStartTimeoutMs`.
 *
 * @param name - The service name
 * @param port - The runtime worker's end of the dedicated link
 * @param policy - The effective timing policy
 * @returns The forwarding service
 * @example
 * ```ts
 * const relay = await connectPlacedService('relay', init.placed[0].port, init.policy);
 * services.relay = relay.handler;
 * ```
 */
export async function connectPlacedService(name: string, port: MessagePort, policy: RuntimeWorkerPolicy): Promise<ForwardedService> {
  const description = await waitForReady(port, name, policy.serviceStartTimeoutMs);
  return createForwardedService(name, port, policy, description);
}

function createForwardedService(
  name: string,
  port: MessagePort,
  policy: RuntimeWorkerPolicy,
  description: PlacedServiceDescription,
): ForwardedService {
  const post = (message: RuntimeToService): void => port.postMessage(message);
  const routes = new Map<number, Route>();
  /**
   * Request routes (not relay executions) in `routes`. Only these count against
   * `maxPendingServiceRequests`: an execution lives until its abort, close or
   * window destroy, so evicting it would drop a live subscription's events.
   */
  let requests = 0;
  /** Each window's latest route: where a reply whose route was dropped still goes. */
  const latest = new Map<string, (message: NappletMessage) => void>();
  const plans = new Map<number, PendingPlan>();
  let nextId = 0;
  let failure: string | null = null;
  let context: ServiceRuntimeContext | undefined;

  /** `fallback`: also make this the window's latest route (not for executions or cleanup calls). */
  function route(windowId: string, send: (message: NappletMessage) => void, exec?: NappletMessage, fallback = !exec): number {
    const id = ++nextId;
    routes.set(id, { windowId, send, ...(exec ? { exec } : {}) });
    if (!exec) requests += 1;
    if (fallback) latest.set(windowId, send);
    if (requests > policy.maxPendingServiceRequests) {
      for (const [key, entry] of routes) {
        if (entry.exec) continue;
        routes.delete(key);
        requests -= 1;
        break;
      }
      warnOnce(SERVICE_ROUTES_EVICTED_WARNING_ID, `Service ${name} has more than maxPendingServiceRequests (${policy.maxPendingServiceRequests}) reply routes; the oldest now replies through its window's latest route.`);
    }
    return id;
  }

  function dropWindow(windowId: string): void {
    for (const [id, entry] of routes) {
      if (entry.windowId !== windowId) continue;
      routes.delete(id);
      if (!entry.exec) requests -= 1;
    }
    latest.delete(windowId);
  }

  function endExecution(id: number, entry: Route): void {
    routes.delete(id);
    const reply = entry.exec && relayExecutionFailure(entry.exec, RELAY_SERVICE_UNAVAILABLE);
    if (reply) entry.send(reply);
  }

  function settlePlan(id: number, outcome: RelayOperationPlan | Error): void {
    const pending = plans.get(id);
    if (!pending) return;
    plans.delete(id);
    clearTimeout(pending.timer);
    if (outcome instanceof Error) pending.reject(outcome);
    else pending.resolve(outcome);
  }

  function fail(detail: string): void {
    if (failure !== null) return;
    failure = detail;
    port.onmessage = null;
    for (const [id, entry] of Array.from(routes)) {
      if (entry.exec) endExecution(id, entry);
    }
    routes.clear();
    requests = 0;
    latest.clear();
    for (const id of Array.from(plans.keys())) settlePlan(id, new Error(RELAY_SERVICE_UNAVAILABLE));
  }

  port.onmessage = (event: MessageEvent) => {
    const message = event.data as ServiceToRuntime;
    switch (message.t) {
      case 'reply': {
        const entry = routes.get(message.id);
        if (entry && entry.windowId !== message.windowId) return;
        (entry?.send ?? latest.get(message.windowId))?.(message.message);
        return;
      }
      case 'plan-result':
        settlePlan(message.id, message.ok && message.plan ? message.plan : new Error(message.error ?? RELAY_SERVICE_UNAVAILABLE));
        return;
      // Checked here, where the ACL lives.
      case 'push': context?.sendToEligibleNapplet(message.windowId, message.message); return;
      case 'failed': fail(message.detail); return;
      default:
    }
  };

  const has = (hook: string): boolean => description.hooks.includes(hook);
  const handler: ServiceHandler & Partial<RelayPlanningServiceHandler> = {
    descriptor: description.descriptor,
    ...(description.messageCapabilities ? { messageCapabilities: description.messageCapabilities } : {}),
    ...(description.pushCapabilities ? { pushCapabilities: description.pushCapabilities } : {}),
    onRegistered(registered) { context = registered; },
    onUnregistered() { context = undefined; },
    handleMessage(windowId, message, send) {
      if (failure !== null) {
        warnOnce(SERVICE_WORKER_FAILED_WARNING_ID, `Service ${name} runs in a worker that failed (${failure}); its messages are not handled.`);
        return;
      }
      const closing = message.type === 'relay.close';
      if (closing) {
        const subId = (message as { subId?: unknown }).subId;
        for (const [id, entry] of routes) {
          if (entry.windowId === windowId && (entry.exec as { subId?: unknown } | undefined)?.subId === subId) routes.delete(id);
        }
      }
      // The runtime closes backends with a no-op send; it must not become the window's fallback route.
      post({ t: 'message', id: route(windowId, send, undefined, !closing), windowId, message });
    },
    onWindowDestroyed(windowId) {
      dropWindow(windowId);
      if (failure === null && has('onWindowDestroyed')) post({ t: 'destroyed', windowId });
    },
  };
  if (has('onPermissionDenied')) {
    handler.onPermissionDenied = (windowId, message, reason, send) => {
      if (failure === null) post({ t: 'denied', id: route(windowId, send), windowId, message, reason });
    };
  }
  if (has('onPermissionRevoked')) {
    handler.onPermissionRevoked = (windowId) => { if (failure === null) post({ t: 'revoked', windowId }); };
  }
  if (has('onCapabilityRevoked')) {
    handler.onCapabilityRevoked = (windowId, capability) => {
      if (failure === null) post({ t: 'capability-revoked', windowId, capability });
    };
  }
  if (description.relayPlanning) {
    handler.planRelayOperation = () => {
      throw new Error(`[KEHTO_RELAY_PLAN_ASYNC] relay service ${name} runs in its own worker; use planRelayOperationAsync`);
    };
    handler.planRelayOperationAsync = (windowId, message) => new Promise<RelayOperationPlan>((resolve, reject) => {
      if (failure !== null) {
        reject(new Error(RELAY_SERVICE_UNAVAILABLE));
        return;
      }
      const id = ++nextId;
      const limit = policy.servicePlanTimeoutMs;
      const timer = limit > 0 ? setTimeout(() => settlePlan(id, new Error(RELAY_SERVICE_UNAVAILABLE)), limit) : undefined;
      plans.set(id, { resolve, reject, timer });
      post({ t: 'plan', id, windowId, message });
    });
    handler.executeRelayOperation = (windowId, message, plan, signal, send) => {
      if (signal.aborted) return;
      if (failure !== null) {
        const reply = relayExecutionFailure(message, RELAY_SERVICE_UNAVAILABLE);
        if (reply) send(reply);
        return;
      }
      const id = route(windowId, send, message);
      post({ t: 'exec', id, windowId, message, plan });
      signal.addEventListener('abort', () => {
        if (routes.delete(id) && failure === null) post({ t: 'abort', id });
      }, { once: true });
    };
  }

  return {
    name,
    handler,
    window(windowId, dTag) {
      if (failure === null) post({ t: 'window', windowId, dTag });
    },
    fail,
  };
}

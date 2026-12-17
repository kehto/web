/**
 * Service worker core: runs one service in its own dedicated worker
 * (kehto/web#568, phase 2). "Service worker" here means a dedicated `Worker`
 * that hosts a Kehto service, not a browser `ServiceWorker`.
 *
 * The main thread starts the worker and sends `init` with this service's end
 * of its dedicated link to the runtime worker. The core loads the service from
 * the host's module (or from the setup function a bundled worker passes in),
 * reports it ready, and then serves the runtime worker's requests, relay plans,
 * relay executions and lifecycle calls in the order they arrive.
 *
 * The service's runtime context is a copy: `resolveDTag` and `listWindowIds`
 * read windows the runtime worker reported, `sendToEligibleNapplet` is checked
 * again in the runtime worker where the ACL lives, and `hasCapability` can't be
 * answered here, so it returns `false` (fail closed) and warns once.
 * `authorizeOperation` is not offered.
 *
 * @module
 */

import { isRelayPlanningServiceHandler, type RelayOperationPlan, type ServiceHandler, type ServiceRuntimeContext } from '@kehto/runtime';
import type { NappletMessage } from '@napplet/core';
import { DEFAULT_RUNTIME_WORKER_POLICY, type HostToWorker, type LinkEndpoint, type RuntimeWorkerPolicy } from './runtime-link.js';
import { relayExecutionFailure } from './runtime-service-forward.js';
import type { HostToService, RuntimeToService, ServiceToHost, ServiceToRuntime } from './runtime-service-link.js';
import { createWorkerRpc } from './runtime-worker-rpc.js';

/** Warning id when a worker-placed service asks `hasCapability`, which only the runtime worker can answer. */
export const SERVICE_WORKER_CAPABILITY_WARNING_ID = 'KEHTO_SERVICE_WORKER_CAPABILITY_UNAVAILABLE';

/** What a service worker's setup function receives. */
export interface ServiceWorkerSetupContext {
  /** The service name from `servicePlacement`. */
  readonly name: string;
  /** The effective timing policy. */
  readonly policy: RuntimeWorkerPolicy;
  /** Call a function from `runtimeWorker.hostFunctions` on the main thread. Rejects on the host's error or after `rpcTimeoutMs`. */
  callHost(name: string, ...args: unknown[]): Promise<unknown>;
  /** Call a host function without waiting for a result. */
  notifyHost(name: string, ...args: unknown[]): void;
  /** A port the host handed over with `bridge.attachMediaPort(serviceName, name, port)`, such as an `AudioWorkletNode.port`. */
  mediaPort(name: string): MessagePort | undefined;
  /** Called for every media port handed over, including ones that arrived earlier. Returns an unsubscribe. */
  onMediaPort(listener: (name: string, port: MessagePort) => void): () => void;
}

/** What a service worker's setup function returns. */
export interface ServiceWorkerSetup {
  /** The service. A relay service implements `planRelayOperation` and `executeRelayOperation`. */
  readonly service: ServiceHandler;
}

/** The export a service module provides: `export function setupServiceWorker(context)`. */
export type ServiceWorkerSetupFunction = (context: ServiceWorkerSetupContext) => ServiceWorkerSetup | Promise<ServiceWorkerSetup>;

/** Statistics a service worker keeps about itself. */
interface ServiceWorkerState {
  busyMs: number;
  messages: number;
  readonly startedAt: number;
}

const LIFECYCLE_HOOKS = ['onPermissionDenied', 'onPermissionRevoked', 'onCapabilityRevoked', 'onWindowDestroyed'] as const;

async function loadSetup(module: string | undefined, setup: ServiceWorkerSetupFunction | undefined): Promise<ServiceWorkerSetupFunction> {
  if (setup) return setup;
  if (!module) throw new Error('no service module: pass serviceWorkers[name].module, or start the worker with a setup function');
  const loaded = await import(/* @vite-ignore */ module) as { setupServiceWorker?: ServiceWorkerSetupFunction };
  if (typeof loaded.setupServiceWorker !== 'function') throw new Error(`service module ${module} does not export setupServiceWorker`);
  return loaded.setupServiceWorker;
}

function serveLink(link: MessagePort, service: ServiceHandler, state: ServiceWorkerState): void {
  const post = (message: ServiceToRuntime): void => link.postMessage(message);
  const windows = new Map<string, string>();
  const executions = new Map<number, { controller: AbortController; windowId: string }>();
  let capabilityWarned = false;
  const reply = (id: number, windowId: string) => (message: NappletMessage): void => {
    post({ t: 'reply', id, windowId, message });
  };

  const context: ServiceRuntimeContext = {
    resolveDTag: (windowId) => windows.get(windowId),
    listWindowIds: () => Object.freeze(Array.from(windows.keys())),
    hasCapability: () => {
      if (!capabilityWarned) {
        capabilityWarned = true;
        console.warn(`[${SERVICE_WORKER_CAPABILITY_WARNING_ID}] Service ${service.descriptor.name} runs in its own worker, where the ACL isn't available; hasCapability returns false. Deliveries are still checked in the runtime worker. Warned once per service worker.`);
      }
      return false;
    },
    sendToEligibleNapplet: (windowId, message) => {
      if (!windows.has(windowId)) return false;
      post({ t: 'push', windowId, message });
      return true;
    },
  };

  function execute(message: Extract<RuntimeToService, { t: 'exec' }>): void {
    if (!isRelayPlanningServiceHandler(service)) return;
    const controller = new AbortController();
    executions.set(message.id, { controller, windowId: message.windowId });
    try {
      service.executeRelayOperation(message.windowId, message.message, message.plan, controller.signal, reply(message.id, message.windowId));
    } catch {
      const failure = relayExecutionFailure(message.message, 'relay service failed');
      if (failure) reply(message.id, message.windowId)(failure);
    }
  }

  function plan(message: Extract<RuntimeToService, { t: 'plan' }>): void {
    try {
      if (!isRelayPlanningServiceHandler(service)) throw new Error('not a relay planning service');
      const planned: RelayOperationPlan = service.planRelayOperation(message.windowId, message.message);
      post({ t: 'plan-result', id: message.id, ok: true, plan: { operation: planned.operation, relayUrls: [...planned.relayUrls], localOnly: planned.localOnly } });
    } catch (error) {
      post({ t: 'plan-result', id: message.id, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }

  function handle(message: RuntimeToService): void {
    switch (message.t) {
      case 'message': service.handleMessage(message.windowId, message.message, reply(message.id, message.windowId)); return;
      case 'denied': service.onPermissionDenied?.(message.windowId, message.message, message.reason as never, reply(message.id, message.windowId)); return;
      case 'revoked': service.onPermissionRevoked?.(message.windowId); return;
      case 'capability-revoked': service.onCapabilityRevoked?.(message.windowId, message.capability); return;
      case 'destroyed':
        for (const [id, entry] of executions) {
          if (entry.windowId !== message.windowId) continue;
          executions.delete(id);
          entry.controller.abort();
        }
        service.onWindowDestroyed?.(message.windowId);
        return;
      case 'plan': plan(message); return;
      case 'exec': execute(message); return;
      case 'abort': executions.get(message.id)?.controller.abort(); executions.delete(message.id); return;
      case 'window':
        if (message.dTag === null) windows.delete(message.windowId);
        else windows.set(message.windowId, message.dTag);
        return;
      default:
    }
  }

  link.onmessage = (event: MessageEvent) => {
    const started = performance.now();
    state.messages += 1;
    try {
      handle(event.data as RuntimeToService);
    } catch (error) {
      // A throwing service call fails that call only; the worker keeps serving.
      console.warn(`[KEHTO_SERVICE_WORKER_CALL_FAILED] ${service.descriptor.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
    state.busyMs += performance.now() - started;
  };
  service.onRegistered?.(context);
  post({
    t: 'ready',
    service: {
      descriptor: structuredClone(service.descriptor),
      ...(service.messageCapabilities ? { messageCapabilities: { ...service.messageCapabilities } } : {}),
      ...(service.pushCapabilities ? { pushCapabilities: { ...service.pushCapabilities } } : {}),
      hooks: LIFECYCLE_HOOKS.filter((hook) => typeof service[hook] === 'function'),
      relayPlanning: isRelayPlanningServiceHandler(service),
    },
  });
}

/**
 * Run a worker-placed service on the worker's control link. Use it in your own
 * bundled worker with a setup function, or let `@kehto/shell/service-worker.js`
 * import `serviceWorkers[name].module`.
 *
 * @param control - The worker's global scope (see {@link dedicatedWorkerScope}), or a `MessagePort` in tests
 * @param setup - The service's setup function; without it the worker imports the module named in `init`
 * @returns Stops listening on the control link
 * @example
 * ```ts
 * // relay-service-worker.ts, bundled by the host
 * import { dedicatedWorkerScope, startServiceWorker } from '@kehto/shell';
 * import { createRelayPoolService } from '@kehto/services';
 * startServiceWorker(dedicatedWorkerScope(), () => ({ service: createRelayPoolService(poolOptions) }));
 * ```
 */
export function startServiceWorker(control: LinkEndpoint, setup?: ServiceWorkerSetupFunction): () => void {
  const post = (message: ServiceToHost): void => control.postMessage(message);
  const state: ServiceWorkerState = { busyMs: 0, messages: 0, startedAt: performance.now() };
  let policy: RuntimeWorkerPolicy = DEFAULT_RUNTIME_WORKER_POLICY;
  // Call and notify messages share their shape with the runtime worker's link.
  const rpc = createWorkerRpc((message) => control.postMessage(message), () => policy.rpcTimeoutMs);
  const mediaPorts = new Map<string, MessagePort>();
  const mediaListeners = new Set<(name: string, port: MessagePort) => void>();
  let queue: Promise<void> = Promise.resolve();

  async function initialize(init: Extract<HostToService, { t: 'init' }>): Promise<void> {
    policy = init.policy;
    try {
      const setupFunction = await loadSetup(init.module, setup);
      const { service } = await setupFunction({
        name: init.name,
        policy,
        callHost: (name, ...args) => rpc.call(`host:${name}`, args),
        notifyHost: (name, ...args) => rpc.notify(`host:${name}`, args),
        mediaPort: (name) => mediaPorts.get(name),
        onMediaPort(listener) {
          mediaListeners.add(listener);
          for (const [name, port] of mediaPorts) listener(name, port);
          return () => { mediaListeners.delete(listener); };
        },
      });
      if (!service || typeof service.handleMessage !== 'function' || !service.descriptor) {
        throw new Error('setupServiceWorker did not return { service } with a ServiceHandler');
      }
      serveLink(init.link, service, state);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      init.link.postMessage({ t: 'failed', detail } satisfies ServiceToRuntime);
      post({ t: 'fatal', code: 'KEHTO_SERVICE_WORKER_FAILED', detail });
    }
  }

  function onMessage(event: MessageEvent): void {
    const message = event.data as HostToService;
    // Host call results never wait behind init: the setup function may await one.
    if (message.t === 'rpc-result') {
      rpc.receive(message satisfies HostToWorker);
      return;
    }
    if (message.t === 'stats') {
      post({ t: 'stats-result', id: message.id, busyMs: state.busyMs, messages: state.messages, uptimeMs: performance.now() - state.startedAt });
      return;
    }
    if (message.t === 'media-port') {
      mediaPorts.set(message.name, message.port);
      for (const listener of mediaListeners) listener(message.name, message.port);
      return;
    }
    queue = queue.then(() => initialize(message));
  }

  control.addEventListener('message', onMessage);
  (control as { start?: () => void }).start?.();
  return () => control.removeEventListener('message', onMessage);
}

/**
 * The dedicated worker's global scope as a link endpoint, for a worker script
 * that calls {@link startServiceWorker} or `startRuntimeWorker` itself.
 *
 * @returns The worker end of the control link
 * @example
 * ```ts
 * startServiceWorker(dedicatedWorkerScope(), setupRelay);
 * ```
 */
export function dedicatedWorkerScope(): LinkEndpoint {
  return {
    postMessage: (message, transfer) => self.postMessage(message, { transfer: transfer ?? [] }),
    addEventListener: (type, listener) => self.addEventListener(type, listener as EventListener),
    removeEventListener: (type, listener) => self.removeEventListener(type, listener as EventListener),
  };
}

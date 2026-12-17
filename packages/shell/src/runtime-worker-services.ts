/**
 * Proxy service handlers for host services that stay on the main thread while
 * the runtime runs in a worker (kehto/web#568).
 *
 * The runtime in the worker routes to a proxy, which forwards
 * `(windowId, message)` over the link. The host service replies through the
 * link, and the worker delivers on the napplet port it owns. Lifecycle calls
 * (`onPermissionDenied`, `onPermissionRevoked`, `onCapabilityRevoked`,
 * `onWindowDestroyed`) are forwarded in order on the same link.
 *
 * @module
 */

import type { NappletMessage } from '@napplet/core';
import type { ServiceHandler, ServiceRegistry, ServiceRuntimeContext } from '@kehto/runtime';
import type { ServiceProxyDescriptor, WorkerToHost } from './runtime-link.js';

/** Reply routes the worker keeps for proxied services. */
export interface ServiceSends {
  /** The runtime's `send` callback for the latest request per service and window. */
  readonly sends: Map<string, (message: NappletMessage) => void>;
  /** The runtime context each proxy was registered with. */
  readonly contexts: Map<string, ServiceRuntimeContext>;
  reply(name: string, windowId: string, message: NappletMessage): void;
  push(name: string, windowId: string, message: NappletMessage): void;
}

function sendKey(name: string, windowId: string): string {
  return `${name}\u0000${windowId}`;
}

function createServiceProxy(
  proxy: ServiceProxyDescriptor,
  post: (message: WorkerToHost) => void,
  routes: ServiceSends,
): ServiceHandler {
  const { name } = proxy;
  const has = (hook: string): boolean => proxy.hooks.includes(hook);
  const handler: ServiceHandler = {
    descriptor: proxy.descriptor,
    ...(proxy.messageCapabilities ? { messageCapabilities: proxy.messageCapabilities } : {}),
    ...(proxy.pushCapabilities ? { pushCapabilities: proxy.pushCapabilities } : {}),
    onRegistered(context) {
      routes.contexts.set(name, context);
    },
    onUnregistered() {
      routes.contexts.delete(name);
    },
    handleMessage(windowId, message, send) {
      routes.sends.set(sendKey(name, windowId), send);
      post({ t: 'svc', name, op: 'message', windowId, message });
    },
    onWindowDestroyed(windowId) {
      routes.sends.delete(sendKey(name, windowId));
      if (has('onWindowDestroyed')) post({ t: 'svc', name, op: 'destroyed', windowId });
    },
  };
  if (has('onPermissionDenied')) {
    handler.onPermissionDenied = (windowId, message, reason, send) => {
      routes.sends.set(sendKey(name, windowId), send);
      post({ t: 'svc', name, op: 'denied', windowId, message, reason });
    };
  }
  if (has('onPermissionRevoked')) {
    handler.onPermissionRevoked = (windowId) => post({ t: 'svc', name, op: 'revoked', windowId });
  }
  if (has('onCapabilityRevoked')) {
    handler.onCapabilityRevoked = (windowId, capability) => post({ t: 'svc', name, op: 'capability-revoked', windowId, capability });
  }
  return handler;
}

/**
 * Build a proxy handler for each host service.
 *
 * @param proxies - The host services' cloneable descriptions
 * @param post - Sends one message to the frame host
 * @param routes - Where the proxies keep reply routes
 * @returns A service registry for the worker's runtime
 * @example
 * ```ts
 * const services = createServiceProxies(init.services, post, routes);
 * ```
 */
export function createServiceProxies(
  proxies: readonly ServiceProxyDescriptor[],
  post: (message: WorkerToHost) => void,
  routes: ServiceSends,
): ServiceRegistry {
  const registry: ServiceRegistry = {};
  for (const proxy of proxies) registry[proxy.name] = createServiceProxy(proxy, post, routes);
  return registry;
}

import type { FlowTransport } from '@kehto/runtime';
import type { ShellAdapter, ShellEnvironment } from './types.js';

// Notify before closing even when the host directly replaces an origin entry.
const closing = new WeakMap<MessagePort, () => void>();

export function watchFlowPort(port: MessagePort, revoke: () => void): void {
  closing.set(port, revoke);
}

export function retireFlowPort(port: MessagePort): void {
  const close = closing.get(port);
  closing.delete(port);
  try { close?.(); }
  catch {
    // A third-party service's teardown cannot keep a retiring private port alive.
  }
}

/** Capture once. No global port lookup or payload conversion on each interval. */
export function flowPort(port: MessagePort, isCurrent: () => boolean): FlowTransport {
  return {
    supportsTransfer: true,
    isCurrent,
    post(message, transfer) {
      if (transfer?.length) port.postMessage(message, [...transfer]);
      else port.postMessage(message);
    },
  };
}

/** A host callback cannot interrupt binding or mutate a worker's environment. */
export function notifyBound(
  hooks: Pick<ShellAdapter, 'onNappletBound'>, windowId: string, environment: ShellEnvironment,
): void {
  if (!hooks.onNappletBound) return;
  const snapshot = Object.freeze({
    capabilities: Object.freeze({ domains: Object.freeze([...environment.capabilities.domains]) }),
    services: Object.freeze([...environment.services]),
  });
  try { hooks.onNappletBound(windowId, snapshot); }
  catch {
    // Observability must not invalidate an authenticated port or create another hello.
  }
}

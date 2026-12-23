import type { ServiceRuntimeContext } from '../service-types.js';
import { FlowBudget, MAX_CREDITS, MAX_FLOWS } from './budget.js';
import { Processor } from './processor.js';
import type { FlowObserver, FlowOpenOptions, FlowService, FlowServiceOptions, FlowTarget, HostFlowHandle } from './types.js';

interface Session {
  readonly active: Map<string, Processor>;
  readonly budget: FlowBudget;
}

// A fresh identifier even when the host replaces its service on a live runtime.
let nextFlow = 0n;

function valid(offer: FlowOpenOptions): boolean {
  return typeof offer.format === 'string' && offer.format.length > 0 && offer.format.length <= 4096
    && Number.isSafeInteger(offer.ticksPerSecond) && offer.ticksPerSecond > 0
    && Number.isSafeInteger(offer.capacity) && offer.capacity > 0 && offer.capacity <= MAX_CREDITS;
}

/**
 * Create the opt-in NAP-FLOW host controller. Keep the service in the host
 * and pass it to exactly one runtime under `services.flow`.
 * @param options - Optional narrower open policy.
 * @returns A registration-bound flow service. There are no flows until open.
 * @example
 * ```ts
 * const flow = createFlowService();
 * const runtime = createRuntime({ ...hooks, services: { flow } });
 * ```
 */
export function createFlowService(options: FlowServiceOptions = {}): FlowService {
  const sessions = new Map<string, Session>();
  const retiring = new Set<string>();
  let context: ServiceRuntimeContext | undefined;

  function revoke(windowId: string): void {
    const session = sessions.get(windowId);
    if (!session) return;
    sessions.delete(windowId);
    retiring.add(windowId);
    try {
      for (const processor of session.active.values()) processor.close('revoked');
    } finally {
      retiring.delete(windowId);
    }
  }

  function open(windowId: string, offer: FlowOpenOptions, observer: FlowObserver): HostFlowHandle | null {
    if (!context || retiring.has(windowId) || !offer || typeof observer?.onResult !== 'function'
      || typeof observer.onClosed !== 'function') return null;
    const { format, ticksPerSecond, capacity } = offer;
    const spec = Object.freeze({ format, ticksPerSecond, capacity });
    if (!valid(spec)) return null;
    let target: FlowTarget | null | undefined;
    try {
      target = context.bindFlowTarget?.(windowId);
      if (!target || !target.isAllowed()) return null;
      if (options.authorize && options.authorize(windowId, spec) !== true) return null;
      // A host policy callback may synchronously replace a grant or a frame.
      if (!target.isCurrent() || !target.isAllowed()) return null;
    } catch {
      return null;
    }
    const session = sessions.get(windowId) ?? { active: new Map<string, Processor>(), budget: new FlowBudget() };
    if (session.active.size >= MAX_FLOWS) return null;
    const flowId = (++nextFlow).toString(36);
    let disconnect: (() => void) | undefined;
    const release = () => {
      disconnect?.();
      session.active.delete(flowId);
      // The window's signal budget survives closing and reopening a processor.
    };
    const processor = new Processor({ ...spec, flowId }, observer, target, session.budget, release);
    sessions.set(windowId, session);
    session.active.set(flowId, processor);
    disconnect = target.onFault?.(flowId, (reason, pullId) => processor.fault(reason, pullId));
    if (processor.open()) return processor.handle;
    release();
    return null;
  }

  return {
    descriptor: { name: 'flow', version: '0.1.0' },
    open,
    onRegistered(value) {
      if (context) throw new Error('Create a separate flow service per runtime');
      context = value;
    },
    onUnregistered() {
      context = undefined;
      for (const windowId of sessions.keys()) revoke(windowId);
    },
    handleMessage(windowId, message) {
      const flowId = (message as { flowId?: unknown }).flowId;
      if (typeof flowId === 'string') sessions.get(windowId)?.active.get(flowId)?.receive(message);
    },
    onWindowDestroyed: revoke,
    onPermissionRevoked: revoke,
    onCapabilityRevoked(windowId, capability) {
      if (capability === null) revoke(windowId);
    },
  };
}

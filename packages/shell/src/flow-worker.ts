import { inspectFlowPayload, type FlowCloseReason, type FlowInboundMessage, type FlowTarget } from '@kehto/runtime';
import type { NappletMessage } from '@napplet/core';

type Forward = (envelope: NappletMessage, transfer?: ArrayBuffer[]) => void;
type Fault = (flowId: string, reason: FlowCloseReason) => void;

/**
 * Only used when the retained host controller and the private port are on
 * opposite sides of a runtime worker link. The worker owns each intermediate
 * snapshot and transfers all backing stores to the sole remaining recipient.
 * Mirror ids alone to ignore stale output before traversing its payload.
 */
export class FlowWorker {
  private readonly pending = new Map<string, Set<string>>();

  constructor(private readonly target: FlowTarget, private readonly fault: Fault) {}

  private end(flowId: string, reason: FlowCloseReason): void {
    this.pending.delete(flowId);
    this.fault(flowId, reason);
  }

  private move(flowId: string, payload: unknown, send: (buffers?: ArrayBuffer[]) => void): void {
    const verdict = inspectFlowPayload(payload, undefined, (_size, buffers) => {
      send(buffers ? Array.from(buffers) : undefined);
    });
    if (verdict !== 'ok') this.end(flowId, verdict);
  }

  toProcessor(message: FlowInboundMessage): void {
    const { type, flowId } = message;
    if (!this.target.isCurrent()) return;
    if (type !== 'flow.closed' && !this.target.isAllowed()) {
      this.end(flowId, 'revoked');
      return;
    }
    const send = (transfer?: ArrayBuffer[]) => {
      if (this.target.post(message, transfer) === false) this.end(flowId, 'failed');
    };
    try {
      if (type === 'flow.opened') this.pending.set(flowId, new Set());
      if (type === 'flow.closed') this.pending.delete(flowId);
      if (type === 'flow.pull') this.pending.get(flowId)?.add(message.id);
      if (type === 'flow.cancel') this.pending.get(flowId)?.delete(message.pullId);
      if ('payload' in message) this.move(flowId, message.payload, send);
      else send();
    } catch {
      this.end(flowId, 'failed');
    }
  }

  toController(envelope: NappletMessage, send: Forward): void {
    const message = envelope as { type: string; flowId?: unknown; id?: unknown; error?: unknown; payload?: unknown };
    const { type, flowId, id } = message;
    if (typeof flowId !== 'string' || !this.target.isCurrent()) return;
    const pending = this.pending.get(flowId);
    if (!pending) return;
    if (!this.target.isAllowed()) {
      this.end(flowId, 'revoked');
      return;
    }
    try {
      // Only the defined fields cross the hop. In particular a processor
      // cannot attach an extra transferable, route or service operation.
      if (type === 'flow.close') {
        this.pending.delete(flowId);
        send({ type, flowId } as NappletMessage);
        return;
      }
      if (type === 'flow.pull.result') {
        if (typeof id !== 'string' || !id) return this.end(flowId, 'invalid');
        if (!pending.delete(id)) return;
        if (Object.hasOwn(message, 'error')) {
          if (Object.hasOwn(message, 'payload') || typeof message.error !== 'string') return this.end(flowId, 'invalid');
          if (message.error.length > 65_536) return this.end(flowId, 'overloaded');
          send({ type, flowId, id, error: message.error } as NappletMessage);
          return;
        }
      } else if (type !== 'flow.signal') {
        if (type === 'flow.pull' || type === 'flow.opened' || type === 'flow.cancel' || type === 'flow.closed') {
          this.end(flowId, 'invalid');
        }
        return;
      }
      const payload = message.payload;
      const data = type === 'flow.signal' ? { type, flowId, payload } : { type, flowId, id, payload };
      this.move(flowId, payload, stores => send(data as NappletMessage, stores));
    } catch {
      this.end(flowId, 'failed');
    }
  }
}

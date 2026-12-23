import type { FlowBudget } from './budget.js';
import type {
  FlowCancelReason, FlowCloseReason, FlowDescriptor, FlowInboundMessage, FlowObserver,
  FlowResult, FlowTarget, FlowTransferOptions, FlowValue, HostFlowHandle,
} from './types.js';
import { inspectFlowPayload } from './upstream/payload.js';

const reasons = new Set<FlowCloseReason>(['closed', 'revoked', 'invalid', 'failed', 'overloaded']);
const MAX_ERROR_LENGTH = 65_536;

/** Snapshot an explicit list once. A host-supplied iterator cannot change it after validation. */
function transfers(options?: FlowTransferOptions): ArrayBuffer[] | undefined {
  const list = options?.transfer;
  if (list === undefined) return undefined;
  if (!Array.isArray(list) || list.length > 65_536) throw new TypeError('Invalid flow transfer list');
  const result: ArrayBuffer[] = [];
  for (let index = 0, length = list.length; index < length; index++) result.push(list[index]);
  return result;
}

interface Incoming {
  type: string;
  id?: unknown;
  payload?: unknown;
  error?: unknown;
}

/** State for one flow, bounded by its descriptor's credits and the registration budget. */
export class Processor {
  readonly handle: HostFlowHandle;
  private readonly pending = new Map<string, number>();
  private serial = 0;
  private ended = false;

  constructor(
    descriptor: Required<FlowDescriptor>,
    private readonly observer: FlowObserver,
    private readonly target: FlowTarget,
    private readonly budget: FlowBudget,
    private readonly release: () => void,
  ) {
    const pending = this.pending;
    this.handle = Object.freeze({
      ...descriptor,
      get outstanding() { return pending.size; },
      pull: this.pull.bind(this),
      cancel: this.cancel.bind(this),
      signal: this.signal.bind(this),
      close: this.close.bind(this),
    });
  }

  open(): boolean {
    const { flowId, format, capacity, ticksPerSecond } = this.handle;
    return this.post({ type: 'flow.opened', flowId, format, capacity, ticksPerSecond });
  }

  private live(): boolean {
    if (this.ended) return false;
    try {
      if (this.target.isCurrent() && this.target.isAllowed()) return true;
      this.close('revoked');
    } catch {
      this.close('failed');
    }
    return false;
  }

  /** A cancelled pull can cross a worker's rejection of the same reply. */
  fault(reason: FlowCloseReason, pullId?: string): void {
    if (pullId === undefined || this.pending.has(pullId)) this.close(reason);
  }

  private post(message: FlowInboundMessage, transfer?: readonly ArrayBuffer[]): boolean {
    try {
      if (this.target.post(message, transfer) !== false) return true;
    } catch {
      // A transport failure retires accepted work, including any previous pulls.
    }
    if (message.type !== 'flow.opened') this.close('failed');
    return false;
  }

  private charge(payload: unknown, transfer?: readonly ArrayBuffer[]): number {
    let bytes = -1;
    const verdict = inspectFlowPayload(payload, transfer, size => { bytes = size; });
    if (verdict === 'invalid') throw new TypeError('Invalid flow payload or transfer');
    return bytes;
  }

  private pull(start: number, length: number, payload: FlowValue, options?: FlowTransferOptions): string | null {
    if (!this.live() || this.pending.size >= this.handle.capacity
      || !Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(length)
      || length <= 0 || !Number.isSafeInteger(start + length)) return null;
    const transfer = transfers(options);
    const bytes = this.charge(payload, transfer);
    if (bytes < 0 || this.ended || this.pending.size >= this.handle.capacity || !this.budget.reserve(bytes)) return null;
    const id = (++this.serial).toString(36);
    this.pending.set(id, bytes);
    return this.post({ type: 'flow.pull', flowId: this.handle.flowId, id, start, length, payload }, transfer) ? id : null;
  }

  private retire(id: string): void {
    this.budget.release(this.pending.get(id)!);
    this.pending.delete(id);
  }

  private cancel(id: string, reason: FlowCancelReason = 'cancelled'): boolean {
    if (!this.live() || !this.pending.has(id) || (reason !== 'cancelled' && reason !== 'expired')) return false;
    this.retire(id);
    return this.post({ type: 'flow.cancel', flowId: this.handle.flowId, pullId: id, reason });
  }

  private signal(payload: FlowValue, options?: FlowTransferOptions): boolean {
    if (!this.live()) return false;
    const transfer = transfers(options);
    const bytes = this.charge(payload, transfer);
    return bytes >= 0 && !this.ended && this.budget.outgoing.take(bytes)
      && this.post({ type: 'flow.signal', flowId: this.handle.flowId, payload }, transfer);
  }

  receive(message: Incoming): void {
    if (!this.live()) return;
    try {
      switch (message.type) {
        case 'flow.pull.result': this.result(message); return;
        case 'flow.signal': this.control(message); return;
        case 'flow.close': this.close(); return;
        case 'flow.opened':
        case 'flow.pull':
        case 'flow.cancel':
        case 'flow.closed': this.close('invalid'); return;
        // NIP-5D ignores unknown message types, even with a known flow id.
      }
    } catch {
      this.close('failed');
    }
  }

  private result(message: Incoming): void {
    const { id } = message;
    if (typeof id !== 'string' || !id) { this.close('invalid'); return; }
    // A cancellation or a first reply wins before we inspect any output.
    if (!this.pending.has(id)) return;
    const error = Object.hasOwn(message, 'error');
    if (error === Object.hasOwn(message, 'payload')) { this.close('invalid'); return; }
    let result: FlowResult;
    if (error) {
      if (typeof message.error !== 'string' || !message.error) { this.close('invalid'); return; }
      if (message.error.length > MAX_ERROR_LENGTH) { this.close('overloaded'); return; }
      result = { id, error: message.error };
    } else {
      const verdict = inspectFlowPayload(message.payload);
      if (verdict !== 'ok') { this.close(verdict); return; }
      result = { id, payload: message.payload as FlowValue };
    }
    this.retire(id);
    this.observer.onResult(result);
  }

  private control(message: Incoming): void {
    if (!Object.hasOwn(message, 'payload')) { this.close('invalid'); return; }
    let bytes = 0;
    const verdict = inspectFlowPayload(message.payload, undefined, size => { bytes = size; });
    if (verdict !== 'ok') { this.close(verdict); return; }
    if (!this.budget.incoming.take(bytes)) { this.close('overloaded'); return; }
    if (!this.observer.onSignal) { this.close('failed'); return; }
    this.observer.onSignal(message.payload as FlowValue);
  }

  close(reason: FlowCloseReason = 'closed'): boolean {
    if (this.ended || !reasons.has(reason)) return false;
    this.ended = true;
    for (const bytes of this.pending.values()) this.budget.release(bytes);
    this.pending.clear();
    this.release();
    try {
      if (this.target.isCurrent()) this.target.post({ type: 'flow.closed', flowId: this.handle.flowId, reason });
    } catch {
      // No retry on a lost port. The local consumer still receives closure.
    }
    try { this.observer.onClosed(reason); }
    catch {
      // One consumer's terminal notification cannot prevent sibling cleanup.
    }
    return true;
  }
}

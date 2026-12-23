import type { ServiceHandler } from '../service-types.js';
import type {
  FlowCancelReason, FlowCloseReason, FlowDescriptor, FlowInboundMessage,
  FlowResult, FlowTransferOptions, FlowValue,
} from './upstream/types.js';

export type {
  FlowCancellation, FlowCancelReason, FlowCloseReason, FlowDescriptor, FlowInboundMessage, FlowPull, FlowResult, FlowSignal,
  FlowTransferOptions, FlowValue,
} from './upstream/types.js';

/** Clock, format and credit limit selected by the host for one processor. */
export type FlowOpenOptions = Omit<FlowDescriptor, 'flowId'>;

/** Callbacks for one authenticated processor. Validate format-specific data here. */
export interface FlowObserver {
  /** The credit is already free when this runs. */
  onResult(result: FlowResult): void;
  /** Install this before opening any format that returns control messages. */
  onSignal?(payload: FlowValue): void;
  /** Terminal notification, including permission withdrawal and transport loss. */
  onClosed(reason: FlowCloseReason): void;
}

/** Shell operations for a single live NAP-FLOW registration. */
export interface HostFlowHandle extends FlowDescriptor {
  /** Number of accepted intervals awaiting a result or cancellation. */
  readonly outstanding: number;
  /** Reserve a credit. Returns a fresh id on acceptance or null on local refusal. */
  pull(start: number, length: number, payload: FlowValue, options?: FlowTransferOptions): string | null;
  /** Retire one outstanding interval. A late answer cannot be consumed. */
  cancel(id: string, reason?: FlowCancelReason): boolean;
  /** Send an ordered control message independently of pull capacity. */
  signal(payload: FlowValue, options?: FlowTransferOptions): boolean;
  /** Retire this handle and all of its outstanding work. */
  close(reason?: FlowCloseReason): boolean;
}

/** Host policy for this particular runtime. */
export interface FlowServiceOptions {
  /** A host may narrow the authenticated session grant for each offered processor. */
  readonly authorize?: (windowId: string, offer: FlowOpenOptions) => boolean;
}

/** Keep this service and register it under `services.flow`. */
export interface FlowService extends ServiceHandler {
  /**
   * Offer work to one bound processor. Returns null without opening on refusal.
   * @param windowId - Host registration, never supplied by the processor.
   * @param offer - Fixed format, clock and maximum outstanding work.
   * @param observer - Synchronous callbacks retained until termination.
   * @returns A handle for the current registration, or null.
   * @example
   * ```ts
   * const handle = flow.open(id, { format: 'example.thumbnail', ticksPerSecond: 25, capacity: 2 }, observer);
   * handle?.pull(20, 1, null);
   * ```
   */
  open(windowId: string, offer: FlowOpenOptions, observer: FlowObserver): HostFlowHandle | null;
}

/**
 * One captured transport, bound to the exact port at registration. A send
 * snapshots the value or atomically transfers the explicitly listed buffers.
 * The Web projection requires both snapshot and transfer support.
 */
export interface FlowTransport {
  readonly supportsTransfer: true;
  isCurrent(): boolean;
  post(message: FlowInboundMessage, transfer?: readonly ArrayBuffer[]): boolean | void;
}

/** A policy-bound transport made available to the registered flow service only. */
export interface FlowTarget extends FlowTransport {
  /** Check that the selected registration still has its grant. */
  isAllowed(): boolean;
  /** A worker bridge can report failed handoff after local acceptance. */
  onFault?(flowId: string, close: (reason: FlowCloseReason, pullId?: string) => void): () => void;
}

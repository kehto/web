import type { IncInboundMessage, IncOutboundMessage } from '@napplet/nap/inc/types';

/** Default concurrent channel bound of a host endpoint, equal to a napplet's. */
export const DEFAULT_INC_HOST_MAX_CHANNELS = 32;

/** Hard ceiling on a host endpoint's configurable channel bound. */
export const MAX_INC_HOST_CHANNELS = 4096;

/**
 * Options for {@link Runtime.registerIncHostEndpoint}.
 *
 * @example
 * ```ts
 * const options: IncHostEndpointOptions = { deliver: (message) => mixer.receive(message), maxChannels: 64 };
 * ```
 */
export interface IncHostEndpointOptions {
  /**
   * Receives every `inc.*` envelope addressed to this endpoint, synchronously
   * and in the order the runtime produced it: `inc.channel.opened`,
   * `inc.channel.open.result`, `inc.channel.event`, `inc.channel.closed`,
   * `inc.event`, `inc.subscribe.result` and `inc.channel.list.result`.
   * Sends made from inside `deliver` run after the current runtime operation.
   * Throwing while receiving `inc.channel.opened` fails that open as
   * `target unavailable`; other throws are swallowed.
   */
  deliver(message: IncInboundMessage): void;
  /**
   * Concurrent channel bound for this endpoint, independent of the per-napplet
   * bound. An integer from 1 through {@link MAX_INC_HOST_CHANNELS}; defaults to
   * {@link DEFAULT_INC_HOST_MAX_CHANNELS}. A napplet peer still counts the
   * channel against its own bound.
   */
  maxChannels?: number;
}

/**
 * A shell-side NAP-INC endpoint: a channel and topic peer with no frame, origin
 * registration or synthetic hello.
 *
 * @example
 * ```ts
 * const endpoint = runtime.registerIncHostEndpoint({ deliver: onMessage });
 * endpoint.send({ type: 'inc.channel.open', id: 'c1', target: runtime.getIncEndpointId('window-2') });
 * endpoint.dispose();
 * ```
 */
export interface IncHostEndpoint {
  /** Runtime-assigned endpoint identifier: opaque, unique, never reused. */
  readonly id: string;
  /** True after {@link IncHostEndpoint.dispose} or runtime destruction. */
  readonly disposed: boolean;
  /**
   * Send an `inc.*` envelope as this endpoint, exactly as a napplet would
   * (`inc.emit`, `inc.subscribe`, `inc.unsubscribe`, `inc.channel.open`,
   * `inc.channel.emit`, `inc.channel.broadcast`, `inc.channel.list`,
   * `inc.channel.close`). Host-originated: no ACL check or rate budget applies.
   * A no-op after disposal.
   *
   * @param message - The envelope; any caller `sender`/`peer` is ignored
   * @throws TypeError if `message.type` is not an `inc.*` type
   */
  send(message: IncOutboundMessage): void;
  /**
   * Close every channel with `inc.channel.closed` `{ reason: 'peer destroyed' }`
   * to each peer, drop topic subscriptions and retire the identifier.
   * Idempotent.
   */
  dispose(): void;
}

/**
 * Validate a host endpoint's channel bound.
 *
 * @param maxChannels - Caller value, or undefined for the default
 * @returns The bound to enforce
 * @throws RangeError when the value is not an integer from 1 through the ceiling
 */
export function resolveIncHostMaxChannels(maxChannels: number | undefined): number {
  if (maxChannels === undefined) return DEFAULT_INC_HOST_MAX_CHANNELS;
  if (!Number.isInteger(maxChannels) || maxChannels < 1 || maxChannels > MAX_INC_HOST_CHANNELS) {
    throw new RangeError(`maxChannels must be an integer from 1 through ${MAX_INC_HOST_CHANNELS}`);
  }
  return maxChannels;
}

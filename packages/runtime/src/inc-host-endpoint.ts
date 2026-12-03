import type {
  IncChannelBroadcastMessage, IncChannelCloseMessage, IncChannelClosedMessage, IncChannelEmitMessage,
  IncChannelEventMessage, IncChannelListMessage, IncChannelListResultMessage, IncChannelOpenMessage,
  IncChannelOpenResultMessage, IncChannelOpenedMessage,
} from '@napplet/nap/inc/types';

/**
 * Envelopes a host endpoint may send: channel requests only. NAP-INC
 * (napplet/naps#162 at `9193bc14`) keeps topics napplet-to-napplet; the runtime
 * offers its own capabilities through their own domains, never INC topics.
 */
export type IncHostOutboundMessage =
  | IncChannelOpenMessage | IncChannelEmitMessage | IncChannelBroadcastMessage
  | IncChannelListMessage | IncChannelCloseMessage;

/** Envelopes delivered to a host endpoint: channel results and pushes. */
export type IncHostInboundMessage =
  | IncChannelOpenResultMessage | IncChannelOpenedMessage | IncChannelEventMessage
  | IncChannelListResultMessage | IncChannelClosedMessage;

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
   * Receives every envelope addressed to this endpoint, synchronously and in
   * the order the runtime produced it: `inc.channel.opened`,
   * `inc.channel.open.result`, `inc.channel.event`, `inc.channel.closed` and
   * `inc.channel.list.result`. Sends made from inside `deliver` run after the
   * current runtime operation. Throwing on `inc.channel.opened` fails that open
   * as `target unavailable`; throwing on `inc.channel.event` closes the channel
   * with `reason: 'delivery failed'` to both endpoints, because NAP-INC forbids
   * silently dropping a channel message.
   */
  deliver(message: IncHostInboundMessage): void;
  /**
   * Concurrent channel bound for this endpoint, independent of the per-napplet
   * bound. An integer from 1 through {@link MAX_INC_HOST_CHANNELS}; defaults to
   * {@link DEFAULT_INC_HOST_MAX_CHANNELS}. A napplet peer still counts the
   * channel against its own bound.
   */
  maxChannels?: number;
}

/**
 * A shell-side NAP-INC channel peer with no frame, origin registration or
 * synthetic hello. It takes part in channels only, never topics.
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
   * Send a channel request as this endpoint, exactly as a napplet would
   * (`inc.channel.open`, `inc.channel.emit`, `inc.channel.broadcast`,
   * `inc.channel.list`, `inc.channel.close`). Host-originated: no ACL check or
   * rate budget applies. A no-op after disposal.
   *
   * @param message - The envelope; any caller `sender`/`peer` is ignored
   * @throws TypeError if `message.type` is not one of those channel requests
   */
  send(message: IncHostOutboundMessage): void;
  /**
   * Close every channel with `inc.channel.closed` `{ reason: 'peer destroyed' }`
   * to each peer and retire the identifier.
   * Idempotent.
   */
  dispose(): void;
}

/** Channel requests a host endpoint may send. */
export const INC_HOST_REQUEST_TYPES: ReadonlySet<string> = new Set([
  'inc.channel.open', 'inc.channel.emit', 'inc.channel.broadcast', 'inc.channel.list', 'inc.channel.close',
]);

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

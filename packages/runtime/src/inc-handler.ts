import type { NappletMessage } from '@napplet/core';
import type { IncMessage } from '@napplet/nap/inc/types';

import { createIncEndpoints, type IncEndpointKey, type IncEndpoints, type IncHostRoute } from './inc-endpoints.js';
import {
  INC_HOST_REQUEST_TYPES, resolveIncHostMaxChannels,
  type IncHostEndpoint, type IncHostEndpointOptions, type IncHostOutboundMessage,
} from './inc-host-endpoint.js';
import type { SessionRegistry } from './session-registry.js';
import type { RuntimeAdapter } from './types.js';

// The runtime compiles without the DOM lib; hosts provide console.
declare const console: { warn(message: string): void };

interface IncChannel {
  channelId: string;
  peerA: IncEndpointKey;
  peerB: IncEndpointKey;
}

type RuntimeIncMessage = IncMessage & {
  id?: string;
  topic?: string;
  payload?: unknown;
  target?: unknown;
  channelId?: string;
};

/** A host endpoint's route plus its lifecycle flag. */
interface HostRoute extends IncHostRoute {
  disposed: boolean;
}

type IncState = {
  subscriptions: Map<string, Set<IncEndpointKey>>;
  channels: Map<string, IncChannel>;
  channelsByEndpoint: Map<IncEndpointKey, Set<string>>;
  endpoints: IncEndpoints;
  warnedDTagTarget: boolean;
  /** Nesting depth of runtime INC operations in progress. */
  depth: number;
  /** Host work requested while an operation was delivering; runs in order afterwards. */
  deferred: Array<() => void>;
};

type ChannelOpenAuthorizer = (targetWindowId: string, message: NappletMessage) => boolean;

const MAX_CHANNELS_PER_WINDOW = 32;

/** Which INC state a revocation ends. */
export type IncRevocationScope = 'channels' | 'subscriptions' | 'all';

/**
 * Terminal `reason` when the transport could not hand a channel message to
 * its recipient. NAP-INC 005a70f, Channel management: "When a limit prevents
 * delivery on a channel, the runtime MUST close that channel and send
 * `inc.channel.closed` with a `reason` to both endpoints. It MUST NOT silently
 * drop a channel message or handle."
 */
export const INC_CHANNEL_DELIVERY_FAILED = 'delivery failed';

export interface IncRuntime {
  handleMessage(windowId: string, msg: NappletMessage): void;
  destroyWindow(windowId: string): void;
  /**
   * End a live window's INC state after its authority is revoked.
   *
   * @param windowId - Internal identity of the session whose authority changed
   * @param scope - `channels` closes its established channels, `subscriptions`
   *   drops its topic subscriptions, `all` (the default) does both
   */
  revokeWindow(windowId: string, scope?: IncRevocationScope): void;
  /**
   * Retire the endpoint registered for a window: close its channels as
   * `peer destroyed`, drop its subscriptions, and forget its identifier.
   * A replacement registration is a new endpoint with a new identifier.
   *
   * @param windowId - Window whose registration ended or was replaced
   */
  retireEndpoint(windowId: string): void;
  /**
   * Return the NAP-INC endpoint identifier of a live registered window.
   *
   * @param windowId - Internal window identity
   * @returns The opaque identifier, or undefined without a live endpoint
   */
  endpointId(windowId: string): string | undefined;
  /**
   * Register a shell-side endpoint (kehto/web#546).
   *
   * @param options - Delivery callback and channel bound
   * @returns The live endpoint
   */
  registerHost(options: IncHostEndpointOptions): IncHostEndpoint;
  /** Drop all state and dispose every host endpoint, without notifications. */
  clear(): void;
}

export function createIncRuntime(
  hooks: RuntimeAdapter,
  sessionRegistry: SessionRegistry,
  authorizeChannelOpen: ChannelOpenAuthorizer,
): IncRuntime {
  const state: IncState = {
    subscriptions: new Map(),
    channels: new Map(),
    channelsByEndpoint: new Map(),
    endpoints: createIncEndpoints(hooks, sessionRegistry),
    warnedDTagTarget: false,
    depth: 0,
    deferred: [],
  };
  const handle = (key: IncEndpointKey, msg: NappletMessage): void => {
    handleIncMessage(state, hooks, authorizeChannelOpen, key, msg);
  };

  return {
    handleMessage(windowId: string, msg: NappletMessage): void {
      run(state, () => handle(windowId, msg));
    },
    destroyWindow(windowId: string): void {
      run(state, () => {
        removeEndpointChannels(state, hooks, windowId);
        removeEndpointSubscriptions(state, windowId);
      });
    },
    revokeWindow(windowId: string, scope: IncRevocationScope = 'all'): void {
      run(state, () => {
        if (scope !== 'subscriptions') revokeEndpointChannels(state, hooks, windowId);
        if (scope !== 'channels') removeEndpointSubscriptions(state, windowId);
      });
    },
    retireEndpoint(windowId: string): void {
      run(state, () => {
        removeEndpointChannels(state, hooks, windowId);
        removeEndpointSubscriptions(state, windowId);
        state.endpoints.retire(windowId);
      });
    },
    endpointId(windowId: string): string | undefined {
      return state.endpoints.idFor(windowId);
    },
    registerHost(options: IncHostEndpointOptions): IncHostEndpoint {
      return registerHostEndpoint(state, hooks, handle, options);
    },
    clear(): void {
      for (const route of state.endpoints.hosts()) (route as HostRoute).disposed = true;
      state.subscriptions.clear();
      state.channels.clear();
      state.channelsByEndpoint.clear();
      state.endpoints.clear();
      state.deferred.length = 0;
    },
  };
}

/**
 * Run one INC operation. Host work requested from inside a synchronous host
 * `deliver` waits until the outermost operation has finished, so a host reply
 * can never overtake an envelope the runtime has yet to send (for example, an
 * `inc.channel.event` before the opener's `inc.channel.open.result`).
 */
function run(state: IncState, operation: () => void): void {
  state.depth += 1;
  try {
    operation();
  } finally {
    state.depth -= 1;
    if (state.depth === 0) drainDeferred(state);
  }
}

function drainDeferred(state: IncState): void {
  state.depth += 1;
  try {
    for (let next = state.deferred.shift(); next; next = state.deferred.shift()) {
      try { next(); } catch { /* one host request cannot block the next */ }
    }
  } finally {
    state.depth -= 1;
  }
}

function registerHostEndpoint(
  state: IncState,
  hooks: RuntimeAdapter,
  handle: (key: IncEndpointKey, msg: NappletMessage) => void,
  options: IncHostEndpointOptions,
): IncHostEndpoint {
  if (typeof options?.deliver !== 'function') throw new TypeError('deliver must be a function');
  // The handler only ever produces INC push envelopes for a host route.
  const deliver = options.deliver as (message: NappletMessage) => void;
  const route: HostRoute = { deliver, maxChannels: resolveIncHostMaxChannels(options.maxChannels), disposed: false };
  const id = state.endpoints.registerHost(route);
  if (id === undefined) throw new Error('could not assign a unique INC endpoint identifier');

  const schedule = (work: () => void): void => {
    if (state.depth > 0) state.deferred.push(work);
    else run(state, work);
  };
  return Object.freeze({
    id,
    get disposed(): boolean {
      return route.disposed;
    },
    send(message: IncHostOutboundMessage): void {
      const type: unknown = (message as { type?: unknown } | null)?.type;
      // NAP-INC (napplet/naps#162 @ 9193bc14): topics stay napplet-to-napplet.
      if (typeof type !== 'string' || !INC_HOST_REQUEST_TYPES.has(type)) {
        throw new TypeError('a host endpoint sends inc.channel.* requests only');
      }
      if (route.disposed) return;
      // Snapshot the envelope now; the caller may reuse its object.
      const envelope = { ...message } as NappletMessage;
      schedule(() => { if (!route.disposed) handle(route, envelope); });
    },
    dispose(): void {
      if (route.disposed) return;
      // Stop delivery at once; the teardown itself keeps operation order.
      route.disposed = true;
      schedule(() => {
        removeEndpointChannels(state, hooks, route);
        state.endpoints.retireHost(route);
      });
    },
  });
}

/**
 * Deliver to an endpoint. A napplet send may throw; a host throw is caught.
 *
 * @returns false when the napplet transport reported `false` or a host
 *   endpoint threw instead of receiving the message
 */
function send(hooks: RuntimeAdapter, key: IncEndpointKey, message: NappletMessage): boolean {
  if (typeof key === 'string') return hooks.sendToNapplet(key, message) !== false;
  if ((key as HostRoute).disposed) return true;
  try {
    key.deliver(message);
    return true;
  } catch {
    return false;
  }
}

/**
 * Forward one channel message or close that channel. NAP-INC 005a70f forbids
 * silently dropping a channel message: a napplet transport that throws or
 * reports `false`, or a host endpoint that throws, ends the channel with a
 * reason sent to both endpoints.
 */
function forwardChannelEvent(state: IncState, hooks: RuntimeAdapter, peer: IncEndpointKey, message: NappletMessage & { channelId: string }): void {
  let delivered: boolean;
  try {
    delivered = send(hooks, peer, message);
  } catch {
    delivered = false;
  }
  if (!delivered) teardownChannel(state, hooks, message.channelId, undefined, INC_CHANNEL_DELIVERY_FAILED);
}

/**
 * Deliver to an endpoint, throwing if it cannot receive (napplet or host).
 * NAP-INC 005a70f: an open fails when the target "cannot receive the
 * notification"; a napplet transport reports that by throwing or returning `false`.
 */
function sendOrThrow(hooks: RuntimeAdapter, key: IncEndpointKey, message: NappletMessage): void {
  if (typeof key === 'string') {
    if (hooks.sendToNapplet(key, message) === false) throw new Error('message not handed over');
    return;
  }
  if ((key as HostRoute).disposed) throw new Error('host endpoint disposed');
  key.deliver(message);
}

/** Identifier of a live endpoint, assigning a napplet's on first use. */
function idOf(state: IncState, key: IncEndpointKey, assign = false): string | undefined {
  if (typeof key !== 'string') return state.endpoints.hostIdFor(key);
  return assign ? state.endpoints.idFor(key) : state.endpoints.assignedIdFor(key);
}

function addChannel(state: IncState, channelId: string, peerA: IncEndpointKey, peerB: IncEndpointKey): void {
  state.channels.set(channelId, { channelId, peerA, peerB });
  for (const key of [peerA, peerB]) {
    let set = state.channelsByEndpoint.get(key);
    if (!set) {
      set = new Set();
      state.channelsByEndpoint.set(key, set);
    }
    set.add(channelId);
  }
}

function removeChannel(state: IncState, channelId: string): void {
  const channel = state.channels.get(channelId);
  if (!channel) return;
  state.channels.delete(channelId);
  for (const key of [channel.peerA, channel.peerB]) {
    const set = state.channelsByEndpoint.get(key);
    if (!set) continue;
    set.delete(channelId);
    if (set.size === 0) state.channelsByEndpoint.delete(key);
  }
}

function peerOf(state: IncState, channelId: string, self: IncEndpointKey): IncEndpointKey | null {
  const channel = state.channels.get(channelId);
  if (!channel) return null;
  if (channel.peerA === self) return channel.peerB;
  if (channel.peerB === self) return channel.peerA;
  return null;
}

/**
 * KEHTO_INC_DTAG_TARGET_RETIRED: a manifest `d` tag is no longer a channel
 * target (NAP-INC: identifiers "MUST NOT be interpreted as a manifest `d`
 * tag"). The request still fails as `target not found`; the host console gets
 * one actionable line per runtime instance, without the target value.
 */
function diagnoseRetiredDTagTarget(state: IncState, target: unknown): void {
  if (state.warnedDTagTarget || !state.endpoints.isLiveDTag(target)) return;
  state.warnedDTagTarget = true;
  console.warn('KEHTO_INC_DTAG_TARGET_RETIRED: inc.channel.open received a napplet d tag as its target. '
    + 'NAP-INC targets are runtime-assigned endpoint identifiers; pass the sender of an inc.event, the peer of a channel, '
    + 'or an endpoint identifier the host selected (Runtime.getIncEndpointId). The request failed as "target not found" '
    + '(warns once per runtime instance). See docs/compatibility.md.');
}

function hasReachedChannelLimit(state: IncState, key: IncEndpointKey): boolean {
  const limit = typeof key === 'string' ? MAX_CHANNELS_PER_WINDOW : key.maxChannels;
  return (state.channelsByEndpoint.get(key)?.size ?? 0) >= limit;
}

function handleIncMessage(
  state: IncState,
  hooks: RuntimeAdapter,
  authorizeChannelOpen: ChannelOpenAuthorizer,
  key: IncEndpointKey,
  msg: NappletMessage,
): void {
  const m = msg as RuntimeIncMessage;
  const dotIdx = msg.type.indexOf('.');
  const action = msg.type.slice(dotIdx + 1);

  switch (action) {
    case 'emit': handleEmit(state, hooks, key, m); return;
    case 'subscribe': handleSubscribe(state, hooks, key, m); return;
    case 'unsubscribe': handleUnsubscribe(state, key, m); return;
    case 'channel.open': handleChannelOpen(state, hooks, authorizeChannelOpen, key, m); return;
    case 'channel.emit': handleChannelEmit(state, hooks, key, m); return;
    case 'channel.broadcast': handleChannelBroadcast(state, hooks, key, m); return;
    case 'channel.list': handleChannelList(state, hooks, key, m); return;
    case 'channel.close': handleChannelClose(state, hooks, key, m); return;
    default: return;
  }
}

function handleEmit(
  state: IncState,
  hooks: RuntimeAdapter,
  key: IncEndpointKey,
  m: RuntimeIncMessage,
): void {
  const topic = m.topic ?? '';
  if (!topic) return;
  const subscribers = state.subscriptions.get(topic);
  if (!subscribers) return;
  // The sender is the emitting endpoint's identifier, never caller data.
  const sender = idOf(state, key, true);
  if (!sender) return;
  for (const subscriber of Array.from(subscribers)) {
    if (subscriber !== key) {
      send(hooks, subscriber, {
        type: 'inc.event',
        topic,
        sender,
        ...(m.payload === undefined ? {} : { payload: m.payload }),
      } as NappletMessage);
    }
  }
}

function handleSubscribe(
  state: IncState,
  hooks: RuntimeAdapter,
  key: IncEndpointKey,
  m: RuntimeIncMessage,
): void {
  const id = m.id ?? '';
  const topic = m.topic ?? '';
  if (!topic) {
    send(hooks, key, { type: 'inc.subscribe.result', id, error: 'missing topic' } as NappletMessage);
    return;
  }
  let subscriptions = state.subscriptions.get(topic);
  if (!subscriptions) {
    subscriptions = new Set();
    state.subscriptions.set(topic, subscriptions);
  }
  subscriptions.add(key);
  send(hooks, key, { type: 'inc.subscribe.result', id } as NappletMessage);
}

function handleUnsubscribe(state: IncState, key: IncEndpointKey, m: RuntimeIncMessage): void {
  const topic = m.topic ?? '';
  if (!topic) return;
  const subscriptions = state.subscriptions.get(topic);
  if (!subscriptions) return;
  subscriptions.delete(key);
  if (subscriptions.size === 0) state.subscriptions.delete(topic);
}

/**
 * NAP-INC spec-gap decision (kehto/web#546), checked against draft
 * napplet/naps#162 at `9193bc14caa9efea8414008a714017ec3a3c03e2`: the draft
 * still asks for "a live napplet endpoint" as a channel target. A host endpoint
 * is a runtime-attested channel peer with its own never-reused identifier and
 * the same wire, so it is accepted as a target. It is host-trusted: no target
 * ACL applies to it, while a napplet target still needs `inc:channel`. Host
 * endpoints never use topics, which the draft keeps napplet-to-napplet.
 */
function isTargetAuthorized(
  authorizeChannelOpen: ChannelOpenAuthorizer,
  target: IncEndpointKey,
  m: RuntimeIncMessage,
): boolean {
  return typeof target !== 'string' || authorizeChannelOpen(target, m);
}

function handleChannelOpen(
  state: IncState,
  hooks: RuntimeAdapter,
  authorizeChannelOpen: ChannelOpenAuthorizer,
  key: IncEndpointKey,
  m: RuntimeIncMessage,
): void {
  const id = m.id ?? '';
  const reply = (fields: Record<string, unknown>): void => {
    send(hooks, key, { type: 'inc.channel.open.result', id, ...fields } as NappletMessage);
  };
  const target = state.endpoints.resolve(m.target);
  const peerId = target === undefined ? undefined : idOf(state, target);
  if (target === undefined || peerId === undefined) {
    diagnoseRetiredDTagTarget(state, m.target);
    reply({ error: 'target not found' });
    return;
  }
  const openerId = idOf(state, key, true);
  if (!openerId) {
    reply({ error: 'endpoint unavailable' });
    return;
  }
  if (!isTargetAuthorized(authorizeChannelOpen, target, m)) {
    reply({ error: 'target denied' });
    return;
  }
  if (hasReachedChannelLimit(state, key) || hasReachedChannelLimit(state, target)) {
    reply({ error: 'channel limit reached' });
    return;
  }
  const channelId = hooks.crypto.randomUUID().replace(/-/g, '').slice(0, 32);
  addChannel(state, channelId, key, target);
  try {
    sendOrThrow(hooks, target, { type: 'inc.channel.opened', channelId, peer: openerId } as NappletMessage);
  } catch {
    removeChannel(state, channelId);
    reply({ error: 'target unavailable' });
    return;
  }
  try {
    sendOrThrow(hooks, key, { type: 'inc.channel.open.result', id, channelId, peer: peerId } as NappletMessage);
  } catch {
    teardownChannel(state, hooks, channelId);
  }
}

function handleChannelEmit(
  state: IncState,
  hooks: RuntimeAdapter,
  key: IncEndpointKey,
  m: RuntimeIncMessage,
): void {
  const peer = peerOf(state, m.channelId ?? '', key);
  const sender = idOf(state, key);
  if (peer && sender) {
    forwardChannelEvent(state, hooks, peer, {
      type: 'inc.channel.event',
      channelId: m.channelId ?? '',
      sender,
      ...(m.payload === undefined ? {} : { payload: m.payload }),
    } as NappletMessage & { channelId: string });
  }
}

function handleChannelBroadcast(
  state: IncState,
  hooks: RuntimeAdapter,
  key: IncEndpointKey,
  m: RuntimeIncMessage,
): void {
  const channels = state.channelsByEndpoint.get(key);
  const sender = idOf(state, key);
  if (!channels || !sender) return;
  for (const channelId of Array.from(channels)) {
    const peer = peerOf(state, channelId, key);
    if (peer) {
      forwardChannelEvent(state, hooks, peer, {
        type: 'inc.channel.event',
        channelId,
        sender,
        ...(m.payload === undefined ? {} : { payload: m.payload }),
      } as NappletMessage & { channelId: string });
    }
  }
}

function handleChannelList(
  state: IncState,
  hooks: RuntimeAdapter,
  key: IncEndpointKey,
  m: RuntimeIncMessage,
): void {
  const channels = [];
  const set = state.channelsByEndpoint.get(key);
  if (set) {
    for (const channelId of set) {
      const peer = peerOf(state, channelId, key);
      const peerId = peer ? idOf(state, peer) : undefined;
      if (peerId) channels.push({ id: channelId, peer: peerId });
    }
  }
  send(hooks, key, { type: 'inc.channel.list.result', id: m.id ?? '', channels } as NappletMessage);
}

function handleChannelClose(
  state: IncState,
  hooks: RuntimeAdapter,
  key: IncEndpointKey,
  m: RuntimeIncMessage,
): void {
  const channelId = m.channelId ?? '';
  if (!peerOf(state, channelId, key)) return;
  teardownChannel(state, hooks, channelId);
}

function teardownChannel(
  state: IncState, hooks: RuntimeAdapter, channelId: string, destroyed?: IncEndpointKey, reason?: string,
): void {
  const channel = state.channels.get(channelId);
  if (!channel) return;

  try {
    if (destroyed !== undefined) {
      const survivor = peerOf(state, channelId, destroyed);
      if (survivor) {
        try {
          send(hooks, survivor, { type: 'inc.channel.closed', channelId, reason: 'peer destroyed' } as NappletMessage);
        } catch { /* channel teardown must still complete */ }
      }
      return;
    }
    for (const peer of [channel.peerA, channel.peerB]) {
      try {
        send(hooks, peer, { type: 'inc.channel.closed', channelId, ...(reason ? { reason } : {}) } as NappletMessage);
      } catch { /* channel teardown must still complete */ }
    }
  } finally {
    removeChannel(state, channelId);
  }
}

function removeEndpointSubscriptions(state: IncState, key: IncEndpointKey): void {
  for (const [topic, subscriptions] of state.subscriptions) {
    subscriptions.delete(key);
    if (subscriptions.size === 0) state.subscriptions.delete(topic);
  }
}

function removeEndpointChannels(state: IncState, hooks: RuntimeAdapter, key: IncEndpointKey): void {
  const channelIds = state.channelsByEndpoint.get(key);
  if (!channelIds) return;
  for (const channelId of Array.from(channelIds)) {
    teardownChannel(state, hooks, channelId, key);
  }
}

function revokeEndpointChannels(state: IncState, hooks: RuntimeAdapter, key: IncEndpointKey): void {
  const channelIds = state.channelsByEndpoint.get(key);
  if (!channelIds) return;
  for (const channelId of Array.from(channelIds)) {
    teardownChannel(state, hooks, channelId);
  }
}

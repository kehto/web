import type { NappletMessage } from '@napplet/core';
import type { IncMessage } from '@napplet/nap/inc/types';

import { createIncEndpoints, type IncEndpoints } from './inc-endpoints.js';
import type { SessionRegistry } from './session-registry.js';
import type { RuntimeAdapter } from './types.js';

// The runtime compiles without the DOM lib; hosts provide console.
declare const console: { warn(message: string): void };

interface IncChannel {
  channelId: string;
  peerA: string;
  peerB: string;
}

type RuntimeIncMessage = IncMessage & {
  id?: string;
  topic?: string;
  payload?: unknown;
  target?: unknown;
  channelId?: string;
};

type IncState = {
  subscriptions: Map<string, Set<string>>;
  channels: Map<string, IncChannel>;
  channelsByWindow: Map<string, Set<string>>;
  endpoints: IncEndpoints;
  warnedDTagTarget: boolean;
};

type ChannelOpenAuthorizer = (targetWindowId: string, message: NappletMessage) => boolean;

const MAX_CHANNELS_PER_WINDOW = 32;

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
   * Close a live window's established channels after its open-time authority is revoked.
   *
   * @param windowId - Internal identity of the session whose open-time authority changed
   */
  revokeWindow(windowId: string): void;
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
    channelsByWindow: new Map(),
    endpoints: createIncEndpoints(hooks, sessionRegistry),
    warnedDTagTarget: false,
  };

  return {
    handleMessage(windowId: string, msg: NappletMessage): void {
      handleIncMessage(state, hooks, authorizeChannelOpen, windowId, msg);
    },
    destroyWindow(windowId: string): void {
      removeWindowChannels(state, hooks, windowId);
      removeWindowSubscriptions(state, windowId);
    },
    revokeWindow(windowId: string): void {
      revokeWindowChannels(state, hooks, windowId);
      removeWindowSubscriptions(state, windowId);
    },
    retireEndpoint(windowId: string): void {
      removeWindowChannels(state, hooks, windowId);
      removeWindowSubscriptions(state, windowId);
      state.endpoints.retire(windowId);
    },
    endpointId(windowId: string): string | undefined {
      return state.endpoints.idFor(windowId);
    },
    clear(): void {
      state.subscriptions.clear();
      state.channels.clear();
      state.channelsByWindow.clear();
      state.endpoints.clear();
    },
  };
}

function addChannel(state: IncState, channelId: string, peerA: string, peerB: string): void {
  state.channels.set(channelId, { channelId, peerA, peerB });
  for (const windowId of [peerA, peerB]) {
    let set = state.channelsByWindow.get(windowId);
    if (!set) {
      set = new Set();
      state.channelsByWindow.set(windowId, set);
    }
    set.add(channelId);
  }
}

function removeChannel(state: IncState, channelId: string): void {
  const channel = state.channels.get(channelId);
  if (!channel) return;
  state.channels.delete(channelId);
  for (const windowId of [channel.peerA, channel.peerB]) {
    const set = state.channelsByWindow.get(windowId);
    if (!set) continue;
    set.delete(channelId);
    if (set.size === 0) state.channelsByWindow.delete(windowId);
  }
}

function peerOf(state: IncState, channelId: string, self: string): string | null {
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

function hasReachedChannelLimit(state: IncState, windowId: string): boolean {
  return (state.channelsByWindow.get(windowId)?.size ?? 0) >= MAX_CHANNELS_PER_WINDOW;
}

function handleIncMessage(
  state: IncState,
  hooks: RuntimeAdapter,
  authorizeChannelOpen: ChannelOpenAuthorizer,
  windowId: string,
  msg: NappletMessage,
): void {
  const m = msg as RuntimeIncMessage;
  const dotIdx = msg.type.indexOf('.');
  const action = msg.type.slice(dotIdx + 1);

  switch (action) {
    case 'emit': handleEmit(state, hooks, windowId, m); return;
    case 'subscribe': handleSubscribe(state, hooks, windowId, m); return;
    case 'unsubscribe': handleUnsubscribe(state, windowId, m); return;
    case 'channel.open': handleChannelOpen(state, hooks, authorizeChannelOpen, windowId, m); return;
    case 'channel.emit': handleChannelEmit(state, hooks, windowId, m); return;
    case 'channel.broadcast': handleChannelBroadcast(state, hooks, windowId, m); return;
    case 'channel.list': handleChannelList(state, hooks, windowId, m); return;
    case 'channel.close': handleChannelClose(state, hooks, windowId, m); return;
    default: return;
  }
}

function handleEmit(
  state: IncState,
  hooks: RuntimeAdapter,
  windowId: string,
  m: RuntimeIncMessage,
): void {
  const topic = m.topic ?? '';
  if (!topic) return;
  const subscribers = state.subscriptions.get(topic);
  if (!subscribers) return;
  // The sender is the emitting endpoint's identifier, never caller data.
  const sender = state.endpoints.idFor(windowId);
  if (!sender) return;
  const event = {
    type: 'inc.event', topic, sender,
    ...(m.payload === undefined ? {} : { payload: m.payload }),
  } as NappletMessage;
  // NAP-INC topic sends have no delivery acknowledgement. Check the exact
  // envelope on every carrier before the first recipient sees it.
  const recipients = [...subscribers].filter((id) => id !== windowId);
  if (hooks.canDeliverIncEvent) {
    try {
      for (const id of recipients) if (hooks.canDeliverIncEvent(id, event) !== true) return;
    } catch {
      return;
    }
  }
  for (const id of recipients) hooks.sendToNapplet(id, event);
}

function handleSubscribe(
  state: IncState,
  hooks: RuntimeAdapter,
  windowId: string,
  m: RuntimeIncMessage,
): void {
  const id = m.id ?? '';
  const topic = m.topic ?? '';
  if (!topic) {
    hooks.sendToNapplet(windowId, { type: 'inc.subscribe.result', id, error: 'missing topic' } as NappletMessage);
    return;
  }
  let subscriptions = state.subscriptions.get(topic);
  if (!subscriptions) {
    subscriptions = new Set();
    state.subscriptions.set(topic, subscriptions);
  }
  subscriptions.add(windowId);
  hooks.sendToNapplet(windowId, { type: 'inc.subscribe.result', id } as NappletMessage);
}

function handleUnsubscribe(state: IncState, windowId: string, m: RuntimeIncMessage): void {
  const topic = m.topic ?? '';
  if (!topic) return;
  const subscriptions = state.subscriptions.get(topic);
  if (!subscriptions) return;
  subscriptions.delete(windowId);
  if (subscriptions.size === 0) state.subscriptions.delete(topic);
}

function handleChannelOpen(
  state: IncState,
  hooks: RuntimeAdapter,
  authorizeChannelOpen: ChannelOpenAuthorizer,
  windowId: string,
  m: RuntimeIncMessage,
): void {
  const id = m.id ?? '';
  const peerWindow = state.endpoints.resolve(m.target);
  const peerId = peerWindow === undefined ? undefined : state.endpoints.assignedIdFor(peerWindow);
  if (peerWindow === undefined || peerId === undefined) {
    diagnoseRetiredDTagTarget(state, m.target);
    hooks.sendToNapplet(windowId, { type: 'inc.channel.open.result', id, error: 'target not found' } as NappletMessage);
    return;
  }
  const openerId = state.endpoints.idFor(windowId);
  if (!openerId) {
    hooks.sendToNapplet(windowId, { type: 'inc.channel.open.result', id, error: 'endpoint unavailable' } as NappletMessage);
    return;
  }
  if (!authorizeChannelOpen(peerWindow, m)) {
    hooks.sendToNapplet(windowId, { type: 'inc.channel.open.result', id, error: 'target denied' } as NappletMessage);
    return;
  }
  if (hasReachedChannelLimit(state, windowId) || hasReachedChannelLimit(state, peerWindow)) {
    hooks.sendToNapplet(windowId, { type: 'inc.channel.open.result', id, error: 'channel limit reached' } as NappletMessage);
    return;
  }
  const channelId = hooks.crypto.randomUUID().replace(/-/g, '').slice(0, 32);
  addChannel(state, channelId, windowId, peerWindow);
  // NAP-INC 005a70f: the open fails when the target "cannot receive the
  // notification"; a transport reports that by throwing or returning `false`.
  if (!handedOver(hooks, peerWindow, { type: 'inc.channel.opened', channelId, peer: openerId } as NappletMessage)) {
    removeChannel(state, channelId);
    hooks.sendToNapplet(windowId, { type: 'inc.channel.open.result', id, error: 'target unavailable' } as NappletMessage);
    return;
  }
  if (!handedOver(hooks, windowId, { type: 'inc.channel.open.result', id, channelId, peer: peerId } as NappletMessage)) {
    teardownChannel(state, hooks, channelId);
  }
}

/** Whether the transport took the message: it neither threw nor reported `false`. */
function handedOver(hooks: RuntimeAdapter, windowId: string, message: NappletMessage): boolean {
  try {
    return hooks.sendToNapplet(windowId, message) !== false;
  } catch {
    return false;
  }
}

/**
 * Deliver one channel message or close that channel. A transport that throws
 * or reports `false` could not carry the message, so the channel ends with a
 * reason for both endpoints instead of losing the message silently.
 */
function deliverChannelEvent(
  state: IncState,
  hooks: RuntimeAdapter,
  channelId: string,
  peer: string,
  sender: string,
  m: RuntimeIncMessage,
): void {
  const delivered = handedOver(hooks, peer, {
    type: 'inc.channel.event',
    channelId,
    sender,
    ...(m.payload === undefined ? {} : { payload: m.payload }),
  } as NappletMessage);
  if (!delivered) teardownChannel(state, hooks, channelId, undefined, INC_CHANNEL_DELIVERY_FAILED);
}

function handleChannelEmit(
  state: IncState,
  hooks: RuntimeAdapter,
  windowId: string,
  m: RuntimeIncMessage,
): void {
  const channelId = m.channelId ?? '';
  const peer = peerOf(state, channelId, windowId);
  const sender = state.endpoints.assignedIdFor(windowId);
  if (peer && sender) deliverChannelEvent(state, hooks, channelId, peer, sender, m);
}

function handleChannelBroadcast(
  state: IncState,
  hooks: RuntimeAdapter,
  windowId: string,
  m: RuntimeIncMessage,
): void {
  const channels = state.channelsByWindow.get(windowId);
  const sender = state.endpoints.assignedIdFor(windowId);
  if (!channels || !sender) return;
  // Not atomic: each peer channel is delivered or closed on its own, and a
  // close mutates the set, so iterate a snapshot.
  for (const channelId of Array.from(channels)) {
    const peer = peerOf(state, channelId, windowId);
    if (peer) deliverChannelEvent(state, hooks, channelId, peer, sender, m);
  }
}

function handleChannelList(
  state: IncState,
  hooks: RuntimeAdapter,
  windowId: string,
  m: RuntimeIncMessage,
): void {
  const channels = [];
  const set = state.channelsByWindow.get(windowId);
  if (set) {
    for (const channelId of set) {
      const peer = peerOf(state, channelId, windowId);
      const peerId = peer ? state.endpoints.assignedIdFor(peer) : undefined;
      if (peerId) channels.push({ id: channelId, peer: peerId });
    }
  }
  hooks.sendToNapplet(windowId, { type: 'inc.channel.list.result', id: m.id ?? '', channels } as NappletMessage);
}

function handleChannelClose(
  state: IncState,
  hooks: RuntimeAdapter,
  windowId: string,
  m: RuntimeIncMessage,
): void {
  const channelId = m.channelId ?? '';
  if (!peerOf(state, channelId, windowId)) return;
  teardownChannel(state, hooks, channelId);
}

function teardownChannel(
  state: IncState,
  hooks: RuntimeAdapter,
  channelId: string,
  destroyedWindowId?: string,
  reason?: string,
): void {
  const channel = state.channels.get(channelId);
  if (!channel) return;

  try {
    if (destroyedWindowId) {
      const survivor = peerOf(state, channelId, destroyedWindowId);
      if (survivor) {
        try {
          hooks.sendToNapplet(survivor, { type: 'inc.channel.closed', channelId, reason: 'peer destroyed' } as NappletMessage);
        } catch { /* channel teardown must still complete */ }
      }
      return;
    }
    for (const peer of [channel.peerA, channel.peerB]) {
      try {
        hooks.sendToNapplet(peer, {
          type: 'inc.channel.closed', channelId, ...(reason === undefined ? {} : { reason }),
        } as NappletMessage);
      } catch { /* channel teardown must still complete */ }
    }
  } finally {
    removeChannel(state, channelId);
  }
}

function removeWindowSubscriptions(state: IncState, windowId: string): void {
  for (const [topic, subscriptions] of state.subscriptions) {
    subscriptions.delete(windowId);
    if (subscriptions.size === 0) state.subscriptions.delete(topic);
  }
}

function removeWindowChannels(state: IncState, hooks: RuntimeAdapter, windowId: string): void {
  const channelIds = state.channelsByWindow.get(windowId);
  if (!channelIds) return;
  for (const channelId of Array.from(channelIds)) {
    teardownChannel(state, hooks, channelId, windowId);
  }
}

function revokeWindowChannels(state: IncState, hooks: RuntimeAdapter, windowId: string): void {
  const channelIds = state.channelsByWindow.get(windowId);
  if (!channelIds) return;
  for (const channelId of Array.from(channelIds)) {
    teardownChannel(state, hooks, channelId);
  }
}

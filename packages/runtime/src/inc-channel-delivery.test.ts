/**
 * NAP-INC channel delivery and limits (napplet/naps#162).
 *
 * Authority: napplet/naps master `005a70fd3e3f80f8221219c298c3a74170735b82`,
 * `naps/NAP-INC.md`, Channel management: "When a limit prevents delivery on a
 * channel, the runtime MUST close that channel and send `inc.channel.closed`
 * with a `reason` to both endpoints. It MUST NOT silently drop a channel
 * message or handle." and "Broadcast is not atomic: closing one channel does
 * not close the others."
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { NappletMessage } from '@napplet/core';

import { INC_CHANNEL_DELIVERY_FAILED } from './inc-handler.js';
import { createRuntime, type Runtime } from './runtime.js';
import { createMockRuntimeAdapter, createNip5dSessionEntry } from './test-utils.js';
import type { MockRuntimeContext } from './test-utils.js';

type Wire = NappletMessage & Record<string, unknown>;
type Failure = 'false' | 'throw';

function sentTo(ctx: MockRuntimeContext, windowId: string, type: string): Wire[] {
  return ctx.sent
    .filter((sent) => sent.windowId === windowId && (sent.message as Wire).type === type)
    .map((sent) => sent.message as Wire);
}

describe('NAP-INC channel delivery (napplet/naps#162 @ 005a70f)', () => {
  let ctx: MockRuntimeContext;
  let runtime: Runtime;
  /** Windows whose transport cannot carry `inc.channel.event`. */
  let unreachable: Map<string, Failure>;
  /** Message types the unreachable windows cannot receive. */
  let blocked: Set<string>;

  function open(opener: string, target: string): string {
    const id = `open:${opener}:${target}`;
    runtime.handleMessage(opener, { type: 'inc.channel.open', id, target: runtime.getIncEndpointId(target) });
    const result = sentTo(ctx, opener, 'inc.channel.open.result').find((message) => message.id === id);
    if (typeof result?.channelId !== 'string') throw new Error(`channel ${id} did not open`);
    return result.channelId;
  }

  function listed(windowId: string): string[] {
    const id = `list:${ctx.sent.length}`;
    runtime.handleMessage(windowId, { type: 'inc.channel.list', id });
    const result = sentTo(ctx, windowId, 'inc.channel.list.result').find((message) => message.id === id);
    return (result?.channels as Array<{ id: string }>).map((channel) => channel.id);
  }

  beforeEach(() => {
    ctx = createMockRuntimeAdapter();
    unreachable = new Map();
    blocked = new Set(['inc.channel.event']);
    const record = ctx.hooks.sendToNapplet;
    ctx.hooks.sendToNapplet = (windowId, message) => {
      const failure = unreachable.get(windowId);
      if (failure && blocked.has((message as Wire).type)) {
        if (failure === 'throw') throw new Error('port closed');
        return false;
      }
      return record(windowId, message);
    };
    runtime = createRuntime(ctx.hooks);
    for (const [windowId, hash] of [['a', 'a'], ['b', 'b'], ['c', 'c']] as const) {
      runtime.sessionRegistry.register(windowId, createNip5dSessionEntry(windowId, `${windowId}-dtag`, hash.repeat(64)));
    }
  });

  it('excludes the broadcasting endpoint but still delivers direct emits to its own channel', () => {
    // Two instances of the same manifest and artifact are still distinct endpoints.
    runtime.sessionRegistry.register('b', createNip5dSessionEntry('b', 'a-dtag', 'a'.repeat(64)));
    const self = open('a', 'a');
    const other = open('a', 'b');
    const sender = runtime.getIncEndpointId('a');
    expect(sender).not.toBe(runtime.getIncEndpointId('b'));
    ctx.sent.length = 0;

    runtime.handleMessage('a', { type: 'inc.channel.broadcast', payload: 'group' });
    expect(ctx.sent).toEqual([{
      windowId: 'b', message: { type: 'inc.channel.event', channelId: other, sender, payload: 'group' },
    }]);

    runtime.handleMessage('a', { type: 'inc.channel.emit', channelId: self, payload: 'direct' });
    expect(sentTo(ctx, 'a', 'inc.channel.event')).toEqual([
      { type: 'inc.channel.event', channelId: self, sender, payload: 'direct' },
    ]);
  });

  it.each(['destroyed', 'replaced'])('only notifies surviving peers when an endpoint is %s', (lifecycle) => {
    open('a', 'a');
    const channelId = open('b', 'a');
    ctx.sent.length = 0;

    if (lifecycle === 'destroyed') runtime.destroyWindow('a');
    else runtime.sessionRegistry.register('a', createNip5dSessionEntry('a', 'a-dtag', 'a'.repeat(64)));

    expect(ctx.sent).toEqual([{
      windowId: 'b', message: { type: 'inc.channel.closed', channelId, reason: 'peer destroyed' },
    }]);
    expect(listed('a')).toEqual([]);
    expect(listed('b')).toEqual([]);
  });

  it.each<Failure>(['false', 'throw'])('closes the channel with a reason for both endpoints when the transport reports %s', (failure) => {
    const channelId = open('a', 'b');
    unreachable.set('b', failure);

    expect(() => runtime.handleMessage('a', { type: 'inc.channel.emit', channelId, payload: 1 })).not.toThrow();

    expect(sentTo(ctx, 'b', 'inc.channel.event')).toHaveLength(0);
    for (const windowId of ['a', 'b']) {
      expect(sentTo(ctx, windowId, 'inc.channel.closed')).toEqual([
        { type: 'inc.channel.closed', channelId, reason: INC_CHANNEL_DELIVERY_FAILED },
      ]);
    }
    expect(listed('a')).toEqual([]);
    expect(listed('b')).toEqual([]);
  });

  it('broadcast delivers or closes each peer channel and never skips a later peer', () => {
    const toB = open('a', 'b');
    const toC = open('a', 'c');
    unreachable.set('b', 'throw');

    expect(() => runtime.handleMessage('a', { type: 'inc.channel.broadcast', payload: { n: 1 } })).not.toThrow();

    expect(sentTo(ctx, 'c', 'inc.channel.event')).toEqual([
      { type: 'inc.channel.event', channelId: toC, sender: runtime.getIncEndpointId('a'), payload: { n: 1 } },
    ]);
    expect(sentTo(ctx, 'a', 'inc.channel.closed')).toEqual([
      { type: 'inc.channel.closed', channelId: toB, reason: INC_CHANNEL_DELIVERY_FAILED },
    ]);
    expect(sentTo(ctx, 'c', 'inc.channel.closed')).toEqual([]);
    expect(listed('a')).toEqual([toC]);
  });

  // NAP-INC 005a70f: "If the target ... cannot receive the notification ... the request fails."
  it.each<Failure>(['false', 'throw'])('fails the open and creates no channel when the target transport reports %s', (failure) => {
    blocked = new Set(['inc.channel.opened']);
    unreachable.set('b', failure);

    runtime.handleMessage('a', { type: 'inc.channel.open', id: 'o1', target: runtime.getIncEndpointId('b') });

    expect(sentTo(ctx, 'a', 'inc.channel.open.result')).toEqual([
      { type: 'inc.channel.open.result', id: 'o1', error: 'target unavailable' },
    ]);
    expect(listed('a')).toEqual([]);
    expect(listed('b')).toEqual([]);
  });

  it('closes the channel for the target when the opener cannot receive its result', () => {
    blocked = new Set(['inc.channel.open.result']);
    unreachable.set('a', 'false');

    runtime.handleMessage('a', { type: 'inc.channel.open', id: 'o1', target: runtime.getIncEndpointId('b') });

    const opened = sentTo(ctx, 'b', 'inc.channel.opened');
    expect(opened).toHaveLength(1);
    expect(sentTo(ctx, 'b', 'inc.channel.closed')).toEqual([{ type: 'inc.channel.closed', channelId: opened[0]?.channelId }]);
    expect(listed('b')).toEqual([]);
  });

  it('keeps a void transport quiet: delivered traffic closes nothing and a graceful close carries no reason', () => {
    const channelId = open('a', 'b');
    for (let n = 0; n < 50; n += 1) runtime.handleMessage('a', { type: 'inc.channel.emit', channelId, payload: n });
    expect(sentTo(ctx, 'b', 'inc.channel.event')).toHaveLength(50);
    expect(sentTo(ctx, 'a', 'inc.channel.closed')).toEqual([]);

    runtime.handleMessage('b', { type: 'inc.channel.close', channelId });
    expect(sentTo(ctx, 'a', 'inc.channel.closed')).toEqual([{ type: 'inc.channel.closed', channelId }]);
  });

  it('delivers the payload value it was given, unaltered (Payloads: "a value equal to the value sent")', () => {
    const channelId = open('a', 'b');
    const payload = { bytes: new Uint8Array([1, 2, 3]), nested: [null, 'x', { deep: true }] };
    runtime.handleMessage('a', { type: 'inc.channel.emit', channelId, payload });
    expect(sentTo(ctx, 'b', 'inc.channel.event')[0]?.payload).toBe(payload);

    runtime.handleMessage('b', { type: 'inc.subscribe', id: 's', topic: 'shell:state-get' });
    runtime.handleMessage('a', { type: 'inc.emit', topic: 'shell:state-get', payload });
    // Topic Conventions: no topic is consumed by the runtime, whatever its prefix.
    expect(sentTo(ctx, 'b', 'inc.event')).toEqual([
      { type: 'inc.event', topic: 'shell:state-get', sender: runtime.getIncEndpointId('a'), payload },
    ]);
  });
});

import type { NappletMessage } from '@napplet/core';
import type { IncHostOutboundMessage } from './inc-host-endpoint.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRuntime, type Runtime } from './runtime.js';
import { createMockRuntimeAdapter, createNip5dSessionEntry } from './test-utils.js';

// kehto/web#546, checked against NAP-INC draft napplet/naps#162 @ 9193bc14.
// A host endpoint is a runtime-attested channel peer with the same wire, routing
// and ordering as a napplet endpoint. Topics stay napplet-to-napplet ("the
// runtime offers its own capabilities through their own domains, never through
// INC topics"), so a host endpoint never subscribes or emits. Spec-gap decision:
// the draft still names "a live napplet endpoint" as the channel target; a host
// endpoint is accepted as one.

type Envelope = NappletMessage & Record<string, unknown>;

const HASH = 'a'.repeat(64);

describe('NAP-INC host endpoints', () => {
  let ctx: ReturnType<typeof createMockRuntimeAdapter>;
  let runtime: Runtime;

  beforeEach(() => {
    ctx = createMockRuntimeAdapter();
    runtime = createRuntime(ctx.hooks);
    for (const windowId of ['synth', 'fx']) {
      runtime.sessionRegistry.register(windowId, createNip5dSessionEntry(windowId, `napp-${windowId}`, HASH));
    }
  });

  function host(options: { maxChannels?: number; onDeliver?: (message: Envelope) => void } = {}) {
    const received: Envelope[] = [];
    const endpoint = runtime.registerIncHostEndpoint({
      deliver(message) {
        received.push(message as unknown as Envelope);
        options.onDeliver?.(message as unknown as Envelope);
      },
      ...(options.maxChannels === undefined ? {} : { maxChannels: options.maxChannels }),
    });
    return { endpoint, received };
  }

  function sentTo(windowId: string, type?: string): Envelope[] {
    return ctx.sent
      .filter((entry) => entry.windowId === windowId)
      .map((entry) => entry.message as Envelope)
      .filter((message) => type === undefined || message.type === type);
  }

  function napOpen(windowId: string, target: string, id = 'open'): Envelope | undefined {
    runtime.handleMessage(windowId, { type: 'inc.channel.open', id, target } as NappletMessage);
    return sentTo(windowId, 'inc.channel.open.result').find((message) => message.id === id);
  }

  it('is a channel target without a frame, origin registration or hello', () => {
    const { endpoint, received } = host();
    const sessions = runtime.sessionRegistry.getAllEntries().length;
    const result = napOpen('synth', endpoint.id);
    const synth = runtime.getIncEndpointId('synth');

    expect(runtime.sessionRegistry.getAllEntries()).toHaveLength(sessions);
    expect(received).toEqual([{ type: 'inc.channel.opened', channelId: result!.channelId, peer: synth }]);
    expect(result).toEqual({ type: 'inc.channel.open.result', id: 'open', channelId: result!.channelId, peer: endpoint.id });

    const pcm = new Float32Array([0.25, -0.5]);
    runtime.handleMessage('synth', { type: 'inc.channel.emit', channelId: result!.channelId, payload: pcm } as NappletMessage);
    endpoint.send({ type: 'inc.channel.emit', channelId: String(result!.channelId), payload: 'ack' });

    expect(received[1]).toEqual({ type: 'inc.channel.event', channelId: result!.channelId, sender: synth, payload: pcm });
    expect(received[1]!.payload).toBe(pcm);
    expect(sentTo('synth', 'inc.channel.event')).toEqual([
      { type: 'inc.channel.event', channelId: result!.channelId, sender: endpoint.id, payload: 'ack' },
    ]);
  });

  it('opens channels to napplets, which still need inc:channel as targets', () => {
    const { endpoint, received } = host();
    endpoint.send({ type: 'inc.channel.open', id: 'to-synth', target: runtime.getIncEndpointId('synth')! });
    expect(sentTo('synth', 'inc.channel.opened')).toEqual([
      { type: 'inc.channel.opened', channelId: expect.any(String), peer: endpoint.id },
    ]);
    expect(received).toEqual([{ type: 'inc.channel.open.result', id: 'to-synth', channelId: expect.any(String), peer: runtime.getIncEndpointId('synth') }]);

    runtime.aclState.revoke('', 'napp-fx', HASH, 'inc:channel');
    endpoint.send({ type: 'inc.channel.open', id: 'to-fx', target: runtime.getIncEndpointId('fx')! });
    expect(received[1]).toEqual({ type: 'inc.channel.open.result', id: 'to-fx', error: 'target denied' });
    expect(sentTo('fx', 'inc.channel.opened')).toEqual([]);
  });

  it('defers a send made inside deliver so the opener sees its result before any event', () => {
    const { endpoint } = host({
      onDeliver(message) {
        if (message.type === 'inc.channel.opened') {
          endpoint.send({ type: 'inc.channel.emit', channelId: String(message.channelId), payload: 'hello' });
        }
      },
    });
    napOpen('synth', endpoint.id);
    expect(sentTo('synth').map((message) => message.type)).toEqual(['inc.channel.open.result', 'inc.channel.event']);
  });

  it('applies its own channel bound, independent of the per-napplet bound', () => {
    const narrow = host();
    const wide = host({ maxChannels: 40 });
    for (let i = 0; i < 33; i += 1) {
      const windowId = i < 20 ? 'synth' : 'fx';
      narrow.endpoint.send({ type: 'inc.channel.open', id: `n${i}`, target: runtime.getIncEndpointId(windowId)! });
    }
    expect(narrow.received.filter((m) => m.type === 'inc.channel.open.result' && m.error === undefined)).toHaveLength(32);
    expect(narrow.received.at(-1)).toEqual({ type: 'inc.channel.open.result', id: 'n32', error: 'channel limit reached' });
    narrow.endpoint.dispose();

    runtime.sessionRegistry.register('third', createNip5dSessionEntry('third', 'napp-third', HASH));
    for (let i = 0; i < 40; i += 1) {
      const windowId = i < 20 ? 'synth' : i < 30 ? 'fx' : 'third';
      wide.endpoint.send({ type: 'inc.channel.open', id: `w${i}`, target: runtime.getIncEndpointId(windowId)! });
    }
    expect(wide.received.filter((m) => m.type === 'inc.channel.open.result' && m.error === undefined)).toHaveLength(40);
  });

  it.each([0, 4097, 1.5, Number.NaN])('rejects maxChannels %s', (maxChannels) => {
    expect(() => runtime.registerIncHostEndpoint({ deliver() {}, maxChannels })).toThrow(RangeError);
  });

  it.each(['relay.publish', 'inc.emit', 'inc.subscribe', 'inc.unsubscribe'])('rejects a %s send: host endpoints use channels only', (type) => {
    const { endpoint, received } = host();
    runtime.handleMessage('synth', { type: 'inc.subscribe', id: 'sub', topic: 't' } as NappletMessage);
    ctx.sent.length = 0;
    expect(() => endpoint.send({ type, id: 'x', topic: 't', payload: 1 } as unknown as IncHostOutboundMessage)).toThrow(TypeError);
    expect(received).toEqual([]);
    expect(ctx.sent).toEqual([]);
  });

  it('rejects a missing deliver callback', () => {
    expect(() => runtime.registerIncHostEndpoint({} as never)).toThrow(TypeError);
  });

  it('dispose closes its channels as peer destroyed and retires the identifier for good', () => {
    const { endpoint, received } = host();
    const result = napOpen('synth', endpoint.id);
    received.length = 0;
    ctx.sent.length = 0;

    endpoint.dispose();
    endpoint.dispose();
    endpoint.send({ type: 'inc.channel.emit', channelId: String(result!.channelId), payload: 'late' });

    expect(endpoint.disposed).toBe(true);
    expect(sentTo('synth')).toEqual([{ type: 'inc.channel.closed', channelId: result!.channelId, reason: 'peer destroyed' }]);
    expect(received).toEqual([]);
    expect(napOpen('synth', endpoint.id, 'reopen')).toEqual({ type: 'inc.channel.open.result', id: 'reopen', error: 'target not found' });
    const next = host();
    expect(next.endpoint.id).not.toBe(endpoint.id);
  });

  it('keeps a broadcast going when the host disposes itself while receiving it', () => {
    const { endpoint, received } = host({ onDeliver: (message) => { if (message.type === 'inc.channel.event') endpoint.dispose(); } });
    const toHost = napOpen('synth', endpoint.id, 'to-host');
    const toFx = napOpen('synth', runtime.getIncEndpointId('fx')!, 'to-fx');
    ctx.sent.length = 0;

    runtime.handleMessage('synth', { type: 'inc.channel.broadcast', payload: 'tick' } as NappletMessage);

    expect(received.filter((m) => m.type === 'inc.channel.event')).toHaveLength(1);
    expect(sentTo('fx', 'inc.channel.event')).toEqual([
      { type: 'inc.channel.event', channelId: toFx!.channelId, sender: runtime.getIncEndpointId('synth'), payload: 'tick' },
    ]);
    expect(sentTo('synth', 'inc.channel.closed')).toEqual([{ type: 'inc.channel.closed', channelId: toHost!.channelId, reason: 'peer destroyed' }]);
  });

  it('fails an open as target unavailable when deliver throws on inc.channel.opened', () => {
    const throwing = runtime.registerIncHostEndpoint({ deliver() { throw new Error('busy'); } });
    expect(napOpen('synth', throwing.id)).toEqual({ type: 'inc.channel.open.result', id: 'open', error: 'target unavailable' });
  });

  it('closes a channel with a reason instead of dropping an event the host could not receive', () => {
    // napplet/naps#162: the runtime "MUST NOT silently drop a channel message".
    let fail = false;
    const { endpoint } = host({ onDeliver: (message) => { if (fail && message.type === 'inc.channel.event') throw new Error('busy'); } });
    const toHost = napOpen('synth', endpoint.id, 'to-host');
    const toFx = napOpen('synth', runtime.getIncEndpointId('fx')!, 'to-fx');
    fail = true;
    ctx.sent.length = 0;

    expect(() => runtime.handleMessage('synth', { type: 'inc.channel.broadcast', payload: 'tick' } as NappletMessage)).not.toThrow();

    expect(sentTo('synth')).toEqual([{ type: 'inc.channel.closed', channelId: toHost!.channelId, reason: 'delivery failed' }]);
    expect(sentTo('fx', 'inc.channel.event')).toHaveLength(1);
    runtime.handleMessage('synth', { type: 'inc.channel.list', id: 'synth-list' } as NappletMessage);
    expect(sentTo('synth', 'inc.channel.list.result')).toEqual([
      { type: 'inc.channel.list.result', id: 'synth-list', channels: [{ id: toFx!.channelId, peer: runtime.getIncEndpointId('fx') }] },
    ]);
  });

  it('closes an emitted channel with a reason to both endpoints when the host cannot receive it', () => {
    let fail = false;
    const { endpoint, received } = host({ onDeliver: (message) => { if (fail && message.type === 'inc.channel.event') throw new Error('busy'); } });
    const opened = napOpen('synth', endpoint.id);
    fail = true;
    ctx.sent.length = 0;
    received.length = 0;

    expect(() => runtime.handleMessage('synth', { type: 'inc.channel.emit', channelId: opened!.channelId, payload: 1 } as NappletMessage)).not.toThrow();

    const closed = { type: 'inc.channel.closed', channelId: opened!.channelId, reason: 'delivery failed' };
    expect(sentTo('synth')).toEqual([closed]);
    expect(received.map((message) => message.type)).toEqual(['inc.channel.event', 'inc.channel.closed']);
    expect(received[1]).toEqual(closed);
    runtime.handleMessage('synth', { type: 'inc.channel.emit', channelId: opened!.channelId, payload: 2 } as NappletMessage);
    expect(received).toHaveLength(2);
  });

  it('lists its channels and sees napplet peers destroyed', () => {
    const { endpoint, received } = host();
    const result = napOpen('synth', endpoint.id);
    endpoint.send({ type: 'inc.channel.list', id: 'list' });
    expect(received.at(-1)).toEqual({ type: 'inc.channel.list.result', id: 'list', channels: [{ id: result!.channelId, peer: runtime.getIncEndpointId('synth') }] });

    runtime.destroyWindow('synth');
    expect(received.at(-1)).toEqual({ type: 'inc.channel.closed', channelId: result!.channelId, reason: 'peer destroyed' });
  });

  it('cannot be confused with a window whose id equals its identifier', () => {
    const { endpoint, received } = host();
    runtime.sessionRegistry.register(endpoint.id, createNip5dSessionEntry(endpoint.id, 'napp-shadow', HASH));
    const result = napOpen('synth', endpoint.id);
    expect(result?.peer).toBe(endpoint.id);
    expect(received[0]?.type).toBe('inc.channel.opened');
    expect(sentTo(endpoint.id, 'inc.channel.opened')).toEqual([]);
  });

  it('is not checked against the ACL for its own requests', () => {
    const check = vi.spyOn(runtime.aclState, 'check');
    const { endpoint, received } = host();
    for (let i = 0; i < 50; i += 1) endpoint.send({ type: 'inc.channel.list', id: `l${i}` });
    expect(received).toHaveLength(50);
    expect(check).not.toHaveBeenCalled();
  });

  it('is disposed by runtime.destroy()', () => {
    const { endpoint, received } = host();
    napOpen('synth', endpoint.id);
    received.length = 0;
    runtime.destroy();
    expect(endpoint.disposed).toBe(true);
    endpoint.send({ type: 'inc.channel.list', id: 'after' });
    expect(received).toEqual([]);
  });
});

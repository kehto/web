// napplet/naps #170 6a8139c and Web projection prerequisite #166 e52e453.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NappletMessage } from '@napplet/core';
import { createRuntime } from './runtime.js';
import { createMockRuntimeAdapter, createNip5dSessionEntry } from './test-utils.js';
import { createFlowService } from './flow/service.js';
import { FlowBudget } from './flow/budget.js';
import type { FlowInboundMessage, FlowObserver, FlowService, FlowTransport, FlowValue } from './flow/types.js';

// Runtime sources compile without the DOM library. Node supplies this Web primitive in tests.
declare function structuredClone<T>(message: T, options: { transfer: ArrayBuffer[] }): T;

const offer = { format: 'example.luminance', ticksPerSecond: 25, capacity: 2 };
const entry = (id: string, dTag = '') => createNip5dSessionEntry(id, dTag, 'a'.repeat(64));
const observer = () => ({ onSignal: vi.fn(), onResult: vi.fn(), onClosed: vi.fn() });
const runtimes: ReturnType<typeof createRuntime>[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.destroy();
  vi.restoreAllMocks();
});

function fixture(flow: FlowService = createFlowService()) {
  const sink = observer();
  const wire: FlowInboundMessage[] = [];
  const allowed = vi.fn(() => true);
  const current = vi.fn(() => true);
  const post = vi.fn<FlowTransport['post']>((message, transfer) => {
    wire.push(structuredClone(message, { transfer: [...transfer ?? []] }));
  });
  const { hooks, sent } = createMockRuntimeAdapter({
    services: { flow },
    isDomainAllowed: allowed,
    captureFlowTransport: () => ({ supportsTransfer: true, isCurrent: current, post }),
  });
  const runtime = createRuntime(hooks);
  runtimes.push(runtime);
  runtime.sessionRegistry.register('a', entry('a'));
  const open = (id = 'a', listener: FlowObserver = sink) => flow.open(id, offer, listener)!;
  const receive = (message: object) => runtime.handleMessage('a', message);
  return { runtime, hooks, open, receive, flow, wire, sent, sink, allowed, current, post };
}

describe('NAP-FLOW host clock and lifecycle', () => {
  it('implements the draft vectors, including repeated ticks, out-of-order results and cancellation races', () => {
    const { wire, open, sink, receive } = fixture();
    const flow = open();
    const { flowId } = flow;
    expect(Object.isFrozen(flow)).toBe(true);
    expect(flow.signal({ width: 96 })).toBe(true);
    const a = flow.pull(20, 1, null)!;
    const b = flow.pull(21, 1, null)!;
    expect(flow.outstanding).toBe(2);
    expect(flow.pull(22, 1, null)).toBeNull();
    receive({ type: 'flow.signal', flowId, payload: 'working' });
    expect(sink.onSignal).toHaveBeenCalledWith('working');
    expect(flow.outstanding).toBe(2);
    sink.onResult.mockImplementationOnce(() => expect(flow.outstanding).toBe(1));
    receive({ type: 'flow.pull.result', flowId, id: b, payload: { luma: 0.42 } });
    expect(flow.cancel(b)).toBe(false);
    expect(flow.cancel(a, 'expired')).toBe(true);
    expect(flow.cancel(a)).toBe(false);
    const late = vi.fn(() => { throw new Error('stale output inspected'); });
    receive({ type: 'flow.pull.result', flowId, id: a, get payload() { return late(); } });
    receive({ type: 'flow.pull.result', flowId, id: b, payload: 42, error: 'late' });
    expect(late).not.toHaveBeenCalled();
    const c = flow.pull(20, 1, null);
    expect(new Set([a, b, c]).size).toBe(3);
    receive({ type: 'flow.pull.result', flowId, id: c, error: 'frame unavailable' });
    expect(sink.onResult.mock.calls).toEqual([[{ id: b, payload: { luma: 0.42 } }], [{ id: c, error: 'frame unavailable' }]]);
    receive({ type: 'flow.close', flowId });
    receive({ type: 'flow.close', flowId });
    expect(flow.close()).toBe(false);
    expect(flow.signal(null)).toBe(false);
    expect(flow.pull(1, 1, null)).toBeNull();
    expect(sink.onClosed.mock.calls).toEqual([['closed']]);
    expect(wire).toEqual([
      { type: 'flow.opened', flowId, ...offer },
      { type: 'flow.signal', flowId, payload: { width: 96 } },
      { type: 'flow.pull', flowId, id: a, start: 20, length: 1, payload: null },
      { type: 'flow.pull', flowId, id: b, start: 21, length: 1, payload: null },
      { type: 'flow.cancel', flowId, pullId: a, reason: 'expired' },
      { type: 'flow.pull', flowId, id: c, start: 20, length: 1, payload: null },
      { type: 'flow.closed', flowId, reason: 'closed' },
    ]);
  });

  it('keeps network and signer operations inert even with other domains granted', () => {
    const { hooks, runtime, open, receive, sink, sent } = fixture();
    const signer = vi.spyOn(hooks.auth, 'getSigner');
    const publish = vi.spyOn(hooks.relayPool!, 'publish');
    const subscribe = vi.spyOn(hooks.relayPool!, 'subscribe');
    const sign = vi.fn();
    const prompt = vi.fn();
    runtime.registerService('keys', { descriptor: { name: 'keys', version: '1' }, handleMessage: sign });
    runtime.registerConsentHandler(prompt);
    const request = { type: 'keys.signEvent', nested: { type: 'relay.publish', url: 'https://example.invalid' } };
    const flow = open();
    const { flowId } = flow;
    const id = flow.pull(0, 1, request)!;
    receive({ type: 'flow.signal', flowId, payload: request });
    receive({ type: 'flow.pull.result', flowId, id, payload: request });
    receive({ type: 'flow.pull.result', flowId, id: flow.pull(0, 1, null), error: request.nested.url });
    expect(flow.cancel(flow.pull(0, 1, null)!)).toBe(true);
    expect(flow.close()).toBe(true);
    expect(sink.onSignal).toHaveBeenCalledWith(request);
    expect(sink.onResult).toHaveBeenCalledWith({ id, payload: request });
    for (const spy of [signer, publish, subscribe, sign, prompt]) expect(spy).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it('binds duplicate and empty identifiers to independent registrations, replacing no work', () => {
    const { runtime, open, sink, receive, wire } = fixture();
    runtime.sessionRegistry.register('b', entry('b'));
    const a = open();
    const b = open('b');
    const id = a.pull(0, 1, true);
    expect(b.pull(0, 1, true)).toBe(id);
    const result = { type: 'flow.pull.result', flowId: b.flowId, id, payload: 2, target: 'a', windowId: 'a' };
    receive(result);
    receive({ type: 'flow.unrecognized', flowId: a.flowId });
    runtime.handleMessage('unknown', result);
    expect(sink.onResult).not.toHaveBeenCalled();
    runtime.handleMessage('b', result);
    expect(sink.onResult).toHaveBeenCalledWith({ id, payload: 2 });
    expect(wire).toHaveLength(4);
    runtime.sessionRegistry.register('a', entry('a'));
    const replacement = open();
    expect(replacement.flowId).not.toBe(a.flowId);
    expect(a.outstanding).toBe(0);
    expect(a.pull(0, 2, null)).toBeNull();
    expect(wire.some(m => m.type === 'flow.closed' && m.flowId === a.flowId)).toBe(false);
    receive({ ...result, flowId: a.flowId });
    expect(sink.onResult).toHaveBeenCalledTimes(1);
    runtime.sessionRegistry.unregister('a');
    runtime.sessionRegistry.clear();
    expect(sink.onClosed.mock.calls).toEqual([['revoked'], ['revoked'], ['revoked']]);
  });

  it('rejects invalid offers, intervals and missing or stale grants without posting', () => {
    const { open, flow, sink, allowed, current, wire } = fixture();
    expect(open('unbound')).toBeNull();
    for (const invalid of [{ format: '' }, { capacity: 0 }, { capacity: 1025 }, { ticksPerSecond: 1.5 }]) {
      expect(flow.open('a', { ...offer, ...invalid }, sink)).toBeNull();
    }
    allowed.mockReturnValueOnce(false);
    expect(open()).toBeNull();
    current.mockReturnValueOnce(false);
    expect(open()).toBeNull();
    expect(wire).toHaveLength(0);
    const handle = open();
    for (const [start, length] of [[-1, 1], [1, 0], [1, 0.1], [Number.MAX_SAFE_INTEGER, 1]]) {
      expect(handle.pull(start, length, null)).toBeNull();
    }
    expect(handle.outstanding).toBe(0);
    expect(wire).toHaveLength(1);
    allowed.mockReturnValue(false);
    expect(handle.signal(null)).toBe(false);
    expect(sink.onClosed).toHaveBeenCalledWith('revoked');
  });

  it('requires an attached, transfer-capable transport and a current host policy decision', () => {
    const authorize = vi.fn(() => false);
    const flow = createFlowService({ authorize });
    expect(flow.open('a', offer, observer())).toBeNull();
    const { open, wire, runtime } = fixture(flow);
    expect(open()).toBeNull();
    authorize.mockImplementationOnce(() => { throw new Error('unavailable'); });
    expect(open()).toBeNull();
    authorize.mockImplementationOnce(() => { runtime.sessionRegistry.register('a', entry('a')); return true; });
    expect(open()).toBeNull();
    expect(wire).toHaveLength(0);
    runtime.destroy();
    const { hooks } = createMockRuntimeAdapter({ services: { flow }, isDomainAllowed: () => true });
    const copyOnly = createRuntime(hooks);
    copyOnly.sessionRegistry.register('a', entry('a'));
    expect(open()).toBeNull();
    copyOnly.destroy();
  });

  it('rejects accidental service sharing without revoking the original registration', () => {
    const { open, flow, sink, receive } = fixture();
    const { flowId } = open();
    const other = fixture(flow);
    expect(other.runtime.hasService('flow')).toBe(false);
    other.receive({ type: 'flow.close', flowId });
    other.runtime.destroy();
    expect(sink.onClosed).not.toHaveBeenCalled();
    receive({ type: 'flow.close', flowId });
    expect(sink.onClosed).toHaveBeenCalledWith('closed');
  });

  it('only dispatches a host service response on an explicitly granted source', () => {
    const closed = { type: 'flow.closed', flowId: 'v', reason: 'closed' } as NappletMessage;
    const handleMessage = vi.fn((_id: string, _message: NappletMessage, send: (msg: NappletMessage) => void) => send(closed));
    const { hooks, sent } = createMockRuntimeAdapter({
      services: { flow: { descriptor: { name: 'flow', version: '0.1.0' }, handleMessage } },
    });
    const runtime = createRuntime(hooks);
    runtimes.push(runtime);
    runtime.sessionRegistry.register('a', entry('a'));
    runtime.sessionRegistry.register('b', entry('b'));
    const close = { type: 'flow.close', flowId: 'v', target: 'b' };
    runtime.handleMessage('a', close);
    expect(handleMessage).not.toHaveBeenCalled();
    hooks.isDomainAllowed = (id, domain) => id === 'a' && domain === 'flow';
    runtime.handleMessage('a', close);
    expect(handleMessage).toHaveBeenCalledOnce();
    expect(sent).toEqual([{ windowId: 'a', message: closed }]);
  });

  it('applies ACL blocks and service teardown synchronously, including reentrant observers', () => {
    const { open, runtime, sink } = fixture();
    const first = open();
    expect(first.pull(10, 1, 5)).toBeTruthy();
    const reentrant = vi.fn(() => open());
    sink.onClosed.mockImplementationOnce(reentrant);
    open();
    runtime.aclState.block('', '', 'a'.repeat(64));
    expect(reentrant).toHaveReturnedWith(null);
    expect(first.outstanding).toBe(0);
    expect(sink.onClosed.mock.calls).toEqual([['revoked'], ['revoked']]);
    expect(open()).toBeNull();
    runtime.aclState.unblock('', '', 'a'.repeat(64));
    open();
    runtime.unregisterService('flow');
    expect(sink.onClosed).toHaveBeenCalledTimes(3);
    expect(open()).toBeNull();
  });

  it('accepts sustained credit-paced work and bounds live flows per registration', () => {
    const { open, receive } = fixture();
    const handle = open();
    for (let i = 0; i < 2048; i++) {
      const id = handle.pull(i, 1, null);
      receive({ type: 'flow.pull.result', id, flowId: handle.flowId, payload: null });
    }
    expect(handle.outstanding).toBe(0);
    for (let i = 1; i < 256; i++) expect(open()).toBeTruthy();
    expect(open()).toBeNull();
    expect(handle.close()).toBe(true);
    expect(open()).toBeTruthy();
  });

  it('releases every withdrawn flow and its pulls before admitting a fresh processor', () => {
    const { open, receive, runtime, sink } = fixture();
    const processors = Array.from({ length: 256 }, () => open());
    for (const processor of processors) expect(processor.pull(0, 1, null)).toBeTruthy();
    expect(open()).toBeNull();
    runtime.sessionRegistry.unregister('a');
    for (const processor of processors) expect(processor.outstanding).toBe(0);
    expect(sink.onClosed).toHaveBeenCalledTimes(256);
    expect(sink.onClosed).toHaveBeenLastCalledWith('revoked');
    runtime.sessionRegistry.register('a', entry('a'));
    const fresh = open();
    const pullId = fresh.pull(1, 1, null);
    expect(pullId).toBeTruthy();
    receive({ type: 'flow.pull.result', flowId: fresh.flowId, id: pullId, payload: 'fresh' });
    expect(sink.onResult).toHaveBeenLastCalledWith({ id: pullId, payload: 'fresh' });
  });
});

describe('NAP-FLOW data and errors', () => {
  it('retains aliasing, backing bytes and offsets, snapshots by default, and transfers atomically', () => {
    const { open, wire } = fixture();
    const handle = open();
    const raw = new ArrayBuffer(16);
    const view = new Float32Array(raw, 4, 2);
    new Uint32Array(raw).set([0xcafe, 0x7fa12345, 0x80000000, 0xdead]);
    const data = { raw, view, alias: view };
    expect(handle.signal(data, { transfer: [] })).toBe(true);
    new Uint32Array(raw)[0] = 0xabba;
    expect(handle.pull(0, 1, data, { transfer: [raw] })).toBeTruthy();
    expect(raw.byteLength).toBe(0);
    for (const [index, first] of [[1, 0xcafe], [2, 0xabba]]) {
      const envelope = wire[index];
      if (!('payload' in envelope)) throw new Error('missing data');
      const payload = envelope.payload as typeof data;
      expect(payload.view).toBeInstanceOf(Float32Array);
      expect(payload.view).toBe(payload.alias);
      expect(payload.view.buffer).toBe(payload.raw);
      expect(payload.view.byteOffset).toBe(4);
      expect(payload.view.length).toBe(2);
      expect(Array.from(new Uint32Array(payload.raw))).toEqual([first, 0x7fa12345, 0x80000000, 0xdead]);
      expect(envelope).not.toHaveProperty('transfer');
    }
    const a = new ArrayBuffer(2);
    const b = new ArrayBuffer(2);
    expect(() => handle.signal([a, b], { transfer: [a, a] })).toThrow(TypeError);
    expect(() => handle.pull(1, 1, a, { transfer: [b] })).toThrow(TypeError);
    expect(() => handle.signal(raw)).toThrow(TypeError);
    expect(() => handle.signal(Number.NaN)).toThrow(TypeError);
    expect(() => handle.signal([a, raw], { transfer: [a, raw] })).toThrow(TypeError);
    expect(a.byteLength).toBe(2);
    expect(b.byteLength).toBe(2);
    handle.pull(1, 1, null);
    expect(handle.pull(2, 1, a, { transfer: [a] })).toBeNull();
    expect(a.byteLength).toBe(2);
    expect(handle.signal(new Uint8Array(a), { transfer: [a] })).toBe(true);
    expect(a.byteLength).toBe(0);
  });

  it.each([
    { type: 'flow.pull.result', payload: null, error: 'two outcomes' },
    { type: 'flow.pull.result', error: '' },
    { type: 'flow.pull.result', error: 1 },
    { type: 'flow.pull.result' },
    { type: 'flow.pull.result', payload: new DataView(new ArrayBuffer(4)) },
    { type: 'flow.pull.result', id: '', payload: true },
    { type: 'flow.signal' }, { type: 'flow.signal', payload: new Date() },
    { type: 'flow.opened' }, { type: 'flow.pull' }, { type: 'flow.cancel' }, { type: 'flow.closed' },
  ])('ends the live processor on malformed or wrong-direction $type', bad => {
    const { open, sink, receive } = fixture();
    const handle = open();
    const id = handle.pull(0, 1, null);
    receive({ flowId: handle.flowId, id, ...bad });
    expect(handle.outstanding).toBe(0);
    expect(sink.onClosed.mock.calls).toEqual([['invalid']]);
    expect(sink.onResult).not.toHaveBeenCalled();
  });

  it('refuses oversized sends locally and retires oversized deliveries as overloaded', () => {
    const { open, sink, receive } = fixture();
    const handle = open();
    let deep: FlowValue = 'x';
    for (let i = 0; i < 33; i++) deep = [deep];
    expect(handle.signal(deep)).toBe(false);
    expect(handle.pull(1, 1, deep)).toBeNull();
    receive({ type: 'flow.signal', flowId: handle.flowId, payload: deep });
    const other = open();
    receive({ type: 'flow.pull.result', flowId: other.flowId, id: other.pull(0, 1, true), error: 'x'.repeat(65537) });
    expect(sink.onClosed.mock.calls).toEqual([['overloaded'], ['overloaded']]);
  });

  it('limits signals independently of credits and rejects overrun before moving buffers', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(2000);
    const { open, sink, receive } = fixture();
    const handle = open();
    const message = { type: 'flow.signal', flowId: handle.flowId, payload: 1 };
    for (let i = 0; i < 4096; i++) handle.signal(i);
    const raw = new ArrayBuffer(4);
    expect(handle.signal(raw, { transfer: [raw] })).toBe(false);
    expect(raw.byteLength).toBe(4);
    expect(handle.pull(1, 1, true)).toBeTruthy();
    handle.close();
    const another = open();
    expect(another.signal(null)).toBe(false);
    clock.mockReturnValue(3000);
    expect(another.signal(true)).toBe(true);
    for (let i = 0; i <= 4096; i++) receive({ ...message, flowId: another.flowId });
    expect(sink.onSignal).toHaveBeenCalledTimes(4096);
    expect(sink.onClosed).toHaveBeenCalledWith('overloaded');
  });

  it('releases pending bytes separately from each direction of control traffic', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(2000);
    const budget = new FlowBudget();
    const maximum = 256 * 1024 * 1024;
    expect(budget.reserve(maximum)).toBe(true);
    expect(budget.reserve(1)).toBe(false);
    budget.release(1);
    expect(budget.reserve(1)).toBe(true);
    expect(budget.outgoing.take(maximum)).toBe(true);
    expect(budget.outgoing.take(1)).toBe(false);
    expect(budget.incoming.take(maximum)).toBe(true);
    now.mockReturnValue(1000);
    expect(budget.incoming.take(1)).toBe(true);
    expect(budget.reserve(1)).toBe(false);
  });

  it('moves only verified buffers, including when the supplied array has a custom iterator', () => {
    const { open } = fixture();
    const handle = open();
    const input = new ArrayBuffer(16);
    const other = new ArrayBuffer(1);
    const transfer = [input];
    Object.defineProperty(transfer, Symbol.iterator, { value: () => [other].values() });
    expect(handle.signal(input, { transfer })).toBe(true);
    expect(input.byteLength).toBe(0);
    expect(other.byteLength).toBe(1);
    expect(() => handle.signal(null, { transfer: Array(65_537) })).toThrow(TypeError);
  });

  it('distinguishes refusal before opening from failure after handoff', () => {
    const { open, sink, post } = fixture();
    post.mockReturnValueOnce(false);
    expect(open()).toBeNull();
    expect(sink.onClosed).not.toHaveBeenCalled();
    const handle = open();
    handle.pull(0, 1, 7);
    post.mockImplementation(() => { throw new Error('port lost'); });
    expect(handle.signal(42)).toBe(false);
    expect(handle.outstanding).toBe(0);
    expect(sink.onClosed.mock.calls).toEqual([['failed']]);
  });

  it('discards unaddressed messages and keeps independent capability revocations local', () => {
    const { open, flow, receive, sink } = fixture();
    const handle = open();
    const id = handle.pull(0, 1, null);
    receive({ type: 'flow.close' });
    receive({ type: 'flow.pull.result', flowId: 1, id, payload: 0 });
    flow.onCapabilityRevoked?.('a', 'relay:read');
    expect(handle.outstanding).toBe(1);
    expect(sink.onClosed).not.toHaveBeenCalled();
    expect(sink.onResult).not.toHaveBeenCalled();
    flow.onCapabilityRevoked?.('a', null);
    expect(handle.outstanding).toBe(0);
    expect(sink.onClosed.mock.calls).toEqual([['revoked']]);
  });

  it('fails closed on a broken transport or a policy exception while receiving work', () => {
    const { open, post, current, sink, receive } = fixture();
    const sending = open();
    post.mockReturnValueOnce(false);
    expect(sending.pull(1, 1, null)).toBeNull();
    expect(sending.outstanding).toBe(0);
    const waiting = open();
    const id = waiting.pull(1, 1, null);
    current.mockImplementationOnce(() => { throw new Error('registration lookup lost'); });
    receive({ type: 'flow.pull.result', flowId: waiting.flowId, id, payload: 3 });
    expect(waiting.outstanding).toBe(0);
    expect(sink.onResult).not.toHaveBeenCalled();
    expect(sink.onClosed.mock.calls).toEqual([['failed'], ['failed']]);
  });

  it('ends a flow when listeners fail without interrupting sibling teardown', () => {
    const { open, sink, receive, runtime } = fixture();
    const absent = open('a', { onResult: sink.onResult, onClosed: sink.onClosed });
    receive({ type: 'flow.signal', flowId: absent.flowId, payload: null });
    sink.onResult.mockImplementation(() => { throw new Error('handler failure'); });
    const active = open();
    receive({ type: 'flow.pull.result', id: active.pull(1, 1, null), flowId: active.flowId, payload: null });
    expect(sink.onClosed.mock.calls).toEqual([['failed'], ['failed']]);
    sink.onClosed.mockImplementationOnce(() => { throw new Error('already detached'); });
    open();
    open();
    runtime.revokeFlows('a');
    expect(sink.onClosed).toHaveBeenCalledTimes(4);
  });
});

// napplet/naps #170 6a8139c and #166 e52e453. Exercise the exact pinned
// expression through a real private port and its serialized Web bootstrap.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FLOW_BINDING_SOURCE } from './flow-binding.js';
import { installFlow, renderFlowInstaller, type FlowInstaller } from './flow-installer.js';
import { renderNappletNamespacePrelude } from './napplet-namespace.js';

interface Handle {
  flowId: string;
  onSignal(listener: (message: unknown) => void): void;
  onPull(listener: (work: { id: string; payload: Uint8Array }) => void): void;
  onCancel(listener: (message: unknown) => void): void;
  onClosed(listener: (reason: string) => void): void;
  reply(id: string, value: unknown, options?: { transfer: readonly ArrayBuffer[] }): boolean;
  signal(value: unknown, options?: { transfer: readonly ArrayBuffer[] }): boolean;
  close(): boolean;
}

interface Guest {
  flow: { onOpened(listener: (flow: Handle) => void): () => void };
}

const ports: MessagePort[] = [];
afterEach(() => {
  for (const port of ports.splice(0)) port.close();
});

function load(scheduler?: { postTask(callback: () => void): void }, timer: (callback: () => void) => unknown = setTimeout) {
  const postMessage = vi.fn((_message: object, _origin: string, _ports: MessagePort[]) => undefined);
  const target = { parent: { postMessage }, MessageChannel, setTimeout: timer, scheduler, napplet: {} as Guest };
  const script = renderNappletNamespacePrelude({ domains: ['flow', 'flow'] });
  const body = script.match(/<script[^>]*>([\s\S]*)<\/script>/)?.[1];
  if (!body) throw new Error('injection missing');
  new Function('window', body)(target);
  expect(postMessage).toHaveBeenCalledTimes(1);
  const [message, origin, transferred] = postMessage.mock.calls[0];
  expect([message, origin]).toEqual([{ type: 'napplet.hello' }, '*']);
  expect(transferred).toHaveLength(1);
  const [port] = transferred;
  ports.push(port);
  const received: object[] = [];
  port.onmessage = event => received.push(event.data);
  return { target, port, received };
}

const opened = { type: 'flow.opened', flowId: 'v', format: 'example.thumbnail', ticksPerSecond: 25, capacity: 2 };

describe('authorized prelude', () => {
  it.each(['timer', 'scheduler'])('captures data and replies across a %s task, even with shadowed port methods', async mode => {
    const { port1, port2 } = new MessageChannel();
    ports.push(port1, port2);
    const post = vi.spyOn(port1, 'postMessage');
    const read = vi.fn();
    const dispose = vi.fn();
    const api = Object.freeze({});
    const snapshot = [new ArrayBuffer(8)];
    const install = installFlow((send, schedule) => ({
      api, dispose,
      receive(value) {
        schedule(() => {
          read(value);
          send({ bytes: snapshot[0] }, snapshot);
          send({ done: true });
        });
      },
    }));
    const target = { setTimeout } as Window;
    const postTask = vi.fn(async (callback: () => void) => { setTimeout(callback, 0); });
    if (mode === 'scheduler') Object.assign(target, { scheduler: { postTask } });
    expect(install(target, port1)).toBe(api);
    port1.postMessage = vi.fn();
    const event = new MessageEvent('message', { data: opened });
    const shadow = vi.fn();
    Object.defineProperty(event, 'data', { get: shadow });
    port1.dispatchEvent(event);
    expect(read).not.toHaveBeenCalled();
    expect(shadow).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(read).toHaveBeenCalledWith(opened));
    expect(port1.postMessage).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[0][1]).toBe(snapshot);
    expect(snapshot[0].byteLength).toBe(0);
    expect(post.mock.calls[1]).toEqual([{ done: true }]);
    port1.dispatchEvent(new MessageEvent('messageerror'));
    expect(dispose).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(dispose).toHaveBeenCalledWith('failed'));
    if (mode === 'scheduler') expect(postTask).toHaveBeenCalledWith(expect.any(Function), { priority: 'user-blocking' });
  });

  it.each([
    { event: 'messageerror', reason: 'failed' },
    { event: 'close', reason: 'revoked' },
  ] as const)('closes direct installFlow work before $event disposal', ({ event, reason }) => {
    const tasks: Array<() => void> = [];
    const { port1, port2 } = new MessageChannel();
    ports.push(port1, port2);
    const post = vi.spyOn(port1, 'postMessage');
    const receive = vi.fn();
    const dispose = vi.fn();
    let send: (message: object, transfer?: ArrayBuffer[]) => boolean = () => false;
    let schedule: (callback: () => void) => void = () => undefined;
    const install = installFlow((capturedSend, capturedSchedule) => {
      send = capturedSend;
      schedule = capturedSchedule;
      return { api: Object.freeze({}), receive, dispose };
    });
    const target = { setTimeout(callback: () => void) { tasks.push(callback); return 0; } } as Window;
    install(target, port1);
    const before = new ArrayBuffer(4);
    expect(send({ before: true }, [before])).toBe(true);
    expect(before.byteLength).toBe(0);
    const skipped = vi.fn();
    schedule(skipped);
    port1.dispatchEvent(new MessageEvent('message', { data: { before: true } }));
    expect(receive).toHaveBeenCalledOnce();
    port1.dispatchEvent(new Event(event));
    port1.dispatchEvent(new Event(event));
    const after = new ArrayBuffer(4);
    expect(send({ after: true }, [after])).toBe(false);
    expect(after.byteLength).toBe(4);
    port1.dispatchEvent(new MessageEvent('message', { data: { after: true } }));
    expect(receive).toHaveBeenCalledOnce();
    while (tasks.length) tasks.shift()?.();
    expect(skipped).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledWith(reason);
    expect(post).toHaveBeenCalledOnce();
  });

  it('only injects the pinned bytes for a granted processor and protects its API', () => {
    expect(renderNappletNamespacePrelude({ domains: ['inc', 'shell'] })).not.toContain(FLOW_BINDING_SOURCE);
    expect(renderNappletNamespacePrelude({ domains: ['flow'] })).toContain(FLOW_BINDING_SOURCE);
    const { target } = load();
    const api = target.napplet.flow;
    expect(Object.keys(target.napplet)).toEqual(['flow']);
    expect(Object.keys(api)).toEqual(['onOpened']);
    expect(Object.isFrozen(api)).toBe(true);
    Reflect.deleteProperty(target.napplet, 'flow');
    Reflect.set(target.napplet, 'flow', {});
    Reflect.defineProperty(target.napplet, 'flow', { value: {} });
    Reflect.set(target, 'napplet', { flow: {}, inc: {} });
    expect(target.napplet.flow).toBe(api);
    expect(Object.keys(target.napplet)).toEqual(['flow']);
  });

  it('holds a late opening, suppresses cancelled work and moves replies over the same port', async () => {
    const { port, target, received } = load();
    const active: Handle[] = [];
    port.postMessage(opened);
    const send = (id: string) => port.postMessage({
      type: 'flow.pull', flowId: 'v', id, start: 5, length: 1, payload: new Uint8Array([5, 6]),
    });
    send('discard');
    send('deliver');
    port.postMessage({ type: 'flow.cancel', flowId: 'v', pullId: 'discard', reason: 'expired' });
    port.postMessage({ type: 'flow.signal', flowId: 'v', payload: { type: 'keys.signEvent' } });
    target.napplet.flow.onOpened(handle => active.push(handle));
    await vi.waitFor(() => expect(active).toHaveLength(1));
    const [handle] = active;
    const signal = vi.fn();
    handle.onSignal(signal);
    await vi.waitFor(() => expect(signal).toHaveBeenCalledWith({ type: 'keys.signEvent' }));
    const work: string[] = [];
    handle.onPull(({ id, payload }) => {
      work.push(id);
      expect(payload).toEqual(new Uint8Array([5, 6]));
      const transfer = [payload.buffer as ArrayBuffer];
      Object.defineProperty(transfer, Symbol.iterator, { value: () => { throw new Error('caller iterator'); } });
      expect(handle.reply(id, payload, { transfer })).toBe(true);
      expect(payload.byteLength).toBe(0);
      expect(handle.reply(id, null)).toBe(false);
    });
    expect(work).toEqual(['deliver']);
    const cancelled = vi.fn();
    handle.onCancel(cancelled);
    send('in-progress');
    await vi.waitFor(() => expect(work).toContain('in-progress'));
    expect(cancelled).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(received).toHaveLength(2));
    expect(received[0]).toEqual({ type: 'flow.pull.result', flowId: 'v', id: 'deliver', payload: new Uint8Array([5, 6]) });
    expect(handle.close()).toBe(true);
    expect(handle.close()).toBe(false);
    await vi.waitFor(() => expect(received[2]).toEqual({ type: 'flow.close', flowId: 'v' }));
  });

  it('captures task scheduling and revokes pending work on transport loss', async () => {
    const postTask = vi.fn((callback: () => void) => { setTimeout(callback, 0); });
    const scheduler = { postTask };
    const { port, target } = load(scheduler);
    scheduler.postTask = vi.fn();
    const active: Handle[] = [];
    const cancelled = vi.fn();
    const work = vi.fn();
    target.napplet.flow.onOpened(handle => {
      active.push(handle);
      handle.onCancel(cancelled);
      handle.onPull(work);
    });
    port.postMessage(opened);
    port.postMessage({ type: 'flow.pull', flowId: 'v', id: 'p', start: 0, length: 1, payload: null });
    await vi.waitFor(() => expect(work).toHaveBeenCalledTimes(1));
    port.postMessage({ type: 'flow.cancel', flowId: 'v', pullId: 'p', reason: 'cancelled' });
    await vi.waitFor(() => expect(cancelled).toHaveBeenCalledWith({ pullId: 'p', reason: 'cancelled' }));
    expect(active[0].reply('p', 2)).toBe(false);
    const closed = vi.fn();
    active[0].onClosed(closed);
    port.close();
    await vi.waitFor(() => expect(closed.mock.calls).toEqual([['revoked']]));
    expect(active[0].signal(null)).toBe(false);
    expect(postTask).toHaveBeenCalled();
    expect(scheduler.postTask).not.toHaveBeenCalled();
  });

  it('keeps explicit queued terminals, drops retired work, and admits a fresh flow', async () => {
    const tasks: Array<() => void> = [];
    const { port1, port2 } = new MessageChannel();
    ports.push(port1, port2);
    const received: object[] = [];
    port2.onmessage = event => received.push(event.data);
    const install = new Function(`return ${renderFlowInstaller()}`)() as FlowInstaller;
    const target = { setTimeout(callback: () => void) { tasks.push(callback); return 0; } } as Window;
    const active: Handle[] = [];
    const flow = install(target, port1) as Guest['flow'];
    flow.onOpened(handle => active.push(handle));
    const deliver = (message: object) => port1.dispatchEvent(new MessageEvent('message', { data: message }));
    for (let index = 0; index < 256; index++) deliver({ ...opened, flowId: `v${index}` });
    expect(tasks).toHaveLength(1);
    tasks.shift()?.();
    expect(active).toHaveLength(256);
    const closed = active.map(() => vi.fn());
    active.forEach((handle, index) => handle.onClosed(closed[index]));
    const signal = vi.fn();
    active[0].onSignal(signal);
    for (let index = 0; index < 1024; index++) {
      deliver({ type: 'flow.signal', flowId: `v${index % 256}`, payload: index });
    }
    expect(tasks).toHaveLength(1);
    deliver({ ...opened, flowId: 'overloaded' });
    for (let index = 0; index < 256; index++) {
      deliver({ type: 'flow.closed', flowId: `v${index}`, reason: index === 0 ? 'failed' : 'revoked' });
    }
    tasks.shift()?.();
    await vi.waitFor(() => expect(received).toContainEqual({ type: 'flow.close', flowId: 'overloaded' }));
    expect(signal).not.toHaveBeenCalled();
    expect(closed[0].mock.calls).toEqual([['failed']]);
    expect(closed.slice(1).every(listener => listener.mock.calls.length === 1 && listener.mock.calls[0][0] === 'revoked')).toBe(true);
    const late = vi.fn();
    active[0].onClosed(late);
    expect(late.mock.calls).toEqual([['failed']]);
    deliver({ ...opened, flowId: 'fresh' });
    expect(tasks).toHaveLength(1);
    tasks.shift()?.();
    const fresh = active.at(-1);
    expect(fresh?.flowId).toBe('fresh');
    expect(fresh?.signal('ready')).toBe(true);
    await vi.waitFor(() => expect(received).toContainEqual({ type: 'flow.signal', flowId: 'fresh', payload: 'ready' }));
  });

  it.each([
    { event: 'messageerror', reason: 'failed' },
    { event: 'close', reason: 'revoked' },
  ] as const)('closes the serialized FLOW gate before private $event disposal', ({ event, reason }) => {
    const tasks: Array<() => void> = [];
    const { port1, port2 } = new MessageChannel();
    ports.push(port1, port2);
    const received: object[] = [];
    port2.onmessage = message => received.push(message.data);
    const install = new Function(`return ${renderFlowInstaller()}`)() as FlowInstaller;
    const target = { setTimeout(callback: () => void) { tasks.push(callback); return 0; } } as Window;
    const active: Handle[] = [];
    const flow = install(target, port1) as Guest['flow'];
    flow.onOpened(handle => active.push(handle));
    const deliver = (message: object) => port1.dispatchEvent(new MessageEvent('message', { data: message }));
    deliver({ ...opened, flowId: 'explicit' });
    deliver({ ...opened, flowId: 'waiting' });
    tasks.shift()?.();
    const terminals = active.map(() => vi.fn());
    active.forEach((handle, index) => handle.onClosed(terminals[index]));
    const signals = vi.fn();
    active[1].onSignal(signals);
    deliver({ type: 'flow.closed', flowId: 'explicit', reason: 'overloaded' });
    deliver({ type: 'flow.signal', flowId: 'waiting', payload: 1 });
    deliver({ ...opened, flowId: 'third' });
    port1.dispatchEvent(new Event(event));
    const bytes = new Uint8Array(4);
    expect(active[1].signal(bytes, { transfer: [bytes.buffer] })).toBe(false);
    expect(bytes.byteLength).toBe(4);
    deliver({ type: 'flow.signal', flowId: 'waiting', payload: 2 });
    expect(terminals[0]).not.toHaveBeenCalled();
    expect(terminals[1]).not.toHaveBeenCalled();
    expect(signals).not.toHaveBeenCalled();
    while (tasks.length) tasks.shift()?.();
    expect(terminals[0].mock.calls).toEqual([['overloaded']]);
    expect(terminals[1].mock.calls).toEqual([[reason]]);
    expect(signals).not.toHaveBeenCalled();
    expect(active).toHaveLength(2);
    expect(received).toEqual([]);
    const late = vi.fn();
    active[0].onClosed(late);
    expect(late.mock.calls).toEqual([['overloaded']]);
  });
});

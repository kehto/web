/**
 * Worker placement (kehto/web#568, phase 1). The runtime worker runs on one end
 * of a real MessageChannel, so these tests drive the same link protocol a
 * `Worker` carries: bind/bound, revoke/revoked, the revoke deadline and
 * terminate fallback, worker failure, activity-batched nested-context checks,
 * copied host state, ordered storage writes, link calls and service proxies.
 *
 * NIP-5D: nostr-protocol/nips#2303 at c56ab13d. NAP-INC: napplet/naps 005a70f.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFlowService, type HostFlowHandle, type ServiceRuntimeContext } from '@kehto/runtime';
import { buildShellCapabilities } from './shell-init.js';
import type { RuntimeWorkerSetupFunction } from './runtime-worker-setup.js';
import type { NappletMessage } from '@napplet/core';
import { createShellBridge, NAPPLET_HELLO, type ShellBridge } from './shell-bridge.js';
import { originRegistry } from './origin-registry.js';
import { resolveRuntimeWorkerPolicy, RUNTIME_WORKER_POLICY_CEILINGS, type HostToWorker, type LinkEndpoint, type WorkerToHost } from './runtime-link.js';
import { startRuntimeWorker } from './runtime-worker-core.js';
import { createMirroredStorage } from './runtime-worker-adapter.js';
import { createWorkerRpc } from './runtime-worker-rpc.js';
import type { RuntimeWorkerHandle, RuntimeWorkerOptions } from './runtime-worker-host.js';
import type { NappletRevocation, ShellAdapter } from './types.js';

const HASH = 'a'.repeat(64);

function makeHooks(overrides: Partial<ShellAdapter> = {}): ShellAdapter {
  return {
    relayPool: {
      getRelayPool: () => null,
      trackSubscription: () => {},
      untrackSubscription: () => {},
      openScopedRelay: () => {},
      closeScopedRelay: () => {},
      publishToScopedRelay: () => false,
      selectRelayTier: () => ['wss://default.example'],
    },
    relayConfig: {
      addRelay: () => {},
      removeRelay: () => {},
      getRelayConfig: () => ({ discovery: [], super: [], outbox: [] }),
      getNip66Suggestions: () => null,
    },
    windowManager: { createWindow: () => null },
    auth: { getUserPubkey: () => 'f'.repeat(64), getSigner: () => null },
    config: { getNappUpdateBehavior: () => 'banner' },
    hotkeys: { executeHotkeyFromForward: () => {} },
    workerRelay: { getWorkerRelay: () => null },
    crypto: { verifyEvent: async () => true },
    capabilities: { resolveEnvironment: () => ({ domains: ['shell', 'inc', 'theme'], services: ['echo'] }) },
    ...overrides,
  };
}

/** A runtime worker on a MessageChannel, with a spy on terminate. */
function inProcessWorker(setup?: RuntimeWorkerSetupFunction): { handle: RuntimeWorkerHandle; terminate: ReturnType<typeof vi.fn> } {
  const link = new MessageChannel();
  startRuntimeWorker(link.port2 as unknown as LinkEndpoint, setup);
  const terminate = vi.fn(() => {
    link.port1.close();
    link.port2.close();
  });
  return { handle: Object.assign(link.port1, { terminate }) as unknown as RuntimeWorkerHandle, terminate };
}

const bridges: ShellBridge[] = [];

function workerBridge(hooks: ShellAdapter, options: Partial<RuntimeWorkerOptions> = {}, setup?: RuntimeWorkerSetupFunction) {
  const worker = inProcessWorker(setup);
  const bridge = createShellBridge(hooks, {
    experimental: {
      runtimePlacement: 'worker',
      runtimeWorker: { createWorker: () => worker.handle, policy: { revokeDeadlineMs: 200, activityIntervalMs: 0 }, ...options },
    },
  });
  bridges.push(bridge);
  return { bridge, ...worker };
}

interface FakeNapplet {
  readonly win: Window & { length: number };
  readonly port: MessagePort;
  readonly inbox: NappletMessage[];
  send(message: Record<string, unknown>): void;
  next(type: string): Promise<NappletMessage>;
  readonly closed: Promise<void>;
}

/** Register a fake iframe Window and send its single hello with a real port. */
function loadNapplet(bridge: ShellBridge, windowId: string, dTag = windowId, domains?: string[]): FakeNapplet {
  const win = { postMessage: vi.fn(), length: 0 } as unknown as Window & { length: number };
  originRegistry.register(win, windowId, { dTag, aggregateHash: HASH });
  if (domains) originRegistry.setEnvironment(win, { capabilities: { domains }, services: domains });
  const channel = new MessageChannel();
  const inbox: NappletMessage[] = [];
  const waiters: Array<{ type: string; resolve: (message: NappletMessage) => void }> = [];
  channel.port1.addEventListener('message', (event) => {
    const message = event.data as NappletMessage;
    inbox.push(message);
    for (const waiter of waiters.filter((w) => w.type === message.type)) {
      waiters.splice(waiters.indexOf(waiter), 1);
      waiter.resolve(message);
    }
  });
  const closed = new Promise<void>((resolve) => channel.port1.addEventListener('close', () => resolve()));
  channel.port1.start();
  bridge.handleMessage({ source: win, origin: 'null', data: { type: NAPPLET_HELLO }, ports: [channel.port2] } as unknown as MessageEvent);
  return {
    win,
    port: channel.port1,
    inbox,
    send: (message) => channel.port1.postMessage(message),
    next: (type) => {
      const seen = inbox.find((message) => message.type === type);
      if (seen) return Promise.resolve(seen);
      return new Promise((resolve) => waiters.push({ type, resolve }));
    },
    closed,
  };
}

const settle = (ms = 30): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(() => {
  for (const bridge of bridges.splice(0)) bridge.destroy();
  originRegistry.clear();
});

describe('FLOW rejects unauthenticated frame bootstrap', () => {
  const offer = { format: 'example.luminance', ticksPerSecond: 25, capacity: 2 };
  const frame = (length = 0): Window => ({ length } as Window);

  function hello(bridge: ShellBridge, source: Window | null, ports: MessagePort[]) {
    const event: Pick<MessageEvent, 'source' | 'ports' | 'origin' | 'data'> = {
      source, ports, origin: 'null', data: { type: NAPPLET_HELLO },
    };
    bridge.handleMessage(event as MessageEvent);
  }

  it('requires both a registered source and verified identity before giving a worker the port', () => {
    const flow = createFlowService();
    const onUnroutedMessage = vi.fn();
    const onNappletBound = vi.fn();
    const { bridge } = workerBridge(makeHooks({
      services: { flow }, onUnroutedMessage, onNappletBound, onNappletRevoked: vi.fn(),
      capabilities: { resolveEnvironment: () => ({ domains: ['flow'], services: [] }) },
    }));
    hello(bridge, null, []);
    const source = frame();
    hello(bridge, source, []);
    expect(onUnroutedMessage.mock.calls.map(([row]) => row.reason)).toEqual(['no-source-window', 'unregistered-window']);
    const channel = new MessageChannel();
    originRegistry.register(source, 'unverified');
    hello(bridge, source, [channel.port2]);
    expect(onNappletBound).not.toHaveBeenCalled();
    expect(flow.open('unverified', offer, { onResult: vi.fn(), onClosed: vi.fn() })).toBeNull();
    expect(originRegistry.getPort('unverified')).toBe(channel.port2);
    bridge.revokeNapplet('unverified');
    channel.port1.close();
  });

  it('retires unclaimed ports for rejected and nested sources without disturbing a previously claimed port', async () => {
    const onNappletRevoked = vi.fn();
    const onNappletBound = vi.fn();
    const { bridge } = workerBridge(makeHooks({ services: { flow: createFlowService() }, onNappletRevoked, onNappletBound }));
    const identity = { dTag: '', aggregateHash: HASH };
    const channel = new MessageChannel();
    const closed = new Promise<void>(resolve => channel.port1.addEventListener('close', () => resolve()));
    const nested = frame(1);
    originRegistry.register(nested, 'nested', identity);
    hello(bridge, nested, [channel.port2]);
    await closed;
    const invalid = frame();
    originRegistry.register(invalid, 'invalid', identity);
    hello(bridge, invalid, []);
    const claimed = new MessageChannel();
    originRegistry.register(frame(), 'owner', identity);
    expect(originRegistry.bindPort('owner', claimed.port2)).toBe(true);
    const reuse = frame();
    originRegistry.register(reuse, 'reuse', identity);
    hello(bridge, reuse, [claimed.port2]);
    expect(onNappletRevoked.mock.calls.map(([registration]) => registration.reason))
      .toEqual(['nested-context', 'invalid-hello', 'second-hello']);
    expect(onNappletBound).not.toHaveBeenCalled();
    const received = new Promise(resolve => { claimed.port1.onmessage = event => resolve(event.data); });
    originRegistry.getPort('owner')!.postMessage('owned');
    await expect(received).resolves.toBe('owned');
    claimed.port1.close();
  });

  it.each(['main', 'worker'])('prevents a retained service reopening after port withdrawal in %s placement', async placement => {
    const flow = createFlowService();
    const onNappletBound = vi.fn();
    const hooks = makeHooks({
      services: { flow }, onNappletBound, onNappletRevoked: vi.fn(),
      capabilities: { resolveEnvironment: () => ({ domains: ['flow'], services: [] }) },
    });
    const bridge = placement === 'worker' ? workerBridge(hooks).bridge : createShellBridge(hooks);
    if (placement === 'main') bridges.push(bridge);
    const guest = loadNapplet(bridge, 'processor', '');
    await vi.waitFor(() => expect(onNappletBound).toHaveBeenCalledOnce());
    const sink = { onResult: vi.fn(), onClosed: vi.fn() };
    const active = flow.open('processor', offer, sink)!;
    await guest.next('flow.opened');
    expect(active.pull(1, 1, null)).toBeTruthy();
    originRegistry.unregister('processor');
    expect(active.outstanding).toBe(0);
    expect(sink.onClosed.mock.calls).toEqual([['revoked']]);
    expect(flow.open('processor', offer, sink)).toBeNull();
    bridge.revokeNapplet('processor');
    await guest.closed;
    expect(sink.onClosed).toHaveBeenCalledOnce();
  });

  it('ignores stale worker traffic in both directions and retires a captured target on revoke', async () => {
    const flow = createFlowService();
    const register = vi.fn((context: ServiceRuntimeContext) => flow.onRegistered?.(context));
    const onNappletBound = vi.fn();
    const { bridge, handle } = workerBridge(makeHooks({
      services: { flow: { ...flow, onRegistered: register } }, onNappletBound, onNappletRevoked: vi.fn(),
      capabilities: { resolveEnvironment: () => ({ domains: ['flow'], services: [] }) },
    }));
    const context = register.mock.calls[0][0];
    const windowId = 'processor';
    const guest = loadNapplet(bridge, windowId, 'sample');
    await vi.waitFor(() => expect(onNappletBound).toHaveBeenCalledOnce());
    expect(context.resolveDTag(windowId)).toBe('sample');
    const target = context.bindFlowTarget?.(windowId)!;
    const sink = { onResult: vi.fn(), onClosed: vi.fn() };
    const active = flow.open(windowId, offer, sink)!;
    await guest.next('flow.opened');
    const { flowId } = active;
    const registrationId = originRegistry.getRegistrationId(guest.win)! - 1;
    expect(handle).toBeInstanceOf(MessagePort);
    if (!(handle instanceof MessagePort)) throw new Error('test worker port unavailable');
    const stale: WorkerToHost = { t: 'flow-fault', windowId, registrationId, flowId, reason: 'failed' };
    handle.dispatchEvent(new MessageEvent('message', { data: stale }));
    handle.dispatchEvent(new MessageEvent('message', { data: { t: 'bound', windowId } }));
    expect(onNappletBound).toHaveBeenCalledOnce();
    handle.postMessage({ t: 'flow', windowId, registrationId, message: { type: 'flow.signal', flowId, payload: 'stale' } });
    expect(active.signal('current')).toBe(true);
    expect(await guest.next('flow.signal')).toMatchObject({ payload: 'current' });
    expect(sink.onClosed).not.toHaveBeenCalled();
    bridge.revokeNapplet(windowId);
    expect(context.resolveDTag(windowId)).toBeUndefined();
    expect(target.post({ type: 'flow.signal', flowId, payload: null })).toBe(false);
    await guest.closed;
    expect(sink.onClosed.mock.calls).toEqual([['revoked']]);
  });
});

describe('NAP-FLOW on authenticated Web ports (napplet/naps #170 6a8139c)', () => {
  const offer = { format: 'example.luminance', ticksPerSecond: 25, capacity: 2 };

  function processorWorker(placement: string, onHostBound?: (id: string) => void) {
    const flow = createFlowService();
    const active: HostFlowHandle[] = [];
    const sink = { onResult: vi.fn(), onClosed: vi.fn() };
    const open = vi.fn((id: string) => {
      const handle = flow.open(id, offer, sink);
      if (handle) active.push(handle);
    });
    const native = placement === 'native';
    const hooks = makeHooks({
      services: { flow: native ? createFlowService() : flow },
      capabilities: { resolveEnvironment: () => ({ domains: ['flow'], services: [] }) },
      onNappletBound: native ? onHostBound : open,
      onNappletRevoked: vi.fn(),
    });
    const setup = native ? () => ({ services: { flow }, onNappletBound: open }) : undefined;
    return { ...workerBridge(hooks, {}, setup), hooks, active, flow, open, sink };
  }

  it('lets the host withdraw an accepted registration before a native worker starts work', async () => {
    const { bridge, open } = processorWorker('native', id => originRegistry.unregister(id));
    const old = loadNapplet(bridge, 'processor');
    await old.closed;
    expect(open).not.toHaveBeenCalled();
    expect(old.inbox).toEqual([]);
  });

  it.each(['proxy', 'native'])('never opens the withdrawn registration before %s bind confirmation', async placement => {
    const { bridge, handle, open, sink } = processorWorker(placement);
    const old = loadNapplet(bridge, 'processor', 'first');
    const fresh = loadNapplet(bridge, 'processor', 'second');
    await Promise.all([old.closed, fresh.next('flow.opened')]);
    handle.postMessage({ t: 'confirm-bind', windowId: 'processor', registrationId: originRegistry.getRegistrationId(fresh.win) });
    await bridge.getRuntimeWorkerStats();
    expect(old.inbox).toEqual([]);
    expect(open).toHaveBeenCalledOnce();
    expect(sink.onClosed).not.toHaveBeenCalled();
    bridge.revokeNapplet('processor');
    await fresh.closed;
    expect(sink.onClosed.mock.calls).toEqual([['revoked']]);
  });

  it.each(['unregister', 'revoke'])('keeps a fresh registration mounted in a terminal callback on %s', async via => {
    const { bridge, sink } = processorWorker('proxy');
    const old = loadNapplet(bridge, 'processor');
    await old.next('flow.opened');
    const replacements: FakeNapplet[] = [];
    sink.onClosed.mockImplementationOnce(() => replacements.push(loadNapplet(bridge, 'processor', 'next')));
    if (via === 'unregister') originRegistry.unregister('processor');
    else bridge.revokeNapplet('processor');
    expect(originRegistry.getIframeWindow('processor')).toBe(replacements[0].win);
    await Promise.all([old.closed, replacements[0].next('flow.opened')]);
    expect(sink.onClosed.mock.calls).toEqual([['revoked']]);
  });

  it.each(['proxy', 'native'])('retires all %s credits before the replacement can accept work', async placement => {
    const { bridge, active, sink } = processorWorker(placement);
    const old = loadNapplet(bridge, 'processor', 'first');
    await old.next('flow.opened');
    const [handle] = active;
    const pending = handle.pull(0, 1, null);
    expect(handle.pull(1, 1, null)).toBeTruthy();
    await old.next('flow.pull');
    const fresh = loadNapplet(bridge, 'processor', 'second');
    await Promise.all([old.closed, fresh.next('flow.opened')]);
    expect(handle.outstanding).toBe(0);
    expect(handle.signal(null)).toBe(false);
    expect(active).toHaveLength(2);
    expect(old.inbox.at(-1)).toMatchObject({ type: 'flow.closed', reason: 'revoked' });
    expect(sink.onClosed.mock.calls).toEqual([['revoked']]);
    const current = active[1];
    const id = current.pull(1, 1, null);
    await fresh.next('flow.pull');
    fresh.send({ type: 'flow.pull.result', flowId: handle.flowId, id: pending, payload: 'stale' });
    fresh.send({ type: 'flow.pull.result', flowId: current.flowId, id, payload: 'current' });
    await vi.waitFor(() => expect(sink.onResult.mock.calls).toEqual([[{ id, payload: 'current' }]]));
    expect(current.outstanding).toBe(0);
  });

  it.each(['main', 'worker'])('allows immediate %s fallback after destroying a worker with live work', async placement => {
    const { bridge, handle, active, hooks, sink } = processorWorker('proxy');
    if (!(handle instanceof MessagePort)) throw new Error('test worker port unavailable');
    const old = loadNapplet(bridge, 'processor');
    await old.next('flow.opened');
    expect(active[0].pull(0, 1, null)).toBeTruthy();
    bridge.destroy();
    expect(sink.onClosed.mock.calls).toEqual([['revoked']]);
    expect(active[0].outstanding).toBe(0);
    const next = placement === 'worker' ? workerBridge(hooks).bridge : createShellBridge(hooks);
    if (placement === 'main') bridges.push(next);
    const fresh = loadNapplet(next, 'processor');
    await Promise.all([old.closed, fresh.next('flow.opened')]);
    expect(old.inbox.at(-1)).toMatchObject({ type: 'flow.closed', reason: 'revoked' });
    // Both messages may already have crossed the link when the old bridge shut down.
    for (const data of [
      { t: 'svc', name: 'flow', op: 'destroyed', windowId: 'processor' },
      { t: 'revoke-request', windowId: 'processor', reason: 'port-closed' },
    ] satisfies WorkerToHost[]) handle.dispatchEvent(new MessageEvent('message', { data }));
    const late: Pick<MessageEvent, 'source' | 'ports' | 'origin' | 'data'> = {
      source: fresh.win, origin: 'null', ports: [], data: { type: NAPPLET_HELLO },
    };
    bridge.handleMessage(late as MessageEvent);
    expect(originRegistry.getIframeWindow('processor')).toBe(fresh.win);
    expect(active[1].signal('current')).toBe(true);
    expect(await fresh.next('flow.signal')).toMatchObject({ payload: 'current' });
    expect(sink.onClosed).toHaveBeenCalledOnce();
  });

  it('lets cancellation beat a malformed worker reply already in transit', async () => {
    const { handle } = inProcessWorker();
    const flow = createFlowService();
    const sink = { onResult: vi.fn(), onClosed: vi.fn() };
    const active: HostFlowHandle[] = [];
    const retired = vi.fn();
    // The test listener runs just before the bridge consumes the same event.
    // This orders cancellation after worker validation but before host delivery.
    handle.addEventListener('message', event => {
      if (event.data.t === 'flow-fault') retired(active[0].cancel(event.data.pullId));
    });
    const hooks = makeHooks({
      services: { flow },
      capabilities: { resolveEnvironment: () => ({ domains: ['flow'], services: [] }) },
      onNappletBound: id => { active.push(flow.open(id, offer, sink)!); },
      onNappletRevoked: vi.fn(),
    });
    const bridge = createShellBridge(hooks, {
      experimental: { runtimePlacement: 'worker', runtimeWorker: { createWorker: () => handle } },
    });
    bridges.push(bridge);
    const guest = loadNapplet(bridge, 'processor');
    await guest.next('flow.opened');
    const [processor] = active;
    const stale = processor.pull(0, 1, null);
    const live = processor.pull(1, 1, null);
    await guest.next('flow.pull');
    guest.send({ type: 'flow.pull.result', flowId: processor.flowId, id: stale, payload: new DataView(new ArrayBuffer(4)) });
    await guest.next('flow.cancel');
    expect(retired).toHaveBeenCalledWith(true);
    guest.send({ type: 'flow.pull.result', flowId: processor.flowId, id: live, payload: 0.125 });
    await vi.waitFor(() => expect(sink.onResult.mock.calls).toEqual([[{ id: live, payload: 0.125 }]]));
    expect(sink.onClosed).not.toHaveBeenCalled();
    expect(processor.outstanding).toBe(0);
    expect(processor.close()).toBe(true);
  });

  it('keeps an invalid transfer on its bound flow without failing a sibling in worker placement', async () => {
    const flow = createFlowService();
    const sink = { onResult: vi.fn(), onClosed: vi.fn() };
    const hooks = makeHooks({
      services: { flow },
      capabilities: { resolveEnvironment: () => ({ domains: ['flow'], services: [] }) },
      onNappletBound: id => { flow.open(id, offer, sink); },
      onNappletRevoked: vi.fn(),
    });
    const { bridge } = workerBridge(hooks);
    const guest = loadNapplet(bridge, 'processor');
    const opening = await guest.next('flow.opened');
    const sibling = flow.open('processor', offer, sink)!;
    const unrelated = new MessageChannel();
    const closed = new Promise<void>(resolve => unrelated.port2.addEventListener('close', () => resolve()));
    guest.port.postMessage({
      type: 'flow.signal', flowId: Reflect.get(opening, 'flowId'), payload: unrelated.port1,
    }, [unrelated.port1]);
    expect(await guest.next('flow.closed')).toMatchObject({ reason: 'invalid' });
    expect(sink.onClosed.mock.calls).toEqual([['invalid']]);
    expect(sibling.pull(0, 1, null)).toBeTruthy();
    expect(await guest.next('flow.pull')).toMatchObject({ flowId: sibling.flowId });
    await closed;
  });

  it('advertises only a configured service and never expands the session grant', async () => {
    expect(buildShellCapabilities(makeHooks()).domains).not.toContain('flow');
    const flow = createFlowService();
    const onNappletBound = vi.fn(() => { throw new Error('observer gone'); });
    const hooks = makeHooks({ services: { flow }, onNappletBound });
    expect(buildShellCapabilities(hooks).domains).toContain('flow');
    const bridge = createShellBridge(hooks);
    bridges.push(bridge);
    const guest = loadNapplet(bridge, 'excluded');
    const observer = { onResult: vi.fn(), onClosed: vi.fn() };
    expect(flow.open('excluded', offer, observer)).toBeNull();
    guest.send({ type: 'shell.ready' });
    await guest.next('shell.init');
    expect(onNappletBound).toHaveBeenCalledTimes(1);
    expect(guest.inbox).toHaveLength(1);
    const disabled = makeHooks({ services: { flow }, capabilities: { disabledDomains: ['flow'] } });
    expect(buildShellCapabilities(disabled).domains).not.toContain('flow');
  });

  it.each(['main', 'proxy', 'native'])('preserves ownership, order and revocation without NAP-SHELL in %s placement', async placement => {
    const host = createFlowService();
    const service = placement === 'native' ? createFlowService() : host;
    const observer = { onResult: vi.fn(), onSignal: vi.fn(), onClosed: vi.fn() };
    let active: HostFlowHandle | null = null;
    const open = vi.fn((id: string) => { active = service.open(id, offer, observer); });
    const hooks = makeHooks({
      services: { flow: host },
      capabilities: { resolveEnvironment: () => ({ domains: ['flow'], services: [] }) },
      onNappletBound: placement === 'native' ? undefined : open,
      onNappletRevoked: vi.fn(),
    });
    const setup = placement === 'native' ? () => ({ services: { flow: service }, onNappletBound: open }) : undefined;
    const bridge = placement === 'main' ? createShellBridge(hooks) : workerBridge(hooks, {}, setup).bridge;
    if (placement === 'main') bridges.push(bridge);
    expect(service.open('processor', offer, observer)).toBeNull();
    const guest = loadNapplet(bridge, 'processor', '');
    const opened = await guest.next('flow.opened');
    const handle = active as HostFlowHandle | null;
    if (!handle) throw new Error('missing bound handle');
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('processor', { capabilities: { domains: ['flow'] }, services: [] });
    if (placement === 'native') expect(host.open('processor', offer, observer)).toBeNull();
    expect(opened).toEqual({ type: 'flow.opened', flowId: handle.flowId, ...offer });
    const raw = new ArrayBuffer(16);
    const pixels = new Float32Array(raw, 4, 2);
    pixels[0] = 0.125;
    expect(handle.signal(pixels)).toBe(true);
    pixels[0] = 0.75;
    const id = handle.pull(3, 1, { pixels, raw }, { transfer: [raw] });
    expect(raw.byteLength).toBe(0);
    const pull = await guest.next('flow.pull');
    expect(guest.inbox.map(m => m.type)).toEqual(['flow.opened', 'flow.signal', 'flow.pull']);
    expect(guest.inbox[1]).toMatchObject({ payload: new Float32Array([0.125, 0]) });
    expect(pull).not.toHaveProperty('transfer');
    const received = Reflect.get(pull, 'payload');
    expect(received.raw).toBe(received.pixels.buffer);
    expect(received.pixels.byteOffset).toBe(4);
    const data = { type: 'keys.signEvent', url: 'https://example.invalid' };
    guest.send({ type: 'flow.signal', flowId: handle.flowId, payload: data });
    guest.port.postMessage({ type: 'flow.pull.result', flowId: handle.flowId, id, payload: received }, [received.raw]);
    expect(received.raw.byteLength).toBe(0);
    await vi.waitFor(() => expect(observer.onResult).toHaveBeenCalledTimes(1));
    expect(observer.onSignal).toHaveBeenCalledWith(data);
    const result = observer.onResult.mock.calls[0][0];
    expect(result.id).toBe(id);
    expect(result.payload.raw).toBe(result.payload.pixels.buffer);
    expect(result.payload.pixels[0]).toBe(0.75);
    expect(handle.outstanding).toBe(0);
    handle.pull(4, 1, null);
    bridge.revokeNapplet('processor');
    await guest.closed;
    expect(handle.outstanding).toBe(0);
    expect(handle.signal(null)).toBe(false);
    expect(observer.onClosed.mock.calls).toEqual([['revoked']]);
    expect(guest.inbox.at(-1)).toEqual({ type: 'flow.closed', reason: 'revoked', flowId: handle.flowId });
  });
});

describe('runtime worker policy', () => {
  it('fills defaults and clamps every value to its ceiling', () => {
    const policy = resolveRuntimeWorkerPolicy({ rpcTimeoutMs: 10 ** 9, revokeDeadlineMs: -5, activityIntervalMs: Number.NaN });
    expect(policy.rpcTimeoutMs).toBe(RUNTIME_WORKER_POLICY_CEILINGS.rpcTimeoutMs);
    expect(policy.revokeDeadlineMs).toBe(0);
    expect(policy.activityIntervalMs).toBe(16);
  });
});

describe('worker placement: bridge surface', () => {
  it('keeps main placement as the default and reports the placement', () => {
    const bridge = createShellBridge(makeHooks());
    bridges.push(bridge);
    expect(bridge.runtimePlacement).toBe('main');
    expect(bridge.runtime).toBeDefined();
  });

  it('throws on bridge.runtime in worker placement', () => {
    const { bridge } = workerBridge(makeHooks());
    expect(bridge.runtimePlacement).toBe('worker');
    expect(() => bridge.runtime).toThrow(/KEHTO_RUNTIME_IN_WORKER/);
  });

  it('fails closed when a main-thread policy hook has no setup module', () => {
    for (const hook of [
      { filterNappletMessage: () => 'dispatch' as const },
      { legacyFirewall: {} as ShellAdapter['legacyFirewall'] },
    ]) {
      expect(() => createShellBridge(makeHooks(hook), { experimental: { runtimePlacement: 'worker', runtimeWorker: { createWorker: () => inProcessWorker().handle } } }))
        .toThrow(/KEHTO_RUNTIME_WORKER_UNSUPPORTED_HOOK/);
    }
  });
});

describe('worker placement: port handoff', () => {
  it('moves the port to the worker, which answers shell.ready over it', async () => {
    const { bridge } = workerBridge(makeHooks());
    const napplet = loadNapplet(bridge, 'w1');
    napplet.send({ type: 'shell.ready' });
    const init = await napplet.next('shell.init') as NappletMessage & { capabilities: { domains: string[] } };
    expect(init.capabilities.domains).toEqual(['shell', 'inc', 'theme']);
    // NIP-5D: the shell never posts NAP messages to the iframe Window.
    expect((napplet.win.postMessage as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
  });

  it('keeps messages sent before the handoff, in order', async () => {
    const { bridge } = workerBridge(makeHooks());
    const napplet = loadNapplet(bridge, 'w1');
    napplet.send({ type: 'inc.subscribe', id: 'a', topic: 'x' });
    napplet.send({ type: 'inc.subscribe', id: 'b', topic: 'y' });
    await settle();
    const ids = napplet.inbox.filter((m) => m.type === 'inc.subscribe.result').map((m) => (m as unknown as { id: string }).id);
    expect(ids).toEqual(['a', 'b']);
  });

  it('routes NAP-INC between two napplets inside the worker', async () => {
    const { bridge } = workerBridge(makeHooks());
    const a = loadNapplet(bridge, 'wa', 'alpha');
    const b = loadNapplet(bridge, 'wb', 'beta');
    a.send({ type: 'inc.subscribe', id: 's', topic: 'ping' });
    await a.next('inc.subscribe.result');
    b.send({ type: 'inc.emit', topic: 'ping', payload: { n: 1 } });
    const event = await a.next('inc.event') as NappletMessage & { payload: unknown };
    expect(event.payload).toEqual({ n: 1 });
  });

  it('publishes theme updates from the worker to eligible napplets', async () => {
    const { bridge } = workerBridge(makeHooks());
    const napplet = loadNapplet(bridge, 'w1');
    await settle();
    bridge.publishTheme({ colors: { background: '#000' } } as never);
    expect((await napplet.next('theme.changed') as unknown as { theme: unknown }).theme).toEqual({ colors: { background: '#000' } });
  });
});

describe('worker placement: teardown', () => {
  it.each(['before', 'after'])('retires a transferred port on direct withdrawal %s the worker confirms it', async when => {
    const { bridge } = workerBridge(makeHooks());
    const old = loadNapplet(bridge, 'processor');
    if (when === 'after') await bridge.getRuntimeWorkerStats();
    originRegistry.unregister('processor');
    bridge.publishTheme({ colors: { background: '#abc' } } as never);
    await expect(Promise.race([old.closed.then(() => 'closed'), old.next('theme.changed')])).resolves.toBe('closed');
  });

  it.each(['register', 'revoke'])('keeps the replacement hello while the old worker port retires via %s', async via => {
    const onNappletRevoked = vi.fn();
    const { bridge } = workerBridge(makeHooks({ onNappletRevoked }));
    const old = loadNapplet(bridge, 'processor', 'first');
    const frame: EventTarget = Object.assign(new EventTarget(), {
      ownerDocument: { querySelectorAll: () => [{ content: "frame-src 'none'" }] },
    });
    const stop = bridge.observeFrame(frame as HTMLIFrameElement, 'processor');
    await bridge.getRuntimeWorkerStats();
    if (via === 'revoke') bridge.revokeNapplet('processor');
    const fresh = loadNapplet(bridge, 'processor', 'second', ['shell', 'theme']);
    fresh.send({ type: 'shell.ready' });
    frame.dispatchEvent(new Event('load'));
    frame.dispatchEvent(new Event('load'));
    stop();
    expect(originRegistry.getIframeWindow('processor')).toBe(fresh.win);
    await old.closed;
    expect(await fresh.next('shell.init')).toMatchObject({ capabilities: { domains: ['shell', 'theme'] } });
    bridge.publishTheme({ colors: { background: '#abc' } } as never);
    await fresh.next('theme.changed');
    expect(old.inbox).toEqual([]);
    expect(onNappletRevoked).not.toHaveBeenCalled();
    bridge.revokeNapplet('processor');
    await fresh.closed;
    await bridge.getRuntimeWorkerStats();
    expect(onNappletRevoked).toHaveBeenCalledOnce();
  });

  it('only binds the last replacement after consecutive withdrawals', async () => {
    const { bridge } = workerBridge(makeHooks());
    const first = loadNapplet(bridge, 'processor', 'first');
    const second = loadNapplet(bridge, 'processor', 'second');
    const last = loadNapplet(bridge, 'processor', 'last', ['shell']);
    last.send({ type: 'shell.ready' });
    await Promise.all([first.closed, second.closed]);
    expect(await last.next('shell.init')).toMatchObject({ capabilities: { domains: ['shell'] } });
    expect(originRegistry.getIframeWindow('processor')).toBe(last.win);
  });

  it('ignores a stale revoke request but fails the waiting replacement if its worker is lost', async () => {
    const onNappletRevoked = vi.fn();
    const { bridge, handle } = workerBridge(makeHooks({ onNappletRevoked }));
    if (!(handle instanceof MessagePort)) throw new Error('test worker port unavailable');
    const previous = loadNapplet(bridge, 'processor');
    await bridge.getRuntimeWorkerStats();
    const fresh = loadNapplet(bridge, 'processor', 'next');
    handle.dispatchEvent(new MessageEvent('message', {
      data: { t: 'revoke-request', windowId: 'processor', reason: 'port-closed' } satisfies WorkerToHost,
    }));
    expect(originRegistry.getIframeWindow('processor')).toBe(fresh.win);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      handle.dispatchEvent(new Event('error'));
      await fresh.closed;
      expect(onNappletRevoked.mock.calls).toEqual([[expect.objectContaining({ reason: 'runtime-worker-failed' })]]);
      expect(originRegistry.getIframeWindow('processor')).toBeNull();
    } finally {
      previous.port.close();
      warn.mockRestore();
    }
  });

  it('leaves a fresh unclaimed registration alone when the previous bridge is destroyed', async () => {
    const { bridge } = workerBridge(makeHooks());
    const first = loadNapplet(bridge, 'processor');
    const fresh = { length: 0 } as Window;
    originRegistry.register(fresh, 'processor', { dTag: 'new', aggregateHash: HASH });
    bridge.destroy();
    await first.closed;
    expect(originRegistry.getIframeWindow('processor')).toBe(fresh);
  });

  it('closes both the retiring endpoint and its waiting replacement when the bridge is destroyed', async () => {
    const { bridge } = workerBridge(makeHooks());
    const first = loadNapplet(bridge, 'processor');
    const last = loadNapplet(bridge, 'processor', 'last');
    bridge.destroy();
    await Promise.all([first.closed, last.closed]);
    expect(originRegistry.getIframeWindow('processor')).toBeNull();
  });

  it('removes only the failed frame if service shutdown registers a fresh window', async () => {
    const fresh = { length: 0 } as Window;
    const onNappletRevoked = vi.fn();
    const { bridge, handle } = workerBridge(makeHooks({ onNappletRevoked, services: {
      echo: { descriptor: { name: 'echo', version: '1' }, handleMessage: vi.fn(),
        onUnregistered: () => originRegistry.register(fresh, 'processor', { dTag: 'new', aggregateHash: HASH }) },
    } }));
    if (!(handle instanceof MessagePort)) throw new Error('test worker port unavailable');
    const old = loadNapplet(bridge, 'processor');
    const remove = vi.fn();
    const frame: EventTarget = Object.assign(new EventTarget(), {
      ownerDocument: { querySelectorAll: () => [{ content: "frame-src 'none'" }] }, isConnected: true, remove,
    });
    const stop = bridge.observeFrame(frame as HTMLIFrameElement, 'processor');
    await bridge.getRuntimeWorkerStats();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      handle.dispatchEvent(new Event('error'));
      expect(remove).toHaveBeenCalledOnce();
      expect(onNappletRevoked).not.toHaveBeenCalled();
      expect(originRegistry.getIframeWindow('processor')).toBe(fresh);
    } finally {
      stop();
      old.port.close();
      warn.mockRestore();
    }
  });

  it('closes the port in the worker before the host removes the frame', async () => {
    const revocations: NappletRevocation[] = [];
    const { bridge } = workerBridge(makeHooks({ onNappletRevoked: (r) => revocations.push(r) }));
    const napplet = loadNapplet(bridge, 'w1');
    await settle();
    bridge.revokeNapplet('w1', 'second-load');
    expect(revocations).toEqual([]);
    await napplet.closed;
    await settle();
    expect(revocations.map((r) => r.reason)).toEqual(['second-load']);
  });

  it('sends peer destroyed to the surviving INC peer', async () => {
    const { bridge } = workerBridge(makeHooks());
    const a = loadNapplet(bridge, 'wa', 'alpha');
    const b = loadNapplet(bridge, 'wb', 'beta');
    // NAP-INC targets are runtime-assigned endpoint ids: learn beta's from an inc.event sender.
    a.send({ type: 'inc.subscribe', id: 's', topic: 'hi' });
    await a.next('inc.subscribe.result');
    b.send({ type: 'inc.emit', topic: 'hi' });
    const { sender } = await a.next('inc.event') as unknown as { sender: string };
    a.send({ type: 'inc.channel.open', id: 'o', target: sender });
    const opened = await a.next('inc.channel.open.result') as unknown as { channelId?: string; error?: string };
    expect(opened.error).toBeUndefined();
    bridge.revokeNapplet('wb');
    const closed = await a.next('inc.channel.closed') as unknown as { channelId: string; reason: string };
    expect(closed).toMatchObject({ channelId: opened.channelId, reason: 'peer destroyed' });
    await b.closed;
  });

  it('terminates the worker when revoked misses the deadline and revokes every napplet', async () => {
    const revocations: NappletRevocation[] = [];
    const link = new MessageChannel();
    // A worker that binds but never confirms a revoke.
    link.port2.addEventListener('message', (event) => {
      const message = event.data as HostToWorker;
      if (message.t === 'bind') link.port2.postMessage({
        t: 'bound', windowId: message.windowId, registrationId: message.registration.registrationId,
      } satisfies WorkerToHost);
    });
    link.port2.start();
    const terminate = vi.fn();
    const bridge = createShellBridge(makeHooks({ onNappletRevoked: (r) => revocations.push(r) }), {
      experimental: { runtimePlacement: 'worker', runtimeWorker: { createWorker: () => Object.assign(link.port1, { terminate }) as unknown as RuntimeWorkerHandle, policy: { revokeDeadlineMs: 20 } } },
    });
    bridges.push(bridge);
    loadNapplet(bridge, 'w1');
    loadNapplet(bridge, 'w2');
    await settle();
    bridge.revokeNapplet('w1', 'second-load');
    await settle(60);
    expect(terminate).toHaveBeenCalledOnce();
    expect(revocations.map((r) => [r.windowId, r.reason])).toEqual([['w1', 'second-load'], ['w2', 'runtime-worker-failed']]);
  });

  it('revokes every napplet with runtime-worker-failed when the worker reports a fatal error', async () => {
    const revocations: NappletRevocation[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { bridge, terminate } = workerBridge(makeHooks({ onNappletRevoked: (r) => revocations.push(r) }), {
      setupModule: 'data:text/javascript,export const nothing = 1;',
    });
    loadNapplet(bridge, 'w1');
    await settle(80);
    expect(terminate).toHaveBeenCalled();
    expect(revocations.map((r) => r.reason)).toEqual(['runtime-worker-failed']);
    const late = loadNapplet(bridge, 'late');
    await late.closed;
    expect(revocations.at(-1)).toMatchObject({ windowId: 'late', reason: 'runtime-worker-failed' });
    expect(warn.mock.calls.some(([text]) => String(text).includes('KEHTO_RUNTIME_WORKER_FAILED'))).toBe(true);
    warn.mockRestore();
  });
});

describe('worker placement: nested-context check per activity batch', () => {
  it('revokes a napplet whose Window holds a child frame once it sends traffic', async () => {
    const revocations: NappletRevocation[] = [];
    const { bridge } = workerBridge(makeHooks({ onNappletRevoked: (r) => revocations.push(r) }));
    const napplet = loadNapplet(bridge, 'w1');
    await settle();
    napplet.win.length = 1;
    napplet.send({ type: 'inc.subscribe', id: 's', topic: 't' });
    await napplet.closed;
    await settle();
    expect(revocations.map((r) => r.reason)).toEqual(['nested-context']);
  });
});

describe('worker placement: host state and services', () => {
  it('proxies a main-thread host service and delivers its reply on the napplet port', async () => {
    const handleMessage = vi.fn((_windowId: string, message: NappletMessage, send: (m: NappletMessage) => void) => {
      send({ type: 'echo.result', id: (message as unknown as { id: string }).id } as NappletMessage);
    });
    const { bridge } = workerBridge(makeHooks({
      services: { echo: { descriptor: { name: 'echo', version: '1.0.0' }, messageCapabilities: { 'echo.ping': null }, handleMessage } },
    }));
    const napplet = loadNapplet(bridge, 'w1', 'w1', ['shell', 'echo']);
    napplet.send({ type: 'echo.ping', id: 'p1' });
    expect(await napplet.next('echo.result')).toMatchObject({ id: 'p1' });
    expect(handleMessage).toHaveBeenCalledWith('w1', expect.objectContaining({ type: 'echo.ping' }), expect.any(Function));
  });

  it('reports every storage write the main thread failed to save', async () => {
    const onPersistError = vi.fn();
    const link = new MessageChannel();
    link.port2.start();
    createShellBridge(makeHooks(), {
      experimental: { runtimePlacement: 'worker', runtimeWorker: { createWorker: () => Object.assign(link.port1, { terminate: () => {} }) as unknown as RuntimeWorkerHandle, onPersistError } },
    });
    // Node has no localStorage, so both saves fail and both are reported, in order.
    link.port2.postMessage({ t: 'persist', seq: 1, op: 'set', key: 'napplet:acl', value: '[]' } satisfies WorkerToHost);
    link.port2.postMessage({ t: 'persist', seq: 2, op: 'remove', key: 'napplet-guid:w1' } satisfies WorkerToHost);
    await settle();
    expect(onPersistError.mock.calls.map(([failure]) => [failure.op, failure.key])).toEqual([['set', 'napplet:acl'], ['remove', 'napplet-guid:w1']]);
    link.port1.close();
  });

  it('applies storage writes in the worker at once and sends them in write order', () => {
    const posted: WorkerToHost[] = [];
    const storage = createMirroredStorage([['napplet:acl', '[]']], (message) => posted.push(message));
    storage.setItem('napplet-state:x', '1');
    storage.removeItem('napplet:acl');
    storage.removeItem('napplet:missing');
    expect(storage.getItem('napplet-state:x')).toBe('1');
    expect(storage.getItem('napplet:acl')).toBeNull();
    expect(posted).toEqual([
      { t: 'persist', seq: 1, op: 'set', key: 'napplet-state:x', value: '1' },
      { t: 'persist', seq: 2, op: 'remove', key: 'napplet:acl' },
    ]);
  });
});

describe('worker placement: link calls', () => {
  it('times out a call after the policy timeout and cancels it on the host', async () => {
    vi.useFakeTimers();
    const posted: WorkerToHost[] = [];
    const rpc = createWorkerRpc((message) => posted.push(message), () => 50);
    const call = rpc.call('crypto.verifyEvent', [{}]);
    const rejected = expect(call).rejects.toThrow(/timed out after 50 ms/);
    await vi.advanceTimersByTimeAsync(60);
    await rejected;
    expect(posted.map((m) => m.t)).toEqual(['rpc', 'rpc-cancel']);
    vi.useRealTimers();
  });

  it('rejects a window\'s calls when it is revoked, never as a policy denial', async () => {
    const posted: WorkerToHost[] = [];
    const rpc = createWorkerRpc((message) => posted.push(message), () => 0);
    const mine = rpc.call('signer', ['signEvent', [{}]], 'w1');
    const other = rpc.call('signer', ['signEvent', [{}]], 'w2');
    rpc.cancelWindow('w1');
    await expect(mine).rejects.toThrow('napplet revoked');
    rpc.receive({ t: 'rpc-result', id: 2, ok: false, error: 'signer offline' });
    await expect(other).rejects.toThrow('signer offline');
  });
});

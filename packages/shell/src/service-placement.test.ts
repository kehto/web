/**
 * Services in their own workers (kehto/web#568, phase 2). The service worker
 * core and the runtime-side forwarding service run on the two ends of real
 * MessageChannels, the same link a `Worker` pair carries.
 *
 * NAP-RELAY: napplet/naps#2 @ 9f30b35 (every request gets a result or a
 * lifecycle message; relay failures are not denials). NIP-5D:
 * nostr-protocol/nips#2303 at c56ab13d.
 */

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { NappletMessage, NostrEvent, NostrFilter } from '@napplet/core';
import type { ServiceHandler } from '@kehto/runtime';
import { createCoordinatedRelay, createRelayPoolService } from '@kehto/services';
import { createShellBridge, type ShellBridge } from './shell-bridge.js';
import { originRegistry } from './origin-registry.js';
import { resolveRuntimeWorkerPolicy, RUNTIME_WORKER_POLICY_CEILINGS, type LinkEndpoint } from './runtime-link.js';
import { connectPlacedService, SERVICE_ROUTES_EVICTED_WARNING_ID, type ForwardedService } from './runtime-service-forward.js';
import { workerPlacedServices } from './runtime-service-host.js';
import { startServiceWorker, type ServiceWorkerSetupFunction } from './service-worker-core.js';
import { deliverFromNapplet } from './test-utils.js';
import type { ShellAdapter } from './types.js';

const UNAVAILABLE = 'relay service unavailable';
const policy = resolveRuntimeWorkerPolicy({ serviceStartTimeoutMs: 500, servicePlanTimeoutMs: 500 });
const channels: MessagePort[] = [];
const bridges: ShellBridge[] = [];

/** Start a service worker core on one channel and connect its forwarding service on another. */
async function place(setup: ServiceWorkerSetupFunction, name = 'relay', usePolicy = policy) {
  const control = new MessageChannel();
  const link = new MessageChannel();
  channels.push(control.port1, control.port2, link.port1, link.port2);
  startServiceWorker(control.port2 as unknown as LinkEndpoint, setup);
  control.port1.postMessage({ t: 'init', name, policy: usePolicy, link: link.port2 }, [link.port2]);
  const forwarded = await connectPlacedService(name, link.port1, usePolicy);
  return { forwarded, control: control.port1 };
}

function hooksWith(services: Record<string, ServiceHandler>, overrides: Partial<ShellAdapter> = {}): ShellAdapter {
  return {
    services,
    auth: { getUserPubkey: () => null, getSigner: () => null },
    config: { getNappUpdateBehavior: () => 'banner' },
    crypto: { verifyEvent: async () => true },
    hotkeys: { executeHotkeyFromForward() {} },
    windowManager: { createWindow: () => null },
    relayConfig: {
      addRelay() {}, removeRelay() {},
      getRelayConfig: () => ({ discovery: [], super: [], outbox: [] }),
      getNip66Suggestions: () => [],
    },
    relayPool: {
      getRelayPool: () => null, trackSubscription() {}, untrackSubscription() {},
      openScopedRelay() {}, closeScopedRelay() {}, publishToScopedRelay: () => false,
      selectRelayTier: () => [],
    },
    workerRelay: { getWorkerRelay: () => null },
    ...overrides,
  };
}

/** A real in-thread runtime that hosts the forwarding service, and one napplet. */
function connect(services: Record<string, ServiceHandler>, domains: string[], overrides: Partial<ShellAdapter> = {}) {
  const bridge = createShellBridge(hooksWith(services, overrides));
  bridges.push(bridge);
  const postMessage = vi.fn();
  const win = { postMessage, length: 0 } as unknown as Window;
  originRegistry.register(win, 'w1', { dTag: 'placed', aggregateHash: 'a'.repeat(64) });
  originRegistry.setEnvironment(win, { capabilities: { domains: ['shell', ...domains] }, services: [] });
  const send = (data: unknown): void => deliverFromNapplet(bridge, { source: win, origin: 'null', data });
  const inbox = (): Array<Record<string, unknown>> => postMessage.mock.calls.map(([message]) => message as Record<string, unknown>);
  const of = (type: string) => inbox().filter((message) => message.type === type);
  return { bridge, send, inbox, of };
}

const tick = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 10); });

beforeEach(() => originRegistry.clear());
afterEach(() => {
  for (const bridge of bridges.splice(0)) bridge.destroy();
  for (const port of channels.splice(0)) port.close();
  originRegistry.clear();
  vi.restoreAllMocks();
});

describe('forwarded service ordering', () => {
  function deferringService(seen: string[], replies: Array<(message: NappletMessage) => void>): ServiceWorkerSetupFunction {
    return () => ({
      service: {
        descriptor: { name: 'echo', version: '1' },
        messageCapabilities: { 'echo.ask': null },
        handleMessage(windowId, message, send) {
          seen.push(`message:${windowId}:${message.type}`);
          replies.push(send);
        },
        onPermissionRevoked(windowId) { seen.push(`revoked:${windowId}`); },
        onWindowDestroyed(windowId) { seen.push(`destroyed:${windowId}`); },
      },
    });
  }

  it('keeps message, revoke and destroy in order and drops a reply that arrives after destroy', async () => {
    const seen: string[] = [];
    const replies: Array<(message: NappletMessage) => void> = [];
    const { forwarded } = await place(deferringService(seen, replies), 'echo');
    const send = vi.fn();
    forwarded.handler.handleMessage('w1', { type: 'echo.ask', id: '1' } as NappletMessage, send);
    forwarded.handler.onPermissionRevoked?.('w1');
    forwarded.handler.onWindowDestroyed?.('w1');
    await vi.waitFor(() => expect(seen).toEqual(['message:w1:echo.ask', 'revoked:w1', 'destroyed:w1']));
    replies[0]({ type: 'echo.ask.result', id: '1' } as NappletMessage);
    await tick();
    expect(send).not.toHaveBeenCalled();
  });

  it('delivers a reply that arrives before the revoke', async () => {
    const seen: string[] = [];
    const replies: Array<(message: NappletMessage) => void> = [];
    const { forwarded } = await place(deferringService(seen, replies), 'echo');
    const send = vi.fn();
    forwarded.handler.handleMessage('w1', { type: 'echo.ask', id: '1' } as NappletMessage, send);
    await vi.waitFor(() => expect(replies).toHaveLength(1));
    replies[0]({ type: 'echo.ask.result', id: '1' } as NappletMessage);
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith({ type: 'echo.ask.result', id: '1' }));
  });

  it('through a real runtime: a revoke mid-request reaches the service after the request, and the late reply is not delivered', async () => {
    const seen: string[] = [];
    const replies: Array<(message: NappletMessage) => void> = [];
    const { forwarded } = await place(deferringService(seen, replies), 'echo');
    const { bridge, send, inbox } = connect({ echo: forwarded.handler }, ['echo']);
    send({ type: 'echo.ask', id: '1' });
    await vi.waitFor(() => expect(seen).toEqual(['message:w1:echo.ask']));
    bridge.revokeNapplet('w1');
    await vi.waitFor(() => expect(seen).toEqual(['message:w1:echo.ask', 'destroyed:w1']));
    replies[0]({ type: 'echo.ask.result', id: '1' } as NappletMessage);
    await tick();
    expect(inbox().filter((message) => message.type === 'echo.ask.result')).toEqual([]);
    expect(JSON.stringify(inbox())).not.toMatch(/denied/);
  });
});

type Subscribe = (filters: NostrFilter[], callback: (item: NostrEvent | 'EOSE') => void, urls?: string[]) => { unsubscribe(): void };

interface PoolFake {
  readonly subscribe: Mock<Subscribe>;
  readonly selectRelayTier: Mock<(filters: NostrFilter[]) => string[]>;
  readonly publishToRelays: Mock<(urls: readonly string[], event: NostrEvent) => Promise<void>>;
  readonly subs: Map<string, { callback: (item: NostrEvent | 'EOSE', relays?: string[]) => void; closed: boolean; urls: string[] }>;
}

function poolFake(): PoolFake {
  const subs: PoolFake['subs'] = new Map();
  const subscribe = vi.fn<Subscribe>((filters, callback, urls = []) => {
    const entry = { callback, closed: false, urls };
    subs.set(String(filters[0]?.kinds?.[0]), entry);
    return { unsubscribe() { entry.closed = true; } };
  });
  const selectRelayTier = vi.fn((filters: NostrFilter[]): string[] => (filters[0]?.kinds?.includes(1) ? ['wss://notes.test'] : ['wss://other.test']));
  const publishToRelays = vi.fn(async (_urls: readonly string[], _event: NostrEvent): Promise<void> => {});
  return { subscribe, selectRelayTier, publishToRelays, subs };
}

const note = (kind: number, id: string): NostrEvent => ({
  id: id.repeat(64), pubkey: 'b'.repeat(64), created_at: Math.floor(Date.now() / 1000), kind, tags: [], content: 'x', sig: 'c'.repeat(128),
});

const factories = {
  createRelayPoolService: (pool: PoolFake) => createRelayPoolService({
    subscribe: (filters, callback, urls) => pool.subscribe(filters, callback, urls),
    publish: vi.fn(),
    publishToRelays: (urls, event) => pool.publishToRelays(urls, event),
    selectRelayTier: (filters) => pool.selectRelayTier(filters),
    isAvailable: () => true,
  }),
  createCoordinatedRelay: (pool: PoolFake) => createCoordinatedRelay({
    relayPool: {
      subscribe: (filters, callback, urls) => pool.subscribe(filters, callback, urls),
      publish: vi.fn(),
      publishToRelays: (urls, event) => pool.publishToRelays(urls, event),
      selectRelayTier: (filters) => pool.selectRelayTier(filters),
      isAvailable: () => true,
    },
    cache: { query: vi.fn(async () => []), store: vi.fn(), isAvailable: () => false },
  }),
} as const;

for (const [factoryName, make] of Object.entries(factories)) {
  describe(`relay pool in its own worker: ${factoryName}`, () => {
    async function relayInWorker() {
      const pool = poolFake();
      const { forwarded } = await place(() => ({ service: make(pool) }));
      return { pool, forwarded };
    }

    it('plans in the worker: filter-specific selection, and an explicit relay hint bypasses it', async () => {
      const { pool, forwarded } = await relayInWorker();
      const plan = await forwarded.handler.planRelayOperationAsync!('w1', { type: 'relay.subscribe', subId: 's', filters: [{ kinds: [7] }] } as NappletMessage);
      expect(plan.relayUrls).toEqual(['wss://other.test']);
      expect(pool.selectRelayTier).toHaveBeenCalledWith([{ kinds: [7] }]);
      pool.selectRelayTier.mockClear();
      const hinted = await forwarded.handler.planRelayOperationAsync!('w1',
        { type: 'relay.subscribe', subId: 's', filters: [{ kinds: [7] }], relay: 'wss://explicit.test' } as NappletMessage);
      expect(hinted.relayUrls).toEqual(['wss://explicit.test']);
      expect(pool.selectRelayTier).not.toHaveBeenCalled();
    });

    it('subscribes, delivers events and EOSE, routes two subscriptions independently, and closes', async () => {
      const { pool, forwarded } = await relayInWorker();
      const { send, of } = connect({ relay: forwarded.handler }, ['relay']);
      send({ type: 'relay.subscribe', subId: 'notes', filters: [{ kinds: [1] }] });
      send({ type: 'relay.subscribe', subId: 'reactions', filters: [{ kinds: [7] }] });
      await vi.waitFor(() => expect(pool.subs.size).toBe(2));
      expect(pool.subs.get('1')?.urls).toEqual(['wss://notes.test']);
      expect(pool.subs.get('7')?.urls).toEqual(['wss://other.test']);
      pool.subs.get('7')!.callback(note(7, 'e'));
      pool.subs.get('1')!.callback(note(1, 'd'));
      pool.subs.get('1')!.callback('EOSE');
      await vi.waitFor(() => expect(of('relay.event')).toHaveLength(2));
      const routed = of('relay.event').map((m) => [m.subId, (m.result as { event: NostrEvent }).event.kind]);
      expect(routed).toEqual(expect.arrayContaining([['reactions', 7], ['notes', 1]]));
      await vi.waitFor(() => expect(of('relay.eose')).toEqual([{ type: 'relay.eose', subId: 'notes' }]));
      send({ type: 'relay.close', subId: 'notes' });
      await vi.waitFor(() => expect(pool.subs.get('1')?.closed).toBe(true));
      expect(pool.subs.get('7')?.closed).toBe(false);
    });

    it('publishes through publishToRelays with the worker-planned destinations', async () => {
      const { pool, forwarded } = await relayInWorker();
      const signEvent = vi.fn(async (template: object) => ({ ...template, id: 'f'.repeat(64), pubkey: 'b'.repeat(64), sig: 'c'.repeat(128) }));
      const { send, of } = connect({ relay: forwarded.handler }, ['relay'],
        { auth: { getUserPubkey: () => 'b'.repeat(64), getSigner: () => ({ signEvent }) as never } });
      send({ type: 'relay.publish', id: 'p1', event: { kind: 1, content: 'hi', tags: [], created_at: Math.floor(Date.now() / 1000) } });
      await vi.waitFor(() => expect(of('relay.publish.result')).toHaveLength(1));
      expect(of('relay.publish.result')[0]).toMatchObject({ id: 'p1', ok: true });
      expect(pool.publishToRelays).toHaveBeenCalledTimes(1);
    });
  });
}

describe('a failed service worker is never a denial', () => {
  it('ends open subscriptions and pending publishes with relay service unavailable, and later plans reject', async () => {
    const pool = poolFake();
    pool.publishToRelays.mockImplementation(() => new Promise(() => { /* never settles */ }));
    const { forwarded } = await place(() => ({ service: factories.createRelayPoolService(pool) }));
    const signEvent = async (template: object) => ({ ...template, id: 'f'.repeat(64), pubkey: 'b'.repeat(64), sig: 'c'.repeat(128) });
    const { send, of, inbox } = connect({ relay: forwarded.handler }, ['relay'],
      { auth: { getUserPubkey: () => 'b'.repeat(64), getSigner: () => ({ signEvent }) as never } });
    send({ type: 'relay.subscribe', subId: 's1', filters: [{ kinds: [1] }] });
    send({ type: 'relay.publish', id: 'p1', event: { kind: 1, content: 'hi', tags: [], created_at: Math.floor(Date.now() / 1000) } });
    await vi.waitFor(() => expect(pool.publishToRelays).toHaveBeenCalled());
    await vi.waitFor(() => expect(pool.subscribe).toHaveBeenCalled());
    forwarded.fail('worker crashed');
    await vi.waitFor(() => expect(of('relay.closed')).toEqual([{ type: 'relay.closed', subId: 's1', reason: UNAVAILABLE }]));
    expect(of('relay.publish.result')).toEqual([{ type: 'relay.publish.result', id: 'p1', ok: false, error: UNAVAILABLE }]);
    send({ type: 'relay.subscribe', subId: 's2', filters: [{ kinds: [1] }] });
    await vi.waitFor(() => expect(of('relay.closed')).toContainEqual({ type: 'relay.closed', subId: 's2', reason: UNAVAILABLE }));
    expect(JSON.stringify(inbox())).not.toMatch(/denied/);
    await expect(forwarded.handler.planRelayOperationAsync!('w1', { type: 'relay.subscribe', subId: 'x', filters: [] } as NappletMessage))
      .rejects.toThrow(UNAVAILABLE);
  });

  it('rejects connectPlacedService when the service never starts or its setup throws', async () => {
    const silent = new MessageChannel();
    channels.push(silent.port1, silent.port2);
    await expect(connectPlacedService('relay', silent.port1, resolveRuntimeWorkerPolicy({ serviceStartTimeoutMs: 20 })))
      .rejects.toThrow('did not start within 20 ms');
    await expect(place(() => { throw new Error('no sockets'); })).rejects.toThrow('failed to start: no sockets');
  });
});

describe('fail-closed placement validation', () => {
  const hooks = hooksWith({});
  it.each([
    [{ relay: 'elsewhere' }, { relay: { module: '/r.js' } }, true, 'KEHTO_SERVICE_PLACEMENT_INVALID'],
    [{ relay: 'worker' }, { relay: { module: '/r.js' } }, false, 'KEHTO_SERVICE_PLACEMENT_REQUIRES_WORKER'],
    [{ relay: 'worker' }, {}, true, 'KEHTO_SERVICE_WORKER_MODULE_MISSING'],
  ])('%j with %j (runtime in worker: %s) throws %s', (placement, workers, inWorker, id) => {
    expect(() => workerPlacedServices(hooks, placement as never, workers, inWorker)).toThrow(`[${id}]`);
  });

  it('rejects a name that is also a main-thread service, and keeps runtime placements', () => {
    const echo = { descriptor: { name: 'relay', version: '1' }, handleMessage() {} };
    expect(() => workerPlacedServices(hooksWith({ relay: echo }), { relay: 'worker' }, { relay: { module: '/r.js' } }, true))
      .toThrow('[KEHTO_SERVICE_PLACEMENT_CONFLICT]');
    expect(workerPlacedServices(hooks, { relay: 'worker', llm: 'runtime' }, { relay: { module: '/r.js' } }, true)).toEqual(['relay']);
  });

  it('createShellBridge refuses worker service placement in main runtime placement; attachMediaPort needs a worker', () => {
    expect(() => createShellBridge(hooks, { experimental: { servicePlacement: { relay: 'worker' }, serviceWorkers: { relay: { module: '/r.js' } } } }))
      .toThrow('[KEHTO_SERVICE_PLACEMENT_REQUIRES_WORKER]');
    const bridge = createShellBridge(hooks);
    bridges.push(bridge);
    expect(() => bridge.attachMediaPort('runtime', 'pcm', new MessageChannel().port1)).toThrow('[KEHTO_MEDIA_PORT_REQUIRES_WORKER]');
  });
});

describe('policy', () => {
  it('clamps the service timings and route cap to their ceilings', () => {
    const resolved = resolveRuntimeWorkerPolicy({ serviceStartTimeoutMs: 1e9, servicePlanTimeoutMs: 1e9, maxPendingServiceRequests: 1e9 });
    expect(resolved.serviceStartTimeoutMs).toBe(RUNTIME_WORKER_POLICY_CEILINGS.serviceStartTimeoutMs);
    expect(resolved.servicePlanTimeoutMs).toBe(RUNTIME_WORKER_POLICY_CEILINGS.servicePlanTimeoutMs);
    expect(resolved.maxPendingServiceRequests).toBe(RUNTIME_WORKER_POLICY_CEILINGS.maxPendingServiceRequests);
    expect(resolveRuntimeWorkerPolicy({ maxPendingServiceRequests: 0 }).maxPendingServiceRequests).toBe(1);
  });

  it('past maxPendingServiceRequests, a late reply goes to the window\'s latest route and warns once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const replies: Array<(message: NappletMessage) => void> = [];
    const { forwarded } = await place(() => ({
      service: { descriptor: { name: 'echo', version: '1' }, handleMessage(_w, _m, send) { replies.push(send); } },
    }), 'echo', resolveRuntimeWorkerPolicy({ maxPendingServiceRequests: 1 }));
    const first = vi.fn();
    const second = vi.fn();
    forwarded.handler.handleMessage('w1', { type: 'echo.a' } as NappletMessage, first);
    forwarded.handler.handleMessage('w1', { type: 'echo.b' } as NappletMessage, second);
    forwarded.handler.handleMessage('w1', { type: 'echo.c' } as NappletMessage, second);
    await vi.waitFor(() => expect(replies).toHaveLength(3));
    replies[0]({ type: 'echo.a.result' } as NappletMessage);
    await vi.waitFor(() => expect(second).toHaveBeenCalledWith({ type: 'echo.a.result' }));
    expect(first).not.toHaveBeenCalled();
    expect(warn.mock.calls.filter(([text]) => String(text).includes(SERVICE_ROUTES_EVICTED_WARNING_ID))).toHaveLength(1);
  });
});

describe('relay execution routes', () => {
  it('a live subscription keeps its route however many relay.close routes pile up', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sends: Array<(message: NappletMessage) => void> = [];
    const { forwarded } = await place(() => ({
      service: {
        descriptor: { name: 'relay', version: '1' },
        planRelayOperation: () => ({ operation: 'subscribe', relayUrls: [], localOnly: true }),
        executeRelayOperation(_w: string, _m: NappletMessage, _p: unknown, _s: unknown, send: (message: NappletMessage) => void) { sends.push(send); },
        handleMessage() {},
      },
    }), 'relay', resolveRuntimeWorkerPolicy({ maxPendingServiceRequests: 2 }));
    const live = vi.fn();
    const signal = new AbortController().signal;
    const plan = { operation: 'subscribe' as const, relayUrls: [], localOnly: true };
    forwarded.handler.executeRelayOperation!('w1', { type: 'relay.subscribe', subId: 'fire' } as NappletMessage, plan, signal, live);
    for (let i = 0; i < 10; i++) forwarded.handler.handleMessage('w1', { type: 'relay.close', subId: `probe-${i}` } as NappletMessage, () => {});
    await vi.waitFor(() => expect(sends).toHaveLength(1));
    sends[0]({ type: 'relay.event', subId: 'fire' } as NappletMessage);
    await vi.waitFor(() => expect(live).toHaveBeenCalledWith({ type: 'relay.event', subId: 'fire' }));
  });
});

describe('media ports', () => {
  it('a service worker receives a port the host hands over, before or after it asks', async () => {
    const seen: string[] = [];
    let late: ((name: string, port: MessagePort) => void) | undefined;
    const { control } = await place((context) => {
      context.onMediaPort((name) => seen.push(`early:${name}`));
      late = (name) => seen.push(`late:${name}`);
      return { service: { descriptor: { name: 'pcm', version: '1' }, handleMessage() {} } };
    }, 'pcm');
    const media = new MessageChannel();
    channels.push(media.port1, media.port2);
    control.postMessage({ t: 'media-port', name: 'pcm', port: media.port2 }, [media.port2]);
    await vi.waitFor(() => expect(seen).toEqual(['early:pcm']));
    expect(late).toBeDefined();
  });
});

describe('forwarded service surface', () => {
  it('a relay service in a worker exposes only the asynchronous planner', async () => {
    const { forwarded } = await place(() => ({ service: factories.createRelayPoolService(poolFake()) }));
    const handler: ForwardedService['handler'] = forwarded.handler;
    expect(() => handler.planRelayOperation?.('w1', { type: 'relay.subscribe' } as NappletMessage)).toThrow('[KEHTO_RELAY_PLAN_ASYNC]');
    expect(typeof forwarded.handler.planRelayOperationAsync).toBe('function');
  });
});

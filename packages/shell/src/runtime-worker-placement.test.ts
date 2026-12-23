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
import type { NappletMessage } from '@napplet/core';
import { createShellBridge, NAPPLET_HELLO, type ShellBridge } from './shell-bridge.js';
import { originRegistry } from './origin-registry.js';
import { resolveRuntimeWorkerPolicy, RUNTIME_WORKER_POLICY_CEILINGS, type LinkEndpoint, type WorkerToHost } from './runtime-link.js';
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
function inProcessWorker(): { handle: RuntimeWorkerHandle; terminate: ReturnType<typeof vi.fn> } {
  const link = new MessageChannel();
  startRuntimeWorker(link.port2 as unknown as LinkEndpoint);
  const terminate = vi.fn(() => {
    link.port1.close();
    link.port2.close();
  });
  return { handle: Object.assign(link.port1, { terminate }) as unknown as RuntimeWorkerHandle, terminate };
}

const bridges: ShellBridge[] = [];

function workerBridge(hooks: ShellAdapter, options: Partial<RuntimeWorkerOptions> = {}) {
  const worker = inProcessWorker();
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
      const message = event.data as { t: string; windowId: string };
      if (message.t === 'bind') link.port2.postMessage({ t: 'bound', windowId: message.windowId } satisfies WorkerToHost);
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

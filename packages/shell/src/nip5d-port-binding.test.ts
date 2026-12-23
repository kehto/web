/**
 * NIP-5D port-bound identity (nostr-protocol/nips#2303 @ 51ef0cd, packaged in
 * napplet/web#302 / @napplet/core 0.37.0): the shell binds a napplet's
 * verified identity to the MessagePort from its single `napplet.hello`, uses
 * only that port for NAP traffic, and revokes + removes the frame on any
 * evidence that the verified document was replaced.
 *
 * These tests use real MessageChannels (asynchronous delivery).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShellBridge, NAPPLET_HELLO } from './shell-bridge.js';
import { originRegistry } from './origin-registry.js';
import type { NappletRevocation, ShellAdapter } from './types.js';

const identity = { dTag: 'port-napp', aggregateHash: 'a'.repeat(64) };

function makeHooks(onNappletRevoked: (revocation: NappletRevocation) => void): ShellAdapter {
  return {
    relayPool: {
      getRelayPool: () => null,
      trackSubscription: () => {},
      untrackSubscription: () => {},
      openScopedRelay: () => {},
      closeScopedRelay: () => {},
      publishToScopedRelay: () => false,
      selectRelayTier: () => [],
    },
    relayConfig: {
      addRelay: () => {},
      removeRelay: () => {},
      getRelayConfig: () => ({ discovery: [], super: [], outbox: [] }),
      getNip66Suggestions: () => null,
    },
    windowManager: { createWindow: () => null },
    auth: { getUserPubkey: () => null, getSigner: () => null },
    config: { getNappUpdateBehavior: () => 'banner' },
    hotkeys: { executeHotkeyFromForward: () => {} },
    workerRelay: { getWorkerRelay: () => null },
    crypto: { verifyEvent: async () => true },
    capabilities: { resolveEnvironment: () => ({ domains: ['shell', 'relay'], services: [] }) },
    onNappletRevoked,
  };
}

/** A fake iframe Window: any window-level post to it is a NIP-5D violation. */
function makeFrameWindow(): Window & { postMessage: ReturnType<typeof vi.fn> } {
  return { postMessage: vi.fn() } as unknown as Window & { postMessage: ReturnType<typeof vi.fn> };
}

function observedFrame() {
  return Object.assign(new EventTarget(), {
    ownerDocument: { querySelectorAll: () => [{ content: "frame-src 'none'" }] },
    isConnected: true,
    remove: vi.fn(),
  });
}

function nextMessage(port: MessagePort): Promise<unknown> {
  return new Promise((resolve) => {
    port.addEventListener('message', (event) => resolve(event.data), { once: true });
    port.start();
  });
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

function setup(
  windowId = 'port-window',
  configure?: (hooks: ShellAdapter) => void,
  capabilities?: ShellAdapter['capabilities'],
) {
  const revocations: NappletRevocation[] = [];
  const hooks = { ...makeHooks((revocation) => revocations.push(revocation)), ...(capabilities ? { capabilities } : {}) };
  configure?.(hooks);
  const bridge = createShellBridge(hooks);
  const win = makeFrameWindow();
  originRegistry.register(win, windowId, identity);
  const channel = new MessageChannel();
  const hello = (ports: MessagePort[] = [channel.port2], data: unknown = { type: NAPPLET_HELLO }) => {
    bridge.handleMessage({ source: win, origin: 'null', data, ports } as unknown as MessageEvent);
  };
  const windowLevel = (data: unknown) => {
    bridge.handleMessage({ source: win, origin: 'null', data, ports: [] } as unknown as MessageEvent);
  };
  return { bridge, hooks, win, windowId, napplet: channel.port1, hello, windowLevel, revocations };
}

describe('NIP-5D port-bound identity', () => {
  beforeEach(() => originRegistry.clear());
  afterEach(() => originRegistry.clear());

  it('binds the hello port and carries NAP traffic in both directions only over it', async () => {
    const { bridge, win, windowId, napplet, hello, revocations } = setup();
    hello();
    expect(originRegistry.getPort(windowId)).toBeDefined();

    const reply = nextMessage(napplet);
    napplet.postMessage({ type: 'shell.ready' });
    await expect(reply).resolves.toEqual({ type: 'shell.init', capabilities: { domains: ['shell', 'relay'] }, services: [] });
    expect(bridge.runtime.sessionRegistry.getEntryByWindowId(windowId)).toMatchObject(identity);

    const eose = nextMessage(napplet);
    napplet.postMessage({ type: 'relay.subscribe', subId: 's1', filters: [] });
    await expect(eose).resolves.toMatchObject({ type: 'relay.eose', subId: 's1' });

    // Shells MUST NOT send NAP messages via iframeWindow.postMessage.
    expect(win.postMessage).not.toHaveBeenCalled();
    expect(revocations).toEqual([]);
    bridge.destroy();
    napplet.close();
  });

  it.each([
    ['a NAP envelope', { type: 'shell.ready' }, 'window-message'],
    ['a second napplet.hello', { type: NAPPLET_HELLO }, 'second-hello'],
  ] as const)('revokes and asks the host to remove the frame on %s at window level after the handoff', async (_label, data, reason) => {
    const { bridge, win, windowId, napplet, hello, windowLevel, revocations } = setup();
    hello();
    napplet.postMessage({ type: 'shell.ready' });
    await flush();
    expect(bridge.runtime.sessionRegistry.getEntryByWindowId(windowId)).toBeDefined();

    windowLevel(data);

    expect(revocations).toEqual([expect.objectContaining({ windowId, reason })]);
    expect(originRegistry.getPort(windowId)).toBeUndefined();
    expect(originRegistry.getWindowId(win)).toBeUndefined();
    expect(bridge.runtime.sessionRegistry.getEntryByWindowId(windowId)).toBeUndefined();
    // The shell MUST NOT re-bind a napplet identity to an existing iframe.
    expect(() => originRegistry.register(win, windowId, identity)).toThrow(/fresh iframe/);

    // The revoked document's port is closed: nothing it sends is processed.
    napplet.postMessage({ type: 'relay.subscribe', subId: 'after', filters: [] });
    await flush();
    expect(bridge.runtime.sessionRegistry.getEntryByWindowId(windowId)).toBeUndefined();
    expect(revocations).toHaveLength(1);
    bridge.destroy();
  });

  it('revokes a legacy window-level envelope that arrives instead of the hello', () => {
    const { bridge, win, windowId, windowLevel, revocations } = setup();
    windowLevel({ type: 'shell.ready' });
    expect(revocations).toEqual([expect.objectContaining({ windowId, reason: 'window-message' })]);
    expect(bridge.runtime.sessionRegistry.getEntryByWindowId(windowId)).toBeUndefined();
    expect(win.postMessage).not.toHaveBeenCalled();
    bridge.destroy();
  });

  it.each([
    ['no port', []],
    ['two ports', 'two'],
  ] as const)('revokes a napplet.hello carrying %s', (_label, ports) => {
    const { bridge, windowId, hello, revocations } = setup();
    const extra = new MessageChannel();
    hello(ports === 'two' ? [extra.port1, extra.port2] : []);
    expect(revocations).toEqual([expect.objectContaining({ windowId, reason: 'invalid-hello' })]);
    expect(originRegistry.getPort(windowId)).toBeUndefined();
    bridge.destroy();
  });

  describe('bootstrap faults (nostr-protocol/nips#2303 @ 15b7044, dskvr/nips#25)', () => {
    /** Transferred ports whose `close()` is observed. */
    function transferred(count: number): { ports: MessagePort[]; closes: ReturnType<typeof vi.fn>[] } {
      const ports: MessagePort[] = [];
      const closes: ReturnType<typeof vi.fn>[] = [];
      for (let index = 0; index < count; index += 1) {
        const port = new MessageChannel().port2;
        closes.push(vi.spyOn(port, 'close') as unknown as ReturnType<typeof vi.fn>);
        ports.push(port);
      }
      return { ports, closes };
    }

    it.each([
      ['a napplet.hello carrying no port', { type: NAPPLET_HELLO }, 0, 'invalid-hello'],
      ['a napplet.hello carrying two ports', { type: NAPPLET_HELLO }, 2, 'invalid-hello'],
      ['a napplet.hello carrying three ports', { type: NAPPLET_HELLO }, 3, 'invalid-hello'],
      ['a NAP envelope carrying a port', { type: 'shell.ready' }, 1, 'window-message'],
      ['a non-object message carrying two ports', 'hello', 2, 'window-message'],
    ] as const)('closes every transferred port, binds nothing and revokes before the handoff on %s', (_label, data, count, reason) => {
      const { bridge, win, windowId, hello, revocations } = setup();
      const { ports, closes } = transferred(count);
      hello(ports, data);

      for (const close of closes) expect(close).toHaveBeenCalledTimes(1);
      expect(revocations).toEqual([expect.objectContaining({ windowId, reason })]);
      expect(originRegistry.getPort(windowId)).toBeUndefined();
      expect(originRegistry.getWindowId(win)).toBeUndefined();
      expect(bridge.runtime.sessionRegistry.getEntryByWindowId(windowId)).toBeUndefined();
      bridge.destroy();
    });

    it.each([
      ['a NAP envelope carrying a port', { type: 'shell.ready' }, 'window-message'],
      ['a second napplet.hello carrying a port', { type: NAPPLET_HELLO }, 'second-hello'],
    ] as const)('closes the ports carried by %s after the handoff', (_label, data, reason) => {
      const { bridge, windowId, hello, revocations } = setup();
      hello();
      const { ports, closes } = transferred(1);
      hello(ports, data);
      expect(closes[0]).toHaveBeenCalledTimes(1);
      expect(revocations).toEqual([expect.objectContaining({ windowId, reason })]);
      bridge.destroy();
    });

    it.each([
      ['an invalid hello', [] as MessagePort[], { type: NAPPLET_HELLO }],
      ['a window-level envelope', [] as MessagePort[], { type: 'relay.subscribe', subId: 's', filters: [] }],
    ])('never binds a later valid hello from the same frame after %s', async (_label, faultPorts, faultData) => {
      const { bridge, win, windowId, napplet, hello, revocations } = setup();
      hello(faultPorts, faultData);
      // NIP-5D: a later valid hello "could then come from napplet code, carrying a port that code controls".
      hello();
      expect(originRegistry.getPort(windowId)).toBeUndefined();
      expect(originRegistry.getWindowId(win)).toBeUndefined();
      napplet.postMessage({ type: 'shell.ready' });
      await flush();
      expect(bridge.runtime.sessionRegistry.getEntryByWindowId(windowId)).toBeUndefined();
      expect(revocations).toHaveLength(1);
      bridge.destroy();
      napplet.close();
    });
  });

  it('revokes on a second iframe load observed by the host', () => {
    const { bridge, windowId, hello, revocations } = setup();
    const frame = observedFrame();
    bridge.observeFrame(frame as unknown as HTMLIFrameElement, windowId);
    hello();
    frame.dispatchEvent(new Event('load'));
    expect(revocations).toEqual([]);
    frame.dispatchEvent(new Event('load'));
    expect(revocations).toEqual([expect.objectContaining({ windowId, reason: 'second-load' })]);
    expect(originRegistry.getPort(windowId)).toBeUndefined();
    bridge.destroy();
  });

  it('revokes when the napplet side of the port closes', async () => {
    const { bridge, windowId, napplet, hello, revocations } = setup();
    hello();
    napplet.close();
    await flush();
    expect(revocations).toEqual([expect.objectContaining({ windowId, reason: 'port-closed' })]);
    bridge.destroy();
  });

  it('does not report a revocation when the host retires the window itself', async () => {
    const { bridge, windowId, napplet, hello, revocations } = setup();
    hello();
    originRegistry.unregister(windowId);
    await flush();
    expect(revocations).toEqual([]);
    napplet.close();
    bridge.destroy();
  });

  it('drops port traffic when observation withdraws the source before session setup', async () => {
    const { bridge, hooks, napplet, hello, win, windowId } = setup();
    hello();
    const inbox = vi.fn();
    napplet.addEventListener('message', inbox);
    napplet.start();
    hooks.onNappletMessage = () => originRegistry.unregister(windowId);
    napplet.postMessage({ type: 'shell.ready' });
    await flush();

    expect(originRegistry.getWindowId(win)).toBeUndefined();
    expect(originRegistry.getPort(windowId)).toBeUndefined();
    expect(inbox).not.toHaveBeenCalled();
    bridge.destroy();
    napplet.close();
  });

  it('does not create a session when environment resolution withdraws the source', () => {
    const windowId = 'port-window';
    const { bridge, hello, win } = setup(windowId, undefined, {
      resolveEnvironment: () => {
      originRegistry.unregister(windowId);
      return { domains: ['shell'], services: [] };
      },
    });
    hello();

    expect(originRegistry.getWindowId(win)).toBeUndefined();
    expect(bridge.runtime.sessionRegistry.getEntryByWindowId(windowId)).toBeUndefined();
    bridge.destroy();
  });

  it('drops stale delivery after a filter replaces the source and admits the replacement', async () => {
    let replace = true;
    const { bridge, hooks, napplet, hello, windowId } = setup();
    const replacement = makeFrameWindow();
    const replacementChannel = new MessageChannel();
    const handled = vi.spyOn(bridge.runtime, 'handleMessage');
    hooks.filterNappletMessage = () => {
      if (replace) {
        replace = false;
        originRegistry.register(replacement, windowId, identity);
        bridge.handleMessage({ source: replacement, origin: 'null', data: { type: NAPPLET_HELLO }, ports: [replacementChannel.port2] } as unknown as MessageEvent);
        return 'defer';
      }
      return 'dispatch';
    };
    hello();
    napplet.postMessage({ type: 'relay.subscribe', subId: 'stale', filters: [] });
    await flush();

    expect(bridge.releaseDeferred(windowId)).toBe(0);
    expect(handled).not.toHaveBeenCalled();
    expect(originRegistry.getIframeWindow(windowId)).toBe(replacement);

    replacementChannel.port1.postMessage({ type: 'relay.subscribe', subId: 'fresh', filters: [] });
    await flush();
    expect(handled).toHaveBeenCalledWith(windowId, expect.objectContaining({ subId: 'fresh' }));
    handled.mockRestore();
    bridge.destroy();
    napplet.close();
    replacementChannel.port1.close();
  });

  it('drops window-level messages from sources the shell did not create', () => {
    const { bridge, revocations } = setup();
    const channel = new MessageChannel();
    bridge.handleMessage({
      source: makeFrameWindow(),
      origin: 'null',
      data: { type: NAPPLET_HELLO },
      ports: [channel.port2],
    } as unknown as MessageEvent);
    expect(revocations).toEqual([]);
    expect(originRegistry.getAllWindowIds()).toEqual(['port-window']);
    bridge.destroy();
    channel.port1.close();
  });

  it('lets the host revoke a binding explicitly and keeps revocation idempotent', () => {
    const { bridge, windowId, hello, revocations } = setup();
    hello();
    bridge.revokeNapplet(windowId);
    bridge.revokeNapplet(windowId);
    expect(revocations).toEqual([expect.objectContaining({ windowId, reason: 'host' })]);
    bridge.destroy();
  });
});

describe('NIP-5D port observation hook', () => {
  beforeEach(() => originRegistry.clear());
  afterEach(() => originRegistry.clear());

  it('reports each port envelope to onNappletMessage before dispatch and survives hook errors', async () => {
    const seen: Array<[string, unknown]> = [];
    const hooks = makeHooks(() => {});
    hooks.onNappletMessage = (windowId, message) => {
      seen.push([windowId, message]);
      throw new Error('host hook failure');
    };
    const bridge = createShellBridge(hooks);
    const win = makeFrameWindow();
    originRegistry.register(win, 'observed', identity);
    const channel = new MessageChannel();
    bridge.handleMessage({ source: win, origin: 'null', data: { type: NAPPLET_HELLO }, ports: [channel.port2] } as unknown as MessageEvent);
    const reply = nextMessage(channel.port1);
    channel.port1.postMessage({ type: 'shell.ready' });
    await expect(reply).resolves.toMatchObject({ type: 'shell.init' });
    expect(seen).toEqual([['observed', { type: 'shell.ready' }]]);
    bridge.destroy();
    channel.port1.close();
  });
});

// kehto/web#381: revocation backstop for the experimental nested-context lock.
describe('nested-context tripwire', () => {
  beforeEach(() => originRegistry.clear());
  afterEach(() => originRegistry.clear());

  it('revokes and refuses to observe a frame without a protected host', () => {
    const { bridge, windowId, win, hello, revocations } = setup();
    const frame = observedFrame();
    frame.ownerDocument.querySelectorAll = () => [];
    expect(() => bridge.observeFrame(frame as unknown as HTMLIFrameElement, windowId)).toThrow(/frame-src/);
    expect(frame.remove).toHaveBeenCalledOnce();
    expect(originRegistry.getWindowId(win)).toBeUndefined();
    hello();
    expect(originRegistry.getPort(windowId)).toBeUndefined();
    expect(revocations).toHaveLength(1);
    bridge.destroy();
  });

  it('refuses a second presenter without closing the original binding', async () => {
    const first = setup('first');
    const second = setup('second');
    first.hello();
    const port = originRegistry.getPort(first.windowId)!;
    expect(originRegistry.bindPort(second.windowId, port)).toBe(false);
    second.hello([port]);
    expect(second.revocations).toHaveLength(1);
    expect(originRegistry.getWindowId(second.win)).toBeUndefined();
    expect(originRegistry.getPort(first.windowId)).toBe(port);
    const reply = nextMessage(first.napplet);
    first.napplet.postMessage({ type: 'shell.ready' });
    await expect(reply).resolves.toMatchObject({ type: 'shell.init' });
    first.bridge.destroy();
    second.bridge.destroy();
  });

  it('closes the transferred port before admitting a hello with a child already present', () => {
    const { bridge, win, windowId, hello, revocations } = setup();
    Object.defineProperty(win, 'length', { value: 1 });
    const port = new MessageChannel().port2;
    const close = vi.spyOn(port, 'close');
    hello([port]);
    expect(close).toHaveBeenCalledOnce();
    expect(revocations).toEqual([expect.objectContaining({ reason: 'nested-context' })]);
    expect(bridge.runtime.sessionRegistry.getEntryByWindowId(windowId)).toBeUndefined();
    bridge.destroy();
  });

  function lockedSetup(nestedContextLock: boolean | undefined) {
    const context = setup();
    const frame = observedFrame();
    context.bridge.observeFrame(frame as unknown as HTMLIFrameElement, context.windowId, nestedContextLock === undefined ? undefined : { nestedContextLock });
    context.hello();
    return { ...context, frame, setChildren: (count: number) => { (context.win as unknown as { length: number }).length = count; } };
  }

  it('leaves the frame slot to the host on deliberate retirement', () => {
    const { bridge, windowId, napplet, frame } = lockedSetup(undefined);
    bridge.revokeNapplet(windowId, 'host');
    expect(originRegistry.getPort(windowId)).toBeUndefined();
    expect(bridge.runtime.sessionRegistry.getEntryByWindowId(windowId)).toBeUndefined();
    expect(frame.remove).not.toHaveBeenCalled();
    bridge.destroy();
    napplet.close();
  });

  it('revokes a locked napplet whose Window holds a child frame on its next port envelope', async () => {
    const { bridge, windowId, napplet, frame, revocations, setChildren } = lockedSetup(true);
    const close = vi.spyOn(originRegistry.getPort(windowId)!, 'close');
    setChildren(0);
    napplet.postMessage({ type: 'shell.ready' });
    await flush();
    expect(revocations).toEqual([]);
    setChildren(1);
    napplet.postMessage({ type: 'relay.subscribe', subId: 's1', filters: [] });
    await flush();
    expect(revocations).toEqual([expect.objectContaining({ windowId, reason: 'nested-context' })]);
    expect(originRegistry.getPort(windowId)).toBeUndefined();
    expect(bridge.runtime.sessionRegistry.getEntryByWindowId(windowId)).toBeUndefined();
    expect(close).toHaveBeenCalledOnce();
    expect(frame.remove).toHaveBeenCalledOnce();
    bridge.destroy();
  });

  it('revokes a locked napplet that holds a child frame at load', () => {
    const { bridge, windowId, frame, revocations, setChildren } = lockedSetup(true);
    setChildren(2);
    frame.dispatchEvent(new Event('load'));
    expect(revocations).toEqual([expect.objectContaining({ windowId, reason: 'nested-context' })]);
    bridge.destroy();
  });

  it.each([['no options', undefined], ['lock off (ignored)', false]] as const)(
    'trips for every napplet that holds a child frame, whatever the option (%s): NIP-5D requires detection',
    (_label, lock) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const { bridge, windowId, frame, revocations, setChildren } = lockedSetup(lock);
      setChildren(1);
      frame.dispatchEvent(new Event('load'));
      expect(revocations).toEqual([expect.objectContaining({ windowId, reason: 'nested-context' })]);
      const ignored = (): string[] => warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('KEHTO_OBSERVE_FRAME_LOCK_IGNORED'));
      if (lock === false) {
        // The retired opt-out is named, actionable, and warned once per page.
        bridge.observeFrame(observedFrame() as unknown as HTMLIFrameElement, 'another', { nestedContextLock: false });
        expect(ignored()).toEqual([expect.stringMatching(/^\[KEHTO_OBSERVE_FRAME_LOCK_IGNORED\] observeFrame\(\{ nestedContextLock: false \}\) is ignored: .*Drop the option/)]);
      } else {
        expect(ignored()).toEqual([]);
      }
      bridge.destroy();
      warn.mockRestore();
    },
  );

  it('does not trip a napplet without a child frame', async () => {
    const { bridge, napplet, frame, revocations, setChildren } = lockedSetup(undefined);
    setChildren(0);
    frame.dispatchEvent(new Event('load'));
    napplet.postMessage({ type: 'shell.ready' });
    await flush();
    expect(revocations).toEqual([]);
    bridge.destroy();
    napplet.close();
  });
});

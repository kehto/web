/**
 * NAP-INC over the real shell transport (napplet/naps#162 @ 005a70f).
 *
 * `admitBrowserDocument` registers a session before the frame's
 * `napplet.hello`, so a live INC endpoint can exist with no bound port. The
 * shell adapter reports that to the runtime, and NAP-INC says an open fails
 * when the target "cannot receive the notification".
 *
 * Not covered here: an established channel whose peer loses its port. The
 * shell revokes a binding whose port closes, which retires the endpoint and
 * closes its channels as `peer destroyed` first.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShellBridge, NAPPLET_HELLO } from './shell-bridge.js';
import { originRegistry } from './origin-registry.js';
import type { ShellAdapter } from './types.js';

function makeHooks(): ShellAdapter {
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
    capabilities: { resolveEnvironment: () => ({ domains: ['shell', 'inc'], services: [] }) },
  };
}

type Wire = { type: string; [key: string]: unknown };

function collect(port: MessagePort): Wire[] {
  const received: Wire[] = [];
  port.addEventListener('message', (event) => received.push(event.data as Wire));
  port.start();
  return received;
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

describe('NAP-INC channel open to an endpoint without a bound port', () => {
  beforeEach(() => originRegistry.clear());
  afterEach(() => originRegistry.clear());

  it('fails as target unavailable, then opens once the target has said hello', async () => {
    const bridge = createShellBridge(makeHooks());
    const openerWindow = { postMessage: vi.fn() } as unknown as Window;
    const targetWindow = { postMessage: vi.fn() } as unknown as Window;
    originRegistry.register(openerWindow, 'opener', { dTag: 'opener', aggregateHash: 'a'.repeat(64) });
    originRegistry.register(targetWindow, 'target', { dTag: 'target', aggregateHash: 'b'.repeat(64) });

    const opener = new MessageChannel();
    bridge.handleMessage({ source: openerWindow, origin: 'null', data: { type: NAPPLET_HELLO }, ports: [opener.port2] } as unknown as MessageEvent);
    const openerInbox = collect(opener.port1);
    opener.port1.postMessage({ type: 'shell.ready' });
    await flush();

    // The admission path: a session registered ahead of the frame's hello.
    const openerEntry = bridge.runtime.sessionRegistry.getEntryByWindowId('opener');
    if (!openerEntry) throw new Error('opener session missing');
    bridge.runtime.sessionRegistry.register('target', { ...openerEntry, windowId: 'target', dTag: 'target', aggregateHash: 'b'.repeat(64) });
    const targetId = bridge.runtime.getIncEndpointId('target');
    expect(targetId).toEqual(expect.any(String));
    expect(await bridge.getIncEndpointId('target')).toBe(targetId);
    expect(originRegistry.getPort('target')).toBeUndefined();

    opener.port1.postMessage({ type: 'inc.channel.open', id: 'o1', target: targetId });
    await flush();
    expect(openerInbox.filter((message) => message.type === 'inc.channel.open.result')).toEqual([
      { type: 'inc.channel.open.result', id: 'o1', error: 'target unavailable' },
    ]);

    const target = new MessageChannel();
    bridge.handleMessage({ source: targetWindow, origin: 'null', data: { type: NAPPLET_HELLO }, ports: [target.port2] } as unknown as MessageEvent);
    const targetInbox = collect(target.port1);
    opener.port1.postMessage({ type: 'inc.channel.open', id: 'o2', target: bridge.runtime.getIncEndpointId('target') });
    await flush();
    const result = openerInbox.find((message) => message.id === 'o2');
    expect(result).toMatchObject({ type: 'inc.channel.open.result', id: 'o2', channelId: expect.any(String) });
    expect(targetInbox).toEqual([{ type: 'inc.channel.opened', channelId: result?.channelId, peer: bridge.runtime.getIncEndpointId('opener') }]);

    opener.port1.postMessage({ type: 'inc.channel.emit', channelId: result?.channelId, payload: { n: 1 } });
    await flush();
    expect(targetInbox.at(-1)).toEqual({
      type: 'inc.channel.event', channelId: result?.channelId, sender: bridge.runtime.getIncEndpointId('opener'), payload: { n: 1 },
    });
    expect(openerInbox.some((message) => message.type === 'inc.channel.closed')).toBe(false);

    bridge.destroy();
    opener.port1.close();
    target.port1.close();
  });
});

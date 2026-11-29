/**
 * NIP-5D (nostr-protocol/nips#2303 @ 15b7044, Identity): every teardown removes the
 * iframe. `@kehto/shell` does not own the frame element, so removal is the host's
 * `ShellAdapter.onNappletRevoked`. A host without that hook gets one actionable warning.
 */

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { ShellAdapter } from './types.js';

function makeHooks(withRevocationHook: boolean): ShellAdapter {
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
    capabilities: { resolveEnvironment: () => ({ domains: ['relay'], services: [] }) },
    ...(withRevocationHook ? { onNappletRevoked: () => {} } : {}),
  };
}

async function freshModules() {
  vi.resetModules();
  const { createShellBridge } = await import('./shell-bridge.js');
  const { originRegistry } = await import('./origin-registry.js');
  return { createShellBridge, originRegistry };
}

function invalidHello(bridge: { handleMessage(event: MessageEvent): void }, win: Window): void {
  bridge.handleMessage({ source: win, origin: 'null', data: { type: 'napplet.hello' }, ports: [] } as unknown as MessageEvent);
}

describe('revocation without a host removal hook', () => {
  let warn: MockInstance<typeof console.warn>;
  beforeEach(() => { warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => warn.mockRestore());

  it('warns once, naming the hook, and still revokes', async () => {
    const { createShellBridge, originRegistry } = await freshModules();
    const bridge = createShellBridge(makeHooks(false));
    const first = {} as Window;
    const second = {} as Window;
    originRegistry.register(first, 'w1', { dTag: 'a', aggregateHash: 'a'.repeat(64) });
    originRegistry.register(second, 'w2', { dTag: 'b', aggregateHash: 'b'.repeat(64) });

    invalidHello(bridge, first);
    invalidHello(bridge, second);

    const calls = warn.mock.calls.filter(([message]) => String(message).includes('onNappletRevoked'));
    expect(calls).toHaveLength(1);
    expect(String(calls[0][0])).toMatch(/NIP-5D requires the host to remove the iframe/);
    expect(originRegistry.getWindowId(first)).toBeUndefined();
    expect(originRegistry.getWindowId(second)).toBeUndefined();
    bridge.destroy();
  });

  it('stays quiet when the host removes frames itself', async () => {
    const { createShellBridge, originRegistry } = await freshModules();
    const bridge = createShellBridge(makeHooks(true));
    const win = {} as Window;
    originRegistry.register(win, 'w1', { dTag: 'a', aggregateHash: 'a'.repeat(64) });
    invalidHello(bridge, win);
    expect(warn.mock.calls.some(([message]) => String(message).includes('onNappletRevoked'))).toBe(false);
    bridge.destroy();
  });
});

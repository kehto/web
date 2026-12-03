/**
 * runtime.test.ts — Integration tests for the inc channel sub-protocol (NAP-04 / DRIFT-RT-09).
 *
 * Exercises the full 14-type @napplet/nap/inc surface via createRuntime → handleMessage
 * round-trips between three mock napplet windows (A, B, C). The channel sub-protocol
 * tests (open / emit / event fanout / list / close / broadcast) are the RED baseline for
 * Plan 12-04 Task 2's handleIncMessage extension.
 *
 * Test 6 additionally asserts that `inc.subscribe` emits an `inc.subscribe.result`
 * envelope — the canonical nap-inc contract that the pre-12-04 handler silently dropped.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createRuntime } from './runtime.js';
import type { Runtime } from './runtime.js';
import { createMockRuntimeAdapter, createNip5dSessionEntry } from './test-utils.js';
import type { MockRuntimeContext, SentMessage } from './test-utils.js';
import type { NappletMessage } from '@napplet/core';

// Timer globals (available in all JS runtimes) — declare here so test files
// compile without the DOM lib, matching the runtime.ts convention.
declare function setTimeout(callback: (...args: unknown[]) => void, ms: number): unknown;

// ─── Helpers ──────────────────────────────────────────────────────────────────

const WINDOW_A = 'win-A';
const WINDOW_B = 'win-B';
const WINDOW_C = 'win-C';
const DTAG_A = 'napp-A';
const DTAG_B = 'napp-B';
const DTAG_C = 'napp-C';
const HASH = 'a'.repeat(64);

/** Find all envelopes with an exact type match for a given window. */
function envelopesOfType(sent: SentMessage[], windowId: string, type: string): NappletMessage[] {
  return sent
    .filter((s) => s.windowId === windowId && typeof s.message === 'object' && !Array.isArray(s.message))
    .map((s) => s.message as NappletMessage)
    .filter((m) => m.type === type);
}

function createAgedSessionEntry(windowId: string, dTag: string) {
  const entry = createNip5dSessionEntry(windowId, dTag, HASH);
  (entry as { registeredAt: number }).registeredAt = Date.now() - 10_000;
  return entry;
}

// ─── Setup ────────────────────────────────────────────────────────────────────

describe('inc channel sub-protocol (NAP-04 / DRIFT-RT-09)', () => {
  let ctx: MockRuntimeContext;
  let runtime: Runtime;
  // NAP-INC 377bf939: peers are addressed by runtime-assigned endpoint identifiers.
  let ID_A: string;
  let ID_B: string;
  let ID_C: string;

  beforeEach(() => {
    ctx = createMockRuntimeAdapter();
    let channelIdCounter = 0;
    ctx.hooks.crypto.randomUUID = () => (++channelIdCounter).toString(16).padStart(32, '0');
    runtime = createRuntime(ctx.hooks);
    // Register three NIP-5D sessions — public INC identities are endpoint identifiers, not dTags.
    // Window IDs remain runtime-local transport keys.
    runtime.sessionRegistry.register(WINDOW_A, createNip5dSessionEntry(WINDOW_A, DTAG_A, HASH));
    runtime.sessionRegistry.register(WINDOW_B, createNip5dSessionEntry(WINDOW_B, DTAG_B, HASH));
    runtime.sessionRegistry.register(WINDOW_C, createNip5dSessionEntry(WINDOW_C, DTAG_C, HASH));
    ID_A = runtime.getIncEndpointId(WINDOW_A)!;
    ID_B = runtime.getIncEndpointId(WINDOW_B)!;
    ID_C = runtime.getIncEndpointId(WINDOW_C)!;
  });

  // ─── Test 1: channel.open ───────────────────────────────────────────────────

  it('channel.open sends target opened before the correlated endpoint-identifier result', () => {
    runtime.handleMessage(WINDOW_A, {
      type: 'inc.channel.open',
      id: 'q1',
      target: ID_B,
      peer: 'forged-peer',
    } as NappletMessage);

    const opened = envelopesOfType(ctx.sent, WINDOW_B, 'inc.channel.opened');
    const results = envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.open.result');
    expect(opened).toHaveLength(1);
    expect(results).toHaveLength(1);
    const r = results[0] as NappletMessage & { id: string; channelId?: string; peer?: string; error?: string };
    const targetOpened = opened[0] as NappletMessage & { channelId: string; peer: string };
    expect(r.id).toBe('q1');
    expect(r.error).toBeUndefined();
    expect(typeof r.channelId).toBe('string');
    // Opaque 32-char id derived from hooks.crypto.randomUUID() with hyphens stripped.
    // Tolerates mock UUID shapes (alnum) as well as real UUIDv4 (lowercase hex).
    expect(r.channelId).toMatch(/^[a-z0-9]{32}$/);
    expect(r.peer).toBe(ID_B);
    expect(targetOpened).toEqual({ type: 'inc.channel.opened', channelId: r.channelId, peer: ID_A });
    expect(ctx.sent.map(({ windowId }) => windowId)).toEqual([WINDOW_B, WINDOW_A]);
  });

  it('caps concurrent channels for the opener and releases both endpoint slots on close', () => {
    runtime.sessionRegistry.register(WINDOW_A, createAgedSessionEntry(WINDOW_A, DTAG_A));
    const admittedChannelIds: string[] = [];

    for (let index = 0; index < 32; index += 1) {
      const id = `source-cap-${index}`;
      runtime.handleMessage(WINDOW_A, {
        type: 'inc.channel.open',
        id,
        target: ID_B,
      } as NappletMessage);

      const result = envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.open.result').at(-1) as
        NappletMessage & { id: string; channelId?: string; error?: string };
      expect(result).toMatchObject({ id });
      expect(result.error).toBeUndefined();
      expect(result.channelId).toBeDefined();
      admittedChannelIds.push(result.channelId as string);

      const targetIndex = ctx.sent.findIndex(({ windowId, message }) =>
        windowId === WINDOW_B
        && (message as NappletMessage).type === 'inc.channel.opened'
        && (message as NappletMessage & { channelId?: string }).channelId === result.channelId);
      const sourceIndex = ctx.sent.findIndex(({ windowId, message }) =>
        windowId === WINDOW_A
        && (message as NappletMessage).type === 'inc.channel.open.result'
        && (message as NappletMessage & { id?: string }).id === id);
      expect(targetIndex).toBeGreaterThanOrEqual(0);
      expect(targetIndex).toBeLessThan(sourceIndex);
    }

    const freeTargetOpenedBefore = envelopesOfType(ctx.sent, WINDOW_C, 'inc.channel.opened').length;
    runtime.handleMessage(WINDOW_A, {
      type: 'inc.channel.open',
      id: 'source-over-limit',
      target: ID_C,
    } as NappletMessage);

    expect(envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.open.result').at(-1)).toEqual({
      type: 'inc.channel.open.result',
      id: 'source-over-limit',
      error: 'channel limit reached',
    });
    expect(envelopesOfType(ctx.sent, WINDOW_C, 'inc.channel.opened')).toHaveLength(freeTargetOpenedBefore);

    runtime.handleMessage(WINDOW_A, {
      type: 'inc.channel.close',
      channelId: admittedChannelIds[0],
    } as NappletMessage);

    runtime.handleMessage(WINDOW_A, {
      type: 'inc.channel.open',
      id: 'source-replacement',
      target: ID_C,
    } as NappletMessage);
    expect(envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.open.result').at(-1)).toMatchObject({
      type: 'inc.channel.open.result',
      id: 'source-replacement',
      peer: ID_C,
    });
    expect(envelopesOfType(ctx.sent, WINDOW_C, 'inc.channel.opened')).toHaveLength(freeTargetOpenedBefore + 1);

    runtime.handleMessage(WINDOW_C, {
      type: 'inc.channel.open',
      id: 'target-replacement',
      target: ID_B,
    } as NappletMessage);
    expect(envelopesOfType(ctx.sent, WINDOW_C, 'inc.channel.open.result').at(-1)).toMatchObject({
      type: 'inc.channel.open.result',
      id: 'target-replacement',
      peer: ID_B,
    });
  });

  it('caps concurrent channels for a target when every opener remains below the limit', () => {
    for (let index = 0; index <= 32; index += 1) {
      const windowId = `win-target-cap-source-${index}`;
      const dTag = `napp-target-cap-source-${index}`;
      runtime.sessionRegistry.register(windowId, createNip5dSessionEntry(windowId, dTag, HASH));
    }

    for (let index = 0; index < 32; index += 1) {
      const windowId = `win-target-cap-source-${index}`;
      runtime.handleMessage(windowId, {
        type: 'inc.channel.open',
        id: `target-cap-${index}`,
        target: ID_B,
      } as NappletMessage);
      expect(envelopesOfType(ctx.sent, windowId, 'inc.channel.open.result')).toEqual([
        expect.objectContaining({
          type: 'inc.channel.open.result',
          id: `target-cap-${index}`,
          peer: ID_B,
        }),
      ]);
    }

    const openedBefore = envelopesOfType(ctx.sent, WINDOW_B, 'inc.channel.opened');
    expect(openedBefore).toHaveLength(32);

    const overLimitWindow = 'win-target-cap-source-32';
    runtime.handleMessage(overLimitWindow, {
      type: 'inc.channel.open',
      id: 'target-over-limit',
      target: ID_B,
    } as NappletMessage);

    expect(envelopesOfType(ctx.sent, overLimitWindow, 'inc.channel.open.result')).toEqual([
      {
        type: 'inc.channel.open.result',
        id: 'target-over-limit',
        error: 'channel limit reached',
      },
    ]);
    expect(envelopesOfType(ctx.sent, WINDOW_B, 'inc.channel.opened')).toHaveLength(32);
  });

  // ─── Test 2: channel.emit (sender exclusion) ───────────────────────────────

  it('channel.emit delivers to peer, excludes sender', () => {
    runtime.handleMessage(WINDOW_A, {
      type: 'inc.channel.open',
      id: 'q1',
      target: ID_B,
    } as NappletMessage);
    const openResult = envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.open.result')[0] as
      NappletMessage & { channelId: string };
    const channelId = openResult.channelId;
    expect(channelId).toBeDefined();

    ctx.sent.length = 0; // drain
    runtime.handleMessage(WINDOW_A, {
      type: 'inc.channel.emit',
      channelId,
      payload: { msg: 'hi' },
    } as NappletMessage);

    // B receives exactly one channel.event with sender=A
    const bEvents = envelopesOfType(ctx.sent, WINDOW_B, 'inc.channel.event');
    expect(bEvents).toHaveLength(1);
    const ev = bEvents[0] as NappletMessage & { channelId: string; sender: string; payload?: unknown };
    expect(ev.channelId).toBe(channelId);
    expect(ev.sender).toBe(ID_A);
    expect(ev.payload).toEqual({ msg: 'hi' });

    // A receives nothing for its own emit (sender exclusion)
    const aEvents = envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.event');
    expect(aEvents).toHaveLength(0);
  });

  // ─── Test 3: channel.list ──────────────────────────────────────────────────

  it('channel.list returns open channels', () => {
    runtime.handleMessage(WINDOW_A, {
      type: 'inc.channel.open',
      id: 'open-1',
      target: ID_B,
    } as NappletMessage);
    const openResult = envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.open.result')[0] as
      NappletMessage & { channelId: string };
    const channelId = openResult.channelId;

    ctx.sent.length = 0;
    runtime.handleMessage(WINDOW_A, {
      type: 'inc.channel.list',
      id: 'q2',
    } as NappletMessage);

    const listResults = envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.list.result');
    expect(listResults).toHaveLength(1);
    const r = listResults[0] as NappletMessage & { id: string; channels: Array<{ id: string; peer: string }> };
    expect(r.id).toBe('q2');
    expect(r.channels).toEqual([{ id: channelId, peer: ID_B }]);
  });

  // ─── Test 4: channel.close ─────────────────────────────────────────────────

  it('channel.close notifies both parties, removes entry', () => {
    runtime.handleMessage(WINDOW_A, {
      type: 'inc.channel.open',
      id: 'open-1',
      target: ID_B,
    } as NappletMessage);
    const openResult = envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.open.result')[0] as
      NappletMessage & { channelId: string };
    const channelId = openResult.channelId;

    ctx.sent.length = 0;
    runtime.handleMessage(WINDOW_A, {
      type: 'inc.channel.close',
      channelId,
    } as NappletMessage);

    // Both A and B receive inc.channel.closed
    const aClosed = envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.closed');
    const bClosed = envelopesOfType(ctx.sent, WINDOW_B, 'inc.channel.closed');
    expect(aClosed).toHaveLength(1);
    expect(bClosed).toHaveLength(1);
    expect((aClosed[0] as NappletMessage & { channelId: string }).channelId).toBe(channelId);
    expect((bClosed[0] as NappletMessage & { channelId: string }).channelId).toBe(channelId);
    expect(aClosed[0]).not.toHaveProperty('reason');
    expect(bClosed[0]).not.toHaveProperty('reason');

    // Subsequent list from A returns empty
    ctx.sent.length = 0;
    runtime.handleMessage(WINDOW_A, { type: 'inc.channel.list', id: 'q3' } as NappletMessage);
    const listResult = envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.list.result')[0] as
      NappletMessage & { channels: Array<{ id: string; peer: string }> };
    expect(listResult.channels).toEqual([]);
  });

  // ─── Test 5: channel.broadcast ─────────────────────────────────────────────

  it('channel.broadcast emits to all peers across open channels', () => {
    // Open A↔B
    runtime.handleMessage(WINDOW_A, {
      type: 'inc.channel.open', id: 'open-ab', target: ID_B,
    } as NappletMessage);
    const rAB = envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.open.result')[0] as
      NappletMessage & { channelId: string };
    const channelAB = rAB.channelId;
    // Open A↔C
    runtime.handleMessage(WINDOW_A, {
      type: 'inc.channel.open', id: 'open-ac', target: ID_C,
    } as NappletMessage);
    const rAC = (envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.open.result'))[1] as
      NappletMessage & { channelId: string };
    const channelAC = rAC.channelId;
    expect(channelAB).not.toBe(channelAC);

    ctx.sent.length = 0;
    runtime.handleMessage(WINDOW_A, {
      type: 'inc.channel.broadcast',
      payload: { x: 1 },
    } as NappletMessage);

    // B and C each receive exactly one inc.channel.event for their respective channelId
    const bEvents = envelopesOfType(ctx.sent, WINDOW_B, 'inc.channel.event');
    const cEvents = envelopesOfType(ctx.sent, WINDOW_C, 'inc.channel.event');
    expect(bEvents).toHaveLength(1);
    expect(cEvents).toHaveLength(1);
    expect((bEvents[0] as NappletMessage & { channelId: string; sender: string; payload?: unknown })).toMatchObject({
      channelId: channelAB, sender: ID_A, payload: { x: 1 },
    });
    expect((cEvents[0] as NappletMessage & { channelId: string; sender: string; payload?: unknown })).toMatchObject({
      channelId: channelAC, sender: ID_A, payload: { x: 1 },
    });
    // A receives nothing
    const aEvents = envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.event');
    expect(aEvents).toHaveLength(0);
  });

  it('omits absent payloads and preserves explicit null and falsy payloads', () => {
    runtime.handleMessage(WINDOW_B, { type: 'inc.subscribe', id: 'topic-sub', topic: 'payload-topic' } as NappletMessage);
    ctx.sent.length = 0;
    runtime.handleMessage(WINDOW_A, { type: 'inc.emit', topic: 'payload-topic' } as NappletMessage);
    const topicEvent = envelopesOfType(ctx.sent, WINDOW_B, 'inc.event')[0] as unknown as Record<string, unknown>;
    expect(Object.hasOwn(topicEvent, 'payload')).toBe(false);

    runtime.handleMessage(WINDOW_A, { type: 'inc.channel.open', id: 'payload-open', target: ID_B } as NappletMessage);
    const channelId = envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.open.result').at(-1) as NappletMessage & { channelId: string };
    ctx.sent.length = 0;
    runtime.handleMessage(WINDOW_A, { type: 'inc.channel.emit', channelId: channelId.channelId } as NappletMessage);
    const channelEvent = envelopesOfType(ctx.sent, WINDOW_B, 'inc.channel.event')[0] as unknown as Record<string, unknown>;
    expect(Object.hasOwn(channelEvent, 'payload')).toBe(false);

    runtime.handleMessage(WINDOW_A, { type: 'inc.channel.broadcast', payload: null } as NappletMessage);
    const broadcastEvent = envelopesOfType(ctx.sent, WINDOW_B, 'inc.channel.event').at(-1) as unknown as Record<string, unknown>;
    expect(Object.hasOwn(broadcastEvent, 'payload')).toBe(true);
    expect(broadcastEvent.payload).toBeNull();

    for (const payload of [false, 0, '', [], {}]) {
      ctx.sent.length = 0;
      runtime.handleMessage(WINDOW_A, { type: 'inc.emit', topic: 'payload-topic', payload } as NappletMessage);
      const explicitEvent = envelopesOfType(ctx.sent, WINDOW_B, 'inc.event')[0] as unknown as Record<string, unknown>;
      expect(Object.hasOwn(explicitEvent, 'payload')).toBe(true);
      expect(explicitEvent.payload).toEqual(payload);
    }
  });

  // ─── Test 6: subscribe.result ──────────────────────────────────────────────

  it('inc.subscribe emits inc.subscribe.result', () => {
    runtime.handleMessage(WINDOW_A, {
      type: 'inc.subscribe',
      id: 'q3',
      topic: 'foo',
    } as NappletMessage);

    const results = envelopesOfType(ctx.sent, WINDOW_A, 'inc.subscribe.result');
    expect(results).toHaveLength(1);
    const r = results[0] as NappletMessage & { id: string; error?: string };
    expect(r.id).toBe('q3');
    expect(r.error).toBeUndefined();
  });

  it('fails closed for dead, ambiguous, window-ID, and pubkey channel targets', () => {
    runtime.sessionRegistry.register('win-duplicate', createNip5dSessionEntry('win-duplicate', DTAG_B, HASH));

    for (const [id, target] of [
      ['dead', 'missing-napp'],
      ['ambiguous', DTAG_B],
      ['window', WINDOW_C],
      ['pubkey', 'a'.repeat(64)],
    ]) {
      runtime.handleMessage(WINDOW_A, { type: 'inc.channel.open', id, target } as NappletMessage);
    }

    const results = envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.open.result');
    expect(results).toHaveLength(4);
    for (const result of results) {
      expect(result).toMatchObject({ type: 'inc.channel.open.result', error: 'target not found' });
      expect(result).not.toHaveProperty('channelId');
      expect(result).not.toHaveProperty('peer');
    }
    expect(envelopesOfType(ctx.sent, WINDOW_B, 'inc.channel.opened')).toEqual([]);
    runtime.handleMessage(WINDOW_A, { type: 'inc.channel.list', id: 'list' } as NappletMessage);
    expect(envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.list.result')[0]).toMatchObject({ channels: [] });
  });

  it('fails without retaining state when target opened delivery is unavailable', () => {
    let unavailableCtx: MockRuntimeContext;
    unavailableCtx = createMockRuntimeAdapter({
      sendToNapplet(windowId, message) {
        if (windowId === WINDOW_B) throw new Error('target unavailable');
        unavailableCtx.sent.push({ windowId, message });
      },
    });
    const unavailableRuntime = createRuntime(unavailableCtx.hooks);
    unavailableRuntime.sessionRegistry.register(WINDOW_A, createNip5dSessionEntry(WINDOW_A, DTAG_A, HASH));
    unavailableRuntime.sessionRegistry.register(WINDOW_B, createNip5dSessionEntry(WINDOW_B, DTAG_B, HASH));

    unavailableRuntime.handleMessage(WINDOW_A, {
      type: 'inc.channel.open', id: 'unavailable', target: unavailableRuntime.getIncEndpointId(WINDOW_B),
    } as NappletMessage);

    const result = envelopesOfType(unavailableCtx.sent, WINDOW_A, 'inc.channel.open.result')[0];
    expect(result).toEqual({ type: 'inc.channel.open.result', id: 'unavailable', error: 'target unavailable' });
    unavailableCtx.sent.length = 0;
    unavailableRuntime.handleMessage(WINDOW_A, { type: 'inc.channel.list', id: 'list' } as NappletMessage);
    expect(envelopesOfType(unavailableCtx.sent, WINDOW_A, 'inc.channel.list.result')[0]).toMatchObject({ channels: [] });
  });

  it.each(['block', 'revoke inc:channel'] as const)(
    'rejects channel.open before target delivery when target ACL policy is %s',
    (mutation) => {
      if (mutation === 'block') {
        runtime.aclState.block('', DTAG_B, HASH);
      } else {
        runtime.aclState.revoke('', DTAG_B, HASH, 'inc:channel');
      }
      ctx.sent.length = 0;
      ctx.aclChecks.length = 0;

      runtime.handleMessage(WINDOW_A, {
        type: 'inc.channel.open',
        id: 'target-denied',
        target: ID_B,
      } as NappletMessage);

      expect(envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.open.result')).toEqual([
        { type: 'inc.channel.open.result', id: 'target-denied', error: 'target denied' },
      ]);
      expect(envelopesOfType(ctx.sent, WINDOW_B, 'inc.channel.opened')).toEqual([]);
      expect(ctx.aclChecks).toEqual(expect.arrayContaining([
        expect.objectContaining({
          identity: expect.objectContaining({ dTag: DTAG_B, hash: HASH }),
          capability: 'inc:channel',
          decision: 'deny',
        }),
      ]));
    },
  );

  it('tears down both memberships when the opener cannot receive its success result', () => {
    let resultUnavailableCtx: MockRuntimeContext;
    resultUnavailableCtx = createMockRuntimeAdapter({
      sendToNapplet(windowId, message) {
        if (windowId === WINDOW_A) throw new Error('opener unavailable');
        resultUnavailableCtx.sent.push({ windowId, message });
      },
    });
    const resultUnavailableRuntime = createRuntime(resultUnavailableCtx.hooks);
    resultUnavailableRuntime.sessionRegistry.register(WINDOW_A, createNip5dSessionEntry(WINDOW_A, DTAG_A, HASH));
    resultUnavailableRuntime.sessionRegistry.register(WINDOW_B, createNip5dSessionEntry(WINDOW_B, DTAG_B, HASH));

    expect(() => resultUnavailableRuntime.handleMessage(WINDOW_A, {
      type: 'inc.channel.open',
      id: 'unavailable-result',
      target: resultUnavailableRuntime.getIncEndpointId(WINDOW_B),
    } as NappletMessage)).not.toThrow();

    const opened = envelopesOfType(resultUnavailableCtx.sent, WINDOW_B, 'inc.channel.opened');
    expect(opened).toHaveLength(1);
    const channelId = (opened[0] as NappletMessage & { channelId: string }).channelId;
    expect(envelopesOfType(resultUnavailableCtx.sent, WINDOW_B, 'inc.channel.closed')).toEqual([
      { type: 'inc.channel.closed', channelId },
    ]);

    resultUnavailableCtx.sent.length = 0;
    resultUnavailableRuntime.handleMessage(WINDOW_B, { type: 'inc.channel.list', id: 'list' } as NappletMessage);
    expect(envelopesOfType(resultUnavailableCtx.sent, WINDOW_B, 'inc.channel.list.result')[0]).toMatchObject({ channels: [] });
  });

  it('notifies only the surviving peer with peer destroyed and makes the route inert', () => {
    runtime.handleMessage(WINDOW_A, {
      type: 'inc.channel.open', id: 'open', target: ID_B,
    } as NappletMessage);
    const channelId = (envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.open.result')[0] as NappletMessage & { channelId: string }).channelId;

    ctx.sent.length = 0;
    runtime.destroyWindow(WINDOW_B);
    expect(envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.closed')).toEqual([
      { type: 'inc.channel.closed', channelId, reason: 'peer destroyed' },
    ]);
    expect(envelopesOfType(ctx.sent, WINDOW_B, 'inc.channel.closed')).toEqual([]);

    ctx.sent.length = 0;
    runtime.handleMessage(WINDOW_A, { type: 'inc.channel.list', id: 'list' } as NappletMessage);
    runtime.handleMessage(WINDOW_A, { type: 'inc.channel.emit', channelId, payload: { stale: true } } as NappletMessage);
    runtime.handleMessage(WINDOW_A, { type: 'inc.channel.broadcast', payload: { stale: true } } as NappletMessage);
    expect(envelopesOfType(ctx.sent, WINDOW_A, 'inc.channel.list.result')[0]).toMatchObject({ channels: [] });
    expect(envelopesOfType(ctx.sent, WINDOW_B, 'inc.channel.event')).toEqual([]);
  });
});

// ─── relay.publishEncrypted (NAP-08 / DRIFT-RT-08 / SH-C03) ──────────────────

/**
 * Exercises the shell-mediated encryption path: napplet sends a
 * `relay.publishEncrypted` envelope with plaintext content; the shell runtime
 * encrypts via the configured signer (NIP-44 / NIP-04, shell-internal), signs,
 * publishes, and returns `relay.publishEncrypted.result`. These tests are the
 * RED baseline for Plan 12-08 Task 2's `case 'publishEncrypted':` branch in
 * handleRelayMessage.
 */

describe('relay.publishEncrypted (NAP-08 / DRIFT-RT-08 / SH-C03)', () => {
  const PE_WINDOW = 'win-test-pe';
  const PE_DTAG = 'napp-pe';
  const PE_HASH = 'b'.repeat(64);
  const PE_RECIPIENT = 'a'.repeat(64);

  /** Collect all envelopes (any window) with an exact type match. */
  function allEnvelopesOfType(sent: SentMessage[], type: string): NappletMessage[] {
    return sent
      .filter((s) => typeof s.message === 'object' && !Array.isArray(s.message))
      .map((s) => s.message as NappletMessage)
      .filter((m) => m.type === type);
  }

  /**
   * Build a Signer stub with default nip44/nip04/signEvent that prefix
   * plaintext so tests can assert the encrypted payload shape. Pass overrides
   * to swap specific methods.
   */
  function createStubSigner(
    overrides: Partial<import('./types.js').Signer> = {},
  ): import('./types.js').Signer {
    return {
      getPublicKey: () => 'self-pubkey-hex',
      signEvent: async (ev: import('@napplet/core').NostrEvent) => ({
        ...ev, id: 'evt-id', sig: 'c'.repeat(128),
      }),
      nip44: {
        encrypt: async (_pk: string, plain: string) => `NIP44:${plain}`,
        decrypt: async (_pk: string, cipher: string) => cipher.replace(/^NIP44:/, ''),
      },
      nip04: {
        encrypt: async (_pk: string, plain: string) => `NIP04:${plain}`,
        decrypt: async (_pk: string, cipher: string) => cipher.replace(/^NIP04:/, ''),
      },
      ...overrides,
    };
  }

  let ctx: MockRuntimeContext;
  let runtime: Runtime;
  let signer: import('./types.js').Signer;

  /** Mock relay pool reporting isAvailable:true so publishEncrypted exercises
   *  the happy path (publish via hooks.relayPool, emit ok:true). Publish is a
   *  no-op — we only assert the envelope the shell emits. */
  function createAvailableRelayPool(): import('./types.js').RelayPoolAdapter {
    return {
      subscribeToRelays: () => ({ unsubscribe() { /* no-op */ } }),
      publishToRelays: () => { /* no-op */ },
      subscribe: () => ({ unsubscribe() { /* no-op */ } }),
      publish: () => { /* no-op */ },
      selectRelayTier: () => [],
      trackSubscription: () => { /* no-op */ },
      untrackSubscription: () => { /* no-op */ },
      openScopedRelay: () => { /* no-op */ },
      closeScopedRelay: () => { /* no-op */ },
      publishToScopedRelay: () => false,
      isAvailable: () => true,
    };
  }

  beforeEach(() => {
    signer = createStubSigner();
    ctx = createMockRuntimeAdapter({
      auth: {
        getUserPubkey: () => 'user-pubkey',
        getSigner: () => signer,
      },
      relayPool: createAvailableRelayPool(),
    });
    runtime = createRuntime(ctx.hooks);
    runtime.sessionRegistry.register(
      PE_WINDOW,
      createNip5dSessionEntry(PE_WINDOW, PE_DTAG, PE_HASH),
    );
  });

  it('succeeds with nip44 — result has ok:true and signed event with encrypted content', async () => {
    runtime.handleMessage(PE_WINDOW, {
      type: 'relay.publishEncrypted',
      id: 'pe1',
      event: { kind: 4, content: 'hello', tags: [], created_at: 123 },
      recipient: PE_RECIPIENT,
      encryption: 'nip44',
    } as NappletMessage);
    await new Promise((r) => setTimeout(r, 0));

    const results = allEnvelopesOfType(ctx.sent, 'relay.publishEncrypted.result');
    expect(results.length).toBeGreaterThanOrEqual(1);
    const result = results[0] as NappletMessage & {
      id: string; ok: boolean;
      event?: import('@napplet/core').NostrEvent;
      eventId?: string; error?: string;
    };
    expect(result.id).toBe('pe1');
    expect(result.ok).toBe(true);
    expect(result.eventId).toBe('evt-id');
    expect(result.event).toBeDefined();
    expect(result.event?.content).toBe('NIP44:hello');
    expect(result.event?.sig).toBeDefined();
  });

  it('defaults to nip44 when encryption field is omitted', async () => {
    runtime.handleMessage(PE_WINDOW, {
      type: 'relay.publishEncrypted',
      id: 'pe2',
      event: { kind: 4, content: 'hello', tags: [], created_at: 123 },
      recipient: PE_RECIPIENT,
    } as NappletMessage);
    await new Promise((r) => setTimeout(r, 0));

    const results = allEnvelopesOfType(ctx.sent, 'relay.publishEncrypted.result');
    expect(results.length).toBeGreaterThanOrEqual(1);
    const result = results[0] as NappletMessage & {
      ok: boolean; event?: import('@napplet/core').NostrEvent;
    };
    expect(result.ok).toBe(true);
    expect(result.event?.content).toBe('NIP44:hello');
  });

  it('uses nip04.encrypt when encryption: "nip04"', async () => {
    runtime.handleMessage(PE_WINDOW, {
      type: 'relay.publishEncrypted',
      id: 'pe3',
      event: { kind: 4, content: 'hello', tags: [], created_at: 123 },
      recipient: PE_RECIPIENT,
      encryption: 'nip04',
    } as NappletMessage);
    await new Promise((r) => setTimeout(r, 0));

    const results = allEnvelopesOfType(ctx.sent, 'relay.publishEncrypted.result');
    expect(results.length).toBeGreaterThanOrEqual(1);
    const result = results[0] as NappletMessage & {
      ok: boolean; event?: import('@napplet/core').NostrEvent;
    };
    expect(result.ok).toBe(true);
    expect(result.event?.content).toBe('NIP04:hello');
  });

  it('produces ok:false + "missing recipient" error when recipient is absent', async () => {
    runtime.handleMessage(PE_WINDOW, {
      type: 'relay.publishEncrypted',
      id: 'pe-no-recipient',
      event: { kind: 4, content: 'hello', tags: [], created_at: 123 },
    } as NappletMessage);
    await new Promise((r) => setTimeout(r, 0));

    const results = allEnvelopesOfType(ctx.sent, 'relay.publishEncrypted.result');
    expect(results.length).toBeGreaterThanOrEqual(1);
    const result = results[0] as NappletMessage & { ok: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(String(result.error)).toMatch(/missing recipient/);
  });

  it('produces ok:false + "no signer" error when signer is not configured', async () => {
    // Rebuild runtime with null signer (keep relay pool available so we
    // know a false ok is the signer-gate talking, not the publish path).
    ctx = createMockRuntimeAdapter({
      auth: {
        getUserPubkey: () => 'user-pubkey',
        getSigner: () => null,
      },
      relayPool: createAvailableRelayPool(),
    });
    runtime = createRuntime(ctx.hooks);
    runtime.sessionRegistry.register(
      PE_WINDOW,
      createNip5dSessionEntry(PE_WINDOW, PE_DTAG, PE_HASH),
    );

    runtime.handleMessage(PE_WINDOW, {
      type: 'relay.publishEncrypted',
      id: 'pe-no-signer',
      event: { kind: 4, content: 'hello', tags: [], created_at: 123 },
      recipient: PE_RECIPIENT,
    } as NappletMessage);
    await new Promise((r) => setTimeout(r, 0));

    const results = allEnvelopesOfType(ctx.sent, 'relay.publishEncrypted.result');
    expect(results.length).toBeGreaterThanOrEqual(1);
    const result = results[0] as NappletMessage & { ok: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(String(result.error)).toMatch(/no signer/);
  });

  it('produces ok:false + "unsupported encryption" error for unknown scheme', async () => {
    runtime.handleMessage(PE_WINDOW, {
      type: 'relay.publishEncrypted',
      id: 'pe-bad-scheme',
      event: { kind: 4, content: 'hello', tags: [], created_at: 123 },
      recipient: PE_RECIPIENT,
      encryption: 'pgp',
    } as NappletMessage);
    await new Promise((r) => setTimeout(r, 0));

    const results = allEnvelopesOfType(ctx.sent, 'relay.publishEncrypted.result');
    expect(results.length).toBeGreaterThanOrEqual(1);
    const result = results[0] as NappletMessage & { ok: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(String(result.error)).toMatch(/unsupported encryption/);
  });

  // kehto/web#482. NAP-RELAY napplet/naps#2 @ 9f30b350, Shell Behavior: "The
  // shell MUST encrypt content and sign event templates from
  // `relay.publishEncrypted`". A signer that cannot encrypt must fail closed:
  // no signature, no publish, and `ok: false` (Error Handling).
  describe('fails closed when the signer cannot encrypt', () => {
    function rebuild(peSigner: import('./types.js').Signer, publishToRelays: () => void): void {
      ctx = createMockRuntimeAdapter({
        auth: { getUserPubkey: () => 'user-pubkey', getSigner: () => peSigner },
        relayPool: { ...createAvailableRelayPool(), publishToRelays },
      });
      runtime = createRuntime(ctx.hooks);
      runtime.sessionRegistry.register(PE_WINDOW, createNip5dSessionEntry(PE_WINDOW, PE_DTAG, PE_HASH));
    }

    const CASES: ReadonlyArray<readonly [string, Partial<import('./types.js').Signer>, 'nip44' | 'nip04' | undefined, string]> = [
      ['no nip44 method', { nip44: undefined }, 'nip44', 'encryption unavailable: nip44'],
      ['no nip04 method', { nip04: undefined }, 'nip04', 'encryption unavailable: nip04'],
      // Spec-gap decision: "NIP-04 as fallback" never downgrades an omitted scheme.
      ['omitted scheme, NIP-04-only signer', { nip44: undefined }, undefined, 'encryption unavailable: nip44'],
      ['encrypt resolves undefined', { nip44: { encrypt: async () => undefined as unknown as string, decrypt: async () => '' } }, 'nip44', 'encryption failed'],
      ['encrypt resolves empty', { nip44: { encrypt: async () => '', decrypt: async () => '' } }, 'nip44', 'encryption failed'],
      ['encrypt returns the plaintext', { nip44: { encrypt: async (_pk: string, plain: string) => plain, decrypt: async () => '' } }, 'nip44', 'encryption failed'],
    ];

    it.each(CASES)('%s', async (_name, overrides, encryption, error) => {
      const signEvent = vi.fn(async (ev: import('@napplet/core').NostrEvent) => ({ ...ev, id: 'evt-id', sig: 'c'.repeat(128) }));
      const publishToRelays = vi.fn();
      rebuild(createStubSigner({ ...overrides, signEvent }), publishToRelays);

      runtime.handleMessage(PE_WINDOW, {
        type: 'relay.publishEncrypted', id: 'pe-closed',
        event: { kind: 4, content: 'secret', tags: [], created_at: 123 }, recipient: PE_RECIPIENT,
        ...(encryption ? { encryption } : {}),
      } as NappletMessage);
      await new Promise((r) => setTimeout(r, 0));

      expect(allEnvelopesOfType(ctx.sent, 'relay.publishEncrypted.result')).toEqual([
        { type: 'relay.publishEncrypted.result', id: 'pe-closed', ok: false, error },
      ]);
      expect(signEvent).not.toHaveBeenCalled();
      expect(publishToRelays).not.toHaveBeenCalled();
    });
  });

  it('never exposes plaintext to local subscribers — delivered event carries ciphertext only', async () => {
    // Subscribe so the published (encrypted) event is also delivered back via
    // eventBuffer.bufferAndDeliver. Assert no subscriber envelope carries plaintext.
    runtime.handleMessage(PE_WINDOW, {
      type: 'relay.subscribe',
      id: 'sub-req-1',
      subId: 'sub-pe',
      filters: [{ kinds: [4] }],
    } as NappletMessage);
    ctx.sent.length = 0;

    runtime.handleMessage(PE_WINDOW, {
      type: 'relay.publishEncrypted',
      id: 'pe7',
      event: { kind: 4, content: 'hello', tags: [], created_at: 123 },
      recipient: PE_RECIPIENT,
      encryption: 'nip44',
    } as NappletMessage);
    await new Promise((r) => setTimeout(r, 0));

    const events = allEnvelopesOfType(ctx.sent, 'relay.event');
    for (const env of events) {
      const ev = (env as NappletMessage & {
        event?: import('@napplet/core').NostrEvent;
      }).event;
      if (ev && typeof ev.content === 'string') {
        expect(ev.content).not.toBe('hello');
        expect(ev.content.startsWith('NIP44:') || ev.content.startsWith('NIP04:')).toBe(true);
      }
    }
  });

  it('ACL denial produces envelope with ok:false (.result) or matching .error — never leaks plaintext', async () => {
    // Block the napplet — every capability check for this identity will deny.
    runtime.aclState.block('', PE_DTAG, PE_HASH);

    runtime.handleMessage(PE_WINDOW, {
      type: 'relay.publishEncrypted',
      id: 'pe-deny',
      event: { kind: 4, content: 'plaintext-do-not-leak', tags: [], created_at: 123 },
      recipient: PE_RECIPIENT,
      encryption: 'nip44',
    } as NappletMessage);
    await new Promise((r) => setTimeout(r, 0));

    // NAP-RELAY napplet/naps#2 @ 9f30b350, Error Handling: a failed publish is a
    // `.result` with `ok: false` and `error`; there is no `.error` message.
    expect(allEnvelopesOfType(ctx.sent, 'relay.publishEncrypted.error')).toEqual([]);
    expect(allEnvelopesOfType(ctx.sent, 'relay.publishEncrypted.result')).toEqual([
      { type: 'relay.publishEncrypted.result', id: 'pe-deny', ok: false, error: 'denied: relay:write' },
    ]);

    // Plaintext payload must not appear in any outgoing envelope — the shell must
    // deny BEFORE invoking the signer's encrypt primitive.
    for (const s of ctx.sent) {
      const json = JSON.stringify(s.message);
      expect(json.includes('plaintext-do-not-leak')).toBe(false);
    }
  });
});

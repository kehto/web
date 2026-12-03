/**
 * dispatch.test.ts — Unit tests for @kehto/runtime NIP-5D NAP domain dispatch.
 *
 * Tests NappletMessage envelope dispatch, domain routing, ACL enforcement,
 * and domain handler implementations (relay, identity, storage, inc, …).
 * All tests run in Node.js without browser globals.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createLegacyRuntime as createRuntime } from './legacy-test-utils.js';
type Runtime = ReturnType<typeof createRuntime>;
import { createMockRuntimeAdapter, createNip5dSessionEntry, findEnvelopeResponse } from './test-utils.js';
import type { MockRuntimeContext, SentMessage } from './test-utils.js';
import type { EventTemplate, NappletMessage, NostrEvent } from '@napplet/core';
import type { RelayPoolAdapter } from './types.js';
import type { RelayPlanningServiceHandler, ServiceHandler } from './service-types.js';

// ─── Constants ────────────────────────────────────────────────────────────────

const WINDOW_ID = 'win-test-1';
const WINDOW_ID_2 = 'win-test-2';
const TEST_DTAG = 'test-napp';
const TEST_HASH = 'b'.repeat(64);

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeSessionEntry(windowId: string = WINDOW_ID) {
  return createNip5dSessionEntry(windowId, TEST_DTAG, TEST_HASH);
}

function createQueryService(handleMessage: ServiceHandler['handleMessage']): RelayPlanningServiceHandler {
  return {
    descriptor: { name: 'relay-pool', version: '1.0.0' },
    planRelayOperation: () => ({ operation: 'query', relayUrls: ['wss://relay.example'], localOnly: false }),
    executeRelayOperation: (windowId, message, _plan, _signal, send) => handleMessage(windowId, message, send),
    handleMessage,
  };
}

// ─── Envelope Guard Tests ──────────────────────────────────────────────────────

describe('runtime NAP dispatch — envelope guard', () => {
  let mock: MockRuntimeContext;
  let runtime: Runtime;

  beforeEach(() => {
    mock = createMockRuntimeAdapter();
    runtime = createRuntime(mock.hooks);
  });

  it('drops null', () => {
    runtime.handleMessage(WINDOW_ID, null);
    expect(mock.sent).toHaveLength(0);
  });

  it('drops non-object primitives', () => {
    runtime.handleMessage(WINDOW_ID, 'hello');
    runtime.handleMessage(WINDOW_ID, 42);
    runtime.handleMessage(WINDOW_ID, true);
    expect(mock.sent).toHaveLength(0);
  });

  it('drops legacy NIP-01 arrays (clean break — no dual-mode)', () => {
    runtime.handleMessage(WINDOW_ID, ['REQ', 'sub-1', { kinds: [1] }]);
    runtime.handleMessage(WINDOW_ID, ['EVENT', { id: 'x', kind: 1 }]);
    runtime.handleMessage(WINDOW_ID, ['AUTH', 'challenge']);
    expect(mock.sent).toHaveLength(0);
  });

  it('drops objects without a "type" field', () => {
    runtime.handleMessage(WINDOW_ID, { action: 'relay.req' });
    runtime.handleMessage(WINDOW_ID, {});
    expect(mock.sent).toHaveLength(0);
  });

  it('drops envelopes with no domain separator (no dot in type)', () => {
    runtime.handleMessage(WINDOW_ID, { type: 'noDot' } as NappletMessage);
    expect(mock.sent).toHaveLength(0);
  });

  it('drops envelopes with unknown domain — silently per NIP-5D spec', () => {
    runtime.handleMessage(WINDOW_ID, { type: 'unknown.action' } as NappletMessage);
    expect(mock.sent).toHaveLength(0);
  });

  it('drops a valid storage envelope before ACL, firewall, or domain dispatch when no session exists', () => {
    const firewallEvents = vi.fn();
    const unregisteredCtx = createMockRuntimeAdapter({ onFirewallEvent: firewallEvents });
    const unregistered = createRuntime(unregisteredCtx.hooks);
    // Make a firewall traversal externally observable if the ingress guard is absent.
    unregistered.firewallState.setPolicy('', 'deny');

    unregistered.handleMessage(WINDOW_ID, {
      type: 'storage.get',
      id: 'pre-session-storage',
      key: 'secret',
    } as NappletMessage);

    expect(unregistered.sessionRegistry.getEntryByWindowId(WINDOW_ID)).toBeUndefined();
    expect(unregisteredCtx.sent).toHaveLength(0);
    expect(unregisteredCtx.aclChecks).toHaveLength(0);
    expect(firewallEvents).not.toHaveBeenCalled();
  });

  it('fails closed for sessionless INC emit, subscribe, and channel open (NAP-INC 377bf939c6c906817084b43dd21d424de646dbc2)', () => {
    const unregisteredCtx = createMockRuntimeAdapter();
    const unregistered = createRuntime(unregisteredCtx.hooks);

    unregistered.handleMessage('unregistered-inc', { type: 'inc.emit', topic: 'napplet:profile/open' } as NappletMessage);
    unregistered.handleMessage('unregistered-inc', { type: 'inc.subscribe', id: 'sub', topic: 'napplet:profile/open' } as NappletMessage);
    unregistered.handleMessage('unregistered-inc', { type: 'inc.channel.open', id: 'open', target: 'recipient-dtag' } as NappletMessage);

    expect(unregisteredCtx.sent).toHaveLength(0);
    expect(unregisteredCtx.aclChecks).toHaveLength(0);
  });

  it('drops a session-established envelope excluded by the shell environment before ACL, firewall, or dispatch', () => {
    const firewallEvents = vi.fn();
    const restrictedCtx = createMockRuntimeAdapter({
      onFirewallEvent: firewallEvents,
      isDomainAllowed: () => false,
    });
    const restricted = createRuntime(restrictedCtx.hooks);
    restricted.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
    restricted.firewallState.setPolicy('', 'deny');

    restricted.handleMessage(WINDOW_ID, {
      type: 'storage.get',
      id: 'excluded-storage',
      key: 'secret',
    } as NappletMessage);

    expect(restrictedCtx.sent).toHaveLength(0);
    expect(restrictedCtx.aclChecks).toHaveLength(0);
    expect(firewallEvents).not.toHaveBeenCalled();
  });

  it('keeps a registered service inert before session creation, then dispatches it after registration', () => {
    const serviceCalls = vi.fn();
    const firewallEvents = vi.fn();
    const ctx = createMockRuntimeAdapter({ onFirewallEvent: firewallEvents });
    const runtimeWithService = createRuntime(ctx.hooks);
    runtimeWithService.registerService('keys', {
      descriptor: { name: 'keys', version: '1.0.0' },
      handleMessage: serviceCalls,
    });
    runtimeWithService.firewallState.setPolicy('', 'deny');

    const envelope = {
      type: 'keys.registerAction',
      id: 'pre-session-service',
      action: { id: 'shortcut' },
    } as NappletMessage;
    runtimeWithService.handleMessage(WINDOW_ID, envelope);

    expect(ctx.sent).toHaveLength(0);
    expect(ctx.aclChecks).toHaveLength(0);
    expect(firewallEvents).not.toHaveBeenCalled();
    expect(serviceCalls).not.toHaveBeenCalled();

    runtimeWithService.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
    runtimeWithService.firewallState.setPolicy(TEST_DTAG, 'allow');
    runtimeWithService.handleMessage(WINDOW_ID, envelope);

    expect(serviceCalls).toHaveBeenCalledWith(WINDOW_ID, envelope, expect.any(Function));
  });
});

// ─── NIP-5D Envelope Dispatch ──────────────────────────────────────────────────

describe('NIP-5D Envelope Dispatch', () => {
  let ctx: MockRuntimeContext;
  let runtime: Runtime;

  beforeEach(() => {
    ctx = createMockRuntimeAdapter();
    runtime = createRuntime(ctx.hooks);
    // Register a NIP-5D session
    runtime.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
  });

  // ─── Message Routing ────────────────────────────────────────────────────────

  describe('message routing', () => {
    it('drops legacy NIP-01 array messages silently', () => {
      runtime.handleMessage(WINDOW_ID, ['REQ', 'sub-1', { kinds: [1] }]);
      expect(ctx.sent).toHaveLength(0);
    });

    it('drops non-object messages', () => {
      runtime.handleMessage(WINDOW_ID, 'string message');
      runtime.handleMessage(WINDOW_ID, 12345);
      expect(ctx.sent).toHaveLength(0);
    });

    it('drops objects without type field', () => {
      runtime.handleMessage(WINDOW_ID, { id: 'req-1' });
      expect(ctx.sent).toHaveLength(0);
    });

    it('drops unknown domains silently', () => {
      runtime.handleMessage(WINDOW_ID, { type: 'foo.bar' } as NappletMessage);
      expect(ctx.sent).toHaveLength(0);
    });

    it('routes relay.* to relay handler', () => {
      runtime.handleMessage(WINDOW_ID, { type: 'relay.subscribe', subId: 'sub-1', filters: [] } as NappletMessage);
      // Should get relay.eose back (no relay pool available, sends eose immediately)
      const eose = findEnvelopeResponse(ctx.sent, 'relay.eose');
      expect(eose).toBeDefined();
    });

    it('routes identity.* to identity handler', () => {
      runtime.handleMessage(WINDOW_ID, { type: 'identity.getPublicKey', id: 'req-1' } as NappletMessage);
      const result = findEnvelopeResponse(ctx.sent, 'identity.getPublicKey.result');
      expect(result).toBeDefined();
      expect((result as any).pubkey).toBe('');
    });

    it('routes storage.* to storage handler', () => {
      runtime.handleMessage(WINDOW_ID, { type: 'storage.get', id: 'req-1', key: 'test-key' } as NappletMessage);
      const result = findEnvelopeResponse(ctx.sent, 'storage.get.result');
      expect(result).toBeDefined();
    });

    it('routes inc.* to inc handler — subscribe emits inc.subscribe.result (Plan 12-04 / NAP-04)', () => {
      runtime.handleMessage(WINDOW_ID, { type: 'inc.subscribe', id: 'req-1', topic: 'test-topic' } as NappletMessage);
      // Canonical @napplet/nap/inc contract: inc.subscribe emits inc.subscribe.result.
      const result = findEnvelopeResponse(ctx.sent, 'inc.subscribe.result');
      expect(result).toBeDefined();
      expect((result as any).id).toBe('req-1');
      expect((result as any).error).toBeUndefined();
    });
  });

  // ─── Relay Handler ─────────────────────────────────────────────────────────

  describe('relay handler', () => {
    function createPublishingRuntime(signedEvent: NostrEvent) {
      let relayAvailable = true;
      const publish = vi.fn();
      const signEvent = vi.fn(async (_template: EventTemplate) => signedEvent);
      const relayPool: RelayPoolAdapter = {
        subscribe: () => ({ unsubscribe() { /* no-op */ } }),
        publish,
        subscribeToRelays(relayUrls, filters, callback) {
          return this.subscribe(filters, callback, [...relayUrls]);
        },
        publishToRelays(_relayUrls, event) {
          return this.publish(event);
        },
        selectRelayTier: () => [],
        trackSubscription: () => { /* no-op */ },
        untrackSubscription: () => { /* no-op */ },
        openScopedRelay: () => { /* no-op */ },
        closeScopedRelay: () => { /* no-op */ },
        publishToScopedRelay: () => false,
        isAvailable: () => relayAvailable,
      };
      const getSigner = vi.fn((_windowId?: string) => ({ signEvent }));
      const publishingContext = createMockRuntimeAdapter({
        auth: {
          getUserPubkey: () => signedEvent.pubkey,
          getSigner,
        },
        relayPool,
      });
      const publishingRuntime = createRuntime(publishingContext.hooks);
      publishingRuntime.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
      return {
        ctx: publishingContext,
        publish,
        runtime: publishingRuntime,
        setRelayAvailable(available: boolean) {
          relayAvailable = available;
        },
        getSigner,
        signEvent,
      };
    }

    it('relay.subscribe sends relay.eose when no relay pool available and filters are non-bus', () => {
      runtime.handleMessage(WINDOW_ID, {
        type: 'relay.subscribe',
        subId: 'sub-1',
        filters: [{ kinds: [1] }],
      } as NappletMessage);

      const eose = findEnvelopeResponse(ctx.sent, 'relay.eose');
      expect(eose).toBeDefined();
      expect((eose as any).subId).toBe('sub-1');
    });

    it('relay.subscribe with empty filters array sends relay.eose', () => {
      runtime.handleMessage(WINDOW_ID, {
        type: 'relay.subscribe',
        subId: 'sub-empty',
        filters: [],
      } as NappletMessage);

      // Empty filters: the shell-kind fast path is false (no filters.every succeeds with empty), sends eose
      const eose = findEnvelopeResponse(ctx.sent, 'relay.eose');
      expect(eose).toBeDefined();
    });

    it('relay.subscribe requires operation authority for a canonical relay hint', async () => {
      let selected = false;
      let subscribedRelays: string[] | undefined;
      const relayPool: RelayPoolAdapter = {
        subscribe: (_filters, _cb, relayUrls) => {
          subscribedRelays = relayUrls;
          return { unsubscribe() { /* no-op */ } };
        },
        publish: () => { /* no-op */ },
        subscribeToRelays(relayUrls, filters, callback) {
          return this.subscribe(filters, callback, [...relayUrls]);
        },
        publishToRelays(_relayUrls, event) {
          return this.publish(event);
        },
        selectRelayTier: () => {
          selected = true;
          return ['wss://selected.test'];
        },
        trackSubscription: () => { /* no-op */ },
        untrackSubscription: () => { /* no-op */ },
        openScopedRelay: () => { /* no-op */ },
        closeScopedRelay: () => { /* no-op */ },
        publishToScopedRelay: () => false,
        isAvailable: () => true,
      };
      const ctxWithRelay = createMockRuntimeAdapter({ relayPool });
      const runtimeWithRelay = createRuntime(ctxWithRelay.hooks);
      runtimeWithRelay.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));

      runtimeWithRelay.handleMessage(WINDOW_ID, {
        type: 'relay.subscribe',
        id: 'req-relay-hint',
        subId: 'sub-relay-hint',
        filters: [{ kinds: [1] }],
        relay: 'wss://explicit.test',
      } as NappletMessage);

      await vi.waitFor(() => expect(ctxWithRelay.sent).toHaveLength(1));
      expect(subscribedRelays).toBeUndefined();
      expect(ctxWithRelay.sent[0].message).toMatchObject({ type: 'relay.closed', subId: 'sub-relay-hint' });
      expect(selected).toBe(false);
    });

    it('relay.close sends relay.closed', () => {
      // Subscribe first
      runtime.handleMessage(WINDOW_ID, {
        type: 'relay.subscribe',
        subId: 'sub-1',
        filters: [{ kinds: [1] }],
      } as NappletMessage);
      ctx.sent.length = 0; // clear

      runtime.handleMessage(WINDOW_ID, {
        type: 'relay.close',
        id: 'req-2',
        subId: 'sub-1',
      } as NappletMessage);

      const closed = findEnvelopeResponse(ctx.sent, 'relay.closed');
      expect(closed).toBeDefined();
      expect((closed as any).subId).toBe('sub-1');
    });

    it('relay.publish returns a canonical failure when no signer is configured', () => {
      const template = {
        created_at: Math.floor(Date.now() / 1000),
        kind: 1,
        tags: [],
        content: 'hello',
      };
      runtime.handleMessage(WINDOW_ID, {
        type: 'relay.publish',
        id: 'req-pub',
        event: template,
      } as NappletMessage);

      const result = findEnvelopeResponse(ctx.sent, 'relay.publish.result');
      expect(result).toBeDefined();
      expect((result as any).id).toBe('req-pub');
      expect((result as any).ok).toBe(false);
      expect((result as any).error).toContain('no signer');
      expect((result as any).accepted).toBeUndefined();
    });

    it('relay.publish returns a canonical failure for a missing event template', () => {
      runtime.handleMessage(WINDOW_ID, {
        type: 'relay.publish',
        id: 'req-pub-bad',
      } as NappletMessage);

      const result = findEnvelopeResponse(ctx.sent, 'relay.publish.result');
      expect(result).toMatchObject({
        id: 'req-pub-bad',
        ok: false,
        error: 'invalid event template',
      });
    });

    it('relay.publish shell-signs the template and returns the full signed event', async () => {
      const signedEvent = {
        id: 'a'.repeat(64),
        pubkey: 'b'.repeat(64),
        created_at: Math.floor(Date.now() / 1000),
        kind: 1,
        tags: [],
        content: 'hello',
        sig: 'c'.repeat(128),
      };
      const publishing = createPublishingRuntime(signedEvent);
      const template = {
        created_at: signedEvent.created_at,
        kind: signedEvent.kind,
        tags: signedEvent.tags,
        content: signedEvent.content,
      };

      publishing.runtime.handleMessage(WINDOW_ID, {
        type: 'relay.publish',
        id: 'req-pub-signed',
        event: template,
      } as NappletMessage);
      await Promise.resolve();
      await Promise.resolve();

      expect(publishing.signEvent).toHaveBeenCalledWith(template);
      expect(publishing.getSigner).toHaveBeenCalledWith(WINDOW_ID);
      expect(publishing.publish).toHaveBeenCalledWith(signedEvent);
      expect(findEnvelopeResponse(publishing.ctx.sent, 'relay.publish.result')).toEqual({
        type: 'relay.publish.result',
        id: 'req-pub-signed',
        ok: true,
        event: signedEvent,
        eventId: signedEvent.id,
      });
    });

    it('relay.publish reports relay unavailability after signing without buffering', async () => {
      const signedEvent = {
        id: 'd'.repeat(64),
        pubkey: 'e'.repeat(64),
        created_at: Math.floor(Date.now() / 1000),
        kind: 1,
        tags: [],
        content: 'offline',
        sig: 'f'.repeat(128),
      };
      const publishing = createPublishingRuntime(signedEvent);
      publishing.setRelayAvailable(false);

      publishing.runtime.handleMessage(WINDOW_ID, {
        type: 'relay.publish',
        id: 'req-pub-offline',
        event: {
          created_at: signedEvent.created_at,
          kind: signedEvent.kind,
          tags: signedEvent.tags,
          content: signedEvent.content,
        },
      } as NappletMessage);
      await Promise.resolve();
      await Promise.resolve();

      expect(publishing.publish).not.toHaveBeenCalled();
      expect(findEnvelopeResponse(publishing.ctx.sent, 'relay.publish.result')).toMatchObject({
        id: 'req-pub-offline',
        ok: false,
        error: 'no relay pool available',
      });
    });

    it('awaits async publish failure, avoids buffering, and permits a deterministic retry', async () => {
      const signedEvent = {
        id: '1'.repeat(64),
        pubkey: '2'.repeat(64),
        created_at: Math.floor(Date.now() / 1000),
        kind: 1,
        tags: [],
        content: 'retry me',
        sig: '3'.repeat(128),
      };
      const publishing = createPublishingRuntime(signedEvent);
      publishing.publish.mockRejectedValueOnce(new Error('relay temporarily unavailable'));
      const template = {
        created_at: signedEvent.created_at,
        kind: signedEvent.kind,
        tags: signedEvent.tags,
        content: signedEvent.content,
      };

      publishing.runtime.handleMessage(WINDOW_ID, {
        type: 'relay.publish',
        id: 'req-pub-first',
        event: template,
      } as NappletMessage);

      await vi.waitFor(() => {
        expect(findEnvelopeResponse(publishing.ctx.sent, 'relay.publish.result')).toEqual({
          type: 'relay.publish.result',
          id: 'req-pub-first',
          ok: false,
          error: 'relay temporarily unavailable',
        });
      });

      publishing.setRelayAvailable(false);
      publishing.ctx.sent.length = 0;
      publishing.runtime.handleMessage(WINDOW_ID, {
        type: 'relay.query',
        id: 'req-pub-failed-query',
        filters: [{ ids: [signedEvent.id] }],
      } as NappletMessage);
      expect(findEnvelopeResponse(publishing.ctx.sent, 'relay.query.result')).toEqual({
        type: 'relay.query.result',
        id: 'req-pub-failed-query',
        events: [],
      });

      publishing.setRelayAvailable(true);
      publishing.ctx.sent.length = 0;
      publishing.runtime.handleMessage(WINDOW_ID, {
        type: 'relay.publish',
        id: 'req-pub-retry',
        event: template,
      } as NappletMessage);

      await vi.waitFor(() => {
        expect(findEnvelopeResponse(publishing.ctx.sent, 'relay.publish.result')).toEqual({
          type: 'relay.publish.result',
          id: 'req-pub-retry',
          ok: true,
          event: signedEvent,
          eventId: signedEvent.id,
        });
      });
      expect(publishing.publish).toHaveBeenCalledTimes(2);
    });

    it('relay.query sends relay.query.result with events array (no count field)', () => {
      runtime.handleMessage(WINDOW_ID, {
        type: 'relay.query',
        id: 'req-q',
        filters: [{ kinds: [1] }],
      } as NappletMessage);

      const result = findEnvelopeResponse(ctx.sent, 'relay.query.result');
      expect(result).toBeDefined();
      expect((result as any).id).toBe('req-q');
      expect(Array.isArray((result as any).events)).toBe(true);
      expect((result as any).count).toBeUndefined();
    });

    it('relay.query events contains the shell-signed event after relay.publish', async () => {
      const signedEvent = {
        id: 'd'.repeat(64),
        pubkey: 'e'.repeat(64),
        created_at: Math.floor(Date.now() / 1000),
        kind: 1,
        tags: [],
        content: 'test',
        sig: 'f'.repeat(128),
      };
      const publishing = createPublishingRuntime(signedEvent);
      publishing.runtime.handleMessage(WINDOW_ID, {
        type: 'relay.publish',
        id: 'req-pub-2',
        event: {
          created_at: signedEvent.created_at,
          kind: signedEvent.kind,
          tags: signedEvent.tags,
          content: signedEvent.content,
        },
      } as NappletMessage);
      await Promise.resolve();
      await Promise.resolve();

      publishing.setRelayAvailable(false);
      publishing.ctx.sent.length = 0;
      publishing.runtime.handleMessage(WINDOW_ID, {
        type: 'relay.query',
        id: 'req-q-2',
        filters: [{ kinds: [1] }],
      } as NappletMessage);

      const result = findEnvelopeResponse(publishing.ctx.sent, 'relay.query.result');
      expect(Array.isArray((result as any).events)).toBe(true);
      expect((result as any).events.length).toBeGreaterThan(0);
      expect((result as any).events.some((e: any) => e.event.id === signedEvent.id)).toBe(true);
    });

    it('relay.query with registered relay-pool service: service receives relay.subscribe, emits events, then relay.close is sent', async () => {
      const ctx2 = createMockRuntimeAdapter();
      const runtime2 = createRuntime(ctx2.hooks);
      runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));

      const serviceLog: Array<{ type: string; subId?: string }> = [];
      const fakeEvent = {
        id: 'a1'.repeat(32),
        pubkey: 'b2'.repeat(32),
        created_at: Math.floor(Date.now() / 1000),
        kind: 1,
        tags: [],
        content: 'from-service',
        sig: 'c3'.repeat(64),
      };

      runtime2.registerService('relay-pool', createQueryService((_wid: string, msg: NappletMessage, send: (m: NappletMessage) => void) => {
          const m = msg as NappletMessage & { subId?: string };
          serviceLog.push({ type: msg.type, subId: m.subId });
          if (msg.type === 'relay.subscribe') {
            // emit one event then EOSE
            send({ type: 'relay.event', subId: m.subId, event: fakeEvent } as NappletMessage);
            send({ type: 'relay.eose', subId: m.subId } as NappletMessage);
          }
          if (msg.type === 'relay.close') {
            serviceLog.push({ type: 'relay.close', subId: m.subId });
          }
        }));

      runtime2.handleMessage(WINDOW_ID, {
        type: 'relay.query',
        id: 'req-q-svc',
        filters: [{ kinds: [1] }],
      } as NappletMessage);

      // Allow microtasks to settle
      await Promise.resolve();

      const result = findEnvelopeResponse(ctx2.sent, 'relay.query.result');
      expect(result).toBeDefined();
      expect((result as any).id).toBe('req-q-svc');
      expect(Array.isArray((result as any).events)).toBe(true);
      // Service-emitted event must appear in result
      expect((result as any).events.some((e: any) => e.event.id === fakeEvent.id)).toBe(true);
      // relay.subscribe was sent to the service
      expect(serviceLog.some((l) => l.type === 'relay.subscribe')).toBe(true);
      // relay.close was sent to tear down the subscription
      expect(serviceLog.some((l) => l.type === 'relay.close')).toBe(true);
    });

    it('relay.query deduplicates events present in both buffer and service result', async () => {
      const sharedEvent = {
        id: 'dead'.repeat(16),
        pubkey: 'beef'.repeat(16),
        created_at: Math.floor(Date.now() / 1000),
        kind: 1,
        tags: [],
        content: 'shared',
        sig: 'cafe'.repeat(32),
      };
      const publishing = createPublishingRuntime(sharedEvent);

      // Publish the event so it lands in the buffer
      publishing.runtime.handleMessage(WINDOW_ID, {
        type: 'relay.publish',
        id: 'req-pub-dedup',
        event: {
          created_at: sharedEvent.created_at,
          kind: sharedEvent.kind,
          tags: sharedEvent.tags,
          content: sharedEvent.content,
        },
      } as NappletMessage);
      await Promise.resolve();
      await Promise.resolve();

      // Register a relay-pool service that also emits the same event
      publishing.runtime.registerService('relay-pool', createQueryService((_wid: string, msg: NappletMessage, send: (m: NappletMessage) => void) => {
          const m = msg as NappletMessage & { subId?: string };
          if (msg.type === 'relay.subscribe') {
            send({ type: 'relay.event', subId: m.subId, event: sharedEvent } as NappletMessage);
            send({ type: 'relay.eose', subId: m.subId } as NappletMessage);
          }
        }));

      publishing.ctx.sent.length = 0;
      publishing.runtime.handleMessage(WINDOW_ID, {
        type: 'relay.query',
        id: 'req-q-dedup',
        filters: [{ kinds: [1] }],
      } as NappletMessage);

      await Promise.resolve();

      const result = findEnvelopeResponse(publishing.ctx.sent, 'relay.query.result');
      expect(Array.isArray((result as any).events)).toBe(true);
      // The shared event appears exactly once despite being in both buffer and service
      const matchingEvents = (result as any).events.filter((e: any) => e.event.id === sharedEvent.id);
      expect(matchingEvents).toHaveLength(1);
    });
  });

  // ─── Identity Handler ───────────────────────────────────────────────────────

  describe('identity handler', () => {
    it('identity.getPublicKey returns one exact empty-public-key result when no signer is configured', () => {
      runtime.handleMessage(WINDOW_ID, { type: 'identity.getPublicKey', id: 'req-1' } as NappletMessage);
      expect(ctx.sent).toEqual([{
        windowId: WINDOW_ID,
        message: { type: 'identity.getPublicKey.result', id: 'req-1', pubkey: '' },
      }]);
    });

    it('identity.getPublicKey returns pubkey when signer is configured', async () => {
      const getSigner = vi.fn((_windowId?: string) => ({
        getPublicKey: () => 'user_pubkey_hex',
        signEvent: async (e: any) => ({ ...e, sig: 'signed' }),
        getRelays: () => ({}),
      }));
      const ctxWithSigner = createMockRuntimeAdapter({
        auth: {
          getUserPubkey: () => 'user_pubkey_hex',
          getSigner,
        },
      });
      const runtimeWithSigner = createRuntime(ctxWithSigner.hooks);
      runtimeWithSigner.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));

      runtimeWithSigner.handleMessage(WINDOW_ID, { type: 'identity.getPublicKey', id: 'req-pk' } as NappletMessage);
      // Flush microtasks for async Promise resolution
      await Promise.resolve();
      await Promise.resolve();

      expect(ctxWithSigner.sent).toEqual([{
        windowId: WINDOW_ID,
        message: { type: 'identity.getPublicKey.result', id: 'req-pk', pubkey: 'user_pubkey_hex' },
      }]);
      expect(getSigner).toHaveBeenCalledWith(WINDOW_ID);
    });

    it('identity.getPublicKey returns one exact empty-public-key result when the signer rejects', async () => {
      const ctxWithRejectedSigner = createMockRuntimeAdapter({
        auth: {
          getUserPubkey: () => null,
          getSigner: () => ({ getPublicKey: () => Promise.reject(new Error('unavailable')) }),
        },
      });
      const runtimeWithRejectedSigner = createRuntime(ctxWithRejectedSigner.hooks);
      runtimeWithRejectedSigner.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));

      runtimeWithRejectedSigner.handleMessage(WINDOW_ID, { type: 'identity.getPublicKey', id: 'req-rejected' } as NappletMessage);
      await Promise.resolve();
      await Promise.resolve();

      expect(ctxWithRejectedSigner.sent).toEqual([{
        windowId: WINDOW_ID,
        message: { type: 'identity.getPublicKey.result', id: 'req-rejected', pubkey: '' },
      }]);
    });

    it('identity.getRelays returns relays map when signer is configured', async () => {
      const ctxWithSigner = createMockRuntimeAdapter({
        auth: {
          getUserPubkey: () => 'user_pubkey_hex',
          getSigner: () => ({
            getPublicKey: () => 'user_pubkey_hex',
            getRelays: () => ({ 'wss://relay.example.com': { read: true, write: true } }),
          }),
        },
      });
      const runtimeWithSigner = createRuntime(ctxWithSigner.hooks);
      runtimeWithSigner.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));

      runtimeWithSigner.handleMessage(WINDOW_ID, { type: 'identity.getRelays', id: 'req-relays' } as NappletMessage);
      await Promise.resolve();
      await Promise.resolve();

      const result = findEnvelopeResponse(ctxWithSigner.sent, 'identity.getRelays.result');
      expect(result).toBeDefined();
      expect((result as any).relays).toEqual({
        'wss://relay.example.com': { read: true, write: true },
      });
    });

    it('identity.getProfile returns result with profile: null (stub fallback)', () => {
      runtime.handleMessage(WINDOW_ID, { type: 'identity.getProfile', id: 'req-profile' } as NappletMessage);
      const result = findEnvelopeResponse(ctx.sent, 'identity.getProfile.result');
      expect(result).toBeDefined();
      expect((result as any).profile).toBeNull();
    });

    it('identity.getFollows returns result with pubkeys: [] (stub fallback)', () => {
      runtime.handleMessage(WINDOW_ID, { type: 'identity.getFollows', id: 'req-follows' } as NappletMessage);
      const result = findEnvelopeResponse(ctx.sent, 'identity.getFollows.result');
      expect(result).toBeDefined();
      expect((result as any).pubkeys).toEqual([]);
    });

    it.each([
      ['identity.getPublicKey', {}, { pubkey: '' }],
      ['identity.getRelays', {}, { relays: {} }],
      ['identity.getProfile', {}, { profile: null }],
      ['identity.getFollows', {}, { pubkeys: [] }],
      ['identity.getList', { listType: 'bookmarks' }, { entries: [] }],
      ['identity.getZaps', {}, { zaps: [] }],
      ['identity.getMutes', {}, { pubkeys: [] }],
      ['identity.getBlocked', {}, { pubkeys: [] }],
      ['identity.getBadges', {}, { badges: [] }],
    ])('returns the exact safe result when %s is unavailable', (type, request, payload) => {
      runtime.handleMessage(WINDOW_ID, {
        type,
        id: `unavailable-${type}`,
        ...request,
      } as NappletMessage);
      expect(ctx.sent).toEqual([{
        windowId: WINDOW_ID,
        message: { type: `${type}.result`, id: `unavailable-${type}`, ...payload },
      }]);
    });

    it('dispatches every sanctioned identity read to a registered identity service without dropping listType', () => {
      const serviceContext = createMockRuntimeAdapter();
      const runtimeWithService = createRuntime(serviceContext.hooks);
      runtimeWithService.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
      const calls: Array<{ windowId: string; message: NappletMessage }> = [];
      runtimeWithService.registerService('identity', {
        descriptor: { name: 'identity', version: '1.0.0' },
        handleMessage(windowId, message) {
          calls.push({ windowId, message });
        },
      });

      const requests = [
        { type: 'identity.getPublicKey', id: 'identity-1' },
        { type: 'identity.getRelays', id: 'identity-2' },
        { type: 'identity.getProfile', id: 'identity-3' },
        { type: 'identity.getFollows', id: 'identity-4' },
        { type: 'identity.getList', id: 'identity-5', listType: 'bookmarks' },
        { type: 'identity.getZaps', id: 'identity-6' },
        { type: 'identity.getMutes', id: 'identity-7' },
        { type: 'identity.getBlocked', id: 'identity-8' },
        { type: 'identity.getBadges', id: 'identity-9' },
      ] as unknown as NappletMessage[];
      for (const request of requests) runtimeWithService.handleMessage(WINDOW_ID, request);

      expect(calls).toEqual(requests.map((message) => ({ windowId: WINDOW_ID, message })));
      expect((calls[4]?.message as NappletMessage & { listType?: string }).listType).toBe('bookmarks');
      expect(serviceContext.sent).toHaveLength(0);
    });

    it.each(['ACL-denied', 'firewall-denied'])('returns safe identity results on the %s path', (path) => {
      const deniedContext = createMockRuntimeAdapter();
      const deniedRuntime = createRuntime(deniedContext.hooks);
      deniedRuntime.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
      if (path === 'ACL-denied') deniedRuntime.aclState.block('', TEST_DTAG, TEST_HASH);
      if (path === 'firewall-denied') deniedRuntime.firewallState.setPolicy(TEST_DTAG, 'deny');

      deniedRuntime.handleMessage(WINDOW_ID, {
        type: 'identity.getList',
        id: `denied-${path}`,
        listType: 'bookmarks',
      } as NappletMessage);

      expect(deniedContext.sent).toEqual([{
        windowId: WINDOW_ID,
        message: { type: 'identity.getList.result', id: `denied-${path}`, entries: [] },
      }]);
    });

    it('returns the exact safe relay result when the signer rejects', async () => {
      const ctxWithRejectedSigner = createMockRuntimeAdapter({
        auth: {
          getUserPubkey: () => null,
          getSigner: () => ({ getRelays: () => Promise.reject(new Error('unavailable')) }),
        },
      });
      const runtimeWithRejectedSigner = createRuntime(ctxWithRejectedSigner.hooks);
      runtimeWithRejectedSigner.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));

      runtimeWithRejectedSigner.handleMessage(WINDOW_ID, { type: 'identity.getRelays', id: 'relays-rejected' } as NappletMessage);
      await Promise.resolve();
      await Promise.resolve();

      expect(ctxWithRejectedSigner.sent).toEqual([{
        windowId: WINDOW_ID,
        message: { type: 'identity.getRelays.result', id: 'relays-rejected', relays: {} },
      }]);
    });

    it.each([
      'identity.changed',
      'identity.getPublicKey.result',
      'identity.signEvent',
      'identity.decrypt',
      'theme.changed',
      'theme.get.result',
      'theme.subscribe',
      'theme.unsubscribe',
      'theme.set',
    ])('silently ignores unsupported identity/theme source message %s', (type) => {
      runtime.handleMessage(WINDOW_ID, { type, id: `unsupported-${type}` } as NappletMessage);
      expect(ctx.sent).toHaveLength(0);
    });

    it.each(['normal', 'ACL-denied', 'firewall-denied'])('silently ignores theme subscription attempts on the %s path', (path) => {
      const context = createMockRuntimeAdapter();
      const runtimeForPath = createRuntime(context.hooks);
      runtimeForPath.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
      if (path === 'ACL-denied') runtimeForPath.aclState.block('', TEST_DTAG, TEST_HASH);
      if (path === 'firewall-denied') runtimeForPath.firewallState.setPolicy(TEST_DTAG, 'deny');

      runtimeForPath.handleMessage(WINDOW_ID, { type: 'theme.subscribe', id: `subscription-${path}` } as NappletMessage);
      runtimeForPath.handleMessage(WINDOW_ID, { type: 'theme.unsubscribe', id: `unsubscription-${path}` } as NappletMessage);

      expect(context.sent).toHaveLength(0);
    });

    it('identity.getPublicKey bypasses ACL and returns the signed-out sentinel', () => {
      // resolveCapabilitiesNap returns { senderCap: null, recipientCap: null } for
      // identity.* pre-Plan-12-10. The envelope therefore reaches the handler even
      // when the napplet is blocked.
      runtime.handleMessage(WINDOW_ID, { type: 'identity.getPublicKey', id: 'req-pk-acl' } as NappletMessage);
      const result = findEnvelopeResponse(ctx.sent, 'identity.getPublicKey.result');
      expect(result).toBeDefined();
      expect((result as any).pubkey).toBe('');
    });
  });

  // ─── Storage Handler ─────────────────────────────────────────────────────────

  describe('storage handler', () => {
    it('storage.get returns value:null for missing key (canonical nap-storage)', () => {
      runtime.handleMessage(WINDOW_ID, {
        type: 'storage.get',
        id: 'req-get-1',
        key: 'nonexistent-key',
      } as NappletMessage);

      const result = findEnvelopeResponse(ctx.sent, 'storage.get.result');
      expect(result).toBeDefined();
      // Plan 12-09: canonical @napplet/nap/storage drops `found` — null ⇔ missing.
      expect((result as any).value).toBeNull();
      expect((result as any).found).toBeUndefined();
    });

    it('storage.set writes and returns ok:true', () => {
      runtime.handleMessage(WINDOW_ID, {
        type: 'storage.set',
        id: 'req-set-1',
        key: 'my-key',
        value: 'my-value',
      } as NappletMessage);

      const result = findEnvelopeResponse(ctx.sent, 'storage.set.result');
      expect(result).toBeDefined();
      expect((result as any).ok).toBe(true);
    });

    it('storage.set + storage.get round-trip', () => {
      runtime.handleMessage(WINDOW_ID, {
        type: 'storage.set',
        id: 'req-set-rt',
        key: 'roundtrip-key',
        value: 'roundtrip-value',
      } as NappletMessage);

      ctx.sent.length = 0;

      runtime.handleMessage(WINDOW_ID, {
        type: 'storage.get',
        id: 'req-get-rt',
        key: 'roundtrip-key',
      } as NappletMessage);

      const result = findEnvelopeResponse(ctx.sent, 'storage.get.result');
      expect(result).toBeDefined();
      // Plan 12-09: `value !== null` is the success signal; `found` was dropped.
      expect((result as any).value).toBe('roundtrip-value');
      expect((result as any).found).toBeUndefined();
    });

    it('storage.keys returns stored keys', () => {
      runtime.handleMessage(WINDOW_ID, { type: 'storage.set', id: 's1', key: 'key-a', value: 'v1' } as NappletMessage);
      runtime.handleMessage(WINDOW_ID, { type: 'storage.set', id: 's2', key: 'key-b', value: 'v2' } as NappletMessage);
      ctx.sent.length = 0;

      runtime.handleMessage(WINDOW_ID, { type: 'storage.keys', id: 'req-keys' } as NappletMessage);

      const result = findEnvelopeResponse(ctx.sent, 'storage.keys.result');
      expect(result).toBeDefined();
      const keys = (result as any).keys as string[];
      expect(keys).toContain('key-a');
      expect(keys).toContain('key-b');
    });

    it('storage.remove deletes key', () => {
      runtime.handleMessage(WINDOW_ID, { type: 'storage.set', id: 's1', key: 'del-key', value: 'del-val' } as NappletMessage);
      ctx.sent.length = 0;

      runtime.handleMessage(WINDOW_ID, { type: 'storage.remove', id: 'req-rm', key: 'del-key' } as NappletMessage);
      const rmResult = findEnvelopeResponse(ctx.sent, 'storage.remove.result');
      expect(rmResult).toBeDefined();
      expect((rmResult as any).ok).toBe(true);

      ctx.sent.length = 0;
      runtime.handleMessage(WINDOW_ID, { type: 'storage.get', id: 'req-get-rm', key: 'del-key' } as NappletMessage);
      const getResult = findEnvelopeResponse(ctx.sent, 'storage.get.result');
      // Plan 12-09: missing key returns `value: null` (not `found: false`).
      expect((getResult as any).value).toBeNull();
    });

    it('storage.clear is silently ignored — not in NAP-STORAGE #3 @ 4f4cf0ca', () => {
      runtime.handleMessage(WINDOW_ID, { type: 'storage.set', id: 's1', key: 'k1', value: 'v1' } as NappletMessage);
      runtime.handleMessage(WINDOW_ID, { type: 'storage.set', id: 's2', key: 'k2', value: 'v2' } as NappletMessage);
      ctx.sent.length = 0;

      runtime.handleMessage(WINDOW_ID, { type: 'storage.clear', id: 'req-clear' } as NappletMessage);
      // NIP-5D (nips#2303 @ f60550c3): "Messages with an unrecognized `type` MUST
      // be silently ignored." The old storage.clear.result error broke that.
      expect(ctx.sent).toEqual([]);

      // Prior sets survive (storage.clear never ran).
      ctx.sent.length = 0;
      runtime.handleMessage(WINDOW_ID, { type: 'storage.keys', id: 'req-keys-after' } as NappletMessage);
      const keysResult = findEnvelopeResponse(ctx.sent, 'storage.keys.result');
      const keys = (keysResult as any).keys as string[];
      expect(keys).toContain('k1');
      expect(keys).toContain('k2');
    });

    it('storage.get is silent for an unregistered window before shell.ready', () => {
      // Don't register the window session
      const ctx2 = createMockRuntimeAdapter();
      const runtime2 = createRuntime(ctx2.hooks);

      runtime2.handleMessage(WINDOW_ID, { type: 'storage.get', id: 'req-nr', key: 'k' } as NappletMessage);

      expect(ctx2.sent).toHaveLength(0);
      expect(ctx2.aclChecks).toHaveLength(0);
    });
  });

  // ─── INC Handler ──────────────────────────────────────────────────────────────

  describe('INC handler', () => {
    it('inc.subscribe registers subscription and emits inc.subscribe.result (Plan 12-04 / NAP-04)', () => {
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.subscribe',
        id: 'req-sub-inc',
        topic: 'chat',
      } as NappletMessage);
      // Canonical @napplet/nap/inc contract: handler must emit inc.subscribe.result.
      const result = findEnvelopeResponse(ctx.sent, 'inc.subscribe.result');
      expect(result).toBeDefined();
      expect((result as any).id).toBe('req-sub-inc');
      expect((result as any).error).toBeUndefined();
    });

    it('inc.subscribe + inc.emit delivers to subscriber', () => {
      // Register second window
      runtime.sessionRegistry.register(WINDOW_ID_2, makeSessionEntry(WINDOW_ID_2));

      // Window 2 subscribes to topic
      runtime.handleMessage(WINDOW_ID_2, {
        type: 'inc.subscribe',
        topic: 'news',
      } as NappletMessage);

      // Window 1 emits to topic
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.emit',
        topic: 'news',
        payload: { text: 'hello' },
      } as NappletMessage);

      // Window 2 should receive inc.event
      const event = ctx.sent.find(
        (s) => s.windowId === WINDOW_ID_2 &&
          typeof s.message === 'object' &&
          !Array.isArray(s.message) &&
          (s.message as NappletMessage).type === 'inc.event',
      );
      expect(event).toBeDefined();
      expect((event!.message as any).topic).toBe('news');
      expect((event!.message as any).payload).toEqual({ text: 'hello' });
      expect((event!.message as any).sender).toBe(runtime.getIncEndpointId(WINDOW_ID));
    });

    it('inc.emit does not echo to sender', () => {
      // Window 1 subscribes
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.subscribe',
        topic: 'self-test',
      } as NappletMessage);

      // Window 1 emits
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.emit',
        topic: 'self-test',
        payload: { data: 'echo-check' },
      } as NappletMessage);

      // Window 1 should NOT receive its own message
      const selfEvent = ctx.sent.find(
        (s) => s.windowId === WINDOW_ID &&
          typeof s.message === 'object' &&
          !Array.isArray(s.message) &&
          (s.message as NappletMessage).type === 'inc.event',
      );
      expect(selfEvent).toBeUndefined();
    });

    it('inc.unsubscribe stops delivery', () => {
      runtime.sessionRegistry.register(WINDOW_ID_2, makeSessionEntry(WINDOW_ID_2));

      // Window 2 subscribes
      runtime.handleMessage(WINDOW_ID_2, { type: 'inc.subscribe', topic: 'updates' } as NappletMessage);
      // Window 2 unsubscribes
      runtime.handleMessage(WINDOW_ID_2, { type: 'inc.unsubscribe', topic: 'updates' } as NappletMessage);

      // Window 1 emits
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.emit',
        topic: 'updates',
        payload: { msg: 'should not arrive' },
      } as NappletMessage);

      // Window 2 should NOT receive event
      const event = ctx.sent.find(
        (s) => s.windowId === WINDOW_ID_2 &&
          typeof s.message === 'object' &&
          !Array.isArray(s.message) &&
          (s.message as NappletMessage).type === 'inc.event',
      );
      expect(event).toBeUndefined();
    });

    // ─── INC vocabulary parallels (D6 / ALIGN-05) ──────────────────────────────

    it('inc.subscribe produces inc.subscribe.result (D6: requester prefix echoed)', () => {
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.subscribe',
        id: 'req-sub-inc',
        topic: 'chat',
      } as NappletMessage);
      const result = ctx.sent.find(
        (s) => s.windowId === WINDOW_ID &&
          typeof s.message === 'object' &&
          !Array.isArray(s.message) &&
          (s.message as NappletMessage).type === 'inc.subscribe.result',
      );
      expect(result).toBeDefined();
      expect((result!.message as any).id).toBe('req-sub-inc');
      expect((result!.message as any).error).toBeUndefined();
    });

    it('inc.subscribe + inc.emit delivers inc.event to inc subscriber (D6: all-inc roundtrip)', () => {
      runtime.sessionRegistry.register(WINDOW_ID_2, makeSessionEntry(WINDOW_ID_2));

      // Window 2 subscribes via inc
      runtime.handleMessage(WINDOW_ID_2, {
        type: 'inc.subscribe',
        topic: 'inc-news',
      } as NappletMessage);

      // Window 1 emits via inc
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.emit',
        topic: 'inc-news',
        payload: { text: 'inc hello' },
      } as NappletMessage);

      // Window 2 should receive inc.event.
      const event = ctx.sent.find(
        (s) => s.windowId === WINDOW_ID_2 &&
          typeof s.message === 'object' &&
          !Array.isArray(s.message) &&
          (s.message as NappletMessage).type === 'inc.event',
      );
      expect(event).toBeDefined();
      expect((event!.message as any).topic).toBe('inc-news');
      expect((event!.message as any).payload).toEqual({ text: 'inc hello' });
      expect((event!.message as any).sender).toBe(runtime.getIncEndpointId(WINDOW_ID));
    });

    it('denies a blocked channel open without creating channel state', () => {
      runtime.sessionRegistry.register(
        WINDOW_ID_2,
        createNip5dSessionEntry(WINDOW_ID_2, 'peer-napp', 'c'.repeat(64)),
      );
      runtime.aclState.block('', TEST_DTAG, TEST_HASH);

      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.channel.open', id: 'blocked-open', target: runtime.getIncEndpointId(WINDOW_ID_2),
      } as NappletMessage);

      expect(findEnvelopeResponse(ctx.sent, 'inc.channel.open.result')).toMatchObject({
        id: 'blocked-open',
        error: 'denied: inc:channel',
      });
      expect(findEnvelopeResponse(ctx.sent, 'inc.channel.open.error')).toBeUndefined();
      expect(ctx.sent.some(({ message }) => (message as NappletMessage).type === 'inc.channel.opened')).toBe(false);
    });

    it('uses only contract-defined INC denial responses', () => {
      runtime.aclState.block('', TEST_DTAG, TEST_HASH);

      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.subscribe', id: 'blocked-subscribe', topic: 'napplet:profile/open',
      } as NappletMessage);
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.emit', topic: 'napplet:profile/open', payload: { ignored: true },
      } as NappletMessage);
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.unsubscribe', topic: 'napplet:profile/open',
      } as NappletMessage);

      expect(findEnvelopeResponse(ctx.sent, 'inc.subscribe.result')).toMatchObject({
        id: 'blocked-subscribe',
        error: 'denied: inc:subscribe',
      });
      expect(ctx.sent.some(({ message }) => (
        typeof message === 'object' &&
        message !== null &&
        !Array.isArray(message) &&
        ['inc.subscribe.error', 'inc.emit.error', 'inc.unsubscribe.error'].includes((message as NappletMessage).type)
      ))).toBe(false);
    });

    it('checks ACL at channel open but not for established channel traffic', () => {
      runtime.sessionRegistry.register(
        WINDOW_ID_2,
        createNip5dSessionEntry(WINDOW_ID_2, 'peer-napp', 'c'.repeat(64)),
      );
      expect(runtime.sessionRegistry.getAllEntries().map(({ windowId }) => windowId)).toEqual(
        expect.arrayContaining([WINDOW_ID, WINDOW_ID_2]),
      );
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.channel.open', id: 'open-once', target: runtime.getIncEndpointId(WINDOW_ID_2),
      } as NappletMessage);
      const openResult = findEnvelopeResponse(ctx.sent, 'inc.channel.open.result');
      expect(openResult).toBeDefined();
      const opened = openResult as NappletMessage & { channelId: string };
      ctx.aclChecks.length = 0;

      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.channel.emit', channelId: opened.channelId, payload: { command: 'play' },
      } as NappletMessage);

      expect(ctx.aclChecks).toHaveLength(0);
      expect(ctx.sent).toContainEqual({
        windowId: WINDOW_ID_2,
        message: expect.objectContaining({
          type: 'inc.channel.event', channelId: opened.channelId, sender: runtime.getIncEndpointId(WINDOW_ID),
        }),
      });
    });

    const channelAuthorityMutations = [
      ['revoke', () => runtime.aclState.revoke('', TEST_DTAG, TEST_HASH, 'inc:channel')],
      ['block', () => runtime.aclState.block('', TEST_DTAG, TEST_HASH)],
    ] as const;

    it.each(channelAuthorityMutations)('synchronously closes both endpoints and makes traffic inert after ACL %s', (_mutation, mutate) => {
      runtime.sessionRegistry.register(
        WINDOW_ID_2,
        createNip5dSessionEntry(WINDOW_ID_2, 'peer-napp', 'c'.repeat(64)),
      );
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.channel.open', id: 'revocable-open', target: runtime.getIncEndpointId(WINDOW_ID_2),
      } as NappletMessage);
      const openResult = findEnvelopeResponse(ctx.sent, 'inc.channel.open.result');
      expect(openResult).toBeDefined();
      const opened = openResult as NappletMessage & { channelId: string };
      ctx.sent.length = 0;

      mutate();

      expect(ctx.sent).toEqual(expect.arrayContaining([
        { windowId: WINDOW_ID, message: expect.objectContaining({ type: 'inc.channel.closed', channelId: opened.channelId }) },
        { windowId: WINDOW_ID_2, message: expect.objectContaining({ type: 'inc.channel.closed', channelId: opened.channelId }) },
      ]));
      ctx.sent.length = 0;
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.channel.emit', channelId: opened.channelId, payload: { ignored: true },
      } as NappletMessage);
      expect(ctx.sent).toHaveLength(0);
    });

    it('removes INC topic subscriptions synchronously when inc:subscribe is revoked', () => {
      runtime.sessionRegistry.register(
        WINDOW_ID_2,
        createNip5dSessionEntry(WINDOW_ID_2, 'peer-napp', 'c'.repeat(64)),
      );
      runtime.handleMessage(WINDOW_ID_2, {
        type: 'inc.subscribe', id: 'revoked-topic-subscription', topic: 'revoked-topic',
      } as NappletMessage);
      ctx.sent.length = 0;

      runtime.aclState.revoke('', 'peer-napp', 'c'.repeat(64), 'inc:subscribe');
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.emit', topic: 'revoked-topic', payload: { should: 'not arrive' },
      } as NappletMessage);

      expect(ctx.sent.some(({ windowId, message }) => (
        windowId === WINDOW_ID_2
        && typeof message === 'object'
        && message !== null
        && !Array.isArray(message)
        && (message as NappletMessage).type === 'inc.event'
      ))).toBe(false);
    });

    it('keeps established channels intact for grants, unblocks, and unrelated revocations', () => {
      runtime.sessionRegistry.register(
        WINDOW_ID_2,
        createNip5dSessionEntry(WINDOW_ID_2, 'peer-napp', 'c'.repeat(64)),
      );
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.channel.open', id: 'stable-open', target: runtime.getIncEndpointId(WINDOW_ID_2),
      } as NappletMessage);
      const openResult = findEnvelopeResponse(ctx.sent, 'inc.channel.open.result');
      expect(openResult).toBeDefined();
      const opened = openResult as NappletMessage & { channelId: string };
      ctx.sent.length = 0;

      runtime.aclState.grant('', TEST_DTAG, TEST_HASH, 'notify:send');
      runtime.aclState.unblock('', TEST_DTAG, TEST_HASH);
      runtime.aclState.revoke('', TEST_DTAG, TEST_HASH, 'notify:send');
      // kehto/web#548: relay and topic grants no longer authorize channels.
      runtime.aclState.revoke('', TEST_DTAG, TEST_HASH, 'relay:read');
      runtime.aclState.revoke('', TEST_DTAG, TEST_HASH, 'relay:write');
      runtime.aclState.revoke('', TEST_DTAG, TEST_HASH, 'inc:subscribe');
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.channel.emit', channelId: opened.channelId, payload: { still: 'open' },
      } as NappletMessage);

      expect(ctx.sent).toContainEqual({
        windowId: WINDOW_ID_2,
        message: expect.objectContaining({ type: 'inc.channel.event', channelId: opened.channelId }),
      });
      expect(ctx.sent.some(({ message }) => (message as NappletMessage).type === 'inc.channel.closed')).toBe(false);
    });
  });

  describe('INC capabilities are independent of relay access (#548)', () => {
    function revokeRelay(dTag: string, hash: string): void {
      runtime.aclState.revoke('', dTag, hash, 'relay:read');
      runtime.aclState.revoke('', dTag, hash, 'relay:write');
    }

    it('routes topics and channels between napplets that hold no relay capability', () => {
      runtime.sessionRegistry.register(WINDOW_ID_2, createNip5dSessionEntry(WINDOW_ID_2, 'peer-napp', 'c'.repeat(64)));
      revokeRelay(TEST_DTAG, TEST_HASH);
      revokeRelay('peer-napp', 'c'.repeat(64));
      ctx.sent.length = 0;

      runtime.handleMessage(WINDOW_ID_2, { type: 'inc.subscribe', id: 'sub', topic: 'audio:device' } as NappletMessage);
      runtime.handleMessage(WINDOW_ID, { type: 'inc.emit', topic: 'audio:device', payload: { id: 'out-1' } } as NappletMessage);
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.channel.open', id: 'open', target: runtime.getIncEndpointId(WINDOW_ID_2),
      } as NappletMessage);

      expect(findEnvelopeResponse(ctx.sent, 'inc.subscribe.result')).toEqual({ type: 'inc.subscribe.result', id: 'sub' });
      expect(ctx.sent).toContainEqual({ windowId: WINDOW_ID_2, message: {
        type: 'inc.event', topic: 'audio:device', sender: runtime.getIncEndpointId(WINDOW_ID), payload: { id: 'out-1' },
      } });
      expect(findEnvelopeResponse(ctx.sent, 'inc.channel.open.result')).toMatchObject({ id: 'open', peer: runtime.getIncEndpointId(WINDOW_ID_2) });
    });

    it.each([
      ['inc.emit', 'inc:emit', { type: 'inc.emit', topic: 't' }],
      ['inc.subscribe', 'inc:subscribe', { type: 'inc.subscribe', id: 's', topic: 't' }],
      ['inc.channel.open', 'inc:channel', { type: 'inc.channel.open', id: 'o', target: 'x' }],
    ] as const)('%s is denied by revoking %s even while relay access is granted', (_type, capability, message) => {
      runtime.sessionRegistry.register(WINDOW_ID_2, createNip5dSessionEntry(WINDOW_ID_2, 'peer-napp', 'c'.repeat(64)));
      runtime.handleMessage(WINDOW_ID_2, { type: 'inc.subscribe', id: 'peer-sub', topic: 't' } as NappletMessage);
      runtime.aclState.revoke('', TEST_DTAG, TEST_HASH, capability);
      ctx.sent.length = 0;

      runtime.handleMessage(WINDOW_ID, message as unknown as NappletMessage);

      expect(runtime.aclState.check('', TEST_DTAG, TEST_HASH, 'relay:read')).toBe(true);
      expect(ctx.sent.some(({ message: sent }) => (sent as NappletMessage).type === 'inc.event')).toBe(false);
      if (message.type !== 'inc.emit') {
        expect(findEnvelopeResponse(ctx.sent, `${message.type}.result`)).toMatchObject({ error: `denied: ${capability}` });
      }
    });

    it('keeps channels on inc:subscribe revoke and subscriptions on inc:channel revoke; relay revoke touches neither', () => {
      runtime.sessionRegistry.register(WINDOW_ID_2, createNip5dSessionEntry(WINDOW_ID_2, 'peer-napp', 'c'.repeat(64)));
      runtime.handleMessage(WINDOW_ID_2, { type: 'inc.subscribe', id: 'sub', topic: 't' } as NappletMessage);
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.channel.open', id: 'open', target: runtime.getIncEndpointId(WINDOW_ID_2),
      } as NappletMessage);
      const opened = findEnvelopeResponse(ctx.sent, 'inc.channel.open.result') as NappletMessage & { channelId: string };
      const dTag2 = 'peer-napp';
      const hash2 = 'c'.repeat(64);
      ctx.sent.length = 0;

      revokeRelay(dTag2, hash2);
      revokeRelay(TEST_DTAG, TEST_HASH);
      runtime.aclState.revoke('', dTag2, hash2, 'inc:channel');
      runtime.handleMessage(WINDOW_ID, { type: 'inc.emit', topic: 't', payload: 1 } as NappletMessage);
      expect(ctx.sent.filter(({ message }) => (message as NappletMessage).type === 'inc.event')).toHaveLength(1);
      // The channel's authority belongs to its endpoints' inc:channel grant.
      expect(ctx.sent.filter(({ message }) => (message as NappletMessage).type === 'inc.channel.closed')).toHaveLength(2);

      runtime.aclState.grant('', dTag2, hash2, 'inc:channel');
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.channel.open', id: 'reopen', target: runtime.getIncEndpointId(WINDOW_ID_2),
      } as NappletMessage);
      const reopened = ctx.sent.map(({ message }) => message as NappletMessage & { id?: string; channelId?: string })
        .find((message) => message.type === 'inc.channel.open.result' && message.id === 'reopen');
      expect(reopened?.channelId).toBeTypeOf('string');
      expect(reopened?.channelId).not.toBe(opened.channelId);
      ctx.sent.length = 0;

      runtime.aclState.revoke('', dTag2, hash2, 'inc:subscribe');
      runtime.handleMessage(WINDOW_ID, { type: 'inc.channel.emit', channelId: reopened!.channelId, payload: 2 } as NappletMessage);
      runtime.handleMessage(WINDOW_ID, { type: 'inc.emit', topic: 't', payload: 3 } as NappletMessage);
      expect(ctx.sent.map(({ message }) => (message as NappletMessage).type)).toEqual(['inc.channel.event']);
    });
  });

  // ─── ACL Enforcement ──────────────────────────────────────────────────────────

  describe('ACL enforcement', () => {
    it('denied subscription is closed with the denial reason', () => {
      // NAP-RELAY napplet/naps#2 @ 9f30b350: "`relay.closed` indicates the shell
      // terminated a subscription, with an optional `reason`." It defines no
      // `relay.subscribe.error`.
      runtime.aclState.block('', TEST_DTAG, TEST_HASH);

      runtime.handleMessage(WINDOW_ID, {
        type: 'relay.subscribe',
        id: 'req-blocked',
        subId: 'sub-blocked',
        filters: [{ kinds: [1] }],
      } as NappletMessage);

      expect(ctx.sent.map(({ message }) => message)).toEqual([
        { type: 'relay.closed', subId: 'sub-blocked', reason: 'denied: relay:read' },
      ]);
    });

    it('identity.getPublicKey bypasses ACL with signed-out sentinel', () => {
      // Even with napplet blocked, getPublicKey should pass ACL (senderCap is null)
      runtime.aclState.block('', TEST_DTAG, TEST_HASH);

      runtime.handleMessage(WINDOW_ID, { type: 'identity.getPublicKey', id: 'req-pk-blocked' } as NappletMessage);

      const result = findEnvelopeResponse(ctx.sent, 'identity.getPublicKey.result');
      expect(result).toBeDefined();
      expect((result as any).pubkey).toBe('');
    });

    it('inc.subscribe bypasses ACL (relay:read required, granted by default)', () => {
      // Default state grants relay:read, so subscribe should work
      runtime.handleMessage(WINDOW_ID, { type: 'inc.subscribe', topic: 'test' } as NappletMessage);
      // No error response
      const err = findEnvelopeResponse(ctx.sent, 'inc.subscribe.error');
      expect(err).toBeUndefined();
    });
  });

  // ─── Lifecycle ────────────────────────────────────────────────────────────────

  describe('lifecycle', () => {
    it('injectEvent does not throw', () => {
      expect(() => {
        runtime.injectEvent('test:topic', { data: 'hello' });
      }).not.toThrow();
    });

    it('destroy() clears INC subscriptions', () => {
      runtime.sessionRegistry.register(WINDOW_ID_2, makeSessionEntry(WINDOW_ID_2));
      runtime.handleMessage(WINDOW_ID_2, { type: 'inc.subscribe', topic: 'cleanup-test' } as NappletMessage);

      runtime.destroy();

      // After destroy, emit should not deliver to anyone
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.emit',
        topic: 'cleanup-test',
        payload: 'after-destroy',
      } as NappletMessage);

      const event = ctx.sent.find(
        (s) => s.windowId === WINDOW_ID_2 &&
          typeof s.message === 'object' &&
          !Array.isArray(s.message) &&
          (s.message as NappletMessage).type === 'inc.event',
      );
      expect(event).toBeUndefined();
    });

    it('destroyWindow() removes INC subscriptions for that window', () => {
      runtime.sessionRegistry.register(WINDOW_ID_2, makeSessionEntry(WINDOW_ID_2));
      runtime.handleMessage(WINDOW_ID_2, { type: 'inc.subscribe', topic: 'window-cleanup' } as NappletMessage);

      runtime.destroyWindow(WINDOW_ID_2);

      ctx.sent.length = 0;
      runtime.handleMessage(WINDOW_ID, {
        type: 'inc.emit',
        topic: 'window-cleanup',
        payload: 'after-window-destroy',
      } as NappletMessage);

      const event = ctx.sent.find(
        (s) => s.windowId === WINDOW_ID_2 &&
          typeof s.message === 'object' &&
          !Array.isArray(s.message) &&
          (s.message as NappletMessage).type === 'inc.event',
      );
      expect(event).toBeUndefined();
    });

    it('routes registered keys handlers and falls back after unregistration', () => {
      const serviceCalls = vi.fn();
      runtime.registerService('keys', {
        descriptor: { name: 'keys', version: '1.0.0' },
        handleMessage(windowId, message, send) {
          serviceCalls(windowId, message, send);
          const request = message as NappletMessage & {
            id: string;
            action: { id: string };
          };
          send({
            type: 'keys.registerAction.result',
            id: request.id,
            actionId: request.action.id,
            binding: 'Custom+S',
          } as NappletMessage);
        },
      });
      const registeredRequest = {
        type: 'keys.registerAction',
        id: 'registered-handler',
        action: { id: 'editor.save', label: 'Save' },
      } as NappletMessage;

      runtime.handleMessage(WINDOW_ID, registeredRequest);

      expect(serviceCalls).toHaveBeenCalledWith(WINDOW_ID, registeredRequest, expect.any(Function));
      expect(findEnvelopeResponse(ctx.sent, 'keys.registerAction.result')).toEqual({
        type: 'keys.registerAction.result',
        id: 'registered-handler',
        actionId: 'editor.save',
        binding: 'Custom+S',
      });

      runtime.unregisterService('keys');
      ctx.sent.length = 0;
      const fallbackRequest = {
        type: 'keys.registerAction',
        id: 'fallback-handler',
        action: { id: 'editor.open', label: 'Open' },
      } as NappletMessage;

      runtime.handleMessage(WINDOW_ID, fallbackRequest);

      expect(serviceCalls).toHaveBeenCalledTimes(1);
      expect(findEnvelopeResponse(ctx.sent, 'keys.registerAction.result')).toEqual({
        type: 'keys.registerAction.result',
        id: 'fallback-handler',
        actionId: 'editor.open',
      });
    });

    it('registerConsentHandler() does not throw', () => {
      expect(() => {
        runtime.registerConsentHandler(() => { /* no-op */ });
      }).not.toThrow();
    });
  });

  // ─── Keys Handler (NAP-05 / Plan 12-05) ─────────────────────────────────
  describe('keys handler', () => {
    it('routes keys.* to registered keys service (keys.registerAction -> .result)', () => {
      const ctx2 = createMockRuntimeAdapter();
      const runtime2 = createRuntime(ctx2.hooks);
      runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));

      // Minimal ServiceHandler stub for the 'keys' domain
      runtime2.registerService('keys', {
        descriptor: { name: 'keys', version: '1.0.0' },
        handleMessage(_wid, msg, send) {
          if (msg.type === 'keys.registerAction') {
            const m = msg as NappletMessage & { id: string; action: { id: string; defaultKey?: string } };
            send({
              type: 'keys.registerAction.result',
              id: m.id,
              actionId: m.action.id,
              ...(m.action.defaultKey ? { binding: m.action.defaultKey } : {}),
            } as NappletMessage);
          }
        },
      });

      runtime2.handleMessage(WINDOW_ID, {
        type: 'keys.registerAction',
        id: 'r1',
        action: { id: 'editor.save', label: 'Save', defaultKey: 'Ctrl+S' },
      } as NappletMessage);

      const reply = findEnvelopeResponse(ctx2.sent, 'keys.registerAction.result');
      expect(reply).toBeDefined();
      expect((reply as any).id).toBe('r1');
      expect((reply as any).actionId).toBe('editor.save');
      expect((reply as any).binding).toBe('Ctrl+S');
    });

    it('fallback: keys.forward invokes hooks.hotkeys.executeHotkeyFromForward when no service registered', () => {
      const forwardSpy: Array<Record<string, unknown>> = [];
      const ctx2 = createMockRuntimeAdapter({
        hotkeys: {
          executeHotkeyFromForward(event) {
            forwardSpy.push(event as unknown as Record<string, unknown>);
          },
        },
      });
      const runtime2 = createRuntime(ctx2.hooks);
      runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));

      runtime2.handleMessage(WINDOW_ID, {
        type: 'keys.forward',
        key: 's',
        code: 'KeyS',
        ctrl: true,
        alt: false,
        shift: false,
        meta: false,
      } as NappletMessage);

      expect(forwardSpy).toHaveLength(1);
      expect(forwardSpy[0]).toEqual({
        key: 's',
        code: 'KeyS',
        ctrlKey: true,
        altKey: false,
        shiftKey: false,
        metaKey: false,
      });
      // fire-and-forget — no envelope back to napplet
      expect(ctx2.sent).toHaveLength(0);
    });

    it('fallback: keys.forward silently ignores unmapped window identities', () => {
      const forwardSpy: Array<Record<string, unknown>> = [];
      const ctx2 = createMockRuntimeAdapter({
        hotkeys: {
          executeHotkeyFromForward(event) {
            forwardSpy.push(event as unknown as Record<string, unknown>);
          },
        },
      });
      const runtime2 = createRuntime(ctx2.hooks);

      runtime2.handleMessage(WINDOW_ID, {
        type: 'keys.forward',
        key: 's',
        code: 'KeyS',
        ctrl: true,
        alt: false,
        shift: false,
        meta: false,
      } as NappletMessage);

      expect(forwardSpy).toHaveLength(0);
      expect(ctx2.sent).toHaveLength(0);
    });

    it('keys.forward invokes hooks.hotkeys.executeHotkeyFromForward even when a keys service is registered', () => {
      const forwardSpy: Array<Record<string, unknown>> = [];
      const serviceMessages: NappletMessage[] = [];
      const ctx2 = createMockRuntimeAdapter({
        hotkeys: {
          executeHotkeyFromForward(event) {
            forwardSpy.push(event as unknown as Record<string, unknown>);
          },
        },
      });
      const runtime2 = createRuntime(ctx2.hooks);
      runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
      runtime2.registerService('keys', {
        descriptor: { name: 'keys', version: '1.0.0' },
        handleMessage(_wid, msg) {
          serviceMessages.push(msg);
        },
      });

      runtime2.handleMessage(WINDOW_ID, {
        type: 'keys.forward',
        key: '2',
        code: 'Digit2',
        ctrl: false,
        alt: false,
        shift: false,
        meta: false,
      } as NappletMessage);

      expect(forwardSpy).toHaveLength(1);
      expect(forwardSpy[0]).toEqual({
        key: '2',
        code: 'Digit2',
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        metaKey: false,
      });
      expect(serviceMessages).toHaveLength(0);
      expect(ctx2.sent).toHaveLength(0);
    });

    it('fallback: keys.registerAction emits keys.registerAction.result when no service registered', () => {
      const ctx2 = createMockRuntimeAdapter();
      const runtime2 = createRuntime(ctx2.hooks);
      runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));

      runtime2.handleMessage(WINDOW_ID, {
        type: 'keys.registerAction',
        id: 'r2',
        action: { id: 'viewer.zoom', label: 'Zoom', defaultKey: 'Ctrl+=' },
      } as NappletMessage);

      const reply = findEnvelopeResponse(ctx2.sent, 'keys.registerAction.result');
      expect(reply).toBeDefined();
      expect((reply as any).id).toBe('r2');
      expect((reply as any).actionId).toBe('viewer.zoom');
      expect((reply as any).binding).toBeUndefined();
    });

    it('fallback: keys.unregisterAction emits no envelope (fire-and-forget)', () => {
      const ctx2 = createMockRuntimeAdapter();
      const runtime2 = createRuntime(ctx2.hooks);
      runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));

      runtime2.handleMessage(WINDOW_ID, {
        type: 'keys.unregisterAction',
        actionId: 'editor.save',
      } as NappletMessage);

      expect(ctx2.sent).toHaveLength(0);
    });
  });
});

// ─── Theme NAP dispatch (TH-01 + TH-04) ────────────────────────────────────────

describe('theme NAP dispatch (TH-01 + TH-04)', () => {
  it('TH-01 happy path: napplet with theme:read reaches a registered theme service', () => {
    const ctx2 = createMockRuntimeAdapter();
    const runtime2 = createRuntime(ctx2.hooks);
    runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
    // Default ACL policy is 'permissive', so an unregistered identity passes
    // theme:read. Explicitly granting keeps the test robust to future policy
    // changes (restrictive default, etc.).
    runtime2.aclState.grant('', TEST_DTAG, TEST_HASH, 'theme:read');

    const serviceCalls: Array<{ windowId: string; msgType: string }> = [];
    runtime2.registerService('theme', {
      descriptor: { name: 'theme', version: '1.0.0' },
      handleMessage(wid, msg, send) {
        serviceCalls.push({ windowId: wid, msgType: msg.type });
        if (msg.type === 'theme.get') {
          const m = msg as NappletMessage & { id?: string };
          send({
            type: 'theme.get.result',
            id: m.id ?? '',
            theme: {
              colors: { background: '#0a0a0a', text: '#e0e0e0', primary: '#7aa2f7' },
            },
          } as NappletMessage);
        }
      },
    });

    runtime2.handleMessage(WINDOW_ID, {
      type: 'theme.get',
      id: 'q-1',
    } as NappletMessage);

    expect(serviceCalls).toHaveLength(1);
    expect(serviceCalls[0]).toEqual({ windowId: WINDOW_ID, msgType: 'theme.get' });

    const result = findEnvelopeResponse(ctx2.sent, 'theme.get.result');
    expect(result).toBeDefined();
    expect((result as any).id).toBe('q-1');
    expect((result as any).theme.colors.background).toBe('#0a0a0a');
  });

  it('TH-04 ACL denial: napplet without theme:read gets one complete theme.get.result without reaching service', () => {
    const ctx2 = createMockRuntimeAdapter();
    const runtime2 = createRuntime(ctx2.hooks);
    runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
    // Block the napplet — blocked identities fail ALL capability checks
    // regardless of the default policy, so theme:read is denied.
    runtime2.aclState.block('', TEST_DTAG, TEST_HASH);

    const serviceCalls: string[] = [];
    runtime2.registerService('theme', {
      descriptor: { name: 'theme', version: '1.0.0' },
      handleMessage(_wid, msg, _send) {
        serviceCalls.push(msg.type);
      },
    });

    runtime2.handleMessage(WINDOW_ID, {
      type: 'theme.get',
      id: 'q-denied',
    } as NappletMessage);

    // Service MUST NOT be invoked when ACL denies the request.
    expect(serviceCalls).toHaveLength(0);

    expect(ctx2.sent).toHaveLength(1);
    expect(ctx2.sent[0]?.message).toEqual({
      type: 'theme.get.result',
      id: 'q-denied',
      theme: {
        colors: { background: '#0a0a0a', text: '#e0e0e0', primary: '#7aa2f7' },
      },
    });
    expect((ctx2.sent[0]?.message as unknown as Record<string, unknown>).error).toBeUndefined();
    expect(findEnvelopeResponse(ctx2.sent, 'theme.get.error')).toBeUndefined();
  });

  it('fallback: emits theme.get.result with the canonical default theme when no theme service is registered', () => {
    const ctx2 = createMockRuntimeAdapter();
    const runtime2 = createRuntime(ctx2.hooks);
    runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
    runtime2.aclState.grant('', TEST_DTAG, TEST_HASH, 'theme:read');

    // Do NOT register a theme service — exercise the runtime fallback path.
    runtime2.handleMessage(WINDOW_ID, {
      type: 'theme.get',
      id: 'q-fallback',
    } as NappletMessage);

    const result = findEnvelopeResponse(ctx2.sent, 'theme.get.result');
    expect(result).toBeDefined();
    expect((result as any).id).toBe('q-fallback');
    const theme = (result as any).theme;
    expect(theme).toBeDefined();
    expect(theme.colors.background).toBe('#0a0a0a');
    expect(theme.colors.text).toBe('#e0e0e0');
    expect(theme.colors.primary).toBe('#7aa2f7');
  });

  it('firewall denial returns the same complete theme fallback exactly once', () => {
    const ctx2 = createMockRuntimeAdapter();
    const runtime2 = createRuntime(ctx2.hooks);
    runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
    runtime2.aclState.grant('', TEST_DTAG, TEST_HASH, 'theme:read');
    runtime2.firewallState.setPolicy(TEST_DTAG, 'deny');

    runtime2.handleMessage(WINDOW_ID, { type: 'theme.get', id: 'firewall-denied' } as NappletMessage);

    expect(ctx2.sent).toEqual([{
      windowId: WINDOW_ID,
      message: {
        type: 'theme.get.result',
        id: 'firewall-denied',
        theme: { colors: { background: '#0a0a0a', text: '#e0e0e0', primary: '#7aa2f7' } },
      },
    }]);
  });

  it('fallback: media.session.create rejects ownerless requests when no media service is registered', () => {
    const ctx2 = createMockRuntimeAdapter();
    const runtime2 = createRuntime(ctx2.hooks);
    runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
    runtime2.aclState.grant('', TEST_DTAG, TEST_HASH, 'media:control');

    runtime2.handleMessage(WINDOW_ID, {
      type: 'media.session.create',
      id: 'media-ownerless',
      sessionId: 'hint',
    } as NappletMessage);

    const result = findEnvelopeResponse(ctx2.sent, 'media.session.create.result');
    expect(result).toBeDefined();
    expect((result as any).id).toBe('media-ownerless');
    expect((result as any).sessionId).toBeUndefined();
    expect((result as any).error).toBe('missing owner');
  });

  it('fallback: media.session.create reports unsupported shell-owned playback', () => {
    const ctx2 = createMockRuntimeAdapter();
    const runtime2 = createRuntime(ctx2.hooks);
    runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
    runtime2.aclState.grant('', TEST_DTAG, TEST_HASH, 'media:control');

    runtime2.handleMessage(WINDOW_ID, {
      type: 'media.session.create',
      id: 'media-shell',
      owner: 'shell',
      source: { url: 'https://example.com/live.mp3' },
    } as NappletMessage);

    const result = findEnvelopeResponse(ctx2.sent, 'media.session.create.result');
    expect(result).toBeDefined();
    expect((result as any).id).toBe('media-shell');
    expect((result as any).owner).toBe('shell');
    expect((result as any).error).toBe('unsupported owner mode');
  });

  it('fallback: media.session.create rejects napplet sessions without a registry', () => {
    const ctx2 = createMockRuntimeAdapter();
    const runtime2 = createRuntime(ctx2.hooks);
    runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
    runtime2.aclState.grant('', TEST_DTAG, TEST_HASH, 'media:control');

    runtime2.handleMessage(WINDOW_ID, {
      type: 'media.session.create',
      id: 'media-napplet',
      owner: 'napplet',
      sessionId: 'napplet-owned',
    } as NappletMessage);

    const result = findEnvelopeResponse(ctx2.sent, 'media.session.create.result');
    expect(result).toBeDefined();
    expect((result as any).id).toBe('media-napplet');
    expect((result as any).sessionId).toBeUndefined();
    expect((result as any).error).toBe('media service unavailable');
    expect((result as any).owner).toBe('napplet');
  });
});

// ─── createDispatch integration (Phase 14 DISPATCH-01/02/03) ───────────────────

describe('createDispatch integration (Phase 14 DISPATCH-01/02/03)', () => {
  it('registerNap integration: all 8 NAP domains route through createDispatch', () => {
    const ctx2 = createMockRuntimeAdapter();
    const runtime2 = createRuntime(ctx2.hooks);
    runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
    // Ensure theme:read is granted so theme.get reaches the fallback path (not ACL-denied).
    runtime2.aclState.grant('', TEST_DTAG, TEST_HASH, 'theme:read');

    // Send one canonical-shaped envelope per registered domain.
    const envelopes: NappletMessage[] = [
      { type: 'relay.subscribe', subId: 'sub-d', filters: [] } as NappletMessage,
      { type: 'identity.getPublicKey', id: 'id-d' } as NappletMessage,
      { type: 'keys.registerAction', id: 'k-d', action: { id: 'a', label: 'A', defaultKey: 'Ctrl+A' } } as NappletMessage,
      { type: 'media.session.create', owner: 'napplet', id: 'm-d' } as NappletMessage,
      { type: 'notify.send', id: 'n-d', notification: { title: 't', body: 'b' } } as NappletMessage,
      { type: 'storage.get', id: 's-d', key: 'k' } as NappletMessage,
      { type: 'inc.subscribe', id: 'i-d', topic: 't' } as NappletMessage,
      { type: 'theme.get', id: 't-d' } as NappletMessage,
    ];

    for (const env of envelopes) {
      runtime2.handleMessage(WINDOW_ID, env);
    }

    // Each of the 8 envelopes must have produced at least one response envelope
    // (either .result, .error, .eose, or a side-channel event like inc.event/inc.subscribe.result).
    // If any domain's handler is missing from registerNap() at runtime startup,
    // napDispatch.dispatch() returns false and nothing is emitted — test fails.
    const domainsWithResponse = new Set<string>();
    for (const sent of ctx2.sent) {
      if (typeof sent.message === 'object' && sent.message !== null && !Array.isArray(sent.message)) {
        const type = (sent.message as NappletMessage).type;
        const dot = type.indexOf('.');
        if (dot > 0) domainsWithResponse.add(type.slice(0, dot));
      }
    }
    // Expect every one of the 8 domains to have produced at least one reply envelope.
    for (const d of ['relay', 'identity', 'keys', 'media', 'notify', 'storage', 'inc', 'theme']) {
      expect(domainsWithResponse.has(d), `domain ${d} produced no response envelope — handler not registered via registerNap()?`).toBe(true);
    }
  });

  // ─── Resource Handler (NAP-RESOURCE / Phase 40 / RESOURCE-02) ─────────────────
  //
  // Phase 39 Dev 1 lesson: adding the service to serviceRegistry is NOT enough —
  // napDispatch.registerNap('resource', ...) must also be called or resource.*
  // envelopes are silently dropped. These two tests enforce that lesson:
  //   1. With registerService + pre-granted cap, handleMessage is called.
  //   2. Without registerService, the envelope doesn't throw and doesn't reach any handler.

  it('resource.bytes routes to registered resource service when resource:fetch is granted (registerNap lesson)', async () => {
    const ctx2 = createMockRuntimeAdapter();
    const runtime2 = createRuntime(ctx2.hooks);
    runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
    // Pre-grant resource:fetch so the ACL gate passes
    runtime2.aclState.grant('', TEST_DTAG, TEST_HASH, 'resource:fetch');

    const received: NappletMessage[] = [];

    runtime2.registerService('resource', {
      descriptor: { name: 'resource', version: '1.0.0' },
      handleMessage(_wid: string, msg: NappletMessage, _send: (m: NappletMessage) => void) {
        received.push(msg);
      },
    });

    runtime2.handleMessage(WINDOW_ID, {
      type: 'resource.bytes',
      requestId: 'r1',
      url: 'http://localhost:5174/data',
    } as NappletMessage);

    // The handler is synchronous dispatch; async handleBytes fires inside but
    // handleMessage itself is sync — received is populated synchronously.
    expect(received).toHaveLength(1);
    expect(received[0].type).toBe('resource.bytes');
  });

  it('resource.bytes without registered service: no throw, no envelope emitted (silent drop)', () => {
    const ctx2 = createMockRuntimeAdapter();
    const runtime2 = createRuntime(ctx2.hooks);
    runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));
    // Pre-grant resource:fetch so the ACL gate passes — isolates the registerNap check
    runtime2.aclState.grant('', TEST_DTAG, TEST_HASH, 'resource:fetch');

    // No registerService('resource', ...) call — tests the silent-drop path
    expect(() => {
      runtime2.handleMessage(WINDOW_ID, {
        type: 'resource.bytes',
        requestId: 'r2',
        url: 'http://localhost:5174/data',
      } as NappletMessage);
    }).not.toThrow();

    expect(ctx2.sent).toHaveLength(0);
  });

  it('unknown NAP domain: dispatch returns false, no envelope emitted (NIP-5D silent drop)', () => {
    const ctx2 = createMockRuntimeAdapter();
    const runtime2 = createRuntime(ctx2.hooks);
    runtime2.sessionRegistry.register(WINDOW_ID, makeSessionEntry(WINDOW_ID));

    runtime2.handleMessage(WINDOW_ID, { type: 'bogus.action', id: 'req-x' } as NappletMessage);

    // Unknown domain — dispatch() returns false; runtime must NOT emit any envelope
    // (no .error, no .result). Matches pre-existing NIP-5D silent-drop behavior.
    expect(ctx2.sent).toHaveLength(0);
  });
});

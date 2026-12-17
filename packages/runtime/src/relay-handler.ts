import type { EventTemplate, NappletMessage, NostrEvent, NostrFilter } from '@napplet/core';
import type { RelayMessage } from '@napplet/nap/relay/types';

import { matchesAnyFilter, type EventBuffer, type SubscriptionEntry } from './event-buffer.js';
import type { ReplayDetector } from './replay.js';
import {
  createRelayEventResult,
  createRelayEventResultWithHints,
  relayEventResultFromCarrier,
  type RelayEventResult,
} from './relay-result.js';
import type { RuntimeAdapter, ServiceHandler, ServiceRegistry, ServiceRuntimeContext, Signer } from './types.js';
import { isRelayPlanningServiceHandler, type RelayOperationPlan, type RelayPlanningServiceHandler } from './service-types.js';
import { authorizeRelay, snapshotRelayPlan } from './relay-authorization.js';
import type { ApprovalSignal } from './approval-coordinator.js';
import { snapshotApprovalEnvelope } from './approval-envelope.js';
import { relayFailureReason, relayPlanFailureReason } from './relay-failure.js';

declare const console: { warn(message: string): void };

declare function setTimeout(callback: () => void, ms: number): unknown;
declare function clearTimeout(id: unknown): void;

type RuntimeRelayMessage = RelayMessage & {
  subId?: string;
  filters?: NostrFilter[];
  event?: EventTemplate | NostrEvent;
  result?: RelayEventResult;
  id?: string;
  relay?: string;
};

type RelayHandlerContext = {
  hooks: RuntimeAdapter;
  serviceRegistry: ServiceRegistry;
  subscriptions: Map<string, SubscriptionEntry>;
  eventBuffer: EventBuffer;
  replayDetector: ReplayDetector;
  canReadRelay: (windowId: string) => boolean;
  getSource: (windowId: string) => object | undefined;
  authorizeOperation?: ServiceRuntimeContext['authorizeOperation'];
};

/** Handler state: subscribes whose asynchronous plan is still pending, by `windowId:subId`. */
type RelayHandlerState = RelayHandlerContext & { pendingPlans: Map<string, object> };

const legacyRelayServiceWarnings = new WeakSet<object>();
const legacyRelayAdapterWarnings = new WeakSet<object>();

export type RelayHandler = (windowId: string, msg: NappletMessage) => void;

export function createRelayHandler(handlerContext: RelayHandlerContext): RelayHandler {
  const context: RelayHandlerState = { ...handlerContext, pendingPlans: new Map() };
  return function handleRelayMessage(windowId: string, msg: NappletMessage): void {
    const m = msg as RuntimeRelayMessage;
    const dotIdx = msg.type.indexOf('.');
    const action = msg.type.slice(dotIdx + 1);

    switch (action) {
      case 'subscribe': {
        const captured = snapshotApprovalEnvelope(msg) as RuntimeRelayMessage | undefined;
        if (!captured || (captured.filters !== undefined && !Array.isArray(captured.filters))) {
          context.hooks.sendToNapplet(windowId, { type: 'relay.closed', subId: m.subId ?? '', reason: 'invalid relay subscription' } as NappletMessage);
          return;
        }
        handleRelaySubscribe(context, windowId, captured, captured);
        return;
      }
      case 'close':
        handleRelayClose(context, windowId, msg, m);
        return;
      case 'publish':
        handleRelayPublish(context, windowId, m);
        return;
      case 'publishEncrypted':
        handleRelayPublishEncrypted(context, windowId, msg);
        return;
      case 'query':
        handleRelayQuery(context, windowId, m);
        return;
      default:
        return;
    }
  };
}

function relayServiceFrom(context: RelayHandlerContext): ServiceHandler | undefined {
  return context.serviceRegistry['relay'] ?? context.serviceRegistry['relay-pool'];
}

/**
 * Plan with the service. A synchronous planner settles before this returns, so
 * the in-thread path keeps its ordering. `planRelayOperationAsync` (a relay
 * service in another thread) settles later; `deferred` tells `onError` which.
 */
function withRelayPlan(
  service: RelayPlanningServiceHandler,
  windowId: string,
  message: NappletMessage,
  onPlan: (plan: RelayOperationPlan) => void,
  onError: (error: unknown, deferred: boolean) => void,
): void {
  if (typeof service.planRelayOperationAsync === 'function') {
    let pending: Promise<RelayOperationPlan>;
    try { pending = Promise.resolve(service.planRelayOperationAsync(windowId, message)); }
    catch (error) { onError(error, true); return; }
    pending.then(onPlan, (error: unknown) => onError(error, true));
    return;
  }
  let plan: RelayOperationPlan;
  try { plan = service.planRelayOperation(windowId, message); }
  catch (error) { onError(error, false); return; }
  onPlan(plan);
}

function isShellKindQuery(filters: NostrFilter[]): boolean {
  return filters.length > 0 && filters.every((filter) => filter.kinds?.every((kind) => kind >= 29000 && kind < 30000));
}

function sendRelayEvent(hooks: RuntimeAdapter, windowId: string, subId: string, result: RelayEventResult): void {
  hooks.sendToNapplet(windowId, { type: 'relay.event', subId, result } as NappletMessage);
}

function normalizeRelayServiceResponse(resp: NappletMessage): NappletMessage {
  const m = resp as RuntimeRelayMessage;
  if (m.type !== 'relay.event') return resp;
  const result = relayEventResultFromCarrier(m);
  return result ? { type: 'relay.event', subId: m.subId, result } as NappletMessage : resp;
}

function handleRelaySubscribe(
  context: RelayHandlerState,
  windowId: string,
  msg: NappletMessage,
  m: RuntimeRelayMessage,
): void {
  const { eventBuffer, hooks } = context;
  const subId = m.subId ?? '';
  const filters = m.filters ?? [];
  if (!subId) return;
  const source = context.getSource(windowId);
  const current = (): boolean => !!source && context.getSource(windowId) === source;

  const relayService = relayServiceFrom(context);
  if (relayService) {
    if (!isRelayPlanningServiceHandler(relayService)) {
      if (!legacyRelayServiceWarnings.has(relayService)) {
        legacyRelayServiceWarnings.add(relayService);
        console.warn('FW-RELAY-SERVICE-LEGACY-001: relay service must implement planRelayOperation and executeRelayOperation; legacy service was denied (warns once per service instance).');
      }
      hooks.sendToNapplet(windowId, { type: 'relay.closed', subId, reason: 'relay service requires explicit planned execution' } as NappletMessage);
      return;
    }
    const subKey = `${windowId}:${subId}`;
    // A close, a newer subscribe with this subId, or a replaced source cancels a pending async plan.
    const token = {};
    context.pendingPlans.set(subKey, token);
    const settle = (): boolean => {
      if (context.pendingPlans.get(subKey) !== token) return false;
      context.pendingPlans.delete(subKey);
      return current();
    };
    withRelayPlan(relayService, windowId, msg, (planned) => {
      if (!settle()) return;
      let plan: RelayOperationPlan;
      try { plan = snapshotRelayPlan(planned); }
      catch {
        hooks.sendToNapplet(windowId, { type: 'relay.closed', subId, reason: 'invalid relay destination' } as NappletMessage);
        return;
      }
      subscribeWithService(context, windowId, msg, m, relayService, plan, current);
    }, (error, deferred) => {
      if (!settle()) return;
      const reason = deferred ? relayPlanFailureReason(error) : 'invalid relay destination';
      hooks.sendToNapplet(windowId, { type: 'relay.closed', subId, reason } as NappletMessage);
    });
    return;
  }

  const subKey = `${windowId}:${subId}`;
  const isShellKind = isShellKindQuery(filters);
  const pool = hooks.relayPool;
  const relayUrls = isShellKind ? [] : (typeof m.relay === 'string' && m.relay.length > 0
    ? [m.relay] : pool?.selectRelayTier(filters) ?? []);
  const plan: RelayOperationPlan = Object.freeze({ operation: 'subscribe', relayUrls: Object.freeze([...new Set(relayUrls)]), localOnly: isShellKind });
  if (!isShellKind && !pool?.subscribeToRelays) {
    if (pool && !legacyRelayAdapterWarnings.has(pool)) {
      legacyRelayAdapterWarnings.add(pool);
      console.warn('FW-RELAY-ADAPTER-LEGACY-001: relay adapter must implement subscribeToRelays/publishToRelays; legacy adapter was denied (warns once per adapter instance).');
    }
    hooks.sendToNapplet(windowId, { type: 'relay.closed', subId, reason: 'relay adapter requires explicit planned execution' } as NappletMessage);
    return;
  }
  let opened: object | undefined;
  void authorizeRelay(context, windowId, 'relay.subscribe', plan, (signal) => {
    if (signal.aborted || !current()) return;
    const { entry, isActive, send } = openSubscriptionEntry(context, windowId, subKey, filters, signal, current);
    opened = entry;
    const seenIds = new Set<string>();
    const deliver = (event: NostrEvent, relayHints?: string[]): void => {
      if (seenIds.has(event.id)) return;
      seenIds.add(event.id);
      if (isActive()) sendRelayEvent(hooks, windowId, subId, createRelayEventResultWithHints(event, relayHints));
    };
    for (const bufferedEvent of eventBuffer.getBufferedEvents()) {
      if (matchesAnyFilter(bufferedEvent, filters)) deliver(bufferedEvent);
    }
    deliverFromRuntimeBackends(context, subId, subKey, filters, isShellKind, deliver, send, isActive, plan.relayUrls);
    retireOnAbort(context, signal, windowId, subId, entry);
  }, m.relay).catch((error: unknown) => closeFailedSubscription(context, windowId, subId, opened, error, current));
}

/** Authorize an already planned subscribe and hand it to the relay service. */
function subscribeWithService(
  context: RelayHandlerContext,
  windowId: string,
  msg: NappletMessage,
  m: RuntimeRelayMessage,
  relayService: RelayPlanningServiceHandler,
  plan: RelayOperationPlan,
  current: () => boolean,
): void {
  const { eventBuffer, hooks } = context;
  const subId = m.subId ?? '';
  const filters = m.filters ?? [];
  const subKey = `${windowId}:${subId}`;
  let opened: object | undefined;
  void authorizeRelay(context, windowId, 'relay.subscribe', plan, (signal) => {
    if (signal.aborted || !current()) return;
    const { entry, isActive, send } = openSubscriptionEntry(context, windowId, subKey, filters, signal, current);
    opened = entry;
    const seenIds = new Set<string>();
    const deliver = (event: NostrEvent, relayHints?: string[]): void => {
      if (!isActive() || seenIds.has(event.id)) return;
      seenIds.add(event.id);
      sendRelayEvent(hooks, windowId, subId, createRelayEventResultWithHints(event, relayHints));
    };
    for (const bufferedEvent of eventBuffer.getBufferedEvents()) {
      if (matchesAnyFilter(bufferedEvent, filters)) deliver(bufferedEvent);
    }
    relayService.executeRelayOperation(windowId, msg, plan, signal, send);
    retireOnAbort(context, signal, windowId, subId, entry);
    if (!isActive()) closeRelayBackends(context, windowId, subId, subKey);
}, m.relay).catch((error: unknown) => closeFailedSubscription(context, windowId, subId, opened, error, current));
}

/** Register one approved subscription and gate its delivery on that registration. */
function openSubscriptionEntry(
  context: RelayHandlerContext, windowId: string, subKey: string, filters: NostrFilter[], signal: ApprovalSignal, current: () => boolean,
) {
  const entry: SubscriptionEntry = { windowId, filters };
  context.subscriptions.set(subKey, entry);
  const isActive = (): boolean => !signal.aborted && current() && context.subscriptions.get(subKey) === entry && context.canReadRelay(windowId);
  const send = (response: NappletMessage): void => {
    if (isActive()) context.hooks.sendToNapplet(windowId, normalizeRelayServiceResponse(response));
  };
  return { entry, isActive, send };
}

/** Retire `entry` and close its backends when the approval signal aborts. */
function retireOnAbort(context: RelayHandlerContext, signal: ApprovalSignal, windowId: string, subId: string, entry: SubscriptionEntry): void {
  const subKey = `${windowId}:${subId}`;
  signal.addEventListener('abort', () => {
    if (context.subscriptions.get(subKey) !== entry) return;
    context.subscriptions.delete(subKey);
    closeRelayBackends(context, windowId, subId, subKey);
  }, { once: true });
}

/**
 * Retire a subscription whose approval or transport failed after it opened,
 * then say why, unless the source was replaced (the old frame gets nothing).
 */
function closeFailedSubscription(
  context: RelayHandlerContext, windowId: string, subId: string, opened: object | undefined, error: unknown, current: () => boolean,
): void {
  const subKey = `${windowId}:${subId}`;
  if (opened && context.subscriptions.get(subKey) === opened) {
    context.subscriptions.delete(subKey);
    closeRelayBackends(context, windowId, subId, subKey);
  }
  if (!current()) return;
  context.hooks.sendToNapplet(windowId, { type: 'relay.closed', subId, reason: relayFailureReason(error, 'relay subscription failed') } as NappletMessage);
}

function deliverFromRuntimeBackends(
  context: RelayHandlerContext,
  subId: string,
  subKey: string,
  filters: NostrFilter[],
  isShellKind: boolean,
  deliver: (event: NostrEvent, relayHints?: string[]) => void,
  send: (response: NappletMessage) => void,
  isActive: () => boolean,
  relayUrls: readonly string[],
): void {
  const { hooks } = context;
  const cache = hooks.cache;

  if (cache?.isAvailable() && !isShellKind) {
    cache.query(filters)
      .then((cachedEvents) => {
        for (const event of cachedEvents) deliver(event);
      })
      .catch(() => {});
  }

  const pool = hooks.relayPool;
  if (!pool?.isAvailable() && !isShellKind) {
    send({ type: 'relay.eose', subId } as NappletMessage);
    return;
  }
  if (!pool?.isAvailable() || isShellKind) return;

  let eoseSent = false;
  const eoseFallbackTimer = setTimeout(() => {
    if (!eoseSent) {
      eoseSent = true;
      send({ type: 'relay.eose', subId } as NappletMessage);
    }
  }, 15_000);

  const subscription = pool.subscribeToRelays!([...relayUrls], filters, (item) => {
    if (!isActive()) return;
    if (item === 'EOSE') {
      clearTimeout(eoseFallbackTimer);
      if (!eoseSent) {
        eoseSent = true;
        send({ type: 'relay.eose', subId } as NappletMessage);
      }
      return;
    }
    const event = item as NostrEvent;
    deliver(event, [...relayUrls]);
    if (cache?.isAvailable() && !isShellKind) {
      try { cache.store(event); } catch { return; }
    }
  });

  pool.trackSubscription(subKey, () => {
    clearTimeout(eoseFallbackTimer);
    subscription.unsubscribe();
  });
  if (!isActive()) pool.untrackSubscription(subKey);
}

type RelayLifecycleContext = Pick<RelayHandlerContext, 'hooks' | 'subscriptions' | 'serviceRegistry'>;

function closeRelayBackends(context: RelayLifecycleContext, windowId: string, subId: string, subKey: string): void {
  const relay = context.serviceRegistry['relay'] ?? context.serviceRegistry['relay-pool'];
  const cache = !context.serviceRegistry['relay'] ? context.serviceRegistry['cache'] : undefined;
  for (const service of new Set([relay, cache])) {
    try { service?.handleMessage(windowId, { type: 'relay.close', subId } as NappletMessage, () => {}); }
    catch { /* Other backends still need cleanup; delivery is already invalidated. */ }
  }
  try { context.hooks.relayPool?.untrackSubscription(subKey); }
  catch { /* A failed adapter cleanup must not restore delivery or abort retirement. */ }
}

/** Retire ordinary subscriptions when the host revokes a window's relay authority. */
export function revokeRelaySubscriptions(context: RelayLifecycleContext, windowId: string): void {
  const entries = [...context.subscriptions].filter(([, entry]) => entry.windowId === windowId);
  // Invalidate every callback before invoking any host/backend code.
  for (const [key] of entries) context.subscriptions.delete(key);
  for (const [key] of entries) {
    const subId = key.slice(windowId.length + 1);
    closeRelayBackends(context, windowId, subId, key);
    context.hooks.sendToNapplet(windowId, { type: 'relay.closed', subId, reason: 'denied: relay:read' } as NappletMessage);
  }
}

function handleRelayClose(
  context: RelayHandlerState,
  windowId: string,
  msg: NappletMessage,
  m: RuntimeRelayMessage,
): void {
  const { hooks, subscriptions } = context;
  const subId = m.subId ?? '';
  if (!subId) return;
  const subKey = `${windowId}:${subId}`;
  subscriptions.delete(subKey);
  context.pendingPlans.delete(subKey);

  const relayService = relayServiceFrom(context);
  if (relayService) relayService.handleMessage(windowId, msg, () => {});
  hooks.relayPool?.untrackSubscription(subKey);
  hooks.sendToNapplet(windowId, { type: 'relay.closed', subId, message: '' } as NappletMessage);
}

function handleRelayPublish(
  context: RelayHandlerContext,
  windowId: string,
  m: RuntimeRelayMessage,
): void {
  const { hooks } = context;
  const eventTemplate = m.event;
  const id = m.id ?? '';
  if (!eventTemplate || typeof eventTemplate !== 'object') {
    sendRelayPublishResult(hooks, windowId, id, false, undefined, 'invalid event template');
    return;
  }

  const relayService = relayServiceFrom(context);
  const refuseLegacy = (): void => {
    if (relayService && !legacyRelayServiceWarnings.has(relayService)) {
      legacyRelayServiceWarnings.add(relayService);
      console.warn('FW-RELAY-SERVICE-LEGACY-001: relay service must implement planRelayOperation and executeRelayOperation; legacy service was denied (warns once per service instance).');
    } else if (!relayService && hooks.relayPool && !legacyRelayAdapterWarnings.has(hooks.relayPool)) {
      legacyRelayAdapterWarnings.add(hooks.relayPool);
      console.warn('FW-RELAY-ADAPTER-LEGACY-001: relay adapter must implement subscribeToRelays/publishToRelays; legacy adapter was denied (warns once per adapter instance).');
    }
    sendRelayPublishResult(hooks, windowId, id, false, undefined, 'relay operation requires explicit planned execution');
  };
  const run = (plan: RelayOperationPlan): void => publishWithPlan(context, windowId, id, eventTemplate, plan);
  if (relayService && isRelayPlanningServiceHandler(relayService)) {
    withRelayPlan(relayService, windowId, { type: 'relay.publish', id, event: eventTemplate } as NappletMessage, run,
      (error, deferred) => (deferred ? sendRelayPublishResult(hooks, windowId, id, false, undefined, relayPlanFailureReason(error)) : refuseLegacy()));
    return;
  }
  const pool = hooks.relayPool;
  if (relayService || !pool?.publishToRelays) {
    refuseLegacy();
    return;
  }
  run(Object.freeze({ operation: 'publish', relayUrls: Object.freeze([...new Set(pool.selectRelayTier([]))]), localOnly: false }));
}

/** Sign, authorize and publish once the destination plan is known. */
function publishWithPlan(
  context: RelayHandlerContext,
  windowId: string,
  id: string,
  eventTemplate: EventTemplate | NostrEvent,
  plan: RelayOperationPlan,
): void {
  const { hooks, replayDetector } = context;
  const signer = hooks.auth.getSigner(windowId);
  const signEvent = signer?.signEvent?.bind(signer);
  if (!signEvent) {
    sendRelayPublishResult(hooks, windowId, id, false, undefined, 'no signer configured');
    return;
  }

  void authorizeRelay(context, windowId, 'relay.publish', plan, async (signal): Promise<void> => {
    try {
      if (signal.aborted) return;
      const signed = await signEvent(eventTemplate);
      if (signal.aborted) return;
      if (!signed) {
        sendRelayPublishResult(hooks, windowId, id, false, undefined, 'signEvent returned no event');
        return;
      }
      const replayResult = replayDetector.reserve(signed);
      if (replayResult !== null) {
        sendRelayPublishResult(hooks, windowId, id, false, undefined, replayResult);
        return;
      }
      publishSignedRelayEvent(context, windowId, id, signed, plan, signal, (ok, error) => {
        if (ok) replayDetector.commit(signed.id);
        else replayDetector.release(signed.id);
        sendRelayPublishResult(hooks, windowId, id, ok, ok ? signed : undefined, error);
      });
    } catch (error) {
      sendRelayPublishResult(
        hooks,
        windowId,
        id,
        false,
        undefined,
        error instanceof Error && error.message ? error.message : 'event signing failed',
      );
    }
  }).catch((error: unknown) => sendRelayPublishResult(hooks, windowId, id, false, undefined, relayFailureReason(error, 'publish failed')));
}

function sendRelayPublishResult(
  hooks: RuntimeAdapter,
  windowId: string,
  id: string,
  ok: boolean,
  event?: NostrEvent,
  error?: string,
): void {
  const result = ok && event
    ? { type: 'relay.publish.result', id, ok: true, event, eventId: event.id }
    : { type: 'relay.publish.result', id, ok: false, error: error ?? 'publish failed' };
  hooks.sendToNapplet(windowId, result as NappletMessage);
}

function publishSignedRelayEvent(
  context: RelayHandlerContext,
  windowId: string,
  id: string,
  signed: NostrEvent,
  plan: RelayOperationPlan,
  signal: ApprovalSignal,
  reply: (ok: boolean, error?: string) => void,
): void {
  const { eventBuffer, hooks } = context;
  const candidate = relayServiceFrom(context);
  const relayService = candidate && isRelayPlanningServiceHandler(candidate) ? candidate : undefined;
  let settled = false;
  const settle = (ok: boolean, error?: string): void => {
    if (settled || signal.aborted) return;
    settled = true;
    // A registered relay service owns storage and fan-out of an accepted
    // publish: like a relay (NAP-RELAY), it echoes the event to every matching
    // subscription it holds, the publisher's own included, honoring each
    // subscription's relay scope. Re-delivering from the ring buffer would skip
    // the publisher, ignore scope, and duplicate every other window's copy, so
    // the buffer only fans out when the runtime itself coordinates the publish
    // through the adapter relay pool.
    if (ok && !relayService) {
      try { eventBuffer.bufferAndDeliver(signed, windowId); } catch { /* local delivery is best-effort */ }
    }
    reply(ok, error);
  };

  if (relayService) {
    const publishMessage = { type: 'relay.publish', id, event: signed } as NappletMessage;
    try {
      relayService.executeRelayOperation(windowId, publishMessage, plan, signal, (response: NappletMessage) => {
        if (
          response.type !== 'relay.publish.result'
          && response.type !== 'relay.publish.error'
        ) {
          return;
        }
        const result = response as NappletMessage & {
          ok?: boolean;
          accepted?: boolean;
          error?: string;
          message?: string;
        };
        const ok = response.type === 'relay.publish.result'
          && (result.ok ?? result.accepted ?? false);
        settle(ok, ok ? undefined : result.error ?? result.message ?? 'publish failed');
      });
    } catch (error) {
      settle(
        false,
        error instanceof Error && error.message ? error.message : 'relay service failed',
      );
    }
    return;
  }

  if (!hooks.relayPool?.isAvailable()) {
    settle(false, 'no relay pool available');
    return;
  }
  try {
    const publishResult = hooks.relayPool.publishToRelays?.(plan.relayUrls, signed);
    void Promise.resolve(publishResult).then(
      () => settle(true),
      (error: unknown) => settle(
        false,
        error instanceof Error && error.message ? error.message : 'publish failed',
      ),
    );
  } catch (error) {
    settle(
      false,
      error instanceof Error && error.message ? error.message : 'publish failed',
    );
  }
}

function handleRelayPublishEncrypted(
  context: RelayHandlerContext,
  windowId: string,
  msg: NappletMessage,
): void {
  const { hooks } = context;
  const id = (msg as RuntimeRelayMessage).id ?? '';
  const eventTemplate = (msg as RuntimeRelayMessage).event;
  const peMsg = msg as NappletMessage & { recipient?: string; encryption?: string };
  const recipient = peMsg.recipient ?? '';
  const encryption: unknown = peMsg.encryption ?? 'nip44';

  const replyPe = (ok: boolean, extra: Record<string, unknown> = {}) => {
    hooks.sendToNapplet(windowId, { type: 'relay.publishEncrypted.result', id, ok, ...extra } as NappletMessage);
  };

  if (!recipient) { replyPe(false, { error: 'missing recipient' }); return; }
  if (encryption !== 'nip44' && encryption !== 'nip04') {
    replyPe(false, { error: `unsupported encryption scheme: ${String(encryption)}` });
    return;
  }
  const peSigner = hooks.auth.getSigner(windowId);
  if (!peSigner) { replyPe(false, { error: 'no signer configured' }); return; }
  if (!eventTemplate || typeof eventTemplate !== 'object') {
    replyPe(false, { error: 'invalid event template' });
    return;
  }
  // NAP-RELAY #2 @ 9f30b350: "The shell MUST encrypt content and sign event
  // templates from `relay.publishEncrypted`". A signer without the requested
  // scheme fails closed before any consent prompt, plan or publish (#482).
  // "NIP-44 by default, NIP-04 as fallback" (API Surface) is read as naming
  // the alternative value, not as permission to downgrade silently: an
  // omitted `encryption` with a NIP-04-only signer still fails (spec gap).
  const scheme: 'nip04' | 'nip44' = encryption;
  if (typeof peSigner[scheme]?.encrypt !== 'function') {
    replyPe(false, { error: `encryption unavailable: ${scheme}` });
    return;
  }

  publishEncrypted(context, windowId, id, recipient, scheme, eventTemplate, peSigner, replyPe);
}

function publishEncrypted(
  context: RelayHandlerContext,
  windowId: string,
  id: string,
  recipient: string,
  encryption: 'nip04' | 'nip44',
  eventTemplate: EventTemplate,
  peSigner: Signer,
  replyPe: (ok: boolean, extra?: Record<string, unknown>) => void,
): void {
  const refuse = (): void => replyPe(false, { error: 'relay operation requires explicit planned execution' });
  const run = (plan: RelayOperationPlan): void => encryptAndPublish(context, windowId, id, recipient, encryption, eventTemplate, peSigner, replyPe, plan);
  const relayService = relayServiceFrom(context);
  if (relayService && isRelayPlanningServiceHandler(relayService)) {
    withRelayPlan(relayService, windowId,
      { type: 'relay.publishEncrypted', id, event: eventTemplate, recipient, encryption } as NappletMessage, run,
      (error, deferred) => (deferred ? replyPe(false, { error: relayPlanFailureReason(error) }) : refuse()));
    return;
  }
  const pool = context.hooks.relayPool;
  if (relayService || !pool?.publishToRelays) {
    refuse();
    return;
  }
  run(Object.freeze({ operation: 'publishEncrypted', relayUrls: Object.freeze([...new Set(pool.selectRelayTier([]))]), localOnly: false }));
}

/** Encrypt, sign, authorize and publish once the destination plan is known. */
function encryptAndPublish(
  context: RelayHandlerContext,
  windowId: string,
  id: string,
  recipient: string,
  encryption: 'nip04' | 'nip44',
  eventTemplate: EventTemplate,
  peSigner: Signer,
  replyPe: (ok: boolean, extra?: Record<string, unknown>) => void,
  plan: RelayOperationPlan,
): void {
  void authorizeRelay(context, windowId, 'relay.publishEncrypted', plan, async (signal): Promise<void> => {
    try {
      if (signal.aborted) return;
      const plaintext = String((eventTemplate as { content?: unknown }).content ?? '');
      const ciphertext: unknown = await peSigner[encryption]?.encrypt(recipient, plaintext);
      if (signal.aborted) return;
      // Never sign or publish content the signer did not actually encrypt.
      if (typeof ciphertext !== 'string' || ciphertext === '' || ciphertext === plaintext) {
        replyPe(false, { error: 'encryption failed' });
        return;
      }
      const eventWithCiphertext = { ...eventTemplate, content: ciphertext };
      const signed = await peSigner.signEvent?.(eventWithCiphertext);
      if (signal.aborted) return;
      if (!signed) { replyPe(false, { error: 'signEvent returned null' }); return; }

      publishSignedRelayEvent(context, windowId, id, signed, plan, signal, (ok, error) => {
        replyPe(ok, ok
          ? { event: signed, eventId: signed.id }
          : { error: error ?? 'publish failed' });
      });
    } catch (err) {
      replyPe(false, { error: (err as Error)?.message ?? 'encryption failed' });
    }
  }).catch((error: unknown) => replyPe(false, { error: relayFailureReason(error, 'publish failed') }));
}

function handleRelayQuery(context: RelayHandlerContext, windowId: string, input: RuntimeRelayMessage): void {
  const source = context.getSource(windowId);
  const id = typeof input.id === 'string' ? input.id : '';
  const current = (): boolean => !!source && context.getSource(windowId) === source;
  let replied = false;
  const respond = (result: { events: RelayEventResult[] } | { error: string }): void => {
    if (replied || !current()) return;
    replied = true;
    const response = { type: 'relay.query.result', id, ...result };
    context.hooks.sendToNapplet(windowId, response);
  };
  const message = snapshotApprovalEnvelope(input) as RuntimeRelayMessage | undefined;
  if (!message || (message.filters !== undefined && !Array.isArray(message.filters))) {
    respond({ error: 'invalid relay query' });
    return;
  }
  const filters = message.filters ?? [];
  const candidate = relayServiceFrom(context);
  if (!isShellKindQuery(filters) && isRelayPlanningServiceHandler(candidate)
    && typeof candidate.planRelayOperationAsync === 'function') {
    withRelayPlan(candidate, windowId, message, (planned) => {
      if (!current()) return;
      let plan: RelayOperationPlan;
      try { plan = snapshotRelayPlan({ ...planned, operation: 'query' }); }
      catch (error) {
        respond({ error: error instanceof Error ? error.message : 'invalid relay destination' });
        return;
      }
      runRelayQuery(context, windowId, message, plan, candidate, current, respond);
    }, (error) => respond({ error: relayPlanFailureReason(error) }));
    return;
  }
  let service = candidate;
  let plan: RelayOperationPlan;
  try {
    if (isShellKindQuery(filters)) {
      service = undefined;
      plan = { operation: 'query', relayUrls: [], localOnly: true };
    } else if (service) {
      if (!isRelayPlanningServiceHandler(service)) {
        if (!legacyRelayServiceWarnings.has(service)) {
          legacyRelayServiceWarnings.add(service);
          console.warn('FW-RELAY-SERVICE-LEGACY-001: relay service must implement planRelayOperation and executeRelayOperation; legacy service was denied (warns once per service instance).');
        }
        throw new Error('relay service requires explicit planned execution');
      }
      plan = service.planRelayOperation(windowId, message);
    } else {
      const pool = context.hooks.relayPool;
      if (pool?.isAvailable() && !pool.subscribeToRelays) {
        if (!legacyRelayAdapterWarnings.has(pool)) {
          legacyRelayAdapterWarnings.add(pool);
          console.warn('FW-RELAY-ADAPTER-LEGACY-001: relay adapter must implement subscribeToRelays/publishToRelays; legacy adapter was denied (warns once per adapter instance).');
        }
        throw new Error('relay adapter requires explicit planned execution');
      }
      // The query relay hint is retained as a bounded Kehto extension; the
      // NAP-RELAY query wire only specifies filters. It never grants authority.
      const relayUrls = !pool?.isAvailable() ? []
        : typeof message.relay === 'string' && message.relay.length > 0
          ? [message.relay] : pool.selectRelayTier(filters);
      plan = { operation: 'query', relayUrls, localOnly: !pool?.isAvailable() };
    }
    plan = snapshotRelayPlan({ ...plan, operation: 'query' });
  } catch (error) {
    respond({ error: error instanceof Error ? error.message : 'invalid relay destination' });
    return;
  }
  runRelayQuery(context, windowId, message, plan, isRelayPlanningServiceHandler(service) ? service : undefined, current, respond);
}

/** Authorize one planned query and collect its results. */
function runRelayQuery(
  context: RelayHandlerContext, windowId: string, message: RuntimeRelayMessage, plan: RelayOperationPlan,
  plannedService: RelayPlanningServiceHandler | undefined, current: () => boolean,
  respond: (result: { events: RelayEventResult[] } | { error: string }) => void,
): void {
  void authorizeRelay(context, windowId, 'relay.query', plan, (signal) =>
    collectRelayQuery(context, windowId, message, plan, plannedService, signal, current, respond), message.relay,
  ).catch((error: unknown) => respond({ error: relayFailureReason(error, 'relay query failed') }));
}

/** Keep the one query authorization alive until all reads finish or abort. */
function collectRelayQuery(
  context: RelayHandlerContext, windowId: string, message: RuntimeRelayMessage,
  plan: RelayOperationPlan, service: ReturnType<typeof relayServiceFrom>, signal: ApprovalSignal,
  current: () => boolean, respond: (result: { events: RelayEventResult[] } | { error: string }) => void,
): Promise<void> {
  const filters = message.filters ?? [];
  const events: RelayEventResult[] = [];
  const seen = new Set<string>();
  const active = (): boolean => !signal.aborted && current() && context.canReadRelay(windowId);
  const collect = (result: RelayEventResult): void => {
    if (!active() || seen.has(result.event.id)) return;
    seen.add(result.event.id);
    events.push(result);
  };
  for (const event of context.eventBuffer.getBufferedEvents()) {
    if (matchesAnyFilter(event, filters)) collect(createRelayEventResult(event));
  }
  if (isShellKindQuery(filters)) {
    if (active()) respond({ events });
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const subId = `__query__:${message.id ?? ''}:${context.hooks.crypto.randomUUID()}`;
    const cacheService = service && !context.serviceRegistry['relay'] ? context.serviceRegistry['cache'] : undefined;
    const cache = !service && context.hooks.cache?.isAvailable() ? context.hooks.cache : undefined;
    let remaining = 1 + (cacheService || cache ? 1 : 0);
    let settled = false;
    let subscription: { unsubscribe(): void } | undefined;
    let timer: unknown;
    const close = (): void => {
      const closeMessage = { type: 'relay.close', subId } as NappletMessage;
      for (const backend of new Set([service, cacheService])) {
        try { backend?.handleMessage(windowId, closeMessage, () => {}); }
        catch { /* Every backend must still get its cleanup. */ }
      }
      try { subscription?.unsubscribe(); } catch { /* Transport cleanup cannot prevent settlement. */ }
    };
    const finish = (error?: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      try { close(); } finally {
        if (error) respond({ error });
        else if (active()) respond({ events });
        resolve();
      }
    };
    const abort = (): void => finish('relay authorization cancelled');
    const completed = (): void => { if (--remaining === 0) finish(); };
    const collector = (): ((response: NappletMessage) => void) => {
      let ended = false;
      return (response) => {
        if (settled || ended || !active()) return;
        const result = relayEventResultFromCarrier(response as RuntimeRelayMessage);
        if (response.type === 'relay.event' && result) collect(result);
        else if (response.type === 'relay.eose' || response.type === 'relay.closed') {
          ended = true;
          if (response.type === 'relay.closed') finish('relay query closed');
          else completed();
        }
      };
    };
    signal.addEventListener('abort', abort, { once: true });
    if (!active()) { abort(); return; }
    timer = setTimeout(() => finish(), 15_000);
    try {
      if (isRelayPlanningServiceHandler(service)) {
        const subscribe = { ...message, type: 'relay.subscribe', subId, filters } as NappletMessage;
        service.executeRelayOperation(windowId, subscribe, plan, signal, collector());
        if (!settled) cacheService?.handleMessage(windowId, subscribe, collector());
      } else {
        if (cache) void cache.query(filters).then((cached) => {
          if (!settled) for (const event of cached) collect(createRelayEventResult(event));
        }).catch(() => {}).finally(completed);
        const pool = context.hooks.relayPool;
        if (!pool?.isAvailable()) { completed(); return; }
        const receive = collector();
        subscription = pool.subscribeToRelays!([...plan.relayUrls], filters, (item) => {
          if (settled || !active()) return;
          receive(item === 'EOSE' ? { type: 'relay.eose' } : {
            type: 'relay.event', result: createRelayEventResultWithHints(item, [...plan.relayUrls]),
          } as NappletMessage);
          if (item !== 'EOSE') { try { cache?.store(item); } catch { /* Cache writes are best-effort. */ } }
        });
        if (settled) subscription.unsubscribe();
      }
    } catch { finish('relay query failed'); }
  });
}

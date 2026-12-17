/**
 * Relay query collection for the runtime relay handler: authorize one planned
 * `relay.query`, collect buffered, cached and relay results until EOSE, and
 * answer once (NAP-RELAY napplet/naps#2 @ 9f30b35).
 *
 * @module
 */

import type { NappletMessage } from '@napplet/core';

import { matchesAnyFilter } from './event-buffer.js';
import { authorizeRelay } from './relay-authorization.js';
import { relayFailureReason } from './relay-failure.js';
import { isShellKindQuery, relayServiceFrom, type RelayHandlerContext, type RuntimeRelayMessage } from './relay-handler.js';
import {
  createRelayEventResult,
  createRelayEventResultWithHints,
  relayEventResultFromCarrier,
  type RelayEventResult,
} from './relay-result.js';
import { isRelayPlanningServiceHandler, type RelayOperationPlan, type RelayPlanningServiceHandler } from './service-types.js';
import type { ApprovalSignal } from './approval-coordinator.js';

declare function setTimeout(callback: () => void, ms: number): unknown;
declare function clearTimeout(id: unknown): void;

/** Authorize one planned query and collect its results. */
export function runRelayQuery(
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

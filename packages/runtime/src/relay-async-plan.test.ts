/**
 * Asynchronous relay planning (kehto/web#568 phase 2): a relay service in
 * another thread answers `planRelayOperationAsync`. NAP-RELAY napplet/naps#2 @
 * 9f30b35: every request gets a result or lifecycle message, and a failed
 * planner is a transport condition, never a denial.
 */
import { describe, expect, it } from 'vitest';
import type { NappletMessage } from '@napplet/core';

import { createRuntime } from './runtime.js';
import { createMockRuntimeAdapter, createNip5dSessionEntry } from './test-utils.js';
import { RELAY_SERVICE_UNAVAILABLE } from './relay-failure.js';
import type { RelayOperationPlan, RelayPlanningServiceHandler } from './service-types.js';
import type { Signer } from './types.js';

declare function setTimeout(callback: () => void, ms: number): unknown;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise<void>((resolve) => { setTimeout(() => resolve(), 0); });
};

type Wire = NappletMessage & { subId?: string; id?: string; filters?: unknown; event?: { id: string } };
type Pending = { message: NappletMessage; resolve: (plan: RelayOperationPlan) => void; reject: (error: Error) => void };

function asyncRelay() {
  const plans: Pending[] = [];
  const executed: NappletMessage[] = [];
  const closed: string[] = [];
  const service: RelayPlanningServiceHandler = {
    descriptor: { name: 'relay', version: '1.0.0' },
    planRelayOperation() { throw new Error('[KEHTO_RELAY_PLAN_ASYNC] planned in another thread'); },
    planRelayOperationAsync(_windowId, message) {
      return new Promise((resolve, reject) => { plans.push({ message, resolve, reject }); });
    },
    executeRelayOperation(_windowId, message, _plan, _signal, send) {
      executed.push(message);
      const subId = (message as Wire).subId;
      if (message.type === 'relay.subscribe' && subId) send({ type: 'relay.eose', subId } as NappletMessage);
      if (message.type === 'relay.publish') {
        const { event, id } = message as Wire;
        send({ type: 'relay.publish.result', id, ok: true, event, eventId: event?.id } as NappletMessage);
      }
    },
    handleMessage(_windowId, message) {
      if (message.type === 'relay.close') closed.push((message as Wire).subId ?? '');
    },
  };
  return { service, plans, executed, closed };
}

function setup() {
  const relay = asyncRelay();
  const signer: Signer = { signEvent: async (template) => ({ ...(template as object), id: 'e'.repeat(64), pubkey: 'a'.repeat(64), sig: 's'.repeat(128) }) as never };
  const ctx = createMockRuntimeAdapter({ services: { relay: relay.service }, auth: { getUserPubkey: () => 'a'.repeat(64), getSigner: () => signer } });
  const runtime = createRuntime(ctx.hooks);
  runtime.sessionRegistry.register('w1', createNip5dSessionEntry('w1', 'napp-w1', 'd'.repeat(64)));
  const of = (type: string) => ctx.sent.filter(({ message }) => (message as NappletMessage).type === type).map(({ message }) => message as NappletMessage);
  return { ...relay, runtime, of };
}

const local: RelayOperationPlan = Object.freeze({ operation: 'subscribe', relayUrls: Object.freeze([]), localOnly: true });

describe('relay service with an asynchronous planner', () => {
  it('waits for the plan, then authorizes and executes the subscribe', async () => {
    const { runtime, plans, executed, of } = setup();
    runtime.handleMessage('w1', { type: 'relay.subscribe', subId: 's1', filters: [{ kinds: [1] }] } as NappletMessage);
    expect(executed).toEqual([]);
    plans[0].resolve(local);
    await flush();
    expect(executed.map((m) => m.type)).toEqual(['relay.subscribe']);
    expect(of('relay.eose')).toEqual([{ type: 'relay.eose', subId: 's1' }]);
  });

  it('a relay.close that overtakes the plan cancels the subscribe', async () => {
    const { runtime, plans, executed, of } = setup();
    runtime.handleMessage('w1', { type: 'relay.subscribe', subId: 's1', filters: [{ kinds: [1] }] } as NappletMessage);
    runtime.handleMessage('w1', { type: 'relay.close', subId: 's1' } as NappletMessage);
    plans[0].resolve(local);
    await flush();
    expect(executed).toEqual([]);
    expect(of('relay.closed')).toEqual([{ type: 'relay.closed', subId: 's1', message: '' }]);
  });

  it('a newer subscribe with the same subId supersedes the pending one', async () => {
    const { runtime, plans, executed } = setup();
    runtime.handleMessage('w1', { type: 'relay.subscribe', subId: 's1', filters: [{ kinds: [1] }] } as NappletMessage);
    runtime.handleMessage('w1', { type: 'relay.subscribe', subId: 's1', filters: [{ kinds: [7] }] } as NappletMessage);
    plans[1].resolve(local);
    plans[0].resolve(local);
    await flush();
    expect(executed).toHaveLength(1);
    expect((executed[0] as Wire).filters).toEqual([{ kinds: [7] }]);
  });

  it('a destroyed window gets nothing when its plan settles', async () => {
    const { runtime, plans, executed, of } = setup();
    runtime.handleMessage('w1', { type: 'relay.subscribe', subId: 's1', filters: [{ kinds: [1] }] } as NappletMessage);
    runtime.destroyWindow('w1');
    runtime.sessionRegistry.unregister('w1');
    plans[0].reject(new Error('link closed'));
    await flush();
    expect(executed).toEqual([]);
    expect(of('relay.closed')).toEqual([]);
  });

  it('reports a failed planner as relay service unavailable, never as a denial', async () => {
    const { runtime, plans, of } = setup();
    runtime.handleMessage('w1', { type: 'relay.subscribe', subId: 's1', filters: [{ kinds: [1] }] } as NappletMessage);
    runtime.handleMessage('w1', { type: 'relay.publish', id: 'p1', event: { kind: 1, content: 'x', tags: [], created_at: Math.floor(Date.now() / 1000) } } as NappletMessage);
    runtime.handleMessage('w1', { type: 'relay.query', id: 'q1', filters: [{ kinds: [1] }] } as NappletMessage);
    for (const pending of plans) pending.reject(new Error('relay service worker failed'));
    await flush();
    expect(of('relay.closed')).toEqual([{ type: 'relay.closed', subId: 's1', reason: RELAY_SERVICE_UNAVAILABLE }]);
    expect(of('relay.publish.result')).toEqual([{ type: 'relay.publish.result', id: 'p1', ok: false, error: RELAY_SERVICE_UNAVAILABLE }]);
    expect(of('relay.query.result')).toEqual([{ type: 'relay.query.result', id: 'q1', error: RELAY_SERVICE_UNAVAILABLE }]);
    for (const reply of [...of('relay.closed'), ...of('relay.publish.result'), ...of('relay.query.result')]) {
      expect(JSON.stringify(reply)).not.toMatch(/denied/);
    }
  });

  it('keeps a planner-reported invalid destination as that reason', async () => {
    const { runtime, plans, of } = setup();
    runtime.handleMessage('w1', { type: 'relay.subscribe', subId: 's1', filters: [{ kinds: [1] }] } as NappletMessage);
    plans[0].reject(new Error('invalid relay destination'));
    await flush();
    expect(of('relay.closed')).toEqual([{ type: 'relay.closed', subId: 's1', reason: 'invalid relay destination' }]);
  });

  it('publishes once the plan arrives', async () => {
    const { runtime, plans, executed, of } = setup();
    runtime.handleMessage('w1', { type: 'relay.publish', id: 'p1', event: { kind: 1, content: 'x', tags: [], created_at: Math.floor(Date.now() / 1000) } } as NappletMessage);
    plans[0].resolve(Object.freeze({ operation: 'publish', relayUrls: Object.freeze([]), localOnly: true }));
    await flush();
    expect(executed.map((m) => m.type)).toEqual(['relay.publish']);
    expect(of('relay.publish.result')[0]).toMatchObject({ id: 'p1', ok: true });
  });
});

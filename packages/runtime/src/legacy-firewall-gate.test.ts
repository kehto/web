import { createLegacyRuntime } from './legacy-test-utils.js';
import { createFirewallState } from '@kehto/rate-limit/legacy';
import { expect, it, vi } from 'vitest';
import { createDenialResponse } from './legacy-firewall-gate.js';
import { createRuntime } from './runtime.js';
import { createMockRuntimeAdapter, createNip5dSessionEntry } from './test-utils.js';
import type { ApprovalCancellation } from './approval-coordinator.js';

declare const console: { warn(message: string): void };
declare const AbortController: { new(): ApprovalCancellation };
declare function setTimeout(callback: () => void, ms: number): unknown;
declare function clearTimeout(timer: unknown): void;

it('warns once when the legacy gate is used and keeps configured ingress quiet', () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const legacy = createLegacyRuntime(createMockRuntimeAdapter().hooks);
    legacy.sessionRegistry.register('legacy', createNip5dSessionEntry('legacy', 'app', 'a'.repeat(64)));
    legacy.handleMessage('legacy', { type: 'theme.get', id: 'one' });
    legacy.handleMessage('legacy', { type: 'theme.get', id: 'two' });
    expect(warning).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('FW-RUNTIME-LEGACY-GATE-001'));
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('RuntimeAdapter.permissions'));
    legacy.destroy();

    warning.mockClear();
    const configured = createRuntime(createMockRuntimeAdapter({ permissions: {
      prompt: async () => ({ effect: 'deny', lifetime: 'once' }),
      now: () => 0,
      createCancellation: () => new AbortController(),
      schedule: (callback, delay) => { const timer = setTimeout(callback, delay); return () => clearTimeout(timer); },
    } }).hooks);
    configured.sessionRegistry.register('configured', createNip5dSessionEntry('configured', 'app', 'a'.repeat(64)));
    configured.handleMessage('configured', { type: 'theme.get', id: 'three' });
    expect(warning).not.toHaveBeenCalled();
    configured.destroy();
  } finally {
    warning.mockRestore();
  }
});

it('shapes a legacy gate LLM denial as the NAP-LLM unsupported result', () => {
  expect(createDenialResponse({ type: 'llm.generate', id: 'g1' } as never, 'firewall: blocked')).toMatchObject({
    type: 'llm.generate.result', id: 'g1', error: { code: 'unsupported' },
  });
});

it('warns once and never loads an ignored legacy adapter alongside scoped permissions', () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const legacyFirewall = createFirewallState();
  const load = vi.spyOn(legacyFirewall, 'load');
  const persist = vi.spyOn(legacyFirewall, 'persist');
  const runtime = createRuntime(createMockRuntimeAdapter({ legacyFirewall, permissions: {
    prompt: async () => ({ effect: 'deny', lifetime: 'once' }), now: () => 0,
    createCancellation: () => new AbortController(),
    schedule: (callback, delay) => { const timer = setTimeout(callback, delay); return () => clearTimeout(timer); },
  } }).hooks);
  runtime.destroy();
  expect(load).not.toHaveBeenCalled();
  expect(persist).not.toHaveBeenCalled();
  expect(warning).toHaveBeenCalledTimes(1);
  expect(warning).toHaveBeenCalledWith(expect.stringContaining('FW-RUNTIME-LEGACY-IGNORED-001'));
  expect(warning).toHaveBeenCalledWith(expect.stringContaining('permissions.rateLimiter'));
  warning.mockRestore();
});

it('never drops established INC channel traffic at the legacy gate (#547)', () => {
  // NAP-INC 005a70f Channel management: auth-on-open, no per-message re-authorization, no silent drop.
  const ctx = createMockRuntimeAdapter();
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const evaluate = vi.fn((observation: { opClass: string }) => ({
    decision: observation.opClass.startsWith('inc.channel.') && observation.opClass !== 'inc.channel.open' ? 'reject' as const : 'pass' as const,
    action: 'block' as const, ruleId: 'test', reason: 'blocked',
  }));
  ctx.hooks.legacyFirewall = { evaluate, resetInitBudget: () => {}, setPolicy: () => {}, persist: () => {}, load: () => {} };
  const runtime = createRuntime(ctx.hooks);
  try {
    runtime.sessionRegistry.register('a', createNip5dSessionEntry('a', 'app-a', 'a'.repeat(64)));
    runtime.sessionRegistry.register('b', createNip5dSessionEntry('b', 'app-b', 'b'.repeat(64)));
    runtime.handleMessage('a', { type: 'inc.channel.open', id: 'open', target: runtime.getIncEndpointId('b') });
    const opened = ctx.sent.find(({ message }) => !Array.isArray(message) && message.type === 'inc.channel.open.result')?.message as unknown as { channelId: string };
    ctx.sent.length = 0;
    runtime.handleMessage('a', { type: 'inc.channel.emit', channelId: opened.channelId, payload: 1 });
    runtime.handleMessage('a', { type: 'inc.channel.broadcast', payload: 2 });
    expect(ctx.sent.map(({ windowId, message }) => [windowId, (message as { type: string }).type, (message as { payload?: unknown }).payload]))
      .toEqual([['b', 'inc.channel.event', 1], ['b', 'inc.channel.event', 2]]);
    expect(evaluate.mock.calls.map(([observation]) => observation.opClass)).not.toContain('inc.channel.emit');
    expect(evaluate.mock.calls.map(([observation]) => observation.opClass)).not.toContain('inc.channel.broadcast');
  } finally {
    runtime.destroy();
    warning.mockRestore();
  }
});

import { describe, expect, it, vi } from 'vitest';
import type { NappletMessage } from '@napplet/core';
import { createRuntime } from './runtime.js';
import { createMockRuntimeAdapter, createNip5dSessionEntry } from './test-utils.js';
import type { ApprovalAnswer, ApprovalCancellation } from './approval-coordinator.js';
import type { PermissionRequirement } from '@kehto/firewall';
import type { ServiceHandler, ServiceRuntimeContext } from './types.js';

declare const AbortController: { new(): ApprovalCancellation };
declare function setTimeout(callback: () => void, ms: number): unknown;
declare function clearTimeout(handle: unknown): void;

// Kehto spec-gap policy for experimental x- domains (napplet/naps master 43cb3a4
// has no x- convention): under the scoped permission runtime an x- request is
// approved as an interface requirement on its own domain, and an x- handler's
// authorizeOperation stays inside the windows and domain its context can see.

async function flush() { await new Promise<void>((resolve) => setTimeout(resolve, 0)); }

const requirement = (domain: string): PermissionRequirement =>
  ({ category: 'interface', domain, operation: 'access', scope: { kind: 'exact', value: domain } });

function fixture(granted: (windowId: string, domain: string) => boolean = (_w, domain) => domain === 'x-echo') {
  let context: ServiceRuntimeContext | undefined;
  const echo: ServiceHandler = {
    descriptor: { name: 'x-echo', version: '1' },
    messageCapabilities: { 'x-echo.say': 'x-echo:send' },
    onRegistered(c) { context = c; },
    handleMessage: vi.fn((_w, m, send) => send({ type: 'x-echo.say.result', id: (m as { id?: string }).id } as NappletMessage)),
  };
  const prompt = vi.fn(async (): Promise<ApprovalAnswer> => ({ effect: 'allow', lifetime: 'session' }));
  const adapter = createMockRuntimeAdapter({ services: { 'x-echo': echo }, isDomainAllowed: granted,
    permissions: { prompt, now: () => 0, createCancellation: () => new AbortController(),
      schedule: (callback, delay) => { const timer = setTimeout(callback, delay); return () => clearTimeout(timer); } },
  });
  const runtime = createRuntime(adapter.hooks);
  runtime.sessionRegistry.register('window', { ...createNip5dSessionEntry('window', 'app', 'a'.repeat(64)),
    permissionPrincipal: { kind: 'development' as const, target: 'http://localhost:5173', artifactHash: 'a'.repeat(64) } });
  return { runtime, echo, prompt, context: () => context!, ...adapter };
}

describe('x- extensions under the scoped permission runtime', () => {
  it('approves an x- request as an interface requirement on its own domain', async () => {
    const f = fixture();
    f.runtime.handleMessage('window', { type: 'x-echo.say', id: 'r1' });
    await flush();
    expect(f.prompt).toHaveBeenCalledTimes(1);
    expect(f.echo.handleMessage).toHaveBeenCalledTimes(1);
    expect(f.sent).toEqual([{ windowId: 'window', message: { type: 'x-echo.say.result', id: 'r1' } }]);
  });

  it('lets an x- handler authorize only its own domain on windows granted to it', async () => {
    const f = fixture();
    const execute = vi.fn(() => 'ran');
    const context = f.context();
    expect(context.authorizeOperation).toBeTypeOf('function');
    await expect(context.authorizeOperation!('window', 'x-echo.work', [requirement('x-echo')], execute))
      .resolves.toEqual({ status: 'executed', value: 'ran' });
    await expect(context.authorizeOperation!('window', 'theme.get', [requirement('theme')], execute))
      .resolves.toEqual({ status: 'denied' });
    await expect(context.authorizeOperation!('window', 'x-echo.mixed', [requirement('x-echo'), requirement('relay')], execute))
      .resolves.toEqual({ status: 'denied' });
    await expect(context.authorizeOperation!('nobody', 'x-echo.work', [requirement('x-echo')], execute))
      .resolves.toEqual({ status: 'denied' });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('denies authorizeOperation on a window that is not granted the x- domain', async () => {
    const f = fixture(() => false);
    const execute = vi.fn();
    await expect(f.context().authorizeOperation!('window', 'x-echo.work', [requirement('x-echo')], execute))
      .resolves.toEqual({ status: 'denied' });
    expect(execute).not.toHaveBeenCalled();
    expect(f.prompt).not.toHaveBeenCalled();
  });
});

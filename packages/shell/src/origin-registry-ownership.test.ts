import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchesPortBinding, originRegistry } from './origin-registry.js';

const identity = { dTag: 'registry-napp', aggregateHash: 'a'.repeat(64) };

function makeWindow(): Window {
  return { postMessage: vi.fn() } as unknown as Window;
}

describe('origin registry ownership', () => {
  beforeEach(() => originRegistry.clear());
  afterEach(() => originRegistry.clear());

  it('keeps one owner when identity accessors register a same-id replacement', () => {
    const current = makeWindow();
    const nested = makeWindow();
    const { port1, port2 } = new MessageChannel();
    const close = vi.spyOn(port2, 'close');
    try {
      originRegistry.register(current, 'shared', {
        get dTag() {
          originRegistry.register(current, 'temporary', identity);
          originRegistry.register(nested, 'shared', identity);
          expect(originRegistry.bindPort('shared', port2)).toBe(true);
          return identity.dTag;
        },
        aggregateHash: identity.aggregateHash,
      });

      expect(originRegistry.getAllWindowIds()).toEqual(['shared']);
      expect(originRegistry.getIframeWindow('shared')).toBe(current);
      expect(originRegistry.getPort('shared')).toBeUndefined();
      expect(originRegistry.getWindowId(nested)).toBeUndefined();
      expect(close).toHaveBeenCalledOnce();
    } finally {
      close.mockRestore();
      port1.close();
      port2.close();
    }
  });

  it('preserves a source claimed while resolving its permission principal', () => {
    const frame = makeWindow();
    const { port1, port2 } = new MessageChannel();
    try {
      expect(() => originRegistry.register(frame, 'replacement', {
        dTag: identity.dTag,
        aggregateHash: identity.aggregateHash,
        get permissionPrincipal() {
          originRegistry.register(frame, 'original', identity);
          expect(originRegistry.bindPort('original', port2)).toBe(true);
          return { kind: 'verified' as const, manifestKey: 'catalog:napp', artifactHash: 'b'.repeat(64) };
        },
      })).toThrow(/fresh iframe/);

      expect(originRegistry.getWindowId(frame)).toBe('original');
      expect(originRegistry.getPort('original')).toBe(port2);
    } finally {
      port1.close();
      port2.close();
    }
  });

  it('snapshots a development permission principal without its verified-only key', () => {
    const frame = makeWindow();
    const principal = { kind: 'development' as const, target: 'http://localhost:5173', artifactHash: 'c'.repeat(64) };
    originRegistry.register(frame, 'development', { ...identity, permissionPrincipal: principal });
    principal.target = 'http://localhost:5174';
    expect(originRegistry.getIdentity(frame)?.permissionPrincipal).toEqual({
      kind: 'development', target: 'http://localhost:5173', artifactHash: 'c'.repeat(64),
    });
  });

  it.each(['source', 'window id', 'generation', 'port'] as const)('rejects a mismatched %s in an exact port binding', (mismatch) => {
    const frame = makeWindow();
    const foreign = new MessageChannel();
    const channel = new MessageChannel();
    try {
      originRegistry.register(frame, 'registry-napp', identity);
      expect(originRegistry.bindPort('registry-napp', channel.port2)).toBe(true);
      const registrationId = originRegistry.getRegistrationId(frame)!;
      expect(matchesPortBinding(frame, 'registry-napp', registrationId, channel.port2)).toBe(true);
      const source = mismatch === 'source' ? makeWindow() : frame;
      const windowId = mismatch === 'window id' ? 'other' : 'registry-napp';
      const checkedRegistrationId = mismatch === 'generation' ? registrationId + 1 : registrationId;
      const port = mismatch === 'port' ? foreign.port1 : channel.port2;
      expect(matchesPortBinding(source, windowId, checkedRegistrationId, port)).toBe(false);
    } finally {
      channel.port1.close();
      channel.port2.close();
      foreign.port1.close();
      foreign.port2.close();
    }
  });
});

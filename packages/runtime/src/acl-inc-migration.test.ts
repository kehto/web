import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAclState } from './acl-state.js';
import type { AclPersistence } from './types.js';

declare const console: { warn(message: string): void };

// kehto/web#548: NAP-INC (napplet/naps master 377bf939) declares no dependency,
// so INC has its own capabilities. Persisted state written before that change
// carries relay-borrowed INC access and is migrated once on load.
const RELAY_READ = 1;
const RELAY_WRITE = 2;
const HASH = 'a'.repeat(64);

function persistence(data: string | null): AclPersistence & { data: string | null } {
  return { data, persist(next: string) { this.data = next; }, load() { return this.data; } };
}

function legacy(entries: Record<string, number>, policy: 'permissive' | 'restrictive' = 'restrictive'): string {
  return JSON.stringify({ defaultPolicy: policy, entries: Object.fromEntries(
    Object.entries(entries).map(([dTag, caps]) => [`${dTag}:${HASH}`, { caps, blocked: false, quota: 1024 }]),
  ) });
}

describe('INC capability migration (KEHTO_ACL_INC_CAPS_MIGRATED)', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  afterEach(() => warn.mockClear());

  it('copies relay grants into inc capabilities once and warns once with the replacement', () => {
    const store = persistence(legacy({ reader: RELAY_READ, writer: RELAY_WRITE, both: RELAY_READ | RELAY_WRITE, none: 0 }));
    const acl = createAclState(store, 'restrictive');
    acl.load();

    expect(acl.getEntry('', 'reader', HASH)?.capabilities).toEqual(['relay:read', 'inc:subscribe', 'inc:channel']);
    expect(acl.getEntry('', 'writer', HASH)?.capabilities).toEqual(['relay:write', 'inc:emit']);
    expect(acl.getEntry('', 'both', HASH)?.capabilities)
      .toEqual(['relay:read', 'relay:write', 'inc:emit', 'inc:subscribe', 'inc:channel']);
    expect(acl.getEntry('', 'none', HASH)?.capabilities).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/^KEHTO_ACL_INC_CAPS_MIGRATED: copied relay grants of 3 persisted ACL entries/);
    expect(warn.mock.calls[0]![0]).toContain('inc:emit/inc:subscribe/inc:channel');
    expect(warn.mock.calls[0]![0]).not.toContain('reader');
  });

  it('stamps the revision so a revoked INC capability is not re-granted on the next load', () => {
    const store = persistence(legacy({ reader: RELAY_READ }));
    const acl = createAclState(store, 'restrictive');
    acl.load();
    acl.revoke('', 'reader', HASH, 'inc:channel');
    expect(acl.persist()).toBe(true);
    expect(JSON.parse(store.data!).revision).toBe(1);
    warn.mockClear();

    const reloaded = createAclState(store, 'restrictive');
    reloaded.load();
    expect(reloaded.check('', 'reader', HASH, 'inc:channel')).toBe(false);
    expect(reloaded.check('', 'reader', HASH, 'inc:subscribe')).toBe(true);
    expect(reloaded.check('', 'reader', HASH, 'relay:read')).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('stays quiet for canonical state and for legacy state with nothing to migrate', () => {
    const fresh = persistence(null);
    const acl = createAclState(fresh, 'restrictive');
    acl.grant('', 'app', HASH, 'inc:emit');
    acl.persist();
    expect(JSON.parse(fresh.data!).revision).toBe(1);
    createAclState(fresh, 'restrictive').load();
    createAclState(persistence(legacy({ quiet: 0 })), 'restrictive').load();
    expect(warn).not.toHaveBeenCalled();
  });

  it('does not grant INC to a legacy permissive entry that had relay revoked', () => {
    const acl = createAclState(persistence(legacy({ offline: 4 }, 'permissive')), 'permissive');
    acl.load();
    expect(acl.check('', 'offline', HASH, 'inc:emit')).toBe(false);
    expect(acl.check('', 'offline', HASH, 'inc:subscribe')).toBe(false);
    expect(acl.check('', 'unknown', HASH, 'inc:channel')).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it('gives a fresh permissive principal every INC capability on its first mutation', () => {
    const acl = createAclState(persistence(null), 'permissive');
    acl.revoke('', 'app', HASH, 'relay:read');
    expect(acl.check('', 'app', HASH, 'inc:emit')).toBe(true);
    expect(acl.check('', 'app', HASH, 'inc:subscribe')).toBe(true);
    expect(acl.check('', 'app', HASH, 'inc:channel')).toBe(true);
  });
});

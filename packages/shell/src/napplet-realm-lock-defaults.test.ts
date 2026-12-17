import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { prepareNappletSrcdoc, REALM_LOCK_OPT_OUT_WARNING_ID, resolveNappletRealmLocks } from './index.js';
import { resetNappletRealmLockOptOutWarnings, warnNappletRealmLockOptOut } from './napplet-realm-lock-defaults.js';

const PLAIN = '<html><head></head><body><p>hi</p></body></html>';
const FRAME = '<html><body><iframe srcdoc="x"></iframe></body></html>';
const HINT = '<html><head><link rel="dns-prefetch" href="//leak.example"></head><body></body></html>';

describe('realm locks are on by default (KEHTO_REALM_LOCK_OPT_OUT)', () => {
  let warn: MockInstance<typeof console.warn>;
  beforeEach(() => {
    resetNappletRealmLockOptOutWarnings();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it('resolves an omitted flag to on and only an explicit false to off', () => {
    expect(resolveNappletRealmLocks(undefined)).toEqual({ nestedContextLock: true, resourceHintLock: true });
    expect(resolveNappletRealmLocks({})).toEqual({ nestedContextLock: true, resourceHintLock: true });
    expect(resolveNappletRealmLocks({ nestedContextLock: true, resourceHintLock: true }))
      .toEqual({ nestedContextLock: true, resourceHintLock: true });
    expect(resolveNappletRealmLocks({ resourceHintLock: false })).toEqual({ nestedContextLock: true, resourceHintLock: false });
    expect(resolveNappletRealmLocks({ nestedContextLock: false })).toEqual({ nestedContextLock: false, resourceHintLock: true });
  });

  it('prepares a locked document quietly when the host says nothing', () => {
    const srcdoc = prepareNappletSrcdoc(PLAIN, { domains: [] });
    expect(srcdoc).toContain("require-trusted-types-for 'script'; trusted-types default");
    expect(srcdoc).toContain('createPolicy');
    expect(warn).not.toHaveBeenCalled();
  });

  it('refuses static frame and hint markup by default, and lets it through only under the matching opt-out', () => {
    expect(() => prepareNappletSrcdoc(FRAME, { domains: [] })).toThrow(/nested browsing context/);
    expect(() => prepareNappletSrcdoc(HINT, { domains: [] })).toThrow(/dns-prefetch, preconnect or prerender/);
    expect(() => prepareNappletSrcdoc(FRAME, { domains: [], experimental: { resourceHintLock: false } }))
      .toThrow(/nested browsing context/);
    expect(prepareNappletSrcdoc(FRAME, { domains: [], experimental: { nestedContextLock: false } })).toContain('<iframe');
    expect(prepareNappletSrcdoc(HINT, { domains: [], experimental: { resourceHintLock: false } })).toContain('dns-prefetch');
  });

  it('warns with an actionable, identified message once per lock per page', () => {
    for (let index = 0; index < 3; index += 1) {
      prepareNappletSrcdoc(PLAIN, { domains: [], experimental: { nestedContextLock: false, resourceHintLock: false } });
    }
    const lines = warn.mock.calls.map(([line]: unknown[]) => String(line));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(new RegExp(`^\\[${REALM_LOCK_OPT_OUT_WARNING_ID}\\] SECURITY: experimental\\.nestedContextLock is turned off`));
    expect(lines[0]).toContain('NOT isolated');
    expect(lines[0]).toContain('Set experimental.nestedContextLock to true (or leave it out; Paja: --nested-context-lock on) to restore the default');
    expect(lines[0]).toContain('Warned once per lock per page');
    expect(lines[1]).toMatch(/experimental\.resourceHintLock is turned off/);
    expect(lines[1]).toContain('Set experimental.resourceHintLock to true');
  });

  it('warns only for the lock that was turned off', () => {
    const sink = vi.fn();
    warnNappletRealmLockOptOut({ nestedContextLock: true, resourceHintLock: false }, sink);
    warnNappletRealmLockOptOut({ nestedContextLock: true, resourceHintLock: true }, sink);
    expect(sink).toHaveBeenCalledTimes(1);
    expect(String(sink.mock.calls[0][0])).toContain('experimental.resourceHintLock');
  });

  it('never puts napplet markup into the warning', () => {
    prepareNappletSrcdoc('<html><body>secret-token-123</body></html>', { domains: [], experimental: { nestedContextLock: false } });
    expect(String(warn.mock.calls[0][0])).not.toContain('secret-token-123');
  });
});

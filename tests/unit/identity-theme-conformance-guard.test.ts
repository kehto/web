import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

describe('Phase 103 identity/theme active-surface guard', () => {
  it('keeps canonical runtime and service results with the complete fixed theme fallback', () => {
    const runtimeResults = source('packages/runtime/src/domain-results.ts');
    // Napplet ingress gating lives in message-handler.ts (split out of runtime.ts).
    const runtime = source('packages/runtime/src/message-handler.ts');
    const identityService = source('packages/services/src/identity-service.ts');
    const themeService = source('packages/services/src/theme-service.ts');

    expect(runtimeResults).toContain("'identity.getPublicKey': { pubkey: '' }");
    expect(runtimeResults).toContain("background: '#0a0a0a'");
    expect(runtimeResults).toContain("text: '#e0e0e0'");
    expect(runtimeResults).toContain("primary: '#7aa2f7'");
    expect(runtime).toContain('isIdentityOrThemeMessage(envelope) && !createCanonicalDomainResult(envelope)');
    expect(identityService).toContain("type: 'identity.getPublicKey.result'");
    expect(identityService).toContain("case 'identity.getPublicKey':");
    expect(themeService).toContain('function publishTheme(theme: Theme): ThemeChangedMessage');
    expect(themeService).toContain('currentTheme = normalizeTheme(theme);');
    expect(themeService).toContain('if (options.onBroadcast) {');
    expect(themeService).toContain('options.onBroadcast(envelope);');
    expect(themeService).not.toMatch(/type:\s*['"]theme\.[^'"]+\.error['"]/);
  });

  it('keeps identity/theme delivery session, domain, capability, and parent-source gated', () => {
    const bridge = source('packages/shell/src/shell-bridge.ts');
    const namespace = source('packages/shell/src/napplet-namespace.ts');
    const identityProxy = source('packages/shell/src/identity-proxy.ts');
    const themeProxy = source('packages/shell/src/theme-proxy.ts');
    const acl = source('packages/acl/src/resolve.ts');

    expect(bridge).toContain('function publishToEligibleNapplets(');
    expect(bridge).toContain("'identity:read'");
    expect(bridge).toContain("'theme:read'");
    expect(bridge).toContain('environment?.capabilities.domains.includes(domain)');
    expect(namespace).toContain('function makeProtectedIdentity(): Record<string, unknown>');
    expect(namespace).toContain('function makeProtectedTheme(): Record<string, unknown>');
    // NIP-5D port-bound identity (nostr-protocol/nips#2303): inbound NAP
    // messages are trusted only from the prelude's private hello port.
    expect(namespace).toContain('return event.currentTarget === port;');
    expect(namespace).not.toContain('event.source === target.parent');
    expect(namespace).toContain("getPublicKey: () => read('identity.getPublicKey', 'pubkey', '')");
    expect(namespace).not.toContain("type: 'theme.subscribe'");
    expect(namespace).not.toContain("type: 'theme.unsubscribe'");
    expect(identityProxy).not.toContain('win.postMessage(');
    expect(themeProxy).not.toContain('win.postMessage(');
    expect(identityProxy).toContain('use ShellBridge.publishIdentityChanged()');
    expect(themeProxy).toContain('use ShellBridge.publishTheme()');
    expect(bridge).not.toContain('ACL is enforced BY THE RECIPIENT');
    expect(bridge).not.toContain('Hosts should not self-filter');
    expect(acl).toContain("if (action === 'changed')");
    expect(acl).toContain("recipientCap: 'identity:read'");
    expect(acl).toContain("recipientCap: 'theme:read'");
  });

  it('keeps Paja on one ThemeService-to-bridge path without raw identity fanout', () => {
    const pajaTheme = source('packages/paja/src/theme-broadcast.ts');
    const pajaHost = source('packages/paja/src/browser-host.ts');

    expect(pajaTheme).toContain('attachedBridge.publishTheme(envelope.theme);');
    expect(pajaHost.match(/themeService\?\.publishTheme/g)).toHaveLength(1);
    expect(pajaHost).not.toContain('bridge.publishTheme');
    expect(pajaHost).not.toContain("type: 'identity.changed'");
  });

  it('keeps current developer guidance on the pinned policy and supported surfaces', () => {
    const policy = source('docs/policies/NIP-5D-CONFORMANCE.md');
    const runtime = source('packages/runtime/README.md');
    const services = source('packages/services/README.md');
    const shell = source('packages/shell/README.md');
    const pajaE2e = source('tests/e2e/paja-single-window.spec.ts');
    const guidance = [policy, runtime, services, shell].join('\n');

    expect(policy).toContain('5ac0490461ca6fec2f0d2e45b4835cf9bc08de24');
    expect(policy).toContain('fixed non-sensitive complete normal');
    expect(runtime).toContain('identity.getPublicKey.result');
    expect(services).toContain('stores that state before it');
    expect(shell).toContain('live authenticated source-bound session');
    expect(guidance).not.toContain('identity.getPublicKey.error');
    expect(guidance).not.toMatch(/theme\.(?:subscribe|unsubscribe)/);
    expect(pajaE2e).not.toContain('identity.getPublicKey.error');
  });
});

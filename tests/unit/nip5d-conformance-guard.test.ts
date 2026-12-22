import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { NappletMessage } from '@napplet/core';
import { createRuntime } from '@kehto/runtime';
import { createMockNapEnvironment } from '@kehto/mocks';
import { createMockRuntimeAdapter, createNip5dSessionEntry } from '../../packages/runtime/src/test-utils.js';
import { createDenialResponse } from '../../packages/runtime/src/legacy-firewall-gate.js';
import { PROBE_WINDOW, SERVICE_PROBES, probeService, serviceFactoryExports, settle, unknownTypesFor } from './unknown-type-probes.js';

const installedNapDist = 'packages/paja/node_modules/@napplet/nap/dist';
const installedCoreDist = 'packages/paja/node_modules/@napplet/core/dist/index.d.ts';

const relaySubscribeRoutingSurfaces = [
  {
    file: 'packages/runtime/src/relay-handler.ts',
    markers: ['relay?: string;', 'relayHint'],
  },
  {
    file: 'packages/services/src/relay-pool-service.ts',
    markers: ['relay?: unknown;', 'relayHint', 'planRelayOperation', 'executeRelayOperation'],
  },
  {
    file: 'packages/services/src/coordinated-relay.ts',
    markers: ['relay?: unknown;', 'relayHint'],
  },
  {
    file: 'packages/services/src/relay-pool-service.test.ts',
    markers: ['relay: \'wss://explicit.test\'', 'expect(selectRelayTier).not.toHaveBeenCalled()'],
  },
  {
    file: 'packages/services/src/coordinated-relay.test.ts',
    markers: ['relay: \'wss://explicit.test\'', 'expect(selectRelayTier).not.toHaveBeenCalled()'],
  },
  {
    file: 'packages/runtime/src/relay-authorization.ts',
    markers: ['relay hints require RuntimeAdapter.permissions', 'new URL(value)', 'snapshotRelayPlan'],
  },
  {
    // kehto/web#568 phase 2: a relay service in its own worker plans there, so the hint bypass holds.
    file: 'packages/shell/src/service-worker-core.ts',
    markers: ['service.planRelayOperation(message.windowId, message.message)', 'executeRelayOperation'],
  },
  {
    file: 'packages/shell/src/runtime-service-forward.ts',
    markers: ['planRelayOperationAsync', "t: 'plan'", "t: 'exec'"],
  },
  {
    file: 'packages/shell/src/service-placement.test.ts',
    markers: ["relay: 'wss://explicit.test'", 'expect(pool.selectRelayTier).not.toHaveBeenCalled()'],
  },
  {
    file: 'tests/unit/relay-hint-authority.test.ts',
    markers: ["'fallback', 'pool', 'coordinated'", 'origin revocation', 'replacement source'],
  },
] as const;

const resourceCanonicalWireSurfaces = [
  {
    file: 'packages/shell/src/napplet-namespace.ts',
    markers: ["type: 'resource.bytes'", "type: 'resource.bytesMany'", 'const decode = (value: unknown, mime: unknown): Blob'],
  },
  {
    file: 'packages/shell/src/types/internal-resource.ts',
    markers: ["from '@napplet/nap/resource/types'", 'urls: readonly string[]', 'blob: string'],
  },
  {
    file: 'packages/services/src/resource-service.ts',
    markers: ['encodeCanonicalBase64', 'windowId?: string;', 'authorizeNetwork,', 'urls?: readonly string[]'],
  },
  {
    file: 'packages/paja/src/browser-resource.ts',
    markers: ["'/__kehto/resource'", 'init.authorizeNetwork', "x-kehto-resource-redirect"],
  },
  {
    file: 'packages/paja/src/browser-resource.test.ts',
    markers: ['uses the local resource proxy for HTTP(S) requests', 're-authorizes each proxy redirect hop'],
  },
] as const;

const relayPublishRoutingSurfaces = [
  {
    file: 'packages/runtime/src/relay-handler.ts',
    markers: [
      'const signed = await signEvent(eventTemplate);',
      'replayDetector.reserve(signed)',
      'replayDetector.commit(signed.id)',
      'replayDetector.release(signed.id)',
      "{ type: 'relay.publish', id, event: signed }",
      "type: 'relay.publish.result', id, ok: true, event, eventId: event.id",
      'Promise.resolve(publishResult)',
    ],
  },
  {
    file: 'packages/services/src/relay-pool-service.ts',
    markers: ["publishEvent(relayMessage, 'relay.publish.result', send, plan, signal);", 'eventId: event.id'],
  },
  {
    file: 'packages/services/src/coordinated-relay.ts',
    markers: ['publishCoordinatedEvent(options, relayMessage, send, plan, signal);', 'eventId: event.id'],
  },
  {
    file: 'packages/paja/src/browser-relay-runtime.ts',
    markers: [
      'const attempt = await attemptPublish(relayUrls, event, signerContext);',
      'if (attempt.error) throw new Error(attempt.error);',
      'retainPublishedEvent(event, simulation.relay.mode);',
    ],
  },
  {
    file: 'packages/paja/src/browser-relay-policy.ts',
    markers: [
      'publishToScopedRelay: async',
      'await getPublishPool(windowId).publish([active.relayUrl], event);',
      '} catch {',
    ],
  },
  {
    file: 'packages/runtime/src/dispatch.test.ts',
    markers: ['shell-signs the template and returns the full signed event', 'accepted).toBeUndefined()'],
  },
  {
    file: 'packages/services/src/relay-pool-service.test.ts',
    markers: ['returns the canonical signed event after relay.publish succeeds', 'eventId: event.id'],
  },
  {
    file: 'packages/services/src/coordinated-relay.test.ts',
    markers: ['publishes, caches, and returns the canonical signed event result', 'eventId: event.id'],
  },
  {
    file: 'packages/paja/src/browser-relay-runtime.test.ts',
    markers: [
      'returns a canonical failure and retains nothing when confirmation is denied',
      'reports all-live-relay rejection without retaining service or outbox events',
    ],
  },
] as const;

const activeShellSurfaceFiles = [
  'packages/shell/src/napplet-namespace.ts',
  'packages/shell/src/napplet-namespace.test.ts',
  'packages/shell/src/shell-supports-conformance.test.ts',
  'packages/shell/README.md',
] as const;

const activeServiceGuidanceFiles = [
  'packages/services/README.md',
  'docs/packages/services.md',
  'skills/add-service/SKILL.md',
  'skills/integrate-shell/SKILL.md',
] as const;

const activeIntentContractFiles = [
  'packages/services/src/catalog-intent-resolver.ts',
  'packages/services/src/manifest-intent-catalog.ts',
  'packages/services/src/index.ts',
] as const;

const activeArchetypeMetadataFiles = [
  'packages/nip/src/5d/index.ts',
] as const;

const unsafeServiceGuidancePatterns = [
  { label: 'legacy audio factory', pattern: /\bcreateAudioService\s*\(/ },
  { label: 'legacy notification INC factory', pattern: /\bcreateNotificationService\s*\(/ },
  { label: 'legacy audio topic emission', pattern: /\b(?:emit|subscribe)\s*\(\s*['"]audio:/ },
  { label: 'legacy notification topic emission', pattern: /\b(?:emit|subscribe)\s*\(\s*['"]notifications:/ },
  { label: 'service registration from a colon topic', pattern: /registerService\(\s*['"][^'"]+:[^'"]*['"]/ },
  { label: 'INC topic-prefix service handling', pattern: /topic\?\.startsWith\s*\(/ },
  { label: 'fabricated INC event delivery', pattern: /(?:send|postMessage)\s*\([\s\S]{0,160}type:\s*['"]inc\.event['"]/ },
] as const;

// Planning history and changelogs retain the removed vocabulary as historical record.
const historicalShellExclusions = ['.planning/', 'CHANGELOG.md'] as const;

const publishedConventionAuthorities = Object.freeze({
  napIntent: '5ac0490461ca6fec2f0d2e45b4835cf9bc08de24',
  napIdentityTheme: '5ac0490461ca6fec2f0d2e45b4835cf9bc08de24',
  napRelayDraft: '0be8abce18beb46ca37bd4ddd042f58d30b4eedc',
  publishedSource: '3037200c932488f14f7f369b8583c39c9c16510a',
  publishedSourceMerge: 'b3f0007867eac109fa4917fac9c285d3b7cc6155',
  publishedRelease: 'a79e7f4638f70f4557d4183faee9348847bb8cc7',
  publishedReleaseMerge: 'dc1d24153c759152b6ba31a6ec9bea967798f2df',
});

function readRepoFile(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

function removeComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function removeExplicitLegacyProhibitions(source: string): string {
  return source.replace(/(?:do not|never|must not)\b[^.]*\./gi, '');
}

function interfaceBody(source: string, interfaceName: string): string {
  const match = source.match(new RegExp(`interface ${interfaceName}[^\\{]*\\{([\\s\\S]*?)\\n\\}`));
  if (!match) throw new Error(`missing interface ${interfaceName}`);
  return match[1] ?? '';
}

function interfaceFieldNames(source: string, interfaceName: string): string[] {
  const body = interfaceBody(source, interfaceName);
  return [...body.matchAll(/^\s{4}([a-zA-Z][a-zA-Z0-9_]*)\??:/gm)]
    .map((match) => match[1])
    .filter((name) => name !== 'type');
}

function localInterfaceFieldNames(source: string, interfaceName: string): string[] {
  const body = interfaceBody(source, interfaceName);
  return [...body.matchAll(/^\s{2}(?:readonly\s+)?([a-zA-Z][a-zA-Z0-9_]*)\??:/gm)]
    .map((match) => match[1]);
}

function sourceBetween(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex);
  if (startIndex < 0 || endIndex < 0) {
    throw new Error(`missing source slice: ${start} -> ${end}`);
  }
  return source.slice(startIndex, endIndex);
}

describe('NIP-5D conformance static guards', () => {
  // NIP-5D port-bound identity: nostr-protocol/nips#2303 at
  // 51ef0cd33a5694784306f3260d90b1872545fdee (napplet/web#302).
  it('neuters direct WebRTC egress in the injected napplet realm (napplet/evil #1)', () => {
    const prelude = removeComments(readRepoFile('packages/shell/src/napplet-namespace.ts'));
    const policy = readRepoFile('docs/policies/NIP-5D-CONFORMANCE.md');

    // The prelude removes both PeerConnection constructors as a pinned undefined,
    // before any napplet script runs. NAP-WEBRTC runs in the shell realm.
    expect(prelude).toContain("if (key.startsWith('RTC')) rtcGlobals.add(key);");
    expect(prelude).toContain("'webkitRTCPeerConnection', 'mozRTCPeerConnection',");
    expect(prelude).toMatch(/Object\.defineProperty\(target as object, rtcName, \{[\s\S]*?value: undefined,[\s\S]*?writable: false,[\s\S]*?configurable: false,/);
    expect(policy).toContain('### Direct WebRTC egress');
  });

  it('locks nested browsing contexts: prelude closure, CSP Trusted Types, and host byte scan', () => {
    const prelude = removeComments(readRepoFile('packages/shell/src/napplet-namespace.ts'))
      + removeComments(readRepoFile('packages/shell/src/napplet-realm-lock.ts'));
    const csp = removeComments(readRepoFile('packages/shell/src/napplet-csp.ts'));
    const scan = readRepoFile('packages/shell/src/napplet-frame-scan.ts');
    const paja = removeComments(readRepoFile('packages/paja/src/browser-target-frame.ts'));
    const srcdocSrc = removeComments(readRepoFile('packages/shell/src/napplet-srcdoc.ts'));
    const policy = readRepoFile('docs/policies/NIP-5D-CONFORMANCE.md');

    // Prelude installs the Trusted Types default policy rejecting frame markup
    // and pins the only two element factories, before any napplet script.
    expect(prelude).toContain("trustedTypes.createPolicy('default'");
    expect(prelude).toContain('napplets may not create nested browsing contexts');
    expect(prelude).toContain("pin(docProto, 'createElement'");
    expect(prelude).toContain("pin(docProto, 'createElementNS'");
    // XSLTProcessor.transformToFragment mints elements without a factory or string sink (kehto/web#381).
    expect(prelude).toContain("pin(win, 'XSLTProcessor', undefined);");
    expect(prelude).toContain('frameLock(target);');
    // CSP carries the non-overridable Trusted Types lock on every napplet.
    expect(csp).toContain("require-trusted-types-for 'script'; trusted-types default");
    // Host rejects static frame markup before the bytes become a document, and
    // Paja runs that scan on the verified runtime-pointer load path.
    expect(scan).toContain('export function nappletMarkupHasFrame');
    expect(paja).toContain('assertNappletHasNoFrame(resolvedTarget.indexHtml);');
    // The lock is on by default: only an explicit `false` lifts it, and the
    // host entry point resolves that rule, scans the bytes and warns on opt-out.
    // Runtime behavior is covered by napplet-realm-lock-defaults.test.ts.
    const defaults = removeComments(readRepoFile('packages/shell/src/napplet-realm-lock-defaults.ts'));
    expect(defaults).toContain('nestedContextLock: experimental?.nestedContextLock !== false');
    expect(defaults).toContain('resourceHintLock: experimental?.resourceHintLock !== false');
    expect(srcdocSrc).toContain('const locks = resolveNappletRealmLocks(options.experimental);');
    expect(srcdocSrc).toContain('warnNappletRealmLockOptOut(locks);');
    expect(srcdocSrc).toContain('if (locks.nestedContextLock) assertNappletHasNoFrame(html);');
    expect(prelude).toContain("experimental?.nestedContextLock === true ? nappletFrameLock.toString() : null");
    expect(paja).toContain('config.experimental?.nestedContextLock');
    expect(paja).toContain('?? DEFAULT_NESTED_CONTEXT_LOCK_SETTING;');
    // NIP-5D (nips#2303 at a3b2cfbe) makes the child-context tripwire a MUST: it runs for every napplet, so a
    // lock opt-out lifts only prevention.
    const transport = removeComments(readRepoFile('packages/shell/src/nip5d-transport.ts'));
    expect(transport).toContain("if (hasNestedContext(originRegistry.getIframeWindow(windowId))) revoke('nested-context');");
    expect(transport).toContain("if (hasNestedContext(binding.sourceWindow)) revokeNapplet(windowId, 'nested-context');");
    expect(transport).not.toContain('isNestedContextLocked');
    // Development targets run under the same default as resolved napplets.
    expect(paja).toContain('assertNappletHasNoFrame(fetched.html);');
    expect(policy).toContain('### Nested browsing contexts');
  });

  it('keeps the nested-context checks and explicit close in worker placement (kehto/web#568)', () => {
    const transport = readRepoFile('packages/shell/src/runtime-worker-transport.ts');
    const worker = readRepoFile('packages/shell/src/runtime-worker-core.ts');
    const policy = readRepoFile('docs/policies/NIP-5D-CONFORMANCE.md');
    // Hello and load reuse the in-thread checks; each activity batch and deferred release re-checks the frame.
    expect(transport).toContain("else if (hasNestedContext(sourceWindow)) {");
    expect(transport).toContain('createFrameObserver(observed, revokeNapplet)');
    expect(transport).toContain("for (const windowId of message.windowIds) if (checkFrame(windowId)) pushFocus(windowId);");
    expect(transport).toContain("case 'release-check': host.post({ t: 'release-ok', windowId: message.windowId, ok: checkFrame(message.windowId) });");
    // The port moves before start(), and the main thread never posts NAP messages on it.
    expect(transport).toContain("host.post({ t: 'bind', windowId, port, registration }, [port]);");
    expect(transport).not.toMatch(/port\.(postMessage|start)\(/);
    // NIP-5D: close() is explicit on every teardown path in the worker.
    expect(worker).toMatch(/function revoke\(state: WorkerState, windowId: string\): void \{[\s\S]*?binding\.port\.close\(\);/);
    expect(policy).toContain('**Worker placement cadence**');
    expect(policy).toContain('**Known window:**');
  });

  it('locks CSP-exempt resource hints by default, with a host byte scan', () => {
    const lock = removeComments(readRepoFile('packages/shell/src/napplet-realm-lock.ts'));
    const scan = readRepoFile('packages/shell/src/napplet-hint-scan.ts');
    const paja = removeComments(readRepoFile('packages/paja/src/browser-target-frame.ts'));
    const policy = readRepoFile('docs/policies/NIP-5D-CONFORMANCE.md');
    // Literal renderer gate (resolved upstream), shared Trusted Types policy, and the hint relation set.
    expect(lock).toContain("experimental?.resourceHintLock === true ? nappletHintLock.toString() : null");
    expect(lock).toContain("new Set(['dns-prefetch', 'preconnect', 'prerender'])");
    expect(lock).toContain("define(win, 'XSLTProcessor'");
    expect(lock.match(/createPolicy\('default'/g)).toHaveLength(1);
    // Napplet-registered policies get a pinned, string-returning stand-in; the directive admits no other name.
    expect(lock).toContain("Object.defineProperty(target, 'createPolicy', { value: createPolicy, writable: false, configurable: false");
    expect(lock).toContain('const apply = Reflect.apply;');
    // Static hints are refused before load; Paja couples the flag to its nested-context decision.
    expect(scan).toContain('export function nappletMarkupHasResourceHint');
    expect(paja).toContain('assertNappletHasNoResourceHint(resolvedTarget.indexHtml);');
    expect(paja).toContain('return { nestedContextLock: locked, resourceHintLock: locked };');
    expect(paja).toContain('assertNappletHasNoResourceHint(fetched.html);');
    expect(policy).toContain('### Resource hints');
  });

  it('keeps napplet identity bound to the napplet.hello port across shell and hosts', () => {
    const prelude = removeComments(readRepoFile('packages/shell/src/napplet-namespace.ts'));
    const bridge = readRepoFile('packages/shell/src/nip5d-transport.ts');
    const registry = readRepoFile('packages/shell/src/origin-registry.ts');
    const policy = readRepoFile('docs/policies/NIP-5D-CONFORMANCE.md');
    const pajaNip5d = readRepoFile('packages/paja/src/browser-nip5d-host.ts');

    expect(prelude).toContain("target.parent.postMessage({ type: 'napplet.hello' }, '*', [channel.port2]);");
    expect(prelude).toContain('port.postMessage(message);');
    expect(prelude).toContain('return event.currentTarget === port;');
    expect(prelude).not.toContain('target.parent.postMessage(message');
    expect(prelude).not.toContain("target.addEventListener('message'");

    for (const reason of ['window-message', 'second-hello', 'invalid-hello', 'second-load', 'port-closed']) {
      expect(bridge, `revocation reason ${reason}`).toContain(`'${reason}'`);
    }
    expect(bridge).toContain("return (event.ports ?? []).length === 1 ? null : 'invalid-hello';");
    // Every rejected window-level message closes the ports it transferred before revoking (nips#2303 @ 15b7044).
    expect(bridge).toMatch(/const failure = helloFailure\(event, alreadyBound\);\s*if \(failure\) closeTransferredPorts\(event\);/);
    expect(bridge).toContain('const failure = rejectWindowMessage(event, bound);');
    expect(registry).toContain("throw new Error('NIP-5D: cannot re-bind a napplet identity to an existing iframe; create a fresh iframe');");

    // No shell, Paja or services source may send NAP through an iframe Window.
    const windowSend = /\b(?:win|iframeWindow|sourceWindow|contentWindow!?|getIframeWindow\([^)]*\)\??)\.postMessage\(/;
    for (const dir of ['packages/shell/src', 'packages/paja/src', 'packages/services/src']) {
      for (const file of readdirSync(join(process.cwd(), dir))) {
        if (!file.endsWith('.ts') || file.endsWith('.test.ts') || file === 'test-utils.ts') continue;
        const source = removeComments(readRepoFile(`${dir}/${file}`));
        if (`${dir}/${file}` === 'packages/paja/src/intent-launcher.ts') continue;
        expect(windowSend.test(source), `${dir}/${file} posts to an iframe Window`).toBe(false);
      }
    }

    // The single window-level exception is the signed Paja launcher's host messages.
    expect(readRepoFile('packages/paja/src/intent-launcher.ts')).toContain("frame.contentWindow.postMessage(message, '*');");
    expect(pajaNip5d).toContain("new Set(['paja.intent.launcher.ready', 'paja.intent.launcher.result'])");
    // Launcher host messages are honoured only once its port is bound; before that they reach the bridge as a
    // NIP-5D bootstrap fault (nostr-protocol/nips#2303 @ 15b7044) instead of being dropped while the host waits.
    expect(pajaNip5d).toContain('originRegistry.getPort(launcher.windowId) !== undefined');
    expect(pajaNip5d).toContain('if (launcherBound && type && LAUNCHER_MESSAGE_TYPES.has(type))');
    expect(policy).toContain('### Window-level host message allowlist');
    expect(policy).toContain('`paja.intent.launcher.ready`, `paja.intent.launcher.result` (launcher → host); `paja.intent.launch` (host → launcher)');
    expect(policy).toContain('51ef0cd33a5694784306f3260d90b1872545fdee');
  });

  it('keeps the conformance harness exceptions bounded', () => {
    const policy = readRepoFile('docs/policies/NIP-5D-CONFORMANCE.md');
    const root = 'packages/conformance/src';
    const files: string[] = [];
    const visit = (dir: string): void => {
      for (const entry of readdirSync(join(process.cwd(), dir), { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) visit(path);
        else if (path.endsWith('.ts') && !path.endsWith('.test.ts') && !path.endsWith('.d.ts')) files.push(path);
      }
    };
    visit(root);
    const windowPost = /\bcontentWindow\??\.postMessage\(|\btarget\.postMessage\(/;
    const srcdocAssign = /\.srcdoc\s*=/;
    const allowed: Record<string, { post: boolean; srcdoc: boolean }> = {
      [`${root}/kehto/session.ts`]: { post: true, srcdoc: true },
      [`${root}/kehto/frames.ts`]: { post: true, srcdoc: false },
    };
    for (const file of files) {
      const source = removeComments(readRepoFile(file));
      const allow = allowed[file] ?? { post: false, srcdoc: false };
      if (!allow.post) expect(windowPost.test(source), `${file} posts to a frame window`).toBe(false);
      if (!allow.srcdoc) expect(srcdocAssign.test(source), `${file} assigns srcdoc`).toBe(false);
    }
    const session = removeComments(readRepoFile(`${root}/kehto/session.ts`));
    // Uninstrumented loads stay untouched; only raw-wire and bootstrap-fault probes get host-owned scripts.
    expect(session).toContain('if (!spec.rawWire && !fault) return srcdoc;');
    expect(session).toContain('loadFaultedProbe: (spec, fault) => loadProbe(state, spec, fault),');
    expect(session).toContain('admitBrowserDocument({');
    expect(session.match(/\.srcdoc\s*=/g)?.length).toBe(2);
    expect(policy).toContain('### Conformance harness exceptions');
    expect(policy).toContain('`kehto/session.ts` `loadRogue()`');
    expect(policy).toContain('only for probes loaded with `rawWire`');
    // kehto/web#494: only the scoped legacy-Firewall session skips canonical admission.
    expect(session).toContain("state.gate === 'legacy-firewall' ? admitLegacyDocument : admitBrowserDocument");
    expect(session).toContain("{ gate: 'legacy-firewall', parent: link }");
    const importers = files.filter((file) => /from '\.\/legacy-admission\.js'/.test(readRepoFile(file)));
    expect(importers).toEqual([`${root}/kehto/session.ts`]);
    expect(policy).toContain('`kehto/legacy-admission.ts` `admitLegacyDocument()`');
  });

  it('keeps released intent ownership and the host-owned NAP-SHELL prelude as positive evidence', () => {
    const services = readRepoFile('packages/services/src/index.ts');
    const prelude = readRepoFile('packages/shell/src/napplet-namespace.ts');
    const publishedContract = readRepoFile('tests/unit/published-napplet-contract.test.ts');

    expect(publishedConventionAuthorities).toEqual({
      napIntent: '5ac0490461ca6fec2f0d2e45b4835cf9bc08de24',
      napIdentityTheme: '5ac0490461ca6fec2f0d2e45b4835cf9bc08de24',
      napRelayDraft: '0be8abce18beb46ca37bd4ddd042f58d30b4eedc',
      publishedSource: '3037200c932488f14f7f369b8583c39c9c16510a',
      publishedSourceMerge: 'b3f0007867eac109fa4917fac9c285d3b7cc6155',
      publishedRelease: 'a79e7f4638f70f4557d4183faee9348847bb8cc7',
      publishedReleaseMerge: 'dc1d24153c759152b6ba31a6ec9bea967798f2df',
    });
    for (const authority of Object.values(publishedConventionAuthorities)) {
      expect(publishedContract, `published contract authority ${authority}`).toContain(authority);
    }
    // The 0.32 fixture line lacks the pinned PR #106 contract. Host packages take the
    // intent types from core 0.41.0, which matches NAP-INTENT PR #128 @ 74f9bf85
    // (kehto/web#418); intent-types.ts only re-exports them.
    expect(services).toContain("from './intent-types.js'");
    const intentTypes = removeComments(readRepoFile('packages/services/src/intent-types.ts')).trim();
    expect(intentTypes).toMatch(/^export type \{[^}]+\} from '@napplet\/core';$/);
    expect(publishedContract).toContain('NAP-INTENT PR #106');

    // Published core/shim omit generic shell, so NAP-SHELL stays a Kehto-owned
    // prelude with a live receiver, one bare ready signal, and local support.
    expect(prelude).toContain("const domains = uniqueBareDomains(options.domains);");
    expect(prelude).toContain("if (message.type !== 'shell.init') return;");
    expect(prelude).toContain('function supports(domain: string): boolean');
    expect(prelude).toContain("post({ type: 'shell.ready' });");
    expect(prelude).toContain('onReady(handler: ReadyHandler)');
  });

  it("keeps Paja's verified catalog separate from frame and controller authority", () => {
    const catalog = readRepoFile('packages/paja/src/installed-napplet-catalog.ts');
    const adapter = readRepoFile('packages/paja/src/browser-adapter.ts');
    const host = readRepoFile('packages/paja/src/browser-host.ts');
    const controller = readRepoFile('packages/paja/src/browser-intent-controller.ts');

    expect(catalog).toContain('manifestToIntentCatalogEntry');
    expect(catalog).toContain('PajaResolvedPointer');
    expect(catalog).not.toMatch(/\b(?:Window|HTMLIFrameElement|MessagePort|contentWindow)\b/);
    expect(catalog).not.toContain('DEV_INTENT');
    expect(adapter).toContain('intentHost?: PajaIntentHost');
    expect(host).toContain('catalog: new InstalledNappletCatalog()');
    expect(host).toContain('const intentController = new BrowserIntentController(');
    expect(controller).toContain('await this.options.waitForReady(generation);');
    expect(controller).toContain('await this.options.isCurrent(generation)');
    expect(controller).toContain('const acceptance = Object.freeze({ completion: this.dispatch(params) });');
    expect(controller).toContain('return acceptance;');
    expect(controller).toContain('onAccepted?(params: IntentDispatchParams, acceptance: IntentTargetAcceptance): void;');
  });

  it('keeps test resolution on published napplet packages', () => {
    const rootPackageJson = JSON.parse(readRepoFile('package.json')) as {
      pnpm?: { overrides?: Record<string, string> };
    };
    const workspace = readRepoFile('pnpm-workspace.yaml');
    const lockfile = readRepoFile('pnpm-lock.yaml');
    const vitestConfig = readRepoFile('vitest.config.ts');
    const e2eViteConfig = readRepoFile('tests/e2e/vite.config.ts');

    expect(rootPackageJson.pnpm?.overrides ?? {}).not.toHaveProperty('@napplet/core');
    expect(workspace).not.toContain('napplet/packages/*');
    expect(lockfile).not.toMatch(/link:.*napplet/);
    expect(lockfile).not.toContain('napplet/packages');
    expect(vitestConfig).not.toContain('napplet/packages');
    expect(vitestConfig).not.toContain('/home/sandwich/Develop/napplet');
    expect(e2eViteConfig).not.toContain('napplet/packages');
    expect(e2eViteConfig).not.toContain('/home/sandwich/Develop/napplet');
  });

  it('keeps active intent and manifest surfaces on exact convention contracts', () => {
    const publishedIntentTypes = readRepoFile(installedCoreDist);
    const resolver = readRepoFile('packages/services/src/catalog-intent-resolver.ts');
    const manifestParser = readRepoFile('packages/nip/src/5d/current-manifest.ts');
    const paja = readRepoFile('packages/paja/src/browser-adapter.ts');
    const pajaHost = readRepoFile('packages/paja/src/browser-host.ts');
    const pajaIntent = [
      readRepoFile('packages/paja/src/browser-catalog-intent-service.ts'),
      sourceBetween(
        paja,
        'if (getSimulation().intent.enabled && intentHost)',
        'return adapter;',
      ),
    ].join('\n');
    const forbiddenCanonicalField = /\b(?:protocol|protocols)\s*(?:\?|):/;

    expect(interfaceFieldNames(publishedIntentTypes, 'IntentCandidate')).toEqual([
      'id', 'title', 'actions', 'conventions', 'contracts', 'isDefault',
    ]);
    expect(interfaceFieldNames(publishedIntentTypes, 'IntentDelivery')).toEqual([
      'sender', 'archetype', 'action', 'convention', 'payload',
    ]);
    expect(localInterfaceFieldNames(resolver, 'IntentDispatchParams')).toEqual([
      'handler',
      'sender',
      'archetype',
      'action',
      'convention',
      'payload',
      'behavior',
      'sourceWindowId',
      'signal',
    ]);

    for (const file of activeIntentContractFiles) {
      const source = removeComments(readRepoFile(file));
      expect(source, `${file} obsolete canonical intent field`).not.toMatch(
        forbiddenCanonicalField,
      );
    }
    expect(removeComments(pajaIntent), 'Paja development intent simulator').not.toMatch(
      forbiddenCanonicalField,
    );
    expect(pajaIntent).toContain('InstalledNappletCatalog');
    expect(pajaIntent).toContain('BrowserIntentController');
    expect(pajaIntent).toContain('createCatalogIntentResolver');
    expect(paja).toContain('createPajaCatalogIntentService(adapter, intentHost)');
    expect(paja).toContain('intentHost?: PajaIntentHost');
    expect(pajaHost).toContain('catalog: new InstalledNappletCatalog()');
    expect(pajaHost).toContain('const intentController = new BrowserIntentController(');
    expect(paja).not.toContain('DEV_INTENT');

    expect(manifestParser).toContain('eligible only for the same declared role');

    for (const file of activeArchetypeMetadataFiles) {
      const source = removeComments(readRepoFile(file));
      expect(source, `${file} numbered archetype metadata`).not.toMatch(
        /\bnap\s*:|NAP-[0-9]+/,
      );
    }
  });

  it('keeps optional NAP-SHELL independent of other domains', () => {
    const agents = readRepoFile('AGENTS.md');
    const policy = readRepoFile('docs/policies/NIP-5D-CONFORMANCE.md');

    expect(agents).toMatch(/NAP-SHELL.*is optional/);
    expect(agents).toMatch(/A missing or stale\s+package export is upstream drift/);
    expect(policy).toContain('NAP-SHELL is optional and does not gate other domain calls.');
    expect(policy).toContain('napplet artifacts are not required to bundle their own handshake');
  });

  it('keeps the Paja host loader behind verified-byte admission and the closed browser CSP', () => {
    const paja = readRepoFile('packages/paja/src/browser-target-frame.ts');
    const admission = readRepoFile('packages/shell/src/browser-admission.ts');
    const csp = readRepoFile('packages/shell/src/napplet-csp.ts');

    expect(paja).toContain('await admitBrowserDocument({');
    // kehto/web#447, NAP-RESOURCE PR #80 at ae5b9c64ab8a4d8909f288829a01e99d6bd713bc:
    // a target-URL document requiring `resource` runs as a closed snapshot with
    // no dev origin and no base URL; shared admission still refuses any frame
    // that keeps a direct origin.
    expect(paja).toContain('verifiedHtml: isolated ? fetched.html : injectBaseHref(fetched.html, targetUrl.href)');
    expect(paja).toContain('remoteSources: isolated ? hostRemoteSources(config.csp) : developmentRemoteSources(targetUrl, config.csp)');
    expect(paja).toContain('...(isolated ? {} : { baseOrigin: targetUrl.origin })');
    expect(admission).toContain("if (direct && request.required.includes('resource')) return failed('incompatible', ['resource']);");
    expect(readRepoFile('docs/policies/NIP-5D-CONFORMANCE.md')).toContain('### Target-URL documents that require `resource`');
    expect(paja).toContain('frame.srcdoc = srcdoc;');
    expect(admission).toContain('permissions.isAdmissionCurrent(entry.windowId, admission)');
    expect(admission).toContain('cspMeta(csp) + renderNappletNamespacePrelude({ domains,');
    expect(admission).toContain("request.required.filter((domain) => domain !== 'shell')");
    expect(admission).toContain("const offersShell = request.available.includes('shell')");
    expect(csp).toContain("'default-src': [\"'none'\"]");
    for (const directive of ['frame-src', 'child-src', 'object-src', 'manifest-src', 'form-action']) {
      expect(csp).toContain(`'${directive}': [\"'none'\"]`);
    }
    expect(csp).toContain('Development base origin needs matching exact approved network authority');
  });

  it('refuses colliding legacy path entries instead of picking one (kehto/web#525)', () => {
    // NIP-5A @ bec0fc89 is silent on duplicate `path` tags; behavior is pinned in
    // packages/nip/src/5d/index.test.ts, this guard pins the wiring and policy row.
    const legacy = readRepoFile('packages/nip/src/5d/legacy-manifest.ts');
    const resolver = readRepoFile('packages/nip/src/5d/index.ts');
    const policy = readRepoFile('docs/policies/NIP-5D-CONFORMANCE.md');
    expect(legacy).toContain("export const INDEX_PATH_ALIASES: readonly string[] = ['/index.html', 'index.html', '/'];");
    expect(legacy).toMatch(/assertUniquePaths\(paths\);\n/);
    expect(resolver).toContain('assertUniquePaths(manifest.paths);');
    expect(resolver).toContain("canonicalNappletPath(e.path) === '/index.html'");
    expect(resolver).not.toContain('INDEX_PATHS');
    expect(policy).toContain('### Legacy path collisions');
    expect(policy).toContain('f60550c3409d6d81a875088ec83e660571e10504');
    expect(policy).toContain('bec0fc89e75645e77a06d145598246efca844457');
  });

  it('keeps active NAP-SHELL support domain-only and host resolution out of injected APIs', () => {
    const namespace = readRepoFile('packages/shell/src/napplet-namespace.ts');
    const readme = readRepoFile('packages/shell/README.md');
    const retiredNegotiationMarkers = [
      'capabilities.' + 'protocols',
      'proto' + 'col?: string',
      'n' + 'aps:',
    ];

    expect(historicalShellExclusions).toEqual(['.planning/', 'CHANGELOG.md']);
    for (const file of activeShellSurfaceFiles) {
      const source = readRepoFile(file);
      expect(source, `${file} must not declare a second supports parameter`).not.toMatch(
        /(?:function\s+)?supports\s*(?::\s*)?\(\s*[^,)]+\s*,/,
      );
      for (const marker of retiredNegotiationMarkers) {
        expect(source, `${file} must not expose ${marker}`).not.toContain(marker);
      }
    }

    expect(namespace).toContain('function supports(domain: string): boolean');
    expect(namespace).not.toContain('resolveShellEnvironment');
    expect(readme).toContain('`window.napplet.shell.supports(domain)`');
    expect(readme).toContain('returns `false` before `shell.init`');
    expect(readme).toContain('resolveShellEnvironment(hooks, identity)');
    expect(readme).not.toContain('numbered protocols');
    expect(readme).not.toContain('`naps`');
  });

  it('keeps active service guidance on direct domains and runtime-attested INC delivery', () => {
    for (const file of activeServiceGuidanceFiles) {
      const source = readRepoFile(file);
      const recommendations = removeExplicitLegacyProhibitions(source);

      expect(source, `${file} direct domain guidance`).toContain('exact `message.type` domain');
      expect(source, `${file} opaque INC guidance`).toMatch(/opaque,?\s+queryless\s+identities/i);
      expect(source, `${file} runtime-attested sender guidance`).toMatch(/runtime\s+attaches the sender/i);

      for (const { label, pattern } of unsafeServiceGuidancePatterns) {
        expect(recommendations, `${file} must not recommend ${label}`).not.toMatch(pattern);
      }
    }

    // Mentioning a retired token to prohibit it is documentation, not a compatibility recommendation.
    expect(removeExplicitLegacyProhibitions('Do not use createAudioService() for INC routing.')).not.toMatch(
      /createAudioService\s*\(/,
    );
  });

  it('keeps NAP-RELAY subscribe routing fields wired through runtime, services, and tests', () => {
    const relayTypes = readRepoFile(`${installedNapDist}/relay/types.d.ts`);
    const fields = interfaceFieldNames(relayTypes, 'RelaySubscribeMessage');

    expect(fields).toEqual(['id', 'subId', 'filters', 'relay']);

    for (const { file, markers } of relaySubscribeRoutingSurfaces) {
      const source = readRepoFile(file);
      for (const marker of markers) {
        expect(source, `${file} missing ${marker}`).toContain(marker);
      }
    }
  });

  it('keeps relay selection out of the worker-placed relay forwarder (NAP-RELAY napplet/naps#2 @ 9f30b35, kehto/web#568)', () => {
    // The forwarder must ask the worker's own relay service for a plan, so an explicit
    // `relay` hint bypasses selection exactly as in createRelayPoolService / createCoordinatedRelay.
    const forward = readRepoFile('packages/shell/src/runtime-service-forward.ts');
    expect(forward).not.toMatch(/selectRelayTier|selectPublishRelayTier/);
    expect(forward).toContain("post({ t: 'plan', id, windowId, message })");
  });

  it('keeps canonical NAP-RESOURCE URL/base64 transport wired through shell, services, Paja, and tests', () => {
    for (const { file, markers } of resourceCanonicalWireSurfaces) {
      const source = readRepoFile(file);
      for (const marker of markers) {
        expect(source, `${file} missing ${marker}`).toContain(marker);
      }
    }
  });

  it('keeps the documented canonical resource host projection', () => {
    const policy = readRepoFile('docs/policies/NIP-5D-CONFORMANCE.md');
    expect(policy).toContain('RESOURCE_HOST_PROJECTION');
    expect(policy).toContain('ae5b9c64ab8a4d8909f288829a01e99d6bd713bc');
  });

  it('keeps NAP-RELAY publish signing and canonical results wired through every host surface', () => {
    const relayTypes = readRepoFile(`${installedNapDist}/relay/types.d.ts`);

    expect(interfaceFieldNames(relayTypes, 'RelayPublishMessage')).toEqual(['id', 'event']);
    expect(interfaceFieldNames(relayTypes, 'RelayPublishResultMessage')).toEqual([
      'id',
      'ok',
      'event',
      'eventId',
      'error',
    ]);

    for (const { file, markers } of relayPublishRoutingSurfaces) {
      const source = readRepoFile(file);
      for (const marker of markers) {
        expect(source, `${file} missing ${marker}`).toContain(marker);
      }
    }
  });

  it('keeps handleRelayQuery wired to RelayEventResult query results', () => {
    // relay-query.ts holds the query collection split out of relay-handler.ts (kehto/web#568 phase 2).
    const relayHandlerSrc = readRepoFile('packages/runtime/src/relay-handler.ts') + readRepoFile('packages/runtime/src/relay-query.ts');
    const relayTypes = readRepoFile(`${installedNapDist}/relay/types.d.ts`);
    const outboxTypes = readRepoFile(`${installedNapDist}/outbox/types.d.ts`);
    const coreTypes = readRepoFile(installedCoreDist);
    const outboxServiceSrc = readRepoFile('packages/services/src/outbox-service.ts');
    const outboxRouterSrc = readRepoFile('packages/services/src/relay-pool-outbox-router.ts');
    const removedOutboxEose = `outbox.${'eose'}`;
    const removedStrategyType = `Outbox${'Strategy'}`;
    const removedTargetAuthors = `target${'Authors'}`;

    // (a) relay-handler.ts replies with 'relay.query.result'
    expect(relayHandlerSrc, 'relay-handler must emit relay.query.result').toContain(
      "'relay.query.result'",
    );

    // (b) Success and denial share a correlated terminal sender. Only the
    //     success branch supplies the canonical events field, never a count.
    expect(relayHandlerSrc, 'query terminal sender must preserve the result fields').toContain(
      "{ type: 'relay.query.result', id, ...result }",
    );
    expect(relayHandlerSrc, 'successful query must send its collected events').toContain(
      'respond({ events })',
    );
    expect(relayHandlerSrc, 'relay-handler query events must be RelayEventResult records').toContain(
      'const events: RelayEventResult[] = []',
    );
    expect(relayHandlerSrc, 'relay-handler must wrap raw events in RelayEventResult').toContain(
      'createRelayEventResult',
    );

    // (c) The legacy count-based shape must not appear in the query.result reply
    //     Match the exact old object literal to avoid false positives on unrelated uses of 'count'.
    expect(relayHandlerSrc, 'relay-handler must not emit count in relay.query.result').not.toContain(
      "'relay.query.result', id, count",
    );

    // (d) handleRelayQuery consults relayServiceFrom — delegates to the registered relay service
    expect(relayHandlerSrc, 'relay-handler handleRelayQuery must call relayServiceFrom').toContain(
      'relayServiceFrom(context)',
    );

    // (e) NAP-OUTBOX no longer exposes outbox.eose; relay EOSE remains local to NAP-RELAY.
    expect(outboxServiceSrc, 'outbox service must not emit outbox.eose').not.toContain(
      `'${removedOutboxEose}'`,
    );
    expect(outboxServiceSrc, 'outbox service API must not export OutboxStrategy').not.toContain(
      removedStrategyType,
    );
    expect(outboxServiceSrc, 'outbox service options must not expose strategy').not.toContain(
      'strategy?:',
    );
    expect(outboxServiceSrc, 'outbox subscribe options must not expose live').not.toContain(
      'live?:',
    );
    expect(outboxRouterSrc, 'outbox router must not consume caller strategy').not.toContain(
      removedStrategyType,
    );
    expect(outboxRouterSrc, 'outbox router must not consume subscribe live option').not.toContain(
      'options?.live',
    );
    expect(outboxTypes, 'installed NAP-OUTBOX types must not export OutboxStrategy').not.toContain(
      removedStrategyType,
    );
    expect(outboxTypes, 'installed NAP-OUTBOX types must not expose outbox.eose').not.toContain(
      removedOutboxEose,
    );
    expect(outboxTypes, 'installed NAP-OUTBOX options must not expose strategy').not.toContain(
      'strategy?:',
    );
    expect(outboxTypes, 'installed NAP-OUTBOX subscribe options must not expose live').not.toContain(
      'live?:',
    );
    expect(outboxServiceSrc, 'outbox service publish options must not expose targetAuthors').not.toContain(
      removedTargetAuthors,
    );
    expect(outboxRouterSrc, 'outbox router must not consume targetAuthors').not.toContain(
      removedTargetAuthors,
    );
    expect(outboxTypes, 'installed NAP-OUTBOX publish options must not expose targetAuthors').not.toContain(
      removedTargetAuthors,
    );
    expect(coreTypes, 'installed core publish options must not expose targetAuthors').not.toContain(
      removedTargetAuthors,
    );

    expect(interfaceFieldNames(outboxTypes, 'OutboxEventOptions')).toEqual([
      'author',
      'relays',
      'timeoutMs',
    ]);
    expect(interfaceFieldNames(outboxTypes, 'OutboxQueryOptions')).toEqual([
      'authors',
      'relays',
      'limit',
      'timeoutMs',
    ]);
    expect(outboxTypes, 'installed NAP-OUTBOX subscribe options should alias query options').toContain(
      'OutboxSubscribeOptions = OutboxQueryOptions',
    );
    expect(outboxTypes, 'installed NAP-OUTBOX publish options should use the core contract').toContain(
      'type OutboxPublishOptions =',
    );
    expect(interfaceFieldNames(coreTypes, 'OutboxPublishOptions')).toEqual([
      'relays',
      'toOutbox',
      'toInboxes',
    ]);
    expect(interfaceFieldNames(outboxTypes, 'OutboxTarget')).toEqual([
      'authors',
      'pubkey',
      'direction',
    ]);
    expect(interfaceFieldNames(outboxTypes, 'OutboxEventMessage')).toContain('result');
    expect(interfaceFieldNames(outboxTypes, 'OutboxEventMessage')).not.toContain('event');

    // (f) Installed RelayQueryResultMessage interface carries 'events', not 'count'
    const queryResultFields = interfaceFieldNames(relayTypes, 'RelayQueryResultMessage');
    expect(queryResultFields, 'RelayQueryResultMessage must declare events').toContain('events');
    expect(queryResultFields, 'RelayQueryResultMessage must not declare count').not.toContain('count');
  });

  it('pins active INC guidance to merged authority and the implemented routing boundary', () => {
    const docs = [
      'RUNTIME-SPEC.md',
      'docs/policies/NIP-5D-CONFORMANCE.md',
      'packages/runtime/README.md',
      'packages/shell/README.md',
    ] as const;
    // NAP-INC master 005a70fd3e3f80f8221219c298c3a74170735b82 (napplet/naps#162): channel limits close with a reason,
    // no runtime-consumed topics. Endpoint identifiers (kehto/web#331, 377bf939) are unchanged by it.
    const exactHeads = ['005a70fd3e3f80f8221219c298c3a74170735b82'] as const;

    for (const file of docs) {
      const source = readRepoFile(file);
      for (const head of exactHeads) expect(source, `${file} must pin ${head}`).toContain(head);
      expect(source, `${file} must not pin the superseded dTag-era INC source`).not.toContain('blob/5ac0490461ca6fec2f0d2e45b4835cf9bc08de24/naps/NAP-INC.md');
      expect(source, `${file} must retain exact stable convention identities`)
        .toMatch(/exact\s+stable\s+convention\s+topic\s+identity/i);
      expect(source, `${file} must retain opaque-topic routing`).toMatch(/opaque[\s\S]*`\?`[\s\S]*`#`/i);
      expect(source, `${file} must describe runtime-attested endpoint identifiers`).toMatch(/runtime-attested endpoint identifier/i);
      expect(source, `${file} must not describe dTag INC identity`).not.toMatch(/runtime-attested dTag/i);
      expect(source, `${file} must not retain the superseded INC authority`).not.toContain(
        '6461e4b37c29dc09a20dff35d9515889c4433874',
      );
    }

    const runtimeSpec = readRepoFile('RUNTIME-SPEC.md');
    const policy = readRepoFile('docs/policies/NIP-5D-CONFORMANCE.md');
    const runtimeReadme = readRepoFile('packages/runtime/README.md');
    const shellReadme = readRepoFile('packages/shell/README.md');
    const incHandler = readRepoFile('packages/runtime/src/inc-handler.ts');
    const namespace = readRepoFile('packages/shell/src/napplet-namespace.ts');

    expect(runtimeSpec).toContain('Published-projection query-to-text-payload transposition');
    expect(policy).toContain('kehto/web#203');
    expect(policy).toContain('https://github.com/kehto/web/issues/203#issuecomment-5060904495');
    expect(policy).toContain('`on(topic, callback)` with one `IncEvent`');
    expect(runtimeReadme).toContain('open-time authorization');
    expect(shellReadme).toContain('target `inc.channel.opened` before the opener result');
    expect(shellReadme).toContain('`channel.list()` is informational only');
    expect(shellReadme).toContain('both deliver one `IncEvent`');

    expect(incHandler).toContain('const subscribers = state.subscriptions.get(topic);');
    // Sender and target come only from the runtime endpoint table, for napplet
    // windows and host endpoints alike (kehto/web#546).
    expect(incHandler).toContain('const sender = idOf(state, key, true);');
    expect(incHandler).toContain('const target = state.endpoints.resolve(m.target);');
    expect(incHandler).toContain('return assign ? state.endpoints.idFor(key) : state.endpoints.assignedIdFor(key);');
    expect(incHandler, 'INC wire identity must not come from a manifest dTag').not.toMatch(/\.dTag\b|getWindowIdByDTag/);
    expect(readRepoFile('packages/runtime/src/inc-endpoints.ts')).toContain('hooks.crypto.randomUUID()');
    expect(runtimeReadme).toContain('KEHTO_INC_DTAG_TARGET_RETIRED');
    expect(incHandler).toContain("type: 'inc.channel.opened'");
    expect(incHandler).not.toMatch(/topic\??\.startsWith\s*\(/);
    expect(namespace).toContain('INC subscriptions require a queryless topic identity');
    expect(namespace).toContain('function isConventionTopic');
    expect(namespace).toContain("return /^napplet:[^/?#]+\\/[^/?#]+$/.test(path);");
    expect(namespace).toContain('if (!isConventionTopic(topic)) return { topic };');
    expect(namespace).toContain("isConventionTopic(topic) && (topic.includes('?') || topic.includes('#'))");
    expect(namespace).toContain('payload: Object.fromEntries(entries)');
    expect(namespace).toContain('function deliverOpened');
    expect(namespace).toContain('function closeChannelState');
    expect(namespace).toContain("reason: 'buffer overflow'");
  });
});

it('records the retired local intent contract and the checked NAP-INTENT refs', () => {
  const policy = readFileSync('docs/policies/NIP-5D-CONFORMANCE.md', 'utf8');
  expect(policy).toContain('packages/services/src/intent-types.ts');
  expect(policy).toContain('fc121fc264615482143eda86125863d2e1f741a2');
  expect(policy).toContain('74f9bf85ebb83b50b7b2ad8308a835d5f3113cd9');
  expect(policy).toContain('kehto/web/issues/418');
});

// kehto/web#465. NIP-5D (nostr-protocol/nips#2303 @ dskvr/nips@f60550c3):
// "Messages with an unrecognized `type` MUST be silently ignored." Behavioural,
// not a source grep: every reference service, the runtime (with and without
// ACL denial) and every NAP mock is driven with types its NAP does not define.
describe('unrecognized message types get no reply (NIP-5D)', () => {
  const quiet = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const BUILT_IN = ['relay', 'count', 'identity', 'keys', 'media', 'notify', 'storage', 'inc', 'theme', 'config', 'resource',
    'cvm', 'outbox', 'upload', 'intent', 'link', 'common', 'lists', 'serial', 'ble', 'webrtc', 'dm', 'fs', 'llm', 'gamepad', 'zzunregistered'];

  it('has a probe for every reference service factory', () => {
    expect(serviceFactoryExports().sort()).toEqual(Object.keys(SERVICE_PROBES).sort());
  });

  it.each(Object.entries(SERVICE_PROBES))('%s ignores unknown types', async (_name, { domain, build }) => {
    const warn = quiet();
    expect(await probeService(build(), domain)).toEqual([]);
    warn.mockRestore();
  });

  it.each([false, true])('the runtime ignores unknown types in every domain (ACL blocked: %s)', async (blocked) => {
    const warn = quiet();
    const registry = Object.fromEntries(Object.values(SERVICE_PROBES).map(({ domain, build }) => [domain, build()]));
    const ctx = createMockRuntimeAdapter({ services: registry });
    const runtime = createRuntime(ctx.hooks);
    runtime.sessionRegistry.register(PROBE_WINDOW, createNip5dSessionEntry(PROBE_WINDOW, 'probe', 'p'.repeat(64)));
    if (blocked) runtime.aclState.block('', 'probe', 'p'.repeat(64));
    for (const type of BUILT_IN.flatMap(unknownTypesFor)) {
      runtime.handleMessage(PROBE_WINDOW, { type, id: `probe-${type}`, subId: 's1', sessionId: 's1' } as NappletMessage);
    }
    await settle();
    expect(ctx.sent).toEqual([]);
    runtime.destroy();
    warn.mockRestore();
  });

  it('the shared ACL/firewall denial projection drops unknown types but keeps known ones', () => {
    for (const type of BUILT_IN.flatMap(unknownTypesFor)) {
      expect(createDenialResponse({ type, id: 'probe', subId: 's1' } as NappletMessage, 'firewall: blocked')).toBeNull();
    }
    // Defined requests keep a reply, and it is a type their NAP defines, never
    // an invented `<type>.error` (the ungated domains: kehto/web#494). A denied
    // `config.get` is silent on purpose: NAP-CONFIG gives `config.values` no
    // failure shape (kehto/web#481), so it is not in this list.
    for (const type of ['serial.open', 'ble.read', 'common.encodeNip19', 'lists.add', 'webrtc.open', 'link.open',
      'gamepad.subscribe', 'keys.registerAction', 'config.registerSchema', 'notify.send', 'storage.get']) {
      const reply = createDenialResponse({ type, id: 'probe' } as NappletMessage, 'firewall: blocked');
      expect(reply, type).not.toBeNull();
      expect(reply?.type, type).not.toMatch(/\.error$/);
    }
  });

  it('every NAP mock ignores unknown types', async () => {
    const env = createMockNapEnvironment();
    const sent: NappletMessage[] = [];
    for (const [domain, service] of Object.entries(env.services)) {
      for (const type of unknownTypesFor(domain)) {
        service.handleMessage(PROBE_WINDOW, { type, id: `probe-${type}` } as NappletMessage, (message) => sent.push(message));
      }
    }
    await settle();
    expect(env.serviceDomains.length).toBeGreaterThan(20);
    expect(sent).toEqual([]);
  });
});

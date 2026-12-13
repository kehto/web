import type { PermissionAdmission, Runtime, SessionEntry } from '@kehto/runtime';
import { buildApprovedNappletCsp, classifyBrowserRemoteSources, TRUSTED_TYPES_DIRECTIVES } from './napplet-csp.js';
import type { BrowserLaunchMode, BrowserRemoteSource } from './napplet-csp.js';
import { hasNappletFramePolicy } from './frame-policy.js';
import { insertNappletHead } from './napplet-head.js';
import { renderNappletNamespacePrelude, type NappletNamespacePreludeOptions } from './napplet-namespace.js';
import { nappletMarkupHasFrame } from './napplet-frame-scan.js';
import { nappletMarkupHasResourceHint } from './napplet-hint-scan.js';
import { resolveNappletRealmLocks, warnNappletRealmLockOptOut } from './napplet-realm-lock-defaults.js';

/** A required interface conflicts with direct browser authority. */
export interface BrowserAdmissionOmission {
  readonly domain: string;
  readonly reason: 'direct-network-excludes-resource';
}

/** Trusted inputs to one provisional-session and executable-byte transaction. */
export interface BrowserAdmissionRequest {
  /** Embedding document with frame-src 'none' in place before iframe creation. */
  readonly hostDocument: Pick<Document, 'querySelectorAll'>;
  /** Runtime that owns the source, approval coordinator, and grant store. */
  readonly runtime: Pick<Runtime, 'sessionRegistry' | 'permissions' | 'destroyWindow'>;
  /** Host-attested source identity; its principal must bind this artifact hash. */
  readonly entry: SessionEntry;
  /** Artifact HTML already verified by the host resolver, or explicit dev bytes. */
  readonly verifiedHtml: string;
  /** Complete host-supported and manifest-declared interface sets. */
  readonly available: readonly string[];
  readonly required: readonly string[];
  readonly optional: readonly string[];
  /** Exact remote browser sources proposed by trusted host configuration. */
  readonly remoteSources: readonly BrowserRemoteSource[];
  /** Exact development origin for the host-injected base URL, if present. */
  readonly baseOrigin?: string;
  /**
   * Realm locks (the napplet iframe security policy), on unless set to `false`.
   * Admission scans the verified bytes for static frame and resource-hint
   * markup under each lock that is on and fails as `invalid` when it finds any;
   * hosts that want a readable error scan first with `assertNappletHasNoFrame`
   * and `assertNappletHasNoResourceHint`. Setting a lock to `false` logs a
   * `[KEHTO_REALM_LOCK_OPT_OUT]` warning once per lock per page.
   */
  readonly experimental?: NappletNamespacePreludeOptions['experimental'];
  /** Compatibility layers to keep for this napplet; each is on unless `false`. */
  readonly compat?: NappletNamespacePreludeOptions['compat'];
  /** True only while this exact frame generation remains the active source. */
  readonly isCurrentSource: () => boolean;
  /** Navigation, closure, or replacement cancellation. */
  readonly signal?: AbortSignal;
  /** Synchronous assignment of the supplied prepared srcdoc to the frame. */
  readonly commit: (srcdoc: string, result: BrowserAdmissionCommit) => void;
  /** Remove an executing frame and host source binding after invalidation. */
  readonly onRetire: () => void;
}

/** Exact grants and CSP committed with the source in one synchronous step. */
export interface BrowserAdmissionCommit {
  readonly windowId: string;
  readonly domains: readonly string[];
  readonly mode: BrowserLaunchMode;
  readonly csp: string;
  readonly omittedOptional: readonly BrowserAdmissionOmission[];
}

/** Browser launch outcome, including a retirement handle for the live frame. */
export type BrowserAdmissionResult =
  | ({ readonly status: 'committed'; readonly retire: () => void } & BrowserAdmissionCommit)
  | { readonly status: Exclude<PermissionAdmission['status'], 'admitted'> | 'incompatible' | 'invalid';
      readonly deniedRequired: readonly string[];
      readonly omittedOptional: readonly BrowserAdmissionOmission[] };

function cspMeta(csp: string): string {
  return `<meta http-equiv="Content-Security-Policy" content="${csp.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`;
}

/**
 * Admit a host-verified artifact before its executable bytes enter a frame.
 * The host must supply source-bound identity and assign `srcdoc` synchronously
 * inside `commit`; it must call `retire` on navigation or closure. Neither
 * development targets nor unsigned bytes may inherit signed-app grants.
 *
 * @param request - Trusted document, exact source lifecycle, and frame action.
 * @returns A committed source with a retirement handle, or a closed failure.
 * @example
 * ```ts
 * const result = await admitBrowserDocument({
 *   hostDocument: frame.ownerDocument, runtime, entry, verifiedHtml, available, required, optional,
 *   remoteSources: [], isCurrentSource: () => frame.isConnected,
 *   commit: (srcdoc) => { frame.srcdoc = srcdoc; },
 *   onRetire: () => { frame.removeAttribute('srcdoc'); },
 * });
 * ```
 */
export async function admitBrowserDocument(request: BrowserAdmissionRequest): Promise<BrowserAdmissionResult> {
  const omittedOptional: BrowserAdmissionOmission[] = [];
  const failed = (status: Exclude<BrowserAdmissionResult['status'], 'committed'>,
    deniedRequired: readonly string[] = []): BrowserAdmissionResult => ({ status, deniedRequired, omittedOptional });
  const { runtime, entry } = request;
  const protectedHost = () => request.hostDocument && hasNappletFramePolicy(request.hostDocument);
  if (!protectedHost()) return failed('invalid');
  const permissions = runtime.permissions;
  if (!permissions) return failed('unavailable');
  if (!entry?.permissionPrincipal || !entry.windowId || typeof request.verifiedHtml !== 'string') return failed('invalid');
  if (entry.permissionPrincipal.artifactHash !== entry.aggregateHash) return failed('invalid');

  let remote: ReturnType<typeof classifyBrowserRemoteSources>;
  try { remote = classifyBrowserRemoteSources(request.remoteSources); }
  catch { return failed('invalid'); }
  const direct = remote.sources.length > 0;
  if (direct && request.required.includes('resource')) return failed('incompatible', ['resource']);
  const optional = direct ? request.optional.filter((domain) => {
    if (domain !== 'resource') return true;
    omittedOptional.push({ domain, reason: 'direct-network-excludes-resource' });
    return false;
  }) : request.optional;
  // NAP-SHELL at master 19de5ce1 is an optional, read-only host control plane.
  // Kehto offers it when available for its ready/init lifecycle; it is not an
  // application privilege inferred from a manifest declaration or a grant.
  const offersShell = request.available.includes('shell');
  if (!offersShell && request.required.includes('shell')) return failed('denied', ['shell']);
  const locks = resolveNappletRealmLocks(request.experimental);
  warnNappletRealmLockOptOut(locks);
  if ((locks.nestedContextLock && nappletMarkupHasFrame(request.verifiedHtml))
    || (locks.resourceHintLock && nappletMarkupHasResourceHint(request.verifiedHtml))) return failed('invalid');
  if (request.signal?.aborted || !request.isCurrentSource()) return failed('cancelled');

  runtime.sessionRegistry.register(entry.windowId, entry);
  const registered = runtime.sessionRegistry.getEntryByWindowId(entry.windowId);
  if (!registered) return failed('unavailable');
  let committed = false;
  let retired = false;
  let unsubscribe: (() => void) | undefined;
  const retire = (): void => {
    if (retired) return;
    retired = true;
    unsubscribe?.();
    request.signal?.removeEventListener('abort', retire);
    if (runtime.sessionRegistry.getEntryByWindowId(entry.windowId) === registered) {
      runtime.destroyWindow(entry.windowId);
      runtime.sessionRegistry.unregister(entry.windowId);
    }
    if (committed) {
      try { request.onRetire(); } catch { /* Host cleanup cannot restore authority. */ }
    }
  };
  request.signal?.addEventListener('abort', retire, { once: true });
  try {
    const admission = await permissions.admit(entry.windowId, {
      available: request.available,
      required: request.required.filter((domain) => domain !== 'shell'),
      optional: optional.filter((domain) => domain !== 'shell'),
      launchRequirements: remote.requirements,
    });
    if (admission.status !== 'admitted') {
      retire();
      return failed(admission.status, admission.deniedRequired);
    }
    const domains = offersShell && !admission.domains.includes('shell')
      ? ['shell', ...admission.domains] : admission.domains;
    const mode: BrowserLaunchMode = direct ? 'direct-network'
      : domains.includes('resource') ? 'mediated-resource' : 'isolated';
    const approvedCsp = buildApprovedNappletCsp({ mode, remoteSources: remote.sources, baseOrigin: request.baseOrigin });
    const lockRealm = locks.nestedContextLock || locks.resourceHintLock;
    const csp = lockRealm ? `${approvedCsp}; ${TRUSTED_TYPES_DIRECTIVES}` : approvedCsp;
    const compat = request.compat ? { compat: request.compat } : {};
    const srcdoc = insertNappletHead(request.verifiedHtml,
      cspMeta(csp) + renderNappletNamespacePrelude({ domains, experimental: locks, ...compat }));
    unsubscribe = permissions.subscribeInvalidation(() => {
      if (!permissions.isAdmissionCurrent(entry.windowId, admission) || !request.isCurrentSource()) retire();
    });
    if (retired || request.signal?.aborted || !request.isCurrentSource()
      || runtime.sessionRegistry.getEntryByWindowId(entry.windowId) !== registered
      || !permissions.isAdmissionCurrent(entry.windowId, admission)) {
      retire();
      return failed('cancelled');
    }
    const result: BrowserAdmissionCommit = {
      windowId: entry.windowId, domains, mode, csp, omittedOptional,
    };
    if (!protectedHost()) {
      retire();
      return failed('invalid');
    }
    committed = true;
    const commitResult: unknown = request.commit(srcdoc, result);
    if (commitResult && typeof commitResult === 'object' && 'then' in commitResult) throw new TypeError('Frame commit must be synchronous');
    return { status: 'committed', ...result, retire };
  } catch {
    retire();
    return failed('invalid');
  }
}

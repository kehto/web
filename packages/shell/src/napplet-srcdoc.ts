import { renderNappletCspMeta, type NappletCspOptions } from './napplet-csp.js';
import { insertNappletHead } from './napplet-head.js';
import { renderNappletNamespacePrelude, type NappletNamespacePreludeOptions } from './napplet-namespace.js';
import { assertNappletHasNoFrame } from './napplet-frame-scan.js';
import { assertNappletHasNoResourceHint } from './napplet-hint-scan.js';
import { resolveNappletRealmLocks, warnNappletRealmLockOptOut } from './napplet-realm-lock-defaults.js';

/** Shell bootstrap availability and host CSP for a verified napplet document. */
export interface NappletSrcdocOptions extends NappletNamespacePreludeOptions {
  /** Validated host policy changes. Omission uses the NIP-5D baseline. */
  readonly csp?: NappletCspOptions;
}

/**
 * Prepare verified artifact HTML with CSP first, then the mandatory namespace.
 * There is no CSP opt-out. Resolve and verify the artifact before calling this;
 * bind its identity to the sandboxed iframe before assigning the returned srcdoc.
 * Keep the original verified bytes for hashing and caching.
 *
 * The realm locks (the napplet iframe security policy) are on by default: the
 * CSP carries the Trusted Types directives, the prelude installs the locks, and
 * the verified bytes are scanned for static frame and resource-hint markup.
 * Setting `experimental.nestedContextLock` or `experimental.resourceHintLock`
 * to `false` turns that lock off and logs a `[KEHTO_REALM_LOCK_OPT_OUT]`
 * warning, once per lock per page.
 *
 * @param html - Already-verified napplet artifact HTML.
 * @param options - Exposed domains and validated host CSP changes.
 * @returns Srcdoc HTML with policy and bootstrap preceding authored content.
 * @throws If a lock is on and the markup declares a frame or a resource hint.
 * @example
 * ```ts
 * iframe.sandbox.value = 'allow-scripts';
 * iframe.srcdoc = prepareNappletSrcdoc(verifiedHtml, {
 *   domains: ['shell', 'theme'],
 *   csp: { directives: { 'media-src': ['blob:'] } },
 * });
 * ```
 */
export function prepareNappletSrcdoc(html: string, options: NappletSrcdocOptions): string {
  // The realm locks (nested-context and resource-hint: Trusted Types + pins +
  // byte scans) are on unless the host sets a flag to `false`. Static markup is
  // created by the parser, not a Trusted Types sink, so the scans run here in
  // the trusted host realm before any napplet byte loads.
  const locks = resolveNappletRealmLocks(options.experimental);
  warnNappletRealmLockOptOut(locks);
  if (locks.nestedContextLock) assertNappletHasNoFrame(html);
  if (locks.resourceHintLock) assertNappletHasNoResourceHint(html);
  const meta = renderNappletCspMeta(options.csp, locks.nestedContextLock || locks.resourceHintLock);
  return insertNappletHead(html, meta + renderNappletNamespacePrelude({ ...options, experimental: locks }));
}

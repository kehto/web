/**
 * Kehto experimental namespace: opinionated host policies that are not part of
 * the NIP-5D baseline.
 *
 * Each policy is a named flag. New policies start **off by default**, so
 * enabling one is a deliberate host choice. The two realm locks
 * (`nestedContextLock`, `resourceHintLock` — the napplet iframe security
 * policy) have graduated to **on by default**: only an explicit `false` turns
 * one off, and doing so logs a `[KEHTO_REALM_LOCK_OPT_OUT]` warning once per
 * lock per page. Experimental flags may change behavior or be removed without a
 * major version bump; treat them as unstable. Each flag documents its cost.
 *
 * This is distinct from the NAP `x-` extensions, which are experimental
 * *protocol domains* a napplet speaks to (`ShellAdapter.extensions`). The
 * experimental namespace is for host hardening and behavior policies that a
 * napplet does not negotiate.
 *
 * @see docs/policies/EXPERIMENTAL.md — the convention
 */
export interface NappletExperimentalOptions {
  /**
   * Lock nested-browsing-context creation in the napplet realm. A Trusted Types
   * `default` policy and pinned element factories (`createElement`,
   * `createElementNS`, `createDocument`) reject frame elements before any
   * napplet script runs, and the host rejects static frame markup before load.
   *
   * **On by default.** Set `false` only for a napplet you fully trust: an
   * unlocked napplet can mint a fresh realm outside its CSP and exfiltrate data,
   * and the opt-out logs a `[KEHTO_REALM_LOCK_OPT_OUT]` warning. It adds
   * `require-trusted-types-for 'script'; trusted-types default` to the napplet
   * CSP, so it changes the napplet execution contract. A napplet's own Trusted Types policy (Svelte 5
   * registers one) gets a pinned stand-in whose output is a plain string that
   * the default policy still checks; only a napplet policy named `default` is
   * refused. Canonical string-sink use is
   * unaffected (the default policy passes non-frame HTML through), but a string
   * sink carrying a literal frame-tag token is rejected even in text or an
   * attribute.
   *
   * @see docs/policies/NIP-5D-CONFORMANCE.md — "Nested browsing contexts"
   */
  readonly nestedContextLock?: boolean;
  /**
   * Lock CSP-exempt resource hints in the napplet realm. Browsers act on
   * `<link rel="dns-prefetch">`, `preconnect` and `prerender` outside the
   * napplet CSP (measured: Chromium sends a prerender GET and resolves and
   * connects for the other two; Firefox resolves dns-prefetch; WebKit connects
   * for preconnect), so a napplet can push data into a URL or host name. The
   * shared Trusted Types `default` policy and pinned `rel` / `relList` /
   * attribute writers reject those relations before any napplet script runs,
   * and the host rejects static hint markup before load
   * (`assertNappletHasNoResourceHint`). Also removes `XSLTProcessor`.
   *
   * **On by default.** Set `false` only for a napplet you fully trust; the
   * opt-out logs a `[KEHTO_REALM_LOCK_OPT_OUT]` warning. It adds the same Trusted
   * Types directives as {@link NappletExperimentalOptions.nestedContextLock},
   * with the same framework cost, and refuses napplets whose own markup carries
   * a hint.
   *
   * @see docs/policies/NIP-5D-CONFORMANCE.md — "Resource hints"
   */
  readonly resourceHintLock?: boolean;
}

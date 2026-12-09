/**
 * Default-on decision for the realm locks (the napplet iframe security policy). Every lock is on unless the host
 * sets it to `false`; an omitted flag never weakens a napplet. Turning a lock off is loud: the host realm gets one
 * `[KEHTO_REALM_LOCK_OPT_OUT]` warning per lock, so a deliberate opt-out stays visible without flooding the console.
 *
 * @see docs/policies/EXPERIMENTAL.md — "Realm locks are on by default"
 * @see docs/compatibility.md — `KEHTO_REALM_LOCK_OPT_OUT`
 */

import type { NappletExperimentalOptions } from './napplet-experimental.js';

/** Stable identifier of the opt-out warning, for log filters and docs/compatibility.md. */
export const REALM_LOCK_OPT_OUT_WARNING_ID = 'KEHTO_REALM_LOCK_OPT_OUT';

/** The realm-lock decision for one napplet, with every lock resolved to a boolean. */
export interface ResolvedNappletRealmLocks {
  /** The napplet realm cannot create a nested browsing context. */
  readonly nestedContextLock: boolean;
  /** The napplet realm cannot add CSP-exempt resource hints. */
  readonly resourceHintLock: boolean;
}

type RealmLockName = keyof ResolvedNappletRealmLocks;

const LOST_PROTECTION: Readonly<Record<RealmLockName, string>> = {
  nestedContextLock: 'nothing prevents it creating iframes, whose fresh realms escape the napplet CSP and the capability sweep (a live RTCPeerConnection included); the shell revokes a napplet only after it sees a child, which has already run and may already have exfiltrated private data',
  resourceHintLock: 'it can now add <link rel="dns-prefetch" | "preconnect" | "prerender">, which browsers act on outside the napplet CSP, and leak data in a host name or URL',
};

const warned = new Set<RealmLockName>();

/**
 * Resolve the realm locks for one napplet. A lock is off only when the host sets it to `false`.
 *
 * @param experimental - The host's per-napplet options; omitted flags mean "on"
 * @returns Each lock as a boolean
 * @example
 * ```ts
 * resolveNappletRealmLocks(undefined); // { nestedContextLock: true, resourceHintLock: true }
 * resolveNappletRealmLocks({ resourceHintLock: false }); // { nestedContextLock: true, resourceHintLock: false }
 * ```
 */
export function resolveNappletRealmLocks(experimental: NappletExperimentalOptions | undefined): ResolvedNappletRealmLocks {
  return {
    nestedContextLock: experimental?.nestedContextLock !== false,
    resourceHintLock: experimental?.resourceHintLock !== false,
  };
}

/**
 * Warn, once per lock per host realm, that a host turned a realm lock off. The default path stays quiet; only an
 * explicit `false` reaches the console. The text names the lost protection and how to restore it, never napplet
 * content.
 *
 * @param locks - The resolved locks for the napplet being prepared
 * @param warn - Sink for the warning; defaults to `console.warn`
 * @example
 * ```ts
 * const locks = resolveNappletRealmLocks(options.experimental);
 * warnNappletRealmLockOptOut(locks);
 * ```
 */
export function warnNappletRealmLockOptOut(
  locks: ResolvedNappletRealmLocks,
  warn: (message: string) => void = (message) => console.warn(message),
): void {
  for (const name of Object.keys(LOST_PROTECTION) as RealmLockName[]) {
    if (locks[name] || warned.has(name)) continue;
    warned.add(name);
    warn(`[${REALM_LOCK_OPT_OUT_WARNING_ID}] SECURITY: experimental.${name} is turned off, so this napplet is NOT isolated: ${LOST_PROTECTION[name]}. Only do this for a napplet you fully trust. Set experimental.${name} to true (or leave it out; Paja: --nested-context-lock on) to restore the default. Warned once per lock per page; see docs/compatibility.md.`);
  }
}

/**
 * Forget which opt-out warnings were issued. Test-only: lets one suite assert the once-per-lock rate limit.
 *
 * @internal
 */
export function resetNappletRealmLockOptOutWarnings(): void {
  warned.clear();
}

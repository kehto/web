/**
 * Nested-context tripwire (kehto/web#381). NIP-5D (nostr-protocol/nips#2303 at a3b2cfbe) says a napplet MUST NOT
 * create a child browsing context and a shell MUST treat one (its Window `length` above zero) as evidence the verified
 * document was replaced. So this runs for every observed napplet, whatever the realm locks say: the locks are the
 * SHOULD-level prevention a host may opt out of, this is the MUST-level detection it may not. The transport checks on
 * events it already handles, the frame's `load` and each envelope from the bound port, so there is no polling.
 * Detection, not prevention: a child created and removed between two of those events goes unseen, and one that is seen
 * has already run once.
 *
 * @see docs/policies/NIP-5D-CONFORMANCE.md — "Nested browsing contexts"
 */

/**
 * Whether a napplet window currently holds a child browsing context. Reading `length` is allowed across
 * origins; a detached or inaccessible Window reports no children.
 *
 * @param win - The napplet's Window
 * @returns True when the napplet holds at least one child frame
 */
export function hasNestedContext(win: Pick<Window, 'length'> | null | undefined): boolean {
  try {
    return typeof win?.length === 'number' && win.length > 0;
  } catch {
    return false;
  }
}

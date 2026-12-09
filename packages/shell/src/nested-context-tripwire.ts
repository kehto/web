/**
 * Revocation backstop for the default-on nested-context lock (kehto/web#381). Under the lock a napplet has no legitimate
 * child browsing context, so a non-zero `window.length` on its Window means some creation path got past the lock
 * (the XSLT path closed in this change was one). The transport checks on events it already handles, the frame's
 * `load` and each envelope from the bound port, so there is no polling and no check for napplets a host opted out. Detection,
 * not prevention: a child created and removed between two of those events goes unseen, and one that is seen has
 * already run once.
 *
 * @see docs/policies/NIP-5D-CONFORMANCE.md — "Nested browsing contexts"
 */

const lockedWindows = new Set<string>();
const optedOutWindows = new Set<string>();

/**
 * Record whether a window was admitted with the nested-context lock. Admission calls this for every document it
 * commits, so a later admission under the same window id replaces the mark. `false` records a host opt-out, which a
 * later `observeFrame` without an explicit option leaves alone.
 *
 * @param windowId - The admitted window
 * @param locked - Whether its document runs with the nested-context lock
 */
export function setNestedContextLocked(windowId: string, locked: boolean): void {
  if (locked) {
    lockedWindows.add(windowId);
    optedOutWindows.delete(windowId);
  } else {
    lockedWindows.delete(windowId);
    optedOutWindows.add(windowId);
  }
}

/**
 * Apply the default for a frame the host observes without saying whether it is locked: the lock is on by default, so
 * the window is marked locked unless admission already recorded an opt-out for it.
 *
 * @param windowId - The observed window
 */
export function defaultNestedContextLocked(windowId: string): void {
  if (!optedOutWindows.has(windowId)) lockedWindows.add(windowId);
}

/**
 * Drop every mark for a window that was torn down, so a reused window id starts from the default.
 *
 * @param windowId - The retired window
 */
export function forgetNestedContextLock(windowId: string): void {
  lockedWindows.delete(windowId);
  optedOutWindows.delete(windowId);
}

/**
 * Whether a window runs under the nested-context lock.
 *
 * @param windowId - The window to check
 * @returns True when the tripwire applies
 */
export function isNestedContextLocked(windowId: string): boolean {
  return lockedWindows.has(windowId);
}

/**
 * Whether a locked napplet window currently holds a child browsing context. Reading `length` is allowed across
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

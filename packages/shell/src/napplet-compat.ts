/**
 * Kehto compatibility layers a shell can keep or drop per napplet.
 *
 * Each flag names one retained path for napplets built before a contract
 * change. Every path is also an entry in `docs/compatibility.md`, where its
 * warning, tests and removal prerequisites are tracked. A flag set to `false`
 * removes that path from the injected binding; the canonical behavior is
 * unaffected either way.
 *
 * @example
 * ```ts
 * const strict: NappletCompatOptions = { intentOverInc: false };
 * ```
 * @see docs/compatibility.md
 */
export interface NappletCompatOptions {
  /**
   * Deliver a canonical `intent.deliver` to an exact-topic `inc.on` listener
   * when the napplet registered no `intent.onDelivery` handler
   * (`KEHTO_COMPAT_INTENT_INC`). Napplets built against bindings older than
   * NAP-INTENT delivery receive intents this way.
   *
   * On by default, so existing napplets keep working. NAP-INC (napplet/naps
   * `005a70f`, #162) describes INC as napplet-to-napplet only: "the runtime
   * offers its own capabilities through their own domains, never through INC
   * topics". The wire already conforms (hosts send only `intent.deliver`);
   * this fallback is local to the binding. A shell that wants `inc.on` to
   * observe nothing but routed `inc.event` messages sets this to `false`.
   * Intents then wait, buffered, for an `intent.onDelivery` handler.
   */
  readonly intentOverInc?: boolean;
}

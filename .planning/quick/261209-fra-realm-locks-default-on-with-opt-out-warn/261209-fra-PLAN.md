---
quick_id: 261209-fra
slug: realm-locks-default-on-with-opt-out-warn
status: in-progress
---

# Realm locks default-on, opt-out with a strong warning

Make the iframe security policy (realm locks: `nestedContextLock` + `resourceHintLock`) the default in
`@kehto/shell` and Paja. Opting out stays possible but is loud.

Spec check: napplet/naps@005a70f — no NAP governs nested browsing contexts or resource hints; this remains a
documented NIP-5D spec-gap host-hardening decision (docs/policies/NIP-5D-CONFORMANCE.md).

## Tasks

1. Shell: one resolver `resolveNappletRealmLocks(experimental)` (undefined -> on, only explicit `false` turns a
   lock off). Route `needsTrustedTypes`, `renderNappletRealmLock`, `prepareNappletSrcdoc`, `admitBrowserDocument`
   and the `observeFrame` tripwire through it. Default path runs the static frame/hint scans itself.
   Explicit opt-out emits `[KEHTO_REALM_LOCK_OPT_OUT]` console.warn once per lock per host realm.
   Tripwire: admission records explicit opt-outs so a later `observeFrame()` with no option cannot re-lock.
2. Paja: tri-state default `auto` -> `on` (options, navigateFrame); dev `--target-url` path gets the locks too.
   CLI stderr warning for `off`/`auto`; Security sidebar drops "(experimental)", shows a strong warning
   (role=alert) whenever the effective choice is off/auto.
3. Tests: unit (resolver, warning id/text/frequency, canonical silence, Paja default, CLI warning, GUI warning),
   conformance guard update, e2e screenshots (default-on + opted-out warning).
4. Docs: EXPERIMENTAL.md, NIP-5D-CONFORMANCE.md, compatibility.md (new `KEHTO_REALM_LOCK_OPT_OUT` entry, rewrite
   `NIP5D_TRUSTED_TYPES_REQUIRED`), READMEs, docs/packages, JSDoc; changesets (minor shell + paja).
5. Gates: build, type-check, test:unit, docs:check, aislop, full test:e2e. PR with inline screenshots.

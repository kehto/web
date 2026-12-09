---
quick_id: 261209-fra
status: complete
---

# Summary: realm locks default-on, warned opt-out

- `@kehto/shell`: `resolveNappletRealmLocks` (omitted = on) resolves the locks at the host boundary in
  `prepareNappletSrcdoc`, `admitBrowserDocument` and `observeFrame` (tripwire remembers admission opt-outs).
  Both entry points scan bytes themselves. Explicit `false` logs `[KEHTO_REALM_LOCK_OPT_OUT]` once per lock per page.
  Low-level renderers (`renderNappletRealmLock`, `needsTrustedTypes`, prelude) stay literal.
- `@kehto/paja`: default `auto` -> `on`; dev targets locked too; `off`/`auto` warn `[KEHTO_PAJA_FRAME_LOCK_WEAKENED]`
  on CLI stderr, host console and as a role=alert banner; sidebar drops "(experimental)", shows "Host default (x)".
- Docs: EXPERIMENTAL.md ("off by default, until it graduates"), NIP-5D-CONFORMANCE.md, compatibility.md
  (`KEHTO_REALM_LOCK_OPT_OUT` entry; `NIP5D_TRUSTED_TYPES_REQUIRED` rewritten), shell/paja docs. Minor changesets.
- Tests: unit (shell 392, paja 971, guard 52), e2e lock batteries pass locks explicitly; new
  `paja-frame-lock-default.spec.ts` with screenshots.
- Spec: napplet/naps@005a70f has no NAP for nested contexts/resource hints — documented spec-gap host hardening.

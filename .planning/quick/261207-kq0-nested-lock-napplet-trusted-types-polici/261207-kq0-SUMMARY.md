---
quick_id: 261207-kq0
status: complete
date: 2026-12-07
---

# Summary: realm locks tolerate napplet-registered Trusted Types policies

- `installDefaultPolicy` (`packages/shell/src/napplet-realm-lock.ts`) registers `default` natively, then pins a
  stand-in `createPolicy` (non-writable, non-configurable) on `TrustedTypePolicyFactory.prototype` and the
  `trustedTypes` instance. Non-`default` names get a frozen policy whose methods run the napplet callback and
  return plain strings, so every sink still passes through Kehto's `default` policy. `Reflect.apply`, `String`,
  `Object.freeze` are captured at prelude time. CSP directive unchanged.
- Svelte 5.60.2 fixture (`tests/fixtures/napplets/svelte-trusted-types`) and
  `tests/e2e/shell-trusted-types-policies.spec.ts`: Svelte mounts under each lock combination with no error
  (red before the fix); native `createPolicy` unrecoverable (delete, reassignment, defineProperty, prototype
  walk, patched call primitives).
- Policy-routed batteries: 18 frame vectors (`shell-csp.spec.ts`) and 17 hint vectors
  (`shell-resource-hints.spec.ts`), all refused with Kehto's rejection under the lock; lock-off controls prove
  the vectors live.
- Docs: `docs/compatibility.md`, `docs/policies/EXPERIMENTAL.md`, `docs/policies/NIP-5D-CONFORMANCE.md`,
  `docs/packages/paja.md`, `napplet-experimental.ts` JSDoc. Changeset: `@kehto/shell` + `@kehto/paja` patch.
- Gates: build, type-check, 4651 unit tests, docs:check, aislop 100/100, full Playwright suite (Chromium): 190 passed; 2 Paja WebRTC specs fail identically on origin/main (environment).
- Environment note: pnpm fetches fail with EBADF under Node 26 here; ran tooling on a scratchpad Node 22.
- Not run: Firefox/WebKit; frameworks other than Svelte 5.

---
quick_id: 261206-inc
status: complete
spec: napplet/naps master @ 005a70fd3e3f80f8221219c298c3a74170735b82 (napplet/naps#162)
---

# Summary

- Runtime: undeliverable channel message closes that channel with `delivery failed` for both
  endpoints; broadcast is per-peer. `SendToNapplet` return widened to `boolean | void`.
- Shell: adapter reports a missing port; binding keeps the overflow reason;
  `compat.intentOverInc` opt-out (default on) for `KEHTO_COMPAT_INTENT_INC`.
- Mocks: `shellStateGet` retired (minor); five master refs to `005a70fd3e3f`. Conformance pin moved.
- Docs: four guarded INC docs, compatibility register, shell/runtime package docs.
- Runtime also fails `inc.channel.open` as `target unavailable` when the target's transport
  reports `false` for `inc.channel.opened`; `packages/shell/src/inc-unbound-port.test.ts` runs
  that over real ports. Six of the new tests fail against main's `inc-handler.ts`.
- Dependencies: `@napplet/core` 0.46.0 / `@napplet/nap` 0.45.1 reached npm and JSR during the
  task, so the host line moved in this branch (core peers `<0.47.0`; nap ranges and floors
  unchanged). The regenerated operation inventory differs only in its version header.
- Gates: build, type-check, 4645 unit tests, docs:check, aislop 100/100, `audit:naps` (the five
  master rows current). e2e: see the PR body for the browser run.
- Not done: host filter `drop` of channel traffic still drops silently (documented); `reason` on
  `inc.channel.close` is an upstream wire gap.

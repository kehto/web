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
- Gates: build, type-check, 4641 unit tests, docs:check, aislop 100/100.
- Forward-compat: with `@napplet/core@0.46.0` / `@napplet/nap@0.45.1` tarballs packed from
  napplet/web main, build and type-check pass and 4637/4641 unit tests pass; the four failures are
  the guards that pin installed versions to the published registry. Peer ranges are not widened
  here; that bump follows publication.
- Not done: host filter `drop` of channel traffic still drops silently (documented); `reason` on
  `inc.channel.close` is an upstream wire gap.

---
quick_id: 261222-t7h
status: complete
issue: kehto/web#574
spec: napplet/naps master @ 005a70fd3e3f80f8221219c298c3a74170735b82 naps/NAP-INC.md
---

# Exclude the sending endpoint from INC channel broadcasts

The runtime checks for a distinct peer during broadcasts and when sending
`peer destroyed`. A channel to the same endpoint stays open for direct emits.
Two registrations with the same manifest and artifact remain distinct.
The behavior conforms to NAP-INC's channel management and identity rules.

All three new unit cases failed on `cce65053` and passed on `375c9709`.
The browser regression uses two instances of the same napplet. Both lines
of the issue's reproducer now print `[ 'other' ]` with the built runtime.

Build, type checks, CSP, docs and 4,730 unit tests passed. V8 recorded both
outcomes of both changed conditions. Playwright passed 216 tests and
skipped the opt-in external suite.
The quality score was 100/100. The advisory floorplan check reported existing
description drift.

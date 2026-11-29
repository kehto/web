---
quick_id: 261129-ugt
slug: nip5d-hello-fault-teardown
status: complete
date: 2026-11-29
branch: fix/nip5d-hello-fault-teardown
authority: nostr-protocol/nips#2303 head 15b70445009c0eda10e71afea9426d4d21c77577 (dskvr/nips#25)
---

# Summary: NIP-5D bootstrap-fault teardown

Conformant with dskvr/nips#25 at 15b7044.

- Shell: every rejected window-level message closes all ports it transferred
  (`rejectWindowMessage`/`closeTransferredPorts`); pre-handoff faults revoke at once and a
  later valid hello never binds. One warning when a host has no `onNappletRevoked`.
- Paja: launcher host messages before the handoff reach the bridge as a fault (was
  drop-and-wait); stray ports on handled launcher messages are closed.
- Conformance: optional `TargetSession.loadFaultedProbe` + `BootstrapFault`, check
  `nip5d/hello-fault`, mutation `wait-after-hello-fault`, `NIP5D_REF` -> 15b7044.
- Docs: policy port-bound section, launcher allowlist row, harness exception row,
  conformance package docs; changesets for shell (patch), paja (patch), conformance (minor).

Verification: build, type-check, test:unit (347 files / 4627 tests), docs:check,
aislop 100/100 (one pre-existing warning in browser-llm-panel.ts), Playwright:
conformance.spec + conformance-mutations.spec (14/14 on final build), nip5d-port-binding,
paja-intent-links, evil-suite, paja-single-window, paja-runtime-pointer (52 passed, 1 skipped).

Not proven: the conformance check cannot observe port closure (no portable signal to the
sender); unit tests cover it. Not run: full e2e suite, Firefox/WebKit.

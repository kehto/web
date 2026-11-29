---
quick_id: 261129-ugt
slug: nip5d-hello-fault-teardown
date: 2026-11-29
authority: nostr-protocol/nips#2303 head 15b70445009c0eda10e71afea9426d4d21c77577 (dskvr/nips#25)
---

# Resolve NIP-5D bootstrap-fault teardown (dskvr/nips#25)

Spec (5D.md §Identity): "A `napplet.hello` is valid only if it carries exactly one
transferred port. Before the handoff, a `napplet.hello` carrying no port or several
ports, or any other window-level message from the iframe, is a bootstrap fault. The
shell MUST close every port the message transferred, MUST NOT bind an identity, and
MUST remove the iframe. It MUST NOT drop the message and keep waiting."

## Gaps found

1. `packages/shell/src/nip5d-transport.ts` `helloFailure` closes transferred ports only
   for a hello with the wrong port count. A non-hello window message (pre- or
   post-handoff) and a post-bind second hello revoke without closing the ports they carried.
2. `packages/paja/src/browser-nip5d-host.ts` drops a `paja.intent.launcher.*` message
   from the launcher frame before its handoff and keeps waiting (drop-and-wait).
3. Removal of the iframe depends on `ShellAdapter.onNappletRevoked`; a host without
   it leaves the frame in the document with no diagnostic.
4. `@kehto/conformance` has no check for bootstrap faults; its NIP-5D ref is `f60550c`.

## Tasks

1. Shell: close every transferred port on every window-level failure path; warn once
   when a revocation happens and the host has no `onNappletRevoked`. Unit tests assert
   `close()` on each transferred port for each fault, that a later valid hello after a
   fault never binds, and the warning.
2. Paja: forward pre-handoff launcher messages to the bridge (bootstrap fault → revoke
   and remove); close stray ports on handled launcher messages. Unit test.
3. Conformance: optional `TargetSession.loadFaultedProbe`, Kehto implementation inserts a
   host-owned fault script before the bootstrap; new check `nip5d/hello-fault`; mutation
   `wait-after-hello-fault` proving the check; bump `NIP5D_REF` to `15b7044`.
4. Docs: NIP-5D-CONFORMANCE.md port-bound section, conformance package docs/README,
   changesets (shell, paja, conformance).
5. Gates: build, type-check, test:unit, docs:check, aislop, relevant e2e.

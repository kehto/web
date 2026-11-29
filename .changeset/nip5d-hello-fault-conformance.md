---
'@kehto/conformance': minor
---

Add the `nip5d/hello-fault` check and its `wait-after-hello-fault` mutation. The check needs the new optional `TargetSession.loadFaultedProbe(spec, fault)` and the exported `BootstrapFault` type; targets without the method skip it. The NIP-5D authority (`NIP5D_REF`) moves to nostr-protocol/nips#2303 head `15b7044`.

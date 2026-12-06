---
quick_id: 261206-inc
spec: napplet/naps master @ 005a70fd3e3f80f8221219c298c3a74170735b82 naps/NAP-INC.md (napplet/naps#162)
upstream: napplet/web#372 (@napplet/core 0.46.0, @napplet/nap 0.45.1, not on npm at planning time)
---

# Chase NAP-INC to napplet/naps 005a70f (#162)

Wire unchanged. #162 retires virtual-relay leftovers (`shell:*` topics, shell-internal INC topics),
makes payloads projection-defined and delivered unchanged, and requires a channel limit to close
that channel with a `reason` for both endpoints instead of dropping.

Trace of `inc.channel.emit` / `inc.channel.broadcast`, port to `postToNapplet`: budget and legacy
gate already exempt (#549), ACL null/null. Left: `postToNapplet` returns `false` silently when
the peer has no port; a throwing transport aborts a broadcast mid-fan-out; a host
`filterNappletMessage` `drop`.

## Tasks

1. Runtime: `SendToNapplet` may return `false`; undeliverable `inc.channel.event` closes that
   channel with `reason: "delivery failed"` for both endpoints; broadcast per-peer, on a snapshot.
2. Shell: adapter returns the `postToNapplet` result; binding keeps its `buffer overflow`
   terminal record; `compat.intentOverInc` (default on) gates `KEHTO_COMPAT_INTENT_INC`.
3. Mocks/conformance: retire `MOCK_INC_TOPICS.shellStateGet`; master refs to `005a70fd3e3f`.
4. Docs: guarded INC docs, compatibility register (`KEHTO_INC_SHELL_TOPICS_RETIRED`, channel
   limits), stale `injectEvent` doc, `filterNappletMessage` note. Changesets.
5. Prove core 0.46.0 / nap 0.45.1 forward-compat from tarballs; move the host line once published
   (it was, mid-task).

Out of scope: new rate/size limits; closing on a host filter `drop`; #550 / #552 recheck.

---
"@kehto/firewall": patch
"@kehto/runtime": minor
"@kehto/shell": minor
---

Add experimental `bridge.mountWasm` and an INC-only `bridge.attachHostPeer` on
main-placement shells. Supply a trusted toolkit and an explicit host policy.
A signed kind 1063 snapshot or a pinned local bundle starts in a dedicated
guest worker after admission. Each instance uses the existing runtime,
approval, ACL and teardown paths. Hosts matching `SessionEntry.provenance`
exhaustively should account for `wasm` and `host-peer` and handle
`endpoint-failed` revocations.

The shell uses the toolkit's `canDeliver` checks before mixed INC topic
fanout. Other bridges can opt into `RuntimeAdapter.canDeliverIncEvent`.
A rejected channel delivery closes the affected channel with a reason.

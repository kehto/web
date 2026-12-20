---
"@kehto/firewall": patch
"@kehto/runtime": minor
"@kehto/shell": minor
---

Add a browser binding for the experimental WASM projection. Main-placement
shells can use `bridge.mountWasm` and an INC-only `bridge.attachHostPeer`.
Supply a trusted toolkit and an explicit host policy.
A signed kind 1063 snapshot or a pinned local bundle starts in a dedicated
guest worker after admission. Each instance uses the existing runtime,
approval, ACL and teardown paths. Hosts matching `SessionEntry.provenance`
exhaustively should account for `wasm` and `host-peer` and handle
`endpoint-failed` revocations.

The shell uses the toolkit's `canDeliver` checks before mixed INC topic
fanout. Other bridges can opt into `RuntimeAdapter.canDeliverIncEvent`.
A rejected channel delivery closes the affected channel with a reason.

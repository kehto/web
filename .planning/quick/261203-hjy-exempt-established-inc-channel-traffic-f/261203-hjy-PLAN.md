---
quick_id: 261203-hjy
issue: kehto/web#547
spec: napplet/naps master @ 377bf939c6c906817084b43dd21d424de646dbc2 naps/NAP-INC.md (Channel management); amendment pending (napplet/naps discussion #161)
---

# Exempt established NAP-INC channel traffic from the dispatch budget

NAP-INC: "The shell MUST forward `inc.channel.emit` messages to the channel peer as
`inc.channel.event`" and "MUST NOT perform per-message validation on channel messages after
open". Today the permission coordinator charges every `inc.*` envelope, including
`inc.channel.emit`/`inc.channel.broadcast`, against the shared storage/INC/config temporal
budget and silently drops them on exhaustion. The legacy firewall gate can also drop them.

## Tasks

1. `packages/runtime/src/runtime.ts`: treat `inc.channel.emit` and `inc.channel.broadcast` as
   established-channel traffic: skip `permissions.charge` and the legacy firewall gate.
   `inc.channel.open` stays charged (NAP-INC: "The runtime SHOULD rate-limit opens").
2. Tests (`permission-dispatch-budget.test.ts`, `legacy-firewall-gate.test.ts` or dispatch):
   exhausted budget → channel emit/broadcast still delivered, not reported to onRateLimit;
   `inc.channel.open` still denied with `rate limit exceeded`; legacy reject rule for the
   opClass does not drop channel traffic.
3. Docs: runtime README / docs referencing the INC budget; changeset (@kehto/runtime patch).

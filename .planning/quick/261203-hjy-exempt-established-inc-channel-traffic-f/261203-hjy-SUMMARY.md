---
quick_id: 261203-hjy
status: complete
issue: kehto/web#547
---

# Summary

- `runtime.ts`: `inc.channel.emit` / `inc.channel.broadcast` skip `permissions.charge` and the
  legacy Firewall gate (`isEstablishedIncChannelTraffic`). `inc.channel.open` stays charged.
- Tests: exhausted budget still delivers 100 emits, a broadcast and a reply with no
  `onRateLimit` report, then denies a new open with `rate limit exceeded`; a legacy adapter
  rejecting `inc.channel.*` never sees channel traffic. Both fail on main.
- Docs: `docs/firewall-approvals.md`; changeset `@kehto/runtime` patch.
- Spec: NAP-INC master 377bf93 (Channel management, auth-on-open); amendment pending upstream
  (napplet/naps discussion #161).
- Gates: build, type-check, 4629 unit tests, docs:check, aislop 100/100.

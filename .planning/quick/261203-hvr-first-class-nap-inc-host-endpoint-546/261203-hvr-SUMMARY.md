---
quick_id: 261203-hvr
status: complete
issue: kehto/web#546
---

# Summary

- `Runtime.registerIncHostEndpoint({ deliver, maxChannels? })` -> `{ id, disposed, send, dispose }`
  (`inc-host-endpoint.ts`); INC handler generalized to `IncEndpointKey` (window id | host route
  object); host ids from the same never-reused pool (`inc-endpoints.ts`).
- Re-entrant host sends/dispose deferred until the outermost INC operation ends; broadcast/emit
  iterate snapshots; host `deliver` throw on `opened` -> `target unavailable`.
- Authority: NAP-INC draft napplet/naps#162 @ 9193bc14. Channels only (user decision): topic sends throw;
  a host deliver throw on a channel event closes it with `delivery failed` (no silent drop).
- Spec-gap decision recorded (draft still names "a live napplet endpoint" as the target).
- Tests: 17 unit (`inc-host-endpoint.test.ts`, re-entrancy test mutation-checked), static guard
  updated, e2e channel round trip host <-> real iframe napplet through `bridge.runtime`.
- Gates: build, type-check, 4670 unit tests, docs:check, aislop 100/100, e2e 48 passed (nap-inc, paja-single-window, storage, theme, firewall-approvals, conformance).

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
- Spec-gap decision recorded (NAP-INC master 377bf93: target "a live napplet endpoint").
- Tests: 17 unit (`inc-host-endpoint.test.ts`, re-entrancy test mutation-checked), static guard
  updated, e2e host endpoint <-> real iframe napplet through `bridge.runtime`.
- Gates: build, type-check, 4663 unit tests, docs:check, aislop 100/100, e2e 40 passed.

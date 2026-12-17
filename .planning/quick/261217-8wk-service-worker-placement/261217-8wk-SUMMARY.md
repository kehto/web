---
quick_id: 261217-8wk
status: complete
branch: feat/service-worker-placement
---

# Quick 261217-8wk summary: services in their own workers (#568 phase 2)

- Runtime: optional `planRelayOperationAsync`; pending plans are cancelled by close, a newer
  subscribe, or a replaced source; planner failure reports `relay service unavailable`.
  Query collection moved to `relay-query.ts`.
- Shell: `servicePlacement` / `serviceWorkers`, forwarding service with per-request routes,
  service worker core + `@kehto/shell/service-worker.js`, `attachMediaPort`,
  `getServiceWorkerStats`, three policy fields with ceilings, fail-closed validation.
- Bug found by the benchmark and fixed: live relay execution routes were evicted by piled-up
  relay.close routes (66% firehose delivery at 64 modules); regression test added.
- Tests: 21 shell unit tests, 7 runtime unit tests, guard updates, e2e placement spec (relay in
  4 arms, audio port), relay-heavy bench scenario.
- Gates: build, type-check, test:unit (354 files / 4727 tests), docs:check, e2e 23/23,
  aislop 100/100 (one pre-existing warning).

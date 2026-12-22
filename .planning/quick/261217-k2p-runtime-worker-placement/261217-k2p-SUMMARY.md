---
quick_id: 261217-k2p
status: complete
---

# Summary: runtime worker placement (#568 phase 1)

Shipped `experimental.runtimePlacement: 'worker'` in @kehto/shell: frame host on main, runtime
worker owning napplet ports, link protocol, mirrored sync hooks, ordered storage writes, link calls
with timeout and cancel-on-revoke, proxy host services, setup module, fail-closed policy hooks,
revoke deadline and terminate fallback, per-batch nested-context checks.

Verification: build, type-check, test:unit (4698 passed), docs:check, e2e 208 passed / 1 failed
(conformance-ui debounce, unrelated to this change; fails locally on re-run), runtime-placement e2e
7/7 in both placements, aislop findings in new files cleared.

Benchmark (headless full Chromium 147, 3 runs, 100 Hz, 256 B): main-thread busy at 192 modules
24.3% (main) vs 1.2% (worker). RTT p99 rises at 192 in both placements: napplet renderers saturate.

Deferred: Paja worker placement, phase 2 (services in own workers), phase 3 (shards), per-engine
measurement of worker-terminate surfacing as port close, wubl#109 sweep itself.

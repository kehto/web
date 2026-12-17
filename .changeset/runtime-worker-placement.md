---
"@kehto/shell": minor
---

Add experimental off-main-thread runtime placement (kehto/web#568, phase 1).
`createShellBridge(adapter, { experimental: { runtimePlacement: 'worker' } })`
keeps frames, `napplet.hello` and the NIP-5D frame checks on the main thread and
moves napplet ports, routing, ACL, INC and worker-capable services into a runtime
worker shipped as `@kehto/shell/runtime-worker.js`. The default `'main'` path is
unchanged. `NappletRevocationReason` gains `runtime-worker-failed`, so an
exhaustive `switch` over it needs a new case. `ShellBridge` gains
`runtimePlacement`, `syncHostState()` and `getRuntimeWorkerStats()`, and
`BrowserDeps` gains an optional `storage`.

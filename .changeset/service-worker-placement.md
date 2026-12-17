---
"@kehto/shell": minor
"@kehto/runtime": minor
---

Run services in their own workers (kehto/web#568, phase 2).
`createShellBridge(adapter, { experimental: { runtimePlacement: 'worker', servicePlacement: { relay: 'worker' }, serviceWorkers: { relay: { module } } } })`
starts the service in a dedicated worker (`@kehto/shell/service-worker.js`, or
your own bundle with `startServiceWorker`) and forwards `(windowId, message)`,
relay plans, relay executions and lifecycle calls to it over an ordered link from
the runtime worker. `bridge.attachMediaPort` hands an `AudioWorkletNode.port`
to the runtime worker or a service worker, and `bridge.getServiceWorkerStats`
reports their busy time. `RuntimeWorkerPolicy` gains `serviceStartTimeoutMs`,
`servicePlanTimeoutMs` and `maxPendingServiceRequests`, each with a ceiling.

`@kehto/runtime`: `RelayPlanningServiceHandler` gains an optional
`planRelayOperationAsync`, which the runtime awaits for a relay service in
another thread; a failed planner is reported as `relay service unavailable`
(`RELAY_SERVICE_UNAVAILABLE`), never as a denial. Services without it are unchanged.

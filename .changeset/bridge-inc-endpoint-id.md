---
"@kehto/shell": minor
---

Add `bridge.getIncEndpointId(windowId)`, which resolves the NAP-INC endpoint identifier the runtime assigned to a window in either placement. A host that opens channels from its own endpoint needs that id as the `inc.channel.open` target. Until now it could only read it from `bridge.runtime.getIncEndpointId`, which throws `[KEHTO_RUNTIME_IN_WORKER]` in `runtimePlacement: 'worker'`. In worker placement the lookup goes over the ordered link, so it settles after any bind posted before it. It resolves `undefined` before the window's hello is bound, after the window is gone, and once the worker has stopped.

---
"@kehto/runtime": patch
---

Exclude the sending endpoint from `inc.channel.broadcast` when it has a
channel to itself. Direct emits on that channel still work. When an endpoint
is destroyed or replaced, only surviving peers receive `peer destroyed`.

---
"@kehto/runtime": minor
---

NAP-INC channel limits (napplet/naps#162 @ `005a70f`): `SendToNapplet` may now return `false` (or throw) when it could not hand a message to a napplet. An undeliverable `inc.channel.event` closes that one channel and sends `inc.channel.closed` with `reason: "delivery failed"` to both endpoints; `inc.channel.broadcast` delivers or closes each peer channel on its own and no longer stops at the first failing peer. An `inc.channel.open` whose target cannot take `inc.channel.opened` fails as `target unavailable`. Adapters that return nothing behave as before.

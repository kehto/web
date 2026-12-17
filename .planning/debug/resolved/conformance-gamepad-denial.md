---
status: resolved
trigger: Both full-profile variants reported zero firewall rejections for gamepad.subscribe.
created: 2026-12-13
updated: 2026-12-13
---

# Gamepad denial probe completed before delivery

The frame sent two subscriptions. The first came from the binding at startup.
Its snapshot stayed in the probe inbox. The second came from the explicit
firewall test. A match on message type alone consumed the first snapshot,
allowing teardown before the port delivered the second subscription.

Delaying the second send reproduced the missing host entry and both failed
checks in Chromium. The fix observes uncorrelated traffic for the entire
existing window and checks the host evidence. Correlated requests still end
the wait on a matching ID. There is no runtime or wire change.

The full browser replay moved from 194 passes and four failures to 196 passes
and two failures with 22 skips in both runs. Both shell modes reported a
blocked state, consistent with napplet/naps NAP-GAMEPAD PR 130 at
`0b28f77e3dfa0f07dd7c0f9d61a7090ee99f3a5e`. The two independent upload
catalog failures remain visible and are tracked in napplet/web#383 and
kehto/web#518.

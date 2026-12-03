---
quick_id: 261203-hvr
issue: kehto/web#546
spec: napplet/naps master @ 377bf939 naps/NAP-INC.md ("inter-napplet rather than inter-frame ... does not require every implementation target to be modeled as a browser frame"); amendment pending (napplet/naps discussion #161)
stacked_on: feat/548-inc-capabilities
---

# First-class NAP-INC host endpoint

A shell that owns a resource napplets stream to cannot be an INC peer without a loopback
session (fake frame, extra structured clone, napplet channel cap).

## API

`Runtime.registerIncHostEndpoint({ deliver, maxChannels? }) -> IncHostEndpoint`
`{ id, disposed, send(message), dispose() }`.

## Decisions

- Separate key space: host endpoints are internal objects, never strings, so they cannot
  collide with host-chosen window ids and never touch SessionRegistry/handleMessage.
- Identifier minted from the same issued set: unique, never reused, reserved after dispose.
- Same handlers, routing and ordering as napplet endpoints. Host sends made while the runtime
  is delivering (re-entrant `deliver`) are queued and run after the current operation, so the
  opener still gets `inc.channel.open.result` before any `inc.channel.event`.
- Trust: host sends skip ACL and the dispatch budget (host-originated). A napplet opening a
  channel still needs `inc:channel`; a host opening one to a napplet requires the target's
  `inc:channel`.
- `maxChannels`: default 32, integer 1..4096 (hard ceiling), RangeError otherwise.
- `deliver` throwing: fails `inc.channel.opened` as `target unavailable`; elsewhere swallowed.
- `dispose()` closes channels with `peer destroyed` to peers, drops subscriptions; idempotent.
  `runtime.destroy()` disposes every host endpoint.
- Spec gap: NAP-INC says the target must have "a live napplet endpoint". A host endpoint is a
  runtime-attested endpoint with no wire change; recorded in source/tests/docs; upstream
  amendment is in progress by the spec author.

---
'@kehto/runtime': minor
---

Add `Runtime.registerIncHostEndpoint({ deliver, maxChannels? })`: a first-class shell-side NAP-INC channel peer that opens, accepts and uses channels with no frame, origin registration or synthetic hello. It never subscribes or emits on topics, which NAP-INC keeps napplet-to-napplet. It gets a never-reused identifier, the same routing and ordering as napplet endpoints (sends made inside `deliver` run after the current operation), and its own channel bound (default 32, at most 4096). A `deliver` throw on a channel event closes that channel with `reason: 'delivery failed'` instead of dropping it. `dispose()` closes its channels with `inc.channel.closed` `{ reason: 'peer destroyed' }`; `destroy()` disposes every host endpoint. Exports `IncHostEndpoint`, `IncHostEndpointOptions`, `IncHostInboundMessage`, `IncHostOutboundMessage`, `DEFAULT_INC_HOST_MAX_CHANNELS` and `MAX_INC_HOST_CHANNELS`.

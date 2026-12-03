---
'@kehto/runtime': minor
---

Add `Runtime.registerIncHostEndpoint({ deliver, maxChannels? })`: a first-class shell-side NAP-INC endpoint that opens, accepts and uses channels and topics with no frame, origin registration or synthetic hello. It gets a never-reused identifier, the same routing and ordering as napplet endpoints (sends made inside `deliver` run after the current operation), and its own channel bound (default 32, at most 4096). `dispose()` closes its channels with `inc.channel.closed` `{ reason: 'peer destroyed' }`; `destroy()` disposes every host endpoint. Exports `IncHostEndpoint`, `IncHostEndpointOptions`, `DEFAULT_INC_HOST_MAX_CHANNELS` and `MAX_INC_HOST_CHANNELS`.

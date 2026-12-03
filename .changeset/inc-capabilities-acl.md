---
'@kehto/acl': minor
---

Give NAP-INC its own capabilities: `inc:emit`, `inc:subscribe` and `inc:channel` (exported as `CAP_INC_EMIT`, `CAP_INC_SUBSCRIBE`, `CAP_INC_CHANNEL`). `resolveCapabilitiesNap` maps `inc.emit` to `inc:emit` (recipient `inc:subscribe`), `inc.subscribe`/`inc.unsubscribe`/`inc.event` to `inc:subscribe` and `inc.channel.open` to `inc:channel`, instead of borrowing `relay:read`/`relay:write`. `AclState` gains an optional host-owned `revision` that serialization, every mutation and `migrateAclState` carry unchanged.

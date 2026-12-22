---
'@kehto/runtime': minor
---

NAP-INC no longer requires relay access. Topic and channel actions check `inc:emit`, `inc:subscribe` and `inc:channel` (runtime bits 28–30), and a channel target needs `inc:channel` instead of `relay:read`. Revoking `inc:channel` closes the principal's channels, revoking `inc:subscribe` drops its topic subscriptions, and revoking `relay:read` leaves INC alone. Persisted ACL state from before the split migrates once on load (relay grants copy into the matching INC capabilities), warns `KEHTO_ACL_INC_CAPS_MIGRATED`, and is stamped `revision: 1` so a later INC revoke is not re-granted.

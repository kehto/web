---
quick_id: 261203-hnb
issue: kehto/web#548
spec: napplet/naps master @ 377bf939 naps/NAP-INC.md (Depends: none; "The shell MAY enforce ACL checks on INC capabilities"); spec author plans an INC amendment along these lines (no ref yet)
---

# Give NAP-INC its own ACL capabilities

INC topic and channel actions borrow `relay:read`/`relay:write`. NAP-INC depends on no other
NAP, and a napplet that only talks to peers must not need relay (network) access.

## Decisions

- Three capabilities, per the issue: `inc:emit` (topic emit), `inc:subscribe`
  (subscribe/unsubscribe, receive `inc.event`), `inc:channel` (open a channel, be a target).
  Established channel traffic stays `null`/`null` (auth-on-open).
- Runtime bits 28-30 (bit 31 is the sign bit; bits 0-27 used, 16 retired).
- Persisted ACL migration: `AclState.revision` (optional, preserved by `deserialize`,
  mutations and `migrateAclState`). Runtime `ACL_STATE_REVISION = 1`. Loading a state without
  `revision >= 1` copies `relay:write -> inc:emit` and `relay:read -> inc:subscribe + inc:channel`
  once, warns `KEHTO_ACL_INC_CAPS_MIGRATED` once per load that changed an entry, and stamps
  revision 1 so a later revoke is not re-granted.
- Revocation: `inc:channel` revoke closes the window's channels; `inc:subscribe` revoke drops
  its topic subscriptions; block does both. `relay:read` revoke no longer touches INC.

## Tasks

1. `@kehto/acl`: capabilities, constants/exports, `incMap`, resolve table, `revision` round-trip.
2. `@kehto/runtime`: bits, load migration + warning, channel-open target cap, revocation scope.
3. Tests: resolve, acl-state migration (legacy, canonical quiet, revoke not re-granted),
   runtime INC without relay grants, revocation scopes; update tests that relied on relay caps.
4. Docs: `docs/compatibility.md` entry, package docs/READMEs, changesets (acl minor, runtime minor).

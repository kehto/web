---
quick_id: 261203-hnb
status: complete
issue: kehto/web#548
---

# Summary

- `@kehto/acl`: `inc:emit`, `inc:subscribe`, `inc:channel` (+ `CAP_INC_*`); `incMap` no longer
  borrows relay caps; `AclState.revision` round-trips.
- `@kehto/runtime`: bits 28-30; channel target checks `inc:channel`; scoped INC revocation
  (`IncRuntime.revokeWindow(windowId, scope)`), observer extracted to
  `createAclRevocationObserver`; one-time load migration `KEHTO_ACL_INC_CAPS_MIGRATED`.
- Docs: compatibility register entry, ACL/RUNTIME migration notes superseded, package docs.
- Spec: NAP-INC master 377bf93 (Depends: none); spec author plans an INC amendment along these lines (no ref yet).
- Gates: build, type-check, 4646 unit tests, docs:check, aislop 100/100, e2e nap-inc +
  paja-single-window + conformance (41 passed).

---
quick_id: 261209-fxj
status: complete
---

# Quick Task 261209-fxj: merge main into experimental-naps for PR 363 — Summary

- Merged `origin/main` (96 commits, 20 conflicted files) into `feat/experimental-naps`.
- Kept main's permission runtime, approval flow, legacy firewall adapter and retired
  playground; re-applied the x- surface on top (own-domain policies, single `.result`
  reply, scoped per-handler contexts, `push`).
- x- push admission: main deleted `firewall-state.ts`, so the firewall-policy read is
  gone. Pushes get the checks every custom-domain push gets (live session, domain
  grant, block, own-domain ACL); revoked permissions invalidate the source.
- x- handlers' `authorizeOperation` is limited to their own domain on visible windows
  (new `x-extension-approvals.test.ts`).
- Extension bindings now flow through `admitBrowserDocument` (`extensions` option).
- Dropped Paja's `--firewall-mode` wiring (main removed the option); e2e now covers a
  Paja Firewall rule denying `x-echo`.
- Gates: build, type-check, test:unit (357 files / 4745 tests), docs:check, aislop
  100/100 (1 pre-existing warning in an untouched file), experimental-nap e2e 4/4.

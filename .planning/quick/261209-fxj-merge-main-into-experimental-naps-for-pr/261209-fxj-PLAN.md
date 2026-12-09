---
quick_id: 261209-fxj
type: quick
mode: inline
---

# Quick Task 261209-fxj: merge main into experimental-naps for PR 363

## Origin

The primary checkout carried untracked `packages/shell/skills/kehto-experimental-nap/`
(the gitignored build copy that this branch's `scripts/copy-agent-skill.mjs` writes,
content from commit 7cc66763) and `packages/shell/floorplan/descriptions/skills.json`
(written 2026-11-20 by a describer subagent of floorplan session 547f8c15 that
described that stray copy). Both are stashed in the primary checkout
(`stash@{0}`, "stray untracked: #363 build copy ..."). The unfinished work they point
to is PR #363, which went stale (main 96 commits ahead, 20 conflicted files).

## Tasks

1. Merge `origin/main`; resolve conflicts keeping main's permission runtime,
   approval flows, legacy firewall adapter and retired playground; re-apply the
   x- extension surface on top (ExtensionCapability widening, own-domain policy,
   single `.result` reply, scoped per-handler service context, `push`).
2. Push admission: main deleted `firewall-state.ts`, so the branch's firewall
   policy read for pushes has no source. Admit x- pushes on live session, domain
   grant, not blocked, own-domain ACL — the same checks main applies to custom
   pushes — and rewrite docs/tests that claimed the deny/ask hard-policy rule.
3. Scope `authorizeOperation` for x- handlers to their visible windows.
4. Fix compile/test fallout; run build, type-check, unit, docs:check, aislop,
   experimental-nap e2e.
5. Push and refresh the PR #363 body.

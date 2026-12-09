---
gsd_state_version: "1.0"
milestone: v1.31
milestone_name: Firewall approvals
current_phase: 115
current_phase_name: Firewall final audit complete
status: verifying
stopped_at: PR #433 conflicts resolved; existing identity.changed browser skip retained
last_updated: "2026-11-12T22:03:57Z"
last_activity: 2026-11-12
last_activity_desc: "Completed quick task 261112-vyl: Resolve PR #433 conflicts; build/types/docs/quality, 3441 unit and 134 browser tests passed"
state_head: b2606f9a09fccdab1f68b2b564f137d8152da0ae
progress:
  total_phases: 5
  completed_phases: 0
  total_plans: 35
  completed_plans: 34
  percent: 0
---

# Project State

2026-10-31: Completed quick task 261031-ku0 on `feat/experimental-naps` (PR #363): full GOAL.md audit of
experimental `x-` NAPs. Refs checked: napplet/naps master `43cb3a4` and NIP-5D #2303 head `6e24617`. Result:
conformant for discovery and advertisement, with three bounded spec gaps. It added the x- `ask` consent,
Paja status/log and playground toggle-log regressions, the NIP-5D policy section, skill path and how-to
export guards, and the vitest-scope dry-run fix. It also merged main `f5c3ee82`. Gates: 2549 unit, 92/92
Chromium, aislop 95. See `quick/261031-ku0-experimental-naps-goal-pipeline/`.

2026-10-31: Completed quick task 261031-k14 on `feat/experimental-naps` (PR #363): closed review findings
IN-01..IN-09 (frozen x- decisions, unknown capability strings denied, deny-wins migration, kit action grammar and
generated request id, Paja pathname route and generic 404, no-secrets docs, sanitized playground storage, live
ACL default toggles, gated test hook) plus a `@kehto/services` x- NAP README section. See
`quick/261031-k14-close-experimental-nap-review-findings/`.

2026-10-31: Completed quick task 261031-ia2 on `feat/experimental-naps`: experimental `x-` NAPs via
`ShellAdapter.extensions`, Paja `extensions`, x- ACL capabilities, scoped extension push, the x-echo fixture,
how-to and the `kehto-experimental-nap` skill. See `quick/261031-ia2-experimental-naps-on-kehto/`.

2026-10-20: Resolved Paja tab Share in GSD debug on `fix/paja-share-button`.
Every verified tab now has a visible app-link dialog, copy confirmation and manual
fallback. The host overlay prevents native-dialog input from leaking into opaque
iframes and restores background inertness/focus on close. Build/types, docs,
2,270 units, all 148 Chromium tests, 55 repeated sharing cases and 11 Firefox cases
pass. Changed-source quality 100/100; unchanged full baseline 95/100. See
`debug/resolved/paja-share-button.md` and `debug/resolved/paja-share-dialog-click.md`.

2026-10-20: Resolved Paja's disappearing chrome in GSD debug on
`fix/paja-chrome-visibility`. A saved collapsed-console preference moved the
toolbar and expand button offscreen after startup. Restored an always-visible
toolbar while retaining collapse preference and live frame state. Build/types,
docs, 2,250 units, 136 Chromium tests, Firefox reload/recovery, static Pages build,
changesets and diff checks pass. Changed-source quality 100/100; unchanged full
baseline 95/100. See `debug/resolved/paja-chrome-visibility.md`.

## Project Reference

See: .planning/PROJECT.md (updated 2026-07-28)

**Core value:** Modular, framework-agnostic runtime for hosting napplet applications.
**Current focus:** PR #336 — CI repair and main integration

## Current Position

Phase: 115 — Firewall final audit complete
Plan: PR review follow-up
Status: PR #336 review fixes verified; CONFIG denial/backpressure spec gap explicitly retained.
Last activity: 2026-12-07 - Completed quick task 261207-kq0: realm locks tolerate napplet-registered Trusted Types policies

## Performance Metrics

**Velocity:**

- Total plans completed: 45
- Average duration: ~6m
- Total execution time: ~6 minutes

**By Phase:**

| Phase | Plans | Total | Avg/Plan |
|-------|-------|-------|----------|
| 86 | 1 | ~6m | ~6m |
| 87 | TBD | - | - |
| 88 | 1 | ~18m | ~18m |
| 89 | 1 | ~45m | ~45m |
| 102 | 14 | - | - |
| 103 | 7 | - | - |
| 104 | 6 | - | - |
| 105 | 12 | - | - |
| 106 | 3 | - | - |
**Per-Plan Metrics:**

| Plan | Duration | Tasks | Files |
|------|----------|-------|-------|
| Phase 101 P01 | 5min | 2 tasks | 4 files |
| Phase 101 P02 | 8min | 2 tasks | 11 files |
| Phase 101 P03 | 7 min | 2 tasks | 7 files |
| Phase 101 P04 | 9min | 2 tasks | 8 files |
| Phase 101 P05 | 7min | 2 tasks | 6 files |
| Phase 102-nap-inc-event-channel-parity P01 | 4min | 1 tasks | 4 files |
| Phase 102-nap-inc-event-channel-parity P02 | 6min | 2 tasks | 4 files |
| Phase 102-nap-inc-event-channel-parity P04 | 7min | 2 tasks | 2 files |
| Phase 102-nap-inc-event-channel-parity P09 | 5min | 1 tasks | 2 files |
| Phase 102-nap-inc-event-channel-parity P10 | 173s | 2 tasks | 8 files |
| Phase 102-nap-inc-event-channel-parity P03 | 7min | 2 tasks | 7 files |
| Phase 102-nap-inc-event-channel-parity P11 | 4m | 1 tasks | 6 files |
| Phase 102-nap-inc-event-channel-parity P12 | 9m | 1 tasks | 6 files |
| Phase 102 P05 | 16min | 2 tasks | 2 files |
| Phase 102-nap-inc-event-channel-parity P06 | 4min | 2 tasks | 2 files |
| Phase 102-nap-inc-event-channel-parity P07 | 4min | 1 tasks | 5 files |
| Phase 102 P08 | 6m 26s | 1 tasks | 8 files |
| Phase 103 P01 | 7m | 2 tasks | 5 files |
| Phase 103 P02 | 6m | 3 tasks | 4 files |
| Phase 103 P04 | 3m | 2 tasks | 2 files |
| Phase 103 P03 | 4m | 2 tasks | 4 files |
| Phase 103 P05 | 5m | 2 tasks | 5 files |
| Phase 103 P06 | 13m | 2 tasks | 8 files |
| Phase 103 P07 | 8m | 3 tasks | 12 files |
| Phase 104 P01 | 7 min | 3 tasks | 5 files |
| Phase 104 P02 | 7 min | 3 tasks | 11 files |
| Phase 104 P03 | 11 min | 2 tasks | 4 files |
| Phase 104 P04 | 14 min | 3 tasks | 11 files |
| Phase 104 P05 | 13 min | 3 tasks | 10 files |
| Phase 104 P06 | 3 min | 1 tasks | 2 files |
| Phase 105 P01 | 6m | 1 tasks | 14 files |
| Phase 105-published-convention-adoption-and-host-flows P02 | 10m | 1 tasks | 11 files |
| Phase 105 P03 | 10m | 1 tasks | 14 files |
| Phase 105 P04 | 6m | 2 tasks | 3 files |
| Phase 105 P05 | 6m | 2 tasks | 11 files |
| Phase 105 P06 | 11min | 2 tasks | 7 files |
| Phase 105 P08 | 20m | 2 tasks | 12 files |
| Phase 105 P07 | 24m | 2 tasks | 5 files |
| Phase 105-published-convention-adoption-and-host-flows P09 | 13m | 2 tasks | 14 files |
| Phase 105-published-convention-adoption-and-host-flows P10 | 5m | 2 tasks | 3 files |
| Phase 105-published-convention-adoption-and-host-flows P11 | 20m | 2 tasks | 14 files |
| Phase 105-published-convention-adoption-and-host-flows P12 | 10 min | 1 tasks | 6 files |
| Phase 106 P01 | 10m | 3 tasks | 6 files |
| Phase 106 P02 | 5m | 2 tasks | 1 files |
| Phase 106 P03 | 18m | 2 tasks | 2 files |

## Accumulated Context

Full decision log lives in `.planning/PROJECT.md` Key Decisions table.

### Key Context for v1.29

Baseline contract: `napplet/naps@6461e4b37c29dc09a20dff35d9515889c4433874`. Proposed authority additionally includes the exact draft heads of NAP-INC #89 `4593ce9e301ce098fd3dad64206fcd6f144fa7af`, governance/web projection #90 `896c32c92deee68dc4d10fc1132b62df20cccb6f`, NAP-INTENT #91 `a718915ddefa2f03a0126579601f59d8bd86f7c4`, and symmetric channels #92 `c5cd06f7be6d4690b303949abb26e87ff62f4729`. Complete baseline delta: `.planning/NAP-CONVENTIONS-6461E4B-DELTA-AUDIT.md`.

- Numbered cross-napplet protocols are gone; conventions use `napplet:<archetype>/<intent>[...?params]`.
- Full conformance also requires active SHELL, INTENT, INC, IDENTITY, and THEME corrections.
- `kehto/web#203` tracks implementation against the proposed resolutions: exact queryless identity and binding-owned query transposition from #89/#90, plus the #92 symmetric-channel reply. The issue remains open until Kehto implementation and positive/negative tests satisfy its close criteria.
- Merged `napplet/naps@5ac0490461ca6fec2f0d2e45b4835cf9bc08de24/naps/NAP-INC.md` resolves Phase 102's repeated unopened-handle conflict: retain every trusted-parent handle in the binding and enforce the permitted per-napplet concurrent-channel maximum at authenticated runtime admission. Plan 102-14 owns the correction.
- Final package adoption is complete against the current published core 0.31.1,
  nap 0.31.2, shim 0.29.2, SDK 0.27.2, and Vite plugin 0.14.1 line. Kehto
  Paja 0.10.0 and its dependency graph accept the core/nap 0.31 peer window.

### Key Context for v1.21 (Phases 86–89)

Authoritative: `nostr-protocol/nips` PR #2303 (`5D.md`) + `napplet/naps` registry (NAP-SHELL + NAP-INTENT merged). Full audit: `.planning/NIP-5D-2303-DELTA-AUDIT.md` (G1–G8).

- **Phase 86 (G1/G2)** — SHELL-01/02: `handleShellReady` calls `postShellInit` unconditionally (`packages/shell/src/shell-ready.ts:15-24`); add a per-windowId "init already sent" guard. `class` wire type is `string|null` (`packages/runtime/src/types.ts:20`, emitted `shell-ready.ts:104-113`) — map to opaque `number|null`, keep internal string label.
- **Phase 87 (G3/G4)** — ARCH-01..04: parse `["archetype","<slug>","<NAP-N>"]` + optional `source` in `packages/nip/src/5d/index.ts` (parse at ~128-151); add `archetypes` to `NappletManifest`. Add manifest→`IntentCatalogEntry` adapter (consumed by `packages/services/src/catalog-intent-resolver.ts:49-56`). Wire playground catalog from resolved manifests; add 1 archetype-tagged napplet + intent dispatch e2e.
- **Phase 88 (G5/G6)** — TERM-01..05: `nap:` primary, `nub:` alias (`specs/NIP-5D.md:124`, `packages/shell/tests/perm-namespace.test.ts:120`). Migrate bot/chat/feed/profile-viewer `ifc`→`inc`. Bootstrap (`shared-vite-config.ts:48`) + `getMissingRequiredNaps` (`demo-hooks.ts:303-307`) read `naps`, fallback `nubs`. Conformance e2e for `naps`-only path.
- **Phase 89 (G7/G8)** — DOCS-01..04 + VERIFY-01: repin `specs/NIP-5D.md` to #2303 + NAP terms + archetype/source; local NAP-SHELL/NAP-INTENT mirrors; `RUNTIME-SPEC.md` refresh; comment sweep (keep `@napplet/nub` import specifier); verify unknown-`type` silent-ignore uniformity (NAP-INTENT `.result`/`.error` is sanctioned). Full suite green + changesets.

**Hard constraints (every phase):**

- Installed `@napplet/shim` is **0.5.0** (reads `capabilities.nubs`) → KEEP `naps`+`nubs` dual-emit; do NOT run CLEANUP-01.
- CI e2e runs `workers:1`; reload-heavy specs need `test.setTimeout(120000)`.
- Playground napplet / `DEMO_CAPABILITIES` counts asserted by multiple e2e specs — update in lockstep.
- v1.20 content-addressed internals already aligned — regression-guard only, do not change.
- `turbo.json globalDependencies` must include `shared-vite-config`; resolution sim must stay crash-proof; NIP-5A vector pinned.
- Branch `milestone/v1.21-nip5d-2303-nap-conformance` (off `feat/nip5d-runtime-srcdoc`); never push `main`.

### Blockers/Concerns

- Phase 105's 12/24 desktop/mobile UI audit remains non-passing post-merge debt owned by Kehto maintainers; it is not visual sign-off for the released package line.
- Quick 261112-glz unit blocker resolved: parent preserved retired residue at `/tmp/opencode/kehto-retired-playground-261112-glz`; fresh `pnpm test:unit` passes all 3416 tests (267 files), log `/tmp/opencode/glz-unit-clean.log`.
- Quick 261112-glz: Playwright 131 passed, 1 failed (external-link popup URL empty at paja-firewall-rules.spec.ts:121, isolated diagnostic also fails), 1 pre-existing identity.changed test.fixme skipped; browser gate not green.

### Quick Tasks Completed

| # | Description | Date | Commit | Status | Directory |
|---|-------------|------|--------|--------|-----------|
| 261209-fxj | Merge main into feat/experimental-naps (#363): x- surface on the permission runtime, push admission, authorizeOperation scoping | 2026-12-09 | feat/experimental-naps | passed; 4745 unit tests; docs:check; aislop 100; experimental-nap e2e 4/4 | [261209-fxj](./quick/261209-fxj-merge-main-into-experimental-naps-for-pr/) |
| 261207-kq0 | Realm locks tolerate napplet-registered Trusted Types policies (pinned createPolicy stand-in; Svelte 5 mounts) | 2026-12-07 | fix/nested-lock-napplet-tt-policies | passed; 4651 unit tests; docs:check; aislop 100; e2e 190 passed (2 Paja WebRTC fail on main too) | [261207-kq0](./quick/261207-kq0-nested-lock-napplet-trusted-types-polici/) |
| 261206-inc | Chase NAP-INC to napplet/naps 005a70f (#162): close undeliverable channels with a reason, intent-over-INC opt-out, retire shell: topic fixture | 2026-12-06 | feat/nap-inc-162 | passed; 4645 unit tests; docs:check; aislop 100; host line on core 0.46.0 / nap 0.45.1 | [261206-inc](./quick/261206-inc-chase-nap-inc-162/) |
| 261203-hjy | Stop charging established NAP-INC channel traffic (#547, NAP-INC 377bf93 auth-on-open) | 2026-12-03 | fix/547-inc-channel-budget | passed; 4629 unit tests; docs:check; aislop 100 | [261203-hjy](./quick/261203-hjy-exempt-established-inc-channel-traffic-f/) |
| 261129-ugt | Resolve NIP-5D bootstrap-fault teardown (dskvr/nips#25 @ 15b7044): close every transferred port, Paja launcher fault, nip5d/hello-fault check | 2026-11-29 | fix/nip5d-hello-fault-teardown | passed; 4627 unit tests; conformance + mutation e2e green; 52 targeted e2e passed, 1 skipped | [261129-ugt](./quick/261129-ugt-nip5d-hello-fault-teardown/) |
| 261123-fwr | Split Paja's Multiplayer providers panel into ContextVM providers and Multiplayer signaling; add simulation.cvm.registry | 2026-11-23 | feat/paja-cvm-panel-split | passed; 4608 unit tests; full e2e 181 passed, 1 skipped, 1 failed (settings tab count, fixed; spec rerun 4/4) | [261123-fwr](./quick/261123-fwr-paja-cvm-panel-split/) |
| 261120-str | Offer not-installed NAP-INTENT handlers and an App handlers panel (#523) | 2026-11-20 | feat/523-intent-handler-discovery | passed; 4531 unit tests, intent e2e 21/21 | [261120-str](./quick/261120-str-offer-not-installed-intent-handlers-and-/) |
| 261120-sjo | Badge NAP-INTENT `invoke rejected` as rejected (policy or handler) (#523) | 2026-11-20 | fix/523-intent-denial-badge | passed; 4520 unit tests | [261120-sjo](./quick/261120-sjo-badge-intent-invoke-rejected-as-rejected/) |
| 261120-ew5 | Paja settings panel: every tunable number is a persisted user default | 2026-11-20 | feat/paja-settings-panel | passed; 3840 unit and 146 browser tests (1 pre-existing skip) | [261120-ew5](./quick/261120-ew5-paja-settings-panel/) |
| 261117-mr2 | Discover and persist CVM families from nevent, schema hash and website | 2026-11-17 | 5d8c03ae | passed; 3494 unit and 138 browser tests | [261117-mr2](./quick/261117-mr2-discover-and-persist-cvm-schema-families/) |
| 261113-hwh | Add MIT license and open a PR requiring every contributor's consent before merging | 2026-11-13 | 45349324 | passed | [261113-hwh](./quick/261113-hwh-add-an-mit-license-and-open-a-pr-requiri/) |
| 261112-vyl | Resolve PR #433 merge conflicts with main, retaining both signer regression suites | 2026-11-12 | b2606f9a | passed; 134 browser tests, one existing skip | [261112-vyl](./quick/261112-vyl-resolve-pr-433-merge-conflicts-with-main/) |
| 261112-hew | Default Paja signer to None and persist explicit selections | 2026-11-12 | 19aa2973 | implemented; browser gate blocked by popup failure | [261112-hew](./quick/261112-hew-default-paja-signer-to-none-and-persist-/) |
| 261112-qi2 | Correct public SDK repo links for #410; track upstream npm metadata in #431 | 2026-11-12 | 0b73feb0 | passed | [261112-qi2](./quick/261112-qi2-resolve-issue-410-stale-napplet-reposito/) |
| 261112-glz | Remove obsolete NIP-07 relay discovery; preserve NAP identity API | 2026-11-12 | 38989c0b | complete; browser gate failed, draft PR only | [261112-glz](./quick/261112-glz-remove-obsolete-nip-07-getrelays-discove/) |
| 261111-nzp | Resolve PR 424 conflicts with default Firewall rules and approval UI | 2026-11-11 | merge of b5734145 | passed | [261111-nzp](./quick/261111-nzp-resolve-pr-424-conflicts-against-current/) |
| 261111-m3y | Extract independent optional @kehto/rate-limit and remove runtime defaults | 2026-11-11 | 6744ace0 | passed | [261111-m3y](./quick/261111-m3y-extract-optional-rate-limiting-into-keht/) |
| 261111-mbh | Paja Firewall UX overhaul: default rules (allow, ask per link), rule editor, readable prompt, grouped grants | 2026-11-11 | 8f345073 | passed | [261111-mbh](./quick/261111-mbh-paja-firewall-ux-overhaul-default-rules-/) |
| 261111-adq | Resolve #418: adopt core 0.41 / nap 0.40 no-ID intent delivery and retire the local intent contract | 2026-11-11 | 742ba7db | passed | [261111-adq](./quick/261111-adq-intent-delivery-upstream-types-418/) |
| 261104-l95 | Chase #404 into PR 336: port host firewall controls to the approval runtime | 2026-11-04 | 6618f01d | passed | [261104-l95](./quick/261104-l95-chase-404-into-firewall-approvals/) |
| 261102-ggx | Resolve PR #376 review: authorized extension pushes (`pushCapabilities`) and relay delivery ownership for `@kehto/mocks` | 2026-11-02 | 331d6f9b | passed | [261102-ggx](./quick/261102-ggx-resolve-pr-376-review-authorized-extensi/) |
| 261104-kmf | Host firewall and dispatch controls for shell and runtime (#397-#400), one PR per issue against `release/host-firewall-controls` | 2026-11-04 | 52b4ea89 | passed | [261104-kmf](./quick/261104-kmf-host-firewall-controls/) |
| 261104-pr336 | Merge main into PR 336: retire playground edits, port Firewall approvals onto media, stream, and Paja rewrites | 2026-11-04 | 9894561a | passed | [261104-pr336](./quick/261104-pr336-merge-main/) |
| 261026-bd4 | Validate PR 336 review; fix enforceable findings and document spec qualifications | 2026-10-26 | b7ac109f | passed; CONFIG gap documented | [261026-bd4](./quick/261026-bd4-validate-and-fix-every-pr-336-review-fin/) |
| 261102-gub | Policy: drop process isolation from the WebRTC-egress end state; name the `webrtc` CSP directive as the upstream fix and nested-context revocation as the Kehto mitigation to build | 2026-11-02 | 0d26bf89 | passed | [261102-gub](./quick/261102-gub-webrtc-egress-end-state/) |
| 261102-g2n | Paja reports zero relay connections distinctly during pointer resolution (PajaRelayUnreachableError, paja.relay.unreachable) | 2026-11-02 | cea679bb | passed | [261102-g2n](./quick/261102-g2n-paja-relay-unreachable-status/) |
| 261102-edn | Neuter direct WebRTC egress in the napplet realm (napplet/evil #1); RTCPeerConnection removed from the injected prelude | 2026-11-02 | 00cb519e | passed | [261102-edn](./quick/261102-edn-nip5d-webrtc-egress-neuter/) |
| 261101-pfc | Move playground-only relay, storage, ACL-revoke, identity and CVM e2e coverage to Paja | 2026-11-01 | 08bbf248 | passed | [261101-pfc](./quick/261101-pfc-paja-e2e-coverage/) |
| 261101-u20 | Chase NIP-5D port-bound identity security fix (napplet.hello MessagePort; nips#2303 @ 51ef0cd, napplet/web#302) | 2026-11-01 | 8798cac2 | passed | [261101-u20](./quick/261101-u20-nip5d-port-bound-identity/) |
| 261101-ojp | Deprecate and retire the @kehto/playground app; /web/playground/ redirects to Paja (KEHTO_PLAYGROUND_RETIRED) | 2026-11-01 | bb9817a2 | passed | [261101-ojp](./quick/261101-ojp-deprecate-playground/) |
| 261034 | Show routstrd install link on discovery failure | 2026-11-02 | 3a76ecfc | build/types/docs/e2e passed; 2 baseline unit failures | [261034](./quick/261034-show-routstrd-installation-link-when-mod/) |
| 261033 | Order OpenRouter, Routstr, Google Gemini | 2026-11-02 | 4dafe808 | build/types passed; 2 baseline unit failures | [261033](./quick/261033-reorder-provider-presets-openrouter-rout/) |
| 261032 | Fix PR 383 provider keys, default names and reusable model dropdown | 2026-11-02 | 2e4b002f | focused checks passed; 2 baseline unit failures | [261032](./quick/261032-fix-pr-383-provider-switching-and-reusab/) |
| 261031-neu | NAP-LLM service hardening: handle bound, prompt abort signals, streaming providers (kehto/web#368-#370) | 2026-10-31 | 13352e3e | passed | [261031-neu](./quick/261031-neu-llm-service-hardening-368-370/) |
| 261031-mfp | Prevent demo audit Vite server leaks; use Playwright ownership (follow-up #363) | 2026-10-31 | ac4ae564 | passed | [261031-mfp](./quick/261031-mfp-prevent-demo-audit-tests-from-leaking-th/) |
| 261031-ku0 | Experimental NAPs goal: full GSD pipeline audit and fixes on PR #363 (spec re-check, regressions, skill guards, downstream dry run) | 2026-10-31 | 38e72465 | complete | [261031-ku0](./quick/261031-ku0-experimental-naps-goal-pipeline/) |
| 261031-l9b | Admit @napplet/nap 0.35.x and core 0.36.x in published peer ranges (kehto/web#364) | 2026-10-31 | 2977db05 | passed | [261031-l9b](./quick/261031-l9b-napplet-peer-range-364/) |
| 261031-et9 | Implement NAP-LLM across acl/runtime/services/shell/paja/playground with encrypted Paja credentials and the unconfigured interface state | 2026-10-31 | 588ab732 | passed | [261031-et9](./quick/261031-et9-nap-llm/) |
| 261030-c0z | Chase NIP-5D presentation media and source pin tags | 2026-10-30 | 7b81a20d | passed | [261030-c0z](./quick/261030-c0z-chase-nip-5d-presentation-media-and-sour/) |
| 261030-m7q | Adopt the published NIP-5D writer line (vite-plugin 0.16.2) | 2026-10-30 | 0a08e1a4 | passed | [261030-m7q](./quick/261030-m7q-adopt-published-nip-5d-writer-line/) |
| 261028-b47 | Paja version-specific signing/publication approval and NAP-LINK modal | 2026-10-28 | 212a4e87 | passed | [261028-b47](./quick/261028-b47-paja-version-scoped-signing-and-publishi/) |
| 261027-nay | Address PR #315 CVM timeout review | 2026-10-27 | bab52862 | passed (E2E reruns) | [261027-nay](./quick/261027-nay-address-pr-315-cvm-timeout-and-documenta/) |
| 261026-jp5 | Address PR 316 review feedback and verify readiness | 2026-10-26 | 4fcf564d | passed | [261026-jp5](./quick/261026-jp5-address-pr-316-review-feedback-and-verif/) |
| 261017-wx0 | Use active napplet name as browser page title | 2026-10-17 | bcc0ea60 | passed | [261017-wx0](./quick/261017-wx0-use-the-active-napplet-name-as-the-paja-/) |
| 261017-vlq | Colored animated Paja controller indicators | 2026-10-17 | 9e8c5a74 | passed | [261017-vlq](./quick/261017-vlq-show-colored-animated-controller-indicat/) |
| 261013-e5s | Allow experimental domain declarations in Paja with optional fallback and required-domain warnings | 2026-10-13 | 2623b79a | passed | [261013-e5s](./quick/261013-e5s-allow-unknown-optional-capability-domain/) |
| 261008-dhm | Permit opaque hash-verified Blossom resources in Paja (#279) | 2026-10-08 | 49bb1281 | passed | [261008-dhm-fix-issue-279-permit-opaque-hash-verifie](./quick/261008-dhm-fix-issue-279-permit-opaque-hash-verifie/) |
| 260616-8iv | Move playground theme-switcher functionality from napplet into host theme-service node | 2026-06-16 | f4358b4 |  | [260616-8iv-move-playground-theme-switcher-functiona](./quick/260616-8iv-move-playground-theme-switcher-functiona/) |
| 260617-qoi | Drop NAP-CLASS, NAP-CLASS-1, NAP-CONNECT (clean break) + replace local spec mirrors with living-doc references | 2026-06-17 | 1d0eef3 |  | [260617-qoi-drop-nap-class-nap-class-1-nap-connect-c](./quick/260617-qoi-drop-nap-class-nap-class-1-nap-connect-c/) |
| 260617-wig | Add optional @kehto/shell `onUnroutedMessage` observability hook (surfaces silently-dropped unregistered-window messages — FEED-02 / hyprgate#21) | 2026-06-17 | fba1b67 |  | [260617-wig-shell-unrouted-message-hook](./quick/260617-wig-shell-unrouted-message-hook/) |
| 260618-heo | Remove IFC vocabulary and enforce INC-only live tracked files | 2026-06-18 | cd438c9 |  | [260618-heo-completely-remove-ifc-legacy-naming-and-](./quick/260618-heo-completely-remove-ifc-legacy-naming-and-/) |
| 260618-kam | Honor canonical NAP-RELAY `relay` hint on runtime `relay.subscribe` | 2026-06-18 | 3167eaa |  | [260618-kam-honor-explicit-relays-on-nap-relay-subsc](./quick/260618-kam-honor-explicit-relays-on-nap-relay-subsc/) |
| 260618-l4w | Add NAP and NIP-5D conformance guardrails for shell/runtime/services drift | 2026-06-18 | 7e829c3 |  | [260618-l4w-add-nap-and-nip-5d-conformance-guardrail](./quick/260618-l4w-add-nap-and-nip-5d-conformance-guardrail/) |
| 260619-tmr | Identify and document the web napplet cache strategy | 2026-06-19 | 75efa8b |  | [260619-tmr-napplet-web-cache-strategy](./quick/260619-tmr-napplet-web-cache-strategy/) |
| 260619-u3p | Implement napplet web cache strategy | 2026-06-19 | 8869e80 |  | [260619-u3p-implement-napplet-web-cache-strategy](./quick/260619-u3p-implement-napplet-web-cache-strategy/) |
| 260619-vpn | Fix flaky Playwright service activity counter wait in PR #63 | 2026-06-19 | bfcd7af |  | [260619-vpn-fix-flaky-playwright-service-activity-co](./quick/260619-vpn-fix-flaky-playwright-service-activity-co/) |
| 260620-07v | Update docs for NIP-5D napplet artifact cache implementation | 2026-06-20 | 234c8b4 |  | [260620-07v-update-kehto-docs-for-napplet-artifact-c](./quick/260620-07v-update-kehto-docs-for-napplet-artifact-c/) |
| 260621-4bv | Split dev-runtime into @kehto/paja implementation package and @kehto/cli kehto paja command | 2026-06-21 | 1990451 |  | [260621-4bv-split-dev-runtime-into-kehto-paja-implem](./quick/260621-4bv-split-dev-runtime-into-kehto-paja-implem/) |
| 260622-4ec | Guard valid multi-filter outbox.subscribe startup requests against init-burst rejection | 2026-06-22 | ac262e7 |  | [260622-4ec-resolve-issue-61-by-guarding-valid-multi](./quick/260622-4ec-resolve-issue-61-by-guarding-valid-multi/) |
| 260622-44f | Resolve issue #65 by allowing hosts to provide read-only identity data to createIdentityService | 2026-06-22 | bd1f941 |  | [260622-44f-resolve-issue-65-by-allowing-hosts-to-pr](./quick/260622-44f-resolve-issue-65-by-allowing-hosts-to-pr/) |
| 260622-6wk | Prepare v1.34 release by consuming pending Changesets and validating the release branch | 2026-06-22 | 8d990d0 |  | [260622-6wk-prepare-v1-34-release-by-consuming-pendi](./quick/260622-6wk-prepare-v1-34-release-by-consuming-pendi/) |
| 260622-8oy | Repair v1.34 release workflow after partial npm/JSR publish failure | 2026-06-22 | 74beb36 |  | [260622-8oy-repair-v1-34-release-workflow-after-part](./quick/260622-8oy-repair-v1-34-release-workflow-after-part/) |
| 260623-8is | Implement `resource.bytesMany` from updated NAP-RESOURCE | 2026-06-23 | dec7d18 |  | [260623-8is-implement-bytesmany-from-updated-nap-res](./quick/260623-8is-implement-bytesmany-from-updated-nap-res/) |
| 260623-9qg | Automate Changesets release PR and publish flow like napplet/web | 2026-06-23 | 98715b8 |  | [260623-9qg-automate-changeset-release-flow-like-nap](./quick/260623-9qg-automate-changeset-release-flow-like-nap/) |
| 260623-a4i | Optimize Playwright CI triggers and relevant spec selection | 2026-06-23 | 78e4d76 |  | [260623-a4i-optimize-playwright-ci-triggers-and-rele](./quick/260623-a4i-optimize-playwright-ci-triggers-and-rele/) |
| 260623-cxc | Prepare and ship the Changesets release for the merged NAP parity stack | 2026-06-23 | release/changesets-nap-parity-20260623 |  | [260623-cxc-prepare-and-ship-the-changesets-release-](./quick/260623-cxc-prepare-and-ship-the-changesets-release-/) |
| 260623-d76 | Fix Pages workflow playground base rebuild order | 2026-06-23 | fix/pages-base-rebuild-order |  | [260623-d76-fix-pages-workflow-playground-base-rebui](./quick/260623-d76-fix-pages-workflow-playground-base-rebui/) |
| 260623-diu | Fix stale `@napplet/*` JSR import ranges after the v1.35 release publish failure | 2026-06-23 | fix/jsr-napplet-020-imports |  | [260623-diu-fix-jsr-napplet-dependency-import-ranges](./quick/260623-diu-fix-jsr-napplet-dependency-import-ranges/) |
| 260623-e5u | Add manual release repair controls for targeted JSR publishing | 2026-06-23 | fix/release-jsr-repair-controls |  | [260623-e5u-release-jsr-repair-controls](./quick/260623-e5u-release-jsr-repair-controls/) |
| 260623-fh2 | Align Kehto Napplet dependencies with bytesMany release | 2026-06-23 | fix/napplet-bytesmany-deps |  | [260623-fh2-align-kehto-napplet-dependencies-with-by](./quick/260623-fh2-align-kehto-napplet-dependencies-with-by/) |
| 260624-1i5 | Resolve kehto/web#88 by allowing createBleService host hooks to emit ble.event notifications | 2026-06-23 | dbd6810 |  | [260624-1i5-resolve-kehto-web-88-createbleservice-ho](./quick/260624-1i5-resolve-kehto-web-88-createbleservice-ho/) |
| 260624-26b | Avoid duplicate Playwright release runs by triggering Publish after successful main CI and removing Release test reruns | 2026-06-23 | f64938d |  | [260624-26b-avoid-duplicate-playwright-tests-by-chai](./quick/260624-26b-avoid-duplicate-playwright-tests-by-chai/) |
| 260624-34q | Hide fake playground demo napplets from the active registry while retaining source directories | 2026-06-24 | fix/hide-fake-playground-napplets |  | [260624-34q-hide-fake-playground-napplets-from-runti](./quick/260624-34q-hide-fake-playground-napplets-from-runti/) |
| 260624-u17 | Fix issue #94 — relay.query one-shot returns matched events (NAP RelayQueryResultMessage) and delegates to the registered relay service, instead of a count | 2026-06-24 | fix/relay-query-events |  | [260624-u17-fix-relay-query-one-shot-returns-events-](./quick/260624-u17-fix-relay-query-one-shot-returns-events-/) |
| 260626-t30 | Prototype NIP-5D injected NAP interface domain bootstrap | 2026-06-26 | feat/nip5d-interface-injection-prototype |  | [260626-t30-prototype-nip-5d-injected-nap-interface-](./quick/260626-t30-prototype-nip-5d-injected-nap-interface-/) |
| 260626-u5n | Add regression coverage for napplet-owned `window.napplet` assignment against injected NIP-5D domain allowlist | 2026-06-26 | feat/nip5d-interface-injection-prototype |  | [260626-u5n-add-regression-coverage-for-napplet-owne](./quick/260626-u5n-add-regression-coverage-for-napplet-owne/) |
| 260626-ugy | Production harden PR #103 NIP-5D injected napplet namespace prelude | 2026-06-26 | feat/nip5d-interface-injection-prototype |  | [260626-ugy-production-harden-pr-103-nip-5d-injected](./quick/260626-ugy-production-harden-pr-103-nip-5d-injected/) |
| 260626-n7x | Add runtime-owned NAP-DM service with NIP-17, NDR, and Cordn adapters | 2026-06-26 | feat/nap-dm-chat-adapters |  | [260626-n7x-nap-dm-chat-adapter-service-for-nip-17-n](./quick/260626-n7x-nap-dm-chat-adapter-service-for-nip-17-n/) |
| 260628-ipk | Finish PR #103 NIP-5D injected namespace closeout against current upstream text | 2026-06-28 | feat/nip5d-interface-injection-prototype |  | [260628-ipk-finish-pr-103-nip-5d-injected-namespace-](./quick/260628-ipk-finish-pr-103-nip-5d-injected-namespace-/) |
| 260628-ldd | Add NAP-OUTBOX `outbox.getEvent` runtime support | 2026-06-28 | fix/nap-outbox-get-event |  | [260628-ldd-add-nap-outbox-getevent-runtime-support](./quick/260628-ldd-add-nap-outbox-getevent-runtime-support/) |
| 260628-l89 | Add NAP-UPLOAD `upload.info` runtime support | 2026-06-28 | fix/nap-upload-info |  | [260628-l89-add-nap-upload-upload-info-runtime-suppo](./quick/260628-l89-add-nap-upload-upload-info-runtime-suppo/) |
| 260628-l1y | Add NAP-RESOURCE resource.info runtime support | 2026-06-28 | 5415c74 |  | [260628-l1y-add-nap-resource-resource-info-runtime-s](./quick/260628-l1y-add-nap-resource-resource-info-runtime-s/) |
| 260628-mkr | Fix stale package docs versions blocking publish workflow | 2026-06-28 | fix/docs-version-strings-for-release |  | [260628-mkr-fix-stale-package-docs-versions-blocking](./quick/260628-mkr-fix-stale-package-docs-versions-blocking/) |
| 260630-i9k | Make Paja useful for napplet development | 2026-06-30 | c27d886 |  | [260630-i9k-make-paja-useful-development-tool](./quick/260630-i9k-make-paja-useful-development-tool/) |
| 260630-k7p | Fix gateway artifact audit srcdoc check | 2026-06-30 | fix/gateway-audit-srcdoc-check |  | [260630-k7p-fix-gateway-audit-srcdoc-check](./quick/260630-k7p-fix-gateway-audit-srcdoc-check/) |
| 260703-ghc | Align Kehto raw read-style NAP event surfaces with RelayEventResult sidecars and remove outbox.eose exposure | 2026-07-03 | 8aa2123 |  | [260703-ghc-align-kehto-raw-read-style-nap-event-sur](./quick/260703-ghc-align-kehto-raw-read-style-nap-event-sur/) |
| 260703-nva | Fix kehto paja to use NIP-5D event kinds instead of NIP-5A event kinds | 2026-07-03 | e8cedd0 |  | [260703-nva-fix-kehto-paja-to-use-nip-5d-event-kinds](./quick/260703-nva-fix-kehto-paja-to-use-nip-5d-event-kinds/) |
| 260703-oi0 | Use <= in package dependency upper bounds for issue #139 | 2026-07-03 | 89f4c11 |  | [260703-oi0-use-in-package-dependency-upper-bounds-f](./quick/260703-oi0-use-in-package-dependency-upper-bounds-f/) |
| 260703-pwi | Resolve PR #138 conflicts with current main | 2026-07-03 | 6ebab4e |  | [260703-pwi-resolve-pr-138-conflicts-with-current-ma](./quick/260703-pwi-resolve-pr-138-conflicts-with-current-ma/) |
| 260703-qjv | Fix docs package version rows after release version bump | 2026-07-03 | fix/docs-version-rows-after-release |  | [260703-qjv-fix-docs-package-version-rows-after-rele](./quick/260703-qjv-fix-docs-package-version-rows-after-rele/) |
| 260703-vfz | Chase current NAP-OUTBOX contract by removing caller-visible strategy, live, and outbox.eose controls | 2026-07-03 | fix/nap-outbox-eose-removal |  | [260703-vfz-chase-current-nap-outbox-contract-in-keh](./quick/260703-vfz-chase-current-nap-outbox-contract-in-keh/) |
| 260703-w7r | Bump local napplet demo and fixture package versions to the current published Napplet packages after the NAP-OUTBOX chase | 2026-07-03 | fix/napplet-package-version-catchup |  | [260703-w7r-bump-local-napplet-demo-and-fixture-pack](./quick/260703-w7r-bump-local-napplet-demo-and-fixture-pack/) |
| 260704-00s | Fix package docs version rows after the Napplet package catch-up merged on main | 2026-07-03 | fix/docs-version-rows-after-napplet-catchup |  | [260704-00s-fix-package-docs-version-rows-after-the-](./quick/260704-00s-fix-package-docs-version-rows-after-the-/) |
| 260704-0qm | Fix package docs version rows after Version Packages PR 147 merged | 2026-07-03 | fix/docs-version-rows-after-version-pr-147 |  | [260704-0qm-fix-package-docs-version-rows-after-vers](./quick/260704-0qm-fix-package-docs-version-rows-after-vers/) |
| 260704-0v1 | Update AGENTS.md release instructions to require checking tests and docs gates before pushing a release | 2026-07-03 | fix/docs-version-rows-after-version-pr-147 |  | [260704-0v1-update-agents-md-release-instructions-to](./quick/260704-0v1-update-agents-md-release-instructions-to/) |
| 260704-jrn | Remove stale NIP-5D optional sandbox permission language from kehto | 2026-07-04 | 0b75d3a |  | [260704-jrn-remove-stale-nip-5d-optional-sandbox-per](./quick/260704-jrn-remove-stale-nip-5d-optional-sandbox-per/) |
| 260706-pa2 | Fix post-release docs version row for @kehto/shell 0.16.5 | 2026-07-06 | fix/shell-docs-version-0-16-5 |  | [260706-pa2-fix-post-release-docs-version-row-for-ke](./quick/260706-pa2-fix-post-release-docs-version-row-for-ke/) |
| 260706-s4y | Skip expensive CI and Playwright for generated Version Packages changes | 2026-07-06 | fix/version-packages-ci-gating |  | [260706-s4y-skip-expensive-ci-and-playwright-for-gen](./quick/260706-s4y-skip-expensive-ci-and-playwright-for-gen/) |
| 260706-siz | Fix Paja target URL mode to inject NIP-5D domains before target bootstrap | 2026-07-06 | fix/paja-target-url-injection |  | [260706-siz-fix-paja-target-url-mode-so-local-napple](./quick/260706-siz-fix-paja-target-url-mode-so-local-napple/) |
| 260710-gsl | Align kehto NAP-KEYS implementation with napplet/naps draft | 2026-07-10 | 5f03089 |  | [260710-gsl-align-kehto-nap-keys-implementation-with](./quick/260710-gsl-align-kehto-nap-keys-implementation-with/) |
| 260710-h7u | Add AGENTS guardrails requiring issue and PR checks against napplet/naps NAP specs | 2026-07-10 | docs/nap-spec-triage-guardrails |  | [260710-h7u-add-agents-guardrails-requiring-issue-an](./quick/260710-h7u-add-agents-guardrails-requiring-issue-an/) |
| 260710-hmp | Make Paja useful for development with static runtime tabs | 2026-07-10 | feat/paja-multi-napplet-tabs |  | [260710-hmp-make-paja-useful-for-development-with-ru](./quick/260710-hmp-make-paja-useful-for-development-with-ru/) |
| 260710-jq1 | Make Paja use a real live relay/outbox runtime path and fix duplicate dialog cancel text | 2026-07-10 | feat/paja-multi-napplet-tabs |  | [260710-jq1-fix-paja-duplicate-cancel-label](./quick/260710-jq1-fix-paja-duplicate-cancel-label/) |
| 260710-jmo | Align Paja runtime tabs with the napplet frame body edge | 2026-07-10 | feat/paja-multi-napplet-tabs |  | [260710-jmo-align-paja-runtime-tabs-with-the-napplet](./quick/260710-jmo-align-paja-runtime-tabs-with-the-napplet/) |
| 260710-k7i | Remove the gap under active Paja runtime tabs | 2026-07-10 | feat/paja-multi-napplet-tabs |  | [260710-k7i-remove-the-gap-under-active-paja-runtime](./quick/260710-k7i-remove-the-gap-under-active-paja-runtime/) |
| 260710-kjt | Fix package docs version rows after Version Packages PR 177 | 2026-07-10 | fix/docs-version-rows-after-pr-177 |  | [260710-kjt-fix-package-docs-version-rows-after-vers](./quick/260710-kjt-fix-package-docs-version-rows-after-vers/) |
| 260710-kwx | Chase current NAP-OUTBOX publish fanout and pin updated Napplet package versions | 2026-07-10 | fix/nap-outbox-spec-chase |  | [260710-kwx-chase-current-nap-outbox-publish-fanout-](./quick/260710-kwx-chase-current-nap-outbox-publish-fanout-/) |
| 260710-pnr | Fix Paja NIP-07 CI ready race and local server shutdown flake | 2026-07-10 | fix/paja-nip07-ci-ready-race |  | [260710-pnr-fix-paja-nip07-ci-ready-race](./quick/260710-pnr-fix-paja-nip07-ci-ready-race/) |
| 260710-oq5 | Fix package docs version rows after Version Packages PR 182 broke Pages docs check | 2026-07-10 | fix/docs-version-rows-after-pr-182 |  | [260710-oq5-fix-package-docs-version-rows-after-vers](./quick/260710-oq5-fix-package-docs-version-rows-after-vers/) |
| 260711-j0x | Add Paja runtime tab share buttons and restore open pointer-loaded napplets between sessions | 2026-07-11 | 96130bc |  | [260711-j0x-add-paja-runtime-tab-share-buttons-and-r](./quick/260711-j0x-add-paja-runtime-tab-share-buttons-and-r/) |
| 260710-oq5 | Fix package docs version rows after Version Packages PR 182 broke Pages docs check | 2026-07-10 | fix/docs-version-rows-after-pr-182 | [260710-oq5-fix-package-docs-version-rows-after-vers](./quick/260710-oq5-fix-package-docs-version-rows-after-vers/) |
| 260711-jhr | Resolve PR #173 merge conflicts | 2026-07-11 | 14f902a | [260711-jhr-resolve-pr-173-merge-conflicts-by-mergin](./quick/260711-jhr-resolve-pr-173-merge-conflicts-by-mergin/) |
| 260711-r4p | Implement usable NAP-UPLOAD in Kehto Paja using Hyprgate's Blossom backend implementation as guidance | 2026-07-11 | d4c7da3 | Verified | [260711-r4p-implement-usable-nap-upload-in-kehto-paj](./quick/260711-r4p-implement-usable-nap-upload-in-kehto-paj/) |
| 260712-slw | Fix Paja naddr relay resolution end-to-end | 2026-07-12 | 8ba8e30 | Verified | [260712-slw-fix-paja-naddr-relay-resolution-end-to-e](./quick/260712-slw-fix-paja-naddr-relay-resolution-end-to-e/) |
| 260723-cvz | Diagnose and document Paja dev-mode opaque-origin CORS failure blocking napplet module scripts | 2026-07-23 | 0af445b | Verified | [260723-cvz-fix-paja-dev-mode-napplet-load-failure-c](./quick/260723-cvz-fix-paja-dev-mode-napplet-load-failure-c/) |
| 260724-czo | Inject a full Class-1 CSP into verified srcdoc loaders | 2026-07-24 | d3d966a | Verified | [260724-czo-inject-a-full-class-1-csp-into-verified-](./quick/260724-czo-inject-a-full-class-1-csp-into-verified-/) |
| 260726-g8r | Update AGENTS.md to require Kehto worktrees under ~/.worktrees/kehto | 2026-07-26 | 683018b | Verified | [260726-g8r-update-agents-md-to-require-kehto-worktr](./quick/260726-g8r-update-agents-md-to-require-kehto-worktr/) |
| 260728-fv2 | Record completed Phase 106 npm and JSR publication and downstream proof | 2026-07-28 | bec8074 | Verified | [260728-fv2-record-completed-phase-106-npm-and-jsr-p](./quick/260728-fv2-record-completed-phase-106-npm-and-jsr-p/) |
| 260728-pub | Publish Kehto against the current Napplet line | 2026-07-28 | 9390eca / b61b8cf | Verified | [260728-pub-update-kehto-compatibility-for-current-n](./quick/260728-pub-update-kehto-compatibility-for-current-n/) |
| 260802-lpw | Adopt the published NAP-INTENT package fixes in Kehto | 2026-08-02 | 32b629b | Verified | [260802-lpw-adopt-the-published-nap-intent-package-f](./quick/260802-lpw-adopt-the-published-nap-intent-package-f/) |
| 260802-o1w | Refresh PR #229 after #232 while retaining the host-side NAP-INTENT parser fix | 2026-08-02 | 599f55c | Verified | [260802-o1w-refresh-kehto-web-229-by-rebasing-fix-in](./quick/260802-o1w-refresh-kehto-web-229-by-rebasing-fix-in/) |
| 260802-q92 | Finish every advertised Paja NAP adapter and replace native confirmation prompts | 2026-08-02 | ee4ca3e | Verified | [260802-q92-finish-paja-nap-capability-closeout-with](./quick/260802-q92-finish-paja-nap-capability-closeout-with/) |
| 260803-osr | Remove the Good Morning-specific live pointer canary from PR #234 | 2026-08-03 | eb24855 | Verified | [260803-osr-remove-the-good-morning-specific-live-po](./quick/260803-osr-remove-the-good-morning-specific-live-po/) |
| 260804-dql | Assess, prioritize, and resolve every review comment on PR #234 | 2026-08-04 | 0c1afc1 | Verified | [260804-dql-assess-prioritize-and-resolve-every-revi](./quick/260804-dql-assess-prioritize-and-resolve-every-revi/) |
| 260819-hwm | Add canonical Blossom scheme support to Paja NAP-RESOURCE with hash verification | 2026-08-19 | b966aef | Verified | [260819-hwm-add-canonical-blossom-scheme-support-to-](./quick/260819-hwm-add-canonical-blossom-scheme-support-to-/) |
| 260819-i86 | Add a root pnpm script to run the static pointer-entry Paja runtime locally | 2026-08-19 | 77235dd | Verified | [260819-i86-add-a-root-pnpm-script-to-run-the-static](./quick/260819-i86-add-a-root-pnpm-script-to-run-the-static/) |
| 260928-cpc | Make the Paja development console collapsible | 2026-09-28 | d3706a9c | Verified | [260928-cpc-make-the-paja-development-console-collapsible](./quick/260928-cpc-make-the-paja-development-console-collapsible/) |
| 261008-fr1 | Support both Blossom resource prefixes in Paja | 2026-10-08 | 03fa4977 | Verified | [261008-fr1](./quick/261008-fr1-SUMMARY.md) |
| 261008-gbn | Accept BUD-10 resource URIs with extensions, discovery hints and verified sizes in Paja | 2026-10-08 | 2b3952b8 | Verified | [261008-gbn](./quick/261008-gbn-SUMMARY.md) |
| 261007-j7k | Paja: load a napplet from a local single-file index.html (file picker + drag-and-drop) | 2026-10-07 | 8f13c56 | complete | [261007-j7k-paja-load-napplet-from-local-index-html](./quick/261007-j7k-paja-load-napplet-from-local-index-html/) |
| 261007-jux | Paja: editable extra Blossom resource lookup servers with live all-tab settings | 2026-10-07 | ecdc9f6e | complete | [261007-jux-paja-editable-extra-blossom-resource-loo](./quick/261007-jux-paja-editable-extra-blossom-resource-loo/) |
| 261007-n18 | Paja: flush independent persisted sidebar accordions, Messages last | 2026-10-07 | 11e4a343 | complete | [261007-n18-paja-flush-sidebar-accordions-with-persi](./quick/261007-n18-paja-flush-sidebar-accordions-with-persi/) |
| 261007-brt | Adopt current NIP-5D events with isolated legacy support | 2026-10-07 | b97b388 | Verified; PR #277 | [261007-brt-adopt-nip-5d-event-schemas-with-isolated](./quick/261007-brt-adopt-nip-5d-event-schemas-with-isolated/) |
| 261009-ctx | Resolve all six Copilot inline comments on PR #277 | 2026-10-09 | d9c44ce | Verified | [261009-ctx-resolve-copilot-review-comments-on-pr-27](./quick/261009-ctx-resolve-copilot-review-comments-on-pr-27/) |
| 261006-ift | Foreground a reused intent handler tab for every behavior.focus hint | 2026-10-06 | e99451be / 4ebf3604 / da8dc309 / 99c7488c | Verified | [261006-ift-foreground-intent-tabs](./quick/261006-ift-foreground-intent-tabs/) |
| 261009-gxe | Canonical intent delivery with tracked, warned compatibility; AGENTS policy separate in #284 | 2026-10-09 | 05d3e013 | Verified | [261009-gxe](./quick/261009-gxe-migrate-pr-277-intent-delivery-to-intent/) |
| 261009-h66 | Require compatibility warnings, tracking and tests in AGENTS | 2026-10-09 | 3c595776 | Verified | [261009-h66](./quick/261009-h66-require-tracked-and-tested-backwards-com/) |
| 261023-oqs | Upgrade playground relay service to applesauce v7 | 2026-10-23 | 40154766 | Verified | [261023-oqs](./quick/261023-oqs-upgrade-playground-relay-service-to-appl/) |
| 261104-fjx | Chase NAP-LLM draft across kehto | 2026-11-04 | c9474917 | Verified | [261104-fjx-chase-nap-llm-draft-across-kehto](./quick/261104-fjx-chase-nap-llm-draft-across-kehto/) |

| 260930-gbm | Enforce NIP-5D CSP in shell with validated host overrides | 2026-09-30 | 375b1ee | Verified | [260930-gbm-enforce-nip-5d-csp-in-shell-with-validat](./quick/260930-gbm-enforce-nip-5d-csp-in-shell-with-validat/) |
| 261009-j8y | Resolve PR #272 conflicts while preserving CSP and local-file admission | 2026-10-09 | 17e3d108 | Verified | [261009-j8y](./quick/261009-j8y-resolve-pr-272-conflicts-with-current-ma/) |

## Session Continuity

Last session: 2026-11-12T22:03:57Z
Stopped at: PR #433 conflicts resolved; existing identity.changed browser skip retained
Resume file: .planning/quick/261112-vyl-resolve-pr-433-merge-conflicts-with-main/261112-vyl-SUMMARY.md

## Operator Next Steps

- Archive the completed v1.29 milestone when maintainers are ready.
- Track the Phase 105 12/24 UI findings as a separately scoped post-merge follow-up.

### Key Context for v1.22 (Phases 90–94)

Authoritative parity source inspected 2026-06-21: `/home/sandwich/Develop/napplet/packages/nap/src` exposes current web NAP domains `shell`, `relay`, `outbox`, `storage`, `identity`, `keys`, `config`, `resource`, `theme`, `notify`, `media`, `upload`, `intent`, `cvm`, `inc`, and deprecated `ifc` compatibility.

- **Phase 90** — create publishable local authoring runtime package and CLI. Complete: package/options/CLI/server/readiness/docs/TypeDoc/tests.
- **Phase 91** — build the actual minimal host page: one iframe, one top bar, one bottom bar, production-shaped sandbox/handshake, and runtime reload/reinit behavior. Complete with focused browser proof; service parity remains Phase 92.
- **Phase 92** — wire every possible Kehto service into the runtime and add a static parity guard against `@napplet/nap`. Complete: real ShellBridge adapter, deterministic development services, local/installed `@napplet/nap` domain guard, representative service traffic e2e.
- **Phase 93** — expose simulation controls for capabilities, ACL, firewall, identity, relay, storage, cache, upload, media, config, and theme. Complete: shared schema, config-file merge, CLI flags, compact UI, shell capability filtering, fixed identity/theme proof.
- **Phase 94** — close with unit/e2e/text coverage, changesets, full gates, push, and PR. Complete: `pnpm docs:check`, `pnpm build`, `pnpm type-check`, `pnpm test:unit`, `pnpm test:e2e` (68 passed), `aislop` 100/100, `git diff --check`, PR #64. Follow-up renamed the implementation package to `@kehto/paja` and added `@kehto/cli` as the owner of `kehto paja`.

**Hard constraints (every phase):**

- Preserve stack-agnostic HMR by loading the user's app URL in the iframe; do not make the runtime Vite-only.
- Keep visible UI minimal by default: top bar + bottom bar only.
- Fill Kehto package gaps where needed; do not hide missing NAP support behind dev-runtime-only shims.
- Publishing remains GitHub Actions / tag-driven; no local package publishing.

## Decisions

- [Phase ?]: Runtime ingress drops every valid capability envelope until SessionRegistry has a source-bound NAP-SHELL session.
- [Phase ?]: shell.init is withheld without trusted creation-time identity; ready payload claims are ignored and registration IDs preserve reload semantics.
- [Phase ?]: ShellCapabilities now delivers only frozen bare domains; numbered protocols, naps, and sandbox payload fields are removed.
- [Phase ?]: Host grants are per trusted creation identity and can only narrow exact live, non-disabled domains and services.
- [Phase ?]: Injected shell supports(domain) is unary exact membership over the first valid frozen parent init.
- [Phase ?]: resolveShellEnvironment remains a host-only package export and is absent from injected and shim-facing APIs.
- [Phase ?]: Paja resolves bootstrap and shell.init from the same trusted OriginIdentity with equal content and isolated frozen snapshots.
- [Phase ?]: Paja shell.ready identity now comes only from pre-srcdoc origin-registry registration, never mutable browser state.
- [Phase ?]: Playground prelude membership is resolved from trusted OriginIdentity and live disabled-aware wiring, never manifest requirements or gateway data.
- [Phase ?]: Existing playground frames retain frozen first-init snapshots; only a new registration reflects later disabled-service wiring.
- [Phase ?]: Convention query transposition is serialized in the injected web prelude and never performed by the runtime router.
- [Phase ?]: inc.event sender is derived solely from the authenticated source session dTag.
- [Phase ?]: Unique live dTag resolution fails closed on duplicate owners.
- [Phase ?]: INC channels expose dTags and opaque IDs; teardown is shared across close, destroy, and revocation.
- [Phase ?]: INC binding uses the #89/#90/#92 exact-head contract with a projection-side reusable normalizer.
- [Phase ?]: INC assignment preserves extension fields but restores canonical convention operations and symmetric channel handles.
- [Phase ?]: Generic service dispatch reserves exact inc.emit messages for IncRuntime; topic text cannot select a handler.
- [Phase ?]: Direct canonical service routing remains keyed by the wire message.type domain.
- [Phase ?]: Notification services ignore every inc.emit input; only direct notify.* envelopes can trigger service behavior.
- [Phase ?]: The legacy audio topic service and its public types are removed; canonical media behavior remains direct-domain based.
- [Phase ?]: INC channel ACL is checked only at inc.channel.open; established routes are authorized by opaque membership.
- [Phase ?]: Only block and relay:read revoke events invalidate matching live dTag and aggregateHash channel routes.
- [Phase ?]: Keep direct notify.* notification examples isolated from opaque INC transport.
- [Phase ?]: Bot and chat keep core INC chat flows without notification-service side effects.
- [Phase ?]: Direct services route only from the exact wire message.type domain; INC topics never choose a service.
- [Phase ?]: Only the authenticated runtime attaches INC sender identity and produces delivery envelopes.
- [Phase ?]: Paja INC proof uses the installed shim bundle through real opaque-origin srcdoc and verifies Kehto-owned operations are restored after namespace assignment.
- [Phase ?]: The Paja reload fixture consumes shell.init via protected shell.onReady to avoid raw-listener timing races.
- [Phase ?]: NAP-INC #89/#90/#92 exact heads govern the playground public-API event and symmetric-channel browser proof.
- [Phase ?]: Focused playground INC proof uses an opt-in IPv6 base URL to avoid an unrelated IPv4 listener on port 4174.
- [Phase ?]: Pinned active INC guidance to draft heads #89/#90/#92 and linked living PRs instead of copying protocol text.
- [Phase ?]: Kept query-to-text payload transposition in the binding while runtime routing remains exact and queryless.
- [Phase ?]: Reserved NAP-INTENT lifecycle changes for Phase 104 and released package adoption for Phase 105.
- [Phase ?]: Phase 102 release metadata uses separate minor changesets for runtime, shell, ACL, and services; intent lifecycle and published package adoption remain Phase 104 and 105.
- [Phase ?]: Full Playwright supports an isolated IPv6 Kehto preview; 69 tests pass, the Phase 102 channel proof is green, and 7 legacy demo/fixture failures remain at the Phase 105 published-package adoption boundary.
- [Phase ?]: Runtime identity/theme denials use exact same-domain safe results; unsupported messages are silent.
- [Phase ?]: Identity public-key failures resolve once as a correlated empty-pubkey result; provider errors remain stable and non-sensitive.
- [Phase ?]: Theme service normalizes incomplete values to the fixed complete fallback before its sole changed callback.
- [Phase ?]: Injected identity and theme operations are stable frozen objects preserved across direct-domain and whole-namespace assignment.
- [Phase ?]: Only trusted-parent MessageEvents may settle identity/theme requests or invoke automatic change callbacks.
- [Phase ?]: Identity and theme host pushes require a shell.ready session, its frozen domain environment, and a current recipient ACL grant per window.
- [Phase ?]: Identity change pushes are sender-null and recipient identity:read; concurrent empty-pubkey sessions are evaluated independently.
- [Phase ?]: Paja forwards retained ThemeService callbacks through one attached eligible-session ShellBridge path; controller code never directly fans out theme changes.
- [Phase ?]: Paja's opaque-origin theme proof uses automatic protected onChanged delivery and an immediate theme.get, with no subscribe or unsubscribe traffic.
- [Phase ?]: Playground theme delivery now flows only through ThemeService state then the eligible ShellBridge push.
- [Phase ?]: Connecting and initial disconnected signer snapshots do not publish identity.changed; connected and sign-out transitions do.
- [Phase ?]: Pinned NAP-IDENTITY, NAP-THEME, and web projection authority to napplet/naps@896c32c92deee68dc4d10fc1132b62df20cccb6f.
- [Phase ?]: Kehto denied/unavailable theme reads use one complete fixed normal result without error as an explicit upstream-spec-gap reconciliation.
- [Phase ?]: The unrelated Phase 102 Paja INC-after-reload failure remains out of scope; no protocol workaround was added.
- [Phase ?]: Published Kehto core/nap peer declarations are bounded to >=0.29.0 <0.30.0; JSR maps retain ^0.29.0 release-line mappings.
- [Phase ?]: @napplet/shim 0.27.0 remains development-only and non-shell; Kehto retains its host-owned mandatory NAP-SHELL prelude.
- [Phase ?]: During Phase 105's ordered app migration, package graph guards accept only a complete 0.28 or 0.29 line per manifest while lock snapshots require the published 0.29 line.
- [Phase ?]: Remaining playground apps and browser fixtures use exact published 0.29.0/0.27.0/0.25.0/0.12.0 pins with a generated third lock checkpoint.
- [Phase ?]: Package-line guards dynamically inspect active manifests, JSR maps, final lock snapshots, and frozen installed metadata.
- [Phase ?]: Keep the Kehto-owned mandatory NAP-SHELL prelude because published core/shim 0.29.0/0.27.0 omit the generic shell API.
- [Phase ?]: NAP-INTENT values now come from released @napplet/core 0.29.0 while Kehto retains resolver and delivery policy.
- [Phase ?]: Paja retains serializable verified manifest and pointer facts independently from browser frames.
- [Phase ?]: Paja intent selection revalidates exact installed contracts and sender-aware explicit authorization before acceptance.
- [Phase ?]: Playground intent availability comes only from a persistent resolver-verified catalog, never the live frame map.
- [Phase ?]: Playground intent delivery waits for the registered current shell.ready source and sends exactly once without INC.
- [Phase ?]: Paja installs only resolver-verified manifests; source-bound readiness uses registered MessageEvent.source plus tab generation.
- [Phase ?]: Paja retains ThemeService as the only state-before-one-push theme route.
- [Phase ?]: Scope firewall init-burst accounting to host-attested iframe lifecycles while retaining dTag-wide rate limits.
- [Phase ?]: Playground profile intents advertise the live intent service through the stable adapter and reuse only origin-registered, session-bound ready targets.
- [Phase ?]: Profile picture and banner media use resourceBytes plus revocable Blob URLs; no standalone NAP-RESOURCE wire semantics were inferred.
- [Phase ?]: Profile cold-start verification closes live frames without revoking their verified catalog records, then proves one intent delivery without INC.
- [Phase ?]: The active playground gateway guard mirrors published intent/resource manifests and forbids legacy profile INC imports or carriers.
- [Phase ?]: Classify static migration evidence to explicit live sources while excluding history and intentional fixtures.
- [Phase ?]: Retain the Kehto-owned mandatory NAP-SHELL prelude as positive proof of the published core/shim shell omission exception.
- [Phase ?]: Treat the core/nap 0.29.0 peer-floor increase as breaking 0.x work and classify every affected published package as minor.
- [Phase ?]: Retain Kehto host-owned NAP-SHELL prelude because published core 0.29.0 and shim 0.27.0 omit generic shell.
- [Phase ?]: Treat resource hardening as non-normative Kehto policy because pinned master has no standalone NAP-RESOURCE.md.
- [Phase ?]: Installed resolver-verified manifests remain distinct from live frames/controllers for availability and selection.
- [Phase ?]: Kehto retains its host-owned mandatory shell prelude because published shim 0.27.0 is non-shell.
- [Phase ?]: Profile media follows NAP-IDENTITY resource.bytes delegation without inferring standalone NAP-RESOURCE wire semantics.
- [Phase ?]: PR #89 semantic delta is conformant: symmetric INC channel obligations already exist in runtime and prelude.
- [Phase ?]: Phase 106 active scans explicitly separate current guidance from historical records.
- [Phase ?]: Focused browser evidence records all five real-shell protocol flow classes; mandatory skips or failures block release readiness.
- [Phase ?]: Phase 105's 12/24 desktop/mobile UI audit remains visible non-blocking protocol-release debt owned by Kehto maintainers.
- [Phase ?]: At its original task boundary, Plan 106-02 ends at PR #204 readiness evidence; merge, versioning, exact-main CI, tag, and publishing were then-unexecuted release-process steps.
- [Phase ?]: Phase 106 release readiness requires local gates plus exact-SHA CI before PR #204 can be called merge-ready.
- [Phase ?]: Phase 105 UI audit remains explicit non-blocking Kehto-maintainer follow-up debt, not a visual pass.
- [Phase ?]: The post-Phase-106 publication follow-up is distinct from the original PR-readiness boundary and is complete only with exact-main CI/Pages, successful npm/JSR publishing, direct registry metadata, and a clean downstream install/import/build.
- [Phase ?]: A release is not current merely because its workflow succeeded; the published Kehto peer window must accept the registry's current Napplet `latest` line.
- [Phase ?]: Corrective PR #220 supplies the eight-package Changeset omitted from the prior release path; PR #221 and Release #30389303760 publish the Napplet 0.31-compatible line.

### Phase 107 decisions

- Use NAP-INTENT draft PR #106 `fc121fc264615482143eda86125863d2e1f741a2` and NIP-5D PR #2303 `020cb8b33a9e4c6b8ca4b2f9d0ed0a67843b68f7`; both draft heads rechecked before shipping.
- Invoke external URLs through a verified signed launcher. Native external-origin sender semantics remain a documented upstream spec gap.
- Retain canonical local intent types until the published Napplet package catches up; warn on legacy object invocation and INC delivery adapters.
- Success means retained responsibility. Host-only source-window correlation cannot appear in canonical results or delivery payloads.
- Preserve the primary checkout's unrelated package.json changes. Work lives in `~/.worktrees/kehto/paja-intent-links` on `feat/paja-intent-links`.

## Debug closeout: issue #303

2026-10-14: Added explicit registered-service extension routing on
`fix/registered-service-routing` (implementation `7e9596bb`). Exact message
declarations, live source/domain/ACL/firewall gates, and reply lifetime checks
are verified by 2,156 unit tests, all 123 browser tests, a built-package adaptation
of the issue reproduction, build/type/docs checks, and quality score 100/100.
Conformance authority and host-extension limits are recorded in
[the resolved debug session](./debug/resolved/registered-service-routing.md).

## Issue audit: #304

Relay ACL revocation now retires ordinary adapter/service subscriptions and queued
callbacks. See `debug/resolved/relay-acl-revocation.md` and `INBOX-TRIAGE.md`.
Build/type/docs/quality and 2,164 unit / 123 browser tests pass.

## Firewall approvals execution checkpoint

2026-10-17: Worktree `/Users/sandwich/.worktrees/kehto/firewall-approvals`, branch `feat/firewall-approvals`, baseline `0958a8b1`. Original request in FIREWALL-GOAL.md. Research/consumer matrix committed. Plan 111-01 additive rate primitive verified; next is 111-02 pure approvals, then phases 112–115. The goal is active and the full migration is unfinished.

2026-10-17: Plan 111-02 pure approval policy implemented and verified (50 focused tests, package type/build, docs, quality 100). Next: execute `.planning/phases/112-runtime-approval-lifecycle/112-01-PLAN.md`. Old Firewall gate and host consumers remain on legacy behavior; full objective is not achieved. All commits are local; no PR for this goal yet.

2026-10-17: Phase 112 internal coordinator checkpoint implemented; 16 new lifecycle regressions and full 2,298-test unit suite pass, runtime types pass, quality 100. See `phases/112-runtime-approval-lifecycle/112-01-CHECKPOINT.md`. Coordinator is not yet wired or exported publicly. Continue phase 112 persistence/principal/ingress integration; phases 113–115 and open PR remain outstanding. Goal remains active.

2026-10-17: Runtime durable state, source principal plumbing through shell, and reference LINK service are integrated behind host permission adapters. Full 2,323 unit / 125 browser tests pass, build/types/docs pass, quality 100. Plan 112 remains incomplete: migrate general ingress/extensions and all other services, then app admission/UI/network controls and final shipping. See the updated 112-01 checkpoint and docs/firewall-approvals.md for exact integration limits. The goal remains active; no PR yet.

2026-10-17: Admission, extension authorization, prompt budgets, and concurrent-policy revalidation verified: 2,370 unit tests, build/types/docs, quality 100. Phase 112 checkpoint records remaining service and app migration. Full goal active; no PR yet.

2026-10-17: Resource lifecycle prerequisite fixed and tested before resource
approval integration: metadata-wait cancellation, bulk capture, duplicate IDs,
replacement cleanup, detach. 2,379 unit tests/build/types/docs/quality100 pass.
Resource authorization and host migrations remain incomplete. Continue request-
scoped approval cancellation, then phase 113 service boundaries.

2026-10-17: Request-owned cancellation now propagates through the service runtime
into approval prompts/actions. Seven regressions, full 2,386 units, build/types/
docs, quality100 pass. Next: plan/execute phase113 service authorization with
resource canonical-wire drift and destination checks included; do not stop at
optional APIs. Paja/playground migration and PR still outstanding.

2026-10-17: Extension declaration race fixed in 9e8a77ca; 2,389 unit tests,
build/types/docs/quality100 pass. Phase113 context and research written; typed
service_plan agent is preparing executable plans. Retrieved exact open draft refs
for eight previously uncaptured service domains; see 113-RESEARCH.md follow-up.
Phase113 still requires plan-checker review before execution. Full goal active.

2026-10-17: Reference resource service now authorizes individual URLs and immediate
HTTP(S) origins through runtime, holding grants through body consumption. 2,394
unit tests/build/types/docs/quality100 pass. Phase113 plan drafts now exist; typed
planner finishing remaining plans before checker. Remaining resource resolver/wire
and all host migration scope unchanged.

2026-10-17: Resource execution group113-01/02 passed focused typed checker review;
plans committed92574e78. Shared atomic completion gate covers canonical wire,
all consumers, protected DNS-safe proxy, full build/types/unit/docs/browser/quality.
Typed resource_execution agent is running on the shared worktree, owns this group
and its resource implementation files; root must not duplicate/revert its edits.
service_plan agent is revising other113plans/VALIDATION/research after broader
checker findings. No phase or full-goal completion claim; no PR yet.

2026-10-17: Full Phase113 plan review PASSED after closing the Wave2 validation
release mismatch. All18plans and40task validation map are committed (ea7deeb1);
resource01/02 still require their combined full gates before any downstream service
execution. resource_execution remains live; service/shell types pass provisionally,
Paja migration/tests ongoing. Host114 context committed e5a6f294 from actual loader
and CSP findings; host_research owns114-RESEARCH only and is live. No full resource,
phase, or goal completion claim. Next: collect resource combined verification, then
execute113wave3; collect114research and plan/check host integration. Goal active.

2026-10-17: Continued source/spec review found Plan113-03 needs explicit runtime
and adapter-contract work: signing/encryption and buffer delivery precede service
gates; publish destinations are hidden; query synthesizes subscribe. Authority
handoff committed547a719b. Independent checker narrowly reopened03; service_plan
is revising03 and validation/dependency references. Other service plans and resource
01/02 release contract remain valid. resource_execution committed recoverable
55f54f1c WIP, now migrating service/shell tests; do not claim combined gates passed.
Host research returned then was resumed to correct remote subresource CSP bypass
(script/style/image/font/worker traffic is direct network even with connect-src none).
Await corrected114research before planning. Live agents at this checkpoint:
resource_execution, service_plan, host_research. Goal remains active, no PR yet.

2026-10-17: Root completed proxy security slice under113-01/02, committed
2c453829 as WIP (not resource group completion). Added DNS/address pinning,
HTTP-valid port-scoped cookie, readable per-hop redirect metadata, deadline/body
bounds, disconnect cancellation, policy doc and Paja changeset. 48 focused
proxy/server tests and Paja typecheck pass; logs /tmp/kehto-proxy-security.log
and /tmp/kehto-proxy-types.log. Quality96 currently from two executor-owned
resource migration findings (unused responseBlob and resource-demo doublecast);
executor notified. Proxy files handed back to resource_execution for fullgroup
integration. Relay03/19 atomic plan split independently PASSED; updatedplans and
corrected114research committeddaee710d. host_plan now owns114plans/validation;
resource_execution stillowns active resource migration. Next: resource fullgates,
then113wave3; collect/check114plans. Goal active, no PR yet.

2026-10-17: Root completed the three pending Paja resource integration test
migrations in f6072a17: proxy POST/body destination assertions, canonical string
wire bytes, URI xs candidate hints, preserved fallback/settings/hash/migration
warning regressions. Focused 13 tests and Paja type-check pass. Rechecked
NAP-RESOURCE ae5b9c64ab8a4d8909f288829a01e99d6bd713bc via GitHub before edits.
Found Blossom proxy redirect handling gap; resource_execution fixed it and reports
147 focused Paja tests/types passing. Root current-tree AI-slop gate passes100,
log /tmp/kehto-resource-final-quality.json. Executor owns all remaining resource
source/docs/E2E changes and full combined gates; no resource completion claim yet.
Host planner remains live on114plans/validation. Next: collect resource fullgate
results, fix any failures, then release113wave3 and review114plans. Goal active;
no PR yet. Prior prompt-only goal turn made no implementation progress; this turn
revalidated the live worktree/agents and delivered the committed test migration.

2026-10-17: Independent resource lifecycle review found two additional confirmed
regressions, saved as explicit RED WIP checkpoints. ab3a17c1 adds
resource-network-lifetime.test.ts: revoking the network grant after response
headers leaves its AbortSignal live while body consumption waits. b250dc3c adds
paja-resource-network-denial.test.ts: both HTTPS and Blossom prevent transport
but incorrectly return network-error instead of canonical blocked-by-policy.
Checked NAP-RESOURCE ae5b9c64 lifecycle/error policy before tests; retaining the
network grant through the body is explicit Kehto policy. New test ownership and
both findings handed to resource_execution; no root uncommitted changes remain.
Existing fullgate results must be rerun after fixes; do not release113wave3 yet.
Host planner live on114plans/validation (01–10 drafted, remaining browser and
fullgate plans in progress). Prior turn was progress (f6072a17 test migration);
this turn adds evidence and regression checkpoints, not resource completion.

2026-10-17: Root follow-up review found same-origin redirect deadlock introduced
by retaining network operation approval until resource completion. Saved RED
8253a81a; executor fixed it and reports focused111 tests passing. Root docs:check
and pinned quality100 passed at that checkpoint (/tmp/kehto-resource-reviewed-*).
Subsequent review found early same-origin reuse published an unapproved signal:
two concurrent resolver calls execute the second transport before the prompt is
answered. Confirmed RED6acabfea (resource-network-concurrency.test.ts); handed
source/test ownership to resource_execution. Resource group remains incomplete;
fullgates must include the latest concurrency regression. Also requested negative
transport-rejection and cancellation cleanup coverage for held network operations.
Host planner completed12plans/33tasks+VALIDATION; root caught stale mandatory-shell
wording and verified NAP-SHELL19de5ce optional semantics via GitHub. Planner fixed
all affected plans. Typed service_plan_check now owns114-PLAN-REVIEW only and is
reviewing the complete set; root must collect verdict before implementation.
Previous goal turn was progress (two regression checkpoints); this turn adds
confirmed same-origin/concurrency evidence and starts independent host plan review.

2026-10-17: Host114 checker returned2 blockers: unresolved live-development graph
assumption and non-exhaustive CSP directive classification. host_plan is revising
114RESEARCH/plans/VALIDATION only. Bounded decision: live dev/HMR is explicitly
approved direct-network mode without resource; resource-safe development accepts
one prebuilt self-contained HTML artifact, never assumes arbitrary transitive live
graph capture. Closed CSP directive handling must cover media/frame/child/manifest/
object and unknown additions with unit/browser evidence. Recheck revised plans.
Resource executor simplified held origin approvals to separate readiness/lifetime
from transport callbacks. Root expanded resource-network-concurrency.test.ts:
3/3 pass for denied concurrent work, successful shared origin approval, and revoke
while sibling callback waits; committed dbe0c482, ownership returned. Validation
now lists all new resource network suites (c85eb408). Latest quality scan99 has
one redundant catch in executor-owned resource-authorization.ts:88; executor
notified. Full resource gates and final source commit still pending. Prior turn
was progress; current turn delivers expanded regression evidence and resolves
host planning decisions, without claiming group or full-goal completion.

2026-10-17: Host114 revised plan set independently PASSED and committed1a15764e
(12plans/33tasks/9waves plus research/validation/review). All optional-shell,
bounded development, and exhaustive CSP findings closed. Host execution still
requires completed113 integration. Both planner/checker finished; available for
future workflow tasks. Resource executor remains live on fullgates/source closure.
Root discovered published package docs still described9511232 servers/requests
and browser-only transport despite structuraldocs passing. Corrected paja,
services, shell package docs in900217fd, including canonical wire, protectedproxy,
request-bound network lifetime, compatibility, and explicit114isolation prerequisite.
Docs:check PASS (/tmp/kehto-resource-package-docs.log), pinnedquality100
(/tmp/kehto-resource-package-docs-quality.json), diffcheck clean. Executor notified
servicesREADME:55 still needs its owned stale-contract update. Prior turn was
progress; this turn closes reviewed114planning and published-doc drift. Full
resource gates/summary remain pending; no PR or fullgoal completion claim.

2026-10-17: Resource source fixes committed ecc8c23e; executor reports full
build/typecheck, unit191files/2450tests, focused247tests, docs/quality green and
isolated Paja browser modes passing. Root refused group completion without full
125-test E2E gate. Unrelated docs Vite occupied4173; preserved it and added shared
validated KEHTO_HARNESS_PORT override (playwright/Vite/CORS fixtures/README),
committed05c60d8a. Run fullsuite with KEHTO_HARNESS_PORT=42873 pnpm test:e2e.
Full run session66350 TERMINAL exit1:124passed/1failed2.5m, sole resource-demo
browser path fails with invalid-request resource.bytesMany requires nonempty urls.
Logs/tmp/kehto-resource-full-e2e.log and test-results/nap-resource-resource-demo-loads-and-renders-a-remote-image-chromium/error-context.md.
resource_execution owns diagnosis/fix, informed fullrun stopped and rebuild safe.
Do not mark01/02 complete or releasewave3 until fixed and fullsuite green.
Root currenttree typecheckPASS (/tmp/kehto-resource-final-types.log), docsPASS
(/tmp/kehto-resource-harness-docs.log), quality100(/tmp/kehto-resource-harness-quality.json).
Previous turn was progress; this turn made fullbrowser verification possible and
found a real missed consumer regression. Goal active, no PR yet.

2026-10-17: Resource demo failure traced to @napplet/shim0.30 overwriting the
canonical injected resource binding with retired requests payloads. Executor
removed that import in ff67026e (comment correction f56712a3); focused browser2/2
passed. Root updated two static guards and documented RESOURCE_HOST_PROJECTION
exception against NAP-RESOURCE ae5b9c64 in29d3594e. Fullunit nowPASS191files/2451tests
(/tmp/kehto-resource-final-unit.log), docsPASS(/tmp/kehto-resource-projection-docs.log),
quality100(/tmp/kehto-resource-projection-quality.json). Full E2E rerun with
KEHTO_HARNESS_PORT=42873 pnpm test:e2e completed125/125 PASS2.3m; session5842
TERMINALexit0; log/tmp/kehto-resource-full-e2e-final.log. Source build passed.
Executor notified rebuild safe. Before final01/02 summaries, resource_execution
is auditing feed/profile media SDK consumers for the same stale wire/Blob helper
behavior; current green suite alone does not prove those images consume canonical
wire. Root holds no dirty code. After audit/fixes/gates, collect01/02 summaries,
then executewave3 (relay03+19 atomic group and disjoint service plans). Host114
plans remain reviewed/committed and gated on full113 completion. Prior turn was
progress; this turn closes actual browser regression and yields fullgreen evidence.

2026-10-17: Continuation re-read full objective; previous prompt-only turn made no
implementation progress. Resource consumer migration committed3ce1e1e2 by executor:
feed/profile now use host projection; targeted unit27/browser2/type/docs passed.
Root audit found two additional real network bypasses and committed red regressions
afb001d0 in tests/unit/resource-discovery-authorization.test.ts. authorizeNetwork
previously executed every non-HTTP scheme without permission; corrected WS/WSS
origin approval and fail-closed unsupported/credential destinations. Six helper
cases PASS plus nine existing concurrency/lifetime/approval tests PASS. Blossom
discovery test remains RED: browser-resource getBlossomServers -> event resolver
getServers -> baseRouter.query invokes unapproved relay work. resolveRelays can
itself discover NIP65 lists and query relay options are hints, so merely wrapping
those calls with approval for an assumed destination is insufficient. Executor
resource_execution assigned complete discovery transport/cancellation/cache fix,
including required router seams and docs; preserve author discovery functionality.
NAP-RESOURCE PR80 head rechecked unchanged ae5b9c64. Hold01/02 summaries and all
downstream execution until regression fixed and combined full gates rerun.

2026-10-17: Previous turn was progress (97e50f2c helper fix and afb001d0 red
discovery evidence). Current audit found missing completed-ID replay ledger in
resource-service despite113-01 requirement. Three new behavioral tests first
failed on repeated transport calls. Added per-window bounded1024 completed IDs,
kept in-flight ownership independent, suppressed malformed ID reuse, and cleared
history on source destruction/detach. Five new tests plus37 related tests PASS;
services type-check PASS (session7033 terminal0), docs:check PASS (session20129
terminal0, /tmp/kehto-resource-replay-docs.log), quality100
(/tmp/kehto-resource-replay-quality.json). Updated service docs and changeset.
RESOURCE80 exact head rechecked unchanged ae5b9c64. resource_execution remains
active on discovery transport fix across Paja resolver/adapter/router seams.
Full resource group remains incomplete pending discovery regression and combined
gates; no downstream113/114 execution or PR yet.

2026-10-17: Previous turn made progress with replay fix201e3572. Current review
confirmed discovery teardown race: clearWindow removes maps, but a late lookup
repopulates cache and replacement window receives stale.example. Committed
red regressionbc4bc6f3 tests/unit/paja-resource-discovery-generation.test.ts;
resource_execution owns fix and test now along with active discovery migration.
Root also ran explicit playground tsc (session51527 terminal1): six errors from
stale ResourceServiceOptions fields in demo-hooks.ts. Root type-check previously
skipped this app because package lacks script. Added explicit script/tsc gate to
113-17 (already owns host constructor migration), recorded in113VALIDATION.
No root code edits pending. Discovery and combined resource gates remain open;
then downstream113 and host114 must complete before fullgoal/PR completion.

2026-10-17: Previous turn delivered generation regressionbc4bc6f3 and explicit
playground verification planef013847. Resource executor currently wires approved
bootstrap NIP65 and immutable selected relay BUD03 reads, carries cancellation,
and adds source-generation guards. Root supplied committed589329e5 real backend
query cancellation regressions (3cases), with existing25 relay-runtime tests all
PASS and Paja tscPASS; session72803 terminal0. Quality100 recorded in
/tmp/kehto-resource-discovery-transport-quality.json. Root returned test ownership
to resource_execution and added113VALIDATION evidence. Discovery source/tests
remain executor-owned WIP; combined full resource gates and summaries still
pending. Fullgoal remains active; no downstream execution or PR yet.

2026-10-17: Previous turn delivered backend cancellation regression589329e5.
Discovery source3b4cbb22 committed; executor reported139focused tests and Paja
tscPASS. Root review found NIP65 registry iteration selected old event afternew;
executor corrected selection while migrating old integration mocks. Root added
actual adapter approval tests22e5f35d:3PASS, signed fixtures, bootstrap/author
deny before query, live signal and prior exact approval asserted inside backend
query, successful bytes, old relay excluded. Quality100
(/tmp/kehto-resource-adapter-approval-quality.json). Test ownership returned to
resource_execution, which owns remaining integration migration and full combined
gates (including full E2E on42873). No root process live, no summaries yet.

2026-10-17: Previous turn delivered adapter approval tests22e5f35d and plan
evidence467f60df. Current worktree clean at turn start except executor-owned
browser-adapter.ts patch. Reviewed discovery source and verified focused three
suites11/11PASS (session83161 terminal0): adapter denial/allow, network helper,
source-generation cleanup. Executor now fixes NIP65 newest-event selection and
migrates old Blossom integration mocks, then runs combined full build/type/unit/
docs/quality/E2E gates (42873). Root found potential pre-approval signer-provider
getRelays I/O in getPajaBootstrapRelayUrls and asked executor to trace supported
implementations/guard or document boundary. No root source edits. Phase113-01/02
summaries and downstream service execution remain pending full gates and review.

2026-10-17: Phases 111–114 implemented and committed on `feat/firewall-approvals`.
Firewall is the pure approval authority; rate limiting is independent; runtime
coordinates bounded source-bound requests; services and both hosts use the
shared admission and revocation path. Paja covers verified/local/live-dev
launches; playground remains verified-only. The consumer matrix and Phase 114
summaries record protocol refs and deliberate gaps. Final gates passed: build
and type-check, 207 unit files / 2,625 tests, 133 Chromium tests, docs,
changesets, diff integrity, and AI-slop 100/100. Playwright used harness port
43173 because an unrelated local server held 4173. Phase 115 final audit and
PR remain active. Unrelated `.planning/WINDOWS.md` is preserved unstaged.

2026-10-17: Final audit completed and PR #336 opened at
https://github.com/kehto/web/pull/336. Branch `feat/firewall-approvals` is
pushed. Source, tests, docs, changesets, and protocol notes are in the PR;
only unrelated `.planning/WINDOWS.md` remains uncommitted in the worktree.

2026-10-19: PR #336 CI follow-up reproduced the isolation-test timeout with
Node 20.20.2. Browser assertions completed, but Chromium's speculative TCP
connection prevented HTTP fixture shutdown. d2a86fe1 closes remaining fixture
connections after stopping its listener. Focused traced repeats passed 9/9;
full Node 20 E2E passed 133/133 (2.5m, harness 43373). Build, type-check,
2,625 unit tests, docs, diff integrity, and pinned quality 100/100 passed.
NIP-5D 5560820f and NAP-RESOURCE ae5b9c64 rechecked unchanged; isolation
behavior remains conformant. Debug record: debug/resolved/pr336-ci-isolation.md.
Unrelated WINDOWS.md and primary-checkout package.json changes are preserved.

2026-10-19: Integrated main 47b2f1c8 because GitHub could not run PR CI with
merge conflicts. Kept released host/intent fixes and isolated upload cancellation
errors without weakening Firewall ownership. Updated upstream FS browser probes
to declare optional FS and use shared admission. Combined gates passed: build,
types, 2,637 units, docs, changesets, quality 100/100, and all 141 browser tests
under Node 20 CI settings (140 passed; one unrelated page-load test retried).
See debug/resolved/pr336-main-integration.md. WINDOWS.md restored unchanged.

### Debug Sessions Completed

| Session | Date | Commit | Result |
|---------|------|--------|--------|
| [NIP-5D all event kinds](./debug/resolved/nip5d-all-event-kinds.md) | 2026-10-20 | f30cfa80 | Root 15129, named 35129 and snapshot 5129 loading verified across core and hosts |
| [NAP-MEDIA player](./debug/resolved/nap-media-player.md) | 2026-10-27 | 72c1a432 | Paja/playground audio-video player, ownership and lifecycle verified; 2,303 unit and 153 browser tests pass against NAP-MEDIA draft 7806f438 |
| [NAP-MEDIA live radio](./debug/resolved/nap-media-live-radio.md) | 2026-10-27 | ae738167 | Funclet Omarchy stream plays unchanged in local Paja; bounded MP3/AAC transport and both hosts verified; 2,307 unit and 155 browser tests pass |
| [NAP-MEDIA CI](./debug/resolved/nap-media-ci.md) | 2026-10-27 | 5c9562af | Replace zero-frame OS-prime audio with playable PCM silence; use managed modern-headless Chromium; repeated media/controller checks pass and PR #354 tracks final CI |

## Debug closeout: issue #416

2026-11-10: PR [#419](https://github.com/kehto/web/pull/419) admits core 0.40 / nap 0.39 across all eight host consumers, aligns development/JSR maps and release changesets, and accounts for five optional unimplemented domains. Build/type/docs/frozen install, 3,368 units, 124 browser tests (one existing skip), strict packed npm/pnpm installs and quality 100/100 pass. Upstream intent-type drift is tracked in napplet/web#328 and kehto/web#418; current no-ID/string-sender wire stays conformant with NAP-INTENT draft #128 at 74f9bf85. See [the resolved session](debug/resolved/416-current-napplet-peers.md). Publication follows review and the normal release flow.

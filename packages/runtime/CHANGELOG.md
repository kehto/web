# @kehto/runtime

## 0.33.0

### Minor Changes

- ffec463: Run services in their own workers (kehto/web#568, phase 2).
  `createShellBridge(adapter, { experimental: { runtimePlacement: 'worker', servicePlacement: { relay: 'worker' }, serviceWorkers: { relay: { module } } } })`
  starts the service in a dedicated worker (`@kehto/shell/service-worker.js`, or
  your own bundle with `startServiceWorker`) and forwards `(windowId, message)`,
  relay plans, relay executions and lifecycle calls to it over an ordered link from
  the runtime worker. `bridge.attachMediaPort` hands an `AudioWorkletNode.port`
  to the runtime worker or a service worker, and `bridge.getServiceWorkerStats`
  reports their busy time. `RuntimeWorkerPolicy` gains `serviceStartTimeoutMs`,
  `servicePlanTimeoutMs` and `maxPendingServiceRequests`, each with a ceiling.

  `@kehto/runtime`: `RelayPlanningServiceHandler` gains an optional
  `planRelayOperationAsync`, which the runtime awaits for a relay service in
  another thread; a failed planner is reported as `relay service unavailable`
  (`RELAY_SERVICE_UNAVAILABLE`), never as a denial. Services without it are unchanged.

## 0.32.0

### Minor Changes

- 1beab37: NAP-INC channel limits (napplet/naps#162 @ `005a70f`): `SendToNapplet` may now return `false` (or throw) when it could not hand a message to a napplet. An undeliverable `inc.channel.event` closes that one channel and sends `inc.channel.closed` with `reason: "delivery failed"` to both endpoints; `inc.channel.broadcast` delivers or closes each peer channel on its own and no longer stops at the first failing peer. An `inc.channel.open` whose target cannot take `inc.channel.opened` fails as `target unavailable`. Adapters that return nothing behave as before.

### Patch Changes

- 1beab37: Move the host line to `@napplet/core` 0.46.0 / `@napplet/nap` 0.45.1 (napplet/web#372, the NAP-INC chase to napplet/naps#162 @ `005a70f`). Every `@napplet/core` peer range now ends at `<0.47.0`; `@napplet/nap` ranges and all peer floors are unchanged. Core 0.46.0 removes the shell command keys (`STREAM_*`, `KEYBINDS_*`, `WM_FOCUSED_WINDOW_CHANGED`) from `TOPICS`, which `@kehto/shell` re-exports, so those keys are gone for hosts that install core 0.46 (`KEHTO_INC_SHELL_TOPICS_RETIRED`). No Kehto code read them and the INC wire is unchanged.
- Updated dependencies [1beab37]
  - @kehto/acl@0.20.8
  - @kehto/firewall@0.11.1

## 0.31.2

### Patch Changes

- a97e392: Stop charging established NAP-INC channel traffic. `inc.channel.emit` and `inc.channel.broadcast` no longer spend the permission coordinator's shared storage/INC/config budget and no longer pass the legacy Firewall gate, so a sustained channel stream is not silently dropped. `inc.channel.open` is still charged and still gets its correlated `rate limit exceeded` denial (NAP-INC master `377bf939`, auth-on-open).

## 0.31.1

### Patch Changes

- aaa7f41: Failed `upload.info` replies now carry the `info` the NAP-UPLOAD wire table requires. The runtime's policy denial (ACL and legacy Firewall) and `createUploadService`'s info-provider failure send `info: { rails: [] }` beside `error`, the fully redacted disclosure the NAP allows (napplet/naps#33 @ f5cc981e). Failed `upload.status` replies still send only `error`: a lookup that failed has no honest rail, state or timestamp, so that is recorded as a bounded spec gap instead of inventing a status (kehto/web#518).

## 0.31.0

### Minor Changes

- 99353c6: Answer ACL and legacy Firewall denials of the remaining NAP requests on their
  own failure wires instead of an invented `<type>.error` (kehto/web#481).

  - `keys.registerAction` → `keys.registerAction.result` with the request's
    `actionId` and `error`; `keys.forward`/`keys.unregisterAction` stay silent
    (NAP-KEYS napplet/naps#9 at `8869a4cf`).
  - `media.session.create` → `.result` with `error`; the fire-and-forget media
    requests stay silent (NAP-MEDIA #10 at `7806f438`).
  - `config.registerSchema` → `.result` with `ok: false` and `error`;
    `config.get`, `subscribe`, `unsubscribe` and `openSettings` stay silent, so a
    denied `config.get()` now times out instead of rejecting at once (NAP-CONFIG
    #14 at `bed9cb5b`).
  - `outbox.resolveRelays` → `.result` with `plan: { relays: [], source:
"policy" }` and `error` (NAP-OUTBOX #32 at `8865f73d`).
  - `upload.info`/`upload.status` → `.result` with `error` only (NAP-UPLOAD #33
    at `f5cc981e`).

- d9e4118: Make the Firewall's requirement and grant caps host policy (kehto/web#514).

  - `PermissionPolicyOptions` gains `maxRequirements` (default
    `MAX_PERMISSION_REQUIREMENTS`, 128) and `maxGrants` (default
    `MAX_PERMISSION_GRANTS`, 2048). `permissionLimits()` validates them against
    `MAX_PERMISSION_REQUIREMENTS_CEILING` (1024) and
    `MAX_PERMISSION_GRANTS_CEILING` (16384) and throws a `RangeError` otherwise.
  - `PermissionAdapter` accepts both; the approval coordinator validates them when
    it is built, and services see the first as
    `ServiceRuntimeContext.maxPermissionRequirements`.
  - `ApprovalFailure` gains `capacity`: a full grant table is reported as host
    capacity, not a denial. OUTBOX and runtime `relay.*` answer it with
    `approval capacity reached` (kehto/web#513).
  - OUTBOX plans and COUNT size themselves to the configured `maxRequirements`;
    `createRelayPoolOutboxRouter` takes `maxRelayOrigins` for its coverage selection.
  - Paja exposes `firewall.maxRequirements` (2–1024) and `firewall.maxGrants`
    (64–16384) in its Firewall settings group; they apply on reload.

- 985b474: Answer legacy Firewall drops in the domains ACL does not gate on their own NAP
  wires instead of an invented `<type>.error` (kehto/web#494).

  - `common.*` → `.result` with `ok: false` and `error`; `getProfile` adds
    `pubkey` (the target when it is lowercase hex, otherwise `''`) and `follows`
    adds `pubkeys: []` (NAP-COMMON napplet/naps#67 at `8cd0eae8`).
  - `lists.add`/`lists.remove` → `.result` with `ok: false`,
    `error: "policy-denied"` and the runtime's `reason`; `lists.supported` →
    `.result` with `error: "policy-denied"` (NAP-LISTS #68 at `7cf00cdb`).
  - `serial.*`, `ble.*`, `webrtc.*` → `.result` with `error` (NAP-SERIAL #61 at
    `0c6e88ab`, NAP-BLE #62 at `b46b8691`, NAP-WEBRTC #59 at `fb4dd6f0`).
  - `link.open` → `link.open.result` with `status: "denied"` and `error`
    (NAP-LINK #53 at `100e5c93`).
  - `gamepad.subscribe` → the `gamepad.state` `"blocked"` snapshot;
    `gamepad.unsubscribe` stays silent (NAP-GAMEPAD #130 at `0b28f77e`).

  `@kehto/conformance` adds `catalog/firewall-denial`, the Firewall sibling of
  `catalog/acl-denial`, and the optional `TargetSession.openLegacyFirewall()` it
  needs. The first-party Kehto target implements it with a scoped legacy-Firewall
  session and the `firewall.block` / `firewall.rejections` controls.

- 63d0254: Keep the Firewall grant table bounded and fair (kehto/web#513). A default-rule `allow` no longer writes a session grant: the rule is consulted on every check, `RuntimePermissions.rulesChanged()` closes live work admitted under old rules, and `DEFAULT_RULE_GRANT_PREFIX` / `isRuleGrant` are deprecated. Each napplet holds at most `maxGrantsPerPrincipal` grants (default 512, new Paja setting `firewall.maxGrantsPerNapplet`), and `admitPermissionGrants` makes room by evicting the oldest session grants before refusing; persistent and once grants are never evicted.
- dccda68: **Breaking (runtime):** NAP-INC peers are now runtime-assigned endpoint identifiers instead of manifest `d` tags, following NAP-INC at `napplet/naps@377bf939c6c906817084b43dd21d424de646dbc2`.

  - `inc.event.sender`, `inc.channel.event.sender`, and every channel `peer` are opaque identifiers: one per live registered endpoint, taken from the injected `crypto.randomUUID`, stable until that registration is replaced or unregistered, and never reused.
  - `inc.channel.open` only accepts such an identifier as `target`. A `d` tag target fails as `target not found` and logs `KEHTO_INC_DTAG_TARGET_RETIRED` once per runtime instance; there is no fallback.
  - Two live instances that share a `d` tag are distinct and addressable, and root or snapshot manifests without a `d` tag can emit, subscribe, and open or accept channels.
  - Replacing or unregistering a session now retires its INC endpoint: its channels close as `peer destroyed` and its topic subscriptions are dropped.
  - New host API `Runtime.getIncEndpointId(windowId)` for host peer selection.

  Migration: keep the `sender` (or channel `peer`) you received and pass that to `channel.open`. Do not hardcode a peer name or compare `sender` with one.

  `@kehto/shell` documents the injected `inc.channel.open(target)` argument as an endpoint identifier; `@kehto/mocks` records the checked NAP-INC ref.

- c45f223: Keep service advertisement in step with routing. The runtime gains `hasService(name)`, and a bound shell bridge now advertises a declared service only while its runtime routes it. A handler added to `ShellAdapter.services` after `createShellBridge()` is no longer advertised until it is registered with `bridge.runtime.registerService()`; the shell logs `[KEHTO_SERVICE_NOT_REGISTERED]` once instead. A request for a service-only domain with no handler is still ignored on the wire, as NIP-5D requires, and the runtime now logs `[KEHTO_UNROUTED_SERVICE_DOMAIN]` once per domain.
- 8023fbe: Answer ACL and legacy Firewall denials on each NAP's own failure wire instead
  of an invented `<type>.error`.

  - `cvm.discover`, `cvm.request`, `cvm.close` and each `cvm.registry.*` get the
    matching `.result` with `error: "policy denied"` and no success fields;
    denied unknown `cvm.*` types stay silent (NAP-CVM napplet/naps#31 at
    `28cf1bdb`).
  - `relay.publish`/`publishEncrypted` → `.result` with `ok: false`;
    `relay.query` → `.result` with `error`; `relay.subscribe` → `relay.closed`.
  - `outbox.getEvent`/`publish` → `.result`; `outbox.subscribe` →
    `outbox.closed`.
  - `upload.upload`, `notify.send`, every `dm.*` and `fs.*` request → `.result`
    with `error`; `count.query` → `ok: false, error: "policy-denied"`; a denied
    `notify.permission.request` → `granted: false`.
  - Requests whose NAP defines no reply (`relay.close`, `outbox.close`,
    `notify.dismiss`/`badge`/`channel.register`) are denied silently.

  Breaking for napplets or hosts that matched on these `.error` types.
  `@kehto/shell`'s injected client already accepts the `.result` form.

  `@kehto/services` (breaking): a failed `cvm.discover.result` no longer
  carries `servers: []` next to `error`, and `CvmDiscoverResultMessage.servers`
  is now optional, so code that reads `servers` unguarded must check for it.

- 261eacf: Require destination operation authority before napplet-supplied relay hints open
  network connections. Runtime scoped subscriptions and its existing query hint
  extension now reject unapproved legacy hint execution, validate WebSocket URLs,
  and detach filters and destination plans before approval waits. Revocation and
  source replacement prevent stale subscription execution and delivery.

  Standalone OUTBOX requests with explicit relay hints now require a permission-enabled
  runtime and immutable planning. Its default router rejects unconfigured local/private
  destinations and malformed or credential-bearing URLs. Host-configured development
  relays remain supported. Paja rejects trailing-dot private hostnames too.
  Planned OUTBOX publishing carries its operation cancellation signal through
  signing and rechecks it before transport, preventing a revoked hinted fanout.
  It plans the complete own-outbox/inbox/hint union and preserves required targets
  in host-only metadata, so explicit hint success cannot mask a required inbox failure
  (reported as `relay timeout`, a relay outcome rather than a denial). Planned publishes
  now resolve `toInboxes` recipients into the approved destinations instead of
  publishing only to the signer's own relays.
  Custom planners must include required destinations for requested own/inbox fanout.

  Unhinted legacy host routing remains temporarily available with documented,
  bounded migration warnings. Relay network approval does not authorize NIP-42
  signing; hosts must keep automatic-authentication pools out of napplet-directed
  traffic.

  The retained noncanonical query relay field warns once per runtime on authorized
  use with `KEHTO_COMPAT_RELAY_QUERY_HINT`, naming scoped subscribe as its replacement.

- 9033fe8: Stop answering message types the owning NAP does not define. NIP-5D
  (nostr-protocol/nips#2303) says they "MUST be silently ignored", which also
  prevents capability probing.

  - `@kehto/services`: `notify`, `keys`, `serial`, `ble`, `common`, `lists` and
    `webrtc` no longer reply `<type>.error` / `Unknown <domain> method`. `notify`
    no longer sends `notify.controls` for an unknown type. A `webrtc.stats`
    request gets no reply, because NAP-WEBRTC defines `stats` only as a pushed
    event. `webrtc.sendBytes` still returns `unsupported`.
  - `@kehto/runtime`: `storage.clear` and other unknown `storage.*` types no
    longer get an error result, and an ACL or firewall denial of an unknown type
    sends nothing in any domain (only `cvm.*` was silent before). New
    `createUnrecognizedTypeDiagnostic()` warns the host once per domain/type as
    `[KEHTO_UNRECOGNIZED_MESSAGE_TYPE]`, at most 16 types per instance, without
    payloads.
  - `@kehto/paja`: the multiplayer `cvm` stub no longer answers unknown types
    with `unsupported`.

  Known types with malformed payloads keep their NAP's failure results.

### Patch Changes

- 63d0254: Report `capacity`, `busy` and `unavailable` approval outcomes as host conditions, not policy denials (kehto/web#513). CVM, OUTBOX, UPLOAD, WEBRTC, SERIAL, BLE, IDENTITY, THEME, COMMON, MEDIA, INTENT and NOTIFY use `approval capacity reached` / `approval busy` / `approval unavailable` (NOTIFY busy is `rate limited`); COUNT uses `count-unavailable`, DM `unavailable`, LISTS `list-unavailable`, FS `io-error`, GAMEPAD `unavailable`, and LINK keeps `status: "denied"` with the approval reason in `error`. Runtime `relay.*` reports `approval busy` and `approval unavailable` instead of `relay authorization unavailable or denied`.
- 639f193: Scope the approval coordinator's deadline (`timeoutMs`, default 60000 ms) and
  `maxPending` queue to the approval phase. An approved action no longer gets
  cut off when the prompt timer fires, and an equivalent request no longer waits
  for an earlier one's action to finish, only for its decision. Running actions
  stay cancellable through source teardown, revocation, and the caller's signal.

  This fixes NAP-CVM requests accepted with `timeoutMs` above 60000 ms ending at
  60 s with `policy denied`: the napplet's duration now governs the operation and
  expires as `relay timeout` (napplet/naps#31 at `28cf1bdb`, Timeouts).

- affae5e: Take the NAP-CVM registry types from `@napplet/core` 0.42.0 and retire Kehto's local copies (kehto/web#441). Checked against NAP-CVM PR #31 at `28cf1bdb5c6412bfbfcecb79a5a5121e18376f2f`.

  - `@kehto/services` re-exports `CvmRegistrySelector`, `CvmRegistryEntry`, `CvmRegistryTool` and `CvmRegistryCallOptions` from core under the same names, and adds `CvmRegistryOptions` and `CvmRegistryQuery`. `CvmRegistrySelector` is now core's union, so an empty `{}` selector no longer type-checks (the runtime already rejected it). `CvmRegistryFamily` stays Kehto's host configuration type.
  - `@kehto/mocks`: `MockCvmRegistryEntry` extends core's `CvmRegistryEntry`.
  - Breaking peer change: `@kehto/services`, `@kehto/mocks`, `@kehto/paja` and `@kehto/cli` now need `@napplet/core` `>=0.42.0 <0.43.0`. Install `@napplet/core@^0.42.0` (and `@napplet/nap@^0.41.0` if you want the matching bindings) when upgrading.
  - All host packages admit `@napplet/core` 0.42.x and `@napplet/nap` 0.41.x; `@kehto/acl`, `@kehto/firewall`, `@kehto/runtime` and `@kehto/shell` keep their existing floors.
  - The injected string-family adapter and its `KEHTO_CVM_FAMILY_SELECTOR` warning are unchanged. `@napplet/nap` 0.41.0 does not translate string-family calls, so napplets built against older bindings still rely on it.

- 54035cf: Notify services' `onWindowDestroyed` at most once per session registration. One retirement that runs `destroyWindow`, `sessionRegistry.unregister`, and a bridge revoke (as a Paja Firewall retire does) no longer calls services two or three times, and the first registration of a window no longer sends a spurious destroy. A later registration of the same window ID still gets its own destroy. Permission revocation is unchanged.
- 5146f60: Move the host line to `@napplet/core` 0.44.0 / `@napplet/nap` 0.43.0 (kehto/web#496). Checked NAP-MEDIA PR #10 at `7806f438530251fce5129f8e6239d6b642278759`, NAP-WEBRTC PR #59 at `fb4dd6f0e6294e1837733d2af61931e3e114bd97` and NAP-RESOURCE PR #80 at `ae5b9c64ab8a4d8909f288829a01e99d6bd713bc`.

  - All host packages admit `@napplet/core` up to 0.44.x and `@napplet/nap` up to 0.43.x, and develop and build on that line. Other peer floors are unchanged.
  - Breaking peer change for `@kehto/mocks`: it now needs `@napplet/core` `>=0.44.0 <0.45.0` and `@napplet/nap` `>=0.43.0 <0.44.0`. The NAP-WEBRTC mock uses the packaged `WebrtcSession` (delivery fields, `maxPayloadBytes`) and `WebrtcEvent` (`bytes`, `stats`) directly, and `MockMediaPlaybackState` is now the packaged `MediaState`, which carries `reason`.
  - `@kehto/shell`: the injected `window.napplet.webrtc` gains `sendBytes(sessionId, bytes)`, which sends `webrtc.sendBytes` and settles on `webrtc.sendBytes.result` (rejecting with the shell's error, such as `unsupported`). Before this, `@napplet/nap` 0.43's `webrtcSendBytes` hit a missing method. The deprecated positional `media.sendCommand(id, action, value, reason)` and `media.onCommand(id, (action, value, reason) => ...)` now carry `reason`, as nap 0.43 passes it; their `KEHTO-MEDIA-*` warnings are unchanged.
  - `@kehto/services`: the media and WebRTC handlers type `media.session.ended` and `webrtc.sendBytes` with the packaged messages. Wire behavior is unchanged; `webrtc.sendBytes` still answers `unsupported`.
  - `@kehto/conformance`: the operation inventory is regenerated from `@napplet/nap` 0.43.0, so `catalog/package-drift` passes for the pinned media and WebRTC drafts.

- 7d3f35d: Move the host line to `@napplet/core` 0.45.0 / `@napplet/nap` 0.45.0 (kehto/web#518). Checked NAP-CVM PR #31 at `28cf1bdb5c6412bfbfcecb79a5a5121e18376f2f`, NAP-INTENT at master `377bf939c6c906817084b43dd21d424de646dbc2`, NAP-RESOURCE PR #80 at `ae5b9c64ab8a4d8909f288829a01e99d6bd713bc` and NAP-UPLOAD PR #33 at `f5cc981e527e2cc1572793a7a6e5082e5271ac49`.

  - All host packages admit `@napplet/core` and `@napplet/nap` up to 0.45.x, and develop and build on that line. No peer floor moves.
  - Breaking type change for `@kehto/services`: `CvmDiscoverResultMessage` is now a union of `CvmDiscoverSuccessResultMessage` (`servers` required) and `CvmDiscoverErrorResultMessage` (`error` only), both exported, matching NAP-CVM's Error Handling and nap 0.45. A value with both `servers` and `error` no longer type-checks. The wire is unchanged.
  - `@kehto/services`, `@kehto/runtime`, `@kehto/mocks`: `intent.available.result` and `intent.handlers.result` failures (invalid archetype, catalog unavailable, policy denial) now carry an empty `availability` (`available: false`, no candidates) or `handlers: []` beside `error`, as the NAP-INTENT wire table requires.
  - `@kehto/shell`: the injected `cvm.discover` rejects a success reply without a `servers` list (`cvm.discover.result missing servers`) instead of resolving `[]`.
  - `@kehto/conformance`: the inventory is regenerated from nap 0.45.0, which clears the CVM and INTENT rows of `catalog/package-field-drift`. `upload.upload.result` `result` is recorded as a NAP-UPLOAD table-versus-Error-Handling contradiction (napplet/naps#33) and reports `spec-gap`. `upload.info.result` / `upload.status.result` still fail as package drift.

- acdb7c5: Stop reporting relay failures as denials. Relays fail from time to time on
  Nostr, and NAP-OUTBOX has codes for that.

  - `@kehto/services`: an approved `outbox.subscribe`, `outbox.query`, or
    `outbox.getEvent` whose relay planning fails now answers
    `relay list unavailable` (or the network reason the router names) instead of
    `policy denied`, and asks for no approval. A transport throw inside an approved
    operation is a network reason too. `policy denied` is kept for an approval that
    did not execute, a revoked approval, a relay-gate refusal, and a router that
    cannot plan. A failing NIP-65 loader now falls back to `fallbackRelays` in
    `planRead`/`resolveRelays`/`planPublish` instead of rejecting. Planned reads
    settle once every relay sends EOSE, skip a relay whose subscribe throws, and
    mark partial results `incomplete: true` (`relay timeout` when none answers).
    Planned subscriptions keep running on the relays that attached. A publish no
    relay accepts is `relay timeout` instead of `publish denied`; a declined
    signer stays `publish denied`; an empty publish plan is
    `relay list unavailable`. A subscription cancelled after it opened is now
    released.
  - `@kehto/runtime`: a relay that throws while an approved `relay.*` operation
    runs reports `relay subscription failed` / `publish failed` /
    `relay query failed` instead of `relay authorization unavailable or denied`.
    A subscription that fails after it opened is now retired, so no late event
    or EOSE follows its `relay.closed`.
  - `@kehto/paja`: `publishToRelays` rejects with `publish denied` when the user
    declines, so a declined OUTBOX publish is no longer indistinguishable from a
    relay failure.
    Paja's message log now highlights every failed shell reply (`*.error`,
    results with `error` or `ok: false`, and `*.closed` with a `reason`), and
    badges a refusal as `denied` and anything else as `failed, not a denial`.

- 2d646ed: Keep large relay plans approvable within one Firewall request (kehto/web#455).
  An `outbox.subscribe` for a 709-follow timeline used to close with
  `policy denied` even under a default allow, because its plan named more relay
  origins than a request may carry.

  - `@kehto/firewall` exports `MAX_PERMISSION_REQUIREMENTS` (128), re-exported by
    `@kehto/runtime`. The cap itself is unchanged.
  - OUTBOX read plans contact at most 127 relay origins. The reference router
    picks a larger plan's relays by author coverage, deterministically and with
    napplet hints last, and the service bounds any router's plan before approval.
    Approval names each origin once. Unusable relay URLs are skipped instead of
    failing the plan, and a read that left an author without relays is
    `incomplete: true` (NAP-OUTBOX napplet/naps#32 at `8865f73d`).
  - An OUTBOX publish keeps every required own/inbox relay. When those cannot fit
    one approval it fails before signing with `too many relays`, never a denial;
    only explicit `options.relays` extras are trimmed.
  - Runtime `relay.*` approval names each origin once, and a host plan over the
    cap fails with `too many relays` instead of a denial. COUNT does the same with
    `too-expensive` (NAP-COUNT napplet/naps#69 at `9353a0c6`).
  - The browser approval prompt shows the origins of one mediated operation as a
    single "contact N origins" row listing the exact origins. Groups up to
    `openOriginLimit` (a new `createBrowserApprovalUi` option, default
    `DEFAULT_PROMPT_OPEN_ORIGINS` = 5) start open; Paja exposes it as the
    `firewall.promptOpenOrigins` setting.

- 412aeb8: `relay.publishEncrypted` now fails closed when the signer can't encrypt
  (kehto/web#482). NAP-RELAY napplet/naps#2 at `9f30b350` says the shell MUST
  encrypt. Before, a signer with no `nip44`/`nip04` method got an event with empty
  `content` signed and published, plus `ok: true`. Now nothing is signed or
  published. The reply is `ok: false` with `error: "encryption unavailable:
<scheme>"`, or `"encryption failed"` when `encrypt` returns no ciphertext.

  The `@kehto/conformance` first-party fixture signer now really encrypts (NIP-44
  v2 and NIP-04), so `relay/semantics` covers the `publishEncrypted` success path.

- Updated dependencies [d9e4118]
- Updated dependencies [affae5e]
- Updated dependencies [63d0254]
- Updated dependencies [5146f60]
- Updated dependencies [7d3f35d]
- Updated dependencies [2d646ed]
  - @kehto/firewall@0.11.0
  - @kehto/acl@0.20.7

## 0.30.1

### Patch Changes

- Updated dependencies [e989352]
  - @kehto/firewall@0.10.0

## 0.30.0

### Minor Changes

- b573414: Stop the Paja Firewall from asking about every exact scope, and make its decisions readable.

  - **Paja** allows every interface and operation by default and asks before each `link.open`. The Firewall panel edits those default rules: change the default, or add an exception per interface or operation, for every napplet or one. Rules persist in the browser. An approved link opens from the approving click instead of raising a second confirmation, and a revoked single-target napplet starts again through admission instead of leaving an empty stage.
  - **Shell** rebuilds `createBrowserApprovalUi`. The prompt asks a plain-language question, lists each exact scope, preselects the narrowest lifetime so one click answers, counts queued requests, and can turn an answer into a standing rule. Grants are a compact tree of single-line rows (napplet, interface, grant) with status dots and icon buttons, expanding for identity and the full scope; scopes allowed by a rule collapse to one counted row. The prompt no longer has a Cancel button or a lifetime select; Escape still cancels. New `rules` and `onAnswer` options, `BrowserApprovalRules` type and `BROWSER_APPROVAL_UI_STYLES` stylesheet.
  - **Runtime** adds `PermissionAdapter.defaultDecision`, consulted before the prompt budget and the prompt. `allow` commits session grants whose ids start with `DEFAULT_RULE_GRANT_PREFIX`. Hosts that set no hook still ask for every scope.
  - **Firewall** adds the pure rule model: `createPermissionRules`, `resolvePermissionRule`, `setPermissionRule`, `permissionRuleSubject`, `serializePermissionRules`, `deserializePermissionRules`.

- e291825: Restore voluntary temporal protection with the independent `@kehto/rate-limit` package.
  Runtime no longer constructs operation or prompt limiters implicitly. Hosts opt in
  with `permissions.rateLimiter` and `permissions.promptRateLimiter`; Paja explicitly
  installs both. Limiter configuration is managed on the host-owned instance.

  Move the old behavioral Firewall APIs and runtime `createFirewallState` into the
  explicit `@kehto/rate-limit/legacy` migration subpath. Legacy hosts supply the
  constructed state through `legacyFirewall`; runtime `firewallState` and
  `firewallPersistence` are removed. Legacy allow policies no longer bypass installed
  temporal controls. Firewall now exports only scoped approval/access policy.

### Patch Changes

- Updated dependencies [b573414]
- Updated dependencies [e291825]
  - @kehto/firewall@0.9.0

## 0.29.2

### Patch Changes

- 11ae71c: Adopt @napplet/core 0.41.x and @napplet/nap 0.40.x, which export the current NAP-INTENT no-ID, string-sender delivery. `@kehto/services` now re-exports its intent types from `@napplet/core` instead of keeping a local copy. Because core releases before 0.41.0 carry the withdrawn delivery ID and nullable sender, `@kehto/services`, `@kehto/paja` and `@kehto/cli` now require `@napplet/core` >=0.41.0. Other packages widen their peer windows to core <0.42.0 and nap <0.41.0 and move development builds and JSR maps to the new line. The shell's injected intent receiver now drops deliveries with an empty sender, matching the nap 0.40 binding.
- Updated dependencies [11ae71c]
  - @kehto/acl@0.20.5
  - @kehto/firewall@0.8.2

## 0.29.1

### Patch Changes

- f4e7e8a: Accept @napplet/core 0.40.x and @napplet/nap 0.39.x throughout the Paja host dependency graph and update host development dependencies and JSR maps to that line. Keep existing peer floors. Account for the newly packaged blossom, catalog, navigation, soulseek and torrent domains without advertising unimplemented host backends.
- Updated dependencies [f4e7e8a]
  - @kehto/acl@0.20.4
  - @kehto/firewall@0.8.1

## 0.29.0

### Minor Changes

- 249fe8c: Add independent temporal budgets for mediated operations and approval prompts, with caller-owned clocks and lifecycle counters. Permission grants cannot bypass this evaluator.

  Add scoped approval adapters, durable-write-before-grant semantics, explicit revocation recovery, and service authorization bound to immutable source principals. LINK uses this coordinator with independent rate checks and ACL ceilings. Retiring or replacing a source cancels pending approval and removes its session grants.

  Add pre-execution required/optional interface admission with generation-bound revalidation. Enforce shared interface approvals on built-in dispatch and registered extensions. Extensions capture bounded immutable JSON, reject replayed IDs, retain host-owned denial schemas, and apply independent blocking prompt-spam budgets.

  Allow services to cancel one pending or active authorization using a request signal, without cancelling sibling work or accepting late grants. Preserve equivalent-request ordering and bound retained cancelled queue entries.

  Invalidate pending extension approval when its host capability declaration changes.

- 249fe8c: Hosts with `RuntimeAdapter.permissions` can now change the operation budget after creation with `runtime.permissions.setRateLimit(config)`, and read it with `runtime.permissions.rateLimit`. It covers `unfocusedMultiplier` and the startup `burst` guard, keeps running counters, and throws `RangeError` on out-of-range values. `RuntimePermissions` implementers must add both members.

  `RateLimitConfig` now accepts an `unfocusedMultiplier` above 1, and a `burst.windowMs` or `burst.maxOperations` of zero. A zero window turns the guard off.

  `onFirewallEvent`, `firewallPersistence` and the `runtime.firewallState` mutators act on the legacy gate only, so a runtime with `permissions` warns once with `FW-RUNTIME-LEGACY-IGNORED-001` when they're used. `getFocusContext` scales both. With `permissions`, `aclDefaultPolicy` is a ceiling that approvals can't exceed. Deferred `filterNappletMessage` envelopes meet approvals and budgets at release. `@kehto/shell` also exports `RateLimitConfig`.

- 249fe8c: Require relay operations to plan immutable destinations before approval and
  execute only those approved targets across runtime, reference services, shell,
  and Paja integrations.

### Patch Changes

- Updated dependencies [249fe8c]
  - @kehto/firewall@0.8.0

## 0.28.1

### Patch Changes

- 0379d16: Add `ServiceHandler.pushCapabilities`: a registered service outside the built-in
  dispatcher can declare the exact shell -> napplet push types it emits (each
  mapped to the recipient's ACL capability or explicit `null`), and
  `ServiceRuntimeContext.sendToEligibleNapplet` delivers them under the same
  gates as inbound extension routing (registered handler, live unblocked source,
  explicit `isDomainAllowed` grant, declared capability). Built-in domains keep
  their canonical recipient mapping; undeclared types are still refused.

  When a registered `relay` service accepts a `relay.publish`, that service now
  owns storage and fan-out of the event. The runtime ring buffer no longer
  re-delivers it, which previously skipped the publisher's own subscriptions,
  ignored per-subscription relay scope, and sent every other window a second
  legacy `['EVENT', …]` copy. Publishes coordinated by the runtime through the
  adapter relay pool keep the buffer fan-out.

## 0.28.0

### Minor Changes

- 6eb1ea4: Hosts can now choose the ACL default policy with `aclDefaultPolicy: 'permissive' | 'restrictive'` on `RuntimeAdapter` and `ShellAdapter`. With `'restrictive'`, identities with no stored entry start with nothing granted. A policy set this way replaces the one stored in persisted ACL state on load, and stored entries are kept. Leaving it out keeps today's behaviour.
- 6eb1ea4: Hosts can now change firewall budgets after creation. `@kehto/firewall` adds `setUnfocusedMultiplier` and `setBurstGuard`, and `FirewallStateContainer` adds methods with the same names, reachable through `runtime.firewallState`. Both throw `RangeError` on out-of-range values. A multiplier of zero is refused, because focus alone must never empty a budget. Custom `FirewallStateContainer` implementations must add both methods.

### Patch Changes

- Updated dependencies [6eb1ea4]
  - @kehto/firewall@0.7.0

## 0.27.3

### Patch Changes

- 66beed4: Widen the `@napplet/core` and `@napplet/nap` peer ranges to admit core 0.38.x and nap 0.37.x while keeping the 0.32.0 floor.
- Updated dependencies [66beed4]
  - @kehto/acl@0.20.3
  - @kehto/firewall@0.6.4

## 0.27.2

### Patch Changes

- 902c1d0: Admit the NIP-5D port-bound napplet release lines in published peers:
  `@napplet/core >=0.32.0 <0.38.0` and `@napplet/nap >=0.32.0 <0.37.0`
  (core 0.37.0 / nap 0.36.0, napplet/web#302). Development stays on the 0.32.0
  baseline.
- Updated dependencies [902c1d0]
  - @kehto/acl@0.20.2
  - @kehto/firewall@0.6.3

## 0.27.1

### Patch Changes

- f5c3ee8: Widen the `@napplet/*` peer ranges so the `llm` domain installs without peer conflicts: `@napplet/core` now accepts `>=0.32.0 <0.37.0` and `@napplet/nap` accepts `>=0.32.0 <0.36.0`. The `llm` subpath first ships in `@napplet/nap@0.35.0`, and `@napplet/nap@0.35.1` requires `@napplet/core@^0.36.0`. The old `<0.35.0` cap made npm fail with ERESOLVE and made pnpm print unmet-peer warnings (kehto/web#364).
- Updated dependencies [f5c3ee8]
  - @kehto/acl@0.20.1
  - @kehto/firewall@0.6.2

## 0.27.0

### Minor Changes

- fcb5bc9: Dispatch the NAP-LLM `llm` domain (napplet/naps PR #134 at `3e10939`) to a registered `llm` service. Without one, each sanctioned request receives one `llm.<op>.result` carrying `{ code: 'unsupported', message }`; ACL denials use the same NAP result shape. Adds the `llm:generate` ACL bit.

### Patch Changes

- Updated dependencies [fcb5bc9]
  - @kehto/acl@0.20.0

## 0.26.1

### Patch Changes

- a1a50d7: Implement NAP-MEDIA shell-owned audio/video and live MP3/AAC radio through host resource policy,
  with a shared player in Paja and the playground. Bind sessions to their endpoint,
  validate controls, retire output on destruction or revoked access, and retain
  terminal notifications in the protected injected API. Add canonical command-object
  callbacks and command/onEnded operations; retain warned legacy sendCommand and
  two-argument callbacks. Unary legacy callbacks must migrate to command objects.
  Use a playable one-second silent PCM clip when priming browser OS media controls.

## 0.26.0

### Minor Changes

- 5c3234e: Include dTag and aggregateHash in ACL listing and lookup results so hosts can
  identify and mutate listed principals after reload. Custom AclEntryExternal
  producers must supply these required identity fields. Serialized keys are unchanged.
- 960baba: Return a boolean success result from ACL persist and clear operations so hosts
  can detect backend failures without rolling back live policy. Clarify that
  revoke/block observers run synchronously before explicit persistence.

  Custom AclStateContainer implementations must return boolean outcomes instead of void.

- ba9125b: Add setStateQuota to the runtime ACL container so hosts can configure a
  principal's enforced storage quota without rewriting serialized state. Validate
  safe integer byte bounds and preserve grants, block status, and existing data.

## 0.25.2

### Patch Changes

- 4176e5f: Remove empty-pubkey sessions from all registration indexes on unregister, while preserving pubkey lookups owned by another live window.

## 0.25.1

### Patch Changes

- c3a1901: Retire ordinary relay subscriptions when relay read access is revoked or a
  principal is blocked. Close both registered service and adapter subscriptions,
  and prevent queued callbacks from delivering after revocation or subId reuse.

## 0.25.0

### Minor Changes

- 47a34e3: Add explicit registered-service routing for host extension domains. Handlers declare exact inbound message capabilities; the runtime enforces live source identity, explicit domain grants, ACLs, and firewall policy, and invalidates delayed replies after replacement or teardown. Unknown messages remain silent and built-in NAP routes retain their existing contracts.

## 0.24.1

### Patch Changes

- b89015f: Add host-owned NAP-GAMEPAD snapshots and browser focus/visibility hooks, deny native controller paths in Paja/playground frames, and expose the cached injected API. Bind trusted iframe sessions independently of optional SHELL readiness. Preserve the empty handshake-domain compatibility export and report unavailable native readers using the proposed NAP reasons. The optional native Gamepad API replacement awaits clarification of NIP-5D's namespace-only injection restriction. Publish CLI 0.5.5 before the coordinated napplet CLI release selects it as the private Paja runner.

  Accept both the maintained core/NAP 0.32 baseline and the coordinated 0.34 GAMEPAD package set. Existing package API behavior remains covered against both versions.

- Updated dependencies [b89015f]
  - @kehto/firewall@0.6.1
  - @kehto/acl@0.19.1

## 0.24.0

### Minor Changes

- b16d64a: Retire the previous initialization burst budget on every trusted session registration,
  including iframe replacements that reuse a logical window ID. Preserve per-napplet
  rate budgets and duplicate-readiness enforcement. Add the optional `onRegister`
  callback to `createSessionRegistry` and `resetInitBudget(initKey)` to
  `FirewallStateContainer`; custom implementations of that interface must implement
  the new method.

## 0.23.0

### Minor Changes

- 3231957: Adopt the NAP-RESOURCE Blossom server-hint contract across the injected shell API, reference service, and Paja runtime. Single requests now carry optional advisory servers, bulk requests use per-resource request objects, and Paja validates, caps, and tries accepted hints before host defaults.

### Patch Changes

- Updated dependencies [3231957]
  - @kehto/acl@0.19.0
  - @kehto/firewall@0.6.0

## 0.22.2

### Patch Changes

- d6a1ecd: Keep Paja ACL controls synchronized with the active resolver-verified napplet identity, and return denied outbox queries through the canonical `outbox.query.result` error shape.

## 0.22.1

### Patch Changes

- c8264c6: Forward optional signer caller context through the policy-neutral runtime and
  shell hooks. Add Paja's signer-, napplet-, and target-scoped remembered signing
  choices: one event, one event kind, or warned napplet trust, with explicit
  revocation. Relay publication and host-internal signing confirmations remain
  independent.

## 0.22.0

### Minor Changes

- d237979: Complete Paja's advertised NAP adapters with real host backends, including
  NIP-17 direct messages over live relays and an identity-scoped OPFS filesystem.
  Replace native confirmation prompts with serialized in-page consent and make
  notification, device, DM, and filesystem services fail closed when their host
  boundary is unavailable. NAP-DM error results now use the draft's exclusive
  error branch and no longer include legacy success fields such as empty page
  arrays or `ok: false`.

### Patch Changes

- Updated dependencies [d237979]
  - @kehto/acl@0.18.0

## 0.21.0

### Minor Changes

- a8cc3cf: Add Paja's incrementally warmed, active-account-scoped social cache behind standard identity and OUTBOX services, with request-scoped capability checks that prevent OUTBOX-only callers from observing private follow-derived cache entries.

## 0.20.1

### Patch Changes

- 9d70803: Fix INC delivery retention and revocation cleanup, align INTENT resolution with the canonical contract, and reject invalid NIP-5D manifest identities.

## 0.20.0

### Minor Changes

- 9390eca: Move the public Kehto compatibility line to the current Napplet packages and
  align the host implementation with the merged NAP-INC and NAP-INTENT contracts.

### Patch Changes

- Updated dependencies [9390eca]
  - @kehto/acl@0.17.0
  - @kehto/firewall@0.5.0

## 0.19.0

### Minor Changes

- 7712950: Align runtime INC routing with draft NAP-INC PR #89 (`4593ce9e301ce098fd3dad64206fcd6f144fa7af`) and symmetric-channel PR #92 (`c5cd06f7be6d4690b303949abb26e87ff62f4729`): attest sender dTags, enforce opaque event and channel lifecycle semantics, authorize channel creation at open, and retire generic-service interception of `inc.emit`.
- a1fa730: Align identity and theme dispatch with NAP-IDENTITY/NAP-THEME and web projection draft `896c32c92deee68dc4d10fc1132b62df20cccb6f`: supported reads now use canonical matching results, unknown actions stay silent, and denied or unavailable theme reads use Kehto's fixed complete non-sensitive normal result without an error field.
- d8a57e2: Raise the published Napplet compatibility floor to core/nap 0.29.0. This is a
  breaking 0.x change: all affected packages now require the verified
  `>=0.29.0 <0.30.0` peer line. Services publish canonical intent ownership and
  retained acceptance-before-delivery behavior; Paja publishes the corresponding
  host flow. Shell is included because its published peer manifest changed while
  Kehto retains the host-owned mandatory NAP-SHELL prelude for the released
  core/shim omission; this changeset does not publish packages locally.
  Runtime and services also complete the NAP-RELAY publish boundary: the shell
  signs event templates, relay backends receive the signed event, and successful
  results return the full event through canonical `ok` / `event` / `eventId`
  fields. Async relay settlement now precedes success, rejected publishes never
  enter host caches, and failed pending replay reservations are released for
  deterministic retry while concurrent duplicates remain blocked. Paja likewise
  retains and fans out an event only after user authorization and, in live mode,
  at least one relay acknowledgement; its scoped-relay hook also preserves the
  asynchronous result and reports denial or transport failure as false.
  Shell keeps the merged NAP-INC `IncEvent` callback contract; package-based demo
  consumers bridge the released 0.29.0 `(payload, NostrEvent)` projection as
  documented upstream drift.

### Patch Changes

- Updated dependencies [7712950]
- Updated dependencies [a1fa730]
- Updated dependencies [d8a57e2]
  - @kehto/acl@0.16.0
  - @kehto/firewall@0.4.0

## 0.18.5

### Patch Changes

- 708176b: Chase the published `@napplet/core` and `@napplet/nap` 0.28 line. Kehto package
  peer and JSR metadata now admit the current NAP contract, local demo napplets
  build against the refreshed Napplet toolchain, and `@kehto/services` implements
  the current NAP-OUTBOX publish fanout fields: `relays`, `toOutbox`, and required
  `toInboxes`. `@kehto/paja` also clears stale iframe ownership during target
  reloads so late messages from an old frame cannot mark the runtime ready before
  the reloaded target receives signer-backed identity.
- Updated dependencies [708176b]
  - @kehto/acl@0.15.6
  - @kehto/firewall@0.3.9

## 0.18.4

### Patch Changes

- a6a0821: Align NAP-KEYS forwarding and action bindings with the active `napplet/naps` draft: `keys.forward` remains napplet-to-shell only, bound keys are delivered through `keys.bindings` for local suppression, registration errors use `keys.registerAction.result`, reserved/default bindings are left unbound, and the non-conforming shell host-keydown forwarder export is removed.

## 0.18.3

### Patch Changes

- fa3be83: Route `keys.forward` through the runtime hotkey hook before registered keys services so NAP-KEYS forwarding works in normal hosts with a keys service installed.

## 0.18.2

### Patch Changes

- 0dbdfe2: Raise the supported `@napplet/core` and `@napplet/nap` peer range through the
  published `0.27.x` line and refresh local demo/fixture napplet package pins.
- Updated dependencies [0dbdfe2]
  - @kehto/acl@0.15.4
  - @kehto/firewall@0.3.8

## 0.18.1

### Patch Changes

- 89f4c11: Express peer and development dependency upper bounds with inclusive maximum ranges for clearer supported-version metadata, including the current Napplet 0.26 line.
- Updated dependencies [89f4c11]
  - @kehto/acl@0.15.2
  - @kehto/firewall@0.3.7

## 0.18.0

### Minor Changes

- 8aa2123: Align read-style NAP event surfaces with `RelayEventResult`.

  Relay and outbox read results now carry raw events as `{ event, sidecar? }`,
  with observed relay URLs in `sidecar.relayHints`. Outbox subscriptions no
  longer expose `outbox.eose`; streams continue until `outbox.close` or
  `outbox.closed`.

## 0.17.1

### Patch Changes

- Accept the released NAP-COUNT-capable `@napplet/core` and `@napplet/nap`
  `0.25.x` line in published package metadata.

  The NAP-COUNT implementation was versioned before the matching napplet package
  release landed, so this patch updates peer/dev ranges and local package graph
  guards without changing Kehto runtime behavior.

- Updated dependencies
  - @kehto/acl@0.15.1
  - @kehto/firewall@0.3.6

## 0.17.0

### Minor Changes

- 7293d4d: Add NAP-COUNT support for the draft `count.query` domain.

  Kehto now routes `count.query` through a registered runtime count service,
  advertises `window.napplet.count` only when that service is wired, exposes a
  reference `createCountService()` helper, and lets Paja answer exact counts from
  its memory relay fixture store without returning event payloads.

### Patch Changes

- Updated dependencies [7293d4d]
  - @kehto/acl@0.15.0

## 0.16.1

### Patch Changes

- 91a2c01: Accept `@napplet/core` and `@napplet/nap` 0.24.x peer dependencies across compatible Kehto packages.
- Updated dependencies [91a2c01]
  - @kehto/acl@0.14.2
  - @kehto/firewall@0.3.5

## 0.16.0

### Minor Changes

- cd6e971: Add runtime-owned NAP-DM service support with ACL capability mapping, shell capability advertisement, and NIP-17/NDR/Cordn service adapters.

### Patch Changes

- a07f3cd: Add a NIP-5D injected-domain namespace prelude helper for srcdoc hosts and
  align napplet package peer ranges with the inject-compatible release line.
- Updated dependencies [cd6e971]
- Updated dependencies [a07f3cd]
  - @kehto/acl@0.14.0
  - @kehto/firewall@0.3.4

## 0.15.0

### Minor Changes

- 4ab6f12: relay.query one-shot now resolves to matched events (NAP RelayQueryResultMessage) and delegates to the registered relay service, instead of returning a count.

## 0.14.1

### Patch Changes

- 2dfdebb: Align Napplet dependency ranges with the `resource.bytesMany` package release.
- Updated dependencies [2dfdebb]
  - @kehto/acl@0.13.1
  - @kehto/firewall@0.3.3

## 0.14.0

### Minor Changes

- 272277a: Add NAP-WEBRTC runtime parity.

  The runtime now dispatches the `webrtc` domain, `@kehto/services` exports a reference service for shell-mediated WebRTC open/send/close sessions and host-pushed events, shell capabilities can advertise NAP-WEBRTC, and Paja/playground hosts register deterministic WebRTC support.

### Patch Changes

- 7dbbdf8: Add NAP-BLE runtime parity.

  The runtime now dispatches the `ble` domain, `@kehto/services` exports a reference service for shell-mediated BLE/GATT sessions, shell capabilities can advertise NAP-BLE, and Paja/playground hosts register deterministic BLE support.

- 7c7b019: Add NAP-COMMON runtime parity for the current `@napplet/nap` contract.

  The runtime now dispatches the `common` domain, `@kehto/services` exports a reference service for public NIP-19 helpers and shell-mediated common social actions, shell capabilities can advertise NAP-COMMON, and Paja/playground hosts register deterministic common support.

- 4e0f4b9: Add NAP-LINK runtime parity for the current `@napplet/nap` contract.

  The runtime now dispatches the `link` domain, `@kehto/services` exports a reference `link.open` service, shell capabilities can advertise NAP-LINK, and Paja/playground hosts register link support. Package peer ranges now track the current `@napplet` 0.20 line.

- 4fd5e37: Add NAP-LISTS runtime parity for the current `@napplet/nap` contract.

  The runtime now dispatches the `lists` domain, `@kehto/services` exports a reference service for supported list metadata and shell-mediated add/remove mutations, shell capabilities can advertise NAP-LISTS, and Paja/playground hosts register deterministic list support.

- b37337b: Add NAP-SERIAL runtime parity.

  The runtime now dispatches the `serial` domain, `@kehto/services` exports a reference service for shell-mediated serial open/write/close sessions, shell capabilities can advertise NAP-SERIAL, and Paja/playground hosts register deterministic serial support.

- cacab69: Pin internal `@kehto/*` dependencies to explicit caret version ranges instead of
  the `workspace:*` protocol, so published packages (npm and JSR) carry correct,
  resolvable dependency versions. The ranges mirror the existing `jsr.json` imports.
- Updated dependencies [4e0f4b9]
- Updated dependencies [e1030d8]
  - @kehto/acl@0.13.0
  - @kehto/firewall@0.3.2

## 0.13.0

### Minor Changes

- 8ecfdd1: Remove NAP-CLASS, NAP-CLASS-1, and NAP-CONNECT (clean break, no aliases).

  **@kehto/runtime**: Remove `NappletClass` type, `SessionEntry.class` field, `CLASS_CAPABILITY_ALLOWLIST`,
  and the class pre-filter from `enforceNap`. `EnforceResult.reason` is now `'allowed' | 'capability-missing'`
  (no `'class-forbidden'`). `AclCheckEvent.reason` likewise drops `'class-forbidden'`.
  `resolveIdentityByWindowId` no longer returns a `class` field.

  **@kehto/shell**: Remove `connectStore` singleton, `ConnectStore`, `ConnectGrant`, `ConnectGrantKey`,
  `ConnectConsentRequest`, `ConsentResult`, `connectGrantKey`, `NappletClass` re-export, and
  `classToWireCode`. Remove `'connect'` and `'class'` from `NAP_DOMAINS`.
  `ShellBridge.connectStore` getter removed. `onNip5dIframeCreate` hook return type drops the `class`
  field. `ResourceErrorCode` drops `'class-forbidden'`.

- 3a4d2cd: Make INC the only event-channel protocol vocabulary and remove pre-INC aliases.

  **@kehto/runtime** now registers and dispatches only canonical `inc.*` message
  types, with the runtime handler renamed to INC terminology throughout.

  **@kehto/acl** now resolves only canonical `inc:*` capability actions for
  event-channel permissions.

  **@kehto/services** now emits and subscribes through canonical `inc.emit` and
  `inc.event` runtime topics.

  **@kehto/shell** now reports NAP-INC capability protocols only and no longer
  mirrors older event-channel protocol strings.

- 8ca8fc1: Complete the NAP rename: remove retired helper vocabulary from the public API
  and the `shell.init` wire (clean break, no aliases).

  **@kehto/acl**: Export the NAP message and capability resolver names only:
  `NapMessage` and `resolveCapabilitiesNap`.

  **@kehto/runtime**: Export the NAP enforcement, storage, message, and resolver
  names only: `createNapEnforceGate`, `NapEnforceConfig`, `handleStorageNap`,
  `NapMessage`, and `resolveCapabilitiesNap`.

  **@kehto/shell**: Remove the retired mirror field from `ShellCapabilities` and
  the dual-emit in `buildShellCapabilities` — the `shell.init` payload now carries
  only the NAP-vocabulary `naps` array plus the conformant `domains`/`protocols`
  shape. Drop the retired capability-lookup alias and re-export only the NAP
  enforcement/message names.

### Patch Changes

- 8c7a39f: Honor the canonical NAP-RELAY `relay` hint on `relay.subscribe` envelopes when routing through the runtime relay pool path.
- Updated dependencies [3a4d2cd]
- Updated dependencies [8ca8fc1]
  - @kehto/acl@0.12.0

## 0.12.1

### Patch Changes

- fix(deps): widen @napplet peer range to admit 0.13 (kehto/web#48)

  On a `0.x` line a caret pins the minor, so `@napplet/{core,nap}` peers of `^0.12.0`
  resolved to `>=0.12.0 <0.13.0` and excluded the current `@napplet` 0.13 line —
  consumers installing `@napplet 0.13` (e.g. hyprgate's shell) hit a peer mismatch.

  The `@napplet/core` and `@napplet/nap` peer ranges on `@kehto/{acl,runtime,shell,services}`
  (and `@napplet/core` on `@kehto/firewall`) are widened to `>=0.12.0 <0.14.0`, which keeps
  0.12 working while admitting 0.13. kehto's dev deps are bumped to the 0.13 line so its own
  build, type-check, and full unit suite validate against it (all green). No source change —
  kehto consumes `@napplet` for protocol types + the wire format, which is stable across
  0.12 → 0.13.

- Updated dependencies
  - @kehto/acl@0.11.1
  - @kehto/firewall@0.3.1

## 0.12.0

### Minor Changes

- ac0bf74: feat(runtime): per-instance storage scope via the per-call `scope` wire field

  Implements NAP-STORAGE per-instance storage (napplet/naps#3) so multiple open
  windows of the _same_ napplet (e.g. several Feed windows) keep isolated,
  independently-persisted state.

  - Every `storage.{get,set,remove,keys}` request now honors an optional
    `scope: "shared" | "instance"` (default `"shared"`). `"instance"` folds a
    stable per-window discriminator (`@i/<windowId>:`) into the storage key; the
    napplet never sees or names an instance id — it sets `scope` and relies on the
    shell's **Unique** (windows never share a namespace) and **Stable** (same
    window resolves to the same namespace across reloads) guarantees.
  - `scope: "shared"` (or absent) addresses the napplet-wide `(dTag, aggregateHash)`
    namespace and is **byte-identical to prior behavior**, including the triple-read
    migration path. Existing napplets that never set `scope` are unaffected.
  - `storage.keys` with `scope: "shared"` excludes per-instance sub-keys (reserved
    `@i/` marker) so per-window data never leaks into a shared listing; with
    `scope: "instance"` it returns only the calling window's keys. `remove` is
    likewise scoped.
  - Per-napplet quota is unchanged: instance sub-keys draw from the same identity
    budget.
  - An unrecognized `scope` value is an invalid request and yields a `.result`
    envelope with `error` set.

  This is the per-call model from the canonical spec — instancing is a property of
  the _data_, not the napplet — and **supersedes** the earlier per-napplet
  `SessionEntry.instanceable` capability shape on `feat/instanceable-storage-scope`.
  No `SessionEntry` change; `scope` is read off the wire, so kehto is forward-
  compatible once the published `@napplet/nap` storage SDK exposes `scope` / the
  `storage.instance.*` sugar surface (tracked separately on napplet/web).

## 0.11.0

### Minor Changes

- d37ef25: chore: modernize to @napplet 0.12/0.13 (peer dep + core API rename)

  All runtime packages move off the legacy `@napplet/nap` toolchain onto the
  current `@napplet` line:

  - **Peer dependency** `@napplet/core ^0.5` → `^0.12`, and `@napplet/nap ^0.5`
    → `@napplet/nap ^0.12` (the package was renamed upstream; `@napplet/firewall`
    consumers only need `@napplet/core ^0.12`).
  - **Core dispatch API** `registerNap` → `registerNap` and the `NapHandler` type
    → `NapHandler`. The runtime's domain dispatcher now calls `registerNap(...)`
    for every domain.

  **Migration for consumers:** install `@napplet/core@^0.12` and `@napplet/nap`
  (replacing `@napplet/nap`). The kehto wire protocol is unchanged — the legacy
  `inc`/`naps` envelopes are still dual-emitted for the installed 0.5.0 shim
  (removal is tracked as CLEANUP-01) — so no napplet-side code change is required;
  this is a host-side dependency and core-API modernization only.

  Internal kehto identifiers that still carry "nap"/"inc" vocabulary
  (`createNapEnvelopeDispatcher`, `IncDomain`, `inc-handler.ts`, …) are unchanged:
  they are private and the runtime dual-routes `inc`+`inc`.

### Patch Changes

- Updated dependencies [d37ef25]
  - @kehto/acl@0.11.0
  - @kehto/firewall@0.3.0

## 0.10.0

### Minor Changes

- 968e664: feat: NAP ontology alignment — inc domain, inc:NAP-0N protocol IDs, dual-emit back-compat window

  Aligns `@kehto/*` with the `@napplet/*` 0.9.0 rename from the `inc`/`NAP-NN`
  vocabulary to the canonical NAP vocabulary (`inc`/`NAP-NN`). Resolves kehto/web#24.

  ### @kehto/shell — `ShellCapabilities` public interface change

  `buildShellCapabilities` now dual-emits two arrays in the `shell.init` payload:

  - **`naps`** (new, primary): NAP-vocabulary capability set consumed by
    `@napplet/shim >=0.9.0`. Advertises bare domain `inc` (the NAP rename of
    `inc`) and protocol IDs `inc:NAP-01..inc:NAP-06` (the `inc:NAP-01..06` aliases
    renamed, plus `inc:NAP-01` replaced). Contains NO `inc` or `NAP-NN` identifiers.
    Conditional entries: `relay`+`outbox` when a relay pool is wired; `upload` when
    an upload backend is wired; `intent` when an intent dispatcher is available.

  - **`naps`** (retained, legacy): legacy `inc`/`inc:NAP-01..06`/`inc:NAP-01`
    vocabulary retained unchanged for one back-compat release, consumed by
    `@napplet/nap` and `@napplet/shim <=0.8.x`. No content change from prior
    releases.

  The dual-emit is intentional and slated for removal in a future cleanup milestone
  (CLEANUP-01) once all downstreams have migrated to `@napplet/shim >=0.9.0`.

  **Downstream consumer impact — hyprgate MUST consume `naps`:**
  The `@napplet/shim >=0.9.0` `createShellSupports` function reads ONLY
  `capabilities.naps`; it ignores `capabilities.naps`. Any consumer (hyprgate or
  custom shell host) that builds `supports()` from `shell.init.capabilities` must
  switch from reading `naps` to reading `naps` to work correctly with napplets
  built against `@napplet/* >=0.9.0`. Legacy napplets (using `@napplet/nap` /
  `@napplet/shim <=0.8.x`) continue to read `naps` and are unaffected.

  ### @kehto/runtime — `inc.*` dispatch acceptance

  The nap envelope dispatcher now registers the INC handler under **both** the
  `inc` and `inc` dispatch keys. A napplet that sends `inc.subscribe`,
  `inc.emit`, or `inc.channel.*` messages reaches the same handler as one that
  sends the legacy `inc.*` messages. The INC handler is domain-aware: responses
  to a requester echo the requester's own domain prefix (`inc.subscribe` →
  `inc.subscribe.result`); push events to other napplets use the recipient's
  tracked domain prefix, so each napplet receives its own vocabulary.

  Legacy `inc.*` routing is byte-for-byte unchanged — no regression for napplets
  on `@napplet/nap` or `@napplet/shim <=0.8.x`.

  ### @kehto/acl — `inc.*` ACL gating

  `resolveCapabilitiesNap` now maps the `inc` domain identically to `inc` via a
  fall-through `case 'inc':` in the domain switch. `inc.emit` and
  `inc.channel.emit/broadcast` require `relay:write`; `inc.subscribe`,
  `inc.unsubscribe`, `inc.channel.open/list/close` require `relay:read`. This
  closes the ACL bypass that would have allowed `inc.emit` to fall through to the
  `unknown → null/null` branch, bypassing the relay:write gate that `inc.emit`
  enforces.

### Patch Changes

- Updated dependencies [968e664]
  - @kehto/acl@0.10.0

## 0.9.0

### Minor Changes

- 50a3241: feat: implement NAP-INTENT archetype intent dispatch

  Adds shell-side support for NAP-INTENT, which lets a napplet invoke _another_
  napplet by its **archetype** (a shared role like `note` or `emoji-list`) without
  addressing it directly. The napplet names a role, an action, and an opaque
  payload tagged by a NAP-N protocol; the shell resolves the archetype to an
  installed handler (honoring the user's default-handler preference), creates or
  focuses its window, and delivers the payload. Routing (`archetype`) and payload
  format (`protocol`) are orthogonal — the shell owns resolution, default
  handling, window lifecycle, and the cross-napplet trust boundary.

  - `@kehto/acl`: new `intent:read` / `intent:write` capabilities and `intent.*`
    capability resolution (`invoke` → write; `available`/`handlers` → read;
    `changed`/`*.result`/`*.error` pushes → recipient read).
  - `@kehto/runtime`: routes the `intent` domain to a registered `intent` service
    with ACL enforcement; `class-2` excludes `intent:write` (mirrors `relay:write`
    / `outbox:write` — a read-only class can introspect but not dispatch).
  - `@kehto/services`: `createIntentService` (pure `intent.*` envelope router with
    `intent.changed` broadcast) and `createCatalogIntentResolver` (concrete
    catalog-backed resolver: archetype→handler resolution, default handling,
    "open with…" chooser, action/protocol validation, and window create/focus).
    The `IntentRequest`/`IntentResult`/`IntentAvailability` value types are defined
    locally (wire-compatible with the upstream draft), as the pinned
    `@napplet/core` predates them.
  - `@kehto/shell`: advertises `intent` via `shell.supports("intent")` when an
    available intent dispatcher is wired.

- f5148a3: Add `@kehto/firewall` — a behavioral anti-abuse gate, and integrate it into `@kehto/runtime`.

  **New package `@kehto/firewall`** (pure, zero-dependency, WASM-ready, mirrors `@kehto/acl`): a normalized `Observation` plus a pure `evaluate(config, state, observation)` decision engine implementing per-`(napplet, opClass)` token-bucket rate limiting, an init-burst guard, declarative content matchers (event kind / payload size / focus conditions), a soft `unfocusedMultiplier`, and first-match-wins rule precedence (per-napplet policy → init-burst → content matchers → op-class rate → global rate → defaults). Includes pure config mutations with serialize/deserialize (defensive, falls back to defaults on malformed input) and conservative built-in defaults (exceed-action `flag`, init-burst `block`, `0.25×` unfocused).

  **`@kehto/runtime` integration:** every napplet message that passes the ACL check is now evaluated by the firewall before dispatch. Adds a `firewall-state` container, three new **optional** `RuntimeAdapter` hooks (`firewallPersistence`, `onFirewallEvent`, `getFocusContext`), and an allow/deny/ask per-napplet policy that reuses the consent handler ("reject now, prompt async, remember choice"). Config persists; counters are ephemeral. Focus is sourced shell-side (forge-proof), never self-reported by napplets.

  **Note (`@kehto/runtime` public API):** the `ConsentRequest` type gains a `'firewall-policy'` variant and its `event` field is now optional (a firewall consent prompt carries no Nostr event). Existing consent handlers continue to work; handlers that exhaustively switch on `ConsentRequest.type` should add the new variant.

### Patch Changes

- Updated dependencies [50a3241]
- Updated dependencies [f5148a3]
  - @kehto/acl@0.9.0
  - @kehto/firewall@0.2.0

## 0.8.0

### Minor Changes

- fix!: remove the identity:decrypt capability (spec violation)

  **BREAKING.** Removes the `identity:decrypt` capability and the
  `identity.decrypt` service surface. This capability was added in v1.8 framed as
  "upstream alignment" but has **no backing NAP** — canonical NAP-IDENTITY
  explicitly states napplets "cannot sign events, encrypt, or decrypt" (encryption
  is delegated to the shell via `relay.publishEncrypted`), and `@napplet/nap`
  exposes no decrypt. Decryption belongs to the runtime, inline over the wire (via
  the `Signer` NIP-04/44 primitives), never to napplets. The `decrypt-demo` napplet
  was already removed for breaking the NAP-IDENTITY contract; this removes the
  orphaned shell-side surface and restores conformance.

  - `@kehto/acl`: removes the `identity:decrypt` capability string,
    `CAP_IDENTITY_DECRYPT`, and the `identity.decrypt` capability resolution
    (identity is now strictly read-only).
  - `@kehto/runtime`: removes the `identity.decrypt` enforce special-case and the
    `class-2` exclusion entry; retires the `1<<16` ACL bit as a permanent gap (not
    renumbered, so persisted grants stay valid).
  - `@kehto/services`: removes the `identity.decrypt` handler and the
    `HostDecryptBridge` / `GiftWrapDecryptResult` / `Rumor` / `IdentityDecrypt*` /
    `VerifyEvent` exports and the `getDecryptor` / `verifyEvent` options from
    `createIdentityService`. The 9 read-only identity queries are unchanged, as is
    the runtime-internal `Signer` NIP-04/44 crypto.
  - `@kehto/shell`: retires the `identity:decrypt` bitfield entry (gap preserved).

### Patch Changes

- Updated dependencies
  - @kehto/acl@0.8.0

## 0.7.0

### Minor Changes

- 0e1f4c3: feat: implement NAP-UPLOAD shell-mediated file/blob upload

  Adds shell-side support for NAP-UPLOAD: a napplet hands the shell raw bytes plus
  upload intent; the shell selects a storage backend, signs the rail's
  authorization, performs the HTTP upload, and returns a stable URL plus NIP-94
  integrity metadata. The interface is deliberately abstract over the backend — the
  runtime decides _how_ it uploads (NIP-96, Blossom, …). Napplets never receive
  signing keys, server credentials, or direct network access.

  - `@kehto/acl`: new `upload:write` capability and `upload.*` capability
    resolution (napplet requests → sender gate; shell→napplet result/status pushes
    → recipient gate). No NAP-CLASS restriction — upload is bytes over
    postMessage with the shell as the policy boundary; any guardrails are
    runtime/shell policy behind the Uploader seam, not a class contract.
  - `@kehto/runtime`: routes the `upload` domain to a registered `upload` service
    with ACL enforcement, and registers the `upload:write` ACL-state bit.
  - `@kehto/services`: `createUploadService` (pure `upload.*` envelope router that
    owns the per-napplet uploadId, tracks status for `upload.status` queries, and
    streams `upload.status.changed` progress) and `createHttpUploader` (concrete
    reference backend implementing the NIP-96 (NIP-98 auth) and Blossom (kind
    24242 auth) rails over an injected `signEvent` + `fetch`).
  - `@kehto/shell`: advertises `upload` via `shell.supports("upload")` when an
    upload backend (`ShellAdapter.upload`) is wired.

### Patch Changes

- Updated dependencies [0e1f4c3]
  - @kehto/acl@0.7.0

## 0.6.0

### Minor Changes

- 3ed7d04: feat: implement NAP-OUTBOX outbox-aware relay routing

  Adds shell-side support for NAP-OUTBOX, which centralizes the outbox-model relay
  logic (NIP-65 discovery, write/read relay selection, fallback, deduplication,
  signature validation, and publish fanout) in the runtime so napplets no longer
  reimplement it. This complements — and does not deprecate — NAP-RELAY.

  - `@kehto/acl`: new `outbox:read` / `outbox:write` capabilities and `outbox.*`
    capability resolution; `class-2` excludes `outbox:write` (mirrors `relay:write`).
  - `@kehto/runtime`: routes the `outbox` domain to a registered `outbox` service
    with ACL enforcement (`outbox.query/subscribe/close/resolveRelays` → read,
    `outbox.publish` → write).
  - `@kehto/services`: `createOutboxService` (pure `outbox.*` envelope router) and
    `createRelayPoolOutboxRouter` (concrete outbox-model router: per-relay fanout,
    dedup with relay attribution, signature validation, and signed publish fanout
    to author write relays plus recipient inbox relays).
  - `@kehto/shell`: advertises `outbox` via `shell.supports("outbox")` when a relay
    pool is wired.

### Patch Changes

- Updated dependencies [3ed7d04]
  - @kehto/acl@0.6.0

## 0.5.0

### Minor Changes

- 4e0c4db: Add NAP-CVM (ContextVM bridge): napplets can call ContextVM / MCP-over-Nostr
  servers through the shell.

  - `@kehto/acl`: new `cvm:call` capability and `cvm` domain resolution.
  - `@kehto/services`: `createCvmService` (pure NIP-5D envelope router over an
    injected `CvmTransport`) plus `createNostrCvmTransport` — a concrete
    ContextVM transport (CEP-4 gift-wrapped kind-25910, kind-11316/11317
    discovery, JSON-RPC id correlation) shipped on the nostr-isolated subpath
    `@kehto/services/cvm-nostr-transport`.
  - `@kehto/runtime`: routes the `cvm` domain to the registered CVM service.
  - `@kehto/shell`: advertises `cvm` so `shell.supports("cvm")` is true.

### Patch Changes

- Updated dependencies [4e0c4db]
  - @kehto/acl@0.5.0

## 0.4.0

### Minor Changes

- Release the published NAP-MEDIA and NAP-IDENTITY alignment against `@napplet/nap@0.5.0`.

  The runtime package set now consumes the published NAP helper graph, carries owner-aware media session create/result shapes, validates shell-owned media source requests before returning the current unsupported-owner response, and exposes the identity snapshot-plus-`identity.changed` flow without requiring napplet polling.

### Patch Changes

- Updated dependencies
  - @kehto/acl@0.4.0

## 0.3.1

### Patch Changes

- Align published package peers and source imports with `@napplet/nap@0.5.0`, the June 12 NAP helper release that carries the NAP-MEDIA and NAP-IDENTITY changes.
- Updated dependencies
  - @kehto/acl@0.3.1

## 0.3.0

### Minor Changes

- **Fix #14** — `handleStorageNap` now returns storage errors as the canonical `storage.<action>.result` envelope with an `error` field, instead of a non-canonical `storage.<action>.error` type. The `@napplet/nap/storage` protocol defines no `*.error` message, so conformant shims silently dropped the old envelope and napplets hung until their request timeout. Clean break: the `storage.*.error` envelope is removed entirely (no backwards-compat).

  **Fix #15** — NIP-5D source-identity napplets are now registered into `runtime.sessionRegistry` during the `shell.ready` handshake. Previously `originRegistry` identity was never bridged into the runtime registry, so `getEntryByWindowId` always returned `undefined` and every storage (and other `sessionRegistry`-keyed) operation failed with `not registered`. The `shell.ready` handler resolves identity from the `onNip5dIframeCreate` hook (preferred) or `originRegistry.getIdentity` (fallback) and registers a source-identity `SessionEntry` (`provenance: 'nip-5d'`, `pubkey: ''`); it skips registration cleanly when neither source yields identity.

- 93224cd: Consolidate NAP peer dependencies from 8 split `@napplet/nap-{identity,inc,keys,media,notify,relay,storage,theme}@^0.2.1` packages onto the single `@napplet/nap@^0.2.1` package. All in-repo imports now read from the `@napplet/nap/<domain>/types` subpath (type-only consumers) or the root `@napplet/nap/<domain>` subpath.

  Addresses kehto#4 (hyprgate v2.0 Kehto Migration gap analysis). Eliminates the dual-instance pitfall where downstream shells consuming both the split-package and consolidated NAP shapes ended up with two copies of every NAP module on disk.

  Downstream consumers note: `@napplet/nap@0.2.1` was published with an unresolved `workspace:*` specifier for its `@napplet/core` dependency. Until upstream re-publishes, workspace consumers should add the following `pnpm.overrides` entry at their workspace root to pin the transitive resolution:

  ```json
  "pnpm": {
    "overrides": {
      "@napplet/nap>@napplet/core": "^0.2.1"
    }
  }
  ```

  Public peer-dep surface changed — minor bump (not patch).

  REQ-IDs: DEP-01, DEP-02, DEP-03, DEP-04, DEP-05.

- 8890904: Phase 45 (DECRYPT-01/06 / v1.8): route `identity.decrypt` through the NAP enforcement gate and return typed decrypt errors for ACL denial. Class-forbidden decrypt attempts now emit `identity.decrypt.error` with `error: 'class-forbidden'` before any identity service handler runs.
- b7032ab: Phase 44 (DEP-01..02 / v1.8): bump `@napplet/core` and `@napplet/nap` peer deps `^0.2.1` → `^0.3.0`. No source code change in `@kehto/runtime` itself; consumers should resolve `@napplet/{core,nap}` at `^0.3.0` alongside.
- 597dbdb: **RENAME-01 (v1.8 Phase 42)** — `SessionEntry.identitySource: 'auth' | 'source'` is renamed to `SessionEntry.provenance: 'nip-5d' | 'legacy-auth'` across both `@kehto/shell` and `@kehto/runtime`. The new field name and variant values name the actual provenance (canonical NIP-5D origin registration vs legacy AUTH handshake) instead of the obsolete `'auth'`/`'source'` shorthand.

  **Migration:** Downstream consumers reading `entry.identitySource === 'source'` must rewrite to `entry.provenance === 'nip-5d'`. Consumers reading `entry.identitySource === 'auth'` must rewrite to `entry.provenance === 'legacy-auth'`. The old field is hard-removed; no compatibility shim ships.

  RENAME-02 (the `'auth:identity-changed'` topic rename in this same milestone) ships as a soft-rename with dual-emit — see its changeset for that migration window.

  Pre-1.0 minor bump is breaking per kehto's convention. The v1.6 carryover note flagged this rename as low-risk because the field is internal-leaning and the test surface is the primary live producer in this repo. Additional consumers updated in the same pass: `apps/playground/src/shell-host.ts` and `tests/e2e/harness/harness.ts`.

### Patch Changes

- 239fa70: Add NAP-RESOURCE reference service (10th NAP domain, v1.7 Phase 40).

  - `@kehto/services`: `createResourceService({ fetch, isOriginGranted, getConnectGrants, resolveIdentity })` factory. All four options required from day one — factory throws on construction if any is missing (H-03 prevention). Implements canonical 4-message protocol: `resource.bytes`, `resource.cancel` inbound; `resource.bytes.result`, `resource.bytes.error` outbound. Cancel correlates to in-flight requests via requestId.
  - `@kehto/acl`: new `'resource:fetch'` capability; `resolveCapabilitiesNap` extended with `resource.*` mapping (asymmetric: napplet requests get sender gate; shell pushes get recipient gate). `acl-state.ts` CAP_MAP extended with bit 15 for `resource:fetch`.
  - `@kehto/runtime`: `handleResourceMessage` dispatch + `napDispatch.registerNap('resource', ...)` wiring (Phase 39 Dev 1 lesson: missing registerNap silently drops all envelopes).
  - `@kehto/shell`: `CANONICAL_NAP_DOMAINS` extended with `config` and `resource`; provisional-resource wire types re-exported via barrel.

  No breaking changes. See docs/policies/SHELL-RESOURCE-POLICY.md (Phase 40 Plan 40-03) for host-fetch policy surface (redirects, MIME sniffing, private-IP blocking — host-app concerns).

- d885328: v1.16 structural cleanup and anti-slop pass.

  This release removes the remaining local `aislop` structural warnings through behavior-preserving refactors and comment/import cleanup. The affected public packages keep their existing runtime contracts; the bump is patch-level because the changes are internal decomposition, code-quality cleanup, and packaging hygiene rather than new public API.

  Highlights:

  - Runtime relay, identity, INC, and fallback domain handling were split into focused helpers.
  - Shell and playground-facing helpers were decomposed without changing public package exports.
  - Service factories and adapter builders were split into smaller private helpers.
  - Public package source now passes the local `aislop` gate with the existing scanner thresholds.

- Updated dependencies [d4e733e]
- Updated dependencies [239fa70]
- Updated dependencies [d885328]
- Updated dependencies [93224cd]
- Updated dependencies [8890904]
- Updated dependencies [b7032ab]
  - @kehto/acl@0.3.0

## 0.2.0

### Minor Changes

- 226cdca: NIP-5D 8-nap dispatch and shell-mediated signing. Runtime now uses `createDispatch()` + `registerNap()` from `@napplet/core` instead of a hand-rolled 8-case switch. All eight nap domains (identity, inc, keys, media, notify, relay, storage, theme) are registered through `registerNap()` adapters at runtime startup. The `signer` domain is deleted; `relay.publishEncrypted` is now the canonical NIP-44 path and synthesizes a `relay.publish` into the registered relay service after shell-side encryption. inc channel sub-protocol routed via per-runtime registry; `inc.subscribe` emits the canonical `subscribe.result` envelope. `theme` dispatch added with a fallback default theme envelope so napplets without a registered theme service still get spec-correct replies.

  **Breaking changes:**

  - Removed `case 'signer'` and all signer.\* dispatch paths
  - Removed the hand-rolled domain switch in `runtime.ts`; inbound routing delegates to `dispatch()`
  - `storage.clear` no longer dispatched (not in `@napplet/nap-storage`); internal cleanup helper retained for lifecycle use only

  **Peer deps:**

  - @napplet/core bumped from >=0.1.0 to ^0.2.0
  - Added @napplet/nap-identity, @napplet/nap-inc, @napplet/nap-keys, @napplet/nap-media, @napplet/nap-notify, @napplet/nap-relay, @napplet/nap-storage, @napplet/nap-theme (all ^0.2.0)

  **Known carry-over:**

  - `packages/runtime/src/core-compat.ts` is retained as a v1.2-deviation compat shim (DRIFT-CORE-06) to re-export legacy @napplet/core symbols (Capability, BusKind, ALL*CAPABILITIES, DESTRUCTIVE_KINDS, REPLAY_WINDOW_SECONDS, TOPICS.STATE*\*, AUTH_KIND, SHELL_BRIDGE_URI, PROTOCOL_VERSION, ServiceDescriptor) removed in @napplet/core v0.2.0. Slated for deletion once @napplet/core restores those exports or consumers migrate.

### Patch Changes

- 97b7bc8: v1.3 bug-fix rollup — no protocol changes. Fixes landed during the demo-rewire and napplet-migration phases:

  - **Session registry registration on napplet load.** `sessionRegistry.register()` is now invoked inside the loadNapplet path so `storage.*` / `notify.*` NAP handlers resolve napplet identity correctly in the demo shell host (Phase 19 fix).
  - **Identity error-path shim routing.** The napplet-shim central handler now forwards `identity.*.error` envelopes so denial paths propagate to the napplet SDK (Phase 21 fix).
  - **Documentation surface.** 8 runtime source files received `@example` JSDoc blocks on non-type factory exports (`createManifestCache`, `createReplayDetector`, `createEventBuffer`, `matchesFilter`, `matchesAnyFilter`, `handleStateRequest`, `handleStorageNap`, `cleanupNappState`) so the typedoc-generated API reference is complete.

  Behavioral fan-out of these fixes is proved green end-to-end by the Phase 18-21 Layer-A + Layer-B Playwright specs.

  Requirement IDs covered:

  - NAP-01, NAP-02 (bot + chat SDK migration consuming runtime routing)
  - NAP-03..09 (single-domain napplets exercising runtime dispatch)
  - E2E-07 (napplet-auth, inc-roundtrip, relay-publish, relay-publish-encrypted, relay-subscribe, identity-flow, storage-persist, notify-lifecycle, theme-broadcast specs)
  - E2E-09 (Layer-A nap-\* specs against the harness)
  - DOCS-01, DOCS-02 (typedoc + runtime README)

  No new public API. Compat re-exports under `packages/runtime/src/core-compat.ts` (DRIFT-CORE-06) unchanged; removal awaits @napplet/core upstream export restoration.

- Updated dependencies [226cdca]
- Updated dependencies [97b7bc8]
  - @kehto/acl@0.2.0

# @kehto/shell

## 0.40.0

### Minor Changes

- 5d9dc7e: Add experimental off-main-thread runtime placement (kehto/web#568, phase 1).
  `createShellBridge(adapter, { experimental: { runtimePlacement: 'worker' } })`
  keeps frames, `napplet.hello` and the NIP-5D frame checks on the main thread and
  moves napplet ports, routing, ACL, INC and worker-capable services into a runtime
  worker shipped as `@kehto/shell/runtime-worker.js`. The default `'main'` path is
  unchanged. `NappletRevocationReason` gains `runtime-worker-failed`, so an
  exhaustive `switch` over it needs a new case. `ShellBridge` gains
  `runtimePlacement`, `syncHostState()` and `getRuntimeWorkerStats()`, and
  `BrowserDeps` gains an optional `storage`.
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

### Patch Changes

- Updated dependencies [ffec463]
  - @kehto/runtime@0.33.0

## 0.39.0

### Minor Changes

- e5f872f: Enforce NIP-5D frame navigation restrictions before launching napplets. Shell hosts must set `frame-src 'none'` in the head or call `installNappletFramePolicy(document)` before frame creation, pass `hostDocument` to browser admission, and observe the actual iframe. Run Kehto conformance on a dedicated page because the target now applies this restriction to the entire document. Paja checks every new or replacement frame.

  The bridge refuses reused ports, checks for children before accepting the hello and releasing deferred messages, and removes observed frames after a protocol fault. The conformance report covers the host policy and native WebRTC isolation.

### Patch Changes

- e5f872f: Stop the napplet bootstrap before handing off a port if a browser refuses to disable a WebRTC constructor. Shell-mediated WebRTC remains available.

## 0.38.0

### Minor Changes

- 006a8dc: The realm locks (`experimental.nestedContextLock` and `experimental.resourceHintLock`, the napplet iframe security policy) are now on by default in `prepareNappletSrcdoc`, `admitBrowserDocument` and `ShellBridge.observeFrame`. Both entry points scan the verified bytes for static frame and resource-hint markup themselves. Only an explicit `false` turns a lock off, and that logs a `[KEHTO_REALM_LOCK_OPT_OUT]` security warning once per lock per page. New exports: `resolveNappletRealmLocks`, `REALM_LOCK_OPT_OUT_WARNING_ID`, `ResolvedNappletRealmLocks`. Breaking: a napplet that ships a frame or a `dns-prefetch` / `preconnect` / `prerender` link is now refused unless the host opts out. See `KEHTO_REALM_LOCK_OPT_OUT` in docs/compatibility.md. The nested-context tripwire now runs for every observed frame, because NIP-5D (nostr-protocol/nips#2303 at a3b2cfbe) makes that detection a MUST: an opt-out lifts only the prevention. `NappletFrameObservation.nestedContextLock` is deprecated and ignored; passing `false` logs `[KEHTO_OBSERVE_FRAME_LOCK_IGNORED]` once per page.

### Patch Changes

- 006a8dc: The frame and resource-hint refusal errors now say the lock is on by default and name the opt-out flag.

## 0.37.1

### Patch Changes

- fd2d435: The realm locks (`experimental.nestedContextLock` / `resourceHintLock`) no longer crash napplets that register their own Trusted Types policy. The locked CSP admits only `trusted-types default`, so Svelte 5's unguarded `trustedTypes.createPolicy('svelte-trusted-html', …)` threw at module load and the napplet never mounted. After registering `default`, the prelude now pins a stand-in `createPolicy` on `TrustedTypePolicyFactory.prototype` and the `trustedTypes` instance: for any name but `default` it returns a frozen policy whose `createHTML` / `createScript` / `createScriptURL` run the napplet's callback and return a plain string, so every sink write still passes through Kehto's `default` policy. The CSP directive is unchanged. A napplet policy's output is now a string (`trustedTypes.isHTML` is `false` for it), and a napplet policy named `default` is still refused. Paja picks this up through its bundled shell.

## 0.37.0

### Minor Changes

- 1beab37: NAP-INC (napplet/naps#162 @ `005a70f`): the shell adapter reports a missing napplet port to the runtime, so an INC channel it cannot deliver on closes with `reason: "delivery failed"`. The injected binding keeps its `buffer overflow` terminal record when the runtime's reasonless `inc.channel.closed` arrives before the handle exists. New `NappletCompatOptions` (`compat: { intentOverInc: false }` on `prepareNappletSrcdoc`, `renderNappletNamespacePrelude` and the browser admission request) lets a shell turn off the `KEHTO_COMPAT_INTENT_INC` fallback; it stays on by default.

### Patch Changes

- 1beab37: Move the host line to `@napplet/core` 0.46.0 / `@napplet/nap` 0.45.1 (napplet/web#372, the NAP-INC chase to napplet/naps#162 @ `005a70f`). Every `@napplet/core` peer range now ends at `<0.47.0`; `@napplet/nap` ranges and all peer floors are unchanged. Core 0.46.0 removes the shell command keys (`STREAM_*`, `KEYBINDS_*`, `WM_FOCUSED_WINDOW_CHANGED`) from `TOPICS`, which `@kehto/shell` re-exports, so those keys are gone for hosts that install core 0.46 (`KEHTO_INC_SHELL_TOPICS_RETIRED`). No Kehto code read them and the INC wire is unchanged.
- Updated dependencies [1beab37]
- Updated dependencies [1beab37]
  - @kehto/runtime@0.32.0
  - @kehto/acl@0.20.8

## 0.36.1

### Patch Changes

- 03fb0dc: Close every port a rejected window-level message transfers. Per NIP-5D (nostr-protocol/nips#2303 at `15b7044`), a `napplet.hello` without exactly one port, or any other window-level message before the handoff, is a bootstrap fault. The shell now closes all of its ports, binds nothing and revokes on every such path. Before, non-hello messages and post-bind second hellos left their ports open. A host without `ShellAdapter.onNappletRevoked` now gets one console warning, because NIP-5D requires the host to remove the iframe.

## 0.36.0

### Minor Changes

- c45f223: Keep service advertisement in step with routing. The runtime gains `hasService(name)`, and a bound shell bridge now advertises a declared service only while its runtime routes it. A handler added to `ShellAdapter.services` after `createShellBridge()` is no longer advertised until it is registered with `bridge.runtime.registerService()`; the shell logs `[KEHTO_SERVICE_NOT_REGISTERED]` once instead. A request for a service-only domain with no handler is still ignored on the wire, as NIP-5D requires, and the runtime now logs `[KEHTO_UNROUTED_SERVICE_DOMAIN]` once per domain.
- 5146f60: Move the host line to `@napplet/core` 0.44.0 / `@napplet/nap` 0.43.0 (kehto/web#496). Checked NAP-MEDIA PR #10 at `7806f438530251fce5129f8e6239d6b642278759`, NAP-WEBRTC PR #59 at `fb4dd6f0e6294e1837733d2af61931e3e114bd97` and NAP-RESOURCE PR #80 at `ae5b9c64ab8a4d8909f288829a01e99d6bd713bc`.

  - All host packages admit `@napplet/core` up to 0.44.x and `@napplet/nap` up to 0.43.x, and develop and build on that line. Other peer floors are unchanged.
  - Breaking peer change for `@kehto/mocks`: it now needs `@napplet/core` `>=0.44.0 <0.45.0` and `@napplet/nap` `>=0.43.0 <0.44.0`. The NAP-WEBRTC mock uses the packaged `WebrtcSession` (delivery fields, `maxPayloadBytes`) and `WebrtcEvent` (`bytes`, `stats`) directly, and `MockMediaPlaybackState` is now the packaged `MediaState`, which carries `reason`.
  - `@kehto/shell`: the injected `window.napplet.webrtc` gains `sendBytes(sessionId, bytes)`, which sends `webrtc.sendBytes` and settles on `webrtc.sendBytes.result` (rejecting with the shell's error, such as `unsupported`). Before this, `@napplet/nap` 0.43's `webrtcSendBytes` hit a missing method. The deprecated positional `media.sendCommand(id, action, value, reason)` and `media.onCommand(id, (action, value, reason) => ...)` now carry `reason`, as nap 0.43 passes it; their `KEHTO-MEDIA-*` warnings are unchanged.
  - `@kehto/services`: the media and WebRTC handlers type `media.session.ended` and `webrtc.sendBytes` with the packaged messages. Wire behavior is unchanged; `webrtc.sendBytes` still answers `unsupported`.
  - `@kehto/conformance`: the operation inventory is regenerated from `@napplet/nap` 0.43.0, so `catalog/package-drift` passes for the pinned media and WebRTC drafts.

- c1a0f12: Keep the shell URL away from napplets and close CSP-exempt resource hints (kehto/web#381).

  - `@kehto/shell` adds `denyNappletReferrer`, `renderNappletReferrerPolicyMeta`, `renderNappletHostBase`, `hasNappletReferrerPolicy` and `hasNappletReferrerPolicyMeta`. A `srcdoc` napplet otherwise reads the host URL from `document.referrer` and, query and fragment included, from `document.baseURI`. `ShellBridge.observeFrame` warns once when a frame has no `referrerpolicy="no-referrer"` or its host page has no referrer meta.
  - New opt-in experimental flag `resourceHintLock`: rejects `<link rel="dns-prefetch" | "preconnect" | "prerender">` on every string sink and attribute writer (browsers act on these outside the napplet CSP), with `assertNappletHasNoResourceHint` / `nappletMarkupHasResourceHint` for static markup. It shares the Trusted Types `default` policy with `nestedContextLock`.
  - `nestedContextLock` now removes `XSLTProcessor`, rejects namespace-prefixed frame tags and inspects `DOMParser.parseFromString` results; XSLT, prefixed XML and DTD-entity XML all minted child frames past the lock in Chromium, Firefox and WebKit, and the bridge revokes a locked napplet whose Window holds a child frame (new `NappletRevocationReason` `nested-context`; `observeFrame` takes `{ nestedContextLock }` for hosts that prepare the srcdoc themselves).
  - `@kehto/paja` sets the referrer meta, a `<base href="./">` and per-frame `referrerpolicy`, and applies the resource-hint lock whenever its nested-context lock resolves on, refusing napplets that ship a static hint link.

### Patch Changes

- affae5e: Take the NAP-CVM registry types from `@napplet/core` 0.42.0 and retire Kehto's local copies (kehto/web#441). Checked against NAP-CVM PR #31 at `28cf1bdb5c6412bfbfcecb79a5a5121e18376f2f`.

  - `@kehto/services` re-exports `CvmRegistrySelector`, `CvmRegistryEntry`, `CvmRegistryTool` and `CvmRegistryCallOptions` from core under the same names, and adds `CvmRegistryOptions` and `CvmRegistryQuery`. `CvmRegistrySelector` is now core's union, so an empty `{}` selector no longer type-checks (the runtime already rejected it). `CvmRegistryFamily` stays Kehto's host configuration type.
  - `@kehto/mocks`: `MockCvmRegistryEntry` extends core's `CvmRegistryEntry`.
  - Breaking peer change: `@kehto/services`, `@kehto/mocks`, `@kehto/paja` and `@kehto/cli` now need `@napplet/core` `>=0.42.0 <0.43.0`. Install `@napplet/core@^0.42.0` (and `@napplet/nap@^0.41.0` if you want the matching bindings) when upgrading.
  - All host packages admit `@napplet/core` 0.42.x and `@napplet/nap` 0.41.x; `@kehto/acl`, `@kehto/firewall`, `@kehto/runtime` and `@kehto/shell` keep their existing floors.
  - The injected string-family adapter and its `KEHTO_CVM_FAMILY_SELECTOR` warning are unchanged. `@napplet/nap` 0.41.0 does not translate string-family calls, so napplets built against older bindings still rely on it.

- ac84db4: Close the remaining NAP-CVM `cvm.request` lifecycle gaps (napplet/naps#31 at
  `28cf1bdb`, Message handling and Errors):

  - Notifications and responses complete on publication with a result that has
    only `type` and `id`, and no MCP response is awaited. `CvmTransport` gains an
    optional `publish()` that sends the message as given, and
    `createNostrCvmTransport` implements it under the request deadline. A
    transport without `publish()` falls back to `request()` and warns once
    (`KEHTO_CVM_TRANSPORT_PUBLISH`).
  - A client request id already used in the session, and a response matching no
    server request delivered to that napplet, return `invalid message` before
    approval or publication.
  - A malformed `server` reference returns `invalid request` on `cvm.request` and
    `cvm.close`, instead of `server not found` and `session closed`.

  The injected `window.napplet.cvm.request()` in `@kehto/shell` resolves `null`
  for a notification or response instead of rejecting on the missing `message`.
  `@kehto/mocks` matches server-request ids by type as well as value, like the
  service. `@kehto/conformance` adds `cvm/semantics` cases for each rule,
  including a server-request push answered by a napplet response.

- 63d0254: Keep the Firewall grant table bounded and fair (kehto/web#513). A default-rule `allow` no longer writes a session grant: the rule is consulted on every check, `RuntimePermissions.rulesChanged()` closes live work admitted under old rules, and `DEFAULT_RULE_GRANT_PREFIX` / `isRuleGrant` are deprecated. Each napplet holds at most `maxGrantsPerPrincipal` grants (default 512, new Paja setting `firewall.maxGrantsPerNapplet`), and `admitPermissionGrants` makes room by evicting the oldest session grants before refusing; persistent and once grants are never evicted.
- 8b72f3b: Stop assuming `crypto.randomUUID()` exists outside the shell's own call sites. Browsers omit it on non-localhost plain HTTP while still exposing `crypto.getRandomValues()`.

  - `@kehto/shell` exports `randomUUID`, the secure host UUID helper: native `crypto.randomUUID()` when present, otherwise a UUID v4 from 16 `crypto.getRandomValues()` bytes, and an explicit error when neither exists.
  - `@kehto/services` uses the same policy for default upload ids, browser media resource-read ids, and CVM registry JSON-RPC ids. The uncaught `crypto.randomUUID is not a function` is gone.
  - `@kehto/paja` uses the shell helper for frame-admission `instanceId`, intent-launcher window ids and correlations, and NIP-46 request ids.

  No wire change. `crypto.subtle` is still unavailable on non-localhost HTTP, so upload, CVM, and other digest paths do not start working there.

- dccda68: **Breaking (runtime):** NAP-INC peers are now runtime-assigned endpoint identifiers instead of manifest `d` tags, following NAP-INC at `napplet/naps@377bf939c6c906817084b43dd21d424de646dbc2`.

  - `inc.event.sender`, `inc.channel.event.sender`, and every channel `peer` are opaque identifiers: one per live registered endpoint, taken from the injected `crypto.randomUUID`, stable until that registration is replaced or unregistered, and never reused.
  - `inc.channel.open` only accepts such an identifier as `target`. A `d` tag target fails as `target not found` and logs `KEHTO_INC_DTAG_TARGET_RETIRED` once per runtime instance; there is no fallback.
  - Two live instances that share a `d` tag are distinct and addressable, and root or snapshot manifests without a `d` tag can emit, subscribe, and open or accept channels.
  - Replacing or unregistering a session now retires its INC endpoint: its channels close as `peer destroyed` and its topic subscriptions are dropped.
  - New host API `Runtime.getIncEndpointId(windowId)` for host peer selection.

  Migration: keep the `sender` (or channel `peer`) you received and pass that to `channel.open`. Do not hardcode a peer name or compare `sender` with one.

  `@kehto/shell` documents the injected `inc.channel.open(target)` argument as an endpoint identifier; `@kehto/mocks` records the checked NAP-INC ref.

- 73207d1: The napplet prelude decodes `resource.bytes` results of several megabytes. Its canonical-base64 check was a backtracking pattern that exhausted the stack on payloads larger than about 2–4 MB, so an applet's asset pack failed with `RangeError: Maximum call stack size exceeded`. The check is now linear, and every malformed result is still refused with the same `TypeError`.
- 7d3f35d: Move the host line to `@napplet/core` 0.45.0 / `@napplet/nap` 0.45.0 (kehto/web#518). Checked NAP-CVM PR #31 at `28cf1bdb5c6412bfbfcecb79a5a5121e18376f2f`, NAP-INTENT at master `377bf939c6c906817084b43dd21d424de646dbc2`, NAP-RESOURCE PR #80 at `ae5b9c64ab8a4d8909f288829a01e99d6bd713bc` and NAP-UPLOAD PR #33 at `f5cc981e527e2cc1572793a7a6e5082e5271ac49`.

  - All host packages admit `@napplet/core` and `@napplet/nap` up to 0.45.x, and develop and build on that line. No peer floor moves.
  - Breaking type change for `@kehto/services`: `CvmDiscoverResultMessage` is now a union of `CvmDiscoverSuccessResultMessage` (`servers` required) and `CvmDiscoverErrorResultMessage` (`error` only), both exported, matching NAP-CVM's Error Handling and nap 0.45. A value with both `servers` and `error` no longer type-checks. The wire is unchanged.
  - `@kehto/services`, `@kehto/runtime`, `@kehto/mocks`: `intent.available.result` and `intent.handlers.result` failures (invalid archetype, catalog unavailable, policy denial) now carry an empty `availability` (`available: false`, no candidates) or `handlers: []` beside `error`, as the NAP-INTENT wire table requires.
  - `@kehto/shell`: the injected `cvm.discover` rejects a success reply without a `servers` list (`cvm.discover.result missing servers`) instead of resolving `[]`.
  - `@kehto/conformance`: the inventory is regenerated from nap 0.45.0, which clears the CVM and INTENT rows of `catalog/package-field-drift`. `upload.upload.result` `result` is recorded as a NAP-UPLOAD table-versus-Error-Handling contradiction (napplet/naps#33) and reports `spec-gap`. `upload.info.result` / `upload.status.result` still fail as package drift.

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

- 76c4ae2: A napplet is now a push target from its first valid `napplet.hello`, not from its first NAP message. The bridge binds the verified identity and frozen grants to the session as soon as the port is bound, so `publishTheme()`, `publishIdentityChanged()` and runtime service broadcasts (`theme.changed` from the theme service, `intent.changed` from the intent service) reach a napplet that only listens, with or without NAP-SHELL. Domain, ACL and live-port checks are unchanged, and revoking or replacing the binding still removes the target.
- Updated dependencies [99353c6]
- Updated dependencies [63d0254]
- Updated dependencies [639f193]
- Updated dependencies [d9e4118]
- Updated dependencies [affae5e]
- Updated dependencies [985b474]
- Updated dependencies [63d0254]
- Updated dependencies [54035cf]
- Updated dependencies [dccda68]
- Updated dependencies [c45f223]
- Updated dependencies [8023fbe]
- Updated dependencies [5146f60]
- Updated dependencies [7d3f35d]
- Updated dependencies [acdb7c5]
- Updated dependencies [2d646ed]
- Updated dependencies [412aeb8]
- Updated dependencies [261eacf]
- Updated dependencies [9033fe8]
  - @kehto/runtime@0.31.0
  - @kehto/acl@0.20.7

## 0.35.0

### Minor Changes

- e989352: Expose CVM registry selectors in the injected namespace and allow hosts to configure provider families pinned to CEP-15 tool hashes. Verify live schemas before selecting or calling a provider and bound operations by their requested deadlines. Existing string-family API calls translate to canonical selectors with one migration warning per iframe.

### Patch Changes

- @kehto/runtime@0.30.1

## 0.34.0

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

- 25311db: Keep Paja Firewall permission prompts visible when the development console or Firewall section is collapsed. Mount prompts separately from grant management so an invisible modal cannot block napplet admission and freeze the host. The shared browser approval UI accepts an optional prompt mount and removes both surfaces on teardown.
- Updated dependencies [b573414]
- Updated dependencies [e291825]
  - @kehto/runtime@0.30.0

## 0.33.2

### Patch Changes

- 11ae71c: Adopt @napplet/core 0.41.x and @napplet/nap 0.40.x, which export the current NAP-INTENT no-ID, string-sender delivery. `@kehto/services` now re-exports its intent types from `@napplet/core` instead of keeping a local copy. Because core releases before 0.41.0 carry the withdrawn delivery ID and nullable sender, `@kehto/services`, `@kehto/paja` and `@kehto/cli` now require `@napplet/core` >=0.41.0. Other packages widen their peer windows to core <0.42.0 and nap <0.41.0 and move development builds and JSR maps to the new line. The shell's injected intent receiver now drops deliveries with an empty sender, matching the nap 0.40 binding.
- Updated dependencies [11ae71c]
  - @kehto/acl@0.20.5
  - @kehto/runtime@0.29.2

## 0.33.1

### Patch Changes

- f4e7e8a: Accept @napplet/core 0.40.x and @napplet/nap 0.39.x throughout the Paja host dependency graph and update host development dependencies and JSR maps to that line. Keep existing peer floors. Account for the newly packaged blossom, catalog, navigation, soulseek and torrent domains without advertising unimplemented host backends.
- Updated dependencies [f4e7e8a]
  - @kehto/acl@0.20.4
  - @kehto/runtime@0.29.1

## 0.33.0

### Minor Changes

- 249fe8c: Admit verified and development iframe bytes through shared Firewall approvals before execution. Add exact directive-scoped browser network decisions, a closed CSP, shared prompt and grant management, and source-bound retirement on revocation. Paja now rejects its ineffective firewall simulation mode and resolves development assets only through an approved origin.
- 249fe8c: Hosts with `RuntimeAdapter.permissions` can now change the operation budget after creation with `runtime.permissions.setRateLimit(config)`, and read it with `runtime.permissions.rateLimit`. It covers `unfocusedMultiplier` and the startup `burst` guard, keeps running counters, and throws `RangeError` on out-of-range values. `RuntimePermissions` implementers must add both members.

  `RateLimitConfig` now accepts an `unfocusedMultiplier` above 1, and a `burst.windowMs` or `burst.maxOperations` of zero. A zero window turns the guard off.

  `onFirewallEvent`, `firewallPersistence` and the `runtime.firewallState` mutators act on the legacy gate only, so a runtime with `permissions` warns once with `FW-RUNTIME-LEGACY-IGNORED-001` when they're used. `getFocusContext` scales both. With `permissions`, `aclDefaultPolicy` is a ceiling that approvals can't exceed. Deferred `filterNappletMessage` envelopes meet approvals and budgets at release. `@kehto/shell` also exports `RateLimitConfig`.

- 249fe8c: Require relay operations to plan immutable destinations before approval and
  execute only those approved targets across runtime, reference services, shell,
  and Paja integrations.
- 249fe8c: Adopt the NAP-RESOURCE draft's canonical exact `url`/ordered `urls` requests and
  padded base64 result bytes. Resource authorization now covers the immutable
  resource URL plus every resolver-reported HTTP(S) or WebSocket destination, with cancellation,
  live revocation, and stale completion handling at the service boundary.
- 249fe8c: Integrate NAP-LINK with runtime-scoped interface and destination approvals, preserving canonical results and cancelling stale source work. Freeze trusted permission principals through shell source registration. Add live-source permission revocation handling, bounded replay protection, and a migration warning for host-only LINK openers. Unknown LINK actions are ignored and forbidden local/code schemes cannot be enabled by configuration.

  Authorize each resource URL and immediate HTTP(S) origin through shared runtime grants. Hold authorization through response body consumption, propagate request cancellation, retain bulk partial outcomes, and diagnose resolver-only compatibility use once per service instance.

### Patch Changes

- Updated dependencies [249fe8c]
- Updated dependencies [249fe8c]
- Updated dependencies [249fe8c]
  - @kehto/runtime@0.29.0

## 0.32.0

### Minor Changes

- 6eb1ea4: Hosts can now choose the ACL default policy with `aclDefaultPolicy: 'permissive' | 'restrictive'` on `RuntimeAdapter` and `ShellAdapter`. With `'restrictive'`, identities with no stored entry start with nothing granted. A policy set this way replaces the one stored in persisted ACL state on load, and stored entries are kept. Leaving it out keeps today's behaviour.
- 6eb1ea4: `ShellAdapter` now accepts `getFocusContext`, `onFirewallEvent` and `firewallPersistence`, and `adaptHooks` forwards them to the runtime firewall. A shell built on `createShellBridge` gets focus-scaled rate budgets, sees firewall flags and refusals, and can keep firewall config across reloads. `FirewallEvent` and `FirewallPersistence` are also exported from `@kehto/shell`. Hosts that set none of these see no change.
- 6eb1ea4: Hosts can now decide what happens to port traffic before dispatch. `ShellAdapter.filterNappletMessage(windowId, message)` returns `'dispatch'`, `'drop'` or `'defer'`, and `ShellBridge.releaseDeferred(windowId)` dispatches what was deferred, in arrival order. `shell.ready` skips the filter, because NAP-SHELL requires its first `shell.init` reply. A window holding more than `MAX_DEFERRED_MESSAGES` is revoked with the new `deferred-overflow` reason, so exhaustive switches on `NappletRevocationReason` need one more case. Hosts without a filter see no change.

### Patch Changes

- Updated dependencies [6eb1ea4]
- Updated dependencies [6eb1ea4]
  - @kehto/runtime@0.28.0

## 0.31.0

### Minor Changes

- 66beed4: Track NAP-LLM (napplet/naps PR #134 at `5e93bdfce0e84c0de728234cb7b3feed498f8635`) end to end. This is a breaking host API on the 0.x draft contract, with no compatibility path for the removed shapes.

  - Tool calls and results, `thinking` parts, `maxTokens`, `temperature`, `tools`, `toolChoice`, `Model.tools`, `Model.toolChoiceModes`, `Requirements.tools` and extended `Usage` are supported. Kehto validates and relays tool calls and never executes one.
  - `Generation.text` is replaced by `Generation.content` parts and text-only deltas by `start`/`delta`/`end` block events. The shell prelude forwards the full structured delta, and only for the next sequence with valid fields.
  - `@kehto/services`: `LlmConnection` gains required `tools` and `toolChoiceModes`; `LlmGenerateHooks.onDelta` and the `createHttpLlmProvider` callback take a block event while the service assigns `sequence` and `requestId`; `llm-types` re-exports the packaged `@napplet/nap/llm/types`. Provider endpoints accept `requiresOpaqueReasoning` (Gemini 3+ defaults it on), and the dialects map tools, reasoning and usage extras.
  - `@kehto/paja`: connections can opt into tool calling (rows saved earlier load as tools off under the same storage key), consent discloses tool definitions and tool results, and a dialect restriction answers `unsupported` before any prompt.
  - Host packages now build on `@napplet/core` 0.38.0 and `@napplet/nap` 0.37.0; `@kehto/services`, `@kehto/paja` and `@kehto/cli` (through its Paja dependency) require them.

### Patch Changes

- Updated dependencies [66beed4]
  - @kehto/acl@0.20.3
  - @kehto/runtime@0.27.3

## 0.30.0

### Minor Changes

- 4d8a569: Add an experimental, opt-in lock that prevents a napplet from creating a nested
  browsing context (iframe/frame/object/embed/portal/fencedframe). Off by default,
  so downstream hosts are not forced into its opinions.

  Establishes a Kehto **experimental namespace** convention (see
  `docs/policies/EXPERIMENTAL.md`): opinionated host policies that are off by
  default, namespaced under an `experimental` options object, unstable (may change
  without a major bump), and distinct from the NAP `x-` extensions (which are
  experimental protocol domains). `NappletExperimentalOptions.nestedContextLock`
  is its first member.

  When a host sets `experimental: { nestedContextLock: true }` (on
  `prepareNappletSrcdoc` / `NappletSrcdocOptions`, or the Paja host config):

  - The verified napplet srcdoc CSP carries
    `require-trusted-types-for 'script'; trusted-types default`, and the prelude
    registers the single admitted `default` Trusted Types policy before any napplet
    script. It passes canonical HTML through and rejects any string carrying a
    frame tag, closing `innerHTML`, `DOMParser`, `document.write` and the other
    string sinks.
  - The prelude pins `Document.prototype.createElement` / `createElementNS` and
    `DOMImplementation.createDocument`, non-configurable, to reject frame tag
    names — the only element factories on the platform.
  - The new `assertNappletHasNoFrame` / `nappletMarkupHasFrame` reject a napplet
    whose own static markup declares a frame; `@kehto/paja` runs that scan on the
    verified runtime-pointer path, fail-closed.

  The lock is opinionated: it requires Trusted Types in the napplet CSP (so it is
  incompatible with frameworks that register their own Trusted Types policy, e.g.
  Angular) and a string sink carrying a literal frame-tag token is rejected even
  in text or an attribute. Canonical string-sink use is unaffected (the default
  policy passes non-frame HTML through). The contract change is tracked as
  `NIP5D_TRUSTED_TYPES_REQUIRED` in docs/compatibility.md and applies only to hosts
  that opt in. The new `nappletMarkupHasFrame` / `assertNappletHasNoFrame` exports
  and the `experimental` option are always available; nothing changes for existing
  hosts that do not set the flag.

## 0.29.0

### Minor Changes

- e1e2b64: Lock napplet frames to their verified `srcdoc`. NIP-5D's replacement evidence (a second `load` or `napplet.hello`, the port closing) cannot see a napplet that navigates its frame before its own first `load`: only the replacement fires `load`, and browsers fire no MessagePort `close` event, so a `data:` or `blob:` document with script could run in the frame. `@kehto/shell` exports `NAPPLET_FRAME_POLICY` (`frame-src 'none'`), `renderNappletFramePolicyMeta()` and `hasNappletFramePolicy()`, and `ShellBridge.observeFrame` warns once when the host page lacks the policy. Browsers check every navigation of a child frame against the embedding page's `frame-src`, including one the frame starts itself, while an unfetched `srcdoc` still loads. The Paja host page now carries the policy, and Paja refuses to load a napplet on a host page without it.

## 0.28.1

### Patch Changes

- bbcb9da: Remove the whole WebRTC constructor surface from the napplet realm, not just
  `RTCPeerConnection`. The injected prelude now sweeps every global whose name
  starts with `RTC` (`RTCDataChannel`, `RTCSessionDescription`, `RTCIceCandidate`,
  `RTCRtp*`, …) plus the legacy `webkit`/`moz`-prefixed aliases, each as a pinned,
  non-writable `undefined`, before any napplet script runs. None has a
  napplet-realm use: NAP-WEBRTC is mediated in the shell realm.

## 0.28.0

### Minor Changes

- 9add95b: Neuter direct WebRTC egress in the injected napplet realm. No CSP directive
  covers WebRTC, so an opaque-origin napplet could open an `RTCPeerConnection`
  data channel and exfiltrate past `connect-src 'none'` (napplet/evil finding #1;
  Delta Chat's webxdc write-up). The prelude now removes `RTCPeerConnection` and
  `webkitRTCPeerConnection` from the napplet realm before any napplet script runs,
  as a non-writable, non-configurable `undefined`, so feature detection sees the
  capability as absent and degrades.

  NAP-WEBRTC is unaffected: its `RTCPeerConnection` runs in the shell realm, and
  napplets reach it only through the mediated `window.napplet.webrtc` domain. This
  does not reach un-CSP'd `srcdoc` grandchild frames, which share the Chromium
  per-process connection pool with the shell and are tracked as a bounded gap in
  docs/policies/NIP-5D-CONFORMANCE.md ("Direct WebRTC egress"). `@kehto/paja`
  inherits the hardened prelude through its `@kehto/shell` dependency.

## 0.27.0

### Minor Changes

- 902c1d0: Follow NIP-5D port-bound identity
  ([nostr-protocol/nips#2303](https://github.com/nostr-protocol/nips/pull/2303) at
  `51ef0cd`, packaged by napplet/web#302). This is a security fix: a `Window`
  survives same-frame navigation, so a napplet could previously replace itself
  with unverified content that kept its identity and grants.

  - `@kehto/shell`: the injected prelude opens a `MessageChannel` before napplet
    scripts run and hands one port to the shell in a single window-level
    `napplet.hello`. All NAP traffic then uses that port. `ShellBridge` binds the
    registered identity to the port, answers only over it, and revokes the
    binding, sessions and grants on a second hello, any other window-level
    message, an invalid hello, a second load (`observeFrame`) or the port closing.
    New APIs: `NAPPLET_HELLO`, `ShellBridge.observeFrame`, `ShellBridge.revokeNapplet`,
    `ShellAdapter.onNappletRevoked`, `ShellAdapter.onNappletMessage`,
    `originRegistry.bindPort` / `getPort` / `postToNapplet` / `getNappletTarget` /
    `isSpent`, and the `NappletRevocation`, `NappletRevocationReason` and
    `NappletMessageTarget` types.
    **Breaking:** window-level NAP envelopes are no longer processed and revoke
    the frame. `originRegistry.register` throws for a `Window` that already handed
    over its port, so create a fresh iframe for every navigation.
    `ProxyOriginRegistry` now requires `postToNapplet` instead of `getIframeWindow`,
    and `RelayPoolHooks.openScopedRelay` receives a `NappletMessageTarget` instead
    of a `Window`. Napplets on a Kehto host must not import `@napplet/shim`
    alongside the injected namespace, because it sends a second hello.
  - `@kehto/paja`: creates a fresh iframe for every navigation, watches for second
    loads, and removes or replaces revoked frames (logged as
    `paja.napplet.revoked`). It logs port traffic in both directions and tracks
    readiness from the port. Intent delivery and scoped relay traffic use the bound
    port. The signed intent launcher's two host messages are handled outside the
    bridge, and only while its port is bound.

### Patch Changes

- Updated dependencies [902c1d0]
  - @kehto/acl@0.20.2
  - @kehto/runtime@0.27.2

## 0.26.1

### Patch Changes

- f5c3ee8: Widen the `@napplet/*` peer ranges so the `llm` domain installs without peer conflicts: `@napplet/core` now accepts `>=0.32.0 <0.37.0` and `@napplet/nap` accepts `>=0.32.0 <0.36.0`. The `llm` subpath first ships in `@napplet/nap@0.35.0`, and `@napplet/nap@0.35.1` requires `@napplet/core@^0.36.0`. The old `<0.35.0` cap made npm fail with ERESOLVE and made pnpm print unmet-peer warnings (kehto/web#364).
- Updated dependencies [f5c3ee8]
  - @kehto/acl@0.20.1
  - @kehto/runtime@0.27.1

## 0.26.0

### Minor Changes

- fcb5bc9: Advertise the NAP-LLM `llm` domain (napplet/naps PR #134 at `3e10939`) when a host registers an `llm` service and inject `window.napplet.llm` (`select`, `describe`, `generate` with `requestId`, `signal` and `onDelta`, `cancel`) with typed `{ code, message }` failures. Adds `ShellAdapter.llm` (`isAvailable`, optional `isConfigured`) and `getShellDomainState(hooks, domain)` returning `supported`, `unconfigured` or `disabled` for host UIs.

### Patch Changes

- Updated dependencies [fcb5bc9]
- Updated dependencies [fcb5bc9]
  - @kehto/acl@0.20.0
  - @kehto/runtime@0.27.0

## 0.25.0

### Minor Changes

- a1a50d7: Implement NAP-MEDIA shell-owned audio/video and live MP3/AAC radio through host resource policy,
  with a shared player in Paja and the playground. Bind sessions to their endpoint,
  validate controls, retire output on destruction or revoked access, and retain
  terminal notifications in the protected injected API. Add canonical command-object
  callbacks and command/onEnded operations; retain warned legacy sendCommand and
  two-argument callbacks. Unary legacy callbacks must migrate to command objects.
  Use a playable one-second silent PCM clip when priming browser OS media controls.

### Patch Changes

- Updated dependencies [a1a50d7]
  - @kehto/runtime@0.26.1

## 0.24.5

### Patch Changes

- a1b3668: Generate UUID v4 identifiers with `crypto.getRandomValues` when a browser omits
  `crypto.randomUUID`, including non-localhost HTTP origins. Apply the same helper
  to event injection, cache queries, and source-session registration. Preserve the
  native method when available and fail explicitly if secure randomness is absent.

## 0.24.4

### Patch Changes

- 5ac5fb8: Report browser ACL persistence failures to runtime callers so a failed save or
  clear returns `false` instead of appearing durable.

## 0.24.3

### Patch Changes

- Updated dependencies [5c3234e]
- Updated dependencies [960baba]
- Updated dependencies [ba9125b]
  - @kehto/runtime@0.26.0

## 0.24.2

### Patch Changes

- fb6cb14: Discard a retired source's cached environment even when its runtime session was explicitly unregistered. A replacement registration uses its supplied snapshot or current host defaults, so old private domains and services cannot leak into its shell.init or dispatch policy.
- Updated dependencies [4176e5f]
  - @kehto/runtime@0.25.2

## 0.24.1

### Patch Changes

- Updated dependencies [47a34e3]
  - @kehto/runtime@0.25.0

## 0.24.0

### Minor Changes

- b89015f: Add host-owned NAP-GAMEPAD snapshots and browser focus/visibility hooks, deny native controller paths in Paja/playground frames, and expose the cached injected API. Bind trusted iframe sessions independently of optional SHELL readiness. Preserve the empty handshake-domain compatibility export and report unavailable native readers using the proposed NAP reasons. The optional native Gamepad API replacement awaits clarification of NIP-5D's namespace-only injection restriction. Publish CLI 0.5.5 before the coordinated napplet CLI release selects it as the private Paja runner.

  Accept both the maintained core/NAP 0.32 baseline and the coordinated 0.34 GAMEPAD package set. Existing package API behavior remains covered against both versions.

### Patch Changes

- Updated dependencies [b89015f]
  - @kehto/runtime@0.24.1
  - @kehto/acl@0.19.1

## 0.23.0

### Minor Changes

- b462787: Add NAP-INTENT link creation, verified catalog dispatch, accepted-delivery lifecycle, and Paja review/launcher workflow.

## 0.22.0

### Minor Changes

- 066524c: Add shell-owned NIP-5D CSP construction and verified-srcdoc preparation with validated host overrides. Paja and the playground use the shared preparation path. Hosts can customize source lists and grant exact connection origins while the shell rejects broad JavaScript evaluation, wildcard connections, unsupported meta directives, and policies that disable the mandatory bootstrap.

  Paja runtime configuration accepts CSP overrides. Its compatibility CSP helper now rejects invalid origin grants, and generated meta policies omit ineffective frame-ancestors and unsupported prefetch-src directives. Set frame-ancestors on the host HTTP response when required.

## 0.21.3

### Patch Changes

- 62f1c6d: Resolve current NIP-5D single-artifact manifests while preserving legacy aggregate events through an isolated compatibility adapter. Normalize required and optional domains and independent intent advertisements without granting capabilities. Verify both formats before cache writes and iframe execution. Paja checks required domains before rendering and the shell accepts verified root/snapshot identities with an empty d-tag. Existing aggregateHash fields retain their names and carry the current artifact hash or original legacy aggregate.

  Intent catalog role maps also accept valid role names that coincide with JavaScript object prototype properties.

  Host intent catalogs check target intent availability and exclude nameless root/snapshot artifacts from dTag-based routing without preventing ordinary frame loading.

  Deliver intents through one intent.deliver envelope in Paja and playground, with a protected buffered onDelivery binding. Preserve legacy INC consumers through a local adapter that warns once per iframe, and track its removal criteria and regression coverage.

## 0.21.2

### Patch Changes

- Updated dependencies [b16d64a]
  - @kehto/runtime@0.24.0

## 0.21.1

### Patch Changes

- 872db9d: Keep resource byte requests pending until the runtime returns a terminal result
  or error instead of applying the namespace's ordinary request deadline. Callers
  can cancel pending transfers with the canonical `AbortSignal` option.

## 0.21.0

### Minor Changes

- 3231957: Adopt the NAP-RESOURCE Blossom server-hint contract across the injected shell API, reference service, and Paja runtime. Single requests now carry optional advisory servers, bulk requests use per-resource request objects, and Paja validates, caps, and tries accepted hints before host defaults.

### Patch Changes

- Updated dependencies [3231957]
  - @kehto/runtime@0.23.0
  - @kehto/acl@0.19.0

## 0.20.1

### Patch Changes

- c8264c6: Forward optional signer caller context through the policy-neutral runtime and
  shell hooks. Add Paja's signer-, napplet-, and target-scoped remembered signing
  choices: one event, one event kind, or warned napplet trust, with explicit
  revocation. Relay publication and host-internal signing confirmations remain
  independent.
- Updated dependencies [c8264c6]
  - @kehto/runtime@0.22.1

## 0.20.0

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
  - @kehto/runtime@0.22.0

## 0.19.2

### Patch Changes

- Updated dependencies [a8cc3cf]
  - @kehto/runtime@0.21.0

## 0.19.1

### Patch Changes

- 8e0dabc: Preserve opaque INC subscription topics containing query or fragment characters.
- 9d70803: Fix INC delivery retention and revocation cleanup, align INTENT resolution with the canonical contract, and reject invalid NIP-5D manifest identities.
- Updated dependencies [9d70803]
  - @kehto/runtime@0.20.1

## 0.19.0

### Minor Changes

- 9390eca: Move the public Kehto compatibility line to the current Napplet packages and
  align the host implementation with the merged NAP-INC and NAP-INTENT contracts.

### Patch Changes

- Updated dependencies [9390eca]
  - @kehto/acl@0.17.0
  - @kehto/runtime@0.20.0

## 0.18.0

### Minor Changes

- 7712950: Expose the replacement-safe injected INC binding defined by draft NAP-INC PR #89 (`4593ce9e301ce098fd3dad64206fcd6f144fa7af`), web projection PR #90 (`896c32c92deee68dc4d10fc1132b62df20cccb6f`), and symmetric-channel PR #92 (`c5cd06f7be6d4690b303949abb26e87ff62f4729`), including canonical convention handling and symmetric channel APIs. The shared helper is reusable by Phase 104, but this release does not add NAP-INTENT lifecycle behavior or published Napplet package adoption.
- a1fa730: Protect readonly identity/theme bindings and deliver automatic changes only to live authenticated recipients with the matching frozen domain and current read capability, following NAP-IDENTITY/NAP-THEME web draft `896c32c92deee68dc4d10fc1132b62df20cccb6f`.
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
- Updated dependencies [7712950]
- Updated dependencies [a1fa730]
- Updated dependencies [a1fa730]
- Updated dependencies [d8a57e2]
  - @kehto/acl@0.16.0
  - @kehto/runtime@0.19.0

## 0.17.2

### Patch Changes

- fd5faac: Inject mandatory NAP-SHELL across hosted iframe paths, complete its local handshake API, and require Paja readiness to come from `shell.ready`.

## 0.17.1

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
  - @kehto/runtime@0.18.5

## 0.17.0

### Minor Changes

- a6a0821: Align NAP-KEYS forwarding and action bindings with the active `napplet/naps` draft: `keys.forward` remains napplet-to-shell only, bound keys are delivered through `keys.bindings` for local suppression, registration errors use `keys.registerAction.result`, reserved/default bindings are left unbound, and the non-conforming shell host-keydown forwarder export is removed.

### Patch Changes

- Updated dependencies [a6a0821]
  - @kehto/runtime@0.18.4

## 0.16.8

### Patch Changes

- 3d14dd7: Improve JSR package scoring metadata by adding entrypoint module docs, public API docs, and explicit public export types without changing runtime behavior.
- Updated dependencies [3d14dd7]
  - @kehto/acl@0.15.5

## 0.16.7

### Patch Changes

- 3c0dcc8: Install NAP-KEYS smart forwarding in the host-injected `window.napplet.keys` prelude so focused sandboxed iframes forward ordinary keydowns without bundling a napplet-side shim.

## 0.16.6

### Patch Changes

- 0905596: Expose `keys.forward()` from the host-injected NIP-5D prelude so focused napplet iframes can forward keyboard events to the shell through NAP-KEYS.

## 0.16.5

### Patch Changes

- 6eb3b03: Inject callable NIP-5D domain objects in the napplet namespace prelude instead of empty availability objects.

## 0.16.4

### Patch Changes

- 0dbdfe2: Raise the supported `@napplet/core` and `@napplet/nap` peer range through the
  published `0.27.x` line and refresh local demo/fixture napplet package pins.
- Updated dependencies [0dbdfe2]
  - @kehto/acl@0.15.4
  - @kehto/runtime@0.18.2

## 0.16.3

### Patch Changes

- 89f4c11: Express peer and development dependency upper bounds with inclusive maximum ranges for clearer supported-version metadata, including the current Napplet 0.26 line.
- Updated dependencies [89f4c11]
  - @kehto/acl@0.15.2
  - @kehto/runtime@0.18.1

## 0.16.2

### Patch Changes

- Updated dependencies [8aa2123]
  - @kehto/runtime@0.18.0

## 0.16.1

### Patch Changes

- Accept the released NAP-COUNT-capable `@napplet/core` and `@napplet/nap`
  `0.25.x` line in published package metadata.

  The NAP-COUNT implementation was versioned before the matching napplet package
  release landed, so this patch updates peer/dev ranges and local package graph
  guards without changing Kehto runtime behavior.

- Updated dependencies
  - @kehto/acl@0.15.1
  - @kehto/runtime@0.17.1

## 0.16.0

### Minor Changes

- 7293d4d: Add NAP-COUNT support for the draft `count.query` domain.

  Kehto now routes `count.query` through a registered runtime count service,
  advertises `window.napplet.count` only when that service is wired, exposes a
  reference `createCountService()` helper, and lets Paja answer exact counts from
  its memory relay fixture store without returning event payloads.

### Patch Changes

- Updated dependencies [7293d4d]
  - @kehto/acl@0.15.0
  - @kehto/runtime@0.17.0

## 0.15.2

### Patch Changes

- 91a2c01: Accept `@napplet/core` and `@napplet/nap` 0.24.x peer dependencies across compatible Kehto packages.
- Updated dependencies [91a2c01]
  - @kehto/acl@0.14.2
  - @kehto/runtime@0.16.1

## 0.15.1

### Patch Changes

- 5415c74: Add NAP-RESOURCE `resource.info` support so shells can expose advisory resource schemes and coarse policy limits before napplets call `resource.bytes` or `resource.bytesMany`.
- Updated dependencies [5415c74]
- Updated dependencies [8b6f89e]
  - @kehto/acl@0.14.1

## 0.15.0

### Minor Changes

- cd6e971: Add runtime-owned NAP-DM service support with ACL capability mapping, shell capability advertisement, and NIP-17/NDR/Cordn service adapters.

### Patch Changes

- a07f3cd: Add a NIP-5D injected-domain namespace prelude helper for srcdoc hosts and
  align napplet package peer ranges with the inject-compatible release line.
- Updated dependencies [cd6e971]
- Updated dependencies [a07f3cd]
  - @kehto/acl@0.14.0
  - @kehto/runtime@0.16.0

## 0.14.3

### Patch Changes

- bba7941: Resend `shell.init` when a reloaded iframe reuses the same logical `windowId`.

## 0.14.2

### Patch Changes

- Updated dependencies [4ab6f12]
  - @kehto/runtime@0.15.0

## 0.14.1

### Patch Changes

- 2dfdebb: Align Napplet dependency ranges with the `resource.bytesMany` package release.
- Updated dependencies [2dfdebb]
  - @kehto/acl@0.13.1
  - @kehto/runtime@0.14.1

## 0.14.0

### Minor Changes

- e1030d8: Add draft NAP-RESOURCE `resource.bytesMany` support. The resource service now accepts bulk byte requests, returns ordered per-URL result items, keeps per-URL failures local, and emits current `id`/`blob`/`mime` fields while preserving legacy single-fetch compatibility fields.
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
- Updated dependencies [7dbbdf8]
- Updated dependencies [7c7b019]
- Updated dependencies [4e0f4b9]
- Updated dependencies [4fd5e37]
- Updated dependencies [e1030d8]
- Updated dependencies [b37337b]
- Updated dependencies [272277a]
- Updated dependencies [cacab69]
  - @kehto/runtime@0.14.0
  - @kehto/acl@0.13.0

## 0.13.0

### Minor Changes

- 07a4733: Add an optional shell capability advertisement filter so development hosts can simulate constrained NAP domain surfaces while keeping the production shell-ready path.

## 0.12.0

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

- fa2b242: Add an optional `ShellAdapter.onUnroutedMessage` observability hook.

  `ShellBridge.handleMessage` previously dropped any inbound postMessage it could not
  route to a registered napplet window **silently** — no signal when a message arrived
  from a window with no `MessageEvent.source`, or from a source `Window` absent from
  `originRegistry`. That silence is what made the FEED-02 / hyprgate#21 class of bug
  ("a napplet's `outbox.subscribe` never reaches the runtime") hard to diagnose.

  Hosts can now pass `onUnroutedMessage(info)` to observe these drops. `info` is the new
  exported `UnroutedMessageInfo` (`{ type?: string; origin: string; reason: 'no-source-window' | 'unregistered-window' }`).
  The hook is observe-only (routing behavior is unchanged — the message is still dropped),
  optional (no behavior change for hosts that don't set it), adds no console output of its
  own, and swallows host-hook errors so observability can never break message handling.

### Patch Changes

- Updated dependencies [8ecfdd1]
- Updated dependencies [3a4d2cd]
- Updated dependencies [8ca8fc1]
- Updated dependencies [8c7a39f]
  - @kehto/runtime@0.13.0
  - @kehto/acl@0.12.0

## 0.11.2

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
  - @kehto/runtime@0.12.1

## 0.11.1

### Patch Changes

- Updated dependencies [ac0bf74]
  - @kehto/runtime@0.12.0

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

- d37ef25: feat(shell): emit conformant NAP-SHELL `capabilities.{domains,protocols}` superset

  `shell.init` now carries the conformant NAP-SHELL capability shape alongside the
  legacy fields:

  ```
  capabilities: {
    domains: string[],                      // bare NAP domain names
    protocols: Record<string, string[]>,    // e.g. { inc: ['NAP-01'..'NAP-06'] }
    naps, naps, sandbox                      // legacy back-compat (TERM-05)
  }
  ```

  This is the shape the released `@napplet/shim@0.13` reads to answer
  `supports(domain)` and `supports(domain, 'NAP-N')` — validated against the real
  0.13 shim's resolution logic. `domains`/`protocols` are emitted as a **superset
  alongside** the legacy `naps`/`naps`/`sandbox` fields so the installed 0.5.0
  playground shim keeps working (dual-emit; removal tracked as CLEANUP-01). Host
  apps that extended the `sandbox` array see those `perm:`-prefixed entries folded
  into `domains` (the 0.13 shim has no separate permission namespace), preserving
  the default-empty sandbox behavior.

  **Migration for consumers:** none required — the capability object is a superset
  and every previously-emitted field is retained. Hosts on `@napplet/shim@0.13`
  gain conformant `supports(domain, protocol?)` answers; hosts on older shims read
  the unchanged legacy fields.

### Patch Changes

- de0bdc3: fix(shell): NAP-SHELL handshake correctness (shell.init exactly-once + class number|null)

  Two surgical conformance corrections to the `shell.init` / `shell.ready`
  handshake, both isolated to the shell-side `shell.init` build path in
  `shell-ready.ts`:

  - **SHELL-01 (gap G1) — `shell.init` exactly-once.** `handleShellReady`
    previously posted `shell.init` on every `shell.ready`, so a duplicate
    `shell.ready` from the same window resent `shell.init` (a NAP-SHELL MUST
    violation). A per-`windowId` `initSent` guard now makes a duplicate
    `shell.ready` idempotent: no resend, no duplicate session.

  - **SHELL-02 (gap G2) — `class` wire type.** The `class` field in the
    `shell.init` wire payload is now `number | null` (an opaque integer posture
    code, or `null` for the permissive default), per the NAP-SHELL contract,
    instead of the internal string label. A wire-only `classToWireCode` mapping
    (`'class-1' -> 1`, `'class-2' -> 2`, `null -> null`) is applied solely at the
    `shell.init` build site.

  The internal `NappletClass` label type and all `enforce.ts` / ACL class logic
  are unchanged — enforcement still keys on the internal label stored on the
  session entry. The `{naps, naps, sandbox}` capability shape and the naps+naps
  dual-emit are untouched. This is a conformance correction of a wire value no
  released shim relied on (installed shim 0.5.0 stores `class` opaquely; no test
  asserted a string class on the wire), hence `patch`.

- Updated dependencies [d37ef25]
  - @kehto/acl@0.11.0
  - @kehto/runtime@0.11.0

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
  - @kehto/runtime@0.10.0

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

### Patch Changes

- Updated dependencies [50a3241]
- Updated dependencies [f5148a3]
  - @kehto/acl@0.9.0
  - @kehto/runtime@0.9.0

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
  - @kehto/runtime@0.8.0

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
  - @kehto/runtime@0.7.0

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
  - @kehto/runtime@0.6.0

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
  - @kehto/runtime@0.5.0

## 0.4.0

### Minor Changes

- Release the published NAP-MEDIA and NAP-IDENTITY alignment against `@napplet/nap@0.5.0`.

  The runtime package set now consumes the published NAP helper graph, carries owner-aware media session create/result shapes, validates shell-owned media source requests before returning the current unsupported-owner response, and exposes the identity snapshot-plus-`identity.changed` flow without requiring napplet polling.

### Patch Changes

- Updated dependencies
  - @kehto/acl@0.4.0
  - @kehto/runtime@0.4.0

## 0.3.1

### Patch Changes

- Align published package peers and source imports with `@napplet/nap@0.5.0`, the June 12 NAP helper release that carries the NAP-MEDIA and NAP-IDENTITY changes.
- Updated dependencies
  - @kehto/acl@0.3.1
  - @kehto/runtime@0.3.1

## 0.3.0

### Minor Changes

- 4c3a3eb: Breaking: `ShellAdapter.onNip5dIframeCreate` return type now includes a required `class: NappletClass` field.

  The hook is the canonical synchronous class-posture resolution point for NAP-CLASS (CLASS-01 / Phase 38). Host apps implementing this hook MUST update their return shape to include `class` (value may be `null` for the permissive default). The full new shape is:

      { dTag: string; aggregateHash: string; class: NappletClass } | null

  where `NappletClass = string | null`.

  This is a minor bump (not patch) because the public hook contract expanded in a backwards-incompatible way — host apps must update. The change is coordinated in parallel with downstream consumers (hyprgate primary); no dedicated coordination phase is required.

  See `packages/shell/src/types/provisional-class.ts` for the `NappletClass` type. Class tokens (`'class-1'`, `'class-2'`, etc.) are NAP-defined; kehto does not prescribe a taxonomy.

  The resolved class flows through `SessionEntry.class` and is carried inline in the `shell.init` envelope (NO async `class.assigned` envelope — synchronous resolution is the C-01 pre-assignment race fix).

- 6b01607: NAP-CONNECT (v1.7 Phase 39): new `connectStore` singleton and `ShellBridge.connectStore` public surface.

  The store persists per-napplet connect grants keyed on `(dTag, aggregateHash)` under localStorage key `napplet:connect`. Surface: `grant`, `revoke`, `check`, `getOrigins`, `getAllGrants`, `persist`, `load`, `clear`.

  The composite key enforces CONNECT-06: a napplet rebuild with a new aggregate hash cannot inherit prior grants silently — the new hash has no entry, `check()` returns `false`.

  Additionally exports `ConnectGrant`, `ConnectGrantKey`, `ConnectConsentRequest`, and `ConsentResult` types from `./types/provisional-connect.ts` (provisional — swap to `@napplet/nap/connect` when upstream publishes at `^0.3.0`).

  Minor bump: additive public API. No breaking changes.

- **Fix #14** — `handleStorageNap` now returns storage errors as the canonical `storage.<action>.result` envelope with an `error` field, instead of a non-canonical `storage.<action>.error` type. The `@napplet/nap/storage` protocol defines no `*.error` message, so conformant shims silently dropped the old envelope and napplets hung until their request timeout. Clean break: the `storage.*.error` envelope is removed entirely (no backwards-compat).

  **Fix #15** — NIP-5D source-identity napplets are now registered into `runtime.sessionRegistry` during the `shell.ready` handshake. Previously `originRegistry` identity was never bridged into the runtime registry, so `getEntryByWindowId` always returned `undefined` and every storage (and other `sessionRegistry`-keyed) operation failed with `not registered`. The `shell.ready` handler resolves identity from the `onNip5dIframeCreate` hook (preferred) or `originRegistry.getIdentity` (fallback) and registers a source-identity `SessionEntry` (`provenance: 'nip-5d'`, `pubkey: ''`); it skips registration cleanly when neither source yields identity.

- 55cb07f: **RENAME-HARD-01/02 (v1.10 Phase 50)** — remove the v1.8 soft-rename compatibility branch from `ShellBridge.injectEvent()`.

  `bridge.injectEvent('identity:changed', payload)` now forwards exactly one `identity:changed` event. The deprecated `auth:identity-changed` topic no longer fans out to the canonical topic; if callers still pass it, the bridge forwards that literal topic once like any other custom event topic.

  Host integrations should emit and subscribe to `identity:changed`. The compatibility window announced in the v1.8 changeset is closed in v1.10.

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

- 8890904: Phase 45/46 (DECRYPT-02/07/09/10 + E2E-28 / v1.8): playground shell host wires the identity service with event verification and a deterministic demo decrypt bridge, exposes fixture/call-count hooks for the decrypt demo, and persists/displays the `identity:decrypt` ACL capability. The bridge is fixture-only; downstream shells should inject their own key or backend implementation.
- b7032ab: Phase 44 (DEP-01..06 / v1.8): bump `@napplet/core` and `@napplet/nap` peer deps `^0.2.1` → `^0.3.0`. Internal file paths renamed: `packages/shell/src/types/provisional-{class,connect,resource}.ts` → `internal-{class,connect,resource}.ts`. Per PROJECT.md Decisions #31 + #32, the three files are kehto-internal shell-side models, not staging-ground duplicates of upstream `@napplet/nap/{class,connect,resource}` — upstream's surfaces describe napplet-side accessor types (class/connect) or diverging wire shapes (resource: different field names + 5- vs 8-code error vocabularies). Public re-exports from `packages/shell/src/index.ts` keep the same names + shapes; no consumer break.
- 597dbdb: **RENAME-01 (v1.8 Phase 42)** — `SessionEntry.identitySource: 'auth' | 'source'` is renamed to `SessionEntry.provenance: 'nip-5d' | 'legacy-auth'` across both `@kehto/shell` and `@kehto/runtime`. The new field name and variant values name the actual provenance (canonical NIP-5D origin registration vs legacy AUTH handshake) instead of the obsolete `'auth'`/`'source'` shorthand.

  **Migration:** Downstream consumers reading `entry.identitySource === 'source'` must rewrite to `entry.provenance === 'nip-5d'`. Consumers reading `entry.identitySource === 'auth'` must rewrite to `entry.provenance === 'legacy-auth'`. The old field is hard-removed; no compatibility shim ships.

  RENAME-02 (the `'auth:identity-changed'` topic rename in this same milestone) ships as a soft-rename with dual-emit — see its changeset for that migration window.

  Pre-1.0 minor bump is breaking per kehto's convention. The v1.6 carryover note flagged this rename as low-risk because the field is internal-leaning and the test surface is the primary live producer in this repo. Additional consumers updated in the same pass: `apps/playground/src/shell-host.ts` and `tests/e2e/harness/harness.ts`.

- e3cc899: **RENAME-02 (v1.8 Phase 42)** — the shell-bridge `bridge.injectEvent` topic `'auth:identity-changed'` is renamed to `'identity:changed'` (matches NIP-5D `identity` NAP domain naming).

  **Soft-rename window.** For the v1.8 release, both `'auth:identity-changed'` and `'identity:changed'` trigger dual-emit so subscribers of either topic continue to receive events. Callers may pass either topic name — the wrapper always emits OLD first, then NEW, regardless of which input topic was supplied. Hard-removal of the legacy `'auth:identity-changed'` topic is scheduled for v1.9.

  **Migration.** Subscribers (host shells subscribing to shell-injected `inc.event` topics) should migrate to `'identity:changed'` before v1.9. After v1.9 the dual-emit branch is removed and `bridge.injectEvent('auth:identity-changed', …)` will forward the literal string — at which point any remaining subscribers of the old topic will silently stop receiving events. See PROJECT.md Known Tech Debt entry; the v1.9 deletion sweep can locate the branch by grepping for `remove this branch in v1.9` in `packages/shell/src/shell-bridge.ts`.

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
- Updated dependencies
- Updated dependencies [239fa70]
- Updated dependencies [d885328]
- Updated dependencies [93224cd]
- Updated dependencies [93224cd]
- Updated dependencies [8890904]
- Updated dependencies [8890904]
- Updated dependencies [b7032ab]
- Updated dependencies [b7032ab]
- Updated dependencies [597dbdb]
  - @kehto/acl@0.3.0
  - @kehto/runtime@0.3.0

## 0.2.0

### Minor Changes

- 226cdca: Canonical NIP-5D shell posture. `window.nostr` injection is removed — napplet iframes no longer see a host-provided `window.nostr` at any lifecycle point. Bare `shell.supports()` names continue to resolve NAP capabilities. Signing and NIP-44 encryption are shell-mediated exclusively via `relay.publish` / `relay.publishEncrypted` — napplets never receive raw signing keys or plaintext of encrypted payloads. New per-domain proxies (identity, keys, media, notify, storage) are available as optional composition seams for host-app interception. `keys-forwarder` module published for host-app DOM-event bridging. `ShellBridge.publishTheme()` added as a first-class broadcast API so host apps can push theme changes to every registered napplet.

  **Breaking changes:**

  - `window.nostr` injection REMOVED (reverses v1.1 SH-I02). Napplets relying on `window.nostr` must migrate to `nostr.publish(...)` / `nostr.publishEncrypted(...)` via the shell bridge.
  - Browser sandbox relaxations are not advertised through `shell.supports()`.
  - Signer-side shell exports removed (no `signEvent` / `nip04` / `nip44` surface).

  **Peer deps:**

  - @napplet/core bumped from >=0.1.0 to ^0.2.0
  - Added @napplet/nap-identity, @napplet/nap-inc, @napplet/nap-keys, @napplet/nap-media, @napplet/nap-notify, @napplet/nap-relay, @napplet/nap-storage, @napplet/nap-theme (all ^0.2.0)

### Patch Changes

- 41b12b9: v1.3 additive + bug-fix rollup — no protocol changes to `@kehto/shell`:

  - **publishTheme fan-out.** `originRegistry.getAllWindowIds()` is now the canonical enumeration for the `publishTheme()` broadcast so every loaded napplet (not only pubkey-bound sessions) receives `theme.changed` push events (Phase 20 fix).
  - **PendingUpdate type re-export.** `PendingUpdate` is now exported from the `@kehto/shell` package index, resolving a typedoc documentation-surface warning and providing host-app integrators a public type import path for `sessionRegistry.getPendingUpdate()` (Phase 22 Plan 22-02).
  - **Documentation surface.** Canonical v1.2 `packages/shell/README.md` with `@example` JSDoc coverage for every factory function (`createShellBridge`, per-domain proxies, `createKeysForwarder`); v1.2 anti-feature posture is framed descriptively (no host-injected 'nostr' object; shell-mediated signing via `relay.publish` / `relay.publishEncrypted`).

  Requirement IDs covered:

  - DEMO-02 (signer modal + NIP-46 connect flow via canonical identity + relay publishEncrypted)
  - NAP-08 (theme-switcher dispatches `publishTheme()` that other napplets observe)
  - E2E-07 (`theme-broadcast` spec green: theme-switcher → preferences propagation)
  - DOCS-01, DOCS-02 (typedoc + shell README)

  Additive only. No API renames. No breaking changes.

- Updated dependencies [226cdca]
- Updated dependencies [226cdca]
- Updated dependencies [97b7bc8]
- Updated dependencies [97b7bc8]
  - @kehto/acl@0.2.0
  - @kehto/runtime@0.2.0

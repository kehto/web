# @kehto/shell

## Relay approval boundary

The shell relay adapter executes approved destination snapshots through
`subscribeToRelays()` and `publishToRelays()`. Its selector is used only while
planning and never re-runs after approval.

Browser adapter over `@kehto/runtime` for document sessions and the
experimental [WASM projection](#wasm-projection).

`ShellAdapter.permissions` connects host approval adapters to runtime. Trusted
`OriginIdentity.permissionPrincipal` is carried into the source session; app
messages cannot override it. The reference LINK service uses this shared path.
See [scoped approvals](/firewall-approvals) for lifetimes, persistence, and
host migration status.

Before creating frames, call `installNappletFramePolicy(document)` on a
dedicated page or put `renderNappletFramePolicyMeta()` in its head and call
`assertNappletFramePolicy(document)`. Both paths enforce `frame-src 'none'`
for the whole document. Header-only deployments also need a matching meta
for Kehto's checks. Pass `hostDocument: frame.ownerDocument` to admission.
Missing policy yields `invalid`. `observeFrame` requires the actual iframe
and removes it on failure. Native WebRTC globals are disabled before handoff.
A failure stops parsing, while shell-mediated connections remain available.

The bridge exposes runtime admission through `bridge.runtime.permissions`.
`admitBrowserDocument` performs provisional registration, `admit`, CSP/namespace
preparation, and the final currentness check before a synchronous frame commit.
Paja's verified, local-file, and live development frames use this transaction
before scripts execute.

`createBrowserApprovalUi` presents the runtime prompt as a plain-language
question with the host's label for the napplet, every exact scope, and the
offered lifetimes with the narrowest preselected, so one click answers. The
full technical identity is one disclosure away. Network origins sharing one
mediated operation, such as an outbox plan's relays, are one "contact N
origins" row listing the exact origins (collapsed beyond `openOriginLimit`, default 5); each is still granted
on its own. It returns explicit allow,
deny, or cancel decisions; Deny has initial focus, and Escape, close, and abort
cancel. Its grant view is a tree of single-line rows (napplet, interface,
grant) with a status dot, a count or lifetime, and an icon button per row;
identity and the full scope appear on expand. A default allow writes no grant
(kehto/web#513), so rule-allowed access isn't listed; the deprecated counted
row only shows `rule:` grants an older runtime made. It and delegates single and group revoke, clear, and persistence
retry to the runtime. Given `rules`, it also renders an editor for the host's
default rules, offers to turn a prompt answer into a standing rule for that
napplet, and on a tightening rule change (anything but moving rules toward
allow) calls `RuntimePermissions.rulesChanged()` so live work admitted under
the old rules closes; its napplet list includes `RuntimePermissions.principals`.
`onAnswer(answer, userGesture)` reports each answer and whether a real click
made it, for hosts that run a gesture-gated browser action from that click. The UI
ships unstyled; add `BROWSER_APPROVAL_UI_STYLES` to a `<style>` element or
style the `kehto-approval-*` and `kehto-fw-*` classes yourself. Storage failures remain visible and
block new grants. A host retirement callback must remove live direct-network
frames when a relevant grant changes; the parent cannot meter direct iframe
traffic.

For collapsible grant-management panels, set `promptMount: document.body` on
`createBrowserApprovalUi` so a hidden panel cannot hide a modal and block the
page. Without `promptMount`, prompts share `mount`. `destroy()` removes both
surfaces and cancels outstanding prompts.

> **Alpha status:** Kehto is an early runtime toolkit for a draft NIP-5D
> protocol. Injected-domain behavior and NAP contracts are not final.

Browser source grants follow CSP scheme/port matching, including HTTP to HTTPS
upgrades; the approval UI discloses this when relevant. Mediated network scopes
continue to require exact canonical origins.

## Install

```bash
pnpm add @kehto/shell @kehto/runtime @kehto/acl @napplet/core @napplet/nap nostr-tools
```

## Manifest Facts

| Field | Value |
|-------|-------|
| Source | `packages/shell/package.json`, `packages/shell/src/index.ts` |
| Version | `0.40.0` |
| Runtime entry | `./dist/index.js` |
| Types entry | `./dist/index.d.ts` |
| Dependencies | `@kehto/acl`, `@kehto/runtime` |
| Side effects | `false` |

## Peer Dependencies

| Package | Range |
|---------|-------|
| `@napplet/core` | `>=0.32.0 <0.47.0` |
| `@napplet/nap` | `>=0.32.0 <0.46.0` |
| `nostr-tools` | `>=2.23.3 <=2.x` |

## Primary APIs

| Area | Exports |
|------|---------|
| Factory | `createShellBridge`, `ShellBridge`, `NAPPLET_HELLO` |
| Experimental WASM and local peers | `WasmMountOptions`, `WasmMount`, `HostPeerOptions`, `HostPeer`, `WasmVerification`, `PreparedWasm`, `WasmHostOptions`, `WasmStartOptions`, `WasmEndpoint`, `WasmManifest`, `WasmEnvelope` |
| Hooks | `adaptHooks`, `randomUUID`, `BrowserDeps`, `ShellAdapter`, `ShellCapabilities`, `UploadHooks`, `IntentHooks`, `LinkHooks`, `CommonHooks`, `ListsHooks`, `SerialHooks`, `BleHooks`, `WebrtcHooks`, `DmHooks`, `UnroutedMessageInfo`, `NappletRevocation`, `NappletRevocationReason`, `NappletMessageDecision`, `MAX_DEFERRED_MESSAGES`, `NappletMessageTarget` |
| Protocol and capability types | `NostrEvent`, `NostrFilter`, `NappletMessage`, `Capability`, `ALL_CAPABILITIES` |
| Shell init and bootstrap | `buildShellCapabilities`, `injectNappletNamespacePrelude`, `renderNappletNamespacePrelude`, `NappletNamespacePreludeOptions` |
| Verified documents and CSP | `prepareNappletSrcdoc`, `NappletSrcdocOptions`, `buildNappletCsp`, `renderNappletCspMeta`, `injectNappletCsp`, `NappletCspOptions`, `NappletCspDirectives`, `NappletCspDirective` |
| Embedding policy | `installNappletFramePolicy`, `assertNappletFramePolicy`, `hasNappletFramePolicy`, `renderNappletFramePolicyMeta`, `NAPPLET_FRAME_POLICY` |
| Browser admission and approval | `admitBrowserDocument`, `BrowserAdmissionRequest`, `BrowserAdmissionResult`, `BrowserAdmissionCommit`, `BrowserAdmissionOmission`, `BrowserLaunchMode`, `BrowserRemoteSource`, `createBrowserApprovalUi`, `BrowserApprovalUi`, `BrowserApprovalUiOptions`, `BrowserApprovalRules`, `BROWSER_APPROVAL_UI_STYLES` |
| Registries and caches | `sessionRegistry`, `nappKeyRegistry`, `originRegistry`, `manifestCache`, `audioManager`, `PendingUpdate`, `ManifestCacheEntry`, `AudioSource` |
| Enforcement re-exports | `FirewallEvent`, `FirewallPersistence`, `createEnforceGate`, `createNapEnforceGate`, `formatDenialReason`, `EnforceResult`, `EnforceConfig`, `NapEnforceConfig`, `IdentityResolver`, `AclChecker`, `NapMessage` |
| Proxies | `createIdentityProxy`, `createThemeProxy`, `createKeysProxy`, `createMediaProxy`, `createNotifyProxy` |
| Shell-owned internal models | resource request/result/error types |
| Topics | `TOPICS`, `TopicKey`, `TopicValue` |

## Scope Boundaries

- Implements NIP-5D port-bound identity ([nips#2303 at `51ef0cd`](https://github.com/nostr-protocol/nips/blob/51ef0cd33a5694784306f3260d90b1872545fdee/5D.md)): the prelude sends one window-level `napplet.hello` with a private `MessagePort`; the bridge binds the registered identity to that port, sends NAP only over it (`originRegistry.postToNapplet`), and revokes on a second hello, any other window-level message, an invalid hello, a second load (`ShellBridge.observeFrame`) or the port closing. Hosts remove revoked frames in `ShellAdapter.onNappletRevoked`, observe port traffic with `onNappletMessage`, and create a fresh iframe per navigation; `originRegistry.register()` refuses a spent `Window`. See `NIP5D_WINDOW_TRANSPORT_RETIRED` in the [compatibility register](https://github.com/kehto/web/blob/main/docs/compatibility.md).
- Lets a host decide what happens to port traffic with `ShellAdapter.filterNappletMessage` (`'dispatch' | 'drop' | 'defer'`) and `ShellBridge.releaseDeferred`. `shell.ready` skips the filter, deferred envelopes keep their order and meet approvals and budgets at release rather than arrival, and a window holding more than `MAX_DEFERRED_MESSAGES` is revoked with `deferred-overflow`. NAP docs don't define a request a host holds or drops, so a dropped request gets no reply. Checked against NAP-SHELL at `napplet/naps@43cb3a4`.
- Owns browser integration: `window`, `postMessage`, iframe session identity, verified document preparation, shell capabilities, origin/session registries, and browser-specific adapters.
- Forwards an asynchronous `RelayPoolLike.publish()` promise through its
  runtime adapter so `relay.publish.result` reflects transport settlement.
- Forwards the originating runtime window to `AuthHooks.getSigner(windowId?)`
  when available. The optional context lets a host implement caller-aware
  signer consent without making that policy part of Kehto's shell adapter.
- Preserves an asynchronous `RelayPoolHooks.publishToScopedRelay()` result so
  scoped publication does not report success before transport acceptance.
- Provides `prepareNappletSrcdoc()` outside verified bytes and exposes only host-selected domains before authored scripts. Optional SHELL provides environment information; source-bound routing does not depend on readiness. See [NAP-SHELL](https://github.com/napplet/naps/blob/master/naps/NAP-SHELL.md).
- Its injected resource projection follows [NAP-RESOURCE at `ae5b9c6`](https://github.com/napplet/naps/blob/ae5b9c64ab8a4d8909f288829a01e99d6bd713bc/naps/NAP-RESOURCE.md): wire requests carry `id` plus `url` or ordered `urls`. Responses carry canonical padded base64; the web binding validates and converts it into `Blob` values. Legacy object payloads and noncanonical base64 are rejected. Blossom discovery hints belong in the URI or trusted resolver configuration, not a wire `servers` field.
- Forwards `ShellAdapter.aclDefaultPolicy` to the runtime, so a host can start unknown identities with nothing granted. With `permissions` set it's a ceiling approvals can't exceed.
- Advertises `count` in shell capabilities and the injected `window.napplet` namespace only when `ShellAdapter.services.count` is wired, so `shell.supports("count")` tracks an actual NAP-COUNT backend.
- Forwards optional `permissions.rateLimiter`, `permissions.promptRateLimiter`, `legacyFirewall`, `getFocusContext` and diagnostics without constructing temporal defaults. Hosts retain their limiter instance for configuration changes.
- Surfaces unroutable inbound messages via the optional `ShellAdapter.onUnroutedMessage` hook (`UnroutedMessageInfo`) — observe-only; the bridge still drops messages from unidentified or unregistered windows, but hosts can now log them instead of debugging a silent vanish.
- Advertises and injects `dm` or `fs` only when the matching runtime service is registered and host domain policy permits it.
- Treats `keys.forward` as napplet-to-shell only; shell-initiated key actions are emitted as `keys.action` through the keys proxy/runtime service path.
- Keeps identity/theme proxy delivery fail-closed. Hosts publish automatic changes only through `ShellBridge.publishIdentityChanged()` / `publishTheme()`, which filter by live session, granted domain, and current ACL. The session and its frozen grants exist from the window's first valid `napplet.hello`, so a napplet that only listens receives these pushes (and service broadcasts such as `theme.changed` from `@kehto/services`) without sending a message or `shell.ready` first; revoking or replacing the binding removes it as a target.
- Lets `bridge.runtime.aclState.persist()` and `clear()` report a browser
  `localStorage` write failure as `false`. The mutation remains live, while a
  fresh bridge continues to load the previous durable ACL until a retry
  succeeds. This host adapter behavior changes no NAP wire message or field;
  unrelated persistence adapters remain best-effort.
- Must not expose `window.nostr` to napplets.
- Does not implement service behavior itself; register reference services from `@kehto/services` on the underlying runtime.

## API Reference

### Advertisement follows routing

While a bridge is live for an adapter, `buildShellCapabilities`,
`resolveShellEnvironment` and `getShellDomainState` count a declared service as
live only if `bridge.runtime.hasService(name)` is true. A handler added to
`ShellAdapter.services` after `createShellBridge()` is left out of `shell.init`
and domain injection, and logs `[KEHTO_SERVICE_NOT_REGISTERED]` once per service
per bridge, until the host calls `bridge.runtime.registerService(name, handler)`.
Unregistering stops advertisement for new frames. An adapter with no live bridge
keeps the plain declared-services reading. See
[Services that arrive late](/how-tos/register-service#services-that-arrive-late).

### Source environment lifetime

Retire a window with `bridge.runtime.destroyWindow(windowId)`,
`bridge.runtime.sessionRegistry.unregister(windowId)`, and
`originRegistry.unregister(windowId)`. Services get `onWindowDestroyed` once per
session registration, however many of these teardown calls run. A replacement `originRegistry.register()`
gets its own environment, even if it reuses the logical window ID. It must use a
fresh iframe: a `Window` that handed over its NIP-5D port cannot be registered again. Set its snapshot with `originRegistry.setEnvironment()` before dispatch;
otherwise the bridge resolves current host defaults. Retired cached domains and
service names cannot carry into the replacement's `shell.init` or domain admission.
Other domains remain usable before optional readiness, and duplicate readiness
messages do not replace a live session or send another snapshot.

This host lifecycle policy follows
[NAP-SHELL at `19de5ce`](https://github.com/napplet/naps/blob/19de5ce1cea40cd4c76089cdd8126e9f87648049/naps/NAP-SHELL.md)
and changes no wire messages.

For host CSP examples and validation rules, see
[Host CSP overrides](https://github.com/kehto/web/blob/main/packages/shell/README.md#host-csp-overrides) and the
[CSP enforcement contract](https://github.com/kehto/web/blob/main/docs/policies/NIP-5D-CONFORMANCE.md#shell-csp-enforcement).
The preparation API accepts already-verified HTML; it does not replace artifact
verification, iframe sandboxing, identity registration or message-source checks.

- Generated module: <a href="../api/modules/_kehto_shell.html" target="_self"><code>docs/api/modules/_kehto_shell.html</code></a>

## NIP-5D event compatibility

Current manifests use a direct artifact `x` hash, plain-text `content`, role-matched
`z`/`i` intent declarations, and required `R` / optional `O` domains. Kehto also
accepts legacy aggregate events through an isolated compatibility adapter.
Existing `aggregateHash` host/cache/ACL fields carry the verified artifact hash
for current events; legacy identities keep their original aggregate. Both paths
verify signatures and bytes before runtime injection and `srcdoc` execution.
For the schema and removal boundary, see [event migration](https://kehto.github.io/web/docs/migrations/NIP-5D-EVENT-SCHEMA.html).

### Intent delivery

The injected `window.napplet.intent.onDelivery(handler)` returns a closeable
subscription and drains buffered parent deliveries in order. Register it to
receive `{ sender, archetype, action, convention, payload? }`; INC is not required.
Its receiver is installed before `shell.ready` and survives namespace reassignment.
A throwing listener does not prevent delivery to other listeners.

When no canonical listener is registered, matching legacy INC listeners can
consume the delivery locally. This emits `KEHTO_COMPAT_INTENT_INC` once per
iframe; a delivery is never replayed to both APIs. A shell turns the fallback off per napplet with
`compat: { intentOverInc: false }` (`NappletCompatOptions`) on `prepareNappletSrcdoc`,
`renderNappletNamespacePrelude` or the browser admission request; it is on by default.
See [compatibility tracking](https://github.com/kehto/web/blob/main/docs/compatibility.md).
Delivery and URI invocation follow NAP-INTENT PR #106 at
`fc121fc264615482143eda86125863d2e1f741a2`; the packaged SDK still trails that
contract, as documented in the conformance policy.

## URI invocation

Kehto follows [NAP-INTENT PR #106](https://github.com/napplet/naps/blob/fc121fc264615482143eda86125863d2e1f741a2/naps/NAP-INTENT.md) at `fc121fc264615482143eda86125863d2e1f741a2`. The protected binding supports
`window.napplet.intent.invoke('napplet:profile/open?pubkey=abc%2B123')` and
`invoke(uri, { payload, handler, handlerHint, behavior })`. Query fields decode
once into text; `+` remains literal. An explicit payload cannot accompany an
inner query, and a `#naddr` recommendation cannot accompany `handlerHint`.
Unsupported options and caller-supplied sender data are rejected. Only a
parent-originated correlated result can settle the call.

Successful results identify retained delivery responsibility with `ok`,
`archetype`, `action`, `convention`, and an opaque `handler`. A target receives
one parent-attested `intent.deliver`, buffered by `onDelivery` until registration.
Acceptance is separate from later target completion.

Legacy object-form `invoke(request)` and `open(archetype, payload?, opts?)`
remain bounded compatibility adapters and warn once per iframe with
`KEHTO_COMPAT_INTENT_OBJECT_INVOKE`. Their removal conditions are tracked in
[compatibility](https://github.com/kehto/web/blob/main/docs/compatibility.md).

## WASM projection

The experimental [WASM projection](https://github.com/napplet/naps/blob/c10e73c8ed0e81bc3e2421a3f336eed4defadb39/projections/wasm.md)
defines one portable WebAssembly module, a kind 1063 manifest and an
application binary interface (ABI). Native and browser hosts can run the
same guest when they support its surface and required contracts.

Kehto implements the browser binding. The host explicitly selects
`bridge.mountWasm` and supplies the trusted toolkit. A dedicated worker
isolates each guest. A visible guest draws its own pixels on a host canvas.
A headless guest needs no display. Kehto never infers this binding from a
URL and creates no guest document, iframe or shim.

### Mount a signed guest

Install a trusted revision of [`@napplet/wasm`](https://github.com/napplet/wasm)
in the embedding application. Supplying `prepareWasm` keeps the toolkit and
worker out of applications that only host documents. The host resolves the
manifest and downloads the exact module bytes under its own network policy.

```ts
import { createShellBridge } from '@kehto/shell';
import { prepareWasm } from '@napplet/wasm';
import { verifyEvent } from 'nostr-tools/pure';

const bridge = createShellBridge({
  ...hooks,
  crypto: { ...hooks.crypto, verifyEvent: async event => verifyEvent(event) },
});
const guest = await bridge.mountWasm({
  prepareWasm, bytes, manifest, canvas,
  domains: ['storage', 'theme'],
  signal: viewLifetime.signal,
  onFailure: error => showLaunchError(error.message),
});
showAvailableContracts(guest.domains);
// On view disposal
guest.close();
```

The toolkit checks the event ID and signature using the host verifier, then
the byte count, SHA-256, ABI and module. Supply the trusted toolkit and worker
factory from the application bundle. Never import code from guest metadata.
For a local installation the trusted package supplies both the unsigned
manifest template and a separate lowercase SHA-256 pin in `trustedLocalHash`.
A failed signed launch never falls back to local trust. Signed snapshots use
the publisher, event ID and artifact digest for policy. Local pins and bundled
peers have distinct development identities and cannot persist grants.

For `rgba8`, provide a dedicated canvas with CSS width and height independent
of its backing store. One logical layout unit maps to one CSS pixel. The guest draws its own pixels and consumes surface
events. The toolkit owns input, resize, accessibility, watchdog and cleanup.
A `none` surface needs no canvas. The page CSP needs permission to compile
WebAssembly and load the trusted module worker. For a same-origin build,
allow `'wasm-unsafe-eval'` in `script-src` and `'self'` in `worker-src`.
Use `workerFactory` when the bundler requires an explicit worker entry.
`timeoutMs` sets the guest startup and individual delivery deadline.

### Admission, dispatch and cleanup

- Kehto intersects the manifest's bare `R` and `O` domains with live
  capabilities, the host's `capabilities.resolveEnvironment` policy and any
  explicit `domains` ceiling. Without that ceiling, a per-identity policy or
  scoped approvals, the effective set is empty. Expose a contract only when
  its backing service and dependencies are available for this identity.
- To offer a custom contract, list it in `domains` and register a live
  service on the adapter with an explicit inbound `messageCapabilities`
  map. `resolveShellEnvironment(hooks, identity, offeredExtensions)`
  also accepts an explicit list of extension candidates for host previews.
  The identity policy must retain both the service and its domain.
  Attachment-only services and disabled backends stay unavailable. The
  ordinary runtime checks each operation's ACL mapping before dispatch.
- With `permissions`, interface approvals complete before execution. A
  refused or unavailable required domain rejects the mount. Optional domains
  can be omitted. An exposed `shell` describes this instance and has no
  separate interface grant. The binding sends its one `shell.ready` after
  receiver installation. Other domains work independently of the exchange.
- Each instance gets a fresh opaque `windowId`. Dispatch goes through the
  existing runtime, ACL, approval and service checks. Available domains are
  frozen for that instance. Remount to change them. Intent handling requires
  a host-verified catalog mapping. A kind 1063 `i` tag does not advertise an
  intent handler.
- Observation, filtering and ordered release use the same host hooks.
  Private endpoints cap each startup or deferred queue at 1,024 envelopes
  and an estimated 16 MiB. Startup keeps an extra 32 slots and 64 KiB for
  channel closures in the same FIFO. A host filter that drops a channel
  emit or broadcast retires the private endpoint so its peers get a terminal
  record.
- Use a toolkit with synchronous `canDeliver` on both `PreparedWasm` and
  `WasmEndpoint`. The bridge connects on the first guest request or when
  `start` resolves. Before topic fanout it checks the complete `inc.event`
  against each WASM recipient's encoding and queue limits. If any recipient
  refuses, none receive the event. Document-only topics keep structured clone
  behavior. A refused channel open reports `target unavailable`. A failed
  channel event closes only that channel with reason `delivery failed`,
  including when its receiver has yet to connect.
- `close()`, abort, revoked admission, worker failure and bridge destruction
  release the worker, session, subscriptions and channels. Use
  `onNappletRevoked` for lifecycle notifications and `onFailure` for private
  binding errors. Handle a rejected mount promise separately.

### Connect a trusted local peer

A controller bundled with the host can use INC without a synthetic document.
Supply a stable application-owned name and the trusted controller digest.
The port accepts INC envelopes only. The runtime generates both endpoint IDs
and checks channel policy at open.

```ts
const peer = await bridge.attachHostPeer({ dTag: 'controller', aggregateHash });
peer.port.onmessage = ({ data }) => receiveInc(data);
const target = bridge.runtime.getIncEndpointId(guest.windowId);
if (target) peer.port.postMessage({ type: 'inc.channel.open', id: 'connect', target });
// Dispose the controller and its channels
peer.close();
```

Both methods require the default main runtime placement and reject early
with `KEHTO_WASM_REQUIRES_MAIN` under worker placement. The guest itself
always runs in a separate worker. The opt-in
[browser test](https://github.com/kehto/web/tree/4b3d471ccd8c28247758cb2b933785370092c205/tests/e2e/harness/wasm)
runs with `pnpm test:wasm /path/to/wasm` after building both projects. It
signs the local Snake Scoreboard fixture with a disposable key and checks
rejections, rendered pixels, guest input, theme changes, mixed INC delivery
and teardown.

## Runtime placement (experimental)

`createShellBridge` can run the runtime off the shell's main thread
([kehto/web#568](https://github.com/kehto/web/issues/568), phase 1). Placement is
opt-in and `'main'` stays the default, unchanged code path.

```ts
import { createShellBridge } from '@kehto/shell';

const bridge = createShellBridge(adapter, {
  experimental: {
    runtimePlacement: 'worker',
    runtimeWorker: {
      setupModule: new URL('/runtime-setup.js', location.href).href, // optional
      hostFunctions: { notifyUser: (text) => showToast(String(text)) },
      policy: { rpcTimeoutMs: 30_000, revokeDeadlineMs: 2_000, activityIntervalMs: 16 },
      onPersistError: (failure) => console.error(failure),
    },
  },
});
```

| Concern | `'main'` | `'worker'` |
|---|---|---|
| iframe creation, `srcdoc`, CSP | main | main |
| `napplet.hello` acceptance, identity binding | main | main binds, then transfers the port |
| napplet port, `sendToNapplet`, ACL, sessions, INC | main | runtime worker |
| host services | main | proxied back to main, or worker-native from the setup module |
| second-load and nested-context checks | main, per envelope | main, per `activity` batch |
| signer, relay pool, cache, DM, hotkeys, focus | main | main, called from the worker over the link |

- **Handoff.** After the hello checks the frame host transfers the port in a
  `bind` message before starting it, so messages already queued move with it.
  The main thread keeps no usable port and never posts NAP messages.
- **Synchronous host hooks** (`getUserPubkey`, signer presence, relay config,
  `getNappUpdateBehavior`, `getConfigOverrides`, the default relay tier) read a
  copy pushed at start. Call `bridge.syncHostState()` after changing them;
  `publishIdentityChanged` does it for you. Filter-specific `selectRelayTier`
  needs a worker-native relay pool.
- **Storage.** ACL, state, manifest, secret and GUID persistence use an
  in-memory copy of the `napplet*` / `napp-state:` keys. Writes apply at once in
  the worker and are saved to `localStorage` in write order on the main thread.
  A failed save goes to `onPersistError` (or warns
  `[KEHTO_RUNTIME_WORKER_PERSIST_FAILED]` once).
- **Link calls** to main-thread APIs carry the window id, are cancelled when
  that window is revoked, time out after `rpcTimeoutMs`, and report the host's
  failure as the domain's own error, never as a policy denial.
- **Fail closed.** `permissions`, `legacyFirewall` and `filterNappletMessage`
  can't run on the main thread for a worker runtime. Without a setup module the
  bridge throws `[KEHTO_RUNTIME_WORKER_UNSUPPORTED_HOOK]`; a setup module that
  doesn't return them makes the worker refuse to start. `onNappletMessage` only
  warns (`KEHTO_RUNTIME_WORKER_OBSERVER_IGNORED`): export it from the setup
  module instead. Without a setup module, worker placement runs with no filter.
- **Setup module.** An ES module exporting
  `setupRuntimeWorker(context): RuntimeWorkerSetup`. It can return worker-native
  `services`, `permissions`, `legacyFirewall`, `filterNappletMessage`,
  `onNappletMessage` and `onSendToNapplet`, and can call `context.callHost(name, ...args)`.
- **Proxied host services** get a runtime context whose `resolveDTag` and
  `listWindowIds` read the bound windows, `sendToEligibleNapplet` is checked in
  the worker, and `hasCapability` reports only that the window is bound: the
  ACL lives in the worker.
- **Teardown.** `revoke` → the worker closes the port, ends INC channels,
  destroys the window → `revoked` → `onNappletRevoked` and frame removal. A
  missed `revokeDeadlineMs`, a worker `error`, or a fatal setup failure
  terminates the worker and revokes every bound napplet with
  `runtime-worker-failed`. See [NIP-5D conformance](https://github.com/kehto/web/blob/main/docs/policies/NIP-5D-CONFORMANCE.md).
- **Not available in worker placement:** `bridge.runtime` (throws
  `[KEHTO_RUNTIME_IN_WORKER]`), services registered after construction, and
  `bridge.releaseDeferred` (deferral lives with the filter; release it with
  `context.releaseDeferred` in the setup module).
- **Packaging and CSP.** The worker ships as `@kehto/shell/runtime-worker.js`,
  started with `new Worker(new URL('./runtime-worker.js', import.meta.url), { type: 'module' })`
  (Vite and other bundlers pick this up). Pass `runtimeWorker.url` or
  `createWorker` for a custom bundle. The host page CSP needs `worker-src` (or
  `script-src`) to allow that URL.
- **Benchmark.** `pnpm build && pnpm bench:runtime-placement` runs a
  full-Chromium sweep of synthetic NAP-INC echo pairs in both placements and
  writes `test-results/runtime-placement-bench.md`. It also runs a relay-heavy
  scenario that compares a relay service on the main thread, in the runtime
  worker, and in its own worker (`test-results/runtime-placement-relay-bench.md`).

### Service placement (experimental)

With the runtime in a worker, a service can run in its own dedicated worker
([kehto/web#568](https://github.com/kehto/web/issues/568), phase 2). This is a
plain `Worker`, not a browser `ServiceWorker`.

```ts
const bridge = createShellBridge(adapter, {
  experimental: {
    runtimePlacement: 'worker',
    servicePlacement: { relay: 'worker' }, // default: 'runtime'
    serviceWorkers: { relay: { module: new URL('/relay-service.js', location.href).href } },
    runtimeWorker: {
      policy: { serviceStartTimeoutMs: 10_000, servicePlanTimeoutMs: 10_000, maxPendingServiceRequests: 4_096 },
      onServiceWorkerFailed: ({ name, detail }) => console.warn(name, detail),
    },
  },
});
```

```mermaid
flowchart LR
  subgraph Main["Main thread: frame host"]
    FH[frames, hello, NIP-5D checks]
    SH[service worker control<br/>start, host calls, media ports, stats]
  end
  subgraph RW["Runtime worker"]
    P[napplet ports]
    R[createRuntime: routing, ACL,<br/>relay authorization, signing]
    F[forwarding service 'relay']
  end
  subgraph SW["Service worker 'relay'"]
    S[relay service<br/>plan + execute]
    WS[(WebSockets)]
  end
  N[napplet] <-- NAP over its port --> P
  P --> R --> F
  F <-- "dedicated ordered link<br/>(MessageChannel)" --> S
  S <--> WS
  SH -- "init + link end" --> S
  SH -- "link end in init" --> RW
```

- **`'runtime'`** (default) keeps phase 1 behaviour: a `ShellAdapter.services`
  entry is proxied back to the main thread; a setup-module service runs in the
  runtime worker.
- **`'worker'`** needs `runtimePlacement: 'worker'` and a `serviceWorkers[name]`
  entry: a `module` that the default `@kehto/shell/service-worker.js` imports
  (it exports `setupServiceWorker(context)` returning `{ service }`), or your own
  bundled worker (`url` / `createWorker`) that calls
  `startServiceWorker(dedicatedWorkerScope(), setup)`.
- **Fail closed.** An unknown placement value, `'worker'` without a worker
  runtime, a missing module, or a name that is also in `ShellAdapter.services`
  throws (`KEHTO_SERVICE_PLACEMENT_INVALID`, `KEHTO_SERVICE_PLACEMENT_REQUIRES_WORKER`,
  `KEHTO_SERVICE_WORKER_MODULE_MISSING`, `KEHTO_SERVICE_PLACEMENT_CONFLICT`).
  A service worker that doesn't start within `serviceStartTimeoutMs` stops the
  runtime worker from starting (`KEHTO_SERVICE_WORKER_FAILED`).
- **Forwarding.** The main thread starts each service worker and hands one end
  of a dedicated `MessageChannel` to it and the other to the runtime worker. The
  runtime worker's forwarding service passes `(windowId, message)` with a
  correlation id per request, and replies leave through the runtime worker,
  which owns the napplet ports. `onPermissionDenied`, `onPermissionRevoked`,
  `onCapabilityRevoked` and window destroy travel in order on the same link, so
  a revoke reaches the service after the requests sent before it, and a reply
  that arrives after the window is destroyed is dropped.
- **Relay.** The relay service plans and executes in its own worker, next to
  the pool that owns the WebSockets, so filter-specific `selectRelayTier` and the
  explicit `relay` hint bypass work there. The runtime worker awaits the plan
  (`planRelayOperationAsync`, at most `servicePlanTimeoutMs`) and keeps relay
  authorization and signing.
- **Failure is not denial.** If a service worker fails, open relay
  subscriptions get `relay.closed` with `relay service unavailable`, pending
  publishes and queries fail with the same error, and napplets stay bound.
  `onServiceWorkerFailed` (or a `KEHTO_SERVICE_WORKER_FAILED` warning) reports it.
- **Service context in a service worker.** `resolveDTag` and `listWindowIds`
  read windows the runtime worker reported; `sendToEligibleNapplet` is checked
  again in the runtime worker. `hasCapability` returns `false` and warns
  `KEHTO_SERVICE_WORKER_CAPABILITY_UNAVAILABLE` once, because the ACL lives in
  the runtime worker. `authorizeOperation` is not offered.
- **Reply routes** are bounded by `maxPendingServiceRequests`; past it the
  oldest route replies through its window's latest route
  (`KEHTO_SERVICE_WORKER_ROUTES_EVICTED`, warned once).
- **Media ports.** `bridge.attachMediaPort(target, name, port)` transfers a port,
  such as an `AudioWorkletNode.port`, to the runtime worker (`'runtime'`) or a
  worker-placed service. The setup or service module reads it with
  `context.mediaPort(name)` or `context.onMediaPort(listener)`, so audio blocks
  go napplet → worker → AudioWorklet without touching the main thread. No wire
  message is involved.
- **Stats.** `bridge.getServiceWorkerStats()` reports each service worker's busy
  time.
- **Packaging and CSP.** The service worker ships as
  `@kehto/shell/service-worker.js`; the host page CSP needs `worker-src` for it.

```mermaid
sequenceDiagram
  participant N as napplet
  participant RW as runtime worker
  participant SW as relay service worker
  participant R as relay (WebSocket)
  N->>RW: relay.subscribe {subId, filters}
  RW->>SW: plan {id, windowId, message}
  SW->>SW: selectRelayTier(filters) or relay hint
  SW-->>RW: plan-result {relayUrls}
  RW->>RW: authorize relay.subscribe (firewall)
  RW->>SW: exec {id, windowId, message, plan}
  SW->>R: REQ
  R-->>SW: EVENT, EOSE
  SW-->>RW: reply {id, relay.event / relay.eose}
  RW->>N: relay.event, relay.eose (via its port)
  N->>RW: relay.close
  RW->>SW: message relay.close (same link, in order)
  SW->>R: CLOSE
  Note over RW,SW: revoke: revoked / destroyed follow in order;<br/>late replies for the window are dropped
  alt service worker fails
    RW->>N: relay.closed {reason: "relay service unavailable"}
  end
```

## Embedding URL and realm locks

A verified napplet is an `about:srcdoc` document and inherits the host page's
referrer and base URL. Keep the shell URL out of it with
`denyNappletReferrer(frame)` before assigning `srcdoc`, plus
`renderNappletReferrerPolicyMeta()` and `renderNappletHostBase()` in the host
page `<head>` (WebKit ignores the iframe attribute for `srcdoc`; only a host-page
`<base>` reaches `document.baseURI`). `hasNappletReferrerPolicy(frame)` and
`hasNappletReferrerPolicyMeta(document)` report the two controls, and
`ShellBridge.observeFrame` warns once when either is missing.

The realm locks, `nestedContextLock` and `resourceHintLock` (the napplet iframe
security policy), are **on by default** in `prepareNappletSrcdoc`,
`admitBrowserDocument` and `observeFrame`: an omitted flag never weakens a
napplet, and both entry points scan the verified bytes for static frame and hint
markup themselves. Only an explicit `false` lifts a lock, and that logs a
`[KEHTO_REALM_LOCK_OPT_OUT]` security warning once per lock per page; use it
only for a napplet you fully trust (`resolveNappletRealmLocks` exposes the
decision, see [compatibility](https://github.com/kehto/web/blob/main/docs/compatibility.md)).
`resourceHintLock` rejects `<link rel="dns-prefetch" | "preconnect" | "prerender">`, which
browsers act on outside the napplet CSP, on every string sink and attribute
writer; scan the bytes first with `assertNappletHasNoResourceHint` (or
`nappletMarkupHasResourceHint`). Both locks remove `XSLTProcessor`, reject
namespace-prefixed frame and link tags, and inspect `DOMParser` results, which
otherwise mint frames past the nested-context lock through XSLT or XML parsing
(prefixes, DTD entities). Under the nested-context
lock the bridge revokes a napplet whose Window holds a child frame
(`nested-context`) for every observed frame, whatever the locks say: NIP-5D
([nips#2303 at `a3b2cfbe`](https://github.com/nostr-protocol/nips/pull/2303))
requires that detection, so an opt-out lifts only the prevention.
`NappletFrameObservation.nestedContextLock` is deprecated and ignored. See the
[NIP-5D conformance policy](https://github.com/kehto/web/blob/main/docs/policies/NIP-5D-CONFORMANCE.md#resource-hints).

## GAMEPAD integration

This non-normative guidance defers to the living [NAP-GAMEPAD](https://github.com/napplet/naps/pull/108). Services export `createGamepadService` and `browserGamepadOptions`; shell exports `denyNappletControllerAccess`. Paja registers one host reader and deny native gamepad/HID/USB paths before frame execution. Source-bound subscriptions receive immediate full snapshots; only the visible host's input owner gets live controls. Focus loss supplies neutral controls and timestamp zero; unsubscribe, window destruction, and service removal release polling. Non-browser or denied native readers report the proposal's unavailable reasons. See [Controller input](https://github.com/kehto/web/blob/main/docs/gamepad.md).

## LLM integration

This non-normative guidance defers to the living [NAP-LLM](https://github.com/napplet/naps/pull/134) (checked at `5e93bdf`). Services export `createLlmService`, `LlmServiceError`, the provider mappers (OpenAI Chat Completions, OpenAI Responses, Anthropic Messages and Gemini `generateContent` dialects) and `LLM_PROVIDER_PRESETS`; shell exports `getShellDomainState` and the `LlmHooks` adapter field; acl exports `llm:generate`. The runtime routes `llm.*` to one registered service and answers every sanctioned request with exactly one `llm.<op>.result`, shaping missing-service and ACL failures as `{ code: 'unsupported' }`. Hosts implement `LlmConnectionHost`; the service enforces schema, handle ownership, a per-window live-handle bound (`maxHandlesPerWindow`), consent before submission, duplicate ids, cancellation and deadline races, ordered deltas and safe errors, and passes `select`/`authorize` a `{ signal }` that withdraws stale prompts. `createHttpLlmProvider({ stream: true })` streams provider output into `llm.delta` as block start/delta/end events. Results carry `content` parts (text, thinking and tool calls); tool calls and results are validated and relayed, and Kehto never executes one. Advertisement stays binary on the wire while hosts report a third `unconfigured` state until the user adds a connection. See [Language models](https://github.com/kehto/web/blob/main/docs/llm.md).

## UUID support on HTTP origins

Host identifiers that must be unguessable come from `randomUUID`, exported by
`@kehto/shell`. It calls native `crypto.randomUUID()` on its `Crypto` receiver
when available. On browsers that omit it (including non-localhost plain HTTP
origins), it builds a UUID v4 from 16 `crypto.getRandomValues()` bytes. If both
methods are unavailable it throws an explicit capability error; it never falls
back to weak randomness. `@kehto/services` has no dependency on the shell, so
it keeps a private twin of the same function; `tests/unit/random-uuid-sync.test.ts`
fails when the two bodies drift.

Each identifier has one of three contracts:

| Contract | Identifiers | Without `crypto.randomUUID` |
|----------|-------------|-----------------------------|
| Secure, fails explicitly | Shell event-injection subscription ids, cache-query ids, and the `RuntimeAdapter` `crypto.randomUUID` hook (injected event ids, relay query ids, NAP-INC channel ids, approval request ids); source-session `instanceId` in the shell and in Paja frame admission; Paja intent-launcher window ids and launch correlations; Paja NIP-46 request ids; default upload ids (`createUploadService`); the browser media backend's `media-resource-*` read ids, which share a window's resource-request id space with the napplet; registry JSON-RPC ids in `createCvmService` | UUID v4 from `crypto.getRandomValues()`, or a thrown capability error when that is missing too |
| Correlation only, uniqueness from a counter or timestamp | Injected napplet-namespace request ids (the napplet realm pairing its own requests on its private port); default LLM connection handles and synthesized tool-call ids (window- and conversation-scoped); notification ids; Paja filesystem mount ids and LLM panel connection ids | Feature-detected; a counter or timestamp keeps ids unique. These ids are never credentials |
| Behind `crypto.subtle` | Paja WebRTC session, nonce, and peer ids (`browser-webrtc.ts`, `browser-webrtc-profile.ts`) | Unavailable. Both paths need `crypto.subtle` before they mint an id, and every browser context that has `crypto.subtle` also has `crypto.randomUUID` |

A UUID fallback does not provide secure-context APIs. `crypto.subtle` stays
unavailable on non-localhost HTTP, so SHA-256 digest paths still fail there:
approval-scoped uploads and the default `createHttpUploader` digest, CVM
schema-hash verification and progress tokens, Paja development-target and
filesystem hashing, and the Paja LLM vault. This section does not establish
HTTP support for uploads, CVM, or any other domain.

This is a supported platform capability choice, not a deprecated caller API.
Both standard Web Crypto paths remain quiet. Identifier generation is host
implementation policy: no NAP wire message, source-trust rule, or readiness
rule changes. Source-bound identity and optional shell readiness are unchanged
(NAP-SHELL at `napplet/naps` `377bf939c6c906817084b43dd21d424de646dbc2`).

## Media sessions

See [Media playback](https://github.com/kehto/web/blob/main/docs/media.md) for NAP-MEDIA draft authority, shell-owned audio/video,
shared host controls, endpoint cleanup, and command API migration.

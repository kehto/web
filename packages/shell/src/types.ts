// @kehto/shell — Shell-specific types and hook interfaces.
// Protocol types (NostrEvent, NostrFilter, Capability, constants) are imported from @napplet/core.

// Protocol types and constants re-exported from @napplet/core and @kehto/runtime.
// Phase 24 DRIFT-01: the former @napplet/core compatibility shim has been
// deleted; legacy NIP-01 constants (BusKind, AUTH_KIND, DESTRUCTIVE_KINDS,
// SHELL_BRIDGE_URI, PROTOCOL_VERSION, REPLAY_WINDOW_SECONDS, legacy
// BusKind-value union) are no longer re-exported. Shell internals that need
// INC_PEER=29000 inline the numeric locally.
export type { NostrEvent, NostrFilter } from '@napplet/core';
export type { Capability, ServiceDescriptor } from '@kehto/runtime';
export { ALL_CAPABILITIES } from '@kehto/runtime';
export type { NappletMessage } from '@napplet/core';
export type { SessionEntry, NappKeyEntry } from '@kehto/runtime';

// Import Capability type locally for use in this file's shell-specific types
import type { ShellExtension } from './shell-extensions.js';
import type { NostrEvent, NostrFilter, NappletMessage } from '@napplet/core';
import type { Capability, FirewallEvent, LegacyFirewallAdapter, PermissionAdapter, RuntimeConfigOverrides, ServiceHandler, ServiceRegistry } from '@kehto/runtime';
import type { NappletMessageTarget, OriginIdentity } from './origin-registry.js';

// Re-export service types so shell consumers can still import from @kehto/shell
// (ServiceDescriptor already re-exported above from @kehto/runtime).
export type { ServiceHandler, ServiceRegistry };

// Re-export the firewall hook payloads named by ShellAdapter.
export type { FirewallEvent, LegacyFirewallAdapter };

/**
 * ACL entry controlling what a napplet pubkey is permitted to do.
 * @example
 * ```ts
 * const entry: AclEntry = {
 *   pubkey: 'abc123...', capabilities: ['relay:read', 'relay:write'],
 *   blocked: false, stateQuota: 524288,
 * };
 * ```
 */
export interface AclEntry {
  pubkey: string;
  capabilities: Capability[];
  blocked: boolean;
  stateQuota?: number;
}

/**
 * Hook for relay pool operations. Host app provides relay connectivity.
 * @example
 * ```ts
 * const relayPoolHooks: RelayPoolHooks = {
 *   getRelayPool: () => myPool,
 *   trackSubscription: (key, cleanup) => subscriptions.set(key, cleanup),
 *   // ...
 * };
 * ```
 */
export interface RelayPoolHooks {
  /** Get the relay pool instance — returns null if no pool available. */
  getRelayPool(): RelayPoolLike | null;
  /** Track a subscription for lifecycle management. */
  trackSubscription(subKey: string, cleanup: () => void): void;
  /** Untrack and clean up a subscription. */
  untrackSubscription(subKey: string): void;
  /** Open a scoped relay connection (NIP-29 groups). */
  openScopedRelay(windowId: string, relayUrl: string, subId: string, filters: NostrFilter[], target: NappletMessageTarget): void;
  /** Close a scoped relay connection. */
  closeScopedRelay(windowId: string): void;
  /**
   * Publish to a scoped relay.
   *
   * Async hosts settle the returned promise after transport acceptance.
   * Returns false if no active scoped relay or publication fails.
   */
  publishToScopedRelay(windowId: string, event: NostrEvent): boolean | Promise<boolean>;
  /** Select relay URLs for a given set of filters. */
  selectRelayTier(filters: NostrFilter[]): string[];
}

/** Minimal relay pool interface that the shell requires. */
export interface RelayPoolLike {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  subscription(relayUrls: string[], filters: any): { subscribe(observer: (item: unknown) => void): { unsubscribe(): void } };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  publish(relayUrls: string[], event: any): void | Promise<void>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  request(relayUrls: string[], filters: any): { subscribe(observer: { next: (event: unknown) => void; complete: () => void; error: () => void }): { unsubscribe(): void } };
  /** Optional exact/approximate count support that does not return event payloads. */
  count?(relayUrls: string[], filters: NostrFilter[]): number | Promise<number>;
}

/** Hook for relay configuration. */
export interface RelayConfigHooks {
  /** Add a relay URL to a named tier. */
  addRelay(tier: string, url: string): void;
  /** Remove a relay URL from a named tier. */
  removeRelay(tier: string, url: string): void;
  /** Get the current relay configuration by tier. */
  getRelayConfig(): { discovery: string[]; super: string[]; outbox: string[] };
  /** Get NIP-66 relay suggestions. */
  getNip66Suggestions(): unknown;
}

/** Hook for window management. */
export interface WindowManagerHooks {
  /** Create a new window. Returns the window ID or null on failure. */
  createWindow(options: { title: string; class: string; iframeSrc?: string }): string | null;
}

/** Hook for auth state and signing. */
export interface AuthHooks {
  /** Get the current user's pubkey, or null if not logged in. */
  getUserPubkey(): string | null;
  /**
   * Get the NIP-07 compatible signer, or null if unavailable.
   *
   * The optional window ID lets a shell bind its own signer policy to the
   * requesting napplet without imposing that policy in Kehto.
   *
   * @param windowId - Originating napplet window, when available
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getSigner(windowId?: string): any | null;
}

/** Hook for config. */
export interface ConfigHooks {
  /** Get the napp update behavior policy. */
  getNappUpdateBehavior(): 'auto-grant' | 'banner' | 'silent-reprompt';
}

/** Hook for hotkey dispatch. */
export interface HotkeyHooks {
  /** Execute a forwarded hotkey from a napp. */
  executeHotkeyFromForward(event: {
    key: string;
    code: string;
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    metaKey: boolean;
  }): void;
}

/** Hook for worker relay (local cache). */
export interface WorkerRelayHooks {
  /** Get the worker relay instance, or null if unavailable. */
  getWorkerRelay(): WorkerRelayLike | null;
}

/** Minimal worker relay interface. */
export interface WorkerRelayLike {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  event(event: NostrEvent): Promise<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query(req: any): Promise<NostrEvent[]>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  count?(req: any): Promise<number>;
}

/** Hook for crypto verification. */
export interface CryptoHooks {
  /** Verify a nostr event's signature. */
  verifyEvent(event: NostrEvent): Promise<boolean>;
}

/** Hook for DM sending (NIP-17 gift-wrap). */
export interface DmHooks {
  /** Send a direct message to a recipient. */
  sendDm(recipientPubkey: string, message: string): Promise<{ success: boolean; eventId?: string; error?: string }>;
}

/**
 * Minimal upload backend the shell advertises (NAP-UPLOAD). The host wires the
 * concrete upload service into the runtime via `registerService('upload', …)`;
 * this hook is the presence/capability signal `buildShellCapabilities` reads to
 * decide whether to advertise `upload` to napplets.
 */
export interface UploadBackendLike {
  /** Storage rails this backend can serve, e.g. `['nip96', 'blossom']`. */
  readonly rails: readonly string[];
}

/** Hook exposing a shell-mediated upload backend (NAP-UPLOAD). */
export interface UploadHooks {
  /** Get the configured upload backend — returns null when none is available. */
  getUploader(): UploadBackendLike | null;
}

/**
 * Minimal intent backend the shell advertises (NAP-INTENT). The host wires the
 * concrete intent service into the runtime via `registerService('intent', …)`;
 * this hook is the presence/capability signal `buildShellCapabilities` reads to
 * decide whether to advertise `intent` to napplets. NAP-INTENT is only
 * meaningful when the host can resolve archetypes to installed napplets and
 * create/focus their windows.
 */
export interface IntentHooks {
  /** True when the host has an intent resolver wired and ready to dispatch. */
  isAvailable(): boolean;
}

/** Minimal link backend the shell advertises (NAP-LINK). */
export interface LinkHooks {
  /** True when the host has shell-mediated link opening wired. */
  isAvailable(): boolean;
}

/** Minimal common backend the shell advertises (NAP-COMMON). */
export interface CommonHooks {
  /** True when the host has shell-mediated common social helpers wired. */
  isAvailable(): boolean;
}

/** Minimal lists backend the shell advertises (NAP-LISTS). */
export interface ListsHooks {
  /** True when the host has shell-mediated NIP-51 list mutation helpers wired. */
  isAvailable(): boolean;
}

/** Minimal serial backend the shell advertises (NAP-SERIAL). */
export interface SerialHooks {
  /** True when the host has shell-mediated serial sessions wired. */
  isAvailable(): boolean;
}

/** Minimal BLE backend the shell advertises (NAP-BLE). */
export interface BleHooks {
  /** True when the host has shell-mediated BLE sessions wired. */
  isAvailable(): boolean;
}

/** Minimal WebRTC backend the shell advertises (NAP-WEBRTC). */
export interface WebrtcHooks {
  /** True when the host has shell-mediated WebRTC sessions wired. */
  isAvailable(): boolean;
}

/**
 * Host wiring behind the NAP-LLM `llm` domain.
 *
 * NAP-LLM support is not binary: a host may have the runtime and service wired
 * while the user has not yet configured any model connection. `isAvailable()`
 * decides whether the domain is advertised at all; `isConfigured()` reports
 * whether a connection exists so host UIs can show an "unconfigured" state and
 * prompt for setup when a napplet first calls `llm.select`.
 */
export interface LlmHooks {
  /** True when the host can route `llm.*` to a registered service. */
  isAvailable(): boolean;
  /** True when at least one model connection is configured. Omitted means configured. */
  isConfigured?(): boolean;
}

/**
 * Host-facing advertisement state of one NAP domain.
 *
 * - `supported`: advertised to napplets and ready to serve requests.
 * - `unconfigured`: advertised, but the host still needs user configuration
 *   (for example an LLM connection); the first request prompts for setup.
 * - `disabled`: not advertised; the host disabled it or its backend is not live.
 */
export type ShellDomainState = 'supported' | 'unconfigured' | 'disabled';

/**
 * Optional host override for the static shell.init capability handshake.
 *
 * Hosts normally advertise the default Kehto NAP surface. Development hosts may
 * temporarily suppress domains to simulate smaller or policy-constrained shell
 * environments while still using the production shell-ready path.
 */
export interface CapabilityHooks {
  /** Bare capability domains to remove from the delivered environment. */
  readonly disabledDomains?: readonly string[];
  /**
   * Narrow the live environment for one trusted creation-time identity.
   *
   * The shell supplies copied, frozen live domains and named services. Returned
   * names are intersected with that exact availability set, so this hook cannot
   * add aliases, disabled entries, or unwired capabilities.
   *
   * @param identity - Identity assigned by the host when the iframe was created.
   * @param available - Immutable live domains and services before host policy.
   * @returns The requested subset for this identity.
   */
  readonly resolveEnvironment?: (
    identity: OriginIdentity,
    available: Readonly<{
      domains: readonly string[];
      services: readonly string[];
    }>,
  ) => Readonly<{
    domains: readonly string[];
    services: readonly string[];
  }>;
}

/**
 * Event emitted on every ACL enforcement check.
 * @example
 * ```ts
 * hooks.onAclCheck = (event: AclCheckEvent) => {
 *   console.log(`${event.decision}: ${event.capability} for ${event.identity.pubkey}`);
 * };
 * ```
 */
export interface AclCheckEvent {
  /** The identity being checked. */
  identity: { pubkey: string; dTag: string; hash: string };
  /** The capability being checked (e.g., 'relay:write', 'state:read'). */
  capability: string;
  /** The enforcement decision. */
  decision: 'allow' | 'deny';
  /** The triggering message, if available. Accepts NIP-01 arrays or NIP-5D NappletMessage envelopes. */
  message?: NappletMessage | unknown[];
}

/**
 * Diagnostic payload reported when {@link ShellAdapter.onUnroutedMessage} fires —
 * i.e. when `ShellBridge.handleMessage` drops an incoming postMessage because it
 * cannot be routed to a registered napplet window.
 *
 * @example
 * ```ts
 * hooks.onUnroutedMessage = (info: UnroutedMessageInfo) => {
 *   console.warn(`[shell] dropped ${info.type ?? '<unknown>'} from ${info.origin}: ${info.reason}`);
 * };
 * ```
 */
export interface UnroutedMessageInfo {
  /**
   * The dropped message's `type` field when `event.data` is an object with a
   * string `type`; `undefined` for malformed/non-envelope payloads.
   */
  type?: string;
  /** The `MessageEvent.origin` of the dropped message. */
  origin: string;
  /**
   * Why the message was dropped:
   * - `no-source-window` — the `MessageEvent` had no `source` window to identify the sender.
   * - `unregistered-window` — the source `Window` is not in `originRegistry` (the
   *   sending iframe was never registered, or a `srcdoc` reload swapped its
   *   `contentWindow` to a new object that no longer matches the registry key).
   */
  reason: 'no-source-window' | 'unregistered-window';
}

/**
 * Why a NIP-5D napplet binding was revoked.
 * - `window-message` — a window-level message other than the one `napplet.hello`.
 * - `second-hello` — a second `napplet.hello` from the same iframe.
 * - `invalid-hello` — a `napplet.hello` without exactly one transferred port.
 * - `second-load` — the iframe loaded a second document (navigation or reload).
 * - `port-closed` — the bound port closed or failed to deserialize a message.
 * - `deferred-overflow` — too many envelopes were waiting on `filterNappletMessage` deferral.
 * - `nested-context` — a napplet running under the experimental nested-context lock held a child browsing context.
 * - `host` — the host revoked the binding itself.
 */
export type NappletRevocationReason =
  | 'window-message'
  | 'second-hello'
  | 'invalid-hello'
  | 'second-load'
  | 'port-closed'
  | 'deferred-overflow'
  | 'nested-context'
  | 'host';

/**
 * What {@link ShellAdapter.filterNappletMessage} wants done with an envelope.
 *
 * - `dispatch` — hand it to the runtime.
 * - `drop` — discard it. The binding stays live and nothing is sent back.
 * - `defer` — hold it until `ShellBridge.releaseDeferred(windowId)`.
 */
export type NappletMessageDecision = 'dispatch' | 'drop' | 'defer';

/**
 * Passed to {@link ShellAdapter.onNappletRevoked} after the shell closed the
 * port and revoked the identity binding, sessions and grants of one frame.
 *
 * @example
 * ```ts
 * hooks.onNappletRevoked = ({ windowId }) => frames.get(windowId)?.remove();
 * ```
 */
export interface NappletRevocation {
  /** The revoked window. Its identity can never be re-bound to the same iframe. */
  readonly windowId: string;
  /** What the shell observed. */
  readonly reason: NappletRevocationReason;
  /** Human-readable detail for diagnostics. Never includes message payloads. */
  readonly detail: string;
}

/**
 * Static capability set sent to napplet iframes through the shell.ready /
 * shell.init handshake. Optional runtime domain presence is injected before
 * authored code, while optional NAP-SHELL caches this environment for local
 * capability queries.
 *
 * NAP-SHELL needs only a truthful set of bare domain names. The shim answers
 * `shell.supports(domain)` locally from this snapshot after `shell.init`.
 */
export interface ShellCapabilities {
  /** Immutable bare domain names the shell offers to this napplet. */
  readonly domains: readonly string[];
}

/** Immutable NAP-SHELL environment delivered to one trusted iframe session. */
export interface ShellEnvironment {
  readonly capabilities: ShellCapabilities;
  readonly services: readonly string[];
}

/**
 * All adapters that the shell requires from the host application.
 * @example
 * ```ts
 * const hooks: ShellAdapter = {
 *   relayPool: myRelayPoolHooks,
 *   relayConfig: myRelayConfigHooks,
 *   windowManager: myWindowManagerHooks,
 *   auth: myAuthHooks,
 *   config: myConfigHooks,
 *   hotkeys: myHotkeyHooks,
 *   workerRelay: myWorkerRelayHooks,
 *   crypto: myCryptoHooks,
 * };
 * ```
 */
export interface ShellAdapter {
  /** Shared runtime approval UI/storage and temporal adapters. */
  permissions?: PermissionAdapter;
  relayPool: RelayPoolHooks;
  relayConfig: RelayConfigHooks;
  windowManager: WindowManagerHooks;
  auth: AuthHooks;
  config: ConfigHooks;
  hotkeys: HotkeyHooks;
  workerRelay: WorkerRelayHooks;
  crypto: CryptoHooks;
  dm?: DmHooks;
  /**
   * Optional shell-mediated upload backend (NAP-UPLOAD). When present, the shell
   * advertises the `upload` domain so napplets can call `window.napplet.upload`.
   * The host still registers the concrete service via `registerService('upload')`.
   */
  upload?: UploadHooks;
  /**
   * Optional archetype intent dispatcher (NAP-INTENT). When present and
   * `isAvailable()` is true, the shell advertises the `intent` domain so
   * napplets can call `window.napplet.intent`. The host still registers the
   * concrete service via `registerService('intent')`.
   */
  intent?: IntentHooks;
  /**
   * Optional shell-mediated link backend (NAP-LINK). When present and
   * `isAvailable()` is true, the shell advertises `link`. The host still
   * registers the concrete service via `registerService('link')`.
   */
  link?: LinkHooks;
  /**
   * Optional shell-mediated common social backend (NAP-COMMON). When present
   * and `isAvailable()` is true, the shell advertises `common`. The host still
   * registers the concrete service via `registerService('common')`.
   */
  common?: CommonHooks;
  /**
   * Optional shell-mediated NIP-51 list backend (NAP-LISTS). When present and
   * `isAvailable()` is true, the shell advertises `lists`. The host still
   * registers the concrete service via `registerService('lists')`.
   */
  lists?: ListsHooks;
  /**
   * Optional shell-mediated serial backend (NAP-SERIAL). When present and
   * `isAvailable()` is true, the shell advertises `serial`. The host still
   * registers the concrete service via `registerService('serial')`.
   */
  serial?: SerialHooks;
  /**
   * Optional shell-mediated BLE backend (NAP-BLE). When present and
   * `isAvailable()` is true, the shell advertises `ble`. The host still
   * registers the concrete service via `registerService('ble')`.
   */
  ble?: BleHooks;
  /**
   * Optional shell-mediated WebRTC backend (NAP-WEBRTC). When present and
   * `isAvailable()` is true, the shell advertises `webrtc`. The host still
   * registers the concrete service via `registerService('webrtc')`.
   */
  webrtc?: WebrtcHooks;
  /**
   * Optional NAP-LLM wiring state. When omitted, a registered `llm` service is
   * advertised as supported; when present, `isAvailable()` gates advertisement
   * and `isConfigured()` feeds the host's unconfigured indicator.
   */
  llm?: LlmHooks;
  /**
   * Optional capability advertisement override. Omitted by production hosts.
   */
  capabilities?: CapabilityHooks;
  /** Called on every ACL enforcement check. Both allows and denials are reported. */
  onAclCheck?: (event: AclCheckEvent) => void;
  /**
   * Supplies optional legacy behavioral controls. Its config persistence belongs to
   * the supplied adapter. Without an adapter no temporal limits are installed.
   * Legacy gate only: with `permissions` set, grants use `permissions.persistence`.
   */
  legacyFirewall?: LegacyFirewallAdapter;
  /**
   * Called when the runtime firewall flags, rejects or prompts for a message, so
   * a host can show the user what was refused. Passing messages without a flag
   * are not reported. Legacy gate only: with `permissions` set, the approval UI
   * sees refusals and `permissions.onRateLimit` reports budget events.
   */
  onFirewallEvent?: (event: FirewallEvent) => void;
  /**
   * Reports whether a napplet window has focus. Without it, every window counts
   * as focused, so `unfocusedMultiplier` never applies. Focus only scales rate
   * budgets and never blocks a message by itself. The legacy gate and the
   * `permissions` budgets both use it.
   *
   * @param windowId - The napplet window to query
   * @returns Current focus state and optional milliseconds since focus was gained
   */
  getFocusContext?: (windowId: string) => { focused: boolean; msSinceFocusGain?: number };
  /**
   * Called when `ShellBridge.handleMessage` drops an incoming postMessage because
   * it cannot be routed to a registered napplet window (no source window, or the
   * source `Window` is not in `originRegistry`). Observe-only — the message is
   * still dropped; this hook exists so otherwise-silent drops are diagnosable
   * (the FEED-02 / hyprgate#21 class of "a napplet's messages vanish" bug).
   */
  onUnroutedMessage?: (info: UnroutedMessageInfo) => void;
  /**
   * Called once when the shell revokes a NIP-5D napplet binding: a second
   * `napplet.hello`, any other window-level message, an invalid hello, a
   * second iframe `load` (see `ShellBridge.observeFrame`), the port closing,
   * or `ShellBridge.revokeNapplet`. The shell has already closed the port and
   * revoked the identity binding, sessions and grants. NIP-5D requires the
   * host to remove the iframe here; it MAY create a fresh iframe from the
   * verified bytes but MUST NOT reuse this one.
   */
  onNappletRevoked?: (revocation: NappletRevocation) => void;
  /**
   * Observe-only: called with each NAP envelope received on a napplet's bound
   * NIP-5D port, before the shell dispatches it. NIP-5D moves NAP traffic off
   * window-level `message` events, so hosts that logged or tracked readiness
   * from those events use this hook instead. It cannot change or drop the
   * message; host hook errors are swallowed.
   */
  onNappletMessage?: (windowId: string, message: NappletMessage) => void;
  /**
   * Decides what happens to each NAP envelope from a bound port, before the
   * runtime sees it. `onNappletMessage` still observes every envelope first. A
   * filter that throws or returns an unknown value drops the envelope.
   *
   * `shell.ready` never reaches this hook, because NAP-SHELL requires its first
   * `shell.init` reply. While envelopes are deferred, a later `dispatch` decision
   * joins the queue so it can't overtake them, and `drop` still discards. A window
   * holding more than `MAX_DEFERRED_MESSAGES` is revoked with `deferred-overflow`.
   *
   * Spec gap: NAP docs don't define a request that a host holds or drops. A
   * dropped request gets no reply, and a deferred one gets its reply on release.
   *
   * One exception is defined: NAP-INC (napplet/naps `005a70f`, Channel
   * management) says a runtime "MUST NOT silently drop a channel message", and
   * that a limit closes the channel with a `reason` for both endpoints. A
   * filter that returns `drop` for `inc.channel.emit` or `inc.channel.broadcast`
   * is such a silent drop, and Kehto does not close the channel for it. To
   * stop a napplet's channel traffic, `defer` it or end its channels with
   * `ShellBridge.revokeNapplet`.
   *
   * @param windowId - The napplet window that sent the envelope
   * @param message - The envelope received on the bound port
   * @returns The decision for this envelope
   */
  filterNappletMessage?: (windowId: string, message: NappletMessage) => NappletMessageDecision;
  /** Called when aggregate hash verification fails (computed != declared). */
  onHashMismatch?: (dTag: string, claimed: string, computed: string) => void;
  /**
   * Called at iframe creation for NIP-5D napplets.
   * Returns identity metadata for originRegistry.register(). Returning null
   * means "not NIP-5D / skip registration".
   */
  onNip5dIframeCreate?: (windowId: string) => OriginIdentity | null;
  /**
   * Optional service extensions. Each key is a service name (e.g., 'audio',
   * 'notifications'). Napplets discover available services via kind 29010
   * service discovery events.
   *
   * The runtime copies this object when `createShellBridge()` runs. A handler
   * added later is neither routed nor advertised until it is also registered
   * with `bridge.runtime.registerService()`.
   *
   * @example
   * ```ts
   * const hooks: ShellAdapter = {
   *   // ... required adapters ...
   *   services: {
   *     audio: myAudioServiceHandler,
   *     notifications: myNotificationServiceHandler,
   *   },
   * };
   * ```
   */
  services?: ServiceRegistry;
  /**
   * Experimental (`x-`) NAP domains hosted by this shell. Each declaration's
   * service is routed like a registered service, its domain is advertised and
   * granted through the same environment as built-in domains (still narrowed
   * by `capabilities.resolveEnvironment` and `disabledDomains`), and its
   * `state()` feeds {@link getShellDomainState}. Names that collide with a
   * registry or in-tree NAP domain, `services` keys, or each other throw a
   * `ShellExtensionError` when the bridge is created.
   *
   * @example
   * ```ts
   * const hooks: ShellAdapter = { ...required, extensions: [echoExtension] };
   * ```
   */
  extensions?: readonly ShellExtension[];
  /**
   * Optional runtime behavior overrides — demo/debug use only.
   * Called lazily on each relevant operation (replay check, buffer push),
   * so changes take effect immediately without runtime recreation.
   */
  getConfigOverrides?(): RuntimeConfigOverrides;
  /**
   * ACL policy for identities with no stored entry. `'restrictive'` starts them
   * with nothing granted. When omitted, the policy is `'permissive'` unless
   * persisted ACL state stores another one. When set, it replaces the policy in
   * persisted state on load. Stored entries are kept as they are, so a host
   * moving to `'restrictive'` should clear entries it no longer trusts. With
   * `permissions` set it's a ceiling: an approval can't exceed what the ACL denies,
   * and no prompt is shown for it.
   */
  aclDefaultPolicy?: 'permissive' | 'restrictive';
}

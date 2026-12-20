
import { createRuntime, type ConsentRequest, type Runtime } from '@kehto/runtime';
import { adaptHooks } from './hooks-adapter.js';
import { originRegistry } from './origin-registry.js';
import { nappKeyRegistry } from './session-registry.js';
import { aclStore } from './acl-store.js';
import { manifestCache } from './manifest-cache.js';
import { audioManager } from './audio-manager.js';
import type { NappletRevocationReason, ShellAdapter } from './types.js';
import type { NappletMessage } from '@napplet/core';
import type { Theme } from '@napplet/nap/theme/types';
import { createShellReadyState } from './shell-ready.js';
import { bindShellServiceRouting } from './shell-init.js';
import { createNip5dTransport, type NappletFrameObservation } from './nip5d-transport.js';
import type { RuntimePlacement, ServicePlacement } from './runtime-link.js';
import { workerPlacedServices, type ServiceWorkerOptions, type ServiceWorkerStats } from './runtime-service-host.js';
import type { RuntimeWorkerOptions } from './runtime-worker-host.js';
import { createWorkerShellBridge } from './runtime-worker-bridge.js';
import { EndpointRegistry } from './shell-endpoints.js';
import { attachHostPeer, mountWasm, type HostPeer, type HostPeerOptions, type WasmMount, type WasmMountOptions } from './wasm.js';

export { MAX_DEFERRED_MESSAGES, NAPPLET_HELLO } from './nip5d-transport.js';

/** Time a runtime worker spent handling messages, from `getRuntimeWorkerStats`. */
export interface RuntimeWorkerStats {
  readonly busyMs: number;
  readonly messages: number;
  readonly uptimeMs: number;
}

/**
 * Opinionated, unstable host policies (docs/policies/EXPERIMENTAL.md). Off by default.
 */
export interface ShellBridgeExperimentalOptions {
  /**
   * Where the runtime runs (kehto/web#568). `'main'` (default) is the in-thread
   * path. `'worker'` keeps frames, `napplet.hello` and the NIP-5D frame checks on
   * the main thread and moves napplet ports, routing, ACL, INC and worker-capable
   * services into a dedicated worker.
   */
  readonly runtimePlacement?: RuntimePlacement;
  /** Worker placement settings. Ignored in main placement. */
  readonly runtimeWorker?: RuntimeWorkerOptions;
  /**
   * Where each service runs (kehto/web#568, phase 2). `'runtime'` (default)
   * keeps phase 1 behaviour. `'worker'` runs the service in its own dedicated
   * worker, reached from the runtime worker over an ordered link; it needs
   * `runtimePlacement: 'worker'` and a `serviceWorkers` entry.
   */
  readonly servicePlacement?: Readonly<Record<string, ServicePlacement>>;
  /** How to start each service that `servicePlacement` puts in `'worker'`. */
  readonly serviceWorkers?: Readonly<Record<string, ServiceWorkerOptions>>;
}

/** Options for {@link createShellBridge}. */
export interface ShellBridgeOptions {
  /** Opinionated host policies, off by default. */
  readonly experimental?: ShellBridgeExperimentalOptions;
}

/**
 * Shell-side message bridge that handles NIP-5D communication with napplet iframes.
 *
 * NIP-5D binds napplet identity to a `MessagePort`, not to the iframe Window:
 * the injected bootstrap transfers one port to the shell in a single
 * window-level `napplet.hello`. The bridge accepts that hello only from the
 * `contentWindow` of a registered iframe carrying exactly one port, binds the
 * frame's verified `(dTag, aggregateHash)` to the port, and then processes NAP
 * envelopes only from that port and replies only over it. A second hello, any
 * other window-level message, an invalid hello, a second iframe `load`
 * ({@link ShellBridge.observeFrame}) or the port closing revokes the binding,
 * its sessions and grants, and asks the host to remove the frame through
 * `ShellAdapter.onNappletRevoked`. The shell.ready/shell.init capability
 * handshake is handled locally within the bridge and never forwarded to the
 * runtime.
 *
 * @example
 * ```ts
 * import { createShellBridge } from '@kehto/shell';
 *
 * const bridge = createShellBridge(hooks);
 * window.addEventListener('message', bridge.handleMessage);
 * ```
 */
export interface ShellBridge {
  /**
   * Verify and start a guest using the browser binding for the experimental
   * WASM projection. Requires main runtime placement. Guest code runs in a
   * dedicated worker. With no identity policy or approvals, pass explicit host domains.
   *
   * @param options - Trusted toolkit, artifact bytes, manifest, surface and host policy
   * @returns A live endpoint, or a rejected promise on verification or admission failure
   * @example
   * ```ts
   * const mount = await bridge.mountWasm({ prepareWasm, bytes, manifest, canvas, domains: ['theme'] });
   * mount.close();
   * ```
   */
  mountWasm(options: WasmMountOptions): Promise<WasmMount>;

  /**
   * Attach a host-bundled peer napplet over a fresh, INC-only port on a
   * main-placement bridge. The peer and any remote guests have distinct grants.
   *
   * @param options - Trusted peer identity and optional cancellation signal
   * @returns A private port and endpoint lifecycle handle
   * @example
   * ```ts
   * const peer = await bridge.attachHostPeer({ dTag: 'controller', aggregateHash });
   * peer.port.onmessage = ({ data }) => receiveInc(data);
   * peer.port.postMessage({ type: 'inc.channel.open', id: 'open', target });
   * ```
   */
  attachHostPeer(options: HostPeerOptions): Promise<HostPeer>;

  /**
   * Handle a window-level message from a napplet iframe.
   *
   * The only window-level message a napplet may send is its single
   * `napplet.hello` carrying exactly one `MessagePort`. The bridge binds that
   * port and receives every later NAP envelope from it. Any other window-level
   * message from a registered iframe, a second hello, or a hello without
   * exactly one port revokes the frame. Messages from unregistered sources are
   * dropped.
   *
   * On the bound port, only NIP-5D envelope objects (plain objects with a
   * `.type` string) are accepted. shell.ready is handled locally (the bridge
   * answers with shell.init over the port); all other envelopes are delegated
   * to the runtime's NAP domain dispatch.
   *
   * @param event - The raw MessageEvent from window.addEventListener('message', ...)
   * @example
   * ```ts
   * window.addEventListener('message', bridge.handleMessage);
   * ```
   */
  handleMessage(event: MessageEvent): void;

  /**
   * Inject a shell-originated event into relay subscription delivery. The
   * runtime's injectEvent() buffers a synthetic kind 29000 event with a `t`
   * tag and hands it to matching relay subscriptions. It is never an
   * `inc.event`: NAP-INC (napplet/naps `005a70f`) carries napplet-to-napplet
   * messages only, and `inc.event.sender` is always a live endpoint.
   *
   * v1.10 hard-removed the v1.8 soft-rename compatibility branch for the
   * old `auth:identity-changed` topic. Use the canonical `identity:changed`
   * topic for identity-change pushes.
   *
   * @param topic - The event topic tag value. Forwarded exactly once.
   * @param payload - The event content
   * @example
   * ```ts
   * bridge.injectEvent('identity:changed', { pubkey: userPubkey });
   * ```
   */
  injectEvent(topic: string, payload: unknown): void;

  /**
   * Destroy the bridge instance, cleaning up all internal state.
   * Persists manifest cache and clears all subscriptions, buffers, and registries.
   * Call when the shell is shutting down or the bridge is no longer needed.
   *
   * @example
   * ```ts
   * bridge.destroy();
   * ```
   */
  destroy(): void;

  /**
   * Register a handler for consent requests on destructive signing kinds.
   * Called when a napplet requests signing for kinds 0, 3, 5, or 10002.
   *
   * @param handler - Callback receiving the consent request with a resolve function
   * @example
   * ```ts
   * bridge.registerConsentHandler((request) => {
   *   const allowed = confirm(`Allow signing kind ${request.event.kind}?`);
   *   request.resolve(allowed);
   * });
   * ```
   */
  registerConsentHandler(handler: (request: ConsentRequest) => void): void;

  /**
   * Publish a theme update to each eligible napplet.
   *
   * Posts a `theme.changed` envelope (shell → napplet push) to every
   * live authenticated session whose frozen environment grants `theme` and
   * whose current ACL grants `theme:read`. Stale or ineligible sessions are
   * skipped before origin-registry delivery; recipient code is not trusted
   * to enforce host authorization.
   *
   * @param theme - The new theme payload to broadcast.
   * @example
   * ```ts
   * bridge.publishTheme({
   *   colors: { background: '#0a0a0a', text: '#e0e0e0', primary: '#7aa2f7' },
   *   title: 'Dark',
   * });
   * ```
   */
  publishTheme(theme: Theme): void;

  /**
   * Publish the current shell-user identity to every loaded napplet.
   *
   * Posts an `identity.changed` envelope (shell → napplet push) with the
   * current user pubkey. An empty pubkey means no signer/user identity is
   * currently connected. This is distinct from NIP-5D napplet session identity,
   * which remains source-bound at iframe creation.
   *
   * @param pubkey - Current user's hex pubkey, or empty string when signed out.
   */
  publishIdentityChanged(pubkey: string): void;

  /**
   * Watch a napplet iframe for a second `load`, which NIP-5D treats as
   * evidence that the verified document was replaced. Call after the frame is
   * in the DOM and before assigning its `srcdoc`. A missing embedding policy
   * revokes the registration, removes the frame and throws.
   *
   * It also revokes the binding (`nested-context`) when the frame's Window
   * holds a child browsing context, checked on `load` and on each envelope from
   * the bound port. NIP-5D requires this detection for every napplet, so it
   * runs whatever the realm locks say; `options.nestedContextLock` is ignored.
   *
   * @param frame - The shell-created napplet iframe
   * @param windowId - The windowId registered for this frame
   * @param options - Deprecated and ignored; see `NappletFrameObservation`
   * @returns A function that stops watching
   * @example
   * ```ts
   * assertNappletFramePolicy(document);
   * const frame = document.createElement('iframe');
   * frame.sandbox.add('allow-scripts');
   * document.body.append(frame);
   * originRegistry.register(frame.contentWindow!, windowId, identity);
   * const stop = bridge.observeFrame(frame, windowId);
   * frame.srcdoc = verifiedSrcdoc;
   * ```
   */
  observeFrame(
    frame: HTMLIFrameElement,
    windowId: string,
    options?: NappletFrameObservation,
  ): () => void;

  /**
   * Retire one guest or host peer, close the transport, unregister the session,
   * release subscriptions, then notify `ShellAdapter.onNappletRevoked`.
   * Hosts also remove the frame for document guests. Unknown IDs are ignored.
   *
   * @param windowId - The window to revoke
   * @param reason - Why the binding is revoked (defaults to `host`)
   * @example
   * ```ts
   * bridge.revokeNapplet(windowId);
   * ```
   */
  revokeNapplet(windowId: string, reason?: NappletRevocationReason): void;

  /**
   * Dispatch the envelopes `ShellAdapter.filterNappletMessage` deferred for a
   * window, in arrival order and without asking the filter again. ACL, firewall
   * approvals and budgets run at release, so held requests can prompt or be refused
   * then, and a source retired meanwhile runs nothing. Revoking a binding discards
   * what it held.
   *
   * @param windowId - The napplet window to release
   * @returns How many envelopes were dispatched
   * @example
   * ```ts
   * bridge.releaseDeferred(windowId);
   * ```
   */
  releaseDeferred(windowId: string): number;

  /**
   * Access the underlying runtime instance for advanced use cases.
   * Provides direct access to the runtime's sessionRegistry, aclState,
   * and manifestCache.
   *
   * In worker placement the runtime lives in another thread, so reading this
   * throws `[KEHTO_RUNTIME_IN_WORKER]`.
   */
  readonly runtime: Runtime;

  /** Where this bridge's runtime runs. */
  readonly runtimePlacement: RuntimePlacement;

  /**
   * Worker placement: push the host values the worker reads synchronously
   * (user pubkey, signer presence, relay config, update behaviour, config
   * overrides, availability) after the host changed them. `publishIdentityChanged`
   * does this on its own. No-op in main placement.
   *
   * @example
   * ```ts
   * signer.connect().then(() => bridge.syncHostState());
   * ```
   */
  syncHostState(): void;

  /**
   * Worker placement: time the runtime worker spent handling napplet and link
   * messages since it started. Resolves `null` in main placement.
   *
   * @returns Busy time, message count and uptime in milliseconds
   * @example
   * ```ts
   * const stats = await bridge.getRuntimeWorkerStats();
   * ```
   */
  getRuntimeWorkerStats(): Promise<RuntimeWorkerStats | null>;

  /**
   * Time each worker-placed service spent handling its link. Resolves `{}`
   * without worker-placed services.
   *
   * @returns Stats by service name
   * @example
   * ```ts
   * const { relay } = await bridge.getServiceWorkerStats();
   * ```
   */
  getServiceWorkerStats(): Promise<Record<string, ServiceWorkerStats>>;

  /**
   * Hand a port, such as an `AudioWorkletNode.port`, to the runtime worker
   * (`'runtime'`) or to a worker-placed service, so media blocks go napplet →
   * worker → port without touching the main thread. The port is transferred.
   * The setup module or service module reads it with `context.mediaPort(name)`
   * or `context.onMediaPort(listener)`. Worker placement only: main placement
   * throws `[KEHTO_MEDIA_PORT_REQUIRES_WORKER]`.
   *
   * @param target - `'runtime'` or a service name `servicePlacement` puts in `'worker'`
   * @param name - The name the worker side looks the port up by
   * @param port - The port to transfer
   * @example
   * ```ts
   * const node = new AudioWorkletNode(audioContext, 'pcm-sink');
   * bridge.attachMediaPort('runtime', 'pcm', node.port);
   * ```
   */
  attachMediaPort(target: string, name: string, port: MessagePort): void;

}

/**
 * Create a ShellBridge instance with dependency injection via hooks.
 *
 * Internally creates a Runtime from @kehto/runtime and adapts the
 * browser-oriented ShellAdapter into environment-agnostic RuntimeAdapter.
 *
 * @param hooks - Host application provides relay pool, auth, config, etc.
 * @param options - Optional settings; `experimental.runtimePlacement: 'worker'` runs the runtime in a worker
 * @returns A ShellBridge instance ready to handle napplet messages
 * @example
 * ```ts
 * import { createShellBridge, type ShellAdapter } from '@kehto/shell';
 *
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
 * const bridge = createShellBridge(hooks);
 * ```
 */
export function createShellBridge(hooks: ShellAdapter, options: ShellBridgeOptions = {}): ShellBridge {
  const experimental = options.experimental;
  const runtimeInWorker = experimental?.runtimePlacement === 'worker';
  const placedNames = workerPlacedServices(hooks, experimental?.servicePlacement, experimental?.serviceWorkers, runtimeInWorker);
  if (runtimeInWorker) {
    return createWorkerShellBridge(hooks, experimental.runtimeWorker ?? {}, {
      names: placedNames,
      ...(experimental.serviceWorkers ? { workers: experimental.serviceWorkers } : {}),
    });
  }
  const shellReadyState = createShellReadyState();
  const endpoints = new EndpointRegistry(hooks, shellReadyState, originRegistry);
  const runtimeHooks = adaptHooks(hooks, {
    originRegistry: endpoints,
    manifestCache,
    aclStore,
    audioManager,
    nappKeyRegistry,
  });

  const runtime: Runtime = createRuntime({
    ...runtimeHooks,
    isDomainAllowed: shellReadyState.isDomainAllowed,
    canDeliverIncEvent: (windowId, event) => endpoints.canDeliverIncEvent(windowId, event),
  });

  function publishToEligibleNapplets(
    envelope: NappletMessage,
    domain: 'identity' | 'theme',
    capability: 'identity:read' | 'theme:read',
  ): void {
    // A session exists from the window's first valid napplet.hello, so a
    // napplet that never sends anything still receives pushes. Iterate entries,
    // not a pubkey lookup, because different live windows may legitimately
    // share pubkey ''.
    for (const entry of runtime.sessionRegistry.getAllEntries()) {
      const environment = shellReadyState.environments.get(entry.windowId);
      if (!environment?.capabilities.domains.includes(domain)) continue;
      if (!runtime.aclState.check(entry.pubkey, entry.dTag, entry.aggregateHash, capability)) continue;
      endpoints.postToNapplet(entry.windowId, envelope);
    }
  }

  // Advertisement reads the adapter while routing reads the runtime's own
  // registry; binding them keeps a late adapter entry from being advertised.
  const releaseServiceRouting = bindShellServiceRouting(hooks, runtime);
  const transport = createNip5dTransport({ hooks, runtime, state: shellReadyState });

  return {
    mountWasm: (options) => mountWasm(endpoints, runtime, hooks, options),
    attachHostPeer: (options) => attachHostPeer(endpoints, runtime, options),
    handleMessage: transport.handleMessage,

    injectEvent(topic: string, payload: unknown): void {
      runtime.injectEvent(topic, payload);
    },

    destroy(): void {
      endpoints.destroy();
      transport.destroy();
      runtime.destroy();
      releaseServiceRouting();
      shellReadyState.clear();
    },

    registerConsentHandler(handler: (request: ConsentRequest) => void): void {
      runtime.registerConsentHandler(handler);
    },

    publishTheme(theme: Theme): void {
      const envelope: NappletMessage = { type: 'theme.changed', theme } as NappletMessage;
      publishToEligibleNapplets(envelope, 'theme', 'theme:read');
    },

    publishIdentityChanged(pubkey: string): void {
      const envelope: NappletMessage = { type: 'identity.changed', pubkey } as NappletMessage;
      publishToEligibleNapplets(envelope, 'identity', 'identity:read');
    },

    observeFrame: transport.observeFrame,

    revokeNapplet(windowId, reason = 'host') {
      const endpoint = endpoints.get(windowId);
      if (endpoint) endpoint.revoke(reason);
      else transport.revokeNapplet(windowId, reason);
    },
    releaseDeferred: (windowId) =>
      endpoints.get(windowId)?.releaseDeferred() ?? transport.releaseDeferred(windowId),

    get runtime() {
      return runtime;
    },

    runtimePlacement: 'main',
    syncHostState(): void { /* main placement reads the host directly */ },
    getRuntimeWorkerStats: () => Promise.resolve(null),
    getServiceWorkerStats: () => Promise.resolve({}),
    attachMediaPort(): void {
      throw new Error('[KEHTO_MEDIA_PORT_REQUIRES_WORKER] attachMediaPort needs runtimePlacement \'worker\': in main placement the media path already runs on the main thread.');
    },
  };
}

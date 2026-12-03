
import { createDispatch, type NappletMessage, type NostrEvent, type NapHandler, type NapDomain } from '@napplet/core';
import { ALL_CAPABILITIES, type Capability } from '@kehto/acl/capabilities';
import { permissionLimits } from '@kehto/firewall';
import type { PermissionRequirement } from '@kehto/firewall';

import type {
  RuntimeAdapter, ConsentHandler,
  ServiceHandler, ServiceRegistry, ServiceInfo, ServiceRuntimeContext,
} from './types.js';
import { createServiceExtensionRouter } from './service-extensions.js';
import { createWindowDestroyTracker, notifyServicePermissionRevoked, type WindowDestroyTracker } from './service-dispatch.js';
import { createSessionRegistry, type SessionRegistry } from './session-registry.js';
import { createAclState, type AclMutationObserver, type AclStateContainer } from './acl-state.js';
import type { LegacyFirewallAdapter } from './legacy-firewall-adapter.js';
import { createFirewallGate, createDenialResponse, createLegacyIgnoredWarning } from './legacy-firewall-gate.js';
import { createPermissionRuntime, type RuntimePermissions } from './permission-runtime.js';
import type { ApprovalSignal } from './approval-coordinator.js';
import { createManifestCache, type ManifestCache } from './manifest-cache.js';
import { createReplayDetector, type ReplayDetector } from './replay.js';
import { createEventBuffer, RING_BUFFER_SIZE, type EventBuffer, type SubscriptionEntry } from './event-buffer.js';
import { createEnforceGate, createNapEnforceGate, resolveCapabilitiesNap, formatDenialReason } from './enforce.js';
import { createRelayHandler, revokeRelaySubscriptions } from './relay-handler.js';
import { createIdentityHandler } from './identity-handler.js';
import { createCountHandler } from './count-handler.js';
import { createIncRuntime, type IncRuntime } from './inc-handler.js';
import { createRuntimeDomainHandlers, type RuntimeDomainHandlers } from './domain-handlers.js';
import {
  createCanonicalDomainResult,
  createIntentPolicyDenial,
  isIdentityOrThemeMessage,
} from './domain-results.js';

/**
 * The napplet protocol engine — handles NIP-5D NAP domain dispatch,
 * ACL enforcement, subscription lifecycle.
 *
 * @example
 * ```ts
 * import { createRuntime } from '@kehto/runtime';
 *
 * const runtime = createRuntime(hooks);
 * runtime.handleMessage('window-1', { type: 'relay.req', id: 'sub1', filters: [{ kinds: [1] }] });
 * ```
 */
export interface Runtime {
  /** Scoped permission management when the host supplies approval adapters. */
  readonly permissions?: RuntimePermissions;
  /**
   * Handle an incoming NIP-5D NappletMessage envelope from a napplet.
   * The caller is responsible for identifying the source (windowId).
   * Legacy NIP-01 arrays are silently dropped (clean break — no dual-mode).
   *
   * @param windowId - The identifier of the napplet that sent the message
   * @param msg - The raw message (NappletMessage envelopes are processed; other types dropped)
   */
  handleMessage(windowId: string, msg: unknown): void;

  /**
   * Inject a shell-originated event into subscription delivery.
   *
   * @param topic - The event topic tag value
   * @param payload - The event content
   */
  injectEvent(topic: string, payload: unknown): void;

  /** Destroy the runtime, persisting state and clearing all internal state. */
  destroy(): void;

  /** Register a handler for consent requests on destructive signing kinds. */
  registerConsentHandler(handler: ConsentHandler): void;

  /**
   * Register a service handler dynamically after runtime creation.
   * If a handler is already registered for this name, it is replaced.
   *
   * Built-in domains keep their NAP routing. Other domains require the
   * handler's exact messageCapabilities map and an explicit host domain grant.
   * Registration never injects namespace bindings or grants capabilities.
   *
   * @param name - Exact domain name (e.g., 'notify' or a host extension)
   * @param handler - The service handler implementation
   */
  registerService(name: string, handler: ServiceHandler): void;

  /**
   * Unregister a service handler by name. No-op if the name is not registered.
   *
   * @param name - Service name to remove
   */
  unregisterService(name: string): void;

  /**
   * Report whether this runtime currently routes an exact service domain.
   *
   * The runtime copies `RuntimeAdapter.services` once at creation, so a handler
   * added to that object later is not routed until `registerService()` runs.
   * Hosts read this before exposing a domain so advertisement cannot outrun
   * routing.
   *
   * @param name - Exact domain name (e.g., 'webrtc')
   * @returns true while a handler is registered for the name
   * @example
   * ```ts
   * runtime.registerService('webrtc', handler);
   * runtime.hasService('webrtc'); // true
   * ```
   */
  hasService(name: string): boolean;

  /**
   * Clean up all state associated with a napplet window.
   * Removes subscriptions, pending state, and notifies service handlers.
   * Services hear `onWindowDestroyed` at most once per session registration,
   * even when `sessionRegistry.unregister` or a repeated call retires it too.
   * With the permission runtime the source is retired; without it, a source
   * that keeps dispatching is live again and its next destroy notifies.
   *
   * @param windowId - The window to clean up
   */
  destroyWindow(windowId: string): void;

  /**
   * Return the NAP-INC endpoint identifier of a live registered window.
   *
   * The identifier is opaque, runtime-assigned on first use, stable until that
   * registration is replaced or unregistered, and never reused. It is the
   * `sender`/`peer` other napplets see and the only valid `inc.channel.open`
   * target. Handing it to another napplet is a host peer selection: do that
   * only for a peer the host means to make addressable.
   *
   * @param windowId - Internal window identity of the registered napplet
   * @returns The endpoint identifier, or undefined without a live endpoint
   *
   * @example
   * ```ts
   * const target = runtime.getIncEndpointId('window-2');
   * ```
   */
  getIncEndpointId(windowId: string): string | undefined;

  /** Access the identity registry (for shell adapter to read napplet session state). */
  readonly sessionRegistry: SessionRegistry;

  /** Access the ACL state container. */
  readonly aclState: AclStateContainer;

  /** Explicit legacy policy adapter, absent unless supplied by the host. */
  readonly legacyFirewall: LegacyFirewallAdapter | undefined;

  /** Access the manifest cache. */
  readonly manifestCache: ManifestCache;
}

type RuntimeNapHandlers = RuntimeDomainHandlers & {
  relay: (windowId: string, msg: NappletMessage) => void;
  identity: (windowId: string, msg: NappletMessage) => void;
  count: (windowId: string, msg: NappletMessage) => void;
  inc: (windowId: string, msg: NappletMessage) => void;
};

type RuntimeInstanceContext = {
  permissions?: ReturnType<typeof createPermissionRuntime>;
  hooks: RuntimeAdapter;
  serviceRegistry: ServiceRegistry;
  registeredServices: Map<string, ServiceInfo>;
  replayDetector: ReplayDetector;
  subscriptions: Map<string, SubscriptionEntry>;
  eventBuffer: EventBuffer;
  incRuntime: IncRuntime;
  sessionRegistry: SessionRegistry;
  aclState: AclStateContainer;
  firewallState: LegacyFirewallAdapter | undefined;
  manifestCache: ManifestCache;
  consentHandlerRef: { current: ConsentHandler | null };
  windowDestroys: WindowDestroyTracker;
  handleMessage: Runtime['handleMessage'];
  extensions: ReturnType<typeof createServiceExtensionRouter>;
  builtInDomains: ReadonlySet<string>;
};

function createRegisteredServices(serviceRegistry: ServiceRegistry): Map<string, ServiceInfo> {
  const registeredServices = new Map<string, ServiceInfo>();
  for (const [name, handler] of Object.entries(serviceRegistry)) {
    registeredServices.set(name, {
      name: handler.descriptor.name,
      version: handler.descriptor.version,
      description: handler.descriptor.description,
    });
  }
  return registeredServices;
}

function createNapEnvelopeDispatcher(handlers: RuntimeNapHandlers): (windowId: string, envelope: NappletMessage) => void {
  let currentWindowId: string | null = null;
  const napDispatch = createDispatch();
  const adapt = (handler: (windowId: string, msg: NappletMessage) => void): NapHandler => (msg) => {
    if (currentWindowId !== null) handler(currentWindowId, msg);
  };

  // NAP-GAMEPAD proposal #108 defines this domain; older core type unions predate it.
  napDispatch.registerNap('gamepad' as NapDomain, adapt(handlers.gamepad));
  napDispatch.registerNap('relay', adapt(handlers.relay));
  napDispatch.registerNap('identity', adapt(handlers.identity));
  napDispatch.registerNap('count', adapt(handlers.count));
  napDispatch.registerNap('keys', adapt(handlers.keys));
  napDispatch.registerNap('media', adapt(handlers.media));
  napDispatch.registerNap('notify', adapt(handlers.notify));
  napDispatch.registerNap('storage', adapt(handlers.storage));
  napDispatch.registerNap('inc', adapt(handlers.inc));
  napDispatch.registerNap('theme', adapt(handlers.theme));
  napDispatch.registerNap('config', adapt(handlers.config));
  napDispatch.registerNap('resource', adapt(handlers.resource));
  napDispatch.registerNap('cvm', adapt(handlers.cvm));
  napDispatch.registerNap('outbox', adapt(handlers.outbox));
  napDispatch.registerNap('upload', adapt(handlers.upload));
  napDispatch.registerNap('intent', adapt(handlers.intent));
  napDispatch.registerNap('link', adapt(handlers.link));
  napDispatch.registerNap('common', adapt(handlers.common));
  napDispatch.registerNap('lists', adapt(handlers.lists));
  napDispatch.registerNap('serial', adapt(handlers.serial));
  napDispatch.registerNap('ble', adapt(handlers.ble));
  napDispatch.registerNap('webrtc', adapt(handlers.webrtc));
  napDispatch.registerNap('dm', adapt(handlers.dm));
  napDispatch.registerNap('fs', adapt(handlers.fs));
  // NAP-LLM proposal #134 defines this domain; the installed core union predates it.
  napDispatch.registerNap('llm' as NapDomain, adapt(handlers.llm));

  return (windowId, envelope) => {
    currentWindowId = windowId;
    try {
      napDispatch.dispatch(envelope);
    } finally {
      currentWindowId = null;
    }
  };
}

function createMessageHandler(
  hooks: RuntimeAdapter,
  sessionRegistry: SessionRegistry,
  enforceNap: ReturnType<typeof createNapEnforceGate>,
  dispatchNapEnvelope: (windowId: string, envelope: NappletMessage) => void,
  serviceRouting: { builtInDomains: ReadonlySet<string>; extensions: ReturnType<typeof createServiceExtensionRouter> },
  firewallGate: (windowId: string, envelope: NappletMessage, senderCap: string | null) => 'dispatch' | 'drop',
  windowDestroys: WindowDestroyTracker,
  permissions?: ReturnType<typeof createPermissionRuntime>,
): Runtime['handleMessage'] {
  return (windowId: string, msg: unknown): void => {
    if (typeof msg !== 'object' || msg === null || Array.isArray(msg) || !('type' in msg) || typeof msg.type !== 'string') return;
    const envelope = msg as NappletMessage;
    const dotIdx = envelope.type.indexOf('.');
    if (dotIdx === -1) return;
    // Only source-bound sessions may dispatch. The browser adapter registers
    // trusted creation identity independently of the optional NAP-SHELL exchange.
    if (!sessionRegistry.getEntryByWindowId(windowId)) return;
    if (permissions && !permissions.isSourceActive(windowId)) return;
    // A source still dispatching after a cleanup destroy gets its next destroy too (#498).
    windowDestroys.dispatching(windowId);
    const domain = envelope.type.slice(0, dotIdx);
    if (!serviceRouting.builtInDomains.has(domain)) {
      serviceRouting.extensions.handleMessage(windowId, envelope);
      return;
    }
    if (hooks.isDomainAllowed && !hooks.isDomainAllowed(windowId, domain)) return;
    // The migrated LINK service validates its exact destination before invoking
    // shared approval/rate coordination. Unknown methods cannot trigger prompts.
    if (hooks.permissions && domain === 'link') {
      if (envelope.type === 'link.open') dispatchNapEnvelope(windowId, envelope);
      return;
    }
    // Configured hosts cannot expose a built-in interface merely by setting an
    // environment flag. Startup admission supplies the corresponding grant.
    if (permissions && !permissions.hasInterface(windowId, domain)) return;
    if (isIdentityOrThemeMessage(envelope) && !createCanonicalDomainResult(envelope)) return;

    const caps = resolveCapabilitiesNap(envelope);
    if (caps.senderCap) {
      const result = enforceNap(windowId, caps.senderCap as Capability, envelope);
      if (!result.allowed) {
        const intentDenial = createIntentPolicyDenial(envelope);
        if (intentDenial) {
          hooks.sendToNapplet(windowId, intentDenial);
          return;
        }

        const canonicalResult = createCanonicalDomainResult(envelope);
        if (canonicalResult) {
          hooks.sendToNapplet(windowId, canonicalResult);
          return;
        }

        const error = formatDenialReason(result.capability);
        const denial = createDenialResponse(envelope, error);
        if (denial) hooks.sendToNapplet(windowId, denial);
        return;
      }
    }

    // Storage and INC are runtime-owned; CONFIG's service has no operation
    // authorizer. Charge their shared temporal budget here. Coordinated services
    // charge at their validated execution boundary, never twice at dispatch.
    const cleanup = envelope.type === 'inc.unsubscribe' || envelope.type === 'inc.channel.close' || envelope.type === 'config.unsubscribe';
    // NAP-INC 377bf939 Channel management: established channel traffic is
    // authorized once at open and "MUST NOT" be validated per message, so a
    // budget must not silently drop it (#547). `inc.channel.open` stays charged.
    const establishedChannel = isEstablishedIncChannelTraffic(envelope.type);
    if (permissions && !cleanup && !establishedChannel && (domain === 'storage' || domain === 'inc' || domain === 'config')) {
      // NAP-INC 377bf939 requires actual channel lists; NAP-CONFIG bed9cb5b
      // requires snapshots/schema ACKs but defines no budget-denial wire.
      // Observe those reads/registrations until the specs define one;
      // do not invent errors or replace a mandatory snapshot with empty data.
      const observe = envelope.type === 'inc.channel.list' || envelope.type === 'config.get'
        || envelope.type === 'config.subscribe' || envelope.type === 'config.registerSchema';
      const source = sessionRegistry.getEntryByWindowId(windowId);
      const failure = permissions.charge(windowId, envelope.type, observe ? 'observe' : 'enforce');
      // A host diagnostic may synchronously retire or replace the source.
      if (sessionRegistry.getEntryByWindowId(windowId) !== source || !permissions.isSourceActive(windowId)) return;
      if (failure) {
        // NAP-STORAGE 4f4cf0ca and NAP-INC 377bf939 permit correlated
        // error results for exactly these requests. Fire-and-forget stays silent.
        if (envelope.type === 'storage.get' || envelope.type === 'storage.set'
          || envelope.type === 'storage.remove' || envelope.type === 'storage.keys'
          || envelope.type === 'inc.subscribe' || envelope.type === 'inc.channel.open') {
          const error = failure === 'busy' ? 'rate limit exceeded' : 'permission budget unavailable';
          const denial = createDenialResponse(envelope, error);
          if (denial) hooks.sendToNapplet(windowId, denial);
        }
        return;
      }
    }

    // The legacy Firewall gate remains only for hosts without the coordinator;
    // it cannot become a second approver for configured hosts.
    if (!permissions && !establishedChannel) {
      const verdict = firewallGate(windowId, envelope, caps.senderCap);
      if (verdict === 'drop') return;
    }

    dispatchNapEnvelope(windowId, envelope);
  };
}

/**
 * Report whether a message is traffic on an already-open NAP-INC channel.
 * Membership established at `inc.channel.open` is its only authorization.
 */
function isEstablishedIncChannelTraffic(type: string): boolean {
  return type === 'inc.channel.emit' || type === 'inc.channel.broadcast';
}

function createInjectedEvent(hooks: RuntimeAdapter, topic: string, payload: unknown): NostrEvent {
  const uuid = hooks.crypto.randomUUID().replace(/-/g, '').slice(0, 64).padEnd(64, '0');
  return {
    id: uuid,
    pubkey: '0'.repeat(64),
    created_at: Math.floor(Date.now() / 1000),
    kind: 29000,
    tags: [['t', topic]],
    content: JSON.stringify(payload),
    sig: '0'.repeat(128),
  };
}

/**
 * Recipient capability for a shell -> napplet push into a custom domain, or
 * `undefined` when no authorized push route exists. Mirrors the inbound
 * extension router: the domain must be a registered service whose handler
 * declares the exact type in `pushCapabilities` with an existing capability
 * or an explicit `null`.
 */
function resolveExtensionPushCapability(
  domain: string,
  type: string,
  serviceRegistry: ServiceRegistry,
  registeredServices: Map<string, ServiceInfo>,
): Capability | null | undefined {
  if (!/^[a-z][a-z0-9-]*$/.test(domain) || !Object.hasOwn(serviceRegistry, domain) || !registeredServices.has(domain)) {
    return undefined;
  }
  const policies = serviceRegistry[domain].pushCapabilities;
  if (!policies || !Object.hasOwn(policies, type)) return undefined;
  const capability = policies[type];
  if (capability !== null && !ALL_CAPABILITIES.includes(capability)) return undefined;
  return capability;
}

function createServiceRuntimeContext(context: RuntimeInstanceContext): ServiceRuntimeContext {
  const { aclState, builtInDomains, hooks, registeredServices, serviceRegistry, sessionRegistry } = context;
  const isDomainAllowed = hooks.isDomainAllowed;
  const sendToNapplet = hooks.sendToNapplet;
  return Object.freeze({
    resolveDTag(windowId: string): string | undefined {
      return sessionRegistry.getEntryByWindowId(windowId)?.dTag;
    },
    listWindowIds(): readonly string[] {
      return Object.freeze(
        sessionRegistry.getAllEntries().map((entry) => entry.windowId),
      );
    },
    hasCapability(windowId: string, capability: Capability): boolean {
      const entry = sessionRegistry.getEntryByWindowId(windowId);
      return !!entry && aclState.check('', entry.dTag, entry.aggregateHash, capability);
    },
    sendToEligibleNapplet(windowId: string, message: NappletMessage): boolean {
      const entry = sessionRegistry.getEntryByWindowId(windowId);
      if (!entry || typeof message.type !== 'string') return false;
      const dotIndex = message.type.indexOf('.');
      if (dotIndex <= 0) return false;
      const domain = message.type.slice(0, dotIndex);
      try {
        if (!builtInDomains.has(domain)) {
          // Custom-domain pushes need the same explicit host grant as inbound
          // extension routing; an absent hook never means permission-free.
          if (hooks.isDomainAllowed?.(windowId, domain) !== true) return false;
          const capability = resolveExtensionPushCapability(domain, message.type, serviceRegistry, registeredServices);
          if (capability === undefined || aclState.isBlocked('', entry.dTag, entry.aggregateHash)) return false;
          if (capability !== null && !aclState.check('', entry.dTag, entry.aggregateHash, capability)) return false;
          sendToNapplet(windowId, message);
          return true;
        }
        if (isDomainAllowed && !isDomainAllowed(windowId, domain)) return false;
        const { recipientCap } = resolveCapabilitiesNap(message);
        // NAP-GAMEPAD requires source/domain isolation; its ACL checks are optional.
        // Do not fabricate a gamepad:read capability absent from the proposal.
        if (!recipientCap && message.type !== 'gamepad.state') return false;
        if (recipientCap && !aclState.check('', entry.dTag, entry.aggregateHash, recipientCap as Capability)) {
          return false;
        }
        sendToNapplet(windowId, message);
        return true;
      } catch {
        return false;
      }
    },
  });
}

function createRuntimeInstance(context: RuntimeInstanceContext): Runtime {
  const {
    aclState, firewallState, eventBuffer, hooks, incRuntime, manifestCache, registeredServices,
    replayDetector, serviceRegistry, sessionRegistry, subscriptions, consentHandlerRef, extensions, windowDestroys,
  } = context;
  const undeclaredServiceConsents = new Set<string>();
  const attachedServices = new Map<string, ServiceHandler>();
  const serviceLifetimes = new Map<string, object>();
  const serviceContext = createServiceRuntimeContext(context);

  function attachService(name: string, handler: ServiceHandler): void {
    attachedServices.set(name, handler);
    const lifetime = {};
    serviceLifetimes.set(name, lifetime);
    const boundContext: ServiceRuntimeContext = context.permissions ? Object.freeze({ ...serviceContext,
      maxPermissionRequirements: permissionLimits(hooks.permissions).maxRequirements,
      authorizeOperation<T>(windowId: string, operation: string, requirements: readonly PermissionRequirement[],
        execute: (signal: ApprovalSignal) => T | Promise<T>, signal?: ApprovalSignal) {
        return context.permissions!.run(windowId, operation, requirements, () => serviceLifetimes.get(name) === lifetime, execute, 'operation', signal);
      },
    }) : serviceContext;
    try {
      handler.onRegistered?.(boundContext);
    } catch {
      // A failed optional attachment leaves the service safely context-free.
    }
  }

  function detachService(name: string): void {
    const handler = attachedServices.get(name);
    if (!handler) return;
    attachedServices.delete(name);
    serviceLifetimes.delete(name);
    try {
      handler.onUnregistered?.();
    } catch {
      // Service cleanup is best-effort and cannot block runtime teardown.
    }
  }

  for (const [name, handler] of Object.entries(serviceRegistry)) {
    attachService(name, handler);
  }

  return {
    handleMessage: context.handleMessage,
    injectEvent(topic: string, payload: unknown): void {
      eventBuffer.bufferAndDeliver(createInjectedEvent(hooks, topic, payload), null);
    },
    destroy(): void {
      context.permissions?.destroy();
      extensions.destroy();
      registeredServices.clear();
      for (const name of attachedServices.keys()) detachService(name);
      manifestCache.persist();
      aclState.persist();
      firewallState?.persist();
      replayDetector.clear();
      subscriptions.clear();
      incRuntime.clear();
      eventBuffer.clear();
      undeclaredServiceConsents.clear();
    },
    registerConsentHandler(handler: ConsentHandler): void {
      consentHandlerRef.current = handler;
    },
    registerService(name: string, handler: ServiceHandler): void {
      context.permissions?.cancelPending();
      registeredServices.delete(name);
      detachService(name);
      serviceRegistry[name] = handler;
      registeredServices.set(name, {
        name: handler.descriptor.name,
        version: handler.descriptor.version,
        description: handler.descriptor.description,
      });
      attachService(name, handler);
    },
    unregisterService(name: string): void {
      context.permissions?.cancelPending();
      registeredServices.delete(name);
      detachService(name);
      delete serviceRegistry[name];
    },
    hasService: (name: string): boolean => registeredServices.has(name) && Object.hasOwn(serviceRegistry, name),
    destroyWindow(windowId: string): void {
      context.permissions?.close(windowId);
      extensions.destroyWindow(windowId);
      for (const [key] of subscriptions) {
        if (key.startsWith(`${windowId}:`)) {
          subscriptions.delete(key);
          hooks.relayPool?.untrackSubscription(key);
        }
      }
      incRuntime.destroyWindow(windowId);
      windowDestroys.destroyed(windowId);
    },
    getIncEndpointId(windowId: string): string | undefined {
      return incRuntime.endpointId(windowId);
    },
    get sessionRegistry() { return sessionRegistry; },
    get aclState() { return aclState; },
    get legacyFirewall() { return firewallState; },
    get permissions() { return context.permissions?.management; },
    get manifestCache() { return manifestCache; },
  };
}

function createRuntimePermissions(
  hooks: RuntimeAdapter, sessionRegistry: SessionRegistry, aclState: AclStateContainer,
  subscriptions: Map<string, SubscriptionEntry>, serviceRegistry: ServiceRegistry, getIncRuntime: () => IncRuntime | null,
  revokeExtension: (windowId: string) => void,
) {
  return createPermissionRuntime({
    adapter: hooks.permissions!,
    createId: () => hooks.crypto.randomUUID(),
    getSession: (windowId) => sessionRegistry.getEntryByWindowId(windowId),
    focused: (windowId) => hooks.getFocusContext?.(windowId).focused ?? true,
    allowed(windowId, requirements, phase) {
      const entry = sessionRegistry.getEntryByWindowId(windowId);
      if (!entry || aclState.isBlocked('', entry.dTag, entry.aggregateHash)) return false;
      return requirements.every((requirement) => {
        if (phase === 'operation' && requirement.category === 'interface'
          && hooks.isDomainAllowed && !hooks.isDomainAllowed(windowId, requirement.domain)) return false;
        if (requirement.category === 'interface') return true;
        const capability = resolveCapabilitiesNap({ type: requirement.operation }).senderCap;
        return !capability || aclState.check('', entry.dTag, entry.aggregateHash, capability as Capability);
      });
    },
    invalidate(windowId) {
      const windows = windowId === undefined ? sessionRegistry.getAllEntries().map((entry) => entry.windowId) : [windowId];
      for (const id of windows) {
        revokeExtension(id);
        revokeRelaySubscriptions({ hooks, serviceRegistry, subscriptions }, id);
        getIncRuntime()?.revokeWindow(id);
        notifyServicePermissionRevoked(id, serviceRegistry);
      }
    },
  });
}

/**
 * End the runtime-owned routes an ACL revoke or block no longer authorizes, in
 * every live session of the affected principal.
 */
function createAclRevocationObserver(context: {
  hooks: RuntimeAdapter;
  serviceRegistry: ServiceRegistry;
  subscriptions: Map<string, SubscriptionEntry>;
  sessionRegistry: SessionRegistry;
  getPermissions: () => ReturnType<typeof createPermissionRuntime> | undefined;
  getIncRuntime: () => IncRuntime | null;
}): AclMutationObserver {
  const { hooks, serviceRegistry, subscriptions, sessionRegistry } = context;
  return (mutation) => {
    for (const entry of sessionRegistry.getAllEntries()) {
      if (entry.dTag !== mutation.dTag || entry.aggregateHash !== mutation.aggregateHash) continue;
      context.getPermissions()?.cancelWindow(entry.windowId);
      for (const service of Object.values(serviceRegistry)) {
        service.onCapabilityRevoked?.(entry.windowId, mutation.type === 'block' ? null : mutation.capability);
      }
      if (mutation.type === 'block' || mutation.capability === 'relay:read') {
        revokeRelaySubscriptions({ hooks, serviceRegistry, subscriptions }, entry.windowId);
      }
      // INC has its own capabilities (kehto/web#548): each revoke ends only the
      // INC state it authorized; a block ends both.
      const inc = context.getIncRuntime();
      if (mutation.type === 'block') inc?.revokeWindow(entry.windowId);
      else if (mutation.capability === 'inc:channel') inc?.revokeWindow(entry.windowId, 'channels');
      else if (mutation.capability === 'inc:subscribe') inc?.revokeWindow(entry.windowId, 'subscriptions');
    }
  };
}

/**
 * Create a runtime instance with dependency injection via hooks.
 *
 * @param hooks - Host application provides relay pool, auth, config, etc.
 * @returns A Runtime instance ready to handle napplet messages
 *
 * @example
 * ```ts
 * const runtime = createRuntime(hooks);
 * // On incoming message from napplet:
 * runtime.handleMessage(windowId, { type: 'relay.req', id: 'sub1', filters: [] });
 * ```
 */
export function createRuntime(hooks: RuntimeAdapter): Runtime {
  const subscriptions = new Map<string, SubscriptionEntry>();
  const serviceRegistry: ServiceRegistry = { ...hooks.services };
  const registeredServices = createRegisteredServices(serviceRegistry);
  const warnLegacyIgnored = hooks.permissions ? createLegacyIgnoredWarning() : undefined;
  if (hooks.onFirewallEvent || hooks.legacyFirewall) warnLegacyIgnored?.();
  const firewallState = hooks.permissions ? undefined : hooks.legacyFirewall;
  let extensions: ReturnType<typeof createServiceExtensionRouter> | undefined;
  let permissions: ReturnType<typeof createPermissionRuntime> | undefined;
  let incRuntime: IncRuntime | null = null;
  // NAP-INC: a replacement or removed registration is a different endpoint.
  // Its identifier, channels, and subscriptions end with it.
  // kehto/web#498: services hear one destroy per registration, whichever teardown path runs.
  const windowDestroys = createWindowDestroyTracker(serviceRegistry, !!hooks.permissions);
  const sessionRegistry = createSessionRegistry(hooks.onPendingUpdate, (windowId) => {
    incRuntime?.retireEndpoint(windowId);
    firewallState?.resetInitBudget(windowId);
    extensions?.destroyWindow(windowId);
    permissions?.retire(windowId);
    windowDestroys.registered(windowId);
  }, (windowId) => {
    incRuntime?.retireEndpoint(windowId);
    permissions?.retire(windowId);
    if (hooks.permissions) windowDestroys.destroyed(windowId);
  });
  const aclState = createAclState(hooks.aclPersistence, hooks.aclDefaultPolicy ?? 'permissive', createAclRevocationObserver({
    hooks, serviceRegistry, subscriptions, sessionRegistry,
    getPermissions: () => permissions, getIncRuntime: () => incRuntime,
  }), hooks.aclDefaultPolicy !== undefined);
  const manifestCache = createManifestCache(hooks.manifestPersistence);
  const replayDetector = createReplayDetector(
    hooks.getConfigOverrides
      ? () => hooks.getConfigOverrides!().replayWindowSeconds
      : undefined,
  );

  // Shared consent handler ref — lifted to createRuntime scope so the firewall gate
  // can fire it. The gate is built here (outer scope) but registerConsentHandler is
  // called on the runtime instance (inner scope); the ref bridges both closures.
  const consentHandlerRef: { current: ConsentHandler | null } = { current: null };

  // fireConsent: invoked by the gate on 'prompt' decisions (POLICY-02 ask path).
  // On resolution the user's choice is persisted as a per-napplet policy so subsequent
  // messages are NOT re-prompted (T-81-04: bounded consent spam prevention).
  const fireConsent = (windowId: string, napplet: string): void => {
    const handler = consentHandlerRef.current;
    if (!handler) return;
    handler({
      type: 'firewall-policy',
      windowId,
      napplet,
      pubkey: '',
      resolve: (allowed: boolean): void => {
        firewallState?.setPolicy(napplet, allowed ? 'allow' : 'deny');
        firewallState?.persist();
      },
    });
  };

  const enforce = createEnforceGate({
    checkAcl: (pubkey, dTag, aggregateHash, capability) =>
      aclState.check(pubkey, dTag, aggregateHash, capability),
    resolveIdentity: (pubkey) => {
      const entry = sessionRegistry.getEntry(pubkey);
      return entry ? { dTag: entry.dTag, aggregateHash: entry.aggregateHash } : undefined;
    },
    onAclCheck: hooks.onAclCheck,
  });

  const enforceNap = createNapEnforceGate({
    checkAcl: (pubkey, dTag, aggregateHash, capability) =>
      aclState.check(pubkey, dTag, aggregateHash, capability),
    resolveIdentityByWindowId: (windowId) => {
      const entry = sessionRegistry.getEntryByWindowId(windowId);
      return entry
        ? { dTag: entry.dTag, aggregateHash: entry.aggregateHash }
        : undefined;
    },
    onAclCheck: hooks.onAclCheck,
  });

  if (hooks.permissions) {
    permissions = createRuntimePermissions(hooks, sessionRegistry, aclState, subscriptions, serviceRegistry, () => incRuntime,
      (windowId) => extensions?.revokeWindow(windowId));
  }

  incRuntime = createIncRuntime(
    hooks,
    sessionRegistry,
    (targetWindowId, message) => enforceNap(targetWindowId, 'inc:channel', message).allowed,
  );

  const firewallGate = createFirewallGate({ firewallState, sessionRegistry, hooks, fireConsent });

  const eventBuffer = createEventBuffer(
    hooks.sendToNapplet,
    sessionRegistry,
    enforce,
    subscriptions,
    hooks.getConfigOverrides
      ? () => hooks.getConfigOverrides!().ringBufferSize ?? RING_BUFFER_SIZE
      : undefined,
  );

  aclState.load();
  firewallState?.load();
  manifestCache.load();

  const domainHandlers = createRuntimeDomainHandlers({ hooks, serviceRegistry, sessionRegistry, aclState });
  const napHandlers: RuntimeNapHandlers = {
    relay: createRelayHandler({ hooks, serviceRegistry, subscriptions, eventBuffer, replayDetector,
      getSource: (windowId) => permissions && !permissions.isSourceActive(windowId) ? undefined : sessionRegistry.getEntryByWindowId(windowId),
      canReadRelay(windowId) {
        const entry = sessionRegistry.getEntryByWindowId(windowId);
        return !!entry && aclState.check('', entry.dTag, entry.aggregateHash, 'relay:read');
      },
      ...(permissions ? { maxPermissionRequirements: permissionLimits(hooks.permissions).maxRequirements } : {}),
      authorizeOperation: permissions ? (windowId, operation, requirements, execute, signal) =>
        permissions.run(windowId, operation, requirements,
          () => !!sessionRegistry.getEntryByWindowId(windowId), execute, 'operation', signal) : undefined,
    }),
    identity: createIdentityHandler({ hooks, serviceRegistry }),
    count: createCountHandler({ hooks, serviceRegistry }),
    inc: incRuntime.handleMessage,
    ...domainHandlers,
  };
  const dispatchNapEnvelope = createNapEnvelopeDispatcher(napHandlers);
  // Shell is adapter-owned; signer is intentionally retired by NIP-5D.
  const builtInDomains = new Set([...Object.keys(napHandlers), 'shell', 'signer']);
  extensions = createServiceExtensionRouter({
    hooks, services: serviceRegistry, registrations: registeredServices,
    sessions: sessionRegistry, acl: aclState, enforce: enforceNap, firewall: firewallGate, permissions,
  });
  const handleMessage = createMessageHandler(hooks, sessionRegistry, enforceNap, dispatchNapEnvelope, { builtInDomains, extensions }, firewallGate, windowDestroys, permissions);

  return createRuntimeInstance({
    hooks,
    serviceRegistry,
    registeredServices,
    replayDetector,
    subscriptions,
    eventBuffer,
    incRuntime,
    sessionRegistry,
    aclState,
    firewallState,
    manifestCache,
    consentHandlerRef,
    windowDestroys,
    handleMessage,
    extensions,
    permissions,
    builtInDomains,
  });
}

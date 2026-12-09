import type { NappletMessage } from '@napplet/core';
import { ALL_CAPABILITIES, type Capability } from '@kehto/acl/capabilities';
import { isExtensionDomain, validateExtensionCapability, type ExtensionCapability } from '@kehto/acl';
import type { AclStateContainer } from './acl-state.js';
import type { SessionRegistry } from './session-registry.js';
import type { RuntimeAdapter, ServiceHandler, ServiceInfo, ServiceRegistry } from './types.js';
import type { createNapEnforceGate } from './enforce.js';
import type { createPermissionRuntime } from './permission-runtime.js';
import { snapshotApprovalEnvelope } from './approval-envelope.js';

interface ExtensionContext {
  hooks: RuntimeAdapter;
  services: ServiceRegistry;
  registrations: Map<string, ServiceInfo>;
  sessions: SessionRegistry;
  acl: AclStateContainer;
  enforce: ReturnType<typeof createNapEnforceGate>;
  firewall: (windowId: string, message: NappletMessage, capability: string | null, respond?: boolean) => 'dispatch' | 'drop';
  permissions?: ReturnType<typeof createPermissionRuntime>;
}

/** Names that start with `x-` are experimental and must pass the extension policy. */
function claimsExtension(name: string): boolean {
  return name.startsWith('x-');
}

type ExtensionPolicy = Capability | ExtensionCapability | null;

function domainOf(type: string): string | null {
  const dot = type.indexOf('.');
  if (dot <= 0 || dot === type.length - 1) return null;
  const domain = type.slice(0, dot);
  return /^[a-z][a-z0-9-]*$/.test(domain) ? domain : null;
}

/**
 * Resolve an own declared policy for one exact type.
 *
 * Undefined, inherited values, and unknown capability strings never mean
 * permission-free; only an explicit `null` opts out of the extra ACL. Extension
 * capabilities (`x-<domain>:<action>`) are accepted only for their own `x-`
 * domain, so an extension cannot borrow another domain's grant.
 */
function declaredPolicy(
  policies: Readonly<Record<string, ExtensionPolicy>> | undefined,
  type: string,
  domain: string,
): { readonly capability: ExtensionPolicy } | null {
  if (!policies || !Object.hasOwn(policies, type)) return null;
  const capability = policies[type];
  if (capability === null) return { capability };
  if (typeof capability !== 'string') return null;
  // x- domains may gate only on their own x- capabilities, never a built-in one.
  if (claimsExtension(domain)) {
    return isExtensionDomain(domain) && validateExtensionCapability(capability, domain) === null ? { capability } : null;
  }
  if ((ALL_CAPABILITIES as readonly string[]).includes(capability)) return { capability };
  return null;
}

/** Internal route for host-defined contracts outside the built-in NAP domains. */
export function createServiceExtensionRouter(context: ExtensionContext) {
  const { hooks, services, registrations, sessions, acl, enforce, firewall } = context;
  const windowLifetimes = new Map<string, object>();
  const replay = new Map<string, Set<string>>();

  function handlerFor(domain: string): ServiceHandler | null {
    return Object.hasOwn(services, domain) ? services[domain] : null;
  }

  function handleMessage(windowId: string, message: NappletMessage): void {
    if (context.permissions) {
      const captured = snapshotApprovalEnvelope(message);
      if (!captured) return;
      message = captured;
    }
    const domain = domainOf(message.type);
    if (!domain || (claimsExtension(domain) && !isExtensionDomain(domain))) return;
    const handler = handlerFor(domain);
    if (!handler) return;
    const policies = handler.messageCapabilities;
    const policy = declaredPolicy(policies, message.type, domain);
    if (!policies || !policy) return;
    const { capability } = policy;
    const session = sessions.getEntryByWindowId(windowId);
    const registration = registrations.get(domain);
    if (!session || !registration) return;
    const allowed = () => hooks.isDomainAllowed?.(windowId, domain) === true
      && !acl.isBlocked('', session.dTag, session.aggregateHash)
      && (capability === null || enforce(windowId, capability, message).allowed);
    if (!allowed()) return;
    if (!context.permissions && firewall(windowId, message, capability, false) === 'drop') return;

    let lifetime = windowLifetimes.get(windowId);
    if (!lifetime) {
      lifetime = {};
      windowLifetimes.set(windowId, lifetime);
    }
    const sourceCurrent = () => registrations.get(domain) === registration && services[domain] === handler
      && handler.messageCapabilities === policies && Object.hasOwn(policies, message.type)
      && policies[message.type] === capability
      && sessions.getEntryByWindowId(windowId) === session && allowed();
    const current = () => sourceCurrent() && windowLifetimes.get(windowId) === lifetime;
    // x- replies are exactly one `<type>.result`; anything else is a push and
    // must go through pushCapabilities (the callback is not a push channel).
    const extension = claimsExtension(domain);
    let replied = false;
    const sender = (active: () => boolean, eligible = current) => (response: NappletMessage) => {
      if (extension && (replied || response?.type !== `${message.type}.result`)) return;
      if (!eligible() || !active()) return;
      if (!response || typeof response.type !== 'string' || !response.type.startsWith(`${domain}.`)
        || response.type.length <= domain.length + 1) return;
      replied = true;
      hooks.sendToNapplet(windowId, response);
    };
    let dispatched = false;
    const dispatch = (active: () => boolean) => { dispatched = true; handler.handleMessage(windowId, message, sender(active)); };
    if (!context.permissions) { dispatch(() => true); return; }
    const id = (message as NappletMessage & { id?: unknown }).id;
    if (id !== undefined) {
      if (typeof id !== 'string' || id.length === 0 || id.length > 256) return;
      let seen = replay.get(windowId);
      if (!seen) { seen = new Set(); replay.set(windowId, seen); }
      const key = JSON.stringify([message.type, id]);
      if (seen.has(key) || seen.size >= 4096) return;
      seen.add(key);
    }
    // The host owns extension error contracts, including whether a reply exists.
    void context.permissions.run(windowId, message.type, [{ category: 'interface', domain,
      operation: 'access', scope: { kind: 'exact', value: domain } }], current,
    (signal) => dispatch(() => !signal.aborted)).then((outcome) => {
      if (!dispatched && outcome.status !== 'executed' && sourceCurrent()) {
        handler.onPermissionDenied?.(windowId, message, outcome.status, sender(() => true, sourceCurrent));
      }
    }).catch(() => {});
  }

  /**
   * Deliver one host-initiated message for an `x-` extension domain.
   *
   * The pushing handler must be the live registration for the message's own
   * domain and must declare the exact type in `pushCapabilities`. Delivery then
   * requires the live session, domain grant, block and own-domain ACL checks
   * that every custom-domain push gets. Pushes are host-initiated, so they run
   * no approval prompt, rate budget or legacy firewall evaluation; a revoked
   * permission invalidates the source instead. Denials are silent.
   */
  function push(owner: string, handler: ServiceHandler, windowId: string, message: NappletMessage): boolean {
    if (!message || typeof message.type !== 'string') return false;
    const domain = domainOf(message.type);
    if (!domain || domain !== owner || !isExtensionDomain(domain)) return false;
    if (handlerFor(domain) !== handler || !registrations.has(domain)) return false;
    const policy = declaredPolicy(handler.pushCapabilities, message.type, domain);
    if (!policy) return false;
    const session = sessions.getEntryByWindowId(windowId);
    if (!session) return false;
    if (hooks.isDomainAllowed?.(windowId, domain) !== true) return false;
    if (acl.isBlocked('', session.dTag, session.aggregateHash)) return false;
    if (policy.capability !== null && !enforce(windowId, policy.capability, message).allowed) return false;
    hooks.sendToNapplet(windowId, message);
    return true;
  }

  return {
    handleMessage,
    push,
    destroyWindow(windowId: string): void { windowLifetimes.delete(windowId); replay.delete(windowId); },
    revokeWindow(windowId: string): void { windowLifetimes.delete(windowId); },
    destroy(): void { windowLifetimes.clear(); replay.clear(); },
  };
}

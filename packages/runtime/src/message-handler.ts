/** Napplet ingress: source binding, domain gates, ACL, dispatch budget and legacy gate. */
import type { NappletMessage } from '@napplet/core';
import type { Capability } from '@kehto/acl/capabilities';

import type { Runtime } from './runtime.js';
import type { RuntimeAdapter } from './types.js';
import type { SessionRegistry } from './session-registry.js';
import type { WindowDestroyTracker } from './service-dispatch.js';
import type { createServiceExtensionRouter } from './service-extensions.js';
import type { createPermissionRuntime } from './permission-runtime.js';
import { createNapEnforceGate, resolveCapabilitiesNap, formatDenialReason } from './enforce.js';
import { createDenialResponse } from './legacy-firewall-gate.js';
import { createCanonicalDomainResult, createIntentPolicyDenial, isIdentityOrThemeMessage } from './domain-results.js';

export function createMessageHandler(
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
    // NAP-INC 005a70f Channel management: "After open, the runtime MUST NOT
    // re-authorize individual channel messages", and a limit "MUST NOT silently
    // drop a channel message". Established traffic is unbudgeted here (#547);
    // `inc.channel.open` stays charged.
    const establishedChannel = isEstablishedIncChannelTraffic(envelope.type);
    if (permissions && !cleanup && !establishedChannel && (domain === 'storage' || domain === 'inc' || domain === 'config')) {
      // NAP-INC 005a70f requires actual channel lists; NAP-CONFIG bed9cb5b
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
        // NAP-STORAGE 4f4cf0ca and NAP-INC 005a70f permit correlated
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

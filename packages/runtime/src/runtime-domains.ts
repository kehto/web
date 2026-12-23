import { createDispatch, type NappletMessage, type NapHandler, type NapDomain } from '@napplet/core';
import { permissionLimits } from '@kehto/firewall';
import type { RuntimeAdapter, ServiceRegistry } from './types.js';
import type { AclStateContainer } from './acl-state.js';
import type { SessionRegistry } from './session-registry.js';
import type { createPermissionRuntime } from './permission-runtime.js';
import type { ReplayDetector } from './replay.js';
import type { EventBuffer, SubscriptionEntry } from './event-buffer.js';
import type { IncRuntime } from './inc-handler.js';
import { createRelayHandler } from './relay-handler.js';
import { createIdentityHandler } from './identity-handler.js';
import { createCountHandler } from './count-handler.js';
import { createRuntimeDomainHandlers, type RuntimeDomainHandlers } from './domain-handlers.js';

interface RuntimeDomains {
  hooks: RuntimeAdapter;
  serviceRegistry: ServiceRegistry;
  subscriptions: Map<string, SubscriptionEntry>;
  eventBuffer: EventBuffer;
  replayDetector: ReplayDetector;
  permissions?: ReturnType<typeof createPermissionRuntime>;
  sessionRegistry: SessionRegistry;
  aclState: AclStateContainer;
  incRuntime: IncRuntime;
}

type RuntimeNapHandlers = RuntimeDomainHandlers & {
  relay: (windowId: string, msg: NappletMessage) => void;
  identity: (windowId: string, msg: NappletMessage) => void;
  count: (windowId: string, msg: NappletMessage) => void;
  inc: (windowId: string, msg: NappletMessage) => void;
};

function createNapEnvelopeDispatcher(handlers: RuntimeNapHandlers): (windowId: string, envelope: NappletMessage) => void {
  let currentWindowId: string | null = null;
  const napDispatch = createDispatch();
  const adapt = (handler: (windowId: string, msg: NappletMessage) => void): NapHandler => (msg) => {
    if (currentWindowId !== null) handler(currentWindowId, msg);
  };

  // NAP-GAMEPAD proposal #108 defines this domain; older core type unions predate it.
  napDispatch.registerNap('gamepad' as NapDomain, adapt(handlers.gamepad));
  // The pinned NAP-FLOW draft predates its published core domain union.
  napDispatch.registerNap('flow' as NapDomain, adapt(handlers.flow));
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

/** Construct the fixed routes and the set of names unavailable to extensions together. */
export function createRuntimeDomains(context: RuntimeDomains) {
  const { hooks, serviceRegistry, subscriptions, eventBuffer, replayDetector,
    permissions, sessionRegistry, aclState, incRuntime } = context;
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
  return { builtInDomains, dispatchNapEnvelope };
}

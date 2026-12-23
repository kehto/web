import type { AclStateContainer } from '../acl-state.js';
import type { SessionRegistry } from '../session-registry.js';
import type { RuntimeAdapter } from '../types.js';
import type { FlowTarget } from './types.js';

interface FlowPolicy {
  hooks: RuntimeAdapter;
  sessionRegistry: SessionRegistry;
  aclState: AclStateContainer;
  permissions?: {
    isSourceActive(windowId: string): boolean;
    hasInterface(windowId: string, domain: string): boolean;
  };
}

/** Pin both the registration object and the transport. A reused window id is insufficient. */
export function bindFlowTarget(policy: FlowPolicy, windowId: string, attached: () => boolean): FlowTarget | null {
  const { hooks, sessionRegistry, aclState, permissions } = policy;
  const entry = sessionRegistry.getEntryByWindowId(windowId);
  if (!entry || entry.provenance !== 'nip-5d' || typeof entry.dTag !== 'string' || !entry.aggregateHash) return null;
  const transport = hooks.captureFlowTransport?.(windowId);
  if (!transport?.supportsTransfer) return null;
  return {
    supportsTransfer: transport.supportsTransfer,
    isCurrent: () => sessionRegistry.getEntryByWindowId(windowId) === entry && transport.isCurrent(),
    isAllowed: () => attached() && hooks.isDomainAllowed?.(windowId, 'flow') === true
      && !aclState.isBlocked(entry.pubkey, entry.dTag, entry.aggregateHash)
      && (!permissions || (permissions.isSourceActive(windowId) && permissions.hasInterface(windowId, 'flow'))),
    post: (message, transfer) => transport.post(message, transfer),
  };
}

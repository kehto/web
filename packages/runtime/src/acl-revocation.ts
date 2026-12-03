import type { AclMutationObserver } from './acl-state.js';
import type { SubscriptionEntry } from './event-buffer.js';
import type { IncRuntime } from './inc-handler.js';
import type { createPermissionRuntime } from './permission-runtime.js';
import { revokeRelaySubscriptions } from './relay-handler.js';
import type { SessionRegistry } from './session-registry.js';
import type { RuntimeAdapter, ServiceRegistry } from './types.js';

/**
 * End the runtime-owned routes an ACL revoke or block no longer authorizes, in
 * every live session of the affected principal.
 *
 * @param context - Runtime collaborators; late-bound ones are read through getters
 * @returns The observer to pass to `createAclState`
 * @example
 * ```ts
 * const observer = createAclRevocationObserver({ hooks, serviceRegistry, subscriptions, sessionRegistry,
 *   getPermissions: () => permissions, getIncRuntime: () => incRuntime });
 * ```
 */
export function createAclRevocationObserver(context: {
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

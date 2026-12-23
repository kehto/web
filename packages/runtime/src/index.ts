// @kehto/runtime — Browser-agnostic protocol engine for the napplet protocol.

export type {
  RuntimeAdapter,
  SendToNapplet,
  RelayPoolAdapter,
  RelaySubscriptionHandle,
  CacheAdapter,
  AuthAdapter,
  Signer,
  ConfigAdapter,
  HotkeyAdapter,
  AclPersistence,
  ManifestPersistence,
  StatePersistence,
  CryptoAdapter,
  WindowManagerAdapter,
  RelayConfigAdapter,
  DmAdapter,
  ConsentRequest,
  ConsentHandler,
  SessionEntry,
  NappKeyEntry,  // @deprecated — use SessionEntry
  PendingUpdate,
  PendingUpdateNotifier,
  ManifestCacheEntry,
  AclEntryExternal,
  AclCheckEvent,
  FirewallEvent,
  ServiceHandler,
  ServiceRuntimeContext,
  ServiceRegistry,
  CompatibilityReport,
  ServiceInfo,
  ShellSecretPersistence,
  GuidPersistence,
  HashVerifierAdapter,
  VerificationCacheEntry,
  RuntimeConfigOverrides,
  NappletMessage,
} from './types.js';
export { isRelayPlanningServiceHandler } from './service-types.js';
export { createFlowService } from './flow/service.js';
export { inspectFlowPayload } from './flow/upstream/payload.js';
export type {
  FlowCancellation, FlowCancelReason, FlowCloseReason, FlowDescriptor, FlowInboundMessage, FlowObserver, FlowOpenOptions, FlowPull, FlowResult, FlowSignal,
  FlowService, FlowServiceOptions, FlowTarget, FlowTransferOptions, FlowTransport, FlowValue, HostFlowHandle,
} from './flow/types.js';
export type { RelayOperationPlan, RelayPlanningServiceHandler } from './service-types.js';
export { RELAY_SERVICE_UNAVAILABLE, relayPlanFailureReason } from './relay-failure.js';

export { createEnforceGate, createNapEnforceGate, resolveCapabilitiesNap, formatDenialReason } from './enforce.js';
export type { EnforceResult, EnforceConfig, NapEnforceConfig, IdentityResolver, AclChecker, NapMessage } from './enforce.js';

export { createSessionRegistry, createNappKeyRegistry } from './session-registry.js';
export type { SessionRegistry, NappKeyRegistry } from './session-registry.js';

export { createAclState } from './acl-state.js';
export type { AclMutation, AclMutationObserver, AclStateContainer } from './acl-state.js';

export type { LegacyFirewallAdapter, LegacyFirewallObservation } from './legacy-firewall-adapter.js';
export type { TemporalPolicy, TemporalObservation, TemporalDecision } from './temporal-policy.js';
export type { PermissionAdapter, PermissionRateEvent, RuntimePermissions, PermissionAdmission, PermissionAdmissionRequest } from './permission-runtime.js';
export type { PermissionPersistence, PermissionStorageFailure } from './permission-state.js';
export type { ApprovalAnswer, ApprovalPrompt, ApprovalSignal, ApprovalCancellation, ApprovalOutcome, ApprovalFailure } from './approval-coordinator.js';
export { DEFAULT_RULE_GRANT_PREFIX } from './approval-coordinator.js';
export type { PermissionPrincipal, PermissionRequirement, PermissionRequest, PermissionScope, PermissionGrant, PermissionLimits, PermissionPolicyOptions } from '@kehto/firewall';
export {
  createPermissionRules, permissionRuleSubject, resolvePermissionRule, setPermissionRule,
  serializePermissionRules, deserializePermissionRules, MAX_PERMISSION_REQUIREMENTS,
  MAX_PERMISSION_REQUIREMENTS_CEILING, MAX_PERMISSION_GRANTS, MAX_PERMISSION_GRANTS_CEILING,
  MAX_PERMISSION_GRANTS_PER_PRINCIPAL, permissionLimits,
} from '@kehto/firewall';
export type {
  PermissionRuleAction, PermissionRuleScope, PermissionRules, PermissionRuleTarget,
  PermissionRulesLoadResult,
} from '@kehto/firewall';

export { createManifestCache } from './manifest-cache.js';
export type { ManifestCache } from './manifest-cache.js';

export { createReplayDetector } from './replay.js';
export type { ReplayDetector } from './replay.js';

export { createEventBuffer, matchesFilter, matchesAnyFilter, RING_BUFFER_SIZE } from './event-buffer.js';
export type { EventBuffer, SubscriptionEntry } from './event-buffer.js';

export {
  createRelayEventResult,
  createRelayEventResultWithHints,
  relayEventResultFromCarrier,
} from './relay-result.js';
export type { RelayEventCarrier, RelayEventResult, RelayEventSidecar } from './relay-result.js';

export { createRuntime } from './runtime.js';
export type { Runtime } from './runtime.js';

export { handleStorageNap, cleanupNappState } from './state-handler.js';

export { routeServiceMessage, notifyServiceWindowDestroyed } from './service-dispatch.js';

export {
  createUnrecognizedTypeDiagnostic,
  KEHTO_UNRECOGNIZED_MESSAGE_TYPE,
  UNRECOGNIZED_TYPE_WARNING_LIMIT,
} from './unrecognized-type.js';
export type { IgnoreUnrecognizedType, UnrecognizedTypeDiagnosticOptions } from './unrecognized-type.js';

export type { Capability } from '@kehto/acl/capabilities';
export { ALL_CAPABILITIES } from '@kehto/acl/capabilities';
export type { ServiceDescriptor } from './types.js';

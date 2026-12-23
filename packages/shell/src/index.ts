
// Factory function — main entry point
export { createShellBridge, MAX_DEFERRED_MESSAGES, NAPPLET_HELLO } from './shell-bridge.js';
export { denyNappletControllerAccess } from './gamepad-policy.js';
export type { ShellBridge, ShellBridgeOptions, ShellBridgeExperimentalOptions, RuntimeWorkerStats } from './shell-bridge.js';
export {
  DEFAULT_RUNTIME_WORKER_POLICY,
  RUNTIME_WORKER_POLICY_CEILINGS,
  resolveRuntimeWorkerPolicy,
} from './runtime-link.js';
export type { LinkEndpoint, PlacedServiceLink, RuntimePlacement, RuntimeWorkerPolicy, ServicePlacement } from './runtime-link.js';
export type { ServiceWorkerFailure, ServiceWorkerOptions, ServiceWorkerStats } from './runtime-service-host.js';
export type { PlacedServiceDescription, RuntimeToService, ServiceToRuntime, HostToService, ServiceToHost } from './runtime-service-link.js';
export { relayExecutionFailure, SERVICE_ROUTES_EVICTED_WARNING_ID, SERVICE_WORKER_FAILED_WARNING_ID } from './runtime-service-forward.js';
export { dedicatedWorkerScope, startServiceWorker, SERVICE_WORKER_CAPABILITY_WARNING_ID } from './service-worker-core.js';
export type { ServiceWorkerSetup, ServiceWorkerSetupContext, ServiceWorkerSetupFunction } from './service-worker-core.js';
export type { PlacedServices, RuntimeWorkerHandle, RuntimeWorkerOptions, RuntimeWorkerPersistFailure } from './runtime-worker-host.js';
export type { RuntimeWorkerSetup, RuntimeWorkerSetupContext, RuntimeWorkerSetupFunction } from './runtime-worker-setup.js';
export { RUNTIME_WORKER_OBSERVER_WARNING_ID } from './runtime-worker-bridge.js';
export { startRuntimeWorker } from './runtime-worker-core.js';
export { createFlowService } from '@kehto/runtime';
export type {
  FlowCancelReason, FlowCloseReason, FlowDescriptor, FlowObserver, FlowOpenOptions, FlowResult,
  FlowService, FlowServiceOptions, FlowTransferOptions, FlowValue, HostFlowHandle,
} from '@kehto/runtime';
export type { NappletFrameObservation } from './nip5d-transport.js';
export {
  injectNappletNamespacePrelude,
  renderNappletNamespacePrelude,
} from './napplet-namespace.js';
export type { NappletNamespacePreludeOptions } from './napplet-namespace.js';
export { normalizeIntentUri } from './intent-uri.js';
export type { NormalizedIntentUri } from './intent-uri.js';
export { buildNappletCsp, injectNappletCsp, renderNappletCspMeta, classifyBrowserRemoteSources } from './napplet-csp.js';
export type { NappletCspDirective, NappletCspDirectives, NappletCspOptions } from './napplet-csp.js';
export type { BrowserLaunchMode, BrowserRemoteSource } from './napplet-csp.js';
export { admitBrowserDocument } from './browser-admission.js';
export type { BrowserAdmissionRequest, BrowserAdmissionResult, BrowserAdmissionCommit, BrowserAdmissionOmission } from './browser-admission.js';
export { createBrowserApprovalUi, DEFAULT_PROMPT_OPEN_ORIGINS } from './browser-approval-ui.js';
export type { BrowserApprovalUi, BrowserApprovalUiOptions, BrowserApprovalRules } from './browser-approval-ui.js';
export { BROWSER_APPROVAL_UI_STYLES } from './browser-approval-styles.js';
export { prepareNappletSrcdoc } from './napplet-srcdoc.js';
export { assertNappletHasNoFrame, nappletMarkupHasFrame } from './napplet-frame-scan.js';
export { assertNappletHasNoResourceHint, nappletMarkupHasResourceHint } from './napplet-hint-scan.js';
export type { NappletCompatOptions } from './napplet-compat.js';
export type { NappletExperimentalOptions } from './napplet-experimental.js';
export { REALM_LOCK_OPT_OUT_WARNING_ID, resolveNappletRealmLocks } from './napplet-realm-lock-defaults.js';
export type { ResolvedNappletRealmLocks } from './napplet-realm-lock-defaults.js';
export { assertNappletFramePolicy, installNappletFramePolicy, hasNappletFramePolicy, NAPPLET_FRAME_POLICY, renderNappletFramePolicyMeta } from './frame-policy.js';
export {
  denyNappletReferrer, hasNappletReferrerPolicy, hasNappletReferrerPolicyMeta, NAPPLET_REFERRER_POLICY, renderNappletHostBase, renderNappletReferrerPolicyMeta,
} from './napplet-url-privacy.js';
export type { NappletSrcdocOptions } from './napplet-srcdoc.js';

// Hooks adapter — for advanced integrators who need to customize the adapter
export { adaptHooks } from './hooks-adapter.js';
export { randomUUID } from './random-uuid.js';
export type { BrowserDeps, StorageLike } from './hooks-adapter.js';

// Protocol types (re-exported from @napplet/core + @kehto/runtime).
// Phase 24 DRIFT-01: former @napplet/core compatibility shim deleted; legacy
// NIP-01 constants no longer re-exported. Shell consumers import Capability +
// ALL_CAPABILITIES from @kehto/runtime (sourced from @kehto/acl/capabilities).
export type { NostrEvent, NostrFilter, NappletMessage } from '@napplet/core';
export type { Capability } from '@kehto/runtime';
export { ALL_CAPABILITIES } from '@kehto/runtime';

// Types for host app integration (shell-specific)
export type {
  ShellAdapter,
  ShellCapabilities,
  ShellEnvironment,
  RelayPoolHooks,
  RelayPoolLike,
  RelayConfigHooks,
  WindowManagerHooks,
  AuthHooks,
  ConfigHooks,
  HotkeyHooks,
  WorkerRelayHooks,
  WorkerRelayLike,
  CryptoHooks,
  DmHooks,
  UploadHooks,
  UploadBackendLike,
  IntentHooks,
  LinkHooks,
  CommonHooks,
  ListsHooks,
  SerialHooks,
  BleHooks,
  WebrtcHooks,
  LlmHooks,
  ShellDomainState,
  CapabilityHooks,
  SessionEntry,
  NappKeyEntry,  // @deprecated — use SessionEntry
  AclEntry,
  AclCheckEvent,
  FirewallEvent,
  UnroutedMessageInfo,
  NappletRevocation,
  NappletRevocationReason,
  NappletMessageDecision,
  ServiceDescriptor,
  ServiceHandler,
  ServiceRegistry,
} from './types.js';

// Shell initialization — capability construction for shell.ready / shell.init handshake
export { buildShellCapabilities, getShellDomainState, resolveShellEnvironment } from './shell-init.js';

export { sessionRegistry, nappKeyRegistry } from './session-registry.js';
export type { PendingUpdate, SessionRegistry } from './session-registry.js';

// Standalone utilities (usable without full shell)
export { originRegistry } from './origin-registry.js';
export type { NappletMessageTarget, OriginIdentity, OriginRegistry } from './origin-registry.js';
export type { TemporalPolicy, TemporalObservation, TemporalDecision, PermissionAdapter, PermissionRateEvent, PermissionPrincipal, ApprovalPrompt, ApprovalAnswer, ApprovalSignal, ApprovalCancellation, PermissionPersistence, PermissionStorageFailure, RuntimePermissions } from '@kehto/runtime';
export type { PermissionAdmission, PermissionAdmissionRequest, ApprovalFailure } from '@kehto/runtime';
export { audioManager } from './audio-manager.js';
export type { AudioManager, AudioSource } from './audio-manager.js';
export { manifestCache } from './manifest-cache.js';
export type { ManifestCache, ManifestCacheEntry } from './manifest-cache.js';
export type { AclStore } from './acl-store.js';

// Enforcement gate (re-exported from @kehto/runtime for backwards compatibility)
export { createEnforceGate, createNapEnforceGate, formatDenialReason } from '@kehto/runtime';
export type { EnforceResult, EnforceConfig, NapEnforceConfig, IdentityResolver, AclChecker, NapMessage } from '@kehto/runtime';
// ConsentRequest canonical definition re-exported from @kehto/runtime
export type { ConsentRequest } from '@kehto/runtime';

// Topic constants for shell command routing
export { TOPICS } from './topics.js';
export type { TopicKey, TopicValue } from './topics.js';

export { createIdentityProxy } from './identity-proxy.js';
export type { IdentityProxy, IdentityProxyDeps, ProxyOriginRegistry } from './identity-proxy.js';
export { createThemeProxy } from './theme-proxy.js';
export type { ThemeProxy, ThemeProxyDeps } from './theme-proxy.js';
export { createKeysProxy } from './keys-proxy.js';
export type { KeysProxy, KeysProxyDeps } from './keys-proxy.js';
export { createMediaProxy } from './media-proxy.js';
export type { MediaProxy, MediaProxyDeps } from './media-proxy.js';
export { createNotifyProxy } from './notify-proxy.js';
export type { NotifyProxy, NotifyProxyDeps } from './notify-proxy.js';

export type {
  ResourceBytesRequest,
  ResourceInfo,
  ResourceInfoError,
  ResourceInfoRequest,
  ResourceInfoResult,
  ResourceBytesManyRequest,
  ResourceBytesManyItem,
  ResourceCancelRequest,
  ResourceBytesResult,
  ResourceBytesManyResult,
  ResourceBytesError,
  ResourceBytesManyError,
  ResourceErrorCode,
  ResourceRequestId,
  ResourceInbound,
  ResourceOutbound,
} from './types/internal-resource.js';

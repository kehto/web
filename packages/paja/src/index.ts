/**
 * @kehto/paja — Single-window development runtime for local napplet authoring.
 *
 * The development runtime loads an app-provided target URL in a Kehto-owned
 * iframe so the app keeps its own framework HMR. The CLI may spawn a command,
 * but the target URL remains explicit to avoid framework-specific URL guessing.
 *
 * @example
 * ```ts
 * import { normalizePajaOptions, createPajaHostConfig } from '@kehto/paja';
 *
 * const options = normalizePajaOptions({
 *   targetUrl: 'http://127.0.0.1:5173',
 *   command: { mode: 'argv', argv: ['pnpm', 'vite', '--host', '127.0.0.1'] },
 * });
 *
 * const hostConfig = createPajaHostConfig(options);
 * // hostConfig.chrome.topBar === true
 * // hostConfig.target.hmrStrategy === 'iframe-target-url'
 * ```
 *
 * @module
 * @packageDocumentation
 */

export { normalizePajaMultiplayer } from './multiplayer-config.js';
export type { PajaMultiplayerConfig, PajaIceServer } from './multiplayer-config.js';

export {
  loadPajaConfigFile,
  mergePajaRawOptions,
  resolvePajaRawOptions,
} from './config-file.js';
export {
  PAJA_SIMULATION_DOMAINS,
  PajaSimulationError,
  normalizePajaSimulation,
  summarizePajaSimulation,
} from './simulation.js';
export {
  DEFAULT_PAJA_HOST,
  DEFAULT_PAJA_PORT,
  DEFAULT_PAJA_WINDOW_ID,
  DEFAULT_PAJA_DTAG,
  DEFAULT_PAJA_AGGREGATE_HASH,
  DEFAULT_PAJA_RUNTIME_WAIT_MS,
  DEFAULT_READY_TIMEOUT_MS,
  PajaOptionsError,
  createPajaHostConfig,
  createPajaRuntimeHostConfig,
  formatPajaUrl,
  normalizePajaConfigSettings,
  normalizePajaOptions,
} from './options.js';
export {
  PAJA_SETTING_DEFINITIONS,
  findPajaSettingDefinition,
  getActivePajaSettings,
  getPajaSetting,
  getPajaSettingDefault,
  normalizePajaSettings,
  setActivePajaSettings,
  validatePajaSettingValue,
} from './settings.js';
export { PAJA_SETTINGS_STORAGE_KEY, createPajaSettingsStore } from './browser-settings.js';
export { renderPajaHtml } from './host-page.js';
export {
  PAJA_NAPPLET_MANIFEST_KIND,
  PAJA_NAPPLET_MANIFEST_KINDS,
  PajaPointerNotFoundError,
  PajaRelayUnreachableError,
  decodePajaPointer,
  injectPajaRuntimeCsp,
  resolvePajaPointer,
} from './runtime-resolver.js';
export type { PajaPointerRelayTally } from './runtime-resolver.js';
export { findPajaPointerReplacements } from './runtime-pointer-replacements.js';
export type {
  FindPajaPointerReplacementsOptions,
  PajaPointerReplacement,
} from './runtime-pointer-replacements.js';
export {
  PAJA_ADVERTISED_DOMAINS,
  PAJA_COMPATIBILITY_ALIASES,
  PAJA_HANDSHAKE_DOMAINS,
  PAJA_REQUIRED_SERVICES,
  PAJA_UPSTREAM_WEB_DOMAINS,
  getMissingAdvertisedDomains,
  getMissingServices,
  getUnexpectedAdvertisedDomains,
} from './parity.js';
export {
  PajaExtensionConfigError,
  createPajaHostExtensions,
  normalizePajaExtensions,
  pajaExtensionUrl,
  rebasePajaExtensions,
} from './extensions.js';
export type {
  PajaExtensionContext,
  PajaExtensionFactory,
  PajaExtensionModule,
  PajaExtensionOption,
  PajaExtensionRawOption,
  PajaExtensionSetting,
  PajaHostExtensionConfig,
} from './extensions.js';
export { ReadinessError, waitForTargetUrl } from './readiness.js';
export {
  PAJA_LOCAL_SINGLE_FILE_HINT,
  createPajaLocalTarget,
  findRelativeAssetReferences,
  isPajaLocalHtmlFile,
  isPajaLocalTarget,
  readNappletIdMeta,
} from './local-target.js';
export { InstalledNappletCatalog } from './installed-napplet-catalog.js';
export { BrowserIntentController } from './browser-intent-controller.js';
export { parsePajaIntentLink, createPajaIntentLink } from './intent-link.js';
export { resolvePajaIntentLauncher, postPajaIntentLauncherMessage } from './intent-launcher.js';
export { startPajaServer } from './server.js';
export { normalizePajaProxyOrigin, startPajaResourceProxy } from './server-resource-proxy.js';
export type { PajaResourceProxy, PajaResourceProxyOptions } from './server-resource-proxy.js';
export {
  PAJA_LLM_CONNECTIONS_STORAGE_KEY,
  createPajaLlmConnectionStore,
  createPajaLlmHost,
  describePajaLlmRoute,
  normalizePajaLlmBaseUrl,
} from './browser-llm-connections.js';
export {
  PAJA_LLM_VAULT_MIN_PASSWORD_LENGTH,
  PAJA_LLM_VAULT_STORAGE_KEY,
  createPajaLlmVault,
  validatePajaLlmVaultPassword,
} from './browser-llm-vault.js';
export {
  PAJA_TARGET_CORS_HINT,
  classifyTargetCors,
  probeTargetCors,
} from './target-cors.js';
export {
  PAJA_TARGET_RESOURCE_HINT,
  findExternalAssetReferences,
  planTargetNetwork,
} from './target-network.js';

export type {
  PajaCommand,
  PajaExperimentalConfig,
  PajaHmrStrategy,
  PajaHostConfig,
  PajaNestedContextLockSetting,
  PajaOptions,
  PajaPointerRuntimeConfig,
  PajaRawOptions,
  PajaTargetMode,
} from './options.js';
export type {
  PajaLocalFileInput,
  PajaLocalTarget,
  PajaRuntimeTarget,
} from './local-target.js';
export type {
  PajaDecodedPointer,
  PajaPointerRelayPool,
  PajaRelayConnectionSummary,
  PajaResolvedPointer,
  ResolvePajaPointerOptions,
} from './runtime-resolver.js';
export type {
  PajaCapabilityDomain,
  PajaSimulation,
  PajaSimulationRawOptions,
  JsonPrimitive,
  JsonRecord,
  JsonValue,
} from './simulation.js';
export type {
  PajaServer,
  PajaServerOptions,
} from './server.js';
export type {
  ReadinessFetch,
  WaitForTargetUrlOptions,
} from './readiness.js';
export type {
  PajaTargetNetworkMode,
  PajaTargetNetworkPlan,
  PajaTargetResourceDeclaration,
} from './target-network.js';
export type {
  PajaTargetCorsDiagnostic,
  PajaTargetCorsFetch,
  PajaTargetCorsStatus,
} from './target-cors.js';
export type {
  InstalledNappletCatalogListener,
  InstalledNappletRecord,
} from './installed-napplet-catalog.js';
export type {
  BrowserIntentControllerOptions,
  BrowserIntentGeneration,
  BrowserIntentTerminalReason,
} from './browser-intent-controller.js';
export type { PajaIntentLinkDescriptor, ParsedPajaIntentLink } from './intent-link.js';
export type { PajaConfirmationHandler, PajaConfirmationRequest } from './browser-adapter.js';
export type { PajaSignerRequestContext, PajaSignerSource } from './browser-signer-consent.js';
export type {
  PajaLlmChooserContext,
  PajaLlmConnectionRecord,
  PajaLlmConnectionStore,
  PajaLlmHost,
  PajaLlmHostOptions,
  PajaLlmRequestIdentity,
} from './browser-llm-connections.js';
export type {
  PajaLlmCredentialStorage,
  PajaLlmVault,
  PajaLlmVaultCrypto,
  PajaLlmVaultOptions,
} from './browser-llm-vault.js';
export type { PajaIntentLauncherMessage } from './intent-launcher.js';
export type {
  PajaSettingDefinition,
  PajaSettingKey,
  PajaSettingScope,
  PajaSettingUnit,
  PajaSettingValues,
  PajaSettingsNormalization,
} from './settings.js';
export type { PajaSettingsSaveResult, PajaSettingsStore } from './browser-settings.js';
export type { NappletCspOptions, NappletCspDirectives, NappletCspDirective } from '@kehto/shell';

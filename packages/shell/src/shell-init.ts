import type { OriginIdentity } from './origin-registry.js';
import { ALL_CAPABILITIES, type Runtime } from '@kehto/runtime';
import type { ShellAdapter, ShellCapabilities, ShellDomainState, ShellEnvironment } from './types.js';

type ServiceRouting = { runtime: Pick<Runtime, 'hasService'>; warned: Set<string> };

const serviceRouting = new WeakMap<ShellAdapter, ServiceRouting>();

/**
 * Bind an adapter's advertisement to the runtime that routes for it.
 *
 * The runtime copies `ShellAdapter.services` once, so the adapter object and
 * the routing table can drift when a host adds a handler later (#428). While a
 * binding exists, a declared service counts as live only if the runtime routes
 * it, so `shell.init` and injected domains never promise an unrouted domain.
 *
 * @param hooks - The adapter passed to `createShellBridge`.
 * @param runtime - The runtime created from that adapter.
 * @returns A release function; it leaves a newer binding for the adapter alone.
 */
export function bindShellServiceRouting(hooks: ShellAdapter, runtime: Pick<Runtime, 'hasService'>): () => void {
  const binding: ServiceRouting = { runtime, warned: new Set() };
  serviceRouting.set(hooks, binding);
  return () => {
    if (serviceRouting.get(hooks) === binding) serviceRouting.delete(hooks);
  };
}

function isServiceRouted(hooks: ShellAdapter, name: string): boolean {
  const binding = serviceRouting.get(hooks);
  if (!binding || binding.runtime.hasService(name)) return true;
  if (!binding.warned.has(name)) {
    binding.warned.add(name);
    console.warn(`[KEHTO_SERVICE_NOT_REGISTERED] ShellAdapter.services.${name} is not registered with the runtime, so "${name}" is not advertised. Services added after createShellBridge() need bridge.runtime.registerService("${name}", handler). Warned once per service per bridge.`);
  }
  return false;
}

const RUNTIME_NATIVE_DOMAINS = [
  'shell', 'relay', 'identity', 'storage', 'inc', 'theme', 'keys', 'media', 'notify',
] as const;

const SERVICE_ONLY_DOMAINS = [
  'outbox', 'config', 'resource', 'cvm', 'upload', 'intent', 'link', 'common',
  'lists', 'serial', 'ble', 'webrtc', 'dm', 'count',
  'fs', 'gamepad', 'llm',
] as const;

/**
 * Build the shell's immutable live capability snapshot from adapter wiring.
 *
 * @param hooks - The ShellAdapter provided by the host app.
 * @returns Domain-only ShellCapabilities for the current live wiring.
 * @example
 * ```ts
 * const caps = buildShellCapabilities(hooks);
 * // caps.domains => ['relay', 'identity', 'storage', 'inc', 'theme', 'keys', 'media', 'notify']
 * ```
 */
export function buildShellCapabilities(hooks: ShellAdapter): ShellCapabilities {
  const disabled = new Set(hooks.capabilities?.disabledDomains ?? []);
  const domains: string[] = RUNTIME_NATIVE_DOMAINS.filter((domain) => !disabled.has(domain));

  for (const domain of SERVICE_ONLY_DOMAINS) {
    if (!disabled.has(domain) && isServiceDomainLive(hooks, domain)) domains.push(domain);
  }

  return Object.freeze({ domains: freezeList(domains) });
}

/**
 * Resolve a trusted creation identity's immutable NAP-SHELL environment.
 *
 * This host-adapter API is intentionally not part of `window.napplet`: it
 * bounds host policy to current runtime wiring before `shell.init` crosses into
 * an untrusted iframe.
 *
 * @param hooks - Shell host wiring and optional per-identity grant policy.
 * @param identity - The source's creation-time identity.
 * @returns A fresh immutable environment whose entries are exact live subsets.
 */
export function resolveShellEnvironment(
  hooks: ShellAdapter,
  identity: OriginIdentity,
): ShellEnvironment {
  return resolveEndpointEnvironment(hooks, identity);
}

// An explicitly offered extension needs a registered handler with an inbound
// policy. A service name alone cannot opt in or replace a missing built-in.
const RESERVED = new Set<string>([...RUNTIME_NATIVE_DOMAINS, ...SERVICE_ONLY_DOMAINS, 'signer']);

function hasExtensionRoute(hooks: ShellAdapter, domain: string): boolean {
  if (RESERVED.has(domain) || !/^[a-z][a-z0-9-]*$/.test(domain)) return false;
  const policies = hooks.services?.[domain]?.messageCapabilities;
  return !!policies && Object.entries(policies).some(([type, capability]) =>
    type.startsWith(domain + '.') && /^(?:\.[A-Za-z0-9_-]+)+$/.test(type.slice(domain.length))
    && (capability === null || ALL_CAPABILITIES.includes(capability)));
}

/** Internal environment builder. Document bindings never pass extension candidates. */
export function resolveEndpointEnvironment(
  hooks: ShellAdapter,
  identity: OriginIdentity,
  offered: readonly string[] = [],
): ShellEnvironment {
  const capabilities = buildShellCapabilities(hooks);
  const disabled = new Set(hooks.capabilities?.disabledDomains ?? []);
  const services = getLiveServices(hooks, capabilities.domains, disabled);
  const extensions = services.filter((name) => offered.includes(name) && hasExtensionRoute(hooks, name));
  const available = Object.freeze({
    domains: freezeList([...capabilities.domains, ...extensions]),
    services: freezeList(services),
  });
  const granted = hooks.capabilities?.resolveEnvironment?.(identity, available) ?? available;

  const allowedServices = intersectInOrder(available.services, granted.services);
  const domains = intersectInOrder(available.domains, granted.domains)
    .filter((name) => !extensions.includes(name) || allowedServices.includes(name));
  return Object.freeze({
    capabilities: Object.freeze({ domains: freezeList(domains) }),
    services: freezeList(allowedServices),
  });
}

function isServiceDomainLive(hooks: ShellAdapter, domain: string): boolean {
  if (!hooks.services?.[domain] || !isServiceRouted(hooks, domain)) return false;

  switch (domain) {
    case 'outbox': return Boolean(hooks.relayPool);
    case 'upload': return hooks.upload?.getUploader() !== null && hooks.upload?.getUploader() !== undefined;
    case 'intent': return hooks.intent?.isAvailable() === true;
    case 'link': return hooks.link?.isAvailable() === true;
    case 'common': return hooks.common?.isAvailable() === true;
    case 'lists': return hooks.lists?.isAvailable() === true;
    case 'serial': return hooks.serial?.isAvailable() === true;
    case 'ble': return hooks.ble?.isAvailable() === true;
    case 'webrtc': return hooks.webrtc?.isAvailable() === true;
    case 'llm': return hooks.llm ? hooks.llm.isAvailable() : true;
    default: return true;
  }
}

/**
 * Report the host-facing advertisement state of one bare NAP domain.
 *
 * Advertisement itself stays binary on the wire (NIP-5D domain presence), but a
 * host UI needs the third state: the domain is advertised while the user has not
 * configured its backend yet. Only hooks that expose `isConfigured()` (today
 * `llm`) can report `unconfigured`; every other advertised domain is
 * `supported`, and anything not advertised is `disabled`.
 *
 * @param hooks - The ShellAdapter provided by the host app.
 * @param domain - Bare NAP domain name such as `llm`.
 * @returns `supported`, `unconfigured` or `disabled`.
 * @example
 * ```ts
 * getShellDomainState(hooks, 'llm'); // 'unconfigured' until a connection is saved
 * ```
 */
export function getShellDomainState(hooks: ShellAdapter, domain: string): ShellDomainState {
  if (!buildShellCapabilities(hooks).domains.includes(domain)) return 'disabled';
  const configurable: unknown = Reflect.get(hooks, domain);
  const isConfigured = configurable && typeof configurable === 'object' ? (configurable as { isConfigured?: unknown }).isConfigured : undefined;
  return typeof isConfigured === 'function' && !isConfigured.call(configurable) ? 'unconfigured' : 'supported';
}

function getLiveServices(
  hooks: ShellAdapter,
  domains: readonly string[],
  disabled: ReadonlySet<string>,
): string[] {
  const liveDomains = new Set(domains);
  return Object.keys(hooks.services ?? {}).filter((name) => {
    if (disabled.has(name) || !isServiceRouted(hooks, name)) return false;
    return !SERVICE_ONLY_DOMAINS.includes(name as typeof SERVICE_ONLY_DOMAINS[number]) || liveDomains.has(name);
  });
}

function intersectInOrder(available: readonly string[], requested: readonly string[]): string[] {
  const requestedSet = new Set(requested);
  return available.filter((entry) => requestedSet.has(entry));
}

function freezeList(values: readonly string[]): readonly string[] {
  return Object.freeze([...values]);
}

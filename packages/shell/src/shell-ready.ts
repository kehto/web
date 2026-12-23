import type { Runtime, SessionEntry } from '@kehto/runtime';
import { randomUUID } from './random-uuid.js';
import { notifyBound } from './flow-port.js';
import { originRegistry, type OriginIdentity } from './origin-registry.js';
import { resolveShellEnvironment } from './shell-init.js';
import type { ShellAdapter, ShellEnvironment } from './types.js';

interface ShellReadyOptions {
  hooks: ShellAdapter;
  origin: string;
  runtime: Runtime;
  state: ShellReadyState;
  sourceRegistrationId: number;
  sourceWindow: Window;
  windowId: string;
  isCurrent?: () => boolean;
}

/** State owned by one ShellBridge instance for its NAP-SHELL lifecycles. */
export interface ShellReadyState {
  isDomainAllowed(windowId: string, domain: string): boolean;
  clear(): void;
  readonly initSent: WeakMap<Window, number>;
  readonly sessionRegistration: Map<string, number>;
  readonly environments: Map<string, ShellEnvironment>;
}

/** Create isolated handshake state for one bridge/runtime pair. */
export function createShellReadyState(): ShellReadyState {
  const initSent = new WeakMap<Window, number>();
  const sessionRegistration = new Map<string, number>();
  const environments = new Map<string, ShellEnvironment>();
  return {
    initSent,
    sessionRegistration,
    environments,
    isDomainAllowed(windowId, domain): boolean {
      return environments.get(windowId)?.capabilities.domains.includes(domain) ?? false;
    },
    clear(): void {
      sessionRegistration.clear();
      environments.clear();
    },
  };
}

export function handleShellReady({
  hooks,
  origin,
  runtime,
  state,
  sourceRegistrationId,
  sourceWindow,
  windowId,
  isCurrent,
}: ShellReadyOptions): void {
  // SHELL-01: exactly-once shell.init per registered Window lifecycle.
  if (state.initSent.get(sourceWindow) === sourceRegistrationId) {
    return;
  }

  const environment = registerSourceSession({ hooks, origin, runtime, state, sourceRegistrationId, sourceWindow, windowId, isCurrent });
  if (!environment?.capabilities.domains.includes('shell') || (isCurrent && !isCurrent())) return;
  postShellInit(windowId, environment);
  state.initSent.set(sourceWindow, sourceRegistrationId);
}

/** Register trusted iframe identity and frozen grants without requiring shell.ready. */
export function registerSourceSession(options: ShellReadyOptions): ShellEnvironment | null {
  const { hooks, origin, runtime, state, sourceRegistrationId, sourceWindow, windowId, isCurrent } = options;
  const identity = resolveNip5dIdentity(hooks, windowId, sourceWindow, runtime.sessionRegistry.getEntryByWindowId(windowId));
  if (!identity || (isCurrent && !isCurrent())) return null;
  if (state.sessionRegistration.get(windowId) !== sourceRegistrationId) state.environments.delete(windowId);
  const existing = state.environments.get(windowId);
  const environment = originRegistry.getEnvironment(sourceWindow) ?? existing ?? resolveShellEnvironment(hooks, identity);
  if (isCurrent && !isCurrent()) return null;
  registerNip5dSessionIfNeeded({ origin, runtime, state, sourceRegistrationId, windowId, identity });
  state.environments.set(windowId, environment);
  if (!existing) notifyBound(hooks, windowId, environment);
  return environment;
}

function registerNip5dSessionIfNeeded({
  origin,
  runtime,
  state,
  sourceRegistrationId,
  windowId,
  identity,
}: Pick<ShellReadyOptions, 'origin' | 'runtime' | 'state' | 'sourceRegistrationId' | 'windowId'> & {
  identity: OriginIdentity;
}): void {
  // NIP-5D: register a source-identity session entry in runtime.sessionRegistry
  // if one does not already exist for this windowId. This wires the originRegistry
  // identity into the runtime so domain handlers (storage/state, inc, etc.) can
  // resolve the napplet via getEntryByWindowId(windowId).
  const existing = runtime.sessionRegistry.getEntryByWindowId(windowId);
  const previousRegistration = state.sessionRegistration.get(windowId);
  if (existing && previousRegistration === sourceRegistrationId) {
    return;
  }
  // A cached environment expires even if the host already unregistered the session.
  state.environments.delete(windowId);
  if (existing && previousRegistration !== undefined) {
    runtime.destroyWindow(windowId);
    runtime.sessionRegistry.unregister(windowId);
  }
  if (existing && previousRegistration === undefined) {
    state.sessionRegistration.set(windowId, sourceRegistrationId);
    return;
  }

  const entry: SessionEntry = {
    pubkey: '',
    windowId,
    origin,
    type: 'nip5d',
    dTag: identity.dTag,
    aggregateHash: identity.aggregateHash,
    ...(identity.permissionPrincipal ? { permissionPrincipal: identity.permissionPrincipal } : {}),
    registeredAt: Date.now(),
    instanceId: randomUUID(),
    provenance: 'nip-5d',
  };
  runtime.sessionRegistry.register(windowId, entry);
  state.sessionRegistration.set(windowId, sourceRegistrationId);
}

export function resolveNip5dIdentity(
  hooks: ShellAdapter,
  windowId: string,
  sourceWindow: Window,
  existingSession?: SessionEntry,
): OriginIdentity | null {
  // Identity resolution order:
  //   1. hooks.onNip5dIframeCreate?.(windowId) — preferred.
  //   2. originRegistry.getIdentity(win) — fallback for hosts that register
  //      identity directly via originRegistry.register(win, windowId, identity).
  const hookIdentity = hooks.onNip5dIframeCreate?.(windowId);
  if (hookIdentity !== null && hookIdentity !== undefined) {
    return Object.freeze({
      dTag: hookIdentity.dTag,
      aggregateHash: hookIdentity.aggregateHash,
      ...(hookIdentity.permissionPrincipal ? { permissionPrincipal: hookIdentity.permissionPrincipal } : {}),
    });
  }

  const originIdentity = originRegistry.getIdentity(sourceWindow);
  if (!originIdentity) {
    // An integrator may have bound verified identity in the runtime registry first.
    if (existingSession?.provenance !== 'nip-5d' || typeof existingSession.dTag !== 'string' || typeof existingSession.aggregateHash !== 'string') return null;
    return Object.freeze({ dTag: existingSession.dTag, aggregateHash: existingSession.aggregateHash,
      ...(existingSession.permissionPrincipal ? { permissionPrincipal: existingSession.permissionPrincipal } : {}) });
  }

  return Object.freeze({
    dTag: originIdentity.dTag,
    aggregateHash: originIdentity.aggregateHash,
    ...(originIdentity.permissionPrincipal ? { permissionPrincipal: originIdentity.permissionPrincipal } : {}),
  });
}

function postShellInit(
  windowId: string,
  environment: ShellEnvironment,
): void {
  const initMsg = {
    type: 'shell.init',
    capabilities: environment.capabilities,
    services: environment.services,
  };
  // NIP-5D: shell.init travels over the port bound by napplet.hello.
  originRegistry.postToNapplet(windowId, initMsg);
}

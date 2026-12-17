/**
 * Main-thread end of the runtime worker link (kehto/web#568): starts the
 * worker, copies host state into it, serves its calls to APIs that only exist
 * on a `Window`, saves its storage writes in order, and runs host services
 * that stay on the main thread.
 *
 * @module
 */

import type { ConsentRequest, ServiceRuntimeContext } from '@kehto/runtime';
import type { NappletMessage } from '@napplet/core';
import {
  PERSISTED_KEY_PREFIXES,
  resolveRuntimeWorkerPolicy,
  type HostSnapshot,
  type HostToWorker,
  type LinkEndpoint,
  type MainOnlyHooks,
  type RuntimeWorkerPolicy,
  type ServiceProxyDescriptor,
  type WorkerToHost,
} from './runtime-link.js';
import { startServiceWorkers, type ServiceWorkerFailure, type ServiceWorkerOptions, type ServiceWorkerStats } from './runtime-service-host.js';
import type { ShellAdapter } from './types.js';

/** A started runtime worker, or a test double with the same surface. */
export interface RuntimeWorkerHandle extends LinkEndpoint {
  terminate(): void;
}

/** A storage write from the worker that the main thread could not save. */
export interface RuntimeWorkerPersistFailure {
  readonly key: string;
  readonly op: 'set' | 'remove';
  readonly error: string;
}

/** Options for worker placement, under `experimental.runtimeWorker`. */
export interface RuntimeWorkerOptions {
  /** Worker script URL. Defaults to `@kehto/shell`'s `runtime-worker.js` next to this module. */
  readonly url?: string | URL;
  /** Start the worker yourself, for a bundled worker or a test double. Wins over `url`. */
  readonly createWorker?: () => RuntimeWorkerHandle;
  /** ES module URL the worker imports for its worker-native parts. See `RuntimeWorkerSetup`. */
  readonly setupModule?: string;
  /** Main-thread functions the setup module may call through `callHost(name, ...args)`. */
  readonly hostFunctions?: Readonly<Record<string, (...args: unknown[]) => unknown>>;
  /** Timing policy. Each value is clamped to its ceiling. */
  readonly policy?: Partial<RuntimeWorkerPolicy>;
  /** Called for every storage write the main thread failed to save. */
  readonly onPersistError?: (failure: RuntimeWorkerPersistFailure) => void;
  /** Called once per worker-placed service whose worker failed. Defaults to a warning. */
  readonly onServiceWorkerFailed?: (failure: ServiceWorkerFailure) => void;
}

/** Services the bridge runs in their own workers (`servicePlacement`). */
export interface PlacedServices {
  readonly names: readonly string[];
  readonly workers?: Readonly<Record<string, ServiceWorkerOptions>>;
}

type HostCall = (args: unknown[], windowId: string | undefined) => unknown;
type HostStream = (args: unknown[], emit: (item: unknown) => void, end: (error?: string) => void) => (() => void) | void;

function read<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/**
 * Copy the host values the worker reads synchronously.
 *
 * @param hooks - The host adapter
 * @returns A structured-cloneable snapshot
 * @example
 * ```ts
 * link.postMessage({ t: 'state', patch: buildHostSnapshot(hooks) });
 * ```
 */
export function buildHostSnapshot(hooks: ShellAdapter): HostSnapshot {
  const pool = read(() => hooks.relayPool.getRelayPool(), null);
  const workerRelay = read(() => hooks.workerRelay.getWorkerRelay(), null);
  const observers = (['onAclCheck', 'onFirewallEvent', 'onHashMismatch', 'getFocusContext'] as const)
    .filter((name) => typeof hooks[name] === 'function');
  return {
    userPubkey: read(() => hooks.auth.getUserPubkey(), null),
    hasSigner: read(() => hooks.auth.getSigner() !== null && hooks.auth.getSigner() !== undefined, false),
    nappUpdateBehavior: read(() => hooks.config.getNappUpdateBehavior(), 'banner'),
    relayConfig: read(() => structuredClone(hooks.relayConfig.getRelayConfig()), { discovery: [], super: [], outbox: [] }),
    nip66Suggestions: read(() => structuredClone(hooks.relayConfig.getNip66Suggestions()), null),
    defaultRelayTier: read(() => [...hooks.relayPool.selectRelayTier([])], []),
    relayPoolAvailable: pool !== null,
    relayPoolCount: typeof pool?.count === 'function',
    workerRelayAvailable: workerRelay !== null,
    workerRelayCount: typeof workerRelay?.count === 'function',
    dmAvailable: Boolean(hooks.dm),
    ...(hooks.getConfigOverrides ? { configOverrides: read(() => structuredClone(hooks.getConfigOverrides!()), {}) } : {}),
    ...(hooks.aclDefaultPolicy ? { aclDefaultPolicy: hooks.aclDefaultPolicy } : {}),
    observers,
  };
}

function persistedEntries(): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !PERSISTED_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
      entries.push([key, localStorage.getItem(key) ?? '']);
    }
  } catch {
    // No storage: the worker starts with an empty copy.
  }
  return entries;
}

const SERVICE_HOOKS = ['onPermissionDenied', 'onPermissionRevoked', 'onCapabilityRevoked', 'onWindowDestroyed'] as const;

function describeServices(hooks: ShellAdapter): ServiceProxyDescriptor[] {
  return Object.entries(hooks.services ?? {}).map(([name, handler]) => ({
    name,
    descriptor: structuredClone(handler.descriptor),
    ...(handler.messageCapabilities ? { messageCapabilities: { ...handler.messageCapabilities } } : {}),
    ...(handler.pushCapabilities ? { pushCapabilities: { ...handler.pushCapabilities } } : {}),
    hooks: SERVICE_HOOKS.filter((hook) => typeof handler[hook] === 'function'),
  }));
}

/**
 * The host's policy hooks that only a setup module can supply in a worker.
 *
 * @param hooks - The host adapter
 * @returns Which main-only hooks the host defined
 * @example
 * ```ts
 * if (Object.values(mainOnlyHooks(hooks)).some(Boolean)) requireSetupModule();
 * ```
 */
export function mainOnlyHooks(hooks: ShellAdapter): MainOnlyHooks {
  return {
    permissions: Boolean(hooks.permissions),
    legacyFirewall: Boolean(hooks.legacyFirewall),
    filterNappletMessage: typeof hooks.filterNappletMessage === 'function',
  };
}

function signerCall(hooks: ShellAdapter, args: unknown[], windowId: string | undefined): unknown {
  const [method, callArgs] = args as [string, unknown[]];
  const signer = hooks.auth.getSigner(windowId) as Record<string, unknown> | null;
  if (!signer) throw new Error('no signer is connected');
  const [scope, name] = method.includes('.') ? method.split('.') : [undefined, method];
  const target = (scope ? signer[scope] : signer) as Record<string, (...a: unknown[]) => unknown> | undefined;
  const fn = target?.[name as string];
  if (typeof fn !== 'function') throw new Error(`signer has no ${method}`);
  return fn.apply(target, callArgs);
}

function poolOf(hooks: ShellAdapter) {
  const pool = hooks.relayPool.getRelayPool();
  if (!pool) throw new Error('relay pool unavailable');
  return pool;
}

function workerRelayOf(hooks: ShellAdapter) {
  const relay = hooks.workerRelay.getWorkerRelay();
  if (!relay) throw new Error('worker relay unavailable');
  return relay;
}

function createHostCalls(hooks: ShellAdapter): Record<string, HostCall> {
  return {
    'relayPool.publish': ([urls, event]) => poolOf(hooks).publish(urls as string[], event),
    'relayPool.count': ([urls, filters]) => poolOf(hooks).count?.(urls as string[], filters as never),
    'relayPool.publishToScopedRelay': ([windowId, event]) => hooks.relayPool.publishToScopedRelay(windowId as string, event as never),
    'relayPool.closeScopedRelay': ([windowId]) => hooks.relayPool.closeScopedRelay(windowId as string),
    'relayConfig.addRelay': ([tier, url]) => hooks.relayConfig.addRelay(tier as string, url as string),
    'relayConfig.removeRelay': ([tier, url]) => hooks.relayConfig.removeRelay(tier as string, url as string),
    'workerRelay.event': ([event]) => workerRelayOf(hooks).event(event as never),
    'workerRelay.query': ([req]) => workerRelayOf(hooks).query(req),
    'workerRelay.count': ([req]) => workerRelayOf(hooks).count?.(req),
    'crypto.verifyEvent': ([event]) => hooks.crypto.verifyEvent(event as never),
    'dm.sendDm': ([recipient, message]) => hooks.dm?.sendDm(recipient as string, message as string),
    'windowManager.createWindow': ([options]) => hooks.windowManager.createWindow(options as never),
    'hotkeys.executeHotkeyFromForward': ([event]) => hooks.hotkeys.executeHotkeyFromForward(event as never),
    onAclCheck: ([event]) => hooks.onAclCheck?.(event as never),
    onFirewallEvent: ([event]) => hooks.onFirewallEvent?.(event as never),
    onHashMismatch: ([dTag, claimed, computed]) => hooks.onHashMismatch?.(dTag as string, claimed as string, computed as string),
    signer: (args, windowId) => signerCall(hooks, args, windowId),
  };
}

function createHostStreams(hooks: ShellAdapter, post: (message: HostToWorker) => void): Record<string, HostStream> {
  return {
    'relayPool.subscription': ([urls, filters], emit) => {
      const sub = poolOf(hooks).subscription(urls as string[], filters).subscribe(emit);
      return () => sub.unsubscribe();
    },
    'relayPool.request': ([urls, filters], emit, end) => {
      const sub = poolOf(hooks).request(urls as string[], filters).subscribe({
        next: emit, complete: () => end(), error: () => end('relay request failed'),
      });
      return () => sub.unsubscribe();
    },
    'relayPool.openScopedRelay': ([windowId, relayUrl, subId, filters]) => {
      // Scoped relay traffic reaches the napplet through the worker, which owns its port.
      const target = { postMessage: (message: unknown) => post({ t: 'post', windowId: windowId as string, message }) };
      hooks.relayPool.openScopedRelay(windowId as string, relayUrl as string, subId as string, filters as never, target);
    },
  };
}

/** What the transport supplies to the link host. */
export interface RuntimeWorkerHostEvents {
  onWorkerMessage(message: WorkerToHost): void;
  onWorkerFailed(detail: string): void;
  /** Windows the bridge has bound, with their dTags, for main-thread service contexts. */
  boundWindows(): ReadonlyMap<string, string>;
}

/** The main-thread end of the link. */
export interface RuntimeWorkerHost {
  readonly policy: RuntimeWorkerPolicy;
  post(message: HostToWorker, transfer?: Transferable[]): void;
  registerConsentHandler(handler: (request: ConsentRequest) => void): void;
  syncHostState(): void;
  stats(): Promise<{ busyMs: number; messages: number; uptimeMs: number } | null>;
  /** Ask the worker's runtime for a window's NAP-INC endpoint identifier. */
  endpointId(windowId: string): Promise<string | undefined>;
  /** Hand a port (such as an `AudioWorkletNode.port`) to the runtime worker or a worker-placed service. */
  attachMediaPort(target: string, name: string, port: MessagePort): void;
  serviceStats(): Promise<Record<string, ServiceWorkerStats>>;
  terminate(): void;
  destroy(): void;
}

let persistWarned = false;

function startWorker(options: RuntimeWorkerOptions): RuntimeWorkerHandle {
  if (options.createWorker) return options.createWorker();
  if (options.url) return new Worker(options.url, { type: 'module' });
  return new Worker(new URL('./runtime-worker.js', import.meta.url), { type: 'module' });
}

/**
 * Start a runtime worker and serve its link.
 *
 * @param hooks - The host adapter
 * @param options - Worker placement options
 * @param events - Transport callbacks for bind, revoke and failure messages
 * @returns The link host
 * @example
 * ```ts
 * const host = createRuntimeWorkerHost(hooks, {}, transportEvents);
 * ```
 */
export function createRuntimeWorkerHost(
  hooks: ShellAdapter,
  options: RuntimeWorkerOptions,
  events: RuntimeWorkerHostEvents,
  placed: PlacedServices = { names: [] },
): RuntimeWorkerHost {
  const policy = resolveRuntimeWorkerPolicy(options.policy);
  const worker = startWorker(options);
  let alive = true;
  const post = (message: HostToWorker, transfer?: Transferable[]): void => {
    if (alive) worker.postMessage(message, transfer ?? []);
  };
  const calls = createHostCalls(hooks);
  const streams = createHostStreams(hooks, post);
  const openStreams = new Map<number, () => void>();
  const cancelled = new Set<number>();
  const statsWaiters = new Map<number, (value: { busyMs: number; messages: number; uptimeMs: number }) => void>();
  let nextStats = 0;
  const endpointWaiters = new Map<number, (endpointId: string | undefined) => void>();
  let consentHandler: ((request: ConsentRequest) => void) | null = null;

  function invoke(method: string, args: unknown[], windowId: string | undefined): unknown {
    if (method.startsWith('host:')) {
      const fn = options.hostFunctions?.[method.slice(5)];
      if (typeof fn !== 'function') throw new Error(`no host function ${method.slice(5)}`);
      return fn(...args);
    }
    const call = calls[method];
    if (!call) throw new Error(`unknown host call ${method}`);
    return call(args, windowId);
  }

  async function answer(id: number, method: string, args: unknown[], windowId: string | undefined): Promise<void> {
    try {
      const value = await invoke(method, args, windowId);
      if (!cancelled.delete(id)) post({ t: 'rpc-result', id, ok: true, value });
    } catch (error) {
      if (!cancelled.delete(id)) post({ t: 'rpc-result', id, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  }

  function openStream(id: number, method: string, args: unknown[]): void {
    const stream = streams[method];
    const end = (error?: string): void => {
      if (!openStreams.delete(id)) return;
      post({ t: 'stream-end', id, ...(error ? { error } : {}) });
    };
    if (!stream) {
      post({ t: 'stream-end', id, error: `unknown host stream ${method}` });
      return;
    }
    openStreams.set(id, () => { /* replaced below once the stream exists */ });
    try {
      const close = stream(args, (item) => post({ t: 'stream-item', id, item }), end);
      if (openStreams.has(id)) openStreams.set(id, close ?? (() => { /* host stream has no close */ }));
    } catch (error) {
      end(error instanceof Error ? error.message : String(error));
    }
  }

  function persist(message: Extract<WorkerToHost, { t: 'persist' }>): void {
    try {
      if (message.op === 'set') localStorage.setItem(message.key, message.value ?? '');
      else localStorage.removeItem(message.key);
    } catch (error) {
      const failure = { key: message.key, op: message.op, error: error instanceof Error ? error.message : String(error) };
      if (options.onPersistError) {
        options.onPersistError(failure);
      } else if (!persistWarned) {
        persistWarned = true;
        console.warn(`[KEHTO_RUNTIME_WORKER_PERSIST_FAILED] The runtime worker's write to "${failure.key}" could not be saved (${failure.error}). Pass runtimeWorker.onPersistError to receive every failure. Warned once per page.`);
      }
    }
  }

  const services = hooks.services ?? {};
  function serviceContext(name: string): ServiceRuntimeContext {
    return {
      resolveDTag: (windowId) => events.boundWindows().get(windowId),
      listWindowIds: () => Object.freeze(Array.from(events.boundWindows().keys())),
      // The worker holds the ACL. Deliveries are checked there, on `send` and `sendToEligibleNapplet`.
      hasCapability: (windowId) => events.boundWindows().has(windowId),
      sendToEligibleNapplet: (windowId, message) => {
        if (!events.boundWindows().has(windowId)) return false;
        post({ t: 'svc-push', name, windowId, message });
        return true;
      },
    };
  }
  for (const [name, handler] of Object.entries(services)) handler.onRegistered?.(serviceContext(name));

  function service(message: Extract<WorkerToHost, { t: 'svc' }>): void {
    const handler = services[message.name];
    if (!handler) return;
    const { name, windowId } = message;
    const send = (reply: NappletMessage): void => post({ t: 'svc-send', name, windowId, message: reply });
    switch (message.op) {
      case 'message': handler.handleMessage(windowId, message.message as NappletMessage, send); return;
      case 'denied': handler.onPermissionDenied?.(windowId, message.message as NappletMessage, message.reason as never, send); return;
      case 'revoked': handler.onPermissionRevoked?.(windowId); return;
      case 'capability-revoked': handler.onCapabilityRevoked?.(windowId, message.capability ?? null); return;
      case 'destroyed': handler.onWindowDestroyed?.(windowId); return;
      default:
    }
  }

  function onMessage(event: MessageEvent): void {
    const message = event.data as WorkerToHost;
    switch (message.t) {
      case 'rpc': void answer(message.id, message.method, message.args, message.windowId); return;
      case 'rpc-cancel': cancelled.add(message.id); return;
      case 'notify':
        try {
          invoke(message.method, message.args, undefined);
        } catch {
          // A failing notification has no caller to report to.
        }
        if (message.method.startsWith('relayConfig.')) post({ t: 'state', patch: { relayConfig: buildHostSnapshot(hooks).relayConfig } });
        return;
      case 'stream-open': openStream(message.id, message.method, message.args); return;
      case 'stream-close': openStreams.get(message.id)?.(); openStreams.delete(message.id); return;
      case 'persist': persist(message); return;
      case 'svc': service(message); return;
      case 'consent':
        if (!consentHandler) post({ t: 'consent-result', id: message.id, allowed: false });
        else consentHandler({ ...message.request, resolve: (allowed: boolean) => post({ t: 'consent-result', id: message.id, allowed }) } as ConsentRequest);
        return;
      case 'stats-result': statsWaiters.get(message.id)?.(message); statsWaiters.delete(message.id); return;
      case 'endpoint-result': endpointWaiters.get(message.id)?.(message.endpointId); endpointWaiters.delete(message.id); return;
      case 'fatal': events.onWorkerFailed(`${message.code}: ${message.detail}`); return;
      default: events.onWorkerMessage(message);
    }
  }

  // Started before init so their link ends travel in it; a failure ends only that service's work.
  const serviceWorkers = startServiceWorkers(placed.names, placed.workers, policy, options.hostFunctions, (failure) => {
    if (options.onServiceWorkerFailed) options.onServiceWorkerFailed(failure);
    else console.warn(`[KEHTO_SERVICE_WORKER_FAILED] Service ${failure.name} stopped: ${failure.detail}. Its relay operations end with "relay service unavailable"; napplets stay bound.`);
    post({ t: 'service-failed', name: failure.name, detail: failure.detail });
  });

  worker.addEventListener('message', onMessage);
  worker.addEventListener('error', (event: Event) => events.onWorkerFailed((event as ErrorEvent).message ?? 'runtime worker error'));
  (worker as { start?: () => void }).start?.();
  post({
    t: 'init',
    snapshot: buildHostSnapshot(hooks),
    policy,
    ...(options.setupModule ? { setupModule: options.setupModule } : {}),
    services: describeServices(hooks),
    mainOnly: mainOnlyHooks(hooks),
    persisted: persistedEntries(),
    placed: serviceWorkers.links,
  }, serviceWorkers.links.map((link) => link.port));

  function closeAll(): void {
    for (const close of openStreams.values()) close();
    openStreams.clear();
    for (const handler of Object.values(services)) handler.onUnregistered?.();
  }

  return {
    policy,
    post,
    registerConsentHandler(handler) {
      const first = consentHandler === null;
      consentHandler = handler;
      if (first) post({ t: 'consent-handler' });
    },
    syncHostState() {
      post({ t: 'state', patch: buildHostSnapshot(hooks) });
    },
    stats() {
      if (!alive) return Promise.resolve(null);
      const id = ++nextStats;
      return new Promise((resolve) => {
        statsWaiters.set(id, resolve);
        post({ t: 'stats', id });
      });
    },
    endpointId(windowId) {
      if (!alive) return Promise.resolve(undefined);
      const id = ++nextStats;
      return new Promise((resolve) => {
        endpointWaiters.set(id, resolve);
        post({ t: 'endpoint', id, windowId });
      });
    },
    attachMediaPort(target, name, port) {
      if (target === 'runtime') post({ t: 'media-port', name, port }, [port]);
      else serviceWorkers.attachMediaPort(target, name, port);
    },
    serviceStats: () => serviceWorkers.stats(),
    terminate() {
      if (!alive) return;
      alive = false;
      worker.terminate();
      serviceWorkers.terminate();
      closeAll();
      for (const resolve of statsWaiters.values()) resolve({ busyMs: 0, messages: 0, uptimeMs: 0 });
      statsWaiters.clear();
      for (const resolve of endpointWaiters.values()) resolve(undefined);
      endpointWaiters.clear();
    },
    destroy() {
      // The worker closes every port it owns; terminating it is the backstop.
      post({ t: 'destroy' });
      setTimeout(() => this.terminate(), policy.revokeDeadlineMs);
    },
  };
}

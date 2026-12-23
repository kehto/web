/**
 * Runtime worker core (kehto/web#568, phase 1).
 *
 * Runs `createRuntime` off the main thread and owns every napplet port the
 * frame host hands over. NIP-5D (nostr-protocol/nips#2303 at c56ab13d) is kept:
 * the frame host validates `napplet.hello` and binds identity before the port
 * moves here, every NAP message in both directions travels on that port, and
 * every teardown closes it explicitly. NAP-INC (napplet/naps 005a70f) ordering
 * is unchanged because `sendToNapplet` stays synchronous on the port this
 * worker owns.
 *
 * Written as a function of a link endpoint so tests can drive it over a
 * `MessageChannel` without a real `Worker`.
 *
 * @module
 */

import { createRuntime, type ConsentRequest, type Runtime, type SessionEntry } from '@kehto/runtime';
import type { NappletMessage } from '@napplet/core';
import { aclStore } from './acl-store.js';
import { audioManager } from './audio-manager.js';
import { adaptHooks } from './hooks-adapter.js';
import { manifestCache } from './manifest-cache.js';
import { MAX_DEFERRED_MESSAGES, retireFlowAttachments } from './nip5d-transport.js';
import { randomUUID } from './random-uuid.js';
import { DEFAULT_RUNTIME_WORKER_POLICY, type BindRegistration, type HostToWorker, type LinkEndpoint, type RuntimeWorkerPolicy, type WorkerToHost } from './runtime-link.js';
import { createMirroredStorage, createWorkerShellAdapter, EMPTY_HOST_SNAPSHOT, type HostMirror } from './runtime-worker-adapter.js';
import { createWorkerRpc, type WorkerRpc } from './runtime-worker-rpc.js';
import { connectPlacedService, type ForwardedService } from './runtime-service-forward.js';
import { createServiceProxies, type ServiceSends } from './runtime-worker-services.js';
import { loadRuntimeWorkerSetup, type RuntimeWorkerSetup, type RuntimeWorkerSetupFunction } from './runtime-worker-setup.js';
import { flowPort, notifyBound } from './flow-port.js';
import { FlowWorker } from './flow-worker.js';
import { nappKeyRegistry } from './session-registry.js';
import type { ShellAdapter, ShellEnvironment } from './types.js';

interface WorkerBinding {
  flow?: FlowWorker;
  awaitingConfirmation?: boolean;
  readonly port: MessagePort;
  readonly registration: BindRegistration;
  readonly deferred: NappletMessage[];
  initSent: boolean;
}

interface WorkerState {
  readonly post: (message: WorkerToHost, transfer?: Transferable[]) => void;
  readonly bindings: Map<string, WorkerBinding>;
  readonly environments: Map<string, ShellEnvironment>;
  readonly mirror: HostMirror;
  readonly rpc: WorkerRpc;
  readonly sends: ServiceSends;
  readonly releases: Map<string, Array<(ok: boolean) => void>>;
  readonly consents: Map<number, (allowed: boolean) => void>;
  policy: RuntimeWorkerPolicy;
  runtime?: Runtime;
  setup: RuntimeWorkerSetup;
  busyMs: number;
  messages: number;
  readonly startedAt: number;
  activity: Set<string>;
  activityTimer?: ReturnType<typeof setTimeout>;
  nextConsent: number;
  /** Services in their own workers, by name (phase 2). */
  readonly placed: Map<string, ForwardedService>;
  readonly mediaPorts: Map<string, MessagePort>;
  readonly mediaListeners: Set<(name: string, port: MessagePort) => void>;
}

/** Report inbound traffic for the frame host's nested-context check, at most once per interval. */
function noteActivity(state: WorkerState, windowId: string): void {
  state.activity.add(windowId);
  if (state.activityTimer !== undefined) return;
  state.activityTimer = setTimeout(() => {
    state.activityTimer = undefined;
    const windowIds = Array.from(state.activity);
    state.activity = new Set();
    if (windowIds.length > 0) state.post({ t: 'activity', windowIds });
  }, state.policy.activityIntervalMs);
}

function sendToNapplet(state: WorkerState, windowId: string, message: unknown): boolean {
  const binding = state.bindings.get(windowId);
  if (!binding) return false;
  try {
    state.setup.onSendToNapplet?.(windowId, message as NappletMessage);
  } catch {
    // Observability must never break delivery.
  }
  binding.port.postMessage(message);
  return true;
}

/** NAP-SHELL: answer the first shell.ready of a binding with shell.init over its port. */
function answerShellReady(state: WorkerState, windowId: string, binding: WorkerBinding): void {
  if (binding.initSent) return;
  const { environment } = binding.registration;
  if (!environment.capabilities.domains.includes('shell')) return;
  binding.initSent = true;
  sendToNapplet(state, windowId, { type: 'shell.init', capabilities: environment.capabilities, services: environment.services });
}

function decide(state: WorkerState, windowId: string, envelope: NappletMessage): 'dispatch' | 'drop' | 'defer' {
  const filter = state.setup.filterNappletMessage;
  if (!filter) return 'dispatch';
  try {
    const decision = filter(windowId, envelope);
    return decision === 'dispatch' || decision === 'defer' ? decision : 'drop';
  } catch {
    return 'drop';
  }
}

function dispatchEnvelope(state: WorkerState, windowId: string, binding: WorkerBinding, data: unknown): void {
  if (typeof data !== 'object' || data === null || typeof (data as { type?: unknown }).type !== 'string') return;
  const envelope = data as NappletMessage;
  try {
    state.setup.onNappletMessage?.(windowId, envelope);
  } catch {
    // Observability must never break routing.
  }
  if (envelope.type === 'shell.ready') {
    answerShellReady(state, windowId, binding);
    return;
  }
  const decision = decide(state, windowId, envelope);
  if (decision === 'drop' || state.bindings.get(windowId) !== binding) return;
  // Later envelopes can't overtake deferred ones: domains rely on arrival order.
  if (decision === 'defer' || binding.deferred.length > 0) {
    if (binding.deferred.length >= MAX_DEFERRED_MESSAGES) {
      state.post({ t: 'revoke-request', windowId, reason: 'deferred-overflow' });
      return;
    }
    binding.deferred.push(envelope);
    return;
  }
  state.runtime?.handleMessage(windowId, envelope);
}

function registerSession(state: WorkerState, windowId: string, registration: BindRegistration): void {
  const runtime = state.runtime as Runtime;
  const entry: SessionEntry = {
    pubkey: '',
    windowId,
    origin: registration.origin,
    type: 'nip5d',
    dTag: registration.dTag,
    aggregateHash: registration.aggregateHash,
    ...(registration.permissionPrincipal ? { permissionPrincipal: registration.permissionPrincipal as SessionEntry['permissionPrincipal'] } : {}),
    registeredAt: Date.now(),
    instanceId: randomUUID(),
    provenance: 'nip-5d',
  };
  runtime.sessionRegistry.register(windowId, entry);
  state.environments.set(windowId, registration.environment);
  for (const service of state.placed.values()) service.window(windowId, registration.dTag);
}

function bind(state: WorkerState, windowId: string, port: MessagePort, registration: BindRegistration): void {
  const binding: WorkerBinding = { port, registration, deferred: [], initSent: false };
  state.bindings.set(windowId, binding);
  registerSession(state, windowId, registration);
  port.onmessage = (event: MessageEvent) => {
    retireFlowAttachments(event);
    if (state.bindings.get(windowId) !== binding) return;
    const started = performance.now();
    state.messages += 1;
    noteActivity(state, windowId);
    dispatchEnvelope(state, windowId, binding, event.data);
    state.busyMs += performance.now() - started;
  };
  const onFailure = (): void => {
    if (state.bindings.get(windowId) === binding) state.post({ t: 'revoke-request', windowId, reason: 'port-closed' });
  };
  port.addEventListener('close', onFailure);
  port.addEventListener('messageerror', onFailure);
  port.start();
  const flow = state.sends.contexts.get('flow')?.bindFlowTarget?.(windowId);
  if (flow?.isCurrent() && flow.isAllowed()) {
    binding.flow = new FlowWorker(flow, (flowId, reason, pullId) => {
      state.post({ t: 'flow-fault', windowId, registrationId: registration.registrationId, flowId, reason, pullId });
    });
  }
  // Only the frame host can tell whether a registration was withdrawn in flight.
  // A native ready callback can open work, so it waits for that host's decision.
  binding.awaitingConfirmation = Boolean(state.setup.onNappletBound);
  state.post({
    t: 'bound', windowId, registrationId: registration.registrationId,
    flowGranted: Boolean(binding.flow), confirm: binding.awaitingConfirmation,
  });
}

/** NIP-5D teardown: close the port explicitly, end INC channels, destroy the window, confirm. */
function revoke(state: WorkerState, windowId: string): void {
  const binding = state.bindings.get(windowId);
  if (binding) {
    state.runtime?.revokeFlows(windowId);
    state.bindings.delete(windowId);
    binding.port.onmessage = null;
    try {
      binding.port.close();
    } catch {
      // Closing is best effort; the window is torn down either way.
    }
  }
  state.rpc.cancelWindow(windowId);
  for (const resolve of state.releases.get(windowId) ?? []) resolve(false);
  state.releases.delete(windowId);
  // destroyWindow sends `peer destroyed` to surviving INC peers while their ports are still bound.
  state.runtime?.destroyWindow(windowId);
  state.runtime?.sessionRegistry.unregister(windowId);
  for (const service of state.placed.values()) service.window(windowId, null);
  state.environments.delete(windowId);
  state.mirror.focus.delete(windowId);
  state.post({ t: 'revoked', windowId });
}

/** Dispatch a window's deferred envelopes once the frame host has re-checked the frame. */
function releaseDeferred(state: WorkerState, windowId: string): Promise<number> {
  if (!state.bindings.get(windowId)?.deferred.length) return Promise.resolve(0);
  return new Promise<boolean>((resolve) => {
    const waiting = state.releases.get(windowId) ?? [];
    waiting.push(resolve);
    state.releases.set(windowId, waiting);
    state.post({ t: 'release-check', windowId });
  }).then((ok) => {
    const binding = state.bindings.get(windowId);
    if (!ok || !binding) return 0;
    let released = 0;
    while (binding.deferred.length > 0 && state.bindings.get(windowId) === binding) {
      state.runtime?.handleMessage(windowId, binding.deferred.shift() as NappletMessage);
      released += 1;
    }
    return released;
  });
}

function publish(state: WorkerState, envelope: NappletMessage, kind: 'theme' | 'identity'): void {
  const runtime = state.runtime;
  if (!runtime) return;
  const capability = kind === 'theme' ? 'theme:read' : 'identity:read';
  for (const entry of runtime.sessionRegistry.getAllEntries()) {
    if (!state.environments.get(entry.windowId)?.capabilities.domains.includes(kind)) continue;
    if (!runtime.aclState.check(entry.pubkey, entry.dTag, entry.aggregateHash, capability)) continue;
    sendToNapplet(state, entry.windowId, envelope);
  }
}

function registerConsent(state: WorkerState): void {
  state.runtime?.registerConsentHandler((request: ConsentRequest) => {
    const id = ++state.nextConsent;
    state.consents.set(id, request.resolve);
    const { resolve: _resolve, ...data } = request;
    state.post({ t: 'consent', id, request: data as Record<string, unknown> });
  });
}

function handleControl(state: WorkerState, message: HostToWorker): void {
  switch (message.t) {
    case 'bind':
      if (state.runtime) bind(state, message.windowId, message.port, message.registration);
      else {
        message.port.close();
        state.post({ t: 'revoke-request', windowId: message.windowId, reason: 'runtime-worker-failed' });
      }
      return;
    case 'revoke': revoke(state, message.windowId); return;
    case 'confirm-bind': {
      const binding = state.bindings.get(message.windowId);
      if (binding?.awaitingConfirmation && binding.registration.registrationId === message.registrationId) {
        binding.awaitingConfirmation = false;
        notifyBound(state.setup, message.windowId, binding.registration.environment);
      }
      return;
    }
    case 'state': state.mirror.snapshot = { ...state.mirror.snapshot, ...message.patch }; return;
    case 'focus': state.mirror.focus.set(message.windowId, message.focus); return;
    case 'post': sendToNapplet(state, message.windowId, message.message); return;
    case 'svc-send': state.sends.reply(message.name, message.windowId, message.message); return;
    case 'svc-push': state.sends.push(message.name, message.windowId, message.message); return;
    case 'flow': {
      const binding = state.bindings.get(message.windowId);
      if (binding?.registration.registrationId === message.registrationId) binding.flow?.toProcessor(message.message);
      return;
    }
    case 'consent-handler': registerConsent(state); return;
    case 'consent-result': state.consents.get(message.id)?.(message.allowed); state.consents.delete(message.id); return;
    case 'publish': publish(state, message.envelope, message.kind); return;
    case 'inject': state.runtime?.injectEvent(message.topic, message.payload); return;
    case 'release-ok': {
      const waiting = state.releases.get(message.windowId) ?? [];
      state.releases.delete(message.windowId);
      for (const resolve of waiting) resolve(message.ok);
      return;
    }
    case 'service-failed': state.placed.get(message.name)?.fail(message.detail); return;
    case 'media-port':
      state.mediaPorts.set(message.name, message.port);
      for (const listener of state.mediaListeners) listener(message.name, message.port);
      return;
    case 'stats':
      state.post({ t: 'stats-result', id: message.id, busyMs: state.busyMs, messages: state.messages, uptimeMs: performance.now() - state.startedAt });
      return;
    case 'destroy':
      for (const windowId of Array.from(state.bindings.keys())) revoke(state, windowId);
      state.runtime?.destroy();
      return;
    default:
  }
}

/** Fail closed: a main-thread policy hook the worker can't call must come from the setup module. */
function missingMainOnlyHooks(init: Extract<HostToWorker, { t: 'init' }>, setup: RuntimeWorkerSetup): string[] {
  const missing: string[] = [];
  if (init.mainOnly.permissions && !setup.permissions) missing.push('permissions');
  if (init.mainOnly.legacyFirewall && !setup.legacyFirewall) missing.push('legacyFirewall');
  if (init.mainOnly.filterNappletMessage && !setup.filterNappletMessage) missing.push('filterNappletMessage');
  return missing;
}

async function initialize(state: WorkerState, init: Extract<HostToWorker, { t: 'init' }>, setup?: RuntimeWorkerSetupFunction): Promise<void> {
  state.policy = init.policy;
  state.mirror.snapshot = init.snapshot;
  const configure: RuntimeWorkerSetupFunction = setup ?? (context => loadRuntimeWorkerSetup(init.setupModule, context));
  state.setup = await configure({
    callHost: (name, ...args) => state.rpc.call(`host:${name}`, args),
    notifyHost: (name, ...args) => state.rpc.notify(`host:${name}`, args),
    releaseDeferred: (windowId) => releaseDeferred(state, windowId),
    policy: init.policy,
    mediaPort: (name) => state.mediaPorts.get(name),
    onMediaPort(listener) {
      state.mediaListeners.add(listener);
      for (const [name, port] of state.mediaPorts) listener(name, port);
      return () => { state.mediaListeners.delete(listener); };
    },
  });
  const missing = missingMainOnlyHooks(init, state.setup);
  if (missing.length > 0) {
    state.post({ t: 'fatal', code: 'KEHTO_RUNTIME_WORKER_UNSUPPORTED_HOOK',
      detail: `ShellAdapter ${missing.join(', ')} runs on the main thread; supply ${missing.length > 1 ? 'them' : 'it'} from the runtime worker setup module` });
    return;
  }
  // Fail closed: a worker-placed service that can't start stops the runtime from starting.
  try {
    for (const service of await Promise.all(init.placed.map((link) => connectPlacedService(link.name, link.port, init.policy)))) {
      state.placed.set(service.name, service);
    }
  } catch (error) {
    state.post({ t: 'fatal', code: 'KEHTO_SERVICE_WORKER_FAILED', detail: error instanceof Error ? error.message : String(error) });
    return;
  }
  const placedHandlers = Object.fromEntries(Array.from(state.placed, ([name, service]) => [name, service.handler]));
  const postService = (outgoing: WorkerToHost) => {
    if (outgoing.t !== 'svc' || outgoing.name !== 'flow' || outgoing.op !== 'message') return state.post(outgoing);
    const flow = state.bindings.get(outgoing.windowId)?.flow;
    if (outgoing.message) flow?.toController(outgoing.message, (message, transfer) => {
      state.post({ ...outgoing, message }, transfer);
    });
  };
  const adapter: ShellAdapter = {
    ...createWorkerShellAdapter(state.rpc, state.mirror),
    // A worker-placed service wins over a setup-module service of the same name.
    services: { ...createServiceProxies(init.services, postService, state.sends), ...state.setup.services, ...placedHandlers },
    ...(state.setup.permissions ? { permissions: state.setup.permissions } : {}),
    ...(state.setup.legacyFirewall ? { legacyFirewall: state.setup.legacyFirewall } : {}),
  };
  const portTable = {
    postToNapplet: (windowId: string, message: unknown) => sendToNapplet(state, windowId, message),
    getNappletTarget: (windowId: string) => (state.bindings.has(windowId)
      ? { postMessage: (message: unknown) => { sendToNapplet(state, windowId, message); } }
      : null),
  };
  const runtimeHooks = adaptHooks(adapter, {
    originRegistry: portTable, manifestCache, aclStore, audioManager, nappKeyRegistry,
    storage: createMirroredStorage(init.persisted, state.post),
  });
  state.runtime = createRuntime({
    ...runtimeHooks,
    isDomainAllowed: (windowId, domain) => state.environments.get(windowId)?.capabilities.domains.includes(domain) ?? false,
    captureFlowTransport(windowId) {
      const current = state.bindings.get(windowId);
      return current ? flowPort(current.port, () => state.bindings.get(windowId) === current) : null;
    },
  });
  state.post({ t: 'ready' });
}

/**
 * Run the runtime worker on one end of a link. Control messages that arrive
 * before the setup module loads wait in order, and so do the napplet ports
 * they carry: a port queues its messages until it is started.
 *
 * @param link - The worker's global scope, or a `MessagePort` in tests
 * @param setup - Bundled worker setup. When provided, no setup module is imported.
 * @returns Stops listening on the link
 * @example
 * ```ts
 * // runtime-worker.js
 * startRuntimeWorker(self);
 * ```
 */
export function startRuntimeWorker(link: LinkEndpoint, setup?: RuntimeWorkerSetupFunction): () => void {
  const post = (message: WorkerToHost, transfer?: Transferable[]): void => link.postMessage(message, transfer);
  const state: WorkerState = {
    post,
    bindings: new Map(),
    environments: new Map(),
    mirror: { snapshot: EMPTY_HOST_SNAPSHOT, focus: new Map() },
    rpc: createWorkerRpc(post, () => state.policy.rpcTimeoutMs),
    sends: createServiceSends(),
    releases: new Map(),
    consents: new Map(),
    policy: DEFAULT_RUNTIME_WORKER_POLICY,
    setup: {},
    busyMs: 0,
    messages: 0,
    startedAt: performance.now(),
    activity: new Set(),
    nextConsent: 0,
    placed: new Map(),
    mediaPorts: new Map(),
    mediaListeners: new Set(),
  };
  let queue: Promise<void> = Promise.resolve();
  const onMessage = (event: MessageEvent): void => {
    const message = event.data as HostToWorker;
    // Call results never wait behind init: the setup module may await a host call.
    if (state.rpc.receive(message)) return;
    queue = queue.then(() => {
      const started = performance.now();
      if (message.t === 'init') return initialize(state, message, setup);
      handleControl(state, message);
      state.busyMs += performance.now() - started;
      return undefined;
    }).catch((error: unknown) => {
      post({ t: 'fatal', code: 'KEHTO_RUNTIME_WORKER_FAILED', detail: error instanceof Error ? error.message : String(error) });
    });
  };
  link.addEventListener('message', onMessage);
  (link as { start?: () => void }).start?.();
  return () => link.removeEventListener('message', onMessage);
}

function createServiceSends(): ServiceSends {
  return {
    sends: new Map(),
    contexts: new Map(),
    reply(name, windowId, message) {
      this.sends.get(`${name}\u0000${windowId}`)?.(message);
    },
    push(name, windowId, message) {
      this.contexts.get(name)?.sendToEligibleNapplet(windowId, message);
    },
  };
}

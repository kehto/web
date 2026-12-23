/**
 * Frame host for worker placement (kehto/web#568, phase 1).
 *
 * Everything that needs a `Window` stays here: `napplet.hello` acceptance and
 * its source check, identity binding, the second-load and nested-context
 * checks, and frame removal. After binding, the napplet's port is transferred
 * to the runtime worker in a `bind` message before it is started, so messages
 * already queued on it move with it. This side keeps no usable reference to the
 * port and never posts NAP messages.
 *
 * NIP-5D (nostr-protocol/nips#2303 at c56ab13d):
 * - hello is accepted only from the registered iframe's Window with exactly one port (unchanged);
 * - a port is bound to at most one iframe: identity is bound here before handoff;
 * - a child browsing context is treated as replacement: checked on hello, on load,
 *   before deferred release, and once per `activity` batch the worker reports;
 * - `close()` is explicit on every teardown path: the worker closes the port when it
 *   handles `revoke`; terminating the worker after the revoke deadline is the backstop.
 *
 * @module
 */

import type { FlowCloseReason, FlowTarget } from '@kehto/runtime';
import { hasNestedContext } from './nested-context-tripwire.js';
import { notifyBound } from './flow-port.js';
import {
  closeTransferredPorts,
  createFrameObserver,
  rejectWindowMessage,
  reportUnrouted,
  REVOCATION_DETAIL,
  warnWithoutRevocationHook,
  type Nip5dTransport,
} from './nip5d-transport.js';
import { isClaimedPort, originRegistry, watchPortRetirement } from './origin-registry.js';
import type { BindRegistration, WorkerToHost } from './runtime-link.js';
import { createRuntimeWorkerHost, type PlacedServices, type RuntimeWorkerHost, type RuntimeWorkerOptions } from './runtime-worker-host.js';
import { resolveShellEnvironment } from './shell-init.js';
import { resolveNip5dIdentity } from './shell-ready.js';
import type { NappletRevocationReason, ShellAdapter } from './types.js';

interface FrameBinding {
  readonly sourceWindow: Window;
  readonly registration: BindRegistration;
  flowGranted: boolean;
  flowFaults?: Map<string, (reason: FlowCloseReason, pullId?: string) => void>;
  bound: boolean;
  revoking?: {
    reason?: NappletRevocationReason;
    timer: ReturnType<typeof setTimeout>;
    replacement?: { port: MessagePort; bind: () => void };
  };
}

/** The worker-placement transport, plus the link host behind it. */
export interface WorkerTransport extends Nip5dTransport {
  readonly host: RuntimeWorkerHost;
  /** Windows whose port the worker has confirmed, for tests and diagnostics. */
  boundWindowIds(): string[];
}

function registrationFor(hooks: ShellAdapter, windowId: string, sourceWindow: Window, origin: string): BindRegistration | null {
  const identity = resolveNip5dIdentity(hooks, windowId, sourceWindow);
  if (!identity) return null;
  const environment = originRegistry.getEnvironment(sourceWindow) ?? resolveShellEnvironment(hooks, identity);
  return {
    registrationId: originRegistry.getRegistrationId(sourceWindow) ?? 0,
    origin,
    dTag: identity.dTag,
    aggregateHash: identity.aggregateHash,
    ...(identity.permissionPrincipal ? { permissionPrincipal: structuredClone(identity.permissionPrincipal) } : {}),
    environment: structuredClone({
      capabilities: { domains: [...environment.capabilities.domains] },
      services: [...environment.services],
    }),
  };
}

interface FramePorts {
  readonly hooks: ShellAdapter;
  readonly frames: Map<string, FrameBinding>;
  failed(): boolean;
  readonly host: Pick<RuntimeWorkerHost, 'post'>;
  revokeNapplet(windowId: string, reason: NappletRevocationReason): void;
  retire(windowId: string, binding: FrameBinding): void;
  pushFocus(windowId: string): void;
}

/** Bind and capture the same single-use registration on both sides of the link. */
function createFramePorts(context: FramePorts) {
  const { hooks, frames, failed, host, revokeNapplet, retire, pushFocus } = context;
  function captureFlow(windowId: string): FlowTarget | null {
    const binding = frames.get(windowId);
    if (!binding?.flowGranted || binding.revoking) return null;
    const { registrationId } = binding.registration;
    const isCurrent = () => !failed() && frames.get(windowId) === binding && binding.flowGranted;
    return {
      supportsTransfer: true,
      isCurrent,
      isAllowed: () => binding.flowGranted && !binding.revoking,
      onFault(flowId, close) {
        const callbacks = binding.flowFaults ??= new Map();
        callbacks.set(flowId, close);
        return () => callbacks.delete(flowId);
      },
      post(message, transfer) {
        if (!isCurrent() || (binding.revoking && message.type !== 'flow.closed')) return false;
        host.post({ t: 'flow', windowId, registrationId, message }, transfer?.length ? [...transfer] : undefined);
      },
    };
  }

  function bindPort(windowId: string, sourceWindow: Window, origin: string, port: MessagePort): void {
    if (failed() || !originRegistry.bindPort(windowId, port)) {
      if (!isClaimedPort(port)) port.close();
      revokeNapplet(windowId, failed() ? 'runtime-worker-failed' : 'second-hello');
      return;
    }
    const registration = registrationFor(hooks, windowId, sourceWindow, origin);
    // Without a verified identity nothing is dispatched, as in main placement: the port stays unstarted.
    if (!registration) return;
    const bind = () => {
      const binding: FrameBinding = { sourceWindow, registration, bound: false, flowGranted: false };
      frames.set(windowId, binding);
      watchPortRetirement(port, () => retire(windowId, binding));
      host.post({ t: 'bind', windowId, port, registration }, [port]);
      pushFocus(windowId);
    };
    // The old worker session owns the id until its revoke acknowledgement.
    // Leave the fresh port unstarted so its queued messages transfer in order.
    const retiring = frames.get(windowId)?.revoking;
    if (retiring) retiring.replacement = { port, bind };
    else bind();
  }

  function handleMessage(event: MessageEvent): void {
    const sourceWindow = event.source as Window | null;
    if (!sourceWindow) {
      reportUnrouted(hooks, event, 'no-source-window');
      return;
    }
    const windowId = originRegistry.getWindowId(sourceWindow);
    if (!windowId) {
      reportUnrouted(hooks, event, 'unregistered-window');
      return;
    }
    const bound = Boolean(originRegistry.getPort(windowId));
    const failure = rejectWindowMessage(event, bound);
    if (failure) revokeNapplet(windowId, failure);
    else if (hasNestedContext(sourceWindow)) {
      closeTransferredPorts(event);
      revokeNapplet(windowId, 'nested-context');
    } else bindPort(windowId, sourceWindow, event.origin, event.ports[0]);
  }

  return { handleMessage, captureFlow };
}

/** Tell the host and remove the frame. Runs once the worker confirmed, or gave up. */
function finish(hooks: ShellAdapter, windowId: string, reason: NappletRevocationReason, frame: HTMLIFrameElement | undefined): void {
  warnWithoutRevocationHook(hooks);
  try {
    // An id-only callback must never withdraw a replacement registration.
    if (!originRegistry.getIframeWindow(windowId)) {
      hooks.onNappletRevoked?.({ windowId, reason, detail: REVOCATION_DETAIL[reason] });
    }
  } catch {
    // A misbehaving host hook must not keep a revoked binding alive.
  } finally {
    if (reason !== 'host' && frame?.isConnected) frame.remove();
  }
}

function closeFramePorts(frames: Map<string, FrameBinding>): void {
  for (const [windowId, binding] of frames) {
    frames.delete(windowId);
    if (binding.revoking) clearTimeout(binding.revoking.timer);
    const next = binding.revoking?.replacement;
    if (originRegistry.getIframeWindow(windowId) === binding.sourceWindow ||
      (next && originRegistry.getPort(windowId) === next.port)) originRegistry.unregister(windowId);
  }
}

/**
 * Create the frame host for a worker-placed runtime.
 *
 * @param hooks - The host adapter
 * @param options - Worker placement options
 * @returns The transport surface ShellBridge exposes
 * @example
 * ```ts
 * const transport = createWorkerTransport(hooks, { setupModule: '/runtime-setup.js' });
 * window.addEventListener('message', transport.handleMessage);
 * ```
 */
export function createWorkerTransport(hooks: ShellAdapter, options: RuntimeWorkerOptions, placed?: PlacedServices): WorkerTransport {
  const frames = new Map<string, FrameBinding>();
  const observed = new WeakMap<Window, HTMLIFrameElement>();
  let failed = false;
  let destroyed = false;

  function failWorker(): void {
    if (failed) return;
    failed = true;
    host.terminate();
    for (const [windowId, binding] of Array.from(frames)) {
      if (binding.revoking) {
        onRevoked(windowId);
        continue;
      }
      frames.delete(windowId);
      const frame = observed.get(binding.sourceWindow);
      if (originRegistry.getIframeWindow(windowId) === binding.sourceWindow) originRegistry.unregister(windowId);
      finish(hooks, windowId, 'runtime-worker-failed', frame);
    }
  }

  function retire(windowId: string, binding: FrameBinding, reason?: NappletRevocationReason): void {
    if (binding.revoking || failed || frames.get(windowId) !== binding) return;
    binding.revoking = { reason, timer: setTimeout(failWorker, host.policy.revokeDeadlineMs) };
    try {
      // The captured port can carry one last close before it leaves the worker.
      if (binding.flowGranted) hooks.services?.flow?.onWindowDestroyed?.(windowId);
    } finally {
      binding.flowGranted = false;
      host.post({ t: 'revoke', windowId, reason: reason ?? 'host' });
    }
  }

  function revokeNapplet(windowId: string, reason: NappletRevocationReason = 'host'): void {
    if (destroyed) return;
    const source = originRegistry.getIframeWindow(windowId);
    if (!source) return;
    const binding = frames.get(windowId);
    const transferred = binding?.sourceWindow === source && !failed;
    try {
      if (transferred) retire(windowId, binding, reason);
    } finally {
      if (originRegistry.getIframeWindow(windowId) === source) originRegistry.unregister(windowId);
    }
    if (!transferred) finish(hooks, windowId, reason, observed.get(source));
  }

  function onRevoked(windowId: string): void {
    const binding = frames.get(windowId);
    if (!binding?.revoking) return;
    const { reason, timer, replacement } = binding.revoking;
    clearTimeout(timer);
    frames.delete(windowId);
    if (reason) finish(hooks, windowId, reason, observed.get(binding.sourceWindow));
    if (replacement && originRegistry.getPort(windowId) === replacement.port) {
      if (failed) revokeNapplet(windowId, 'runtime-worker-failed');
      else replacement.bind();
    }
  }

  /** NIP-5D: a child browsing context is evidence the verified document was replaced. */
  function checkFrame(windowId: string): boolean {
    const binding = frames.get(windowId);
    if (!binding || binding.revoking) return false;
    if (!hasNestedContext(binding.sourceWindow)) return true;
    revokeNapplet(windowId, 'nested-context');
    return false;
  }

  function pushFocus(windowId: string): void {
    if (!hooks.getFocusContext) return;
    try {
      host.post({ t: 'focus', windowId, focus: hooks.getFocusContext(windowId) });
    } catch {
      // A failing focus hook leaves the previous value in place.
    }
  }

  function onWorkerMessage(message: WorkerToHost): void {
    switch (message.t) {
      case 'bound': {
        const binding = frames.get(message.windowId);
        if (binding && !binding.revoking && !binding.bound && binding.registration.registrationId === message.registrationId) {
          binding.bound = true;
          binding.flowGranted = message.flowGranted === true;
          notifyBound(hooks, message.windowId, binding.registration.environment);
          if (message.confirm && !binding.revoking && frames.get(message.windowId) === binding) {
            host.post({ t: 'confirm-bind', windowId: message.windowId, registrationId: message.registrationId });
          }
        }
        return;
      }
      case 'revoked': onRevoked(message.windowId); return;
      case 'flow-fault': {
        const binding = frames.get(message.windowId);
        if (binding?.registration.registrationId === message.registrationId) {
          binding.flowFaults?.get(message.flowId)?.(message.reason, message.pullId);
        }
        return;
      }
      case 'revoke-request':
        if (!frames.get(message.windowId)?.revoking) revokeNapplet(message.windowId, message.reason);
        return;
      case 'activity':
        for (const windowId of message.windowIds) if (checkFrame(windowId)) pushFocus(windowId);
        return;
      case 'release-check': host.post({ t: 'release-ok', windowId: message.windowId, ok: checkFrame(message.windowId) }); return;
      default:
    }
  }

  const ports = createFramePorts({
    hooks, frames, failed: () => failed, revokeNapplet, retire, pushFocus,
    host: { post: (message, transfer) => host.post(message, transfer) },
  });
  const host: RuntimeWorkerHost = createRuntimeWorkerHost(hooks, options, {
    onWorkerMessage,
    onWorkerFailed: (detail) => {
      console.warn(`[KEHTO_RUNTIME_WORKER_FAILED] ${detail}. Every napplet bound to it is revoked with reason runtime-worker-failed.`);
      failWorker();
    },
    boundWindows: () => new Map(Array.from(frames).filter(([, b]) => b.bound && !b.revoking).map(([id, b]) => [id, b.registration.dTag])),
    captureFlow: ports.captureFlow,
  }, placed);

  const frameObserver = createFrameObserver(observed, revokeNapplet);

  return {
    host,
    handleMessage(event) {
      if (!destroyed) ports.handleMessage(event);
    },
    revokeNapplet,
    // Deferral lives with the filter in the worker; the setup module releases it there.
    releaseDeferred: () => 0,
    observeFrame: frameObserver,
    boundWindowIds: () => Array.from(frames).filter(([, b]) => b.bound).map(([id]) => id),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      try { host.destroy(); }
      finally { closeFramePorts(frames); }
    },
  };
}

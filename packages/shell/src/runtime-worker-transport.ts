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
import { notifyBound, watchFlowPort } from './flow-port.js';
import {
  closeTransferredPorts,
  createFrameObserver,
  rejectWindowMessage,
  reportUnrouted,
  REVOCATION_DETAIL,
  warnWithoutRevocationHook,
  type Nip5dTransport,
} from './nip5d-transport.js';
import { isClaimedPort, originRegistry } from './origin-registry.js';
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
  revoking?: { reason: NappletRevocationReason; frame: HTMLIFrameElement | undefined; timer: ReturnType<typeof setTimeout> };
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
  pushFocus(windowId: string): void;
}

/** Bind and capture the same single-use registration on both sides of the link. */
function createFramePorts({ hooks, frames, failed, host, revokeNapplet, pushFocus }: FramePorts) {
  function captureFlow(windowId: string): FlowTarget | null {
    const binding = frames.get(windowId);
    if (!binding?.flowGranted) return null;
    const { registrationId } = binding.registration;
    const isCurrent = () => !failed() && frames.get(windowId) === binding && !binding.revoking;
    return {
      supportsTransfer: true,
      isCurrent,
      isAllowed: () => binding.flowGranted,
      onFault(flowId, close) {
        const callbacks = binding.flowFaults ??= new Map();
        callbacks.set(flowId, close);
        return () => callbacks.delete(flowId);
      },
      post(message, transfer) {
        if (!isCurrent()) return false;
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
    const binding: FrameBinding = { sourceWindow, registration, bound: false, flowGranted: false };
    frames.set(windowId, binding);
    watchFlowPort(port, () => {
      if (!binding.flowGranted) return;
      binding.flowGranted = false;
      hooks.services?.flow?.onWindowDestroyed?.(windowId);
    });
    // Transfer before start() or onmessage, so queued messages move with the port.
    host.post({ t: 'bind', windowId, port, registration }, [port]);
    pushFocus(windowId);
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
    const bound = Boolean(frames.has(windowId) || originRegistry.getPort(windowId));
    const failure = rejectWindowMessage(event, bound);
    if (failure) revokeNapplet(windowId, failure);
    else if (hasNestedContext(sourceWindow)) {
      closeTransferredPorts(event);
      revokeNapplet(windowId, 'nested-context');
    } else bindPort(windowId, sourceWindow, event.origin, event.ports[0]);
  }

  return { handleMessage, captureFlow };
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

  /** Tell the host and remove the frame. Runs once the worker confirmed, or gave up. */
  function finish(windowId: string, reason: NappletRevocationReason, frame: HTMLIFrameElement | undefined): void {
    warnWithoutRevocationHook(hooks);
    try {
      hooks.onNappletRevoked?.({ windowId, reason, detail: REVOCATION_DETAIL[reason] });
    } catch {
      // A misbehaving host hook must not keep a revoked binding alive.
    } finally {
      if (reason !== 'host' && frame?.isConnected) frame.remove();
    }
  }

  function failWorker(): void {
    if (failed) return;
    failed = true;
    host.terminate();
    for (const [windowId, binding] of Array.from(frames)) {
      frames.delete(windowId);
      if (binding.revoking) {
        clearTimeout(binding.revoking.timer);
        finish(windowId, binding.revoking.reason, binding.revoking.frame);
        continue;
      }
      const frame = observed.get(binding.sourceWindow);
      originRegistry.unregister(windowId);
      finish(windowId, 'runtime-worker-failed', frame);
    }
  }

  function revokeNapplet(windowId: string, reason: NappletRevocationReason = 'host'): void {
    const binding = frames.get(windowId);
    const registered = originRegistry.getIframeWindow(windowId);
    if (binding?.revoking) return;
    if (!binding && !registered) return;
    const frame = (registered && observed.get(registered)) || (binding && observed.get(binding.sourceWindow)) || undefined;
    // Marks the Window spent so it can never be re-bound.
    originRegistry.unregister(windowId);
    if (!binding || failed) {
      frames.delete(windowId);
      finish(windowId, reason, frame);
      return;
    }
    const timer = setTimeout(failWorker, host.policy.revokeDeadlineMs);
    binding.revoking = { reason, frame, timer };
    host.post({ t: 'revoke', windowId, reason });
  }

  function onRevoked(windowId: string): void {
    const binding = frames.get(windowId);
    if (!binding?.revoking) return;
    clearTimeout(binding.revoking.timer);
    frames.delete(windowId);
    finish(windowId, binding.revoking.reason, binding.revoking.frame);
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
        if (binding && !binding.revoking && !binding.bound) {
          binding.bound = true;
          binding.flowGranted = message.flowRegistration === binding.registration.registrationId;
          notifyBound(hooks, message.windowId, binding.registration.environment);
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
      case 'revoke-request': revokeNapplet(message.windowId, message.reason); return;
      case 'activity':
        for (const windowId of message.windowIds) if (checkFrame(windowId)) pushFocus(windowId);
        return;
      case 'release-check': host.post({ t: 'release-ok', windowId: message.windowId, ok: checkFrame(message.windowId) }); return;
      default:
    }
  }

  const ports = createFramePorts({
    hooks, frames, failed: () => failed, revokeNapplet, pushFocus,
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
    handleMessage: ports.handleMessage,
    revokeNapplet,
    // Deferral lives with the filter in the worker; the setup module releases it there.
    releaseDeferred: () => 0,
    observeFrame: frameObserver,
    boundWindowIds: () => Array.from(frames).filter(([, b]) => b.bound).map(([id]) => id),
    destroy() {
      for (const windowId of Array.from(frames.keys())) {
        const binding = frames.get(windowId);
        if (binding?.revoking) clearTimeout(binding.revoking.timer);
        if (binding) originRegistry.unregister(windowId);
      }
      frames.clear();
      host.destroy();
    },
  };
}

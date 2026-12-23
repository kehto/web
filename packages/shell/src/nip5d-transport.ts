/**
 * NIP-5D port-bound transport for ShellBridge (nostr-protocol/nips#2303 at
 * 51ef0cd33a5694784306f3260d90b1872545fdee, packaged by napplet/web#302).
 *
 * A napplet's injected bootstrap transfers one MessagePort in a single
 * window-level `napplet.hello`. The shell binds the registered identity to
 * that port, dispatches NAP only from it, and revokes the binding on any
 * evidence that the verified document was replaced.
 *
 * Bootstrap faults (nostr-protocol/nips#2303 at 15b70445009c0eda10e71afea9426d4d21c77577,
 * from dskvr/nips#25): a hello without exactly one port, or any other window-level
 * message before the handoff, closes every port the message transferred, binds no
 * identity and revokes at once so the host removes the frame. It is never dropped
 * while the shell keeps waiting for a later hello.
 *
 * @module
 */

import { assertNappletFramePolicy } from './frame-policy.js';
import { hasNappletReferrerPolicy, hasNappletReferrerPolicyMeta, NAPPLET_REFERRER_POLICY } from './napplet-url-privacy.js';
import type { Runtime } from '@kehto/runtime';
import type { NappletMessage } from '@napplet/core';
import { hasNestedContext } from './nested-context-tripwire.js';
import { isClaimedPort, matchesPortBinding, originRegistry, watchPortRetirement } from './origin-registry.js';
import { handleShellReady, registerSourceSession, type ShellReadyState } from './shell-ready.js';
import type { NappletMessageDecision, NappletRevocationReason, ShellAdapter, UnroutedMessageInfo } from './types.js';

/** The NIP-5D port handoff message type (nostr-protocol/nips#2303). */
export const NAPPLET_HELLO = 'napplet.hello';

/** Deferred envelopes one binding can hold before the shell revokes it. */
export const MAX_DEFERRED_MESSAGES = 1024;

/** Dependencies of {@link createNip5dTransport}. */
export interface Nip5dTransportOptions {
  readonly hooks: ShellAdapter;
  readonly runtime: Runtime;
  readonly state: ShellReadyState;
}

/** Options for `ShellBridge.observeFrame`. */
export interface NappletFrameObservation {
  /**
   * Ignored. The nested-context tripwire runs for every observed frame, because NIP-5D requires a shell to treat a
   * child browsing context as replacement. Passing `false` logs `[KEHTO_OBSERVE_FRAME_LOCK_IGNORED]` once per page.
   *
   * @deprecated Omit it. Kept so existing hosts still compile; see docs/compatibility.md.
   */
  readonly nestedContextLock?: boolean;
}

/** The transport surface ShellBridge exposes. */
export interface Nip5dTransport {
  handleMessage(event: MessageEvent): void;
  revokeNapplet(windowId: string, reason?: NappletRevocationReason): void;
  releaseDeferred(windowId: string): number;
  observeFrame(
    frame: HTMLIFrameElement,
    windowId: string,
    options?: NappletFrameObservation,
  ): () => void;
  destroy(): void;
}

/**
 * Fire the optional {@link ShellAdapter.onUnroutedMessage} diagnostic hook for a
 * message the bridge is about to drop. Extracts the envelope `type` defensively
 * (the message-shape guard hasn't run yet at the drop points) and never throws —
 * a misbehaving host hook must not break message handling.
 */
export function reportUnrouted(
  hooks: ShellAdapter,
  event: MessageEvent,
  reason: UnroutedMessageInfo['reason'],
): void {
  if (!hooks.onUnroutedMessage) return;
  const data = event.data as { type?: unknown } | null | undefined;
  const type = typeof data === 'object' && data !== null && typeof data.type === 'string'
    ? data.type
    : undefined;
  try {
    hooks.onUnroutedMessage({ type, origin: event.origin, reason });
  } catch {
    // Observability must never break routing — swallow host hook errors.
  }
}

interface PortBinding {
  readonly port: MessagePort;
  readonly sourceWindow: Window;
  readonly origin: string;
  readonly registrationId: number;
  /** Envelopes held by the host's filter, in arrival order. Gone with the binding. */
  readonly deferred: NappletMessage[];
}

export const REVOCATION_DETAIL: Readonly<Record<NappletRevocationReason, string>> = {
  'window-message': 'A window-level message other than the single napplet.hello arrived from the frame',
  'second-hello': 'A second napplet.hello arrived from the frame',
  'invalid-hello': 'napplet.hello did not carry exactly one MessagePort',
  'second-load': 'The frame loaded a second document (navigation or reload)',
  'port-closed': 'The bound NIP-5D port closed or failed',
  'deferred-overflow': `More than ${MAX_DEFERRED_MESSAGES} deferred messages were waiting for this frame`,
  'nested-context': 'A napplet held a child browsing context',
  host: 'The host revoked the napplet binding',
  'runtime-worker-failed': 'The runtime worker failed, was terminated, or missed the revoke deadline',
};

/**
 * Ask the host's filter what to do with an envelope. This is a policy decision,
 * so a filter that throws or returns an unknown value drops the envelope.
 */
function decideDispatch(hooks: ShellAdapter, windowId: string, envelope: NappletMessage): NappletMessageDecision {
  if (!hooks.filterNappletMessage) return 'dispatch';
  try {
    const decision = hooks.filterNappletMessage(windowId, envelope);
    return decision === 'dispatch' || decision === 'defer' ? decision : 'drop';
  } catch {
    return 'drop';
  }
}

function isHello(data: unknown): boolean {
  return typeof data === 'object' && data !== null && (data as { type?: unknown }).type === NAPPLET_HELLO;
}

let referrerPolicyWarned = false;

/** Warn once when a napplet frame lacks the referrer policy that keeps the shell URL out of `document.referrer`. */
function warnWithoutReferrerPolicy(frame: object): void {
  const candidate = frame as Partial<Pick<HTMLIFrameElement, 'getAttribute'>> & { ownerDocument?: Document | null };
  if (referrerPolicyWarned || typeof candidate.getAttribute !== 'function') return;
  const attribute = hasNappletReferrerPolicy(candidate as Pick<HTMLIFrameElement, 'getAttribute'>);
  const meta = !candidate.ownerDocument || hasNappletReferrerPolicyMeta(candidate.ownerDocument);
  if (attribute && meta) return;
  referrerPolicyWarned = true;
  console.warn(
    `[kehto] A napplet frame can read the shell URL from document.referrer (${attribute ? 'host page has no referrer meta' : `frame has no referrerpolicy="${NAPPLET_REFERRER_POLICY}"`}). Call denyNappletReferrer(frame) before assigning srcdoc, and add renderNappletReferrerPolicyMeta() to the host page <head> (WebKit ignores the attribute for srcdoc).`,
  );
}

/** Report a frame's second load, the evidence that its verified document was replaced. */
function observeFrameLoads(
  frame: HTMLIFrameElement,
  onSecondLoad: () => void,
): () => void {
  warnWithoutReferrerPolicy(frame);
  let loads = 0;
  const onLoad = (): void => {
    loads += 1;
    if (loads > 1) onSecondLoad();
  };
  frame.addEventListener('load', onLoad);
  return () => frame.removeEventListener('load', onLoad);
}

/**
 * Why a window-level message must revoke instead of binding a port, or null for a valid first hello.
 * NIP-5D: `napplet.hello` is the only window-level message a napplet sends, once, with exactly one port.
 */
function helloFailure(event: MessageEvent, alreadyBound: boolean): NappletRevocationReason | null {
  if (alreadyBound) return isHello(event.data) ? 'second-hello' : 'window-message';
  if (!isHello(event.data)) return 'window-message';
  return (event.ports ?? []).length === 1 ? null : 'invalid-hello';
}

/**
 * Close every port a rejected window-level message transferred. NIP-5D (nostr-protocol/nips#2303 at
 * 15b7044, Identity): on a bootstrap fault "the shell MUST close every port the message transferred".
 * Kehto applies the same rule after the handoff, so a rejected message never leaves a live port behind.
 */
export function closeTransferredPorts(event: MessageEvent): void {
  for (const port of event.ports ?? []) {
    if (isClaimedPort(port)) continue;
    try {
      port.close();
    } catch {
      // Closing is best effort per port; one failure must not keep the others open.
    }
  }
}

/** A FLOW handoff can only move octet buffers. Never retain a port supplied as extra data. */
export function retireFlowAttachments(event: MessageEvent): void {
  if (event.ports?.length && typeof event.data?.type === 'string' && event.data.type.startsWith('flow.')) {
    closeTransferredPorts(event);
  }
}

/**
 * Classify a window-level message and, when it must be rejected, close every port it transferred.
 * A rejected message revokes at once: dropping it and waiting would let a later hello from napplet code bind.
 */
export function rejectWindowMessage(event: MessageEvent, alreadyBound: boolean): NappletRevocationReason | null {
  const failure = helloFailure(event, alreadyBound);
  if (failure) closeTransferredPorts(event);
  return failure;
}

let observationOptOutWarned = false;

/** Warn once when a host asks `observeFrame` to skip the tripwire, which NIP-5D does not allow. */
function warnIgnoredObservationOptOut(observation: NappletFrameObservation): void {
  if (observationOptOutWarned || observation.nestedContextLock !== false) return;
  observationOptOutWarned = true;
  console.warn(
    '[KEHTO_OBSERVE_FRAME_LOCK_IGNORED] observeFrame({ nestedContextLock: false }) is ignored: NIP-5D requires the shell to revoke a napplet that holds a child browsing context, so the tripwire stays on. Drop the option; experimental.nestedContextLock: false still lifts the in-realm locks. Warned once per page.',
  );
}

let revocationHookWarned = false;

/** Warn once when the host cannot remove a revoked frame because it has no revocation hook. */
export function warnWithoutRevocationHook(hooks: ShellAdapter): void {
  if (revocationHookWarned || hooks.onNappletRevoked) return;
  revocationHookWarned = true;
  console.warn(
    '[kehto] A napplet binding was revoked, but the host has no ShellAdapter.onNappletRevoked hook. NIP-5D requires the host to remove the iframe on every teardown; implement onNappletRevoked to remove or replace the frame.',
  );
}

/** Check the host document and remember which element to remove on a fault. */
export function createFrameObserver(
  observed: WeakMap<Window, HTMLIFrameElement>,
  revokeNapplet: Nip5dTransport['revokeNapplet'],
): Nip5dTransport['observeFrame'] {
  return (frame, windowId, observation = {}) => {
    try {
      assertNappletFramePolicy(frame.ownerDocument);
    } catch (error) {
      revokeNapplet(windowId);
      frame.remove();
      throw error;
    }
    const win = originRegistry.getIframeWindow(windowId);
    if (win) observed.set(win, frame);
    return observeNappletFrame(frame, windowId, observation, (reason) => {
      if (!win || originRegistry.getIframeWindow(windowId) === win) revokeNapplet(windowId, reason);
    });
  };
}

/** Watch one frame: a second load revokes, and so does a child frame at load. */
function observeNappletFrame(
  frame: HTMLIFrameElement,
  windowId: string,
  observation: NappletFrameObservation,
  revoke: (reason: NappletRevocationReason) => void,
): () => void {
  warnIgnoredObservationOptOut(observation);
  const stopLoads = observeFrameLoads(frame, () => revoke('second-load'));
  const onLoad = (): void => {
    if (hasNestedContext(originRegistry.getIframeWindow(windowId))) revoke('nested-context');
  };
  frame.addEventListener('load', onLoad);
  return () => {
    stopLoads();
    frame.removeEventListener('load', onLoad);
  };
}

/** The session and readiness inputs for one bound window. */
function sessionContext(
  { hooks, runtime, state }: Nip5dTransportOptions,
  windowId: string,
  binding: PortBinding,
) {
  return {
    hooks,
    origin: binding.origin,
    runtime,
    state,
    sourceRegistrationId: binding.registrationId,
    sourceWindow: binding.sourceWindow,
    windowId,
    isCurrent: () => matchesPortBinding(binding.sourceWindow, windowId, binding.registrationId, binding.port),
  };
}

function windowMessageHandler(
  hooks: ShellAdapter,
  currentBinding: (id: string) => PortBinding | undefined,
  revokeNapplet: Nip5dTransport['revokeNapplet'],
  bindPort: (id: string, source: Window, origin: string, port: MessagePort) => void,
): Nip5dTransport['handleMessage'] {
  return function handleMessage(event: MessageEvent): void {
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

    const bound = Boolean(currentBinding(windowId) || originRegistry.getPort(windowId));
    const failure = rejectWindowMessage(event, bound);
    if (failure) revokeNapplet(windowId, failure);
    else if (hasNestedContext(sourceWindow)) {
      closeTransferredPorts(event);
      revokeNapplet(windowId, 'nested-context');
    } else bindPort(windowId, sourceWindow, event.origin, event.ports[0]);
  };
}

/**
 * Create the port-bound transport for one bridge/runtime pair.
 *
 * @param options - Host hooks, runtime and NAP-SHELL readiness state
 * @returns The transport surface
 * @example
 * ```ts
 * const transport = createNip5dTransport({ hooks, runtime, state });
 * window.addEventListener('message', transport.handleMessage);
 * ```
 */
export function createNip5dTransport(options: Nip5dTransportOptions): Nip5dTransport {
  const { hooks, runtime, state: shellReadyState } = options;
  const bindings = new Map<string, PortBinding>();
  const observed = new WeakMap<Window, HTMLIFrameElement>();

  /** The live binding for a window; drops bindings whose port the host already unregistered. */
  function currentBinding(windowId: string): PortBinding | undefined {
    const binding = bindings.get(windowId);
    if (binding && !matchesPortBinding(binding.sourceWindow, windowId, binding.registrationId, binding.port)) {
      binding.port.onmessage = null;
      bindings.delete(windowId);
      return undefined;
    }
    return binding;
  }

  function revokeNapplet(windowId: string, reason: NappletRevocationReason = 'host'): void {
    const binding = currentBinding(windowId);
    const registered = originRegistry.getIframeWindow(windowId);
    const frame = registered && observed.get(registered);
    if (!binding && !registered) return;
    bindings.delete(windowId);
    if (binding) binding.port.onmessage = null;
    // Closes the port and marks the Window spent so it can never be re-bound.
    originRegistry.unregister(windowId);
    runtime.destroyWindow(windowId);
    runtime.sessionRegistry.unregister(windowId);
    shellReadyState.environments.delete(windowId);
    shellReadyState.sessionRegistration.delete(windowId);
    warnWithoutRevocationHook(hooks);
    try {
      hooks.onNappletRevoked?.({ windowId, reason, detail: REVOCATION_DETAIL[reason] });
    } catch {
      // A misbehaving host hook must not keep a revoked binding alive.
    } finally {
      // The host owns deliberate retirement and may reuse the blank slot.
      // On a fault, remove the old frame even if the hook failed.
      if (reason !== 'host' && frame?.isConnected) frame.remove();
    }
  }

  function dispatchEnvelope(windowId: string, binding: PortBinding, msg: unknown): void {
    // NIP-5D envelope-only guard (clean break — no legacy array support)
    if (typeof msg !== 'object' || msg === null || typeof (msg as { type?: unknown }).type !== 'string') return;
    const envelope = msg as NappletMessage;
    try {
      hooks.onNappletMessage?.(windowId, envelope);
    } catch {
      // Observability must never break routing — swallow host hook errors.
    }
    if (currentBinding(windowId) !== binding) return;
    const context = sessionContext(options, windowId, binding);

    // Bind a known iframe to its verified creation identity before domain dispatch.
    if (!registerSourceSession(context)) return;

    // NAP-SHELL's optional readiness exchange is handled locally. It skips the
    // host filter because the first shell.ready has to get its shell.init, and
    // withholding shell.init can't stand in for policy (NAP-SHELL).
    if (envelope.type === 'shell.ready') {
      handleShellReady(context);
      return;
    }

    const decision = decideDispatch(hooks, windowId, envelope);
    // The filter may have revoked this binding from inside the callback.
    if (decision === 'drop' || currentBinding(windowId) !== binding) return;

    // Later envelopes can't overtake deferred ones: domains rely on arrival order.
    if (decision === 'defer' || binding.deferred.length > 0) {
      if (binding.deferred.length >= MAX_DEFERRED_MESSAGES) {
        revokeNapplet(windowId, 'deferred-overflow');
        return;
      }
      binding.deferred.push(envelope);
      return;
    }

    // Delegate to runtime — runtime handles NAP domain dispatch
    runtime.handleMessage(windowId, envelope);
  }

  /**
   * Dispatch a window's deferred envelopes in arrival order. ACL and firewall
   * checks run now, against the state at release, not at arrival.
   */
  function releaseDeferred(windowId: string): number {
    const binding = currentBinding(windowId);
    if (!binding) return 0;
    let released = 0;
    while (binding.deferred.length > 0 && currentBinding(windowId) === binding) {
      if (hasNestedContext(binding.sourceWindow)) {
        revokeNapplet(windowId, 'nested-context');
        break;
      }
      const envelope = binding.deferred.shift() as NappletMessage;
      if (!registerSourceSession(sessionContext(options, windowId, binding))) continue;
      runtime.handleMessage(windowId, envelope);
      released += 1;
    }
    return released;
  }

  function bindPort(windowId: string, sourceWindow: Window, origin: string, port: MessagePort): void {
    if (!originRegistry.bindPort(windowId, port)) {
      if (!isClaimedPort(port)) port.close();
      revokeNapplet(windowId, 'second-hello');
      return;
    }
    const binding: PortBinding = {
      port,
      sourceWindow,
      origin,
      registrationId: originRegistry.getRegistrationId(sourceWindow) ?? 0,
      deferred: [],
    };
    bindings.set(windowId, binding);
    watchPortRetirement(port, () => runtime.revokeFlows(windowId));
    const isCurrent = (): boolean => currentBinding(windowId) === binding;
    port.onmessage = (portEvent: MessageEvent) => {
      retireFlowAttachments(portEvent);
      if (!isCurrent()) return;
      if (hasNestedContext(binding.sourceWindow)) revokeNapplet(windowId, 'nested-context');
      else dispatchEnvelope(windowId, binding, portEvent.data);
    };
    // A host that already unregistered the window closed this port itself;
    // isCurrent() is then false and the stale binding was dropped.
    const onPortFailure = (): void => {
      if (isCurrent()) revokeNapplet(windowId, 'port-closed');
    };
    port.addEventListener('close', onPortFailure);
    port.addEventListener('messageerror', onPortFailure);
    port.start();
    // NIP-5D binds the verified identity at the first valid hello, so the
    // session and its frozen grants exist from here on. Shell pushes
    // (theme.changed, identity.changed, service broadcasts) then reach a
    // napplet that only listens, without waiting for its first envelope.
    registerSourceSession(sessionContext(options, windowId, binding));
  }

  function destroy(): void {
    // Shutdown closes every bound port; those frames can never be re-bound.
    for (const [windowId, binding] of bindings) {
      binding.port.onmessage = null;
      if (originRegistry.getPort(windowId) === binding.port) originRegistry.unregister(windowId);
    }
    bindings.clear();
  }

  const observeFrame = createFrameObserver(observed, revokeNapplet);
  const handleMessage = windowMessageHandler(hooks, currentBinding, revokeNapplet, bindPort);
  return { handleMessage, revokeNapplet, releaseDeferred, observeFrame, destroy };
}

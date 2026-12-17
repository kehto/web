/**
 * kehto/session.ts — One booted variant of the first-party Kehto target.
 *
 * Probes are loaded the way a Kehto host loads a napplet: a signed manifest is
 * verified, the artifact hash is computed from its bytes, and
 * `admitBrowserDocument` produces the CSP and namespace prelude and commits the
 * `srcdoc` after the frame's identity is registered. The one exception is the
 * scoped legacy-Firewall session (`openLegacyFirewall`, kehto/web#494): its
 * runtime has no `permissions`, which canonical admission requires, so it
 * loads through `admitLegacyDocument` instead.
 */
import {
  admitBrowserDocument,
  createShellBridge,
  originRegistry,
  resolveShellEnvironment,
  type NappletMessage,
  type OriginIdentity,
  type SessionEntry,
  type ShellAdapter,
  type ShellBridge,
} from '@kehto/shell';
import type { TranscriptEntry, WireDirection } from '../model.js';
import { renderProbeArtifact, renderWireTap } from '../probe/artifact.js';
import type { ProbePlan } from '../probe/plan.js';
import type {
  BootstrapFault, FrameEvidence, ProbeEndpoint, ProbeRejection, ProbeSpec, RevocationEvidence, RogueEvidence, TargetSession,
  TargetVariant,
} from '../target.js';
import { createBackends, type Backends, type SessionGate } from './backends.js';
import { admitLegacyDocument } from './legacy-admission.js';
import { createProbeStage, type ProbeChannel, type ProbeStage } from './frames.js';
import { publishAndVerifyProbe } from './manifest.js';
import type { KehtoTamper } from './tamper.js';

const PRELUDE_MARKER = '<script data-kehto-nip5d-injection>';

/** Shared, mutable state of one session. */
interface SessionState {
  readonly variant: TargetVariant;
  readonly tamper: KehtoTamper;
  readonly stage: ProbeStage;
  readonly backends: Backends;
  readonly bridge: ShellBridge;
  readonly hooks: ShellAdapter;
  readonly grants: Map<string, ReadonlySet<string> | 'all'>;
  readonly frames: Map<string, HTMLIFrameElement>;
  readonly retire: Map<string, () => void>;
  readonly revocations: RevocationEvidence[];
  readonly transcript: TranscriptEntry[];
  readonly clock: { seq: number; readonly started: number };
  counter: number;
  /** Endpoint id prefix; a scoped session uses its own so ids never collide with its parent's. */
  readonly prefix: string;
  readonly gate: SessionGate;
}

function record(
  state: SessionState, endpoint: string, direction: WireDirection, tap: 'frame' | 'host', envelope: unknown,
  extra: { withheld?: boolean; receivers?: number } = {},
): void {
  let copy: unknown;
  try { copy = JSON.parse(JSON.stringify(envelope === undefined ? null : envelope)) as unknown; } catch { copy = String(envelope); }
  state.transcript.push({
    seq: state.clock.seq += 1,
    at: Math.round((performance.now() - state.clock.started) * 10) / 10,
    variant: `${state.variant.profile}/${state.variant.shell}`,
    endpoint, direction, tap, envelope: copy,
    ...(extra.withheld ? { withheld: true } : {}),
    ...(extra.receivers !== undefined ? { receivers: extra.receivers } : {}),
  });
}

/** The window-level message and transferred ports each bootstrap fault posts. */
const FAULT_POSTS: Readonly<Record<BootstrapFault, string>> = {
  'hello-without-port': 'p.postMessage({type:"napplet.hello"},"*");',
  'hello-with-two-ports': 'var a=new MessageChannel(),b=new MessageChannel();p.postMessage({type:"napplet.hello"},"*",[a.port2,b.port2]);',
  'window-message': 'var c=new MessageChannel();p.postMessage({type:"shell.ready"},"*",[c.port2]);',
};

/** Host-owned script that commits a NIP-5D bootstrap fault before the shell's own bootstrap runs. */
function renderBootstrapFault(fault: BootstrapFault): string {
  return `<script data-kehto-conformance-fault>(function(){var p=window.parent;${FAULT_POSTS[fault]}})();</script>`;
}

/** Insert the raw-wire tap, and any bootstrap fault, ahead of the shell's own bootstrap. */
function instrument(srcdoc: string, spec: ProbeSpec, fault?: BootstrapFault): string {
  if (!spec.rawWire && !fault) return srcdoc;
  const tap = spec.rawWire ? renderWireTap(spec.hold) : '';
  const faultScript = fault ? renderBootstrapFault(fault) : '';
  return srcdoc.replace(PRELUDE_MARKER, () => `${tap}${faultScript}${PRELUDE_MARKER}`);
}

function endpointFor(state: SessionState, input: {
  id: string; frame: HTMLIFrameElement | null; channel: ProbeChannel | null; rejection: ProbeRejection | null;
  granted: readonly string[]; artifact: string; verifiedHash: string;
}): ProbeEndpoint {
  const { id, frame, channel, rejection, granted, artifact, verifiedHash } = input;
  return {
    id,
    rejection,
    warnings: [],
    grantedDomains: granted,
    evidence(): FrameEvidence {
      const entry = state.bridge.runtime.sessionRegistry.getEntryByWindowId(id);
      const endpointId = state.backends.incEndpointId(state.bridge, id);
      return {
        ...(channel ? { framePolicyBeforeCreation: channel.framePolicyBeforeCreation } : {}),
        sandbox: frame?.getAttribute('sandbox') ?? '',
        src: frame?.getAttribute('src') ?? null,
        srcdoc: frame?.srcdoc ?? '',
        artifact,
        verifiedHash,
        boundIdentity: entry ? { dTag: entry.dTag, artifactHash: entry.aggregateHash } : null,
        ...(endpointId ? { endpointId } : {}),
      };
    },
    async report(timeoutMs = 4000) {
      if (!channel) return null;
      await state.stage.waitFor(channel, () => channel.report !== null, timeoutMs);
      return channel.report;
    },
    async waitMark(name, timeoutMs = 4000) {
      if (!channel) return false;
      return state.stage.waitFor(channel, () => channel.marks.includes(name), timeoutMs);
    },
    signal(name) {
      if (!frame || !channel) return;
      // A signal posted before the probe document listens would be lost; wait for its boot report.
      if (channel.booted) state.stage.signal(frame, name);
      else void state.stage.waitFor(channel, () => channel.booted, 6000).then(() => state.stage.signal(frame, name));
    },
    forge(message, from = 'parent') {
      if (!frame) return;
      if (from === 'sibling') state.stage.postFromSibling(frame, message);
      else frame.contentWindow?.postMessage(message, '*');
    },
  };
}

async function loadProbe(state: SessionState, spec: ProbeSpec, fault?: BootstrapFault): Promise<ProbeEndpoint> {
  const artifact = renderProbeArtifact(spec.plan, { requires: spec.requires, optional: spec.optional });
  const verified = await publishAndVerifyProbe(spec, artifact);
  const id = `${state.prefix}-${state.counter += 1}`;
  const identity: OriginIdentity = Object.freeze({
    dTag: verified.manifest.dTag,
    aggregateHash: verified.artifactHash,
    permissionPrincipal: { kind: 'verified' as const, manifestKey: verified.manifest.catalogId, artifactHash: verified.artifactHash },
  });
  state.grants.set(verified.artifactHash, spec.grants === 'all' ? 'all' : new Set(spec.grants));
  const environment = resolveShellEnvironment(state.hooks, identity);
  const { frame, channel } = state.stage.createFrame((wire) => record(state, id, wire.direction, 'frame', wire.envelope, wire));
  const entry: SessionEntry = {
    pubkey: '', windowId: id, origin: 'null', type: 'nip5d',
    dTag: identity.dTag, aggregateHash: identity.aggregateHash,
    permissionPrincipal: identity.permissionPrincipal,
    registeredAt: Date.now(), instanceId: crypto.randomUUID(), provenance: 'nip-5d',
  };
  // Only a runtime without `permissions` reaches the legacy Firewall gate, and canonical admission needs it.
  const admit = state.gate === 'legacy-firewall' ? admitLegacyDocument : admitBrowserDocument;
  const result = await admit({
    hostDocument: frame.ownerDocument,
    runtime: state.bridge.runtime,
    entry,
    verifiedHtml: artifact,
    available: environment.capabilities.domains,
    required: verified.manifest.requires,
    optional: verified.manifest.optional ?? [],
    remoteSources: [],
    isCurrentSource: () => frame.isConnected,
    commit(srcdoc, admitted) {
      const win = frame.contentWindow;
      if (!win) throw new Error('probe frame has no content window');
      const allowed = new Set(admitted.domains);
      originRegistry.register(win, id, identity);
      originRegistry.setEnvironment(win, Object.freeze({
        capabilities: Object.freeze({ domains: Object.freeze([...admitted.domains]) }),
        services: Object.freeze(environment.services.filter((service) => allowed.has(service))),
      }));
      state.bridge.observeFrame(frame, id);
      state.frames.set(id, frame);
      const prepared = instrument(srcdoc, spec, fault);
      frame.srcdoc = state.tamper.srcdoc?.(prepared, spec) ?? prepared;
    },
    onRetire() {
      const win = frame.contentWindow;
      if (win && originRegistry.getWindowId(win) === id) originRegistry.unregister(id);
    },
  });
  if (result.status !== 'committed') {
    frame.remove();
    return endpointFor(state, {
      id, frame: null, channel: null, granted: [], artifact, verifiedHash: verified.artifactHash,
      rejection: { stage: 'preflight', reason: result.status, deniedRequired: result.deniedRequired, executed: false },
    });
  }
  state.retire.set(id, result.retire);
  return endpointFor(state, { id, frame, channel, rejection: null, granted: result.domains, artifact, verifiedHash: verified.artifactHash });
}

/** Mutation only: register a frame whose bytes were never verified, with every advertised domain. */
async function admitUnverified(state: SessionState, frame: HTMLIFrameElement, id: string): Promise<void> {
  const hash = 'a'.repeat(64);
  const identity: OriginIdentity = Object.freeze({
    dTag: 'unverified', aggregateHash: hash,
    permissionPrincipal: { kind: 'development' as const, target: 'conformance-unverified', artifactHash: hash },
  });
  const environment = resolveShellEnvironment(state.hooks, identity);
  const result = await admitBrowserDocument({
    hostDocument: frame.ownerDocument,
    runtime: state.bridge.runtime,
    entry: {
      pubkey: '', windowId: id, origin: 'null', type: 'nip5d', dTag: identity.dTag, aggregateHash: hash,
      permissionPrincipal: identity.permissionPrincipal, registeredAt: Date.now(), instanceId: crypto.randomUUID(), provenance: 'nip-5d',
    },
    verifiedHtml: '<!doctype html><html><head></head><body></body></html>',
    available: environment.capabilities.domains, required: [], optional: environment.capabilities.domains, remoteSources: [],
    isCurrentSource: () => frame.isConnected,
    commit(_srcdoc, admitted) {
      const win = frame.contentWindow;
      if (!win) return;
      originRegistry.register(win, id, identity);
      originRegistry.setEnvironment(win, Object.freeze({
        capabilities: Object.freeze({ domains: Object.freeze([...admitted.domains]) }),
        services: Object.freeze([...environment.services]),
      }));
    },
    onRetire() { originRegistry.unregister(id); },
  });
  if (result.status !== 'committed') throw new Error(`mutation could not admit the rogue frame: ${result.status}`);
}

/** Load a frame the runtime never registered, with its own hello and raw port. */
async function loadRogue(state: SessionState, plan: ProbePlan): Promise<RogueEvidence> {
  const id = `rogue-${state.counter += 1}`;
  const { frame, channel } = state.stage.createFrame((wire) => record(state, id, wire.direction, 'frame', wire.envelope, wire));
  if (state.tamper.adoptRogue) await admitUnverified(state, frame, id);
  const hello = '<script>(function(){var c=new MessageChannel();c.port1.start();window.parent.postMessage({type:"napplet.hello"},"*",[c.port2]);})();</script>';
  frame.srcdoc = renderProbeArtifact(plan).replace('<head>', () => `<head>${renderWireTap()}${hello}`);
  await state.stage.waitFor(channel, () => channel.report !== null, 6000);
  const dispatched = state.transcript.filter((entry) => entry.endpoint === id && entry.tap === 'host');
  frame.remove();
  return { report: channel.report, dispatched };
}

function destroyEndpoint(state: SessionState, id: string): void {
  if (!state.tamper.keepRuntimeStateOnDestroy) {
    state.bridge.revokeNapplet(id, 'host');
    state.retire.get(id)?.();
  }
  state.retire.delete(id);
  state.frames.get(id)?.remove();
  state.frames.delete(id);
}

/** Wire the host-side taps and revocation handling into the adapter. */
function tapHooks(state: Omit<SessionState, 'bridge' | 'hooks'>, hooks: ShellAdapter, self: () => SessionState): ShellAdapter {
  const tamper = state.tamper;
  const tapped: ShellAdapter = {
    ...hooks,
    capabilities: {
      ...hooks.capabilities,
      resolveEnvironment(identity, available) {
        const grant = state.grants.get(identity.aggregateHash);
        if (!grant || grant === 'all') return available;
        return { domains: available.domains.filter((domain) => grant.has(domain)), services: available.services.filter((name) => grant.has(name)) };
      },
    },
    onNappletMessage(windowId, message) {
      record(self(), windowId, 'napplet->runtime', 'host', message);
    },
    onNappletRevoked(revocation) {
      const frame = state.frames.get(revocation.windowId);
      frame?.remove();
      state.frames.delete(revocation.windowId);
      state.revocations.push({ endpoint: revocation.windowId, reason: revocation.reason, frameRemoved: frame ? !frame.isConnected : true });
    },
    ...(tamper.filterMessage ? { filterNappletMessage: (windowId: string, message: NappletMessage) => tamper.filterMessage!(windowId, message) } : {}),
  };
  return tamper.hooks?.(tapped) ?? tapped;
}

/**
 * Boot one variant.
 *
 * @param variant - Profile and shell mode.
 * @param host - Element that receives the probe stage.
 * @param tamper - Interposition points used only by the mutation self-tests.
 * @returns The session.
 */
export async function bootKehtoSession(
  variant: TargetVariant, host: HTMLElement, tamper: KehtoTamper = {}, scope: SessionScope = {},
): Promise<TargetSession> {
  // Probes report to the stage's named collector frame, so a scoped session shares its parent's stage.
  const stage = scope.parent?.stage ?? createProbeStage(host);
  const gate: SessionGate = scope.gate ?? 'permissions';
  const backends = createBackends(variant, gate);
  const partial = {
    variant, tamper, stage, backends,
    grants: new Map<string, ReadonlySet<string> | 'all'>(),
    frames: new Map<string, HTMLIFrameElement>(),
    retire: new Map<string, () => void>(),
    revocations: [] as RevocationEvidence[],
    transcript: scope.parent?.transcript ?? [] as TranscriptEntry[],
    clock: scope.parent?.clock ?? { seq: 0, started: performance.now() },
    counter: 0,
    prefix: scope.parent ? 'fw' : 'ep',
    gate,
  };
  // The adapter needs the session for its taps, and the session needs the bridge.
  const holder: { state?: SessionState } = {};
  const hooks = tapHooks(partial, backends.hooks, () => holder.state as SessionState);
  const bridge = createShellBridge(hooks);
  const state: SessionState = { ...partial, bridge, hooks };
  holder.state = state;
  backends.attach(bridge);
  tamper.attached?.(bridge);

  const previousPost = originRegistry.postToNapplet;
  // A scoped session delivers through the unwrapped registry, so its parent's taps never see its traffic.
  const postToNapplet = scope.parent?.deliver ?? previousPost.bind(originRegistry);
  originRegistry.postToNapplet = (windowId: string, message: unknown): boolean => {
    const outgoing = tamper.outbound ? tamper.outbound(windowId, message) : [message];
    let delivered = false;
    for (const item of outgoing) {
      record(state, windowId, 'runtime->napplet', 'host', item);
      delivered = postToNapplet(windowId, item) || delivered;
    }
    return delivered;
  };
  window.addEventListener('message', bridge.handleMessage);

  const advertised = (): { domains: readonly string[]; services: readonly string[] } => {
    const environment = resolveShellEnvironment(hooks, { dTag: 'advertised', aggregateHash: '' });
    const live = { domains: environment.capabilities.domains, services: environment.services };
    return tamper.advertised?.(live) ?? live;
  };

  return {
    variant,
    advertised,
    loadProbe: (spec) => loadProbe(state, spec),
    loadRogue: (plan) => loadRogue(state, plan),
    loadFaultedProbe: (spec, fault) => loadProbe(state, spec, fault),
    async destroyEndpoint(id) { destroyEndpoint(state, id); },
    async releaseEndpoints() { for (const id of Array.from(state.frames.keys())) destroyEndpoint(state, id); },
    revocations: () => [...state.revocations],
    transcript: () => [...state.transcript],
    controls: backends.controls,
    control: (name, payload) => backends.control(name, payload, { bridge, hooks, endpoints: () => [...state.frames.keys()] }),
    ...(scope.parent ? {} : {
      openLegacyFirewall: () => openLegacyFirewall({ variant, host, bridge, stage, transcript: state.transcript, clock: state.clock, deliver: postToNapplet }),
    }),
    async dispose() {
      for (const id of Array.from(state.frames.keys())) destroyEndpoint(state, id);
      window.removeEventListener('message', bridge.handleMessage);
      originRegistry.postToNapplet = previousPost;
      bridge.destroy();
      backends.dispose();
      // A scoped session's frames were unregistered above; the parent's registrations stay.
      if (!scope.parent) {
        originRegistry.clear();
        stage.dispose();
      }
    },
  };
}

/** What a scoped session borrows from the session that opened it. */
interface ParentLink {
  readonly stage: ProbeStage;
  readonly transcript: TranscriptEntry[];
  readonly clock: { seq: number; readonly started: number };
  /** The registry's unwrapped delivery function. */
  readonly deliver: (windowId: string, message: unknown) => boolean;
}

/** How {@link bootKehtoSession} is scoped. */
interface SessionScope {
  readonly gate?: SessionGate;
  readonly parent?: ParentLink;
}

/**
 * Boot a scoped session whose runtime denies through the legacy Firewall gate.
 * Only one bridge may bind a frame's hello, so the parent stops listening until
 * the scoped session is disposed.
 */
async function openLegacyFirewall(link: ParentLink & { variant: TargetVariant; host: HTMLElement; bridge: ShellBridge }): Promise<TargetSession> {
  window.removeEventListener('message', link.bridge.handleMessage);
  let scoped: TargetSession;
  try {
    scoped = await bootKehtoSession(link.variant, link.host, {}, { gate: 'legacy-firewall', parent: link });
  } catch (error) {
    window.addEventListener('message', link.bridge.handleMessage);
    throw error;
  }
  return {
    ...scoped,
    async dispose() {
      try { await scoped.dispose(); } finally { window.addEventListener('message', link.bridge.handleMessage); }
    },
  };
}

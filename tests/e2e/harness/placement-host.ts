/**
 * Runtime placement host (kehto/web#568). One page, two placements:
 * `?placement=main` (default) or `?placement=worker`. Add `&observe=1` to load
 * the worker setup module that reports envelope traffic back to this page.
 *
 * Used by tests/e2e/runtime-placement.spec.ts and by the placement benchmark
 * in tests/bench.
 */

import {
  assertNappletFramePolicy,
  createShellBridge,
  denyNappletReferrer,
  originRegistry,
  prepareNappletSrcdoc,
  type NappletMessage,
  type NostrEvent,
  type NostrFilter,
  type NappletRevocation,
  type ShellAdapter,
} from '@kehto/shell';
import { renderBenchNapplet, renderRelayBenchNapplet, type BenchNappletConfig, type RelayBenchConfig } from './bench-napplet.js';
import { createWsRelayPool, relayTierFor } from './ws-relay-pool.js';

const params = new URLSearchParams(location.search);
const placement = params.get('placement') === 'worker' ? 'worker' : 'main';
const observe = params.has('observe');
/** Where the relay service runs: `main` (host service; proxied in worker placement), `runtime` (runtime worker), `worker` (own worker). */
const relay = params.get('relay');
const audio = params.has('audio');
const RELAY_URL = new URL('/relay', location.href).href.replace(/^http/, 'ws');
const audioCounts: number[] = [];
const HASH = '0'.repeat(64);

interface EnvelopeRecord { readonly windowId: string; readonly dir: 'in' | 'out'; readonly type: string }

const envelopes: EnvelopeRecord[] = [];
const revocations: Array<Pick<NappletRevocation, 'windowId' | 'reason'>> = [];
const frames = new Map<string, HTMLIFrameElement>();
let counter = 0;

function record(windowId: string, dir: 'in' | 'out', message: unknown): void {
  const type = (message as { type?: unknown } | null)?.type;
  if (typeof type === 'string') envelopes.push({ windowId, dir, type });
}

/**
 * `relay=main` is phase 1's relay path: the host's relay pool on the main
 * thread, reached from a worker runtime over the link, where filter-specific
 * `selectRelayTier` falls back to the host's default tier.
 */
const mainPool = relay === 'main' ? createWsRelayPool() : null;

const hooks: ShellAdapter = {
  relayPool: {
    getRelayPool: () => (mainPool ? {
      subscription: (urls: string[], filters: NostrFilter[]) => ({
        subscribe: (observer: (item: unknown) => void) => mainPool.subscribe(urls, filters, (item) => observer(item)),
      }),
      publish: (urls: string[], event: NostrEvent) => mainPool.publish(urls, event),
      request: (urls: string[], filters: NostrFilter[]) => ({
        subscribe: (observer: { next: (event: unknown) => void; complete: () => void }) => mainPool.subscribe(urls, filters, (item) => {
          if (item === 'EOSE') observer.complete(); else observer.next(item);
        }),
      }),
    } : null),
    trackSubscription() {}, untrackSubscription() {},
    openScopedRelay() {}, closeScopedRelay() {}, publishToScopedRelay: () => false,
    selectRelayTier: (filters: NostrFilter[]) => (mainPool ? relayTierFor(RELAY_URL, filters) : []),
  },
  relayConfig: {
    addRelay() {}, removeRelay() {},
    getRelayConfig: () => ({ discovery: [], super: [], outbox: [] }), getNip66Suggestions: () => null,
  },
  windowManager: { createWindow: () => null },
  auth: { getUserPubkey: () => null, getSigner: () => null },
  config: { getNappUpdateBehavior: () => 'banner' },
  hotkeys: { executeHotkeyFromForward() {} },
  workerRelay: { getWorkerRelay: () => null },
  crypto: { verifyEvent: async () => true },
  capabilities: { resolveEnvironment: () => ({ domains: ['shell', 'inc', 'theme', 'relay'], services: [] }) },
  onNappletRevoked: (revocation) => {
    revocations.push({ windowId: revocation.windowId, reason: revocation.reason });
    frames.get(revocation.windowId)?.remove();
    frames.delete(revocation.windowId);
  },
  ...(observe && placement === 'main' ? { onNappletMessage: (windowId: string, message: NappletMessage) => record(windowId, 'in', message) } : {}),
};

if (observe && placement === 'main') {
  const post = originRegistry.postToNapplet.bind(originRegistry);
  originRegistry.postToNapplet = (windowId, message) => {
    record(windowId, 'out', message);
    return post(windowId, message);
  };
}

const bridge = createShellBridge(hooks, placement === 'worker'
  ? {
    experimental: {
      runtimePlacement: 'worker',
      runtimeWorker: {
        ...(observe ? { setupModule: new URL('/placement-setup.js', location.href).href } : {}),
        ...(relay === 'runtime' ? { setupModule: new URL('/relay-setup.js', location.href).href } : {}),
        hostFunctions: {
          envelope: (windowId, dir, type) => record(String(windowId), dir as 'in' | 'out', { type }),
          audio: (count) => { audioCounts.push(Number(count)); },
        },
      },
      ...(relay === 'worker' ? {
        servicePlacement: { relay: 'worker' as const },
        serviceWorkers: { relay: { createWorker: () => new Worker(new URL('./relay-service-worker.ts', import.meta.url), { type: 'module' }) } },
      } : {}),
    },
  }
  : {});
window.addEventListener('message', bridge.handleMessage);

/** Create a sandboxed napplet frame, bind its identity, then assign the verified document. */
function mount(dTag: string, srcdoc: string): string {
  const windowId = `placement-${++counter}`;
  assertNappletFramePolicy(document);
  const iframe = document.createElement('iframe');
  iframe.id = windowId;
  iframe.sandbox.add('allow-scripts');
  denyNappletReferrer(iframe);
  iframe.width = '120';
  iframe.height = '40';
  document.getElementById('frames')!.appendChild(iframe);
  frames.set(windowId, iframe);
  originRegistry.register(iframe.contentWindow!, windowId, { dTag, aggregateHash: HASH });
  bridge.observeFrame(iframe, windowId);
  iframe.srcdoc = srcdoc;
  return windowId;
}

async function loadFixture(name: string): Promise<string> {
  const response = await fetch(`/napplets/${name}/index.html`);
  if (!response.ok) throw new Error(`Fixture ${name} returned HTTP ${response.status}`);
  return mount(`${name}-${counter + 1}`, await response.text());
}

function loadBench(pairs: number, load: Omit<BenchNappletConfig, 'role' | 'pair'>): string[] {
  const ids: string[] = [];
  for (let pair = 0; pair < pairs; pair++) {
    for (const role of ['echo', 'ping'] as const) {
      const html = renderBenchNapplet({ ...load, role, pair });
      ids.push(mount(`bench-${role}-${pair}`, prepareNappletSrcdoc(html, { domains: ['inc'] })));
    }
  }
  return ids;
}

function loadRelayBench(count: number, load: Omit<RelayBenchConfig, 'index'>): string[] {
  const ids: string[] = [];
  for (let index = 0; index < count; index++) {
    ids.push(mount(`relay-bench-${index}`, prepareNappletSrcdoc(renderRelayBenchNapplet({ ...load, index }), { domains: ['relay'] })));
  }
  return ids;
}

/** A napplet that emits `blocks` INC events on topic `audio.block`. */
function loadAudioSource(blocks: number): string {
  const script = `for (let i = 0; i < ${blocks}; i++) window.napplet.inc.emit('audio.block', { seq: i, samples: new Array(128).fill(0) });`;
  return mount('audio-source', prepareNappletSrcdoc(`<!doctype html><html><head><meta charset="utf-8"><title>audio</title></head><body><script>${script}</script></body></html>`, { domains: ['inc'] }));
}

async function startAudio(): Promise<void> {
  const context = new AudioContext();
  await context.audioWorklet.addModule('/pcm-sink-worklet.js');
  const node = new AudioWorkletNode(context, 'pcm-sink');
  node.connect(context.destination);
  // Port messages reach the worklet without a running context; resume() can wait for a user gesture.
  void context.resume().catch(() => undefined);
  bridge.attachMediaPort('runtime', 'pcm', node.port);
}

const api = {
  placement,
  loadFixture,
  loadBench,
  envelopes: () => envelopes.map((entry) => ({ ...entry })),
  revocations: () => revocations.map((entry) => ({ ...entry })),
  revoke: (windowId: string) => bridge.revokeNapplet(windowId),
  publishTheme: (theme: unknown) => bridge.publishTheme(theme as never),
  frameIds: () => Array.from(frames.keys()),
  workerStats: () => bridge.getRuntimeWorkerStats(),
  serviceStats: () => bridge.getServiceWorkerStats(),
  attachMediaPort: () => bridge.attachMediaPort('runtime', 'pcm', new MessageChannel().port1),
  loadRelayBench,
  loadAudioSource,
  audioCounts: () => [...audioCounts],
  relay,
};

declare global {
  interface Window { __placement__: typeof api }
}

window.__placement__ = api;
void (audio ? startAudio() : Promise.resolve()).then(() => {
  document.getElementById('status')!.textContent = `ready:${placement}`;
}, (error: unknown) => {
  document.getElementById('status')!.textContent = `error:${String(error)}`;
});

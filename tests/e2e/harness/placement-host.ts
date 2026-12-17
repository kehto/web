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
  type NappletRevocation,
  type ShellAdapter,
} from '@kehto/shell';
import { renderBenchNapplet, type BenchNappletConfig } from './bench-napplet.js';

const params = new URLSearchParams(location.search);
const placement = params.get('placement') === 'worker' ? 'worker' : 'main';
const observe = params.has('observe');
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

const hooks: ShellAdapter = {
  relayPool: {
    getRelayPool: () => null, trackSubscription() {}, untrackSubscription() {},
    openScopedRelay() {}, closeScopedRelay() {}, publishToScopedRelay: () => false, selectRelayTier: () => [],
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
  capabilities: { resolveEnvironment: () => ({ domains: ['shell', 'inc', 'theme'], services: [] }) },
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
        hostFunctions: { envelope: (windowId, dir, type) => record(String(windowId), dir as 'in' | 'out', { type }) },
      },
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
};

declare global {
  interface Window { __placement__: typeof api }
}

window.__placement__ = api;
document.getElementById('status')!.textContent = `ready:${placement}`;

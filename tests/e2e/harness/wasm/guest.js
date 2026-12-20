import { createShellBridge } from '@kehto/shell';
import { createThemeService } from '@kehto/services';
import { parseManifest, prepareWasm } from '@napplet/wasm';
import { verifyEvent } from 'nostr-tools/pure';
import { exerciseInc } from './inc.js';

const find = (id) => document.getElementById(id);
const canvas = document.querySelector('canvas');
const theme = createThemeService({
  initialTheme: { colors: { background: '#101917', text: '#eff8eb', primary: '#b0f668' } },
});
const requests = new Map();
const bridge = createShellBridge({
  services: { theme: theme.handler },
  crypto: { verifyEvent: async (event) => verifyEvent(event) },
  auth: { getUserPubkey: () => null, getSigner: () => null },
  config: { getNappUpdateBehavior: () => 'banner' },
  hotkeys: { executeHotkeyFromForward() {} },
  windowManager: { createWindow: () => null },
  relayConfig: {
    addRelay() {}, removeRelay() {},
    getRelayConfig: () => ({ discovery: [], super: [], outbox: [] }),
    getNip66Suggestions: () => [],
  },
  relayPool: {
    getRelayPool: () => null, trackSubscription() {}, untrackSubscription() {},
    openScopedRelay() {}, closeScopedRelay() {}, publishToScopedRelay: () => false,
    selectRelayTier: () => [],
  },
  workerRelay: { getWorkerRelay: () => null },
  onNappletMessage(_windowId, { type }) {
    requests.set(type, (requests.get(type) ?? 0) + 1);
    find('requests').replaceChildren(...Array.from(requests, ([name, count]) => {
      const row = document.createElement('code');
      row.textContent = count > 1 ? name + ' × ' + count : name;
      return row;
    }));
  },
});

function list(id, domains, exposed) {
  find(id).replaceChildren(...domains.map((name) => {
    const row = document.createElement('li');
    const status = document.createElement('small');
    const enabled = exposed.includes(name);
    status.classList.toggle('live', enabled);
    status.textContent = enabled ? 'Exposed' : 'Unavailable';
    row.append(name, status);
    return row;
  }));
}

const bytes = new Uint8Array(await (await fetch('/app.wasm')).arrayBuffer());
const manifest = await (await fetch('/manifest.json')).json();
const options = { prepareWasm, bytes, manifest, canvas, domains: ['storage', 'theme'] };
const rejected = [];

async function checkFailure(input, pattern) {
  try {
    const unexpected = await bridge.mountWasm(input);
    unexpected.close();
    throw new Error('Invalid mount succeeded');
  } catch (error) {
    if (!pattern.test(error.message) || bridge.runtime.sessionRegistry.getAllEntries().length) throw error;
    rejected.push(error.message);
  }
}

await checkFailure({ ...options, manifest: { ...manifest, content: 'Modified description' } }, /signature/i);
const changed = bytes.slice();
changed[changed.length - 1] ^= 1;
await checkFailure({ ...options, bytes: changed }, /SHA-256/);
await checkFailure({ ...options, domains: ['theme'] }, /Required domains unavailable: storage/);
if (requests.size) throw new Error('Rejected guest executed');

const mount = await bridge.mountWasm({
  ...options,
  onFailure(error) { find('status').textContent = error.message; },
});
const info = parseManifest(manifest);
const session = bridge.runtime.sessionRegistry.getEntryByWindowId(mount.windowId);
if (session?.permissionPrincipal?.kind !== 'verified' || session.aggregateHash !== info.hash) {
  throw new Error('Signed session does not match artifact');
}
find('title').textContent = info.title;
find('identity').textContent = 'Verified test signature · kind ' + info.event.kind;
find('digest').textContent = info.hash.slice(0, 12) + '…' + info.hash.slice(-8);
find('size').textContent = bytes.byteLength.toLocaleString('en-US') + ' bytes';
list('required', info.required, mount.domains);
list('optional', info.optional, mount.domains);
find('status').textContent = 'Running';
window.demo = {
  rejected, domains: mount.domains, requests,
  changeTheme: () => theme.publishTheme({ colors: { background: '#eff4eb', text: '#162e2c', primary: '#277b48' } }),
  async checkInc() {
    mount.close();
    if (bridge.runtime.sessionRegistry.getAllEntries().length) throw new Error('Session leaked after first mount');
    await exerciseInc(bridge, options);
  },
  close() {
    mount.close();
    const remaining = bridge.runtime.sessionRegistry.getAllEntries().length;
    bridge.destroy();
    return remaining;
  },
};

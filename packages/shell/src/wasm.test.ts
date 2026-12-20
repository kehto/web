import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalAnswer, ApprovalPrompt } from '@kehto/runtime';
import {
  createShellBridge, MAX_DEFERRED_MESSAGES, originRegistry, resolveShellEnvironment,
  type ShellAdapter, type ShellBridge, type WasmEnvelope, type WasmManifest,
  type WasmMountOptions, type WasmStartOptions, type WasmVerification,
} from './index.js';
import { sendHello } from './test-utils.js';

const HASH = '9'.repeat(64);
const SIGNER = 'a'.repeat(64);
const EVENT = 'b'.repeat(64);
const THEME = { colors: { background: '#101917', text: '#eff8eb', primary: '#b0f668' } };
const bridges: ShellBridge[] = [];

function adapter(overrides: Partial<ShellAdapter> = {}): ShellAdapter {
  return {
    services: {},
    auth: { getUserPubkey: () => null, getSigner: () => null },
    config: { getNappUpdateBehavior: () => 'banner' },
    crypto: { verifyEvent: async () => false },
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
    ...overrides,
  };
}

function shell(overrides: Partial<ShellAdapter> = {}) {
  const bridge = createShellBridge(adapter(overrides));
  bridges.push(bridge);
  return bridge;
}

function approvals(prompt: (p: ApprovalPrompt) => Promise<ApprovalAnswer>): ShellAdapter['permissions'] {
  return {
    now: () => 0, prompt, createCancellation: () => new AbortController(),
    schedule(callback, delay) {
      const timer = setTimeout(callback, delay);
      return () => clearTimeout(timer);
    },
  };
}

/** A trusted toolkit double. The browser test exercises the real verifier, worker and guest. */
function guest(manifest: Partial<WasmManifest> = {}, boot?: (start: {
  onMessage(message: WasmEnvelope): void;
}) => void | Promise<void>) {
  const verified: WasmManifest = {
    hash: HASH, publisher: null, id: null, required: ['storage'], optional: [], surface: 'none', ...manifest,
  };
  const send = vi.fn<(message: WasmEnvelope) => void>();
  const close = vi.fn();
  const canDeliver = vi.fn<(event: WasmEnvelope) => boolean>(() => true);
  const preparedCheck = vi.fn<(event: WasmEnvelope) => boolean>(() => true);
  const endpoint = { send, close, canDeliver };
  const start = vi.fn(async (options: WasmStartOptions) => {
    await boot?.({ onMessage: (message) => options.onMessage(message, endpoint) });
    return endpoint;
  });
  const prepareWasm = vi.fn(async (options: WasmVerification) => {
    if ('verifyEvent' in options && !(await options.verifyEvent(options.manifest))) throw new Error('Bad signature');
    return { manifest: verified, start, canDeliver: preparedCheck };
  });
  const input: WasmMountOptions = {
    prepareWasm, bytes: new Uint8Array(), manifest: {}, trustedLocalHash: HASH,
    domains: [...verified.required, ...verified.optional],
  };
  const callbacks = () => start.mock.calls[0]![0];
  return {
    start, prepareWasm, send, close, input, callbacks, canDeliver, preparedCheck,
    emit: (m: WasmEnvelope) => callbacks().onMessage(m, endpoint),
  };
}

function documentPeer(bridge: ShellBridge, windowId: string) {
  const postMessage = vi.fn();
  const frame = { postMessage, length: 0 } as unknown as Window;
  originRegistry.register(frame, windowId, { dTag: windowId, aggregateHash: HASH });
  originRegistry.setEnvironment(frame, { capabilities: { domains: ['inc'] }, services: [] });
  const port = sendHello(bridge, frame);
  const latest = (): WasmEnvelope => postMessage.mock.calls.at(-1)?.[0];
  return { postMessage, send: port.deliver, latest };
}

afterEach(() => {
  for (const bridge of bridges.splice(0)) bridge.destroy();
  originRegistry.clear();
});

describe('WASM admission', () => {
  it('passes a fresh event to the verifier, then binds the verified snapshot to the session', async () => {
    const verifyEvent = vi.fn<ShellAdapter['crypto']['verifyEvent']>(async () => true);
    const bridge = shell({ crypto: { verifyEvent } });
    const wasm = guest({ publisher: SIGNER, id: EVENT });
    const event = { kind: 1063, [Symbol('cached verification')]: true };
    const mount = await bridge.mountWasm({ ...wasm.input, manifest: event, trustedLocalHash: undefined });
    expect(verifyEvent).toHaveBeenCalledWith({ kind: 1063 });
    expect(verifyEvent.mock.calls[0]?.[0]).not.toBe(event);
    const manifestKey = `wasm:1063:${SIGNER}:${EVENT}`;
    expect(bridge.runtime.sessionRegistry.getEntryByWindowId(mount.windowId)).toMatchObject({
      provenance: 'wasm', dTag: manifestKey, aggregateHash: HASH,
      permissionPrincipal: { kind: 'verified', manifestKey, artifactHash: HASH },
    });
  });

  it('never falls back to local trust, accepts a false pin or attributes a local guest to a publisher', async () => {
    const bridge = shell();
    const local = guest();
    await expect(bridge.mountWasm({ ...local.input, trustedLocalHash: undefined })).rejects.toThrow('Bad signature');
    await expect(bridge.mountWasm({ ...local.input, trustedLocalHash: SIGNER })).rejects.toThrow('local WASM identity');
    await expect(bridge.mountWasm(guest({ publisher: SIGNER, id: EVENT }).input)).rejects.toThrow('local WASM identity');
    expect(local.start).not.toHaveBeenCalled();
    expect(bridge.runtime.sessionRegistry.getAllEntries()).toEqual([]);
    const mount = await bridge.mountWasm(local.input);
    expect(bridge.runtime.sessionRegistry.getEntryByWindowId(mount.windowId)?.permissionPrincipal)
      .toEqual({ kind: 'development', target: `wasm:local:${HASH}`, artifactHash: HASH });
  });

  it('requires an explicit host policy, wired domains and a canvas for a visible guest', async () => {
    const bridge = shell({ capabilities: { disabledDomains: ['inc'] } });
    const wasm = guest();
    await expect(bridge.mountWasm({ ...wasm.input, domains: undefined })).rejects.toThrow('storage');
    await expect(bridge.mountWasm(guest({ required: ['resource', 'inc'] }).input)).rejects.toThrow('resource, inc');
    await expect(bridge.mountWasm(guest({ surface: 'rgba8' }).input)).rejects.toThrow('canvas');
    await expect(bridge.attachHostPeer({ dTag: 'peer', aggregateHash: HASH })).rejects.toThrow('inc');
    await expect(bridge.attachHostPeer({ dTag: 'peer', aggregateHash: 'no' })).rejects.toThrow('digest');
    expect(wasm.start).not.toHaveBeenCalled();
    expect(bridge.runtime.sessionRegistry.getAllEntries()).toEqual([]);
  });

  it('intersects host, identity, live and declared sets before boot and returns only matching services', async () => {
    const resolveEnvironment = vi.fn(() => ({
      domains: ['shell', 'storage', 'resource', 'inc', 'identity', 'keys'], services: ['resource', 'other'],
    }));
    const bridge = shell({
      capabilities: { resolveEnvironment, disabledDomains: ['keys'] },
      services: {
        resource: { descriptor: { name: 'resource', version: '1' }, handleMessage() {} },
        other: { descriptor: { name: 'other', version: '1' }, handleMessage() {} },
      },
    });
    const wasm = guest({ optional: ['shell', 'resource', 'theme', 'identity', 'keys'] }, (start) => {
      start.onMessage({ type: 'shell.ready' });
      start.onMessage({ type: 'shell.ready' });
    });
    const mount = await bridge.mountWasm({ ...wasm.input, domains: ['shell', 'resource', 'theme', 'inc', 'keys', 'storage'] });
    expect(resolveEnvironment).toHaveBeenCalledWith(expect.objectContaining({ dTag: `wasm:local:${HASH}` }), expect.anything());
    expect(mount.domains).toEqual(['storage', 'shell', 'resource']);
    expect(Object.isFrozen(mount.domains)).toBe(true);
    expect(wasm.callbacks().domains).toBe(mount.domains);
    expect(wasm.send).toHaveBeenCalledExactlyOnceWith({
      type: 'shell.init', capabilities: { domains: mount.domains }, services: ['resource'],
    });
  });

  it('routes explicitly offered custom contracts subject to identity and operation policy', async () => {
    const handleMessage = vi.fn();
    const hooks = {
      services: {
        'x-palette': {
          descriptor: { name: 'x-palette', version: '1' },
          messageCapabilities: { 'x-palette.read': null },
          handleMessage,
        },
      },
    };
    const bridge = shell(hooks);
    const wasm = guest({ required: ['x-palette'] });
    const mount = await bridge.mountWasm(wasm.input);
    wasm.emit({ type: 'x-palette.read', id: 'one' });
    wasm.emit({ type: 'x-palette.write', id: 'two' });
    expect(handleMessage).toHaveBeenCalledExactlyOnceWith(
      mount.windowId, { type: 'x-palette.read', id: 'one' }, expect.any(Function),
    );
    const identity = { dTag: 'document', aggregateHash: HASH };
    const document = resolveShellEnvironment(adapter(hooks), identity);
    expect(document.capabilities.domains).not.toContain('x-palette');
    const custom = resolveShellEnvironment(adapter(hooks), identity, ['x-palette', 'unwired']);
    expect(custom.capabilities.domains).toContain('x-palette');
    expect(custom.capabilities.domains).not.toContain('unwired');
    const deny = shell({ ...hooks, capabilities: { resolveEnvironment: () => ({ domains: ['x-palette'], services: [] }) } });
    await expect(deny.mountWasm(wasm.input)).rejects.toThrow('x-palette');
    const disabled = shell({ ...hooks, capabilities: { disabledDomains: ['x-palette'] } });
    await expect(disabled.mountWasm(wasm.input)).rejects.toThrow('x-palette');
    const policy = shell({ ...hooks, permissions: approvals(async () => ({ effect: 'deny', lifetime: 'session' })) });
    await expect(policy.mountWasm(wasm.input)).rejects.toThrow('admission denied');
    await expect(policy.mountWasm({ ...wasm.input, domains: undefined })).rejects.toThrow('x-palette');
    expect(wasm.start).toHaveBeenCalledOnce();
  });

  it('never promotes an attachment-only service or a missing built-in backend to an extension', async () => {
    const bridge = shell({
      services: {
        helper: { descriptor: { name: 'helper', version: '1' }, handleMessage() {} },
        upload: {
          descriptor: { name: 'upload', version: '1' }, handleMessage() {},
          messageCapabilities: { 'upload.upload': null },
        },
      },
    });
    const wasm = guest({ optional: ['helper', 'upload'] });
    expect((await bridge.mountWasm(wasm.input)).domains).toEqual(['storage']);
  });

  it('waits for approvals, omits denied options and retires a revoked grant', async () => {
    const prompt = vi.fn<(p: ApprovalPrompt) => Promise<ApprovalAnswer>>()
      .mockResolvedValueOnce({ effect: 'allow', lifetime: 'session' })
      .mockResolvedValueOnce({ effect: 'deny', lifetime: 'session' });
    const bridge = shell({ permissions: approvals(prompt) });
    const wasm = guest({ optional: ['theme', 'shell'] });
    const mount = await bridge.mountWasm({ ...wasm.input, domains: undefined });
    expect(prompt).toHaveBeenCalledTimes(2);
    expect(mount.domains).toEqual(['storage', 'shell']);
    expect(bridge.runtime.permissions?.clear()).toBe(true);
    expect(wasm.close).toHaveBeenCalledOnce();
    expect(bridge.runtime.sessionRegistry.getAllEntries()).toEqual([]);
  });

  it('does not execute after a required denial or cancellation during consent', async () => {
    const denied = shell({ permissions: approvals(async () => ({ effect: 'deny', lifetime: 'session' })) });
    const wasm = guest();
    await expect(denied.mountWasm(wasm.input)).rejects.toThrow('admission denied');
    const prompt = vi.fn(() => new Promise<ApprovalAnswer>(() => {}));
    const waiting = shell({ permissions: approvals(prompt) });
    const controller = new AbortController();
    const pending = waiting.mountWasm({ ...wasm.input, signal: controller.signal });
    await vi.waitFor(() => expect(prompt).toHaveBeenCalledOnce());
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(wasm.start).not.toHaveBeenCalled();
    expect(waiting.runtime.sessionRegistry.getAllEntries()).toEqual([]);
  });
});

describe('WASM endpoint routing', () => {
  it('routes storage during boot without a shell handshake and isolates matching correlation IDs', async () => {
    const bridge = shell();
    const one = guest({}, (start) => start.onMessage({ type: 'storage.get', key: 'name', id: 'one' }));
    const two = guest();
    const a = await bridge.mountWasm(one.input);
    const b = await bridge.mountWasm(two.input);
    expect(a.windowId).not.toBe(b.windowId);
    two.emit({ type: 'storage.get', key: 'name', id: 'one', windowId: a.windowId });
    for (const wasm of [one, two]) {
      expect(wasm.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: 'storage.get.result', id: 'one', value: null }));
    }
    one.emit({ type: 'shell.ready' });
    one.emit({ type: 'identity.getPublicKey', id: 'leak' });
    bridge.publishIdentityChanged(SIGNER);
    expect(one.send).toHaveBeenCalledOnce();
    a.close();
    one.emit({ type: 'storage.get', key: 'after', id: 'two' });
    expect(one.send).toHaveBeenCalledOnce();
    expect(bridge.runtime.sessionRegistry.getAllEntries()).toHaveLength(1);
  });

  it('uses the ordinary runtime and ACL for replies and pushes alongside a document guest', async () => {
    const bridge = shell();
    const wasm = guest({ required: ['theme'] });
    const mount = await bridge.mountWasm(wasm.input);
    const win = { postMessage: vi.fn(), length: 0 };
    const frame = win as unknown as Window;
    originRegistry.register(frame, 'document', { dTag: 'document', aggregateHash: HASH });
    originRegistry.setEnvironment(frame, { capabilities: { domains: ['theme'] }, services: [] });
    const port = sendHello(bridge, frame);
    port.deliver({ type: 'theme.get', id: 'both' });
    wasm.emit({ type: 'theme.get', id: 'both' });
    expect(wasm.send.mock.calls[0]?.[0]).toEqual(win.postMessage.mock.calls[0]?.[0]);
    bridge.publishTheme(THEME);
    expect(wasm.send).toHaveBeenLastCalledWith({ type: 'theme.changed', theme: THEME });
    expect(win.postMessage).toHaveBeenLastCalledWith({ type: 'theme.changed', theme: THEME }, '*');
    bridge.runtime.aclState.block('', `wasm:local:${HASH}`, HASH);
    bridge.publishTheme(THEME);
    expect(wasm.send).toHaveBeenCalledTimes(2);
    expect(win.postMessage).toHaveBeenCalledTimes(3);
    mount.close();
    await expect(bridge.mountWasm(wasm.input)).rejects.toThrow('Blocked napplet');
  });

  it('rejects unnormalized convention identities before routing to custom services or peers', async () => {
    const handleMessage = vi.fn();
    const bridge = shell({
      services: { intent: { descriptor: { name: 'intent', version: '1' }, handleMessage } },
      intent: { isAvailable: () => true },
    });
    const wasm = guest({ required: ['inc', 'intent'] });
    await bridge.mountWasm(wasm.input);
    const dispatch = vi.spyOn(bridge.runtime, 'handleMessage');
    const request = { archetype: 'profile', action: 'open', convention: 'napplet:profile/open' };
    wasm.emit({ type: 'inc.emit', topic: 'napplet:profile/open?pubkey=abc' });
    wasm.emit({ type: 'inc.subscribe', topic: 'napplet:profile/open#fragment', id: 'subscribe' });
    wasm.emit({ type: 'intent.invoke', request: { ...request, action: 'other' }, id: 'invalid' });
    expect(dispatch).not.toHaveBeenCalled();
    expect(handleMessage).not.toHaveBeenCalled();
    expect(wasm.send).toHaveBeenLastCalledWith({
      type: 'intent.invoke.result', id: 'invalid', result: { ok: false, error: 'invalid convention' },
    });
    wasm.emit({ type: 'inc.emit', topic: 'ordinary?topic#abc' });
    wasm.emit({ type: 'intent.invoke', request, id: 'valid' });
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(handleMessage).toHaveBeenCalledOnce();
  });

  it('applies the same observer, fail-closed filter and FIFO release to guest requests', async () => {
    const observer = vi.fn(() => { throw new Error('observer failed'); });
    const filter = vi.fn<NonNullable<ShellAdapter['filterNappletMessage']>>()
      .mockImplementationOnce(() => { throw new Error('filter failed'); })
      .mockReturnValueOnce('defer').mockReturnValue('dispatch');
    const bridge = shell({ onNappletMessage: observer, filterNappletMessage: filter });
    const wasm = guest();
    const mount = await bridge.mountWasm(wasm.input);
    for (const id of ['ignored', 'one', 'two']) wasm.emit({ type: 'storage.get', key: 'key', id });
    expect(observer).toHaveBeenCalledTimes(3);
    expect(wasm.send).not.toHaveBeenCalled();
    expect(bridge.releaseDeferred(mount.windowId)).toBe(2);
    expect(wasm.send.mock.calls.map(([message]) => message.id)).toEqual(['one', 'two']);
    expect(bridge.releaseDeferred(mount.windowId)).toBe(0);
  });

  it.each(['count', 'bytes'])('bounds deferred %s and notifies the host once', async (limit) => {
    const revoked = vi.fn();
    const bridge = shell({ filterNappletMessage: () => 'defer', onNappletRevoked: revoked });
    const wasm = guest({ required: ['inc'] });
    const onFailure = vi.fn();
    const mount = await bridge.mountWasm({ ...wasm.input, onFailure });
    const payload = limit === 'count' ? 1 : new Uint8Array(6 * 1024 * 1024);
    const count = limit === 'count' ? MAX_DEFERRED_MESSAGES : 2;
    for (let i = 0; i < count; i++) wasm.emit({ type: 'inc.emit', topic: 'test', payload });
    expect(wasm.close).not.toHaveBeenCalled();
    wasm.emit({ type: 'inc.emit', topic: 'test', payload });
    expect(wasm.close).toHaveBeenCalledOnce();
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    expect(revoked).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reason: 'deferred-overflow' }));
    expect(bridge.releaseDeferred(mount.windowId)).toBe(0);
  });

  it('retires a private endpoint when the host filter would silently discard channel data', async () => {
    const bridge = shell({ filterNappletMessage: () => 'drop' });
    const wasm = guest({ required: ['inc'] });
    const onFailure = vi.fn();
    await bridge.mountWasm({ ...wasm.input, onFailure });
    wasm.emit({ type: 'inc.channel.broadcast', payload: 42 });
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
    expect(wasm.close).toHaveBeenCalledOnce();
    expect(bridge.runtime.sessionRegistry.getAllEntries()).toEqual([]);
  });

  it('retires after worker failure and ignores stale callbacks and repeated close', async () => {
    const bridge = shell();
    const wasm = guest();
    const onFailure = vi.fn();
    const mount = await bridge.mountWasm({ ...wasm.input, onFailure });
    const error = new Error('worker watchdog');
    wasm.callbacks().onClose(error);
    mount.close();
    wasm.callbacks().onClose();
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(error);
    expect(wasm.close).toHaveBeenCalledOnce();
    expect(wasm.callbacks().signal?.aborted).toBe(true);
    expect(bridge.runtime.sessionRegistry.getAllEntries()).toEqual([]);
  });

  it('cancels a slow start, cleans its late connection and prevents new starts after destroy', async () => {
    let finish!: () => void;
    const bridge = shell();
    const wasm = guest({}, () => new Promise<void>((resolve) => { finish = resolve; }));
    const pending = bridge.mountWasm(wasm.input);
    await vi.waitFor(() => expect(wasm.start).toHaveBeenCalledOnce());
    bridge.destroy();
    finish();
    await expect(pending).rejects.toThrow('retired during startup');
    expect(wasm.close).toHaveBeenCalledOnce();
    await expect(bridge.mountWasm(wasm.input)).rejects.toThrow('destroyed');
    expect(wasm.prepareWasm).toHaveBeenCalledOnce();
  });

  it('carries binary INC over a private host port and closes the channel on guest retirement', async () => {
    const bridge = shell();
    const wasm = guest({ required: ['inc'] });
    const mount = await bridge.mountWasm(wasm.input);
    const peer = await bridge.attachHostPeer({ dTag: 'controller', aggregateHash: HASH });
    expect(peer.domains).toEqual(['inc']);
    const target = bridge.runtime.getIncEndpointId(mount.windowId);
    const hostId = bridge.runtime.getIncEndpointId(peer.windowId);
    expect(target).toEqual(expect.any(String));
    expect(target).not.toBe(hostId);
    const inbox: WasmEnvelope[] = [];
    peer.port.onmessage = ({ data }) => inbox.push(data);
    peer.port.postMessage({ type: 'storage.get', key: 'private', id: 'ignored' });
    peer.port.postMessage({ type: 'inc.channel.open', id: 'open', target });
    await vi.waitFor(() => expect(inbox).toHaveLength(1));
    expect(inbox[0]).toMatchObject({ type: 'inc.channel.open.result', id: 'open', peer: target, channelId: expect.any(String) });
    const { channelId } = inbox[0]!;
    expect(wasm.send).toHaveBeenCalledWith({ type: 'inc.channel.opened', channelId, peer: hostId });
    const samples = new Float32Array([0, -0.5, 0.125]);
    peer.port.postMessage({ type: 'inc.channel.emit', channelId, payload: samples, sender: 'forged' });
    await vi.waitFor(() => expect(wasm.send).toHaveBeenLastCalledWith({
      type: 'inc.channel.event', channelId, sender: hostId, payload: samples,
    }));
    const payload = new Uint8Array([0, 3, 255]).buffer;
    wasm.emit({ type: 'inc.channel.emit', channelId, payload, sender: 'forged' });
    await vi.waitFor(() => expect(inbox[1]).toEqual({ type: 'inc.channel.event', channelId, sender: target, payload }));
    bridge.revokeNapplet(mount.windowId);
    await vi.waitFor(() => expect(inbox[2]).toEqual({ type: 'inc.channel.closed', channelId, reason: 'peer destroyed' }));
    expect(bridge.runtime.getIncEndpointId(mount.windowId)).toBeUndefined();
    peer.close();
    expect(bridge.runtime.sessionRegistry.getAllEntries()).toEqual([]);
  });
});

describe('mixed INC recipients', () => {
  it('preflights the exact event for every carrier before the first topic delivery', async () => {
    const bridge = shell();
    const source = documentPeer(bridge, 'sender');
    const html = documentPeer(bridge, 'receiver');
    const topic = 'mixed';
    const subscribe = { type: 'inc.subscribe', topic, id: 'subscribe' };
    html.send(subscribe);
    const date = new Date('2026-01-01T00:00:00Z');
    source.send({ type: 'inc.emit', topic, payload: date });
    expect(html.latest().payload).toEqual(date);
    const wasm = guest({ required: ['inc'] });
    const mount = await bridge.mountWasm(wasm.input);
    wasm.emit(subscribe);
    html.postMessage.mockClear();
    wasm.send.mockClear();
    wasm.canDeliver.mockImplementation(({ payload }) =>
      !(payload instanceof Date) && !(payload instanceof ArrayBuffer && payload.byteLength >= 8 * 1024 * 1024));
    for (const payload of [date, new ArrayBuffer(8 * 1024 * 1024)]) {
      source.send({ type: 'inc.emit', topic, payload });
      expect(html.postMessage).not.toHaveBeenCalled();
      expect(wasm.send).not.toHaveBeenCalled();
    }
    const sender = bridge.runtime.getIncEndpointId('sender');
    const payload = { data: new Float32Array([0, -0.5, 0.125]), bytes: new Uint8Array([1, 2, 255]).buffer };
    const delivery = { type: 'inc.event', topic, sender, payload };
    source.send({ type: 'inc.emit', topic, payload, sender: 'forged' });
    expect(wasm.canDeliver).toHaveBeenLastCalledWith(delivery);
    expect(wasm.send).toHaveBeenCalledExactlyOnceWith(delivery);
    expect(html.postMessage).toHaveBeenCalledExactlyOnceWith(delivery, '*');
    expect(wasm.preparedCheck).not.toHaveBeenCalled();
    expect(wasm.close).not.toHaveBeenCalled();
    mount.close();
    source.send({ type: 'inc.emit', topic, payload: date });
    expect(html.latest().payload).toEqual(date);
  });

  it('reports a refused open without retiring a guest or its established channels', async () => {
    const bridge = shell();
    const source = documentPeer(bridge, 'sender');
    const wasm = guest({ required: ['inc'] });
    const mount = await bridge.mountWasm(wasm.input);
    const target = bridge.runtime.getIncEndpointId(mount.windowId);
    wasm.send.mockImplementationOnce(() => { throw new Error('queue full'); });
    source.send({ type: 'inc.channel.open', id: 'first', target });
    expect(source.latest()).toEqual({ type: 'inc.channel.open.result', id: 'first', error: 'target unavailable' });
    source.send({ type: 'inc.channel.open', id: 'second', target });
    expect(source.latest().channelId).toEqual(expect.any(String));
    expect(wasm.close).not.toHaveBeenCalled();
  });

  it.each(['unencodable', 'queue full'])('closes only the %s channel and delivers the terminal reason to both sides', async (failure) => {
    const bridge = shell();
    const source = documentPeer(bridge, 'sender');
    const wasm = guest({ required: ['inc'] });
    const onFailure = vi.fn();
    const mount = await bridge.mountWasm({ ...wasm.input, onFailure });
    const target = bridge.runtime.getIncEndpointId(mount.windowId);
    source.send({ type: 'inc.channel.open', id: 'first', target });
    const first = source.latest().channelId;
    source.send({ type: 'inc.channel.open', id: 'second', target });
    const second = source.latest().channelId;
    wasm.send.mockImplementation((message) => {
      if (message.type === 'inc.channel.event' && message.channelId === first) throw new Error(failure);
    });
    source.send({ type: 'inc.channel.emit', channelId: first, payload: failure === 'unencodable' ? new Date() : 1 });
    const closed = { type: 'inc.channel.closed', channelId: first, reason: 'delivery failed' };
    expect(source.latest()).toEqual(closed);
    expect(wasm.send).toHaveBeenLastCalledWith(closed);
    source.send({ type: 'inc.channel.emit', channelId: second, payload: 42 });
    expect(wasm.send).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'inc.channel.event', channelId: second, payload: 42,
    }));
    source.send({ type: 'inc.channel.list', id: 'list' });
    expect(source.latest().channels).toEqual([{ id: second, peer: target }]);
    expect(wasm.canDeliver).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();
    expect(wasm.close).not.toHaveBeenCalled();
  });

  it('connects during the first boot request and closes once on abort before start settles', async () => {
    const bridge = shell();
    const source = documentPeer(bridge, 'sender');
    const controller = new AbortController();
    let finish!: () => void;
    const wasm = guest({ required: ['inc'] }, (start) => {
      start.onMessage({ type: 'inc.subscribe', id: 'first', topic: 'updates' });
      return new Promise<void>((resolve) => { finish = resolve; });
    });
    const pending = bridge.mountWasm({ ...wasm.input, signal: controller.signal });
    await vi.waitFor(() => expect(wasm.send).toHaveBeenCalledWith({ type: 'inc.subscribe.result', id: 'first' }));
    source.send({ type: 'inc.emit', topic: 'updates', payload: 1 });
    expect(wasm.canDeliver).toHaveBeenCalledOnce();
    expect(wasm.preparedCheck).not.toHaveBeenCalled();
    controller.abort();
    finish();
    await expect(pending).rejects.toThrow();
    expect(wasm.close).toHaveBeenCalledOnce();
  });

  it('preflights before connect and preserves a terminal record even at the startup queue limit', async () => {
    const bridge = shell();
    const source = documentPeer(bridge, 'sender');
    const html = documentPeer(bridge, 'receiver');
    const topic = 'updates';
    html.send({ type: 'inc.subscribe', id: 'listen', topic });
    html.postMessage.mockClear();
    let finish!: () => void;
    const wasm = guest({ required: ['inc', 'theme'] }, () =>
      new Promise<void>((resolve) => { finish = resolve; }));
    const pending = bridge.mountWasm(wasm.input);
    await vi.waitFor(() => expect(wasm.start).toHaveBeenCalledOnce());
    const session = bridge.runtime.sessionRegistry.getAllEntries().find((entry) => entry.provenance === 'wasm')!;
    const target = bridge.runtime.getIncEndpointId(session.windowId);
    source.send({ type: 'inc.channel.open', id: 'early', target });
    expect(source.latest()).toMatchObject({ error: 'target unavailable' });

    // Exercise runtime delivery while the guest is registered but still starting.
    const hostSend = (message: WasmEnvelope) => bridge.runtime.handleMessage(session.windowId, message);
    hostSend({ type: 'inc.subscribe', id: 's', topic });
    wasm.preparedCheck.mockReturnValueOnce(false);
    source.send({ type: 'inc.emit', topic, payload: new Date() });
    expect(html.postMessage).not.toHaveBeenCalled();
    source.send({ type: 'inc.emit', topic, payload: 2 });
    expect(html.latest().payload).toBe(2);
    expect(wasm.preparedCheck).toHaveBeenCalledTimes(2);
    const peer = bridge.runtime.getIncEndpointId('sender');
    hostSend({ type: 'inc.channel.open', id: 'a', target: peer });
    const first = source.latest().channelId;
    hostSend({ type: 'inc.channel.open', id: 'b', target: peer });
    const second = source.latest().channelId;
    for (let i = 4; i < MAX_DEFERRED_MESSAGES; i++) bridge.publishTheme(THEME);
    source.send({ type: 'inc.emit', topic, payload: 3 });
    expect(html.latest().payload).toBe(2);
    source.send({ type: 'inc.channel.emit', channelId: first, payload: 4 });
    const closed = { type: 'inc.channel.closed', channelId: first, reason: 'delivery failed' };
    expect(source.latest()).toEqual(closed);
    finish();
    const mount = await pending;
    expect(wasm.send).toHaveBeenCalledTimes(MAX_DEFERRED_MESSAGES + 1);
    expect(wasm.send).toHaveBeenLastCalledWith(closed);
    source.send({ type: 'inc.channel.emit', channelId: second, payload: 5 });
    expect(wasm.send).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'inc.channel.event', payload: 5 }));
    expect(wasm.close).not.toHaveBeenCalled();
    mount.close();
  });
});

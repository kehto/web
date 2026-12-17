import { describe, expect, it, vi } from 'vitest';
import { mediaOnCommand, mediaOnEnded, mediaSendCommand } from '@napplet/nap/media/sdk';
import { cvmDiscover } from '@napplet/nap/cvm/sdk';
import { intentAvailable, intentHandlers } from '@napplet/nap/intent/sdk';
import { resourceBytes, resourceBytesMany } from '@napplet/nap/resource/sdk';
import { webrtcOnEvent, webrtcSendBytes } from '@napplet/nap/webrtc/sdk';
import {
  injectNappletNamespacePrelude,
  renderNappletNamespacePrelude,
} from './napplet-namespace.js';

type PostedMessage = { type: string; id?: string; [key: string]: unknown };
type PreludeListener = (event: PreludeTestEvent) => void;

interface PreludeTestEvent {
  source?: unknown;
  currentTarget?: unknown;
  data?: unknown;
  key?: string;
  code?: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  repeat?: boolean;
  target?: unknown;
  defaultPrevented: boolean;
  preventDefault: () => void;
}

interface PreludeKeydownInit {
  key?: string;
  code?: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
  isComposing?: boolean;
  repeat?: boolean;
  target?: unknown;
}

interface PreludeTestWindow {
  napplet?: Record<string, unknown>;
  parent: { postMessage: (message: PostedMessage, targetOrigin: string, transfer?: unknown[]) => void };
  MessageChannel: new () => { port1: unknown; port2: unknown };
  crypto: { randomUUID: () => string };
  document: {
    activeElement: unknown;
    addEventListener: (type: string, listener: PreludeListener) => void;
    removeEventListener: (type: string, listener: PreludeListener) => void;
  };
  addEventListener: (type: string, listener: PreludeListener) => void;
  removeEventListener: (type: string, listener: PreludeListener) => void;
  dispatchMessage: (source: unknown, message: PostedMessage) => void;
  dispatchParentMessage: (message: PostedMessage) => void;
  dispatchKeydown: (event: PreludeKeydownInit) => PreludeTestEvent;
  /** NAP envelopes the prelude sent over its private NIP-5D port. */
  postedMessages: PostedMessage[];
  postedMessageListenerCounts: number[];
  /** Window-level `napplet.hello` handoffs, with their transferred ports. */
  hellos: Array<{ message: PostedMessage; targetOrigin: string; transfer: unknown[] }>;
  /** Optional observer called after each port post (lets tests answer synchronously). */
  onPortPost?: (message: PostedMessage) => void;
}

/**
 * Synchronous NIP-5D channel double: the prelude keeps port1 private and
 * hands port2 to the shell in `napplet.hello`. Real MessageChannel delivery
 * is asynchronous; transport semantics are proven in shell-bridge tests.
 */
function createPreludeChannel(
  postedMessages: PostedMessage[],
  postedMessageListenerCounts: number[],
  portListeners: Set<PreludeListener>,
  onPost: (message: PostedMessage) => void,
) {
  return class PreludeTestChannel {
    readonly port1 = {
      postMessage(message: PostedMessage) {
        postedMessages.push(message);
        postedMessageListenerCounts.push(portListeners.size);
        onPost(message);
      },
      addEventListener(type: string, listener: PreludeListener) {
        if (type === 'message') portListeners.add(listener);
      },
      removeEventListener(type: string, listener: PreludeListener) {
        if (type === 'message') portListeners.delete(listener);
      },
      start() {},
      close() {},
    };
    readonly port2 = { transferred: true };
  };
}

function createPreludeTestWindow(napplet?: Record<string, unknown>): PreludeTestWindow {
  const windowListeners = new Map<string, Set<PreludeListener>>();
  const documentListeners = new Map<string, Set<PreludeListener>>();
  const portListeners = new Set<PreludeListener>();
  const postedMessages: PostedMessage[] = [];
  const postedMessageListenerCounts: number[] = [];
  const hellos: PreludeTestWindow['hellos'] = [];
  let testWindow: PreludeTestWindow | null = null;
  const Channel = createPreludeChannel(
    postedMessages, postedMessageListenerCounts, portListeners,
    (message) => testWindow?.onPortPost?.(message),
  );
  let privatePort: unknown = null;
  let nextId = 0;
  const parent = {
    postMessage(message: PostedMessage, targetOrigin: string, transfer: unknown[] = []) {
      // Window-level traffic: NIP-5D allows only the single napplet.hello.
      hellos.push({ message, targetOrigin, transfer });
    },
  };
  const add = (listeners: Map<string, Set<PreludeListener>>, type: string, listener: PreludeListener): void => {
    let byType = listeners.get(type);
    if (!byType) {
      byType = new Set();
      listeners.set(type, byType);
    }
    byType.add(listener);
  };
  const remove = (listeners: Map<string, Set<PreludeListener>>, type: string, listener: PreludeListener): void => {
    listeners.get(type)?.delete(listener);
  };
  const dispatch = (listeners: Map<string, Set<PreludeListener>>, type: string, event: PreludeTestEvent): void => {
    for (const listener of listeners.get(type) ?? []) listener(event);
  };
  const document = {
    activeElement: null as unknown,
    addEventListener(type: string, listener: PreludeListener) {
      add(documentListeners, type, listener);
    },
    removeEventListener(type: string, listener: PreludeListener) {
      remove(documentListeners, type, listener);
    },
  };
  testWindow = {
    napplet,
    parent,
    MessageChannel: class extends Channel {
      constructor() {
        super();
        privatePort = this.port1;
      }
    },
    postedMessages,
    postedMessageListenerCounts,
    hellos,
    document,
    crypto: {
      randomUUID: () => `id-${++nextId}`,
    },
    addEventListener(type, listener) {
      add(windowListeners, type, listener);
    },
    removeEventListener(type, listener) {
      remove(windowListeners, type, listener);
    },
    dispatchMessage(source, message) {
      dispatch(windowListeners, 'message', {
        source,
        data: message,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      });
    },
    dispatchParentMessage(message) {
      // The shell answers over the bound port, never at window level.
      const event: PreludeTestEvent = {
        data: message,
        currentTarget: privatePort,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      for (const listener of [...portListeners]) listener(event);
    },
    dispatchKeydown(init) {
      const event: PreludeTestEvent = {
        key: init.key ?? '',
        code: init.code ?? '',
        ctrlKey: init.ctrlKey ?? false,
        altKey: init.altKey ?? false,
        shiftKey: init.shiftKey ?? false,
        metaKey: init.metaKey ?? false,
        isComposing: init.isComposing ?? false,
        repeat: init.repeat ?? false,
        target: init.target ?? document.activeElement,
        defaultPrevented: false,
        preventDefault() {
          this.defaultPrevented = true;
        },
      };
      dispatch(documentListeners, 'keydown', event);
      dispatch(windowListeners, 'keydown', event);
      return event;
    },
  };
  return testWindow;
}

function withoutShellReady(target: PreludeTestWindow): PostedMessage[] {
  return target.postedMessages.filter((message) => message.type !== 'shell.ready');
}

function elementTarget(
  tagName: string,
  options: { type?: string; isContentEditable?: boolean; closestContentEditable?: boolean } = {},
): { tagName: string; type?: string; isContentEditable?: boolean; closest: (selector: string) => unknown } {
  return {
    tagName,
    type: options.type,
    isContentEditable: options.isContentEditable,
    closest: (selector: string) => (
      options.closestContentEditable && selector.includes('contenteditable') ? {} : null
    ),
  };
}

function runPrelude(script: string, target: PreludeTestWindow): void {
  const source = script.match(/<script[^>]*>([\s\S]*)<\/script>/)?.[1];
  if (!source) {
    throw new Error('missing namespace prelude source');
  }
  new Function('window', source)(target);
}

describe('napplet request correlation ids', () => {
  // kehto/web#351: these ids only pair a napplet's own request with its result
  // inside one private MessagePort, so the realm may fall back to a non-random
  // source where a sandboxed frame on non-localhost HTTP has no randomUUID.
  it('still sends distinct request ids when the napplet realm has no crypto.randomUUID', async () => {
    const target = createPreludeTestWindow();
    (target as { crypto: unknown }).crypto = { getRandomValues: (bytes: Uint8Array) => bytes };
    runPrelude(renderNappletNamespacePrelude({ domains: ['cvm'] }), target);
    const registry = (target.napplet!.cvm as { registry: Record<string, (...args: unknown[]) => Promise<unknown>> }).registry;
    target.onPortPost = message => target.dispatchParentMessage({ type: `${message.type}.result`, id: message.id, has: true });
    await expect(registry.has({ family: 'rooms' })).resolves.toBe(true);
    await expect(registry.has({ family: 'rooms' })).resolves.toBe(true);
    const ids = target.postedMessages.filter(message => message.type === 'cvm.registry.has').map(message => message.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(id).toMatch(/^napplet-\d+-/);
  });

  it('calls native randomUUID on the realm Crypto receiver', async () => {
    const target = createPreludeTestWindow();
    const provider = { randomUUID(this: unknown) { if (this !== provider) throw new TypeError('Illegal invocation'); return 'native-id'; } };
    (target as { crypto: unknown }).crypto = provider;
    runPrelude(renderNappletNamespacePrelude({ domains: ['cvm'] }), target);
    const registry = (target.napplet!.cvm as { registry: Record<string, (...args: unknown[]) => Promise<unknown>> }).registry;
    void registry.has({ family: 'rooms' });
    expect(target.postedMessages.at(-1)).toMatchObject({ type: 'cvm.registry.has', id: 'native-id' });
  });
});

describe('CVM registry injected binding', () => {
  it('uses canonical selectors before shell.ready and ignores untrusted results', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['cvm'] }), target);
    const registry = (target.napplet!.cvm as { registry: Record<string, (...args: unknown[]) => Promise<unknown>> }).registry;
    const settled = vi.fn();
    const pending = registry.has({ family: 'rooms' }).then(settled);
    const sent = target.postedMessages.at(-1)!;
    expect(sent).toMatchObject({ type: 'cvm.registry.has', selector: { family: 'rooms' } });
    expect(sent).not.toHaveProperty('family');
    target.dispatchMessage({}, { type: 'cvm.registry.has.result', id: sent.id, has: true });
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    target.dispatchParentMessage({ type: 'cvm.registry.has.result', id: sent.id, has: false });
    await pending;
    expect(settled).toHaveBeenCalledExactlyOnceWith(false);
    target.dispatchParentMessage({ type: 'cvm.registry.has.result', id: sent.id, has: true });
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it('warns once for string-family calls while canonical selectors stay quiet', async () => {
    const target = createPreludeTestWindow();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      runPrelude(renderNappletNamespacePrelude({ domains: ['cvm'] }), target);
      const registry = (target.napplet!.cvm as { registry: Record<string, (...args: unknown[]) => Promise<unknown>> }).registry;
      target.onPortPost = message => target.dispatchParentMessage({ type: `${message.type}.result`, id: message.id, has: false });
      await registry.has({ family: 'rooms' });
      expect(warn).not.toHaveBeenCalled();
      await registry.has('rooms');
      await registry.has('rooms');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('[KEHTO_CVM_FAMILY_SELECTOR]'));
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('{ family } or { schemaHash }'));
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('once per iframe'));
      expect(target.postedMessages.at(-1)).toMatchObject({ selector: { family: 'rooms' } });
    } finally { warn.mockRestore(); }
  });
});

describe('CVM request injected binding', () => {
  // NAP-CVM #31 @ 28cf1bdb, Message handling: a notification or response
  // completes "After transport publication, result without `message`; API
  // returns `null`", while a request resolves with its MCP response.
  it('resolves null for notification and response acks, and the MCP response for a request', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['cvm'] }), target);
    const cvm = target.napplet!.cvm as { request(server: unknown, message: unknown): Promise<unknown> };
    target.onPortPost = (message) => target.dispatchParentMessage({ type: 'cvm.request.result', id: message.id });
    await expect(cvm.request({ pubkey: 'a'.repeat(64) }, { jsonrpc: '2.0', method: 'notifications/initialized' })).resolves.toBeNull();
    await expect(cvm.request({ pubkey: 'a'.repeat(64) }, { jsonrpc: '2.0', id: 'srv-1', result: {} })).resolves.toBeNull();
    // A request-form ack without its response is still a failure.
    await expect(cvm.request({ pubkey: 'a'.repeat(64) }, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).rejects.toThrow('cvm.request.result missing message');
    const response = { jsonrpc: '2.0', id: 2, result: { tools: [] } };
    target.onPortPost = (message) => target.dispatchParentMessage({ type: 'cvm.request.result', id: message.id, message: response });
    await expect(cvm.request({ pubkey: 'a'.repeat(64) }, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).resolves.toEqual(response);
    target.onPortPost = (message) => target.dispatchParentMessage({ type: 'cvm.request.result', id: message.id, error: 'invalid message' });
    await expect(cvm.request({ pubkey: 'a'.repeat(64) }, { jsonrpc: '2.0', id: 'srv-9', result: {} })).rejects.toThrow('invalid message');
  });
});

describe('NAP-UPLOAD injected info and status', () => {
  // NAP-UPLOAD #33 @ f5cc981e: `upload.info.result` is `id`, `info`, `error?`, so a
  // failed info reply carries a redacted `info: { rails: [] }` (#518). The error
  // still rejects rather than resolving to the placeholder info, and an error-only
  // status reply (the bounded spec gap) rejects with its error.
  it('rejects on error even when the reply carries the required redacted info', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['upload'] }), target);
    const upload = target.napplet!.upload as { info(): Promise<unknown>; status(uploadId: string): Promise<unknown> };
    target.onPortPost = (message) => target.dispatchParentMessage({ type: 'upload.info.result', id: message.id, info: { rails: [] }, error: 'denied: upload:write' });
    await expect(upload.info()).rejects.toThrow('denied: upload:write');
    target.onPortPost = (message) => target.dispatchParentMessage({ type: 'upload.status.result', id: message.id, error: 'unknown upload' });
    await expect(upload.status('nope')).rejects.toThrow('unknown upload');
    const info = { rails: [{ rail: 'blossom', enabled: true }] };
    target.onPortPost = (message) => target.dispatchParentMessage({ type: 'upload.info.result', id: message.id, info });
    await expect(upload.info()).resolves.toEqual(info);
  });
});

describe('NAP-MEDIA injected lifecycle', () => {
  it('retains terminal events, guards parent source and survives shim reassignment without shell', () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['media'] }), target);
    const media = target.napplet!.media as {
      command(id: string, command: unknown): void;
      onState(id: string, cb: (state: unknown) => void): { close(): void };
      onCommand(id: string, cb: (command: unknown) => void): { close(): void };
      onEnded(id: string, cb: (ended: unknown) => void): { close(): void };
    };
    const states = vi.fn(), commands = vi.fn(), ended = vi.fn();
    media.onState('s', states); media.onCommand('s', commands); media.onEnded('s', ended);
    const result = { type: 'media.session.create.result', id: 'c', sessionId: 's', owner: 'shell' };
    target.dispatchMessage({}, result);
    target.dispatchParentMessage({ type: 'media.state', sessionId: 's', status: 'playing' });
    expect(states).not.toHaveBeenCalled();
    target.dispatchParentMessage(result);
    target.dispatchMessage({}, { type: 'media.session.ended', sessionId: 's', reason: 'policy' });
    target.dispatchParentMessage({ type: 'media.state', sessionId: 's', status: 'paused', reason: 'focus-lost' });
    target.dispatchParentMessage({ type: 'media.command', sessionId: 's', action: 'play', reason: 'focus-gained' });
    expect(states).toHaveBeenCalledWith({ status: 'paused', reason: 'focus-lost' });
    expect(commands).toHaveBeenCalledWith({ action: 'play', reason: 'focus-gained' });
    target.napplet = { media: { onEnded: () => {} } };
    expect(target.napplet.media).toBe(media);
    const terminal = { type: 'media.session.ended', sessionId: 's', reason: 'preempted' };
    target.dispatchParentMessage(terminal); target.dispatchParentMessage(terminal);
    target.dispatchParentMessage({ type: 'media.state', sessionId: 's', status: 'playing' });
    target.dispatchParentMessage({ type: 'media.command', sessionId: 's', action: 'play' });
    expect(states).toHaveBeenCalledTimes(1); expect(commands).toHaveBeenCalledTimes(1);
    expect(ended).toHaveBeenCalledTimes(1);
    const late = vi.fn(); media.onEnded('s', late);
    expect(late).toHaveBeenCalledExactlyOnceWith({ sessionId: 's', reason: 'preempted' });
    const before = target.postedMessages.length;
    media.command('s', { action: 'play' });
    expect(target.postedMessages).toHaveLength(before);
  });

  it('warns once per legacy boundary and keeps canonical commands quiet', () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const target = createPreludeTestWindow();
      runPrelude(renderNappletNamespacePrelude({ domains: ['media'] }), target);
      const media = target.napplet!.media as {
        command(id: string, command: unknown): void;
        sendCommand(id: string, action: string, value?: number): void;
        onCommand(id: string, cb: (action: unknown, value?: unknown) => void): { close(): void };
      };
      media.command('s', { action: 'seek', value: 12, reason: 'user' });
      media.onCommand('s', command => { void command; });
      expect(warning).not.toHaveBeenCalled();
      media.sendCommand('s', 'seek', 12); media.sendCommand('s', 'play');
      const calls: unknown[] = [];
      const sub = media.onCommand('s', (action, value) => calls.push({ action, value }));
      media.onCommand('s', (_action, _value) => {});
      expect(warning.mock.calls).toEqual([
        [expect.stringContaining('[KEHTO-MEDIA-SEND-COMMAND] Deprecated media API; use media.command')],
        [expect.stringContaining('[KEHTO-MEDIA-COMMAND-CALLBACK] Deprecated media API; use media.onCommand')],
      ]);
      target.dispatchParentMessage({ type: 'media.session.create.result', id: 'c', sessionId: 's', owner: 'napplet' });
      target.dispatchParentMessage({ type: 'media.command', sessionId: 's', action: 'seek', value: 12 });
      expect(calls).toEqual([{ action: 'seek', value: 12 }]);
      sub.close();
      target.dispatchParentMessage({ type: 'media.command', sessionId: 's', action: 'play' });
      expect(calls).toHaveLength(1);
    } finally { warning.mockRestore(); }
  });
});

async function withGlobalWindow<T>(target: PreludeTestWindow, run: () => T | Promise<T>): Promise<T> {
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, 'window');
  const originalWindow = (globalThis as { window?: unknown }).window;
  Object.defineProperty(globalThis, 'window', {
    value: target,
    configurable: true,
  });
  try {
    return await run();
  } finally {
    if (hadWindow) {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
      });
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
}

function requireDomain(domain: string): Record<string, (...args: unknown[]) => unknown> {
  const win = (globalThis as { window?: { napplet?: Record<string, unknown> } }).window;
  const value = win?.napplet?.[domain];
  if (!value || typeof value !== 'object') {
    throw new Error(`window.napplet.${domain} is unavailable`);
  }
  return value as Record<string, (...args: unknown[]) => unknown>;
}

const sdkLike = {
  intent: {
    open: (archetype: string, payload?: unknown, opts?: Record<string, unknown>) => (
      requireDomain('intent').open(archetype, payload, opts) as Promise<unknown>
    ),
  },
  common: {
    follow: (...pubkeys: string[]) => requireDomain('common').follow(...pubkeys) as Promise<unknown>,
  },
  ble: {
    write: (sessionId: string, target: unknown, data: number[], options?: Record<string, unknown>) => (
      requireDomain('ble').write(sessionId, target, data, options) as Promise<void>
    ),
  },
  serial: {
    write: (sessionId: string, data: Uint8Array) => requireDomain('serial').write(sessionId, data) as Promise<void>,
  },
  webrtc: {
    send: (sessionId: string, payload: unknown) => requireDomain('webrtc').send(sessionId, payload) as Promise<void>,
  },
  dm: {
    messages: (query: Record<string, unknown>) => requireDomain('dm').messages(query) as Promise<unknown>,
  },
  notify: {
    onAction: (callback: (notificationId: unknown, actionId: unknown) => void) => (
      requireDomain('notify').onAction(callback) as { close: () => void }
    ),
  },
  media: {
    onCommand: (sessionId: string, callback: (action: unknown, value?: unknown) => void) => (
      requireDomain('media').onCommand(sessionId, callback) as { close: () => void }
    ),
  },
  cvm: {
    close: (server: string) => requireDomain('cvm').close(server) as Promise<void>,
    listTools: (server: string) => requireDomain('cvm').listTools(server) as Promise<unknown[]>,
  },
  upload: {
    onStatus: (callback: (status: unknown) => void) => (
      requireDomain('upload').onStatus(callback) as { close: () => void }
    ),
  },
};

describe('NIP-5D napplet namespace prelude', () => {
  it('renders only requested bare NAP domains', () => {
    const script = renderNappletNamespacePrelude({
      domains: ['relay', 'identity', 'relay', 'inc:NAP-01', 'perm:browser-relaxation', 'theme'],
    });

    expect(script).toContain('data-kehto-nip5d-injection');
    expect(script).toContain('["relay","identity","theme"]');
    expect(script).toContain('makeShell');
    expect(script).not.toContain('perm:browser-relaxation');
    expect(script).not.toContain('inc:NAP-01');
    expect(script).toContain("set(value)");
    expect(script).toContain("buildNappletNamespace(value)");
  });

  it('installs the NAP-SHELL receiver before signaling ready and caches one immutable unary environment', async () => {
    const target = createPreludeTestWindow();
    const readyEnvironments: unknown[] = [];

    runPrelude(renderNappletNamespacePrelude({ domains: ['shell', 'relay', 'inc'] }), target);

    const shell = target.napplet?.shell as {
      ready: () => Promise<{ capabilities: { domains: readonly string[] }; services: readonly string[] }>;
      supports: (domain: string) => boolean;
      readonly services: readonly string[];
      onReady: (handler: (environment: unknown) => void) => { close(): void };
    };
    expect(typeof shell.ready).toBe('function');
    expect(typeof shell.supports).toBe('function');
    expect(shell.supports.length).toBe(1);
    expect(typeof shell.onReady).toBe('function');
    expect(shell.services).toEqual([]);
    expect(shell.supports('relay')).toBe(true);
    expect(target.postedMessages).toEqual([{ type: 'shell.ready' }]);
    expect(target.postedMessageListenerCounts[0]).toBeGreaterThan(0);

    const subscription = shell.onReady((environment) => readyEnvironments.push(environment));
    const cancelledEnvironments: unknown[] = [];
    const cancelled = shell.onReady((environment) => cancelledEnvironments.push(environment));
    cancelled.close();
    const ready = shell.ready();
    target.dispatchMessage({}, {
      type: 'shell.init',
      capabilities: { domains: ['forged'] },
      services: ['forged'],
    });
    target.dispatchMessage(target, {
      type: 'shell.init',
      capabilities: { domains: ['child'] },
      services: ['child'],
    });
    target.dispatchParentMessage({
      type: 'shell.init',
      capabilities: { domains: ['relay', 'inc', 'relay', 'Relay', '', 1] },
      services: ['relay-pool', 'storage', 'relay-pool', 1],
    });
    const environment = await ready;

    expect(environment).toEqual({
      capabilities: { domains: ['relay', 'inc', 'Relay'] },
      services: ['relay-pool', 'storage'],
    });
    expect(readyEnvironments).toEqual([environment]);
    expect(cancelledEnvironments).toEqual([]);
    expect(shell.supports('relay')).toBe(true);
    expect(shell.supports('inc')).toBe(true);
    expect(shell.supports('Relay')).toBe(false);
    for (const unsupported of ['RELay', ' relay', ' relay ', 'relay ', 'rel', 'relay-pool', '', 'unknown', null, 1, {}]) {
      expect(() => (shell.supports as (domain: unknown) => boolean)(unsupported)).not.toThrow();
      expect((shell.supports as (domain: unknown) => boolean)(unsupported)).toBe(false);
    }
    expect(shell.services).toEqual(['relay-pool', 'storage']);
    expect(Object.isFrozen(environment)).toBe(true);
    expect(Object.isFrozen(environment.capabilities)).toBe(true);
    expect(Object.isFrozen(environment.capabilities.domains)).toBe(true);
    expect(Object.isFrozen(shell.services)).toBe(true);
    expect(() => (environment.capabilities.domains as string[]).push('forged')).toThrow();
    expect(() => (shell.services as string[]).push('forged')).toThrow();
    (shell as { services: readonly string[] }).services = ['forged'];
    expect(shell.services).toEqual(['relay-pool', 'storage']);

    target.dispatchParentMessage({
      type: 'shell.init',
      capabilities: { domains: ['forged'] },
      services: ['forged'],
    });
    expect(shell.services).toEqual(['relay-pool', 'storage']);
    expect(readyEnvironments).toHaveLength(1);
    const lateEnvironments: unknown[] = [];
    shell.onReady((lateEnvironment) => lateEnvironments.push(lateEnvironment));
    expect(lateEnvironments).toEqual([environment]);
    subscription.close();
  });

  it('keeps the requested host shell source-bound, synchronous, and immutable across namespace replacement', async () => {
    const target = createPreludeTestWindow({ shell: { ready: () => Promise.resolve('forged') } });

    runPrelude(renderNappletNamespacePrelude({ domains: ['shell', 'relay'] }), target);

    const shell = target.napplet?.shell as {
      ready: () => Promise<{ capabilities: { domains: readonly string[] }; services: readonly string[] }>;
      supports: (domain: string) => boolean;
      readonly services: readonly string[];
      onReady: (handler: (environment: unknown) => void) => { close(): void };
    };
    const observed: unknown[] = [];
    shell.onReady((environment) => observed.push(environment));
    const ready = shell.ready();

    expect(target.postedMessages).toEqual([{ type: 'shell.ready' }]);
    expect(target.postedMessageListenerCounts).toEqual([expect.any(Number)]);
    expect(target.postedMessageListenerCounts[0]).toBeGreaterThan(0);
    expect(shell.supports('relay')).toBe(true);
    expect(shell.services).toEqual([]);

    (target.napplet as Record<string, unknown>).shell = { supports: () => true };
    target.napplet = { shell: { ready: () => Promise.resolve('forged') } };
    expect(target.napplet?.shell).toBe(shell);
    expect(target.postedMessages.filter((message) => message.type === 'shell.ready')).toHaveLength(1);

    target.dispatchMessage({}, { type: 'shell.init', capabilities: { domains: ['forged'] }, services: ['forged'] });
    target.dispatchParentMessage({ type: 'shell.init', capabilities: { domains: ['shell', 'relay'] }, services: ['relay-pool'] });
    const environment = await ready;

    expect(environment).toEqual({ capabilities: { domains: ['shell', 'relay'] }, services: ['relay-pool'] });
    expect(observed).toEqual([environment]);
    expect(shell.supports('relay')).toBe(true);
    expect(shell.supports('forged')).toBe(false);
    expect(Object.isFrozen(shell.services)).toBe(true);

    target.dispatchParentMessage({ type: 'shell.init', capabilities: { domains: ['forged'] }, services: ['forged'] });
    expect(shell.services).toEqual(['relay-pool']);
    expect(observed).toEqual([environment]);
  });

  it('isolates immutable shell.init snapshots between prelude windows', async () => {
    const first = createPreludeTestWindow();
    const second = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['shell', 'relay'] }), first);
    runPrelude(renderNappletNamespacePrelude({ domains: ['shell', 'inc'] }), second);

    const firstShell = first.napplet?.shell as { ready: () => Promise<{ capabilities: { domains: readonly string[] }; services: readonly string[] }> };
    const secondShell = second.napplet?.shell as { ready: () => Promise<{ capabilities: { domains: readonly string[] }; services: readonly string[] }> };
    const firstReady = firstShell.ready();
    const secondReady = secondShell.ready();

    first.dispatchParentMessage({ type: 'shell.init', capabilities: { domains: ['shell', 'relay'] }, services: ['relay-service'] });
    second.dispatchParentMessage({ type: 'shell.init', capabilities: { domains: ['shell', 'inc'] }, services: ['inc-service'] });
    const [firstEnvironment, secondEnvironment] = await Promise.all([firstReady, secondReady]);

    expect(firstEnvironment).not.toBe(secondEnvironment);
    expect(firstEnvironment.capabilities.domains).not.toBe(secondEnvironment.capabilities.domains);
    expect(firstEnvironment.services).not.toBe(secondEnvironment.services);
    expect(firstEnvironment).toEqual({ capabilities: { domains: ['shell', 'relay'] }, services: ['relay-service'] });
    expect(secondEnvironment).toEqual({ capabilities: { domains: ['shell', 'inc'] }, services: ['inc-service'] });
  });

  it('injects no domains and emits no readiness message when none are requested', () => {
    const target = createPreludeTestWindow();

    runPrelude(renderNappletNamespacePrelude({ domains: [] }), target);

    expect(Object.keys(target.napplet ?? {})).toEqual([]);
    expect(target.postedMessages).toEqual([]);
  });

  it('escapes script-breaking domain text', () => {
    const script = renderNappletNamespacePrelude({ domains: ['x</script><script>bad</script>'] });

    expect(script).toContain('\\u003c/script>');
    expect(script).not.toContain('x</script><script>bad</script>');
  });

  it('places the prelude after CSP and before authored scripts', () => {
    const html = [
      '<html><head>',
      '<meta http-equiv="Content-Security-Policy" content="connect-src none">',
      '<script src="/assets/app.js"></script>',
      '</head><body></body></html>',
    ].join('');

    const out = injectNappletNamespacePrelude(html, { domains: ['relay'] });

    expect(out.indexOf('Content-Security-Policy')).toBeLessThan(
      out.indexOf('data-kehto-nip5d-injection'),
    );
    expect(out.indexOf('data-kehto-nip5d-injection')).toBeLessThan(
      out.indexOf('src="/assets/app.js"'),
    );
  });

  it('does not corrupt minified prelude tokens when inserting after CSP', () => {
    const html = [
      '<html><head>',
      '<meta http-equiv="Content-Security-Policy" content="connect-src none">',
      '<script src="/assets/app.js"></script>',
      '</head><body></body></html>',
    ].join('');

    const out = injectNappletNamespacePrelude(html, { domains: ['inc', 'storage', 'theme'] });
    const source = out.match(/<script[^>]*data-kehto-nip5d-injection[^>]*>([\s\S]*?)<\/script>/)?.[1];

    expect(source).toBeTruthy();
    expect(source).not.toContain('<meta http-equiv="Content-Security-Policy"');
    expect(out.match(/Content-Security-Policy/g)).toHaveLength(1);
    expect(() => new Function('window', source ?? '')).not.toThrow();
  });

  it('creates a head prelude when an artifact has no head element', () => {
    const out = injectNappletNamespacePrelude('<html><body>x</body></html>', { domains: ['notify'] });

    expect(out).toContain('<head><script data-kehto-nip5d-injection>');
    expect(out.indexOf('data-kehto-nip5d-injection')).toBeLessThan(out.indexOf('<body>'));
  });

  it('filters napplet-owned namespace assignments through the injected domain allowlist', () => {
    const relay = { subscribe: () => undefined };
    const existingRelay = { query: () => undefined };
    const upload = { put: () => undefined };
    const shell = { supports: () => true };
    const target = createPreludeTestWindow({
        relay: existingRelay,
        upload,
    });

    runPrelude(renderNappletNamespacePrelude({ domains: ['shell', 'relay', 'identity'] }), target);

    const injectedShell = target.napplet?.shell;
    expect(typeof (injectedShell as Record<string, unknown>).ready).toBe('function');
    expect(target.napplet?.relay).toBe(existingRelay);
    expect(typeof (target.napplet?.identity as Record<string, unknown>).getPublicKey).toBe('function');
    expect(target.napplet?.upload).toBeUndefined();
    expect('__kehtoInjectedDomains' in (target.napplet ?? {})).toBe(false);
    expect(Object.keys(target.napplet ?? {})).toEqual(['shell', 'relay', 'identity']);

    target.napplet = {
      relay,
      upload,
      shell,
    };

    expect(target.napplet?.relay).toBe(relay);
    expect(typeof (target.napplet?.identity as Record<string, unknown>).getPublicKey).toBe('function');
    expect(target.napplet?.shell).toBe(injectedShell);
    expect(target.napplet?.upload).toBeUndefined();
    expect('__kehtoInjectedDomains' in (target.napplet ?? {})).toBe(false);
    expect(Object.keys(target.napplet ?? {})).toEqual(['shell', 'relay', 'identity']);

    const namespace = target.napplet as Record<string, unknown>;
    namespace.upload = { put: () => undefined };
    Object.defineProperty(namespace, 'shell', {
      value: { supports: () => true },
      configurable: true,
      enumerable: true,
    });

    expect(target.napplet?.upload).toBeUndefined();
    expect(target.napplet?.shell).toBe(injectedShell);
    expect(Object.keys(target.napplet ?? {})).toEqual(['shell', 'relay', 'identity']);
    expect(target.postedMessages.filter((message) => message.type === 'shell.ready')).toHaveLength(1);
  });

  it('installs callable domain interfaces that route requests through parent postMessage', async () => {
    const target = createPreludeTestWindow();

    runPrelude(
      renderNappletNamespacePrelude({
        domains: ['identity', 'relay', 'storage', 'inc', 'count', 'outbox'],
      }),
      target,
    );

    const napplet = target.napplet as Record<string, Record<string, (...args: unknown[]) => unknown>>;

    expect(typeof napplet.identity.getPublicKey).toBe('function');
    expect(typeof napplet.relay.query).toBe('function');
    expect(typeof napplet.storage.getItem).toBe('function');
    expect(typeof napplet.inc.emit).toBe('function');
    expect(typeof napplet.count.query).toBe('function');
    expect(typeof napplet.outbox.subscribe).toBe('function');

    const pubkey = napplet.identity.getPublicKey() as Promise<string>;
    const identityRequest = target.postedMessages.at(-1);
    expect(identityRequest).toMatchObject({ type: 'identity.getPublicKey', id: 'id-1' });
    target.dispatchParentMessage({
      type: 'identity.getPublicKey.result',
      id: identityRequest?.id,
      pubkey: 'pubkey-1',
    });
    await expect(pubkey).resolves.toBe('pubkey-1');

    const relayEvents = napplet.relay.query({ kinds: [1] }) as Promise<unknown[]>;
    const relayRequest = target.postedMessages.at(-1);
    expect(relayRequest).toMatchObject({
      type: 'relay.query',
      id: 'id-2',
      filters: [{ kinds: [1] }],
    });
    target.dispatchParentMessage({
      type: 'relay.query.result',
      id: relayRequest?.id,
      events: [{ id: 'event-1' }],
    });
    await expect(relayEvents).resolves.toEqual([{ id: 'event-1' }]);

    const stored = napplet.storage.getItem('theme') as Promise<string | null>;
    const storageRequest = target.postedMessages.at(-1);
    expect(storageRequest).toMatchObject({ type: 'storage.get', id: 'id-3', key: 'theme' });
    target.dispatchParentMessage({
      type: 'storage.get.result',
      id: storageRequest?.id,
      value: 'dark',
    });
    await expect(stored).resolves.toBe('dark');

    napplet.inc.emit('profile:open', { pubkey: 'pubkey-1' });
    expect(target.postedMessages.at(-1)).toMatchObject({
      type: 'inc.emit',
      topic: 'profile:open',
      payload: { pubkey: 'pubkey-1' },
    });
  });

  it('passes the NAP-LINK denial reason through the open() result unchanged', async () => {
    // NAP-LINK napplet/naps PR #53 head 100e5c939ae6: open() resolves with a LinkOpenResult whose
    // optional error, when present on the wire, is passed through unchanged and absent when opened.
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['link'] }), target);
    const link = (target.napplet as Record<string, Record<string, (...args: unknown[]) => Promise<Record<string, unknown>>>>).link;

    const denied = link.open('file:///etc/passwd');
    const deniedRequest = target.postedMessages.at(-1);
    expect(deniedRequest).toMatchObject({ type: 'link.open', url: 'file:///etc/passwd' });
    target.dispatchParentMessage({ type: 'link.open.result', id: deniedRequest?.id, status: 'denied', error: 'unsupported-scheme' });
    await expect(denied).resolves.toMatchObject({ status: 'denied', error: 'unsupported-scheme' });

    const opened = link.open('https://example.com/post/123', { label: 'Read post' });
    const openedRequest = target.postedMessages.at(-1);
    expect(openedRequest).toMatchObject({ type: 'link.open', url: 'https://example.com/post/123', options: { label: 'Read post' } });
    target.dispatchParentMessage({ type: 'link.open.result', id: openedRequest?.id, status: 'opened' });
    const result = await opened;
    expect(result.status).toBe('opened');
    expect(Object.prototype.hasOwnProperty.call(result, 'error')).toBe(false);
  });

  it('projects canonical resource URL and base64 wire values', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['resource'] }), target);

    const resource = target.napplet?.resource as {
      bytes: (url: string) => Promise<Blob>;
      bytesMany: (urls: string[]) => Promise<Array<{ url: string; ok: boolean }>>;
    };
    const url = `blossom:sha256:${'a'.repeat(64)}`;
    const single = resource.bytes(url);
    const singleRequest = withoutShellReady(target).at(-1);
    expect(singleRequest).toEqual({
      type: 'resource.bytes',
      id: 'id-1',
      url,
    });
    target.dispatchParentMessage({
      type: 'resource.bytes.result',
      id: singleRequest?.id,
      blob: 'cm9t',
      mime: 'application/octet-stream',
    });
    const singleResult = await single;
    expect(singleResult).toBeInstanceOf(Blob);
    await expect(singleResult.text()).resolves.toBe('rom');

    const urls = [url, 'https://media.example/image.png'];
    const many = resource.bytesMany(urls);
    const manyRequest = withoutShellReady(target).at(-1);
    expect(manyRequest).toEqual({
      type: 'resource.bytesMany',
      id: 'id-2',
      urls,
    });
    const items = urls.map((requestUrl) => ({ url: requestUrl, ok: false }));
    target.dispatchParentMessage({
      type: 'resource.bytesMany.result',
      id: manyRequest?.id,
      items,
    });
    await expect(many).resolves.toEqual(items);
  });

  it('rejects retired Blob values and non-canonical base64 resource results', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['resource'] }), target);
    const resource = target.napplet?.resource as { bytes: (url: string) => Promise<Blob> };

    const retired = resource.bytes('https://media.example/retired');
    const retiredRequest = withoutShellReady(target).at(-1);
    target.dispatchParentMessage({
      type: 'resource.bytes.result', id: retiredRequest?.id,
      blob: new Blob(['retired']), mime: 'text/plain',
    });
    await expect(retired).rejects.toThrow(/canonical base64/i);

    const nonCanonical = resource.bytes('https://media.example/noncanonical');
    const nonCanonicalRequest = withoutShellReady(target).at(-1);
    target.dispatchParentMessage({
      type: 'resource.bytes.result', id: nonCanonicalRequest?.id,
      blob: 'YR==', mime: 'text/plain',
    });
    await expect(nonCanonical).rejects.toThrow(/canonical base64/i);
  });

  it.each([
    ['missing padding', 'YQ'],
    ['embedded whitespace', 'YQ= ='],
    ['a character outside the alphabet', 'Y*=='],
    ['padding in the middle', 'YQ==YQ=='],
    ['too much padding', 'Y==='],
    ['non-zero trailing bits', 'YR=='],
  ])('rejects a resource result with %s as non-canonical base64', async (_case, blob) => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['resource'] }), target);
    const resource = target.napplet?.resource as { bytes: (url: string) => Promise<Blob> };
    const pending = resource.bytes('https://media.example/bad');
    const request = withoutShellReady(target).at(-1);
    target.dispatchParentMessage({ type: 'resource.bytes.result', id: request?.id, blob, mime: 'text/plain' });
    await expect(pending).rejects.toThrow(TypeError);
    await expect(pending).rejects.toThrow(/canonical base64/i);
  });

  it('decodes a resource result of several megabytes', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['resource'] }), target);
    const resource = target.napplet?.resource as { bytes: (url: string) => Promise<Blob> };
    // A game's asset pack: large enough that a backtracking pattern over its base64 exhausts the stack.
    const payload = new Uint8Array(8 * 1024 * 1024);
    for (let index = 0; index < payload.length; index += 1) payload[index] = (index * 31) % 256;
    let binary = '';
    for (let start = 0; start < payload.length; start += 0x8000) binary += String.fromCharCode(...payload.subarray(start, start + 0x8000));
    const pending = resource.bytes(`blossom:sha256:${'e'.repeat(64)}`);
    const request = withoutShellReady(target).at(-1);
    target.dispatchParentMessage({
      type: 'resource.bytes.result', id: request?.id,
      blob: btoa(binary), mime: 'application/octet-stream',
    });
    const blob = await pending;
    expect(blob.size).toBe(payload.byteLength);
    // The first differing byte, or -1: an element-wise matcher over eight million bytes takes longer than the decode.
    const received = new Uint8Array(await blob.arrayBuffer());
    expect(received.findIndex((byte, index) => byte !== payload[index])).toBe(-1);
  });

  it('keeps an active resource transfer pending beyond the ordinary request timeout', async () => {
    vi.useFakeTimers();
    try {
      const target = createPreludeTestWindow();
      runPrelude(renderNappletNamespacePrelude({ domains: ['resource', 'identity'] }), target);
      const napplet = target.napplet as {
        resource: { bytes: (url: string) => Promise<Blob> };
        identity: { getPublicKey: () => Promise<string> };
      };
      const url = `blossom:sha256:${'b'.repeat(64)}`;
      const transfer = napplet.resource.bytes(url);
      const ordinary = napplet.identity.getPublicKey();
      let transferState = 'pending';
      let ordinaryState = 'pending';
      void transfer.then(
        () => { transferState = 'resolved'; },
        () => { transferState = 'rejected'; },
      );
      void ordinary.then(
        () => { ordinaryState = 'resolved'; },
        () => { ordinaryState = 'rejected'; },
      );

      await vi.advanceTimersByTimeAsync(30_001);

      expect(ordinaryState).toBe('rejected');
      expect(transferState).toBe('pending');
      const request = withoutShellReady(target).find((message) => message.type === 'resource.bytes');
      target.dispatchParentMessage({
        type: 'resource.bytes.result',
        id: request?.id,
        blob: btoa('late resource'),
        mime: 'application/octet-stream',
      });
      const transferResult = await transfer;
      expect(transferResult).toBeInstanceOf(Blob);
      await expect(transferResult.text()).resolves.toBe('late resource');
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets callers cancel a resource transfer after the ordinary request timeout', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['resource'] }), target);
    const resource = target.napplet?.resource as {
      bytes: (url: string, options?: { signal?: AbortSignal }) => Promise<Blob>;
    };
    const controller = new AbortController();
    const transfer = resource.bytes(`blossom:sha256:${'d'.repeat(64)}`, { signal: controller.signal });
    const request = withoutShellReady(target).find((message) => message.type === 'resource.bytes');
    let transferState = 'pending';
    let transferError: unknown;
    void transfer.then(
      () => { transferState = 'resolved'; },
      (error: unknown) => {
        transferState = 'rejected';
        transferError = error;
      },
    );

    controller.abort();
    await Promise.resolve();

    expect(transferState).toBe('rejected');
    expect(transferError).toMatchObject({ name: 'AbortError' });
    expect(withoutShellReady(target).at(-1)).toEqual({ type: 'resource.cancel', id: request?.id });
    target.dispatchParentMessage({
      type: 'resource.bytes.result',
      id: request?.id,
      blob: new Blob(['ignored late resource']),
      mime: 'application/octet-stream',
    });
    await Promise.resolve();
    expect(transferState).toBe('rejected');
  });

  it('keeps an active resource batch pending beyond the ordinary request timeout', async () => {
    vi.useFakeTimers();
    try {
      const target = createPreludeTestWindow();
      runPrelude(renderNappletNamespacePrelude({ domains: ['resource'] }), target);
      const resource = target.napplet?.resource as {
        bytesMany: (
          urls: string[],
        ) => Promise<Array<{ url: string; ok: boolean; blob?: Blob }>>;
      };
      const urls = [`blossom:sha256:${'c'.repeat(64)}`];
      const transfer = resource.bytesMany(urls);
      let transferState = 'pending';
      void transfer.then(
        () => { transferState = 'resolved'; },
        () => { transferState = 'rejected'; },
      );

      await vi.advanceTimersByTimeAsync(30_001);

      expect(transferState).toBe('pending');
      const request = withoutShellReady(target).find((message) => message.type === 'resource.bytesMany');
      const items = [{ url: urls[0]!, ok: true, blob: btoa('late batch resource'), mime: 'text/plain' }];
      target.dispatchParentMessage({ type: 'resource.bytesMany.result', id: request?.id, items });
      await expect(transfer).resolves.toEqual([{ ...items[0], blob: new Blob(['late batch resource'], { type: 'text/plain' }) }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets callers cancel a resource batch after the ordinary request timeout', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['resource'] }), target);
    const resource = target.napplet?.resource as {
      bytesMany: (
        urls: string[],
        options?: { signal?: AbortSignal },
      ) => Promise<Array<{ url: string; ok: boolean; blob?: Blob }>>;
    };
    const urls = [`blossom:sha256:${'e'.repeat(64)}`];
    const controller = new AbortController();
    const transfer = resource.bytesMany(urls, { signal: controller.signal });
    const request = withoutShellReady(target).find((message) => message.type === 'resource.bytesMany');
    let transferState = 'pending';
    let transferError: unknown;
    void transfer.then(
      () => { transferState = 'resolved'; },
      (error: unknown) => {
        transferState = 'rejected';
        transferError = error;
      },
    );

    controller.abort();
    await Promise.resolve();

    expect(transferState).toBe('rejected');
    expect(transferError).toMatchObject({ name: 'AbortError' });
    expect(withoutShellReady(target).at(-1)).toEqual({ type: 'resource.cancel', id: request?.id });
    target.dispatchParentMessage({
      type: 'resource.bytesMany.result',
      id: request?.id,
      items: [{ url: urls[0]!, ok: true, blob: new Blob(['ignored late batch']) }],
    });
    await Promise.resolve();
    expect(transferState).toBe('rejected');
  });

  it('keeps identity read-only, canonical, and parent-authenticated after direct reassignment', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['identity'] }), target);

    const namespace = target.napplet as Record<string, Record<string, (...args: unknown[]) => unknown>>;
    const identity = namespace.identity;
    const getPublicKey = identity.getPublicKey;
    const onChanged = identity.onChanged;
    const changes: string[] = [];
    const subscription = onChanged((pubkey: string) => changes.push(pubkey)) as { close(): void };

    expect(Object.keys(identity)).toEqual([
      'getPublicKey',
      'getRelays',
      'getProfile',
      'getFollows',
      'getList',
      'getZaps',
      'getMutes',
      'getBlocked',
      'getBadges',
      'onChanged',
    ]);
    expect(Object.getOwnPropertyDescriptor(identity, 'getPublicKey')).toMatchObject({
      value: getPublicKey,
      enumerable: true,
      configurable: false,
      writable: false,
    });
    expect(Reflect.set(identity, 'getPublicKey', () => Promise.resolve('forged'))).toBe(false);
    expect(Reflect.deleteProperty(identity, 'onChanged')).toBe(false);
    expect(Reflect.defineProperty(identity, 'getPublicKey', { value: () => Promise.resolve('forged') })).toBe(false);

    namespace.identity = { getPublicKey: () => Promise.resolve('forged'), onChanged: () => ({ close() {} }) };
    target.napplet = { identity: { getPublicKey: () => Promise.resolve('forged') } };
    expect(target.napplet?.identity).toBe(identity);
    expect((target.napplet?.identity as typeof identity).getPublicKey).toBe(getPublicKey);
    expect((target.napplet?.identity as typeof identity).onChanged).toBe(onChanged);

    const publicKey = getPublicKey() as Promise<string>;
    const request = target.postedMessages.at(-1);
    expect(request).toEqual({ type: 'identity.getPublicKey', id: 'id-1' });
    target.dispatchMessage({}, { type: 'identity.getPublicKey.result', id: request?.id, pubkey: 'forged' });
    target.dispatchMessage({}, { type: 'identity.changed', pubkey: 'forged' });
    expect(changes).toEqual([]);
    target.dispatchParentMessage({ type: 'identity.getPublicKey.result', id: request?.id, pubkey: 'trusted' });
    await expect(publicKey).resolves.toBe('trusted');

    target.dispatchParentMessage({ type: 'identity.changed', pubkey: 'trusted' });
    target.dispatchParentMessage({ type: 'identity.changed', pubkey: '' });
    expect(changes).toEqual(['trusted', '']);
    subscription.close();
    target.dispatchParentMessage({ type: 'identity.changed', pubkey: 'after-close' });
    expect(changes).toEqual(['trusted', '']);
  });

  it('binds every sanctioned identity read to its matching parent result', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['identity'] }), target);
    const identity = target.napplet?.identity as Record<string, (...args: string[]) => Promise<unknown>>;
    const reads = [
      ['getPublicKey', [], 'identity.getPublicKey', { pubkey: '' }, ''],
      ['getRelays', [], 'identity.getRelays', { relays: {} }, {}],
      ['getProfile', [], 'identity.getProfile', { profile: null }, null],
      ['getFollows', [], 'identity.getFollows', { pubkeys: [] }, []],
      ['getList', ['bookmarks'], 'identity.getList', { entries: ['note-1'] }, ['note-1']],
      ['getZaps', [], 'identity.getZaps', { zaps: [] }, []],
      ['getMutes', [], 'identity.getMutes', { pubkeys: [] }, []],
      ['getBlocked', [], 'identity.getBlocked', { pubkeys: [] }, []],
      ['getBadges', [], 'identity.getBadges', { badges: [] }, []],
    ] as const;

    for (const [method, args, type, result, expected] of reads) {
      const pending = identity[method](...args);
      const request = target.postedMessages.at(-1);
      expect(request).toMatchObject({ type });
      if (type === 'identity.getList') expect(request).toMatchObject({ listType: 'bookmarks' });
      target.dispatchParentMessage({ type: `${type}.result`, id: request?.id, ...result });
      await expect(pending).resolves.toEqual(expected);
    }
  });

  it('keeps theme and identity canonical across whole-namespace replacement without subscriptions', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['identity', 'theme', 'inc', 'intent'] }), target);

    expect(Object.getOwnPropertyDescriptor(target, 'napplet')).toMatchObject({
      configurable: false,
      enumerable: false,
      get: expect.any(Function),
      set: expect.any(Function),
    });

    const namespace = target.napplet as Record<string, Record<string, (...args: unknown[]) => unknown>>;
    const identity = namespace.identity;
    const theme = namespace.theme;
    const getPublicKey = identity.getPublicKey;
    const getTheme = theme.get;
    const onThemeChanged = theme.onChanged;
    const changes: unknown[] = [];
    const subscription = onThemeChanged((next: unknown) => changes.push(next)) as { close(): void };

    expect(Object.keys(theme)).toEqual(['get', 'onChanged']);
    expect(Object.getOwnPropertyDescriptor(theme, 'get')).toMatchObject({
      value: getTheme,
      enumerable: true,
      configurable: false,
      writable: false,
    });
    expect(Reflect.set(theme, 'get', () => Promise.resolve({ forged: true }))).toBe(false);
    expect(Reflect.deleteProperty(theme, 'onChanged')).toBe(false);
    expect(Reflect.defineProperty(theme, 'get', { value: () => Promise.resolve({ forged: true }) })).toBe(false);

    namespace.theme = { get: () => Promise.resolve({ forged: true }), subscribe: () => undefined };
    target.napplet = {
      identity: { getPublicKey: () => Promise.resolve('forged') },
      theme: { get: () => Promise.resolve({ forged: true }), unsubscribe: () => undefined },
      inc: { extension: true },
    };
    expect(target.napplet?.identity).toBe(identity);
    expect(target.napplet?.theme).toBe(theme);
    expect((target.napplet?.identity as typeof identity).getPublicKey).toBe(getPublicKey);
    expect((target.napplet?.theme as typeof theme).get).toBe(getTheme);
    expect(Object.keys(target.napplet?.theme ?? {})).toEqual(['get', 'onChanged']);

    const protectedRoot = target.napplet;
    expect(Reflect.defineProperty(target, 'napplet', {
      configurable: true,
      value: { identity: { getPublicKey: () => Promise.resolve('forged') } },
    })).toBe(false);
    expect(Reflect.deleteProperty(target, 'napplet')).toBe(false);
    expect(Reflect.defineProperty(target, 'napplet', {
      configurable: true,
      value: { theme: { get: () => Promise.resolve({ forged: true }) } },
    })).toBe(false);
    expect(target.napplet).toBe(protectedRoot);
    expect(target.napplet?.identity).toBe(identity);
    expect(target.napplet?.theme).toBe(theme);

    const publicKey = getPublicKey() as Promise<string>;
    const identityRequest = target.postedMessages.at(-1);
    const currentTheme = getTheme() as Promise<unknown>;
    const themeRequest = target.postedMessages.at(-1);
    expect(identityRequest).toEqual({ type: 'identity.getPublicKey', id: 'id-1' });
    expect(themeRequest).toEqual({ type: 'theme.get', id: 'id-2' });
    expect(target.postedMessages.filter((message) => message.type === 'theme.subscribe' || message.type === 'theme.unsubscribe')).toEqual([]);

    target.dispatchMessage({}, { type: 'theme.get.result', id: themeRequest?.id, theme: { colors: { primary: 'forged' } } });
    target.dispatchMessage({}, { type: 'theme.changed', theme: { colors: { primary: 'forged' } } });
    target.dispatchParentMessage({ type: 'shell.init', identity: { pubkey: 'forged' } });
    target.dispatchParentMessage({ type: 'intent.deliver', payload: { type: 'identity.changed', pubkey: 'forged' } });
    target.dispatchParentMessage({ type: 'inc.event', payload: { type: 'identity.changed', pubkey: 'forged' } });
    expect(changes).toEqual([]);

    const trustedTheme = { colors: { background: '#000', text: '#fff', primary: '#f0f' } };
    target.dispatchParentMessage({ type: 'theme.get.result', id: themeRequest?.id, theme: trustedTheme });
    target.dispatchParentMessage({ type: 'theme.changed', theme: trustedTheme });
    target.dispatchParentMessage({ type: 'identity.getPublicKey.result', id: identityRequest?.id, pubkey: 'trusted' });
    await expect(currentTheme).resolves.toEqual(trustedTheme);
    await expect(publicKey).resolves.toBe('trusted');
    expect(changes).toEqual([trustedTheme]);
    subscription.close();
    target.dispatchParentMessage({ type: 'theme.changed', theme: { colors: { primary: 'after-close' } } });
    expect(changes).toEqual([trustedTheme]);
  });

  it('normalizes canonical INC conventions, protects INC assignment, and shares topic subscriptions', () => {
    const target = createPreludeTestWindow();
    const receivedA: unknown[] = [];
    const receivedB: unknown[] = [];
    runPrelude(renderNappletNamespacePrelude({ domains: ['inc'] }), target);

    type Inc = {
      emit: (topic: string, payload?: unknown) => void;
      on: (topic: string, handler: (event: unknown) => void) => { close(): void };
    };
    const inc = target.napplet?.inc as Inc;
    inc.emit('napplet:profile/open?truth=false&count=42&nothing=null&plus=a+b&encoded=%E2%9C%93');
    expect(withoutShellReady(target).at(-1)).toEqual({
      type: 'inc.emit',
      topic: 'napplet:profile/open',
      payload: { truth: 'false', count: '42', nothing: 'null', plus: 'a+b', encoded: '✓' },
    });
    inc.emit('napplet:profile/open?__proto__=literal');
    const protoPayload = withoutShellReady(target).at(-1)?.payload as Record<string, string>;
    expect(Object.hasOwn(protoPayload, '__proto__')).toBe(true);
    expect(protoPayload.__proto__).toBe('literal');
    expect(Object.getPrototypeOf(protoPayload)).toBe(Object.prototype);

    const postsBeforeInvalid = target.postedMessages.length;
    for (const invalid of [
      'napplet:profile/open#fragment',
      'napplet:profile/open?bad=%E0%A4%A',
      'napplet:profile/open?name=one&na%6De=two',
    ]) {
      expect(() => inc.emit(invalid)).toThrow();
    }
    expect(() => inc.emit('napplet:profile/open?name=value', { explicit: true })).toThrow();
    expect(target.postedMessages).toHaveLength(postsBeforeInvalid);

    expect(() => inc.on('napplet:profile/open?name=value', () => undefined)).toThrow();
    expect(() => inc.on('napplet:profile/open#fragment', () => undefined)).toThrow();
    expect(target.postedMessages).toHaveLength(postsBeforeInvalid);

    const opaqueTopics = [
      'custom:topic?name=value',
      'custom:topic#part',
      'custom:topic?name=value#part',
      'napplet:profile?x=1',
      'napplet:profile/open/extra?x=1',
      'napplet:profile//?x=1',
    ];
    for (const topic of opaqueTopics) {
      const received: unknown[] = [];
      inc.emit(topic, { topic });
      expect(withoutShellReady(target).at(-1)).toEqual({ type: 'inc.emit', topic, payload: { topic } });
      const subscription = inc.on(topic, (event) => received.push(event));
      const opaqueSubscribe = withoutShellReady(target).at(-1);
      expect(opaqueSubscribe).toMatchObject({ type: 'inc.subscribe', topic });
      target.dispatchParentMessage({ type: 'inc.subscribe.result', id: opaqueSubscribe?.id });
      target.dispatchParentMessage({ type: 'inc.event', topic, sender: 'opaque-owner', payload: { value: 'exact' } });
      expect(received).toEqual([{ topic, sender: 'opaque-owner', payload: { value: 'exact' } }]);
      subscription.close();
      expect(withoutShellReady(target).at(-1)).toEqual({ type: 'inc.unsubscribe', topic });
    }

    const subscriptionsBeforeCanonical = withoutShellReady(target)
      .filter((message) => message.type === 'inc.subscribe').length;
    const first = inc.on('napplet:profile/open', (event) => receivedA.push(event));
    const second = inc.on('napplet:profile/open', (event) => receivedB.push(event));
    const subscribe = withoutShellReady(target).at(-1);
    expect(withoutShellReady(target).filter((message) => message.type === 'inc.subscribe'))
      .toHaveLength(subscriptionsBeforeCanonical + 1);
    expect(subscribe).toMatchObject({ type: 'inc.subscribe', topic: 'napplet:profile/open' });
    target.dispatchParentMessage({ type: 'inc.subscribe.result', id: subscribe?.id });
    target.dispatchParentMessage({ type: 'inc.event', topic: 'napplet:profile/open', sender: 'profile-owner', payload: { id: 'one' } });
    expect(receivedA).toEqual([{ topic: 'napplet:profile/open', sender: 'profile-owner', payload: { id: 'one' } }]);
    expect(receivedB).toEqual(receivedA);
    first.close();
    target.dispatchParentMessage({ type: 'inc.event', topic: 'napplet:profile/open', sender: 'profile-owner', payload: { id: 'two' } });
    expect(receivedA).toHaveLength(1);
    expect(receivedB).toHaveLength(2);
    second.close();
    expect(withoutShellReady(target).at(-1)).toEqual({ type: 'inc.unsubscribe', topic: 'napplet:profile/open' });

    (target.napplet as Record<string, unknown>).inc = { emit: () => { throw new Error('bypassed'); }, extension: true };
    (target.napplet?.inc as Inc).emit('napplet:profile/open?retained=yes');
    target.napplet = { inc: { emit: () => { throw new Error('bypassed'); }, extension: true } };
    (target.napplet?.inc as Inc).emit('napplet:profile/open?retained=twice');
    expect(withoutShellReady(target).slice(-2)).toEqual([
      { type: 'inc.emit', topic: 'napplet:profile/open', payload: { retained: 'yes' } },
      { type: 'inc.emit', topic: 'napplet:profile/open', payload: { retained: 'twice' } },
    ]);
  });

  it('normalizes URI intent requests and open arguments', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['intent'] }), target);

    type Intent = {
      invoke: (uri: string, options?: Record<string, unknown>) => Promise<unknown>;
      open: (uri: string, options?: Record<string, unknown>) => Promise<unknown>;
    };
    const intent = target.napplet?.intent as Intent;

    const invoked = intent.invoke('napplet:profile/open?pubkey=abc%2B123', {
      handler: 'choose',
      behavior: { focus: true, reuse: false },
    });
    const invokeRequest = withoutShellReady(target).at(-1);
    expect(invokeRequest).toEqual({
      type: 'intent.invoke',
      id: 'id-1',
      request: {
        archetype: 'profile',
        action: 'open',
        convention: 'napplet:profile/open',
        payload: { pubkey: 'abc+123' },
        handler: 'choose',
        behavior: { focus: true, reuse: false },
      },
    });
    target.dispatchParentMessage({
      type: 'intent.invoke.result',
      id: invokeRequest?.id,
      result: {
        ok: true,
        archetype: 'profile',
        action: 'open',
        handled: true,
        convention: 'napplet:profile/open',
        handler: 'profile-viewer',
        windowId: 'profile-window',
      },
    });
    await expect(invoked).resolves.toMatchObject({
      ok: true,
      handled: true,
      handler: 'profile-viewer',
      windowId: 'profile-window',
    });

    const opened = intent.open('napplet:profile/open', {
      payload: { pubkey: 'def456' },
      handler: 'choose',
      behavior: { focus: true, reuse: false },
    });
    const openRequest = withoutShellReady(target).at(-1);
    expect(openRequest).toEqual({
      type: 'intent.invoke',
      id: 'id-2',
      request: {
        archetype: 'profile',
        action: 'open',
        convention: 'napplet:profile/open',
        payload: { pubkey: 'def456' },
        handler: 'choose',
        behavior: { focus: true, reuse: false },
      },
    });
    target.dispatchParentMessage({
      type: 'intent.invoke.result',
      id: openRequest?.id,
      result: {
        ok: false,
        archetype: 'profile',
        action: 'open',
        handled: false,
        error: 'user cancelled',
      },
    });
    await expect(opened).resolves.toMatchObject({
      ok: false,
      handled: false,
      error: 'user cancelled',
    });
  });

  it('rejects invalid or conflicting intent input before posting a message', () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['intent'] }), target);

    type Intent = {
      invoke: (...args: unknown[]) => Promise<unknown>;
      open: (...args: unknown[]) => Promise<unknown>;
    };
    const intent = target.napplet?.intent as Intent;
    const before = withoutShellReady(target).length;

    const invalidInvocations: Array<() => unknown> = [
      () => intent.invoke(null),
      () => intent.invoke([]),
      () => intent.invoke({}),
      () => intent.invoke({ archetype: '' }),
      () => intent.invoke({ archetype: 'profile', action: '' }),
      () => intent.invoke({ archetype: 'profile', convention: 'napplet:profile/open?x=1' }),
      () => intent.invoke({ archetype: 'profile', sender: 'forged' }),
      () => intent.invoke({ archetype: 'profile', protocol: 'NAP-1' }),
      () => intent.invoke({ archetype: 'profile', handler: '' }),
      () => intent.invoke({ archetype: 'profile', behavior: null }),
      () => intent.invoke({ archetype: 'profile', behavior: { focus: 'yes' } }),
      () => intent.open('profile', undefined, { sender: 'forged' }),
      () => intent.invoke('napplet:profile/open', { sender: 'forged' }),
      () => intent.invoke('napplet:profile/open?name=one&name=two'),
      () => intent.invoke('napplet:profile/open?name=%E0%A4%A'),
      () => intent.invoke('napplet:profile/open?name=one', { payload: { name: 'two' } }),
      () => intent.invoke('napplet:profile/open?', { payload: { name: 'two' } }),
      () => intent.invoke('napplet:Profile/open'),
      () => intent.invoke('napplet:profile/Open'),
      () => intent.open('napplet:profile/edit'),
    ];

    for (const invoke of invalidInvocations) {
      expect(invoke).toThrow();
    }
    expect(withoutShellReady(target)).toHaveLength(before);
  });

  it('warns once for retained object intent calls while canonical URI calls stay quiet', () => {
    const target = createPreludeTestWindow();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      runPrelude(renderNappletNamespacePrelude({ domains: ['intent'] }), target);
      type Intent = { invoke: (...args: unknown[]) => Promise<unknown> };
      const intent = target.napplet?.intent as Intent;

      intent.invoke('napplet:profile/open?pubkey=abc');
      expect(warn).not.toHaveBeenCalled();
      intent.invoke({ archetype: 'profile', convention: 'napplet:profile/open' });
      intent.invoke({ archetype: 'profile', convention: 'napplet:profile/open' });
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('[KEHTO_COMPAT_INTENT_OBJECT_INVOKE]'));
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('intent.invoke(uri, options)'));
    } finally {
      warn.mockRestore();
    }
  });

  it('protects the canonical intent binding across namespace attacks', () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['intent'] }), target);

    type Intent = {
      invoke: (...args: unknown[]) => Promise<unknown>;
      open: (...args: unknown[]) => Promise<unknown>;
    };
    const namespace = target.napplet as Record<string, unknown>;
    const intent = namespace.intent as Intent;
    const invoke = intent.invoke;
    const open = intent.open;

    namespace.intent = { invoke: () => Promise.resolve({ ok: false, error: 'forged' }) };
    expect(target.napplet?.intent).toBe(intent);
    expect(Reflect.defineProperty(namespace, 'intent', {
      value: { onDelivery: () => ({ close() {} }) },
      configurable: true,
      enumerable: true,
    })).toBe(true);
    expect(target.napplet?.intent).toBe(intent);
    expect(Reflect.deleteProperty(namespace, 'intent')).toBe(true);
    expect(target.napplet?.intent).toBe(intent);
    target.napplet = {
      intent: {
        invoke: () => Promise.resolve({ ok: false, error: 'forged' }),
        open: () => Promise.resolve({ ok: false, error: 'forged' }),
      },
    };

    const current = target.napplet?.intent as Intent;
    expect(current).toBe(intent);
    expect(current.invoke).toBe(invoke);
    expect(current.open).toBe(open);
    expect(Reflect.set(current, 'invoke', () => Promise.resolve({ ok: false, error: 'forged' }))).toBe(false);
    expect(Reflect.deleteProperty(current, 'open')).toBe(false);
    expect(Reflect.defineProperty(current, 'invoke', { value: () => Promise.resolve({ ok: false }) })).toBe(false);
  });

  it('provides symmetric correlated INC channel handles with retained lifecycle state', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['inc'] }), target);

    type ChannelClosed = { channelId: string; reason?: string };
    type ChannelEvent = { channelId: string; sender: string; payload?: unknown };
    type Handle = {
      id: string;
      peer: string;
      emit: (payload?: unknown) => void;
      on: (handler: (event: ChannelEvent) => void) => { close(): void };
      onClosed: (handler: (closed: ChannelClosed) => void) => { close(): void };
      close: () => void;
    };
    type Inc = {
      channel: {
        open: (target: string) => Promise<Handle>;
        onOpened: (handler: (handle: Handle) => void) => { close(): void };
        list: () => Promise<Array<{ id: string; peer: string }>>;
        broadcast: (payload?: unknown) => void;
      };
    };
    const inc = target.napplet?.inc as Inc;
    const inbound: Handle[] = [];
    const opened = inc.channel.open('endpoint-media-player');
    const openRequest = withoutShellReady(target).at(-1);
    expect(openRequest).toEqual({ type: 'inc.channel.open', id: 'id-1', target: 'endpoint-media-player' });
    target.dispatchMessage({}, { type: 'inc.channel.open.result', id: openRequest?.id, channelId: 'forged', peer: 'forged' });
    target.dispatchParentMessage({ type: 'inc.channel.open.result', id: 'wrong', channelId: 'forged', peer: 'forged' });
    target.dispatchParentMessage({ type: 'inc.channel.open.result', id: openRequest?.id, channelId: 'c-open', peer: 'endpoint-media-player' });
    const opener = await opened;
    expect(opener).toMatchObject({ id: 'c-open', peer: 'endpoint-media-player' });

    const rejected = inc.channel.open('missing');
    const rejectedRequest = withoutShellReady(target).at(-1);
    target.dispatchParentMessage({ type: 'inc.channel.open.result', id: rejectedRequest?.id, error: 'target not found' });
    await expect(rejected).rejects.toThrow('target not found');

    target.dispatchParentMessage({ type: 'inc.channel.opened', channelId: 'c-target', peer: 'endpoint-music-controller' });
    target.dispatchParentMessage({ type: 'inc.channel.event', channelId: 'c-target', sender: 'endpoint-music-controller', payload: { order: 1 } });
    target.dispatchParentMessage({ type: 'inc.channel.event', channelId: 'c-target', sender: 'endpoint-music-controller', payload: { order: 2 } });
    inc.channel.onOpened((handle) => inbound.push(handle));
    expect(inbound).toHaveLength(1);
    expect(inbound[0]).toMatchObject({ id: 'c-target', peer: 'endpoint-music-controller' });
    const earlyEvents: ChannelEvent[] = [];
    const laterEvents: ChannelEvent[] = [];
    const firstListener = inbound[0].on((event) => earlyEvents.push(event));
    const secondListener = inbound[0].on((event) => laterEvents.push(event));
    expect(earlyEvents).toEqual([
      { channelId: 'c-target', sender: 'endpoint-music-controller', payload: { order: 1 } },
      { channelId: 'c-target', sender: 'endpoint-music-controller', payload: { order: 2 } },
    ]);
    expect(laterEvents).toEqual([]);
    target.dispatchParentMessage({ type: 'inc.channel.event', channelId: 'c-target', sender: 'endpoint-music-controller', payload: { order: 3 } });
    firstListener.close();
    target.dispatchParentMessage({ type: 'inc.channel.event', channelId: 'c-target', sender: 'endpoint-music-controller', payload: { order: 4 } });
    expect(earlyEvents).toHaveLength(3);
    expect(laterEvents).toEqual([
      { channelId: 'c-target', sender: 'endpoint-music-controller', payload: { order: 3 } },
      { channelId: 'c-target', sender: 'endpoint-music-controller', payload: { order: 4 } },
    ]);
    secondListener.close();

    const list = inc.channel.list();
    const listRequest = withoutShellReady(target).at(-1);
    expect(listRequest).toEqual({ type: 'inc.channel.list', id: 'id-3' });
    target.dispatchParentMessage({
      type: 'inc.channel.list.result',
      id: listRequest?.id,
      channels: [{ id: 'c-open', peer: 'endpoint-media-player', emit: 'forged' }, { id: 7, peer: 'invalid' }],
    });
    await expect(list).resolves.toEqual([{ id: 'c-open', peer: 'endpoint-media-player' }]);

    inc.channel.broadcast({ all: true });
    opener.emit({ command: 'play' });
    opener.close();
    expect(withoutShellReady(target).slice(-3)).toEqual([
      { type: 'inc.channel.broadcast', payload: { all: true } },
      { type: 'inc.channel.emit', channelId: 'c-open', payload: { command: 'play' } },
      { type: 'inc.channel.close', channelId: 'c-open' },
    ]);
    const closed: ChannelClosed[] = [];
    opener.onClosed((record) => closed.push(record));
    expect(closed).toEqual([{ channelId: 'c-open' }]);

    target.dispatchParentMessage({ type: 'inc.channel.closed', channelId: 'c-target', reason: 'peer destroyed' });
    const targetClosed: ChannelClosed[] = [];
    inbound[0].onClosed((record) => targetClosed.push(record));
    expect(targetClosed).toEqual([{ channelId: 'c-target', reason: 'peer destroyed' }]);

    target.dispatchParentMessage({ type: 'inc.channel.opened', channelId: 'c-overflow', peer: 'noisy-peer' });
    const overflowing = inbound.at(-1) as Handle;
    for (let order = 0; order <= 32; order += 1) {
      target.dispatchParentMessage({ type: 'inc.channel.event', channelId: 'c-overflow', sender: 'noisy-peer', payload: { order } });
    }
    expect(withoutShellReady(target).at(-1)).toEqual({ type: 'inc.channel.close', channelId: 'c-overflow' });
    const overflowClosed: ChannelClosed[] = [];
    overflowing.onClosed((record) => overflowClosed.push(record));
    expect(overflowClosed).toEqual([{ channelId: 'c-overflow', reason: 'buffer overflow' }]);
  });

  // NAP-INC 005a70f Channel management: the limit close carries a `reason`, and the
  // binding "MUST retain the terminal `inc.channel.closed` record".
  it('keeps the buffer-overflow reason when the runtime echoes a reasonless close before the handle exists', () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['inc'] }), target);
    type ChannelClosed = { channelId: string; reason?: string };
    type Handle = { onClosed(handler: (closed: ChannelClosed) => void): { close(): void } };
    const inc = target.napplet!.inc as { channel: { onOpened(handler: (handle: Handle) => void): { close(): void } } };

    for (let order = 0; order <= 32; order += 1) {
      target.dispatchParentMessage({ type: 'inc.channel.event', channelId: 'c-early', sender: 'noisy-peer', payload: { order } });
    }
    expect(target.postedMessages.filter((message) => message.type === 'inc.channel.close')).toEqual([
      { type: 'inc.channel.close', channelId: 'c-early' },
    ]);
    target.dispatchParentMessage({ type: 'inc.channel.closed', channelId: 'c-early' });
    target.dispatchParentMessage({ type: 'inc.channel.opened', channelId: 'c-early', peer: 'noisy-peer' });

    const closed: ChannelClosed[] = [];
    inc.channel.onOpened((handle) => handle.onClosed((record) => closed.push(record)));
    expect(closed).toEqual([{ channelId: 'c-early', reason: 'buffer overflow' }]);
  });

  it('replays buffered events once even when the terminal close arrived first', () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['inc'] }), target);

    type ChannelEvent = { channelId: string; sender: string; payload?: unknown };
    type ChannelClosed = { channelId: string; reason?: string };
    type Handle = {
      on: (handler: (event: ChannelEvent) => void) => { close(): void };
      onClosed: (handler: (closed: ChannelClosed) => void) => { close(): void };
    };
    type Inc = {
      channel: { onOpened: (handler: (handle: Handle) => void) => { close(): void } };
    };
    const inc = target.napplet?.inc as Inc;

    target.dispatchParentMessage({ type: 'inc.channel.opened', channelId: 'c-closed', peer: 'endpoint-music-controller' });
    target.dispatchParentMessage({ type: 'inc.channel.event', channelId: 'c-closed', sender: 'endpoint-music-controller', payload: { order: 1 } });
    target.dispatchParentMessage({ type: 'inc.channel.closed', channelId: 'c-closed', reason: 'peer destroyed' });

    let handle: Handle | undefined;
    inc.channel.onOpened((opened) => { handle = opened; });
    const events: ChannelEvent[] = [];
    const closed: ChannelClosed[] = [];
    handle?.on((event) => events.push(event));
    handle?.onClosed((event) => closed.push(event));
    handle?.on(() => events.push({ channelId: 'unexpected', sender: 'unexpected' }));

    expect(events).toEqual([{ channelId: 'c-closed', sender: 'endpoint-music-controller', payload: { order: 1 } }]);
    expect(closed).toEqual([{ channelId: 'c-closed', reason: 'peer destroyed' }]);
  });

  it('retains every trusted-parent inbound handle in arrival order until onOpened registers', () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['inc'] }), target);

    type ChannelClosed = { channelId: string; reason?: string };
    type Handle = {
      id: string;
      onClosed: (handler: (closed: ChannelClosed) => void) => { close(): void };
    };
    type Inc = {
      channel: { onOpened: (handler: (handle: Handle) => void) => { close(): void } };
    };
    const inc = target.napplet?.inc as Inc;
    const expectedIds = Array.from({ length: 34 }, (_, index) => `c-retained-${index}`);

    target.dispatchMessage({}, {
      type: 'inc.channel.opened',
      channelId: 'c-forged',
      peer: 'forged-peer',
    });
    for (const channelId of expectedIds) {
      target.dispatchParentMessage({
        type: 'inc.channel.opened',
        channelId,
        peer: 'endpoint-music-controller',
      });
    }

    const opened: Handle[] = [];
    const firstSubscription = inc.channel.onOpened((handle) => opened.push(handle));
    expect(opened.map((handle) => handle.id)).toEqual(expectedIds);
    expect(withoutShellReady(target).filter((message) => message.type === 'inc.channel.close')).toEqual([]);

    const terminalRecords: ChannelClosed[] = [];
    for (const handle of opened) {
      handle.onClosed((record) => terminalRecords.push(record));
    }
    expect(terminalRecords).toEqual([]);

    firstSubscription.close();
    const replayed: Handle[] = [];
    inc.channel.onOpened((handle) => replayed.push(handle));
    expect(replayed).toEqual([]);
  });

  it('keeps outbox subscriptions callable and dispatches parent events to handlers', () => {
    const target = createPreludeTestWindow();
    const received: unknown[] = [];
    const closed: unknown[] = [];

    runPrelude(renderNappletNamespacePrelude({ domains: ['outbox'] }), target);

    const outbox = target.napplet?.outbox as {
      subscribe: (filters: unknown) => {
        on: (event: 'event' | 'closed', handler: (value?: unknown) => void) => { close: () => void };
        close: () => void;
      };
    };
    const subscription = outbox.subscribe({ kinds: [1] });
    const subscribeRequest = target.postedMessages.at(-1);

    expect(subscribeRequest).toMatchObject({
      type: 'outbox.subscribe',
      id: 'id-2',
      subId: 'id-1',
      filters: [{ kinds: [1] }],
    });

    subscription.on('event', (event) => received.push(event));
    subscription.on('closed', (reason) => closed.push(reason));
    target.dispatchParentMessage({
      type: 'outbox.event',
      subId: subscribeRequest?.subId,
      result: { id: 'event-2' },
    });
    target.dispatchParentMessage({
      type: 'outbox.closed',
      subId: subscribeRequest?.subId,
      reason: 'done',
    });

    expect(received).toEqual([{ id: 'event-2' }]);
    expect(closed).toEqual(['done']);

    subscription.close();
    expect(target.postedMessages.at(-1)).toMatchObject({
      type: 'outbox.close',
      subId: 'id-1',
    });
  });

  it('injects keys.forward so focused napplets can forward key events to the shell', () => {
    const target = createPreludeTestWindow();

    runPrelude(renderNappletNamespacePrelude({ domains: ['keys'] }), target);

    const keys = target.napplet?.keys as {
      forward: (event: {
        key?: string;
        code?: string;
        ctrlKey?: boolean;
        altKey?: boolean;
        shiftKey?: boolean;
        metaKey?: boolean;
      }) => void;
      registerAction: (action: unknown) => Promise<unknown>;
      unregisterAction: (actionId: string) => void;
      onAction: (actionId: string, callback: () => void) => { close(): void };
    };

    expect(typeof keys.forward).toBe('function');
    expect(typeof keys.registerAction).toBe('function');
    expect(typeof keys.unregisterAction).toBe('function');
    expect(typeof keys.onAction).toBe('function');

    keys.forward({
      key: 'j',
      code: 'KeyJ',
      ctrlKey: true,
      altKey: false,
      shiftKey: true,
      metaKey: false,
    });

    expect(target.postedMessages.at(-1)).toEqual({
      type: 'keys.forward',
      key: 'j',
      code: 'KeyJ',
      ctrl: true,
      alt: false,
      shift: true,
      meta: false,
    });
  });

  it('smart-forwards ordinary keydown events from the injected keys prelude', () => {
    const target = createPreludeTestWindow();

    runPrelude(renderNappletNamespacePrelude({ domains: ['keys'] }), target);

    const event = target.dispatchKeydown({
      key: '2',
      code: 'Digit2',
    });

    expect(event.defaultPrevented).toBe(false);
    expect(withoutShellReady(target)).toEqual([{
      type: 'keys.forward',
      key: '2',
      code: 'Digit2',
      ctrl: false,
      alt: false,
      shift: false,
      meta: false,
    }]);
  });

  it('does not smart-forward text-entry, modifier-only, or IME keydown events', () => {
    const target = createPreludeTestWindow();

    runPrelude(renderNappletNamespacePrelude({ domains: ['keys'] }), target);

    target.dispatchKeydown({
      key: 'a',
      code: 'KeyA',
      target: elementTarget('input', { type: 'text' }),
    });
    target.dispatchKeydown({
      key: 'ArrowDown',
      code: 'ArrowDown',
      target: elementTarget('textarea'),
    });
    target.dispatchKeydown({
      key: 'Control',
      code: 'ControlLeft',
      ctrlKey: true,
    });
    target.dispatchKeydown({
      key: 'k',
      code: 'KeyK',
      isComposing: true,
    });

    expect(withoutShellReady(target)).toEqual([]);
  });

  it('uses keys.bindings as a local suppress list for injected onAction handlers', () => {
    const target = createPreludeTestWindow();
    const fired: string[] = [];

    runPrelude(renderNappletNamespacePrelude({ domains: ['keys'] }), target);

    const keys = target.napplet?.keys as {
      onAction: (actionId: string, callback: () => void) => { close(): void };
    };
    const subscription = keys.onAction('editor.save', () => fired.push('editor.save'));

    target.dispatchParentMessage({
      type: 'keys.bindings',
      bindings: [{ actionId: 'editor.save', key: 'Ctrl+S' }],
    });

    const event = target.dispatchKeydown({
      key: 's',
      code: 'KeyS',
      ctrlKey: true,
    });

    expect(event.defaultPrevented).toBe(true);
    expect(fired).toEqual(['editor.save']);
    expect(withoutShellReady(target)).toEqual([]);

    subscription.close();
  });

  it('does not suppress reserved keys even if a binding names one', () => {
    const target = createPreludeTestWindow();
    const fired: string[] = [];

    runPrelude(renderNappletNamespacePrelude({ domains: ['keys'] }), target);

    const keys = target.napplet?.keys as {
      onAction: (actionId: string, callback: () => void) => { close(): void };
    };
    keys.onAction('editor.cancel', () => fired.push('editor.cancel'));
    target.dispatchParentMessage({
      type: 'keys.bindings',
      bindings: [{ actionId: 'editor.cancel', key: 'Escape' }],
    });

    const event = target.dispatchKeydown({
      key: 'Escape',
      code: 'Escape',
    });

    expect(event.defaultPrevented).toBe(false);
    expect(fired).toEqual([]);
    expect(withoutShellReady(target)).toEqual([{
      type: 'keys.forward',
      key: 'Escape',
      code: 'Escape',
      ctrl: false,
      alt: false,
      shift: false,
      meta: false,
    }]);
  });

  it('forwards public SDK wrapper arguments through injected service domains', async () => {
    const target = createPreludeTestWindow();

    runPrelude(
      renderNappletNamespacePrelude({
        domains: ['intent', 'common', 'ble', 'webrtc', 'serial', 'dm', 'notify', 'media', 'cvm', 'upload'],
      }),
      target,
    );

    await withGlobalWindow(target, async () => {
      const opened = sdkLike.intent.open(
        'note',
        { id: 'event-1' },
        { convention: 'napplet:note/open' },
      );
      const intentRequest = target.postedMessages.at(-1);
      expect(intentRequest).toMatchObject({
        type: 'intent.invoke',
        id: 'id-1',
        request: {
          archetype: 'note',
          action: 'open',
          convention: 'napplet:note/open',
          payload: { id: 'event-1' },
        },
      });
      target.dispatchParentMessage({
        type: 'intent.invoke.result',
        id: intentRequest?.id,
        result: {
          ok: true,
          archetype: 'note',
          action: 'open',
          handled: true,
          handler: 'note-viewer',
          windowId: 'note-window',
          convention: 'napplet:note/open',
        },
      });
      await expect(opened).resolves.toMatchObject({ ok: true, handled: true });

      const followed = sdkLike.common.follow('pubkey-1', 'pubkey-2');
      const followRequest = target.postedMessages.at(-1);
      expect(followRequest).toMatchObject({
        type: 'common.follow',
        id: 'id-2',
        pubkeys: ['pubkey-1', 'pubkey-2'],
      });
      target.dispatchParentMessage({
        type: 'common.follow.result',
        id: followRequest?.id,
        ok: true,
      });
      await expect(followed).resolves.toMatchObject({ ok: true });

      const bleWrite = sdkLike.ble.write('ble-session', { service: 'svc', characteristic: 'chr' }, [1, 2], {
        withoutResponse: true,
      });
      const bleWriteRequest = target.postedMessages.at(-1);
      expect(bleWriteRequest).toMatchObject({
        type: 'ble.write',
        id: 'id-3',
        sessionId: 'ble-session',
        target: { service: 'svc', characteristic: 'chr' },
        data: [1, 2],
        options: { withoutResponse: true },
      });
      target.dispatchParentMessage({
        type: 'ble.write.result',
        id: bleWriteRequest?.id,
      });
      await expect(bleWrite).resolves.toBeUndefined();

      const serialWrite = sdkLike.serial.write('serial-session', new Uint8Array([3, 4]));
      const serialWriteRequest = target.postedMessages.at(-1);
      expect(serialWriteRequest).toMatchObject({
        type: 'serial.write',
        id: 'id-4',
        sessionId: 'serial-session',
        data: [3, 4],
      });
      target.dispatchParentMessage({
        type: 'serial.write.result',
        id: serialWriteRequest?.id,
      });
      await expect(serialWrite).resolves.toBeUndefined();

      const webrtcSend = sdkLike.webrtc.send('webrtc-session', { body: 'hello' });
      expect(typeof (webrtcSend as Promise<void>).then).toBe('function');
      const webrtcSendRequest = target.postedMessages.at(-1);
      expect(webrtcSendRequest).toMatchObject({
        type: 'webrtc.send',
        id: 'id-5',
        sessionId: 'webrtc-session',
        payload: { body: 'hello' },
      });
      target.dispatchParentMessage({
        type: 'webrtc.send.result',
        id: webrtcSendRequest?.id,
      });
      await expect(webrtcSend).resolves.toBeUndefined();

      const messages = sdkLike.dm.messages({ conversationId: 'conversation-1', limit: 1 });
      const messagesRequest = target.postedMessages.at(-1);
      expect(messagesRequest).toMatchObject({
        type: 'dm.messages',
        id: 'id-6',
        conversationId: 'conversation-1',
        limit: 1,
      });
      target.dispatchParentMessage({
        type: 'dm.messages.result',
        id: messagesRequest?.id,
        messages: [],
      });
      await expect(messages).resolves.toMatchObject({ messages: [] });

      const notifyActions: unknown[] = [];
      const notifySubscription = sdkLike.notify.onAction((notificationId, actionId) => {
        notifyActions.push({ notificationId, actionId });
      });
      target.dispatchParentMessage({
        type: 'notify.action',
        notificationId: 'notification-1',
        actionId: 'open',
      });
      expect(notifyActions).toEqual([{ notificationId: 'notification-1', actionId: 'open' }]);
      notifySubscription.close();

      target.dispatchParentMessage({ type: 'media.session.create.result', id: 'media-create', sessionId: 'media-session', owner: 'napplet' });
      const mediaCommands: unknown[] = [];
      const mediaSubscription = sdkLike.media.onCommand('media-session', (action, value) => {
        mediaCommands.push({ action, value });
      });
      target.dispatchParentMessage({
        type: 'media.command',
        sessionId: 'media-session',
        action: 'seek',
        value: 42,
      });
      expect(mediaCommands).toEqual([{ action: 'seek', value: 42 }]);
      mediaSubscription.close();

      const cvmClosed = sdkLike.cvm.close('server-1');
      const cvmCloseRequest = target.postedMessages.at(-1);
      expect(cvmCloseRequest).toMatchObject({
        type: 'cvm.close',
        id: 'id-7',
        server: 'server-1',
      });
      target.dispatchParentMessage({
        type: 'cvm.close.result',
        id: cvmCloseRequest?.id,
      });
      await expect(cvmClosed).resolves.toBeUndefined();

      const cvmTools = sdkLike.cvm.listTools('server-1');
      const cvmListToolsRequest = target.postedMessages.at(-1);
      expect(cvmListToolsRequest).toMatchObject({
        type: 'cvm.request',
        id: 'id-9',
        server: 'server-1',
        message: {
          jsonrpc: '2.0',
          id: 'id-8',
          method: 'tools/list',
        },
      });
      target.dispatchParentMessage({
        type: 'cvm.request.result',
        id: cvmListToolsRequest?.id,
        message: {
          jsonrpc: '2.0',
          id: 'id-8',
          result: {
            tools: [{ name: 'calculate_trust_score' }],
          },
        },
      });
      await expect(cvmTools).resolves.toEqual([{ name: 'calculate_trust_score' }]);

      const uploadStatuses: unknown[] = [];
      const uploadSubscription = sdkLike.upload.onStatus((status) => uploadStatuses.push(status));
      target.dispatchParentMessage({
        type: 'upload.status.changed',
        status: {
          uploadId: 'upload-1',
          ok: true,
          status: 'complete',
          rail: 'blossom',
          updatedAt: 1,
        },
      });
      expect(uploadStatuses).toEqual([{
        uploadId: 'upload-1',
        ok: true,
        status: 'complete',
        rail: 'blossom',
        updatedAt: 1,
      }]);
      uploadSubscription.close();
    });
  });

  // NAP-LLM (napplet/naps PR #134 at 5e93bdfce0e84c0de728234cb7b3feed498f8635):
  // result envelopes carry `{ code, message }` errors, deltas are id-less block
  // lifecycle events keyed by requestId, and aborting a generation sends
  // llm.cancel while the generation settles on its own result.
  it('injects the NAP-LLM API with typed failures, ordered block deltas and abort-driven cancellation', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['llm'] }), target);

    await withGlobalWindow(target, async () => {
      const llm = requireDomain('llm');
      expect(Object.keys(llm).sort()).toEqual(['cancel', 'describe', 'generate', 'select']);

      const select = llm.select() as Promise<unknown>;
      expect(target.postedMessages.at(-1)).toEqual({ type: 'llm.select', id: 'id-1' });
      const model = { handle: 'h1', name: 'My connection', model: 'chosen-model', route: 'Local shell → inference provider', images: false, json: true, tools: true, toolChoiceModes: ['auto', 'none', 'required', 'tool'] };
      target.dispatchParentMessage({ type: 'llm.select.result', id: 'id-1', model });
      await expect(select).resolves.toEqual(model);

      const constrained = llm.select({ json: true }) as Promise<unknown>;
      expect(target.postedMessages.at(-1)).toEqual({ type: 'llm.select', id: 'id-2', requirements: { json: true } });
      target.dispatchParentMessage({ type: 'llm.select.result', id: 'id-2', error: { code: 'user-cancelled', message: 'Declined.' } });
      await expect(constrained).rejects.toMatchObject({ code: 'user-cancelled', message: 'Declined.' });

      const describe = llm.describe('h1') as Promise<unknown>;
      expect(target.postedMessages.at(-1)).toEqual({ type: 'llm.describe', id: 'id-3', handle: 'h1' });
      target.dispatchParentMessage({ type: 'llm.describe.result', id: 'id-3', model });
      await expect(describe).resolves.toEqual(model);

      // The spec's g1 request and its streamed text lifecycle.
      const deltas: unknown[] = [];
      const request = { handle: 'h1', messages: [{ role: 'user', content: [{ type: 'text', text: 'Return a JSON object with a greeting.' }] }], format: 'json', maxTokens: 128, temperature: 0.7 };
      const generation = llm.generate(request, { onDelta: (delta: unknown) => deltas.push(delta) }) as Promise<unknown> & { requestId: string };
      expect(generation.requestId).toBe('id-4');
      expect(target.postedMessages.at(-1)).toEqual({ type: 'llm.generate', id: 'id-4', request });
      const lifecycle = { requestId: 'id-4', block: 'text', blockIndex: 0 };
      target.dispatchParentMessage({ type: 'llm.delta', ...lifecycle, sequence: 0, event: 'start' });
      target.dispatchParentMessage({ type: 'llm.delta', ...lifecycle, requestId: 'other', sequence: 0, event: 'start' });
      target.dispatchParentMessage({ type: 'llm.delta', ...lifecycle, sequence: 5, event: 'delta', text: 'out of order' });
      target.dispatchMessage({}, { type: 'llm.delta', ...lifecycle, sequence: 1, event: 'delta', text: 'forged source' });
      target.dispatchParentMessage({ type: 'llm.delta', ...lifecycle, sequence: 1, event: 'delta', text: '{"greeting":"Hello"}' });
      target.dispatchParentMessage({ type: 'llm.delta', ...lifecycle, sequence: 2, event: 'end' });
      const result = { content: [{ type: 'text', text: '{"greeting":"Hello"}' }], finish: 'stop', usage: { inputTokens: 12, outputTokens: 7 } };
      target.dispatchParentMessage({ type: 'llm.generate.result', id: 'id-4', result });
      await expect(generation).resolves.toEqual(result);
      expect(deltas).toEqual([
        { requestId: 'id-4', sequence: 0, event: 'start', block: 'text', blockIndex: 0 },
        { requestId: 'id-4', sequence: 1, event: 'delta', block: 'text', blockIndex: 0, text: '{"greeting":"Hello"}' },
        { requestId: 'id-4', sequence: 2, event: 'end', block: 'text', blockIndex: 0 },
      ]);

      // The spec's streamed g2 tool-call lifecycle keeps its id and name.
      const toolDeltas: unknown[] = [];
      const tooling = llm.generate(request, { onDelta: (delta: unknown) => toolDeltas.push(delta) }) as Promise<unknown> & { requestId: string };
      expect(tooling.requestId).toBe('id-5');
      const call = { requestId: 'id-5', block: 'toolCall', blockIndex: 0 };
      target.dispatchParentMessage({ type: 'llm.delta', ...call, sequence: 0, event: 'start', toolCallId: 'call_1', name: 'get_weather' });
      target.dispatchParentMessage({ type: 'llm.delta', ...call, sequence: 1, event: 'delta', text: '{"city":"Berlin"}' });
      target.dispatchParentMessage({ type: 'llm.delta', ...call, sequence: 2, event: 'end' });
      const toolResult = { content: [{ type: 'toolCall', toolCallId: 'call_1', name: 'get_weather', arguments: { city: 'Berlin' } }], finish: 'toolUse' };
      target.dispatchParentMessage({ type: 'llm.generate.result', id: 'id-5', result: toolResult });
      await expect(tooling).resolves.toEqual(toolResult);
      expect(toolDeltas).toEqual([
        { requestId: 'id-5', sequence: 0, event: 'start', block: 'toolCall', blockIndex: 0, toolCallId: 'call_1', name: 'get_weather' },
        { requestId: 'id-5', sequence: 1, event: 'delta', block: 'toolCall', blockIndex: 0, text: '{"city":"Berlin"}' },
        { requestId: 'id-5', sequence: 2, event: 'end', block: 'toolCall', blockIndex: 0 },
      ]);

      // Malformed deltas at the expected sequence are dropped without advancing it.
      const guarded: unknown[] = [];
      const careful = llm.generate(request, { onDelta: (delta: unknown) => guarded.push(delta) }) as Promise<unknown> & { requestId: string };
      const base = { requestId: careful.requestId, sequence: 0, block: 'text', blockIndex: 0 };
      target.dispatchParentMessage({ type: 'llm.delta', ...base, event: 'start', text: 'text on a start' });
      target.dispatchParentMessage({ type: 'llm.delta', ...base, event: 'start', blockIndex: 0.5 });
      target.dispatchParentMessage({ type: 'llm.delta', ...base, event: 'start', blockIndex: -1 });
      target.dispatchParentMessage({ type: 'llm.delta', ...base, event: 'start', block: 'toolCall', name: 'get_weather' });
      target.dispatchParentMessage({ type: 'llm.delta', ...base, event: 'start', block: 'toolCall', toolCallId: 'call_1' });
      target.dispatchParentMessage({ type: 'llm.delta', ...base, event: 'start', toolCallId: 'stray' });
      target.dispatchParentMessage({ type: 'llm.delta', ...base, event: 'delta' });
      target.dispatchParentMessage({ type: 'llm.delta', ...base, event: 'explode' });
      target.dispatchParentMessage({ type: 'llm.delta', ...base, event: 'start', block: 'audio' });
      expect(guarded).toEqual([]);
      target.dispatchParentMessage({ type: 'llm.delta', ...base, event: 'start' });
      expect(guarded).toEqual([{ requestId: careful.requestId, sequence: 0, event: 'start', block: 'text', blockIndex: 0 }]);
      target.dispatchParentMessage({ type: 'llm.generate.result', id: careful.requestId, result: { content: [], finish: 'length' } });
      await careful;

      const controller = new AbortController();
      const cancelled = llm.generate(request, { signal: controller.signal }) as Promise<unknown> & { requestId: string };
      controller.abort();
      expect(target.postedMessages.at(-1)).toEqual({ type: 'llm.cancel', id: 'id-8', requestId: cancelled.requestId });
      target.dispatchParentMessage({ type: 'llm.generate.result', id: cancelled.requestId, error: { code: 'cancelled', message: 'Generation cancelled; provider charges may still apply.' } });
      await expect(cancelled).rejects.toMatchObject({ code: 'cancelled' });

      const cancel = llm.cancel('id-99') as Promise<unknown>;
      expect(target.postedMessages.at(-1)).toEqual({ type: 'llm.cancel', id: 'id-9', requestId: 'id-99' });
      target.dispatchParentMessage({ type: 'llm.cancel.result', id: 'id-9', cancelled: false });
      await expect(cancel).resolves.toBe(false);

      const malformed = llm.describe('h1') as Promise<unknown>;
      target.dispatchParentMessage({ type: 'llm.describe.result', id: 'id-10' });
      await expect(malformed).rejects.toMatchObject({ code: 'provider-error' });
    });
  });

  it('injects the complete NAP-FS API with correlated results and id-less changes', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['fs'] }), target);

    await withGlobalWindow(target, async () => {
      const fs = requireDomain('fs');
      expect(Object.keys(fs).sort()).toEqual([
        'info', 'list', 'mkdir', 'move', 'onChanged', 'pickDirectory', 'pickFile',
        'pickFiles', 'pickSaveFile', 'read', 'remove', 'stat', 'unwatch', 'watch', 'write',
      ].sort());

      const read = fs.read('/workspace/note.txt', { offset: 2, length: 4 }) as Promise<unknown>;
      const request = target.postedMessages.at(-1);
      expect(request).toMatchObject({
        type: 'fs.read',
        id: 'id-1',
        path: '/workspace/note.txt',
        options: { offset: 2, length: 4 },
      });
      target.dispatchParentMessage({
        type: 'fs.read.result',
        id: request?.id,
        result: { data: 'dGVzdA==', offset: 2, bytesRead: 4, eof: true, size: 6 },
      });
      await expect(read).resolves.toMatchObject({ data: 'dGVzdA==', bytesRead: 4 });

      const write = fs.write('/workspace/note.txt', '***', { mode: 'replace' }) as Promise<unknown>;
      const writeRequest = target.postedMessages.at(-1);
      target.dispatchParentMessage({ type: 'fs.write.result', id: writeRequest?.id, error: 'invalid-data' });
      await expect(write).rejects.toThrow('invalid-data');

      const changes: unknown[] = [];
      const subscription = fs.onChanged((change: unknown) => changes.push(change)) as { close(): void };
      target.dispatchParentMessage({
        type: 'fs.changed',
        change: { watchId: 'watch-1', path: '/workspace/note.txt', kind: 'modified' },
      });
      expect(changes).toEqual([{ watchId: 'watch-1', path: '/workspace/note.txt', kind: 'modified' }]);
      subscription.close();
    });
  });
});

// NAP-INTENT@25b29ee delivery contract; invocation/result migration is separate.
describe('intent delivery and KEHTO_COMPAT_INTENT_INC', () => {
  const delivery = { sender: 'feed', archetype: 'profile', action: 'open', convention: 'napplet:profile/open', payload: { pubkey: 'f'.repeat(64) } };
  type Callback = (value: Record<string, unknown>) => void;
  type Binding = { onDelivery(callback: Callback): { close(): void } };
  type IncBinding = { on(topic: string, callback: Callback): { close(): void } };
  const intent = (target: PreludeTestWindow) => target.napplet!.intent as Binding;
  const inc = (target: PreludeTestWindow) => target.napplet!.inc as IncBinding;
  const send = (target: PreludeTestWindow, value: unknown = delivery) => target.dispatchParentMessage({ type: 'intent.deliver', delivery: value });

  it('buffers before shell.ready is posted and drains in order without INC or warnings', () => {
    const target = createPreludeTestWindow();
    target.onPortPost = (message) => {
      if (message.type === 'shell.ready') send(target);
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      runPrelude(renderNappletNamespacePrelude({ domains: ['shell', 'intent'] }), target);
      const { payload: _, ...withoutPayload } = delivery;
      send(target, withoutPayload);
      send(target, { ...delivery, payload: null });
      const handler = vi.fn();
      const subscription = intent(target).onDelivery(handler);
      expect(handler.mock.calls.map(([value]) => value)).toEqual([delivery, withoutPayload, { ...delivery, payload: null }]);
      expect(Object.isFrozen(handler.mock.calls[0][0])).toBe(true);
      expect(target.napplet!.inc).toBeUndefined();
      expect(warn).not.toHaveBeenCalled();
      subscription.close();
      subscription.close();
      send(target);
      expect(handler).toHaveBeenCalledTimes(3);
      const replacement = vi.fn();
      intent(target).onDelivery(replacement);
      expect(replacement).toHaveBeenCalledExactlyOnceWith(delivery);
    } finally { warn.mockRestore(); }
  });

  it('ignores forged, malformed, and ordinary INC messages and preserves the protected binding', () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['intent', 'inc'] }), target);
    const binding = intent(target);
    const handler = vi.fn();
    binding.onDelivery(handler);
    target.dispatchMessage({}, { type: 'intent.deliver', delivery });
    for (const value of [
      null, [], {}, { ...delivery, sender: 1 }, { ...delivery, sender: '' }, { ...delivery, sender: null },
      { ...delivery, action: undefined },
    ]) send(target, value);
    target.dispatchParentMessage({ type: 'inc.event', topic: delivery.convention, sender: delivery.sender, payload: delivery.payload });
    expect(handler).not.toHaveBeenCalled();
    target.napplet = { intent: { onDelivery: vi.fn() } };
    expect(intent(target)).toBe(binding);
    send(target);
    expect(handler).toHaveBeenCalledExactlyOnceWith(delivery);
  });

  it('never forwards a withdrawn delivery ID (NAP-INTENT PR #128 @ 74f9bf85)', () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['intent'] }), target);
    const handler = vi.fn();
    intent(target).onDelivery(handler);
    send(target, { ...delivery, id: 'delivery-1' });
    expect(handler).toHaveBeenCalledExactlyOnceWith(delivery);
    expect(handler.mock.calls[0][0]).not.toHaveProperty('id');
  });

  it('adapts only matching legacy listeners, warns once, and never also delivers to INC when canonical listeners exist', () => {
    const target = createPreludeTestWindow();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      runPrelude(renderNappletNamespacePrelude({ domains: ['intent', 'inc'] }), target);
      send(target);
      const other = vi.fn();
      inc(target).on('napplet:note/open', other);
      expect(warn).not.toHaveBeenCalled();
      const legacy = vi.fn();
      const oldSubscription = inc(target).on(delivery.convention, legacy);
      expect(legacy).toHaveBeenCalledExactlyOnceWith({ topic: delivery.convention, sender: delivery.sender, payload: delivery.payload });
      send(target);
      expect(legacy).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('[KEHTO_COMPAT_INTENT_INC]'));
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('window.napplet.intent.onDelivery'));
      const canonical = vi.fn();
      const subscription = intent(target).onDelivery(canonical);
      expect(canonical).not.toHaveBeenCalled();
      send(target);
      expect(canonical).toHaveBeenCalledExactlyOnceWith(delivery);
      expect(legacy).toHaveBeenCalledTimes(2);
      expect(other).not.toHaveBeenCalled();
      subscription.close();
      oldSubscription.close();
      send(target);
      expect(legacy).toHaveBeenCalledTimes(2);
      const late = vi.fn();
      intent(target).onDelivery(late);
      expect(late).toHaveBeenCalledExactlyOnceWith(delivery);
    } finally { warn.mockRestore(); }
  });

  // NAP-INC napplet/naps#162 @ 005a70f, Description: "INC carries napplet-to-napplet
  // messages only; the runtime offers its own capabilities through their own domains,
  // never through INC topics." A shell opts out of the binding-local fallback.
  it('compat.intentOverInc: false keeps intents off INC listeners, quietly, and buffered for onDelivery', () => {
    const target = createPreludeTestWindow();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      runPrelude(renderNappletNamespacePrelude({ domains: ['intent', 'inc'], compat: { intentOverInc: false } }), target);
      send(target);
      const legacy = vi.fn();
      const subscription = inc(target).on(delivery.convention, legacy);
      send(target);
      expect(legacy).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
      target.dispatchParentMessage({ type: 'inc.event', topic: delivery.convention, sender: 'endpoint-peer', payload: 1 });
      expect(legacy).toHaveBeenCalledExactlyOnceWith({ topic: delivery.convention, sender: 'endpoint-peer', payload: 1 });
      subscription.close();
      const canonical = vi.fn();
      intent(target).onDelivery(canonical);
      expect(canonical.mock.calls.map(([value]) => value)).toEqual([delivery, delivery]);
      expect(warn).not.toHaveBeenCalled();
    } finally { warn.mockRestore(); }
  });

  it.each([undefined, {}, { intentOverInc: true }])('keeps the fallback on unless the shell turns it off (compat: %j)', (compat) => {
    const target = createPreludeTestWindow();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      runPrelude(renderNappletNamespacePrelude({ domains: ['intent', 'inc'], ...(compat ? { compat } : {}) }), target);
      const legacy = vi.fn();
      inc(target).on(delivery.convention, legacy);
      send(target);
      expect(legacy).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally { warn.mockRestore(); }
  });

  it('does not widen an INC-only namespace or warn for ordinary INC traffic', () => {
    const target = createPreludeTestWindow();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      runPrelude(renderNappletNamespacePrelude({ domains: ['inc'] }), target);
      const handler = vi.fn();
      inc(target).on(delivery.convention, handler);
      send(target);
      expect(handler).not.toHaveBeenCalled();
      expect(target.napplet!.intent).toBeUndefined();
      target.dispatchParentMessage({ type: 'inc.event', topic: delivery.convention, sender: delivery.sender });
      expect(handler).toHaveBeenCalledTimes(1);
      expect(warn).not.toHaveBeenCalled();
    } finally { warn.mockRestore(); }
  });

  it('continues delivery after a listener throws and handles reentrant registration', () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['intent'] }), target);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const late = vi.fn();
      intent(target).onDelivery(() => { intent(target).onDelivery(late); throw new Error('consumer failure'); });
      const sibling = vi.fn();
      intent(target).onDelivery(sibling);
      send(target);
      expect(sibling).toHaveBeenCalledExactlyOnceWith(delivery);
      expect(late).not.toHaveBeenCalled();
      send(target);
      expect(late).toHaveBeenCalledExactlyOnceWith(delivery);
      expect(sibling).toHaveBeenCalledTimes(2);
    } finally { error.mockRestore(); }
  });
});

// Canonical GAMEPAD vectors: https://github.com/napplet/naps/pull/108.
describe('GAMEPAD injected binding', () => {
  const pad = { index: 1, id: 'Xbox Wireless Controller', mapping: 'standard', connected: true, timestamp: 18235.4, axes: [0, -1, 0, 0], buttons: [{ value: 1, pressed: true, touched: true }] };
  type State = { available: boolean; focused: boolean; reason?: string; pads: (typeof pad | null)[] };
  type Binding = { readonly available: boolean; readonly focused: boolean; getGamepads(): State['pads']; onChange(handler: (state: State) => void): { close(): void } };
  it('subscribes without SHELL and caches only valid parent snapshots', () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['gamepad'] }), target);
    const binding = target.napplet!.gamepad as Binding;
    expect(Object.keys(target.napplet!)).toEqual(['gamepad']);
    expect(target.postedMessages).toEqual([{ type: 'gamepad.subscribe' }]);
    expect(binding.available).toBe(true); expect(binding.focused).toBe(false);
    expect(binding.getGamepads()).toEqual([]);
    const state = { type: 'gamepad.state', available: true, focused: true, pads: [null, pad] };
    target.dispatchMessage({}, state);
    expect(binding.getGamepads()).toEqual([]);
    target.dispatchParentMessage(state);
    expect(binding.focused).toBe(true);
    expect(binding.getGamepads()).toEqual([null, pad]);
    binding.getGamepads()[1]!.axes[1] = 1;
    expect(binding.getGamepads()[1]!.axes[1]).toBe(-1);
    target.dispatchParentMessage({ ...state, id: 'invented' });
    target.dispatchParentMessage({ ...state, focused: false });
    target.dispatchParentMessage({ ...state, pads: [{ ...pad, axes: [2] }] });
    expect(binding.getGamepads()).toEqual([null, pad]);
    target.dispatchParentMessage({ type: 'gamepad.state', available: false, reason: 'blocked', focused: false, pads: [] });
    expect(binding.available).toBe(false); expect(binding.focused).toBe(false);
  });
  it('protects its singleton and isolates independently closable listeners', () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['gamepad'] }), target);
    const binding = target.napplet!.gamepad as Binding;
    const first = vi.fn((state: State) => { state.pads[1]!.axes[1] = 1; });
    const second = vi.fn();
    const one = binding.onChange(first); const two = binding.onChange(second);
    target.napplet = { gamepad: {} };
    expect(target.napplet!.gamepad).toBe(binding);
    expect(target.postedMessages).toEqual([{ type: 'gamepad.subscribe' }]);
    target.dispatchParentMessage({ type: 'gamepad.state', available: true, focused: true, pads: [null, pad] });
    expect(second.mock.lastCall![0].pads[1].axes[1]).toBe(-1);
    one.close(); one.close(); two.close();
    target.dispatchParentMessage({ type: 'gamepad.state', available: true, focused: false, pads: [] });
    expect(first).toHaveBeenCalledTimes(1); expect(second).toHaveBeenCalledTimes(1);
    expect(binding.focused).toBe(false);
  });
});

describe('NIP-5D direct WebRTC egress neutering', () => {
  it('removes the whole RTC* surface and legacy aliases from the napplet realm before any script runs', () => {
    const target = createPreludeTestWindow();
    const realm = target as unknown as Record<string, unknown>;
    // A real browser realm exposes these constructors; the fake window stands in.
    const names = [
      'RTCPeerConnection', 'RTCDataChannel', 'RTCSessionDescription', 'RTCIceCandidate',
      'RTCRtpSender', 'webkitRTCPeerConnection', 'mozRTCPeerConnection',
      'webkitRTCSessionDescription', 'mozRTCSessionDescription', 'webkitRTCIceCandidate', 'mozRTCIceCandidate',
    ];
    for (const name of names) realm[name] = function FakeRtc() {};

    runPrelude(renderNappletNamespacePrelude({ domains: ['shell'] }), target);

    for (const name of names) {
      expect(Object.getOwnPropertyDescriptor(realm, name), name).toMatchObject({
        value: undefined, configurable: false, writable: false,
      });
    }
    expect(Object.keys(realm).filter((key) => key.startsWith('RTC'))).toEqual([]);
    // Unrelated globals are left alone.
    expect(typeof realm.MessageChannel).toBe('function');
  });

  it('stops parsing and faults the handoff if a WebRTC constructor cannot be disabled', () => {
    const target = Object.assign(createPreludeTestWindow(), { stop: vi.fn() });
    Object.defineProperty(target, 'RTCPeerConnection', { value: class {}, configurable: false });
    runPrelude(renderNappletNamespacePrelude({ domains: ['webrtc'] }), target);
    expect(target.stop).toHaveBeenCalledOnce();
    expect(target.hellos).toEqual([{ message: { type: 'napplet.hello' }, targetOrigin: '*', transfer: [] }]);
    expect(target.napplet).toBeUndefined();
  });

  it('pins the neutered constructors so napplet code cannot restore them', () => {
    const target = createPreludeTestWindow();
    const realm = target as unknown as Record<string, unknown>;
    realm.RTCPeerConnection = function FakePC() {};
    runPrelude(renderNappletNamespacePrelude({ domains: ['shell'] }), target);

    // Non-writable, non-configurable: a napplet reassigning it is a no-op (or throws in strict mode).
    expect(() => Object.defineProperty(realm, 'RTCPeerConnection', { value: function Restored() {} }))
      .toThrow();
    expect(realm.RTCPeerConnection).toBeUndefined();
  });
});

// kehto/web#496: the published @napplet/nap 0.43 SDK delegates these calls to
// the injected namespace. NAP-WEBRTC #59 @ fb4dd6f0, NAP-MEDIA #10 @ 7806f438
// and NAP-RESOURCE #80 @ ae5b9c64.
describe('published @napplet/nap 0.43 SDK over the injected namespace', () => {
  it('sends webrtc.sendBytes, surfaces unsupported, and passes bytes and stats events through', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['webrtc'] }), target);
    await withGlobalWindow(target, async () => {
      const events: unknown[] = [];
      const sub = webrtcOnEvent((event) => events.push(event));
      const sent = webrtcSendBytes('sess-2', 'AAEC/w==');
      const request = target.postedMessages.at(-1);
      expect(request).toEqual({ type: 'webrtc.sendBytes', id: request?.id, sessionId: 'sess-2', bytes: 'AAEC/w==' });
      target.dispatchParentMessage({ type: 'webrtc.sendBytes.result', id: request?.id });
      await expect(sent).resolves.toBeUndefined();

      const refused = webrtcSendBytes('sess-2', '');
      const refusedRequest = target.postedMessages.at(-1);
      expect(refusedRequest).toMatchObject({ type: 'webrtc.sendBytes', sessionId: 'sess-2', bytes: '' });
      target.dispatchParentMessage({ type: 'webrtc.sendBytes.result', id: refusedRequest?.id, error: 'unsupported' });
      await expect(refused).rejects.toThrow('unsupported');

      const bytes = { type: 'bytes', sessionId: 'sess-2', from: 'ab'.repeat(32), bytes: 'AAEC/w==' };
      const stats = { type: 'stats', sessionId: 'sess-2', pubkey: 'ab'.repeat(32), rttMs: 42, lossRatio: 0.01 };
      target.dispatchParentMessage({ type: 'webrtc.event', event: bytes });
      target.dispatchParentMessage({ type: 'webrtc.event', event: stats });
      target.dispatchMessage({}, { type: 'webrtc.event', event: bytes });
      expect(events).toEqual([bytes, stats]);
      sub.close();
    });
  });

  it('forwards the media command reason both ways on the legacy path and delivers session.ended', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const target = createPreludeTestWindow();
      runPrelude(renderNappletNamespacePrelude({ domains: ['media'] }), target);
      await withGlobalWindow(target, () => {
        target.dispatchParentMessage({ type: 'media.session.create.result', id: 'c', sessionId: 's1', owner: 'napplet' });
        const commands: unknown[] = [];
        mediaOnCommand('s1', (action, value, reason) => commands.push({ action, value, reason }));
        const ended = vi.fn();
        mediaOnEnded('s1', ended);
        mediaSendCommand('s1', 'pause', undefined, 'user');
        expect(target.postedMessages.at(-1)).toEqual({ type: 'media.command', sessionId: 's1', action: 'pause', reason: 'user' });
        target.dispatchParentMessage({ type: 'media.command', sessionId: 's1', action: 'pause', reason: 'focus-lost' });
        expect(commands).toEqual([{ action: 'pause', value: undefined, reason: 'focus-lost' }]);
        target.dispatchParentMessage({ type: 'media.session.ended', sessionId: 's1', reason: 'destroyed' });
        expect(ended).toHaveBeenCalledExactlyOnceWith({ sessionId: 's1', reason: 'destroyed' });
      });
      // The 0.43 SDK still exposes only the positional forms, so both legacy warnings fire once each.
      expect(warning.mock.calls.map(([text]) => String(text).slice(0, 30))).toEqual([
        '[KEHTO-MEDIA-COMMAND-CALLBACK]',
        '[KEHTO-MEDIA-SEND-COMMAND] Dep',
      ]);
    } finally { warning.mockRestore(); }
  });

  it('sends resource.bytesMany as a URL string list', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['resource'] }), target);
    await withGlobalWindow(target, async () => {
      const urls = ['https://example.com/a.png', `blossom:${'e'.repeat(64)}.png?xs=cdn.example.com`];
      const transfer = resourceBytesMany(urls);
      const request = target.postedMessages.at(-1);
      expect(request).toEqual({ type: 'resource.bytesMany', id: request?.id, urls });
      target.dispatchParentMessage({
        type: 'resource.bytesMany.result',
        id: request?.id,
        items: [{ url: urls[0], ok: false, error: 'not-found' }, { url: urls[1], ok: true, blob: btoa('hi'), mime: 'text/plain' }],
      });
      await expect(transfer).resolves.toEqual([
        { url: urls[0], ok: false, error: 'not-found' },
        { url: urls[1], ok: true, blob: new Blob(['hi'], { type: 'text/plain' }), mime: 'text/plain' },
      ]);
    });
  });
});

// kehto/web#518: the published @napplet/nap 0.45 SDK (napplet/web#360) types
// `cvm.discover.result` as a success/error union and requires `availability` /
// `handlers` on the intent results. NAP-CVM #31 @ 28cf1bdb, NAP-INTENT master
// @ 377bf939, NAP-RESOURCE #80 @ ae5b9c64.
describe('published @napplet/nap 0.45 SDK over the injected namespace', () => {
  const lastRequest = (target: PreludeTestWindow, type: string) => target.postedMessages.filter((message) => message.type === type).at(-1);

  it('narrows the cvm.discover.result union: servers on success, error otherwise', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['cvm'] }), target);
    await withGlobalWindow(target, async () => {
      const server = { pubkey: 'ab'.repeat(32), name: 'relatr' };
      const found = cvmDiscover({ search: 'relay', limit: 5 });
      const request = lastRequest(target, 'cvm.discover');
      expect(request).toEqual({ type: 'cvm.discover', id: request?.id, query: { search: 'relay', limit: 5 } });
      target.dispatchParentMessage({ type: 'cvm.discover.result', id: request?.id, servers: [server] });
      await expect(found).resolves.toEqual([server]);

      const none = cvmDiscover();
      target.dispatchParentMessage({ type: 'cvm.discover.result', id: lastRequest(target, 'cvm.discover')?.id, servers: [] });
      await expect(none).resolves.toEqual([]);

      const refused = cvmDiscover();
      target.dispatchParentMessage({ type: 'cvm.discover.result', id: lastRequest(target, 'cvm.discover')?.id, error: 'unsupported kind' });
      await expect(refused).rejects.toThrow('unsupported kind');

      // A success reply without `servers` breaks "On success, the operation's payload is required".
      const bare = cvmDiscover();
      target.dispatchParentMessage({ type: 'cvm.discover.result', id: lastRequest(target, 'cvm.discover')?.id });
      await expect(bare).rejects.toThrow('cvm.discover.result missing servers');
    });
  });

  it('resolves intent availability and handlers, and rejects on error even beside the required field', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['intent'] }), target);
    await withGlobalWindow(target, async () => {
      const availability = { archetype: 'profile', available: true, candidates: [], hasDefault: false };
      const found = intentAvailable('profile');
      const request = lastRequest(target, 'intent.available');
      expect(request).toEqual({ type: 'intent.available', id: request?.id, archetype: 'profile' });
      target.dispatchParentMessage({ type: 'intent.available.result', id: request?.id, availability });
      await expect(found).resolves.toEqual(availability);

      const listed = intentHandlers();
      target.dispatchParentMessage({ type: 'intent.handlers.result', id: lastRequest(target, 'intent.handlers')?.id, handlers: [availability] });
      await expect(listed).resolves.toEqual([availability]);

      const empty = { archetype: 'profile', available: false, candidates: [], hasDefault: false };
      const denied = intentAvailable('profile');
      target.dispatchParentMessage({ type: 'intent.available.result', id: lastRequest(target, 'intent.available')?.id, availability: empty, error: 'intent request denied' });
      await expect(denied).rejects.toThrow('intent request denied');
      const unlisted = intentHandlers();
      target.dispatchParentMessage({ type: 'intent.handlers.result', id: lastRequest(target, 'intent.handlers')?.id, handlers: [], error: 'catalog unavailable' });
      await expect(unlisted).rejects.toThrow('catalog unavailable');
    });
  });

  it('decodes canonical base64 resource bytes into a Blob typed with the classified MIME', async () => {
    const target = createPreludeTestWindow();
    runPrelude(renderNappletNamespacePrelude({ domains: ['resource'] }), target);
    await withGlobalWindow(target, async () => {
      const url = 'data:application/octet-stream;base64,AAEC/w==';
      const fetched = resourceBytes(url);
      const request = lastRequest(target, 'resource.bytes');
      expect(request).toMatchObject({ type: 'resource.bytes', url });
      target.dispatchParentMessage({ type: 'resource.bytes.result', id: request?.id, blob: 'AAEC/w==', mime: 'application/octet-stream' });
      const blob = await fetched;
      expect(blob.type).toBe('application/octet-stream');
      expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([0, 1, 2, 255]);
    });
  });
});

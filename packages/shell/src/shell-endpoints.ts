/**
 * Private, non-Window endpoints of one main-placement bridge. Every endpoint
 * has a fresh runtime session and the same ACL, permissions, service and INC
 * dispatch as a document. Guest input never supplies a window ID.
 *
 * @module
 */
import type { NappletMessage } from '@napplet/core';
import type { Runtime, SessionEntry } from '@kehto/runtime';
import type { BrowserDeps } from './hooks-adapter.js';
import { decideDispatch, MAX_DEFERRED_MESSAGES, REVOCATION_DETAIL } from './nip5d-transport.js';
import type { OriginIdentity } from './origin-registry.js';
import { randomUUID } from './random-uuid.js';
import { resolveEndpointEnvironment } from './shell-init.js';
import type { ShellReadyState } from './shell-ready.js';
import type { NappletRevocationReason, ShellAdapter, ShellEnvironment } from './types.js';

interface Admission {
  readonly provenance: 'wasm' | 'host-peer';
  readonly identity: OriginIdentity;
  readonly required: readonly string[];
  readonly optional: readonly string[];
  readonly ceiling?: readonly string[];
  readonly signal?: AbortSignal;
  readonly onFailure?: (error: Error) => void;
}

interface Connection {
  send(message: NappletMessage): void;
  close(): void;
}

// Bound retained data even if the host defers large binary messages. These
// budgets cover only Kehto's queues, independently of the toolkit's limits.
const MAX_QUEUE_BYTES = 16 * 1024 * 1024;

function retainedBytes(value: unknown, depth = 0, seen = new WeakSet<object>()): number {
  if (depth > 64) return Infinity;
  if (typeof value === 'string') return value.length * 2 + 16;
  if (typeof value !== 'object' || value === null) return 16;
  if (value instanceof ArrayBuffer) return value.byteLength + 16;
  if (ArrayBuffer.isView(value)) return value.buffer.byteLength + 16;
  if (seen.has(value)) return 16;
  seen.add(value);
  let bytes = 32;
  for (const [key, item] of Object.entries(value)) {
    bytes += key.length * 2 + 16 + retainedBytes(item, depth + 1, seen);
    if (bytes > MAX_QUEUE_BYTES) return Infinity;
  }
  return bytes;
}

class EnvelopeQueue {
  private readonly items: NappletMessage[] = [];
  private bytes = 0;

  get length(): number { return this.items.length; }

  push(message: NappletMessage): boolean {
    this.bytes += retainedBytes(message);
    if (this.items.length >= MAX_DEFERRED_MESSAGES || this.bytes > MAX_QUEUE_BYTES) return false;
    this.items.push(message);
    return true;
  }

  drain(consume: (message: NappletMessage) => void): number {
    let count = 0;
    while (this.items.length) {
      consume(this.items.shift()!);
      count++;
    }
    this.bytes = 0;
    return count;
  }

  clear(): void { this.items.length = 0; this.bytes = 0; }
}

function allowed(message: unknown, domains: readonly string[]): message is NappletMessage {
  if (!message || typeof message !== 'object' || Array.isArray(message)
    || !('type' in message) || typeof message.type !== 'string') return false;
  const domain = /^([a-z][a-z0-9-]*)(?:\.[A-Za-z0-9_-]+)+$/.exec(message.type)?.[1];
  return !!domain && domains.includes(domain);
}

// The guest binding transposes URI sugar before sending. Check wire identities
// again at the shell boundary, including when a host supplies its own service.
function normalized(message: NappletMessage): boolean {
  const { topic, request } = message as NappletMessage & { topic?: unknown; request?: Record<string, unknown> };
  switch (message.type) {
    case 'inc.emit':
    case 'inc.subscribe':
    case 'inc.unsubscribe':
      return typeof topic === 'string' && (!topic.startsWith('napplet:') || !/[?#]/.test(topic));
    case 'intent.invoke': {
      const match = typeof request?.convention === 'string'
        && /^napplet:([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/.exec(request.convention);
      return !!match && match[1] === request?.archetype && match[2] === request.action;
    }
    default:
      return true;
  }
}

export class RoutedEndpoint {
  private readonly controller = new AbortController();
  private readonly deferred = new EnvelopeQueue();
  private readonly outgoing = new EnvelopeQueue();
  private readonly registration: SessionEntry;
  private unsubscribe?: () => void;
  private connection?: Connection;
  private environment?: ShellEnvironment;
  private initSent = false;

  constructor(
    readonly windowId: string,
    private readonly registry: EndpointRegistry,
    private readonly runtime: Runtime,
    private readonly request: Admission,
  ) {
    const { provenance, identity } = request;
    runtime.sessionRegistry.register(windowId, {
      pubkey: '', windowId, origin: 'null', type: provenance, ...identity,
      registeredAt: Date.now(), instanceId: randomUUID(), provenance,
    });
    this.registration = runtime.sessionRegistry.getEntryByWindowId(windowId)!;
  }

  get domains(): readonly string[] { return this.environment?.capabilities.domains ?? []; }
  get signal(): AbortSignal { return this.controller.signal; }

  private registered(): boolean {
    return this.runtime.sessionRegistry.getEntryByWindowId(this.windowId) === this.registration;
  }

  async admit(live: ShellEnvironment): Promise<void> {
    const { required, optional, ceiling, signal } = this.request;
    signal?.addEventListener('abort', this.close, { once: true });
    signal?.throwIfAborted();
    const available = live.capabilities.domains.filter((domain) => !ceiling || ceiling.includes(domain));
    const missing = required.filter((domain) => !available.includes(domain));
    if (missing.length) throw new Error(`Required domains unavailable: ${missing.join(', ')}`);
    let domains = [...required, ...optional.filter((domain) => available.includes(domain))];
    const { permissions, aclState } = this.runtime;
    const { dTag, aggregateHash } = this.registration;
    if (aclState.isBlocked('', dTag, aggregateHash)) throw new Error('Blocked napplet');
    if (permissions) {
      // The optional SHELL control plane is descriptive and has no separate
      // interface grant. It is still subject to the manifest and live policy.
      const admission = await permissions.admit(this.windowId, {
        available,
        required: required.filter((domain) => domain !== 'shell'),
        optional: optional.filter((domain) => domain !== 'shell'),
      });
      if (admission.status !== 'admitted') throw new Error(`Napplet admission ${admission.status}`);
      this.signal.throwIfAborted();
      domains = domains.filter((domain) => domain === 'shell' || admission.domains.includes(domain));
      const current = () => permissions.isAdmissionCurrent(this.windowId, admission);
      this.unsubscribe = permissions.subscribeInvalidation(() => {
        if (!current()) this.close();
      });
      if (!current()) throw new Error('Expired napplet admission');
    }
    if (!this.registered() || this.signal.aborted) throw new Error('Retired napplet');
    this.environment = Object.freeze({
      capabilities: Object.freeze({ domains: Object.freeze(domains) }),
      services: Object.freeze(live.services.filter((name) => domains.includes(name))),
    });
    this.registry.state.environments.set(this.windowId, this.environment);
  }

  connect(connection: Connection): void {
    if (this.signal.aborted || !this.registered()) {
      connection.close();
      throw new Error('Napplet retired during startup');
    }
    this.connection = connection;
    this.outgoing.drain((message) => connection.send(message));
    this.signal.throwIfAborted();
  }

  send(message: unknown): boolean {
    if (this.signal.aborted || !this.registered() || !allowed(message, this.domains)) return false;
    try {
      if (this.connection) this.connection.send(message);
      else if (!this.outgoing.push(message)) throw new Error('Napplet startup queue full');
      return true;
    } catch (error) {
      // INC reports failed handoff to both peers. Other responses have no
      // transport failure envelope and need an observable endpoint failure.
      if (!message.type.startsWith('inc.channel.')) this.fail(asError(error));
      return false;
    }
  }

  readonly receive = (message: unknown): void => {
    if (this.signal.aborted || !this.registered() || !allowed(message, this.domains)) return;
    const { hooks } = this.registry;
    try { hooks.onNappletMessage?.(this.windowId, message); } catch { /* Observation only. */ }
    if (message.type === 'shell.ready') {
      if (!this.initSent && this.environment) {
        this.initSent = true;
        this.send({ type: 'shell.init', ...this.environment });
      }
      return;
    }
    if (!normalized(message)) {
      if (message.type === 'intent.invoke' && 'id' in message && typeof message.id === 'string') {
        this.send({ type: 'intent.invoke.result', id: message.id, result: { ok: false, error: 'invalid convention' } });
      }
      return;
    }
    const decision = decideDispatch(hooks, this.windowId, message);
    if (this.signal.aborted || !this.registered()) return;
    if (decision === 'drop') {
      if (message.type === 'inc.channel.emit' || message.type === 'inc.channel.broadcast') {
        this.fail(new Error('Host filter rejected channel traffic'));
      }
      return;
    }
    try {
      if (decision === 'defer' || this.deferred.length) {
        if (!this.deferred.push(message)) this.revoke('deferred-overflow', new Error('Napplet deferred queue full'));
      } else {
        this.runtime.handleMessage(this.windowId, message);
      }
    } catch (error) {
      this.fail(asError(error));
    }
  };

  releaseDeferred(): number {
    if (this.signal.aborted || !this.registered()) return 0;
    return this.deferred.drain((message) => {
      if (this.signal.aborted || !this.registered()) return;
      try { this.runtime.handleMessage(this.windowId, message); } catch (error) { this.fail(asError(error)); }
    });
  }

  readonly close = (): void => this.revoke('host');
  readonly fail = (error: Error): void => this.revoke('endpoint-failed', error);

  revoke(reason: NappletRevocationReason, error?: Error): void {
    if (this.signal.aborted) return;
    this.registry.remove(this.windowId);
    this.unsubscribe?.();
    this.request.signal?.removeEventListener('abort', this.close);
    this.controller.abort();
    this.deferred.clear();
    this.outgoing.clear();
    try { this.connection?.close(); } catch { /* Runtime cleanup still owns the endpoint. */ }
    this.connection = undefined;
    if (this.registered()) {
      try { this.runtime.destroyWindow(this.windowId); } finally {
        if (this.registered()) this.runtime.sessionRegistry.unregister(this.windowId);
      }
    }
    try {
      this.registry.hooks.onNappletRevoked?.({ windowId: this.windowId, reason, detail: REVOCATION_DETAIL[reason] });
    } catch { /* Revocation is final. */ }
    if (error) {
      try { this.request.onFailure?.(error); } catch { /* A diagnostic cannot change the outcome. */ }
    }
  }
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error('Napplet transport failed');
}

/** A per-bridge address space; retired endpoint IDs never fall back to a Window. */
export class EndpointRegistry {
  private readonly endpoints = new Map<string, RoutedEndpoint>();
  private prefix?: string;
  private nextId = 0;
  private destroyed = false;

  constructor(
    readonly hooks: ShellAdapter,
    readonly state: ShellReadyState,
    private readonly frames: BrowserDeps['originRegistry'],
  ) {}

  assertOpen(): void {
    if (this.destroyed) throw new Error('Shell bridge destroyed');
  }

  async admit(runtime: Runtime, request: Admission): Promise<RoutedEndpoint> {
    this.assertOpen();
    request.signal?.throwIfAborted();
    Object.freeze(request.identity.permissionPrincipal);
    const live = resolveEndpointEnvironment(this.hooks, Object.freeze(request.identity), request.ceiling);
    this.assertOpen();
    this.prefix ??= `endpoint:${randomUUID()}:`;
    const windowId = this.prefix + (++this.nextId);
    const binding = new RoutedEndpoint(windowId, this, runtime, request);
    this.endpoints.set(windowId, binding);
    try {
      await binding.admit(live);
      binding.signal.throwIfAborted();
      return binding;
    } catch (error) {
      binding.close();
      throw error;
    }
  }

  get(windowId: string): RoutedEndpoint | undefined { return this.endpoints.get(windowId); }

  remove(windowId: string): void {
    this.endpoints.delete(windowId);
    this.state.environments.delete(windowId);
  }

  postToNapplet(windowId: string, message: unknown): boolean {
    return this.prefix && windowId.startsWith(this.prefix)
      ? this.get(windowId)?.send(message) ?? false
      : this.frames.postToNapplet(windowId, message);
  }

  getNappletTarget(windowId: string) {
    if (!this.prefix || !windowId.startsWith(this.prefix)) return this.frames.getNappletTarget(windowId);
    const binding = this.get(windowId);
    return binding ? { postMessage: (message: unknown) => { binding.send(message); } } : null;
  }

  destroy(): void {
    this.destroyed = true;
    for (const endpoint of this.endpoints.values()) endpoint.close();
  }
}

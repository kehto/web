/**
 * Minimal NIP-01 relay for the e2e harness and the placement benchmark
 * (kehto/web#568, phase 2). It runs on the harness's own HTTP server, so a
 * relay pool in a worker opens real WebSockets without any route mocking.
 *
 * - WebSocket (RFC 6455, text frames only) on `/relay` (any query string, so
 *   `?tier=` URLs count as distinct relays to a pool).
 * - NIP-01: `EVENT` (stored, `OK`, fanned out to live subscriptions), `REQ`
 *   (stored matches, `EOSE`, then live), `CLOSE`.
 * - `GET /relay-control?firehoseHz=N` starts (N > 0) or stops a kind-1
 *   `#t: fire` firehose broadcast to every matching subscription.
 * - `GET /relay-stats` returns `{ firehoseSent, firehoseEvents, events }`.
 * - A probe event (`PROBE_EVENT_ID`) is stored at start for round-trip probes.
 *
 * Test fixture only: no signature checks, no limits.
 */
import { createHash } from 'node:crypto';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** The stored event round-trip probes ask for by id. */
export const PROBE_EVENT_ID = 'f'.repeat(64);

interface Filter { ids?: string[]; kinds?: number[]; authors?: string[]; since?: number; until?: number; limit?: number; [tag: `#${string}`]: string[] | undefined }
interface Event { id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string; sig: string }

function matches(event: Event, filter: Filter): boolean {
  if (filter.ids && !filter.ids.includes(event.id)) return false;
  if (filter.kinds && !filter.kinds.includes(event.kind)) return false;
  if (filter.authors && !filter.authors.includes(event.pubkey)) return false;
  if (filter.since !== undefined && event.created_at < filter.since) return false;
  if (filter.until !== undefined && event.created_at > filter.until) return false;
  for (const [key, values] of Object.entries(filter)) {
    if (!key.startsWith('#') || !Array.isArray(values)) continue;
    const name = key.slice(1);
    if (!event.tags.some((tag) => tag[0] === name && values.includes(tag[1]))) return false;
  }
  return true;
}

function encodeFrame(text: string, opcode = 0x1): Buffer {
  const payload = Buffer.from(text);
  const length = payload.length;
  const header = length < 126 ? Buffer.alloc(2) : length < 65536 ? Buffer.alloc(4) : Buffer.alloc(10);
  header[0] = 0x80 | opcode;
  if (length < 126) header[1] = length;
  else if (length < 65536) { header[1] = 126; header.writeUInt16BE(length, 2); }
  else { header[1] = 127; header.writeBigUInt64BE(BigInt(length), 2); }
  return Buffer.concat([header, payload]);
}

class Connection {
  private buffer = Buffer.alloc(0);
  private fragments: Buffer[] = [];
  readonly subs = new Map<string, Filter[]>();
  constructor(private readonly socket: Duplex, private readonly relay: Relay) {
    socket.on('data', (chunk: Buffer) => this.read(chunk));
    socket.on('close', () => relay.drop(this));
    socket.on('error', () => relay.drop(this));
  }

  send(message: unknown): void {
    if (!this.socket.writable) return;
    this.socket.write(encodeFrame(JSON.stringify(message)));
  }

  private read(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      if (this.buffer.length < 2) return;
      const fin = (this.buffer[0] & 0x80) !== 0;
      const opcode = this.buffer[0] & 0x0f;
      const masked = (this.buffer[1] & 0x80) !== 0;
      let length = this.buffer[1] & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (this.buffer.length < 4) return;
        length = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.buffer.length < 10) return;
        length = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }
      const maskOffset = offset;
      if (masked) offset += 4;
      if (this.buffer.length < offset + length) return;
      const payload = Buffer.from(this.buffer.subarray(offset, offset + length));
      if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= this.buffer[maskOffset + (i % 4)];
      this.buffer = this.buffer.subarray(offset + length);
      if (opcode === 0x8) { this.socket.end(encodeFrame('', 0x8)); return; }
      if (opcode === 0x9) { this.socket.write(Buffer.concat([Buffer.from([0x8a, payload.length]), payload])); continue; }
      if (opcode === 0xa) continue;
      this.fragments.push(payload);
      if (!fin) continue;
      const text = Buffer.concat(this.fragments).toString('utf8');
      this.fragments = [];
      this.relay.handle(this, text);
    }
  }
}

class Relay {
  private readonly connections = new Set<Connection>();
  private readonly events: Event[] = [];
  private firehose: ReturnType<typeof setInterval> | undefined;
  private firehoseSeq = 0;
  firehoseSent = 0;
  firehoseEvents = 0;

  constructor() {
    this.events.push({ id: PROBE_EVENT_ID, pubkey: 'a'.repeat(64), created_at: Math.floor(Date.now() / 1000), kind: 1, tags: [['t', 'probe']], content: 'probe', sig: '0'.repeat(128) });
  }

  accept(connection: Connection): void { this.connections.add(connection); }
  drop(connection: Connection): void { this.connections.delete(connection); }

  handle(connection: Connection, text: string): void {
    let message: unknown;
    try { message = JSON.parse(text); } catch { return; }
    if (!Array.isArray(message)) return;
    const [verb, ...rest] = message as [string, ...unknown[]];
    if (verb === 'REQ') {
      const [subId, ...filters] = rest as [string, ...Filter[]];
      connection.subs.set(subId, filters);
      for (const event of this.events) if (filters.some((f) => matches(event, f))) connection.send(['EVENT', subId, event]);
      connection.send(['EOSE', subId]);
    } else if (verb === 'CLOSE') {
      connection.subs.delete(rest[0] as string);
    } else if (verb === 'EVENT') {
      const event = rest[0] as Event;
      this.events.push(event);
      connection.send(['OK', event.id, true, '']);
      this.broadcast(event);
    }
  }

  private broadcast(event: Event, firehose = false): void {
    for (const connection of this.connections) {
      for (const [subId, filters] of connection.subs) {
        if (!filters.some((f) => matches(event, f))) continue;
        connection.send(['EVENT', subId, event]);
        if (firehose) this.firehoseSent += 1;
      }
    }
  }

  setFirehose(hz: number): void {
    clearInterval(this.firehose);
    this.firehose = undefined;
    if (!(hz > 0)) return;
    this.firehose = setInterval(() => {
      const seq = ++this.firehoseSeq;
      this.firehoseEvents += 1;
      this.broadcast({
        id: seq.toString(16).padStart(64, '0'), pubkey: 'b'.repeat(64), created_at: Math.floor(Date.now() / 1000),
        kind: 1, tags: [['t', 'fire']], content: `fire ${seq}`, sig: '0'.repeat(128),
      }, true);
    }, 1000 / hz);
  }

  stats(): { firehoseSent: number; firehoseEvents: number; events: number } {
    return { firehoseSent: this.firehoseSent, firehoseEvents: this.firehoseEvents, events: this.events.length };
  }

  resetStats(): void { this.firehoseSent = 0; this.firehoseEvents = 0; }
}

/**
 * Attach the relay to an HTTP server: WebSocket upgrades on `/relay`.
 *
 * @param server - The Vite dev or preview server's HTTP server
 * @returns HTTP middleware for `/relay-control` and `/relay-stats`
 */
export function attachRelay(server: Server): (req: IncomingMessage, res: ServerResponse, next: () => void) => void {
  const relay = new Relay();
  server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    const path = (req.url ?? '').split('?')[0];
    if (path !== '/relay') return;
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string') { socket.destroy(); return; }
    const accept = createHash('sha1').update(key + GUID).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    relay.accept(new Connection(socket, relay));
  });
  return (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const json = (value: unknown): void => {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.end(JSON.stringify(value));
    };
    if (url.pathname === '/relay-control') {
      relay.setFirehose(Number(url.searchParams.get('firehoseHz') ?? 0));
      if (url.searchParams.has('reset')) relay.resetStats();
      json(relay.stats());
      return;
    }
    if (url.pathname === '/relay-stats') { json(relay.stats()); return; }
    next();
  };
}

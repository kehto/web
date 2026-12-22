/**
 * Minimal NIP-01 WebSocket relay pool for the placement harness (kehto/web#568,
 * phase 2). The same code runs on the main thread (phase 1: a host service the
 * runtime worker reaches over its link) and in a service worker (phase 2), so
 * the benchmark compares placement, not pool implementations.
 */
import type { NostrEvent, NostrFilter } from '@kehto/shell';
import { createRelayPoolService } from '@kehto/services';

type Item = NostrEvent | 'EOSE';

interface Socket {
  readonly ws: WebSocket;
  readonly queue: string[];
  readonly subs: Map<string, (item: Item) => void>;
  readonly oks: Map<string, (ok: boolean) => void>;
}

/** Relay URL for a filter's tier: filter-specific selection (kind-based). */
export function relayTierFor(base: string, filters: NostrFilter[]): string[] {
  const kinds = filters.flatMap((filter) => filter.kinds ?? []);
  return [`${base}?tier=${kinds.length > 0 && kinds.every((kind) => kind === 1) ? 'notes' : 'other'}`];
}

/** A tiny pool: one socket per URL, one REQ per subscription. */
export function createWsRelayPool() {
  const sockets = new Map<string, Socket>();
  let nextSub = 0;

  function socketFor(url: string): Socket {
    const existing = sockets.get(url);
    if (existing && existing.ws.readyState <= WebSocket.OPEN) return existing;
    const socket: Socket = { ws: new WebSocket(url), queue: [], subs: new Map(), oks: new Map() };
    socket.ws.onopen = () => { for (const frame of socket.queue.splice(0)) socket.ws.send(frame); };
    socket.ws.onmessage = (event) => {
      const message = JSON.parse(String(event.data)) as [string, string, unknown?, unknown?];
      if (message[0] === 'EVENT') socket.subs.get(message[1])?.(message[2] as NostrEvent);
      else if (message[0] === 'EOSE') socket.subs.get(message[1])?.('EOSE');
      else if (message[0] === 'OK') { socket.oks.get(message[1])?.(message[2] === true); socket.oks.delete(message[1]); }
    };
    sockets.set(url, socket);
    return socket;
  }

  function send(socket: Socket, frame: unknown[]): void {
    const text = JSON.stringify(frame);
    if (socket.ws.readyState === WebSocket.OPEN) socket.ws.send(text);
    else socket.queue.push(text);
  }

  return {
    subscribe(urls: readonly string[], filters: NostrFilter[], callback: (item: Item, observed?: string[]) => void) {
      const subId = `s${++nextSub}`;
      let pending = urls.length;
      const opened = urls.map((url) => {
        const socket = socketFor(url);
        socket.subs.set(subId, (item) => {
          if (item !== 'EOSE') callback(item, [url]);
          else if (--pending === 0) callback('EOSE');
        });
        send(socket, ['REQ', subId, ...filters]);
        return socket;
      });
      return {
        unsubscribe() {
          for (const socket of opened) {
            if (!socket.subs.delete(subId)) continue;
            send(socket, ['CLOSE', subId]);
          }
        },
      };
    },
    publish(urls: readonly string[], event: NostrEvent): Promise<void> {
      return Promise.all(urls.map((url) => new Promise<void>((resolve, reject) => {
        const socket = socketFor(url);
        socket.oks.set(event.id, (ok) => (ok ? resolve() : reject(new Error('relay rejected event'))));
        send(socket, ['EVENT', event]);
      }))).then(() => undefined);
    },
  };
}

/** The relay service both arms run: `createRelayPoolService` over the pool above. */
export function createHarnessRelayService(relayUrl: string) {
  const pool = createWsRelayPool();
  return createRelayPoolService({
    subscribe: (filters, callback, relayUrls) => pool.subscribe(relayUrls ?? relayTierFor(relayUrl, filters), filters, callback),
    publish: (event) => pool.publish([relayUrl], event),
    publishToRelays: (relayUrls, event) => pool.publish(relayUrls, event),
    selectRelayTier: (filters) => relayTierFor(relayUrl, filters),
    isAvailable: () => true,
  });
}

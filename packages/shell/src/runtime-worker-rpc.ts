/**
 * Worker side of the link's call channel (kehto/web#568): calls to APIs that
 * only exist on the main thread, streams such as relay subscriptions, and
 * one-way notifications.
 *
 * A failed or timed-out call rejects with the host's message. Callers report it
 * as their domain's own error, never as a policy denial.
 *
 * @module
 */

import type { HostToWorker, WorkerToHost } from './runtime-link.js';

interface PendingCall {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout> | undefined;
  readonly windowId?: string;
}

interface OpenStream {
  readonly onItem: (item: unknown) => void;
  readonly onEnd: (error?: string) => void;
  readonly windowId?: string;
}

/** The worker's call client. */
export interface WorkerRpc {
  call(method: string, args: unknown[], windowId?: string): Promise<unknown>;
  notify(method: string, args: unknown[]): void;
  stream(method: string, args: unknown[], onItem: (item: unknown) => void, onEnd: (error?: string) => void, windowId?: string): () => void;
  /** Reject every call and end every stream tied to a revoked window. */
  cancelWindow(windowId: string): void;
  /** Apply an `rpc-result`, `stream-item` or `stream-end`. Returns false for any other message. */
  receive(message: HostToWorker): boolean;
}

/**
 * Create the call client over a link sender.
 *
 * @param post - Sends one message to the frame host
 * @param timeoutMs - Reads the per-call timeout; 0 disables it
 * @returns The client
 * @example
 * ```ts
 * const rpc = createWorkerRpc((m) => self.postMessage(m), () => 60_000);
 * const ok = await rpc.call('crypto.verifyEvent', [event]);
 * ```
 */
export function createWorkerRpc(post: (message: WorkerToHost) => void, timeoutMs: () => number): WorkerRpc {
  let nextId = 0;
  const calls = new Map<number, PendingCall>();
  const streams = new Map<number, OpenStream>();

  function settle(id: number): PendingCall | undefined {
    const pending = calls.get(id);
    if (!pending) return undefined;
    calls.delete(id);
    if (pending.timer !== undefined) clearTimeout(pending.timer);
    return pending;
  }

  return {
    call(method, args, windowId) {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const limit = timeoutMs();
        const timer = limit > 0
          ? setTimeout(() => {
            if (!settle(id)) return;
            post({ t: 'rpc-cancel', id });
            reject(new Error(`${method} timed out after ${limit} ms`));
          }, limit)
          : undefined;
        calls.set(id, { resolve, reject, timer, ...(windowId === undefined ? {} : { windowId }) });
        post({ t: 'rpc', id, method, args, ...(windowId === undefined ? {} : { windowId }) });
      });
    },

    notify(method, args) {
      post({ t: 'notify', method, args });
    },

    stream(method, args, onItem, onEnd, windowId) {
      const id = ++nextId;
      streams.set(id, { onItem, onEnd, ...(windowId === undefined ? {} : { windowId }) });
      post({ t: 'stream-open', id, method, args, ...(windowId === undefined ? {} : { windowId }) });
      return () => {
        if (!streams.delete(id)) return;
        post({ t: 'stream-close', id });
      };
    },

    cancelWindow(windowId) {
      for (const [id, pending] of calls) {
        if (pending.windowId !== windowId) continue;
        settle(id);
        post({ t: 'rpc-cancel', id });
        pending.reject(new Error('napplet revoked'));
      }
      for (const [id, stream] of streams) {
        if (stream.windowId !== windowId) continue;
        streams.delete(id);
        post({ t: 'stream-close', id });
      }
    },

    receive(message) {
      if (message.t === 'rpc-result') {
        const pending = settle(message.id);
        if (pending) {
          if (message.ok) pending.resolve(message.value);
          else pending.reject(new Error(message.error ?? 'host call failed'));
        }
        return true;
      }
      if (message.t === 'stream-item') {
        streams.get(message.id)?.onItem(message.item);
        return true;
      }
      if (message.t === 'stream-end') {
        const stream = streams.get(message.id);
        streams.delete(message.id);
        stream?.onEnd(message.error);
        return true;
      }
      return false;
    },
  };
}

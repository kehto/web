/**
 * Main-thread side of services in their own workers (kehto/web#568, phase 2).
 *
 * Validates `servicePlacement`, starts one dedicated worker per worker-placed
 * service, and makes the `MessageChannel` that becomes that service's ordered
 * link to the runtime worker. The main thread keeps each service worker's
 * control link for host calls, media ports, stats and failure reports. It
 * never sees the service's requests or replies.
 *
 * @module
 */

import type { PlacedServiceLink, RuntimeWorkerPolicy, ServicePlacement } from './runtime-link.js';
import type { HostToService, ServiceToHost } from './runtime-service-link.js';
import type { RuntimeWorkerHandle } from './runtime-worker-host.js';
import type { ShellAdapter } from './types.js';

/** How to start one worker-placed service, under `experimental.serviceWorkers[name]`. */
export interface ServiceWorkerOptions {
  /** ES module the default service worker imports; it exports `setupServiceWorker(context)`. */
  readonly module?: string;
  /** Worker script URL. Defaults to `@kehto/shell`'s `service-worker.js` next to this module. */
  readonly url?: string | URL;
  /** Start the worker yourself, for a bundled worker that calls `startServiceWorker`. Wins over `url`. */
  readonly createWorker?: () => RuntimeWorkerHandle;
}

/** Time one service worker spent handling its link. */
export interface ServiceWorkerStats {
  readonly busyMs: number;
  readonly messages: number;
  readonly uptimeMs: number;
}

/** A worker-placed service that failed. Its relay operations end with `relay service unavailable`. */
export interface ServiceWorkerFailure {
  readonly name: string;
  readonly detail: string;
}

/** The started service workers. */
export interface ServiceWorkerHosts {
  /** One link end per service, transferred to the runtime worker in `init`. */
  readonly links: readonly PlacedServiceLink[];
  has(name: string): boolean;
  attachMediaPort(service: string, name: string, port: MessagePort): void;
  stats(): Promise<Record<string, ServiceWorkerStats>>;
  terminate(): void;
}

/**
 * The names `servicePlacement` puts in their own worker. Fails closed on any
 * placement this bridge can't honour.
 *
 * @param hooks - The host adapter
 * @param placement - `experimental.servicePlacement`
 * @param workers - `experimental.serviceWorkers`
 * @param runtimeInWorker - Whether `runtimePlacement` is `'worker'`
 * @returns Worker-placed service names
 * @example
 * ```ts
 * workerPlacedServices(hooks, { relay: 'worker' }, { relay: { module: '/relay.js' } }, true); // ['relay']
 * ```
 */
export function workerPlacedServices(
  hooks: ShellAdapter,
  placement: Readonly<Record<string, ServicePlacement>> | undefined,
  workers: Readonly<Record<string, ServiceWorkerOptions>> | undefined,
  runtimeInWorker: boolean,
): string[] {
  const names: string[] = [];
  for (const [name, where] of Object.entries(placement ?? {})) {
    if (where !== 'runtime' && where !== 'worker') {
      throw new Error(`[KEHTO_SERVICE_PLACEMENT_INVALID] servicePlacement.${name} must be 'runtime' or 'worker', got ${String(where)}.`);
    }
    if (where === 'runtime') continue;
    if (!runtimeInWorker) {
      throw new Error(`[KEHTO_SERVICE_PLACEMENT_REQUIRES_WORKER] servicePlacement.${name} is 'worker', which needs runtimePlacement 'worker': the forwarding service runs in the runtime worker.`);
    }
    const worker = workers?.[name];
    if (!worker || (!worker.module && !worker.url && !worker.createWorker)) {
      throw new Error(`[KEHTO_SERVICE_WORKER_MODULE_MISSING] servicePlacement.${name} is 'worker' but serviceWorkers.${name} names no module, url or createWorker.`);
    }
    if (hooks.services && Object.hasOwn(hooks.services, name)) {
      throw new Error(`[KEHTO_SERVICE_PLACEMENT_CONFLICT] ShellAdapter.services.${name} is a main-thread service, but servicePlacement.${name} is 'worker'. Supply it from serviceWorkers.${name} only.`);
    }
    names.push(name);
  }
  return names;
}

function startWorker(options: ServiceWorkerOptions): RuntimeWorkerHandle {
  if (options.createWorker) return options.createWorker();
  if (options.url) return new Worker(options.url, { type: 'module' });
  return new Worker(new URL('./service-worker.js', import.meta.url), { type: 'module' });
}

/**
 * Start each worker-placed service.
 *
 * @param names - From {@link workerPlacedServices}
 * @param workers - `experimental.serviceWorkers`
 * @param policy - The effective timing policy
 * @param hostFunctions - Functions a service module may call with `callHost`
 * @param onFailed - Called once per service whose worker failed
 * @returns The started workers
 * @example
 * ```ts
 * const hosts = startServiceWorkers(['relay'], workers, policy, {}, (f) => console.warn(f));
 * ```
 */
export function startServiceWorkers(
  names: readonly string[],
  workers: Readonly<Record<string, ServiceWorkerOptions>> | undefined,
  policy: RuntimeWorkerPolicy,
  hostFunctions: Readonly<Record<string, (...args: unknown[]) => unknown>> | undefined,
  onFailed: (failure: ServiceWorkerFailure) => void,
): ServiceWorkerHosts {
  const started = new Map<string, { worker: RuntimeWorkerHandle; post: (message: HostToService, transfer?: Transferable[]) => void }>();
  const failed = new Set<string>();
  const statsWaiters = new Map<number, { name: string; resolve: (stats: ServiceWorkerStats) => void }>();
  let nextStats = 0;
  const links: PlacedServiceLink[] = [];

  for (const name of names) {
    const options = (workers ?? {})[name] as ServiceWorkerOptions;
    const worker = startWorker(options);
    const post = (message: HostToService, transfer?: Transferable[]): void => {
      if (!failed.has(name)) worker.postMessage(message, transfer ?? []);
    };
    const fail = (detail: string): void => {
      if (failed.has(name)) return;
      failed.add(name);
      onFailed({ name, detail });
    };
    const answer = async (id: number, method: string, args: unknown[]): Promise<void> => {
      try {
        const fn = method.startsWith('host:') ? hostFunctions?.[method.slice(5)] : undefined;
        if (typeof fn !== 'function') throw new Error(`no host function ${method.slice(5)}`);
        post({ t: 'rpc-result', id, ok: true, value: await fn(...args) });
      } catch (error) {
        post({ t: 'rpc-result', id, ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    };
    worker.addEventListener('message', (event: MessageEvent) => {
      const message = event.data as ServiceToHost;
      if (message.t === 'rpc') void answer(message.id, message.method, message.args);
      else if (message.t === 'notify') {
        try { hostFunctions?.[message.method.slice(5)]?.(...message.args); } catch { /* a notification has no caller */ }
      } else if (message.t === 'stats-result') {
        statsWaiters.get(message.id)?.resolve(message);
        statsWaiters.delete(message.id);
      } else if (message.t === 'fatal') fail(`${message.code}: ${message.detail}`);
    });
    worker.addEventListener('error', (event: Event) => fail((event as ErrorEvent).message ?? 'service worker error'));
    (worker as { start?: () => void }).start?.();
    const channel = new MessageChannel();
    post({ t: 'init', name, ...(options.module ? { module: options.module } : {}), policy, link: channel.port2 }, [channel.port2]);
    started.set(name, { worker, post });
    links.push({ name, port: channel.port1 });
  }

  return {
    links,
    has: (name) => started.has(name),
    attachMediaPort(service, name, port) {
      const entry = started.get(service);
      if (!entry) throw new Error(`[KEHTO_MEDIA_PORT_TARGET] ${service} is not a worker-placed service; use 'runtime' or a name servicePlacement puts in 'worker'.`);
      entry.post({ t: 'media-port', name, port }, [port]);
    },
    stats() {
      const pending = Array.from(started).filter(([name]) => !failed.has(name)).map(([name, entry]) =>
        new Promise<[string, ServiceWorkerStats]>((resolve) => {
          const id = ++nextStats;
          statsWaiters.set(id, { name, resolve: (stats) => resolve([name, stats]) });
          entry.post({ t: 'stats', id });
        }));
      return Promise.all(pending).then((entries) => Object.fromEntries(entries));
    },
    terminate() {
      for (const [name, entry] of started) {
        failed.add(name);
        entry.worker.terminate();
      }
      for (const waiter of statsWaiters.values()) waiter.resolve({ busyMs: 0, messages: 0, uptimeMs: 0 });
      statsWaiters.clear();
    },
  };
}

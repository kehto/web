/**
 * Relay service in its own worker (kehto/web#568, phase 2): the harness's
 * relay pool, with its WebSockets, lives here instead of on the main thread.
 */
import { dedicatedWorkerScope, startServiceWorker } from '@kehto/shell';
import { createHarnessRelayService } from './ws-relay-pool.js';

const relayUrl = new URL('/relay', self.location.href).href.replace(/^http/, 'ws');
startServiceWorker(dedicatedWorkerScope(), () => ({ service: createHarnessRelayService(relayUrl) }));

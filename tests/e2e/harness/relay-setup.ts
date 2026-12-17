/**
 * Runtime worker setup module that runs the harness relay service inside the
 * runtime worker (kehto/web#568: `servicePlacement` `'runtime'` with a
 * worker-native service). Built as its own entry, served at `/relay-setup.js`.
 */
import { createHarnessRelayService } from './ws-relay-pool.js';

export function setupRuntimeWorker() {
  const relayUrl = new URL('/relay', self.location.href).href.replace(/^http/, 'ws');
  return { services: { relay: createHarnessRelayService(relayUrl) } };
}

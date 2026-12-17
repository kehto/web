/**
 * Runtime worker entry (kehto/web#568). `@kehto/shell` ships this file as
 * `dist/runtime-worker.js`, and a bridge in worker placement starts it with
 * `new Worker(new URL('./runtime-worker.js', import.meta.url), { type: 'module' })`
 * unless the host passes its own URL.
 *
 * @module
 */

import { startRuntimeWorker } from './runtime-worker-core.js';
import type { LinkEndpoint } from './runtime-link.js';

/** The dedicated worker's global scope is the worker end of the link. */
const scope: LinkEndpoint = {
  postMessage: (message, transfer) => self.postMessage(message, { transfer: transfer ?? [] }),
  addEventListener: (type, listener) => self.addEventListener(type, listener as EventListener),
  removeEventListener: (type, listener) => self.removeEventListener(type, listener as EventListener),
};
startRuntimeWorker(scope);

/**
 * Service worker entry (kehto/web#568, phase 2). `@kehto/shell` ships this
 * file as `dist/service-worker.js`. A bridge whose `servicePlacement` puts a
 * service in `'worker'` starts it with
 * `new Worker(new URL('./service-worker.js', import.meta.url), { type: 'module' })`
 * unless the host passes its own URL or `createWorker`. It imports the module
 * named in `serviceWorkers[name].module`.
 *
 * @module
 */

import { dedicatedWorkerScope, startServiceWorker } from './service-worker-core.js';

startServiceWorker(dedicatedWorkerScope());

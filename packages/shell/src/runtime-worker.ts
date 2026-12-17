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

startRuntimeWorker(globalThis as unknown as LinkEndpoint);

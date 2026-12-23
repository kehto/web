/**
 * A FLOW processor must receive its descriptor from the authenticated shell.
 * A mock service cannot manufacture trusted openings, replies or credits. Use
 * the runtime controller in tests and install the fixture processor explicitly.
 */
import type { MockDomainEntry, NapSpecRef } from '../core/types.js';

/**
 * The draft checked for this entry and the example clock.
 * @example
 * ```ts
 * FLOW_SPEC_REF.pr === 170;
 * ```
 */
export const FLOW_SPEC_REF: NapSpecRef = {
  nap: 'NAP-FLOW',
  status: 'draft',
  source: 'pr',
  pr: 170,
  sha: '6a8139cd7962',
  path: 'naps/NAP-FLOW.md',
};

/**
 * The two-credit offer from the draft's luminance example.
 * @example
 * ```ts
 * const handle = flow.open(windowId, MOCK_FLOW_OFFER, observer);
 * handle?.pull(20, 1, null);
 * ```
 */
export const MOCK_FLOW_OFFER = Object.freeze({ format: 'example.luminance', ticksPerSecond: 25, capacity: 2 });

/**
 * Register provenance without granting a processor to every test document.
 * @example
 * ```ts
 * FLOW_MOCK_ENTRY.kind === 'runtime-owned';
 * ```
 */
export const FLOW_MOCK_ENTRY: MockDomainEntry = {
  domain: 'flow',
  kind: 'runtime-owned',
  spec: FLOW_SPEC_REF,
  note: 'Opt in with createFlowService() on an authenticated session. MOCK_FLOW_OFFER supplies the example clock and credits.',
};

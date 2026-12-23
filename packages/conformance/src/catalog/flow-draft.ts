import type { DomainCoverage } from '../model.js';

// NAP-FLOW #170 explicitly calls out this unresolved conflict with NIP-5D.
// Keep binary traffic separate from the released JSON probe inventory.
export const FLOW_DRAFT_DOMAIN = 'flow';
export const FLOW_WIRE_GAP = 'NAP-FLOW #170 requires the binary Web payloads proposed by #166. NIP-5D specifies JSON wire objects. The experimental binding has dedicated offline tests and receives no JSON conformance pass.';

const outbound = ['flow.close', 'flow.pull.result', 'flow.signal'];
const inbound = ['flow.cancel', 'flow.closed', 'flow.opened', 'flow.pull', 'flow.signal'];

/** Record the precise missing package contracts for an opt-in target. */
export function flowDraftCoverage(): DomainCoverage {
  return {
    domain: FLOW_DRAFT_DOMAIN, advertised: true, tested: false, authority: 'nap-flow', authorityClass: 'nap-spec',
    operations: outbound.map(type => ({
      type, direction: 'napplet->runtime', sources: ['spec'], coverage: 'spec-gap', status: 'spec-gap',
      cases: [], note: FLOW_WIRE_GAP,
    })),
    drift: [...outbound.map(type => type + ' (napplet -> runtime)'), ...inbound.map(type => type + ' (runtime -> napplet)')],
  };
}

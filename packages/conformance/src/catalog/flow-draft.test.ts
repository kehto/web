import { join } from 'node:path';
import { expect, it } from 'vitest';
import { AUTHORITY } from '../authority.js';
import { DOMAINS_SCENARIO } from '../scenarios/domains.js';
import { flowDraftCoverage } from './flow-draft.js';
import { readPackageFields } from './nap-type-fields.js';

it('matches every draft FLOW envelope to the pinned standalone Web types', () => {
  expect(AUTHORITY['nap-flow']?.pr).toBe(170);
  expect(AUTHORITY['web-transfer']?.pr).toBe(166);
  const fields = readPackageFields(join(process.cwd(), 'packages/runtime/src/flow/upstream/types.ts'), 'flow');
  expect(fields).toEqual({
    'flow.opened': { fields: { flowId: 'required', format: 'required', ticksPerSecond: 'required', capacity: 'required' } },
    'flow.pull': { fields: { flowId: 'required', id: 'required', start: 'required', length: 'required', payload: 'required' } },
    'flow.pull.result': { fields: { flowId: 'required', id: 'required', payload: 'optional', error: 'optional' } },
    'flow.cancel': { fields: { flowId: 'required', pullId: 'required', reason: 'required' } },
    'flow.signal': { fields: { flowId: 'required', payload: 'required' } },
    'flow.close': { fields: { flowId: 'required' } },
    'flow.closed': { fields: { flowId: 'required', reason: 'required' } },
  });
  const result = flowDraftCoverage();
  expect([...new Set(result.drift.map(row => row.split(' ')[0]))].sort()).toEqual(Object.keys(fields).sort());
  expect(result.operations.map(row => row.type)).toEqual(['flow.close', 'flow.pull.result', 'flow.signal']);
  expect(result.operations.every(row => row.status === 'spec-gap')).toBe(true);
  expect(result.tested).toBe(false);
});

it('reports the wire gap and missing declarations without obscuring unrelated failures', () => {
  const evaluate = (id: string, selected: string[]) => DOMAINS_SCENARIO.checks
    .find(check => check.id === 'catalog/' + id)?.evaluate({ selected, runs: {} });
  expect(evaluate('advertised-domain-covered', ['flow'])?.status).toBe('spec-gap');
  expect(evaluate('capability-truthfulness', ['flow'])?.status).toBe('spec-gap');
  expect(evaluate('package-drift', ['flow'])?.status).toBe('fail');
  expect(evaluate('package-field-drift', ['flow'])?.status).toBe('fail');
  expect(evaluate('advertised-domain-covered', ['flow', 'unsupported'])?.status).toBe('fail');
});

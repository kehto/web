import { expect, it } from 'vitest';
import { createMockNapEnvironment, findMockDomain } from '../registry.js';
import { FLOW_MOCK_ENTRY, MOCK_FLOW_OFFER } from './flow.js';

it('provides the draft clock without claiming an authenticated processor by default', () => {
  expect(findMockDomain('flow')).toBe(FLOW_MOCK_ENTRY);
  expect(MOCK_FLOW_OFFER).toEqual({ format: 'example.luminance', ticksPerSecond: 25, capacity: 2 });
  expect(Object.isFrozen(MOCK_FLOW_OFFER)).toBe(true);
  const environment = createMockNapEnvironment();
  expect(environment.domains).not.toContain('flow');
  expect(environment.services).not.toHaveProperty('flow');
});

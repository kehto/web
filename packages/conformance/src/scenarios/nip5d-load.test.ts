import { describe, expect, it } from 'vitest';
import { NIP5D_LOAD_SCENARIO } from './nip5d-load.js';

describe('nip5d/frame-policy', () => {
  const check = NIP5D_LOAD_SCENARIO.checks.find(({ id }) => id === 'nip5d/frame-policy')!;
  const protectedFrame = { evidence: { framePolicyBeforeCreation: true } };
  const unprotected = { evidence: { framePolicyBeforeCreation: false } };
  const unknown = { evidence: {} };

  it('requires evidence from both the broad and narrow grant probes', () => {
    expect(check.evaluate({ all: protectedFrame, narrow: protectedFrame }).status).toBe('pass');
    expect(check.evaluate({ all: protectedFrame, narrow: unknown }).status).toBe('skip');
    expect(check.evaluate({ all: unknown, narrow: unprotected }).status).toBe('fail');
    expect(check.evaluate({ all: unprotected, narrow: protectedFrame }).status).toBe('fail');
  });
});

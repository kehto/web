import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('matches the pinned napplet/web factory, payload inspector, types and license offline', () => {
  expect(() => execFileSync(process.execPath, ['scripts/sync-flow-prelude.mjs', '--check'], { stdio: 'pipe' })).not.toThrow();
});

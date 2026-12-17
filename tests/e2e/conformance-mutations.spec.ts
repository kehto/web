/**
 * kehto/web#187: prove the conformance checks are not decorative.
 *
 * Each named mutation in @kehto/conformance/src/mutations.ts breaks one
 * property of the real first-party target. The run must then fail exactly the
 * mutation's stable check ids plus the target's known findings: a mutation that
 * breaks unrelated checks, or one that changes nothing, fails this spec.
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { KNOWN_KEHTO_FINDINGS } from './helpers/conformance-findings.js';

const CLI_MODULE = pathToFileURL(join(process.cwd(), 'packages/conformance/dist/cli.js')).href;
const BUNDLE = pathToFileURL(join(process.cwd(), 'packages/conformance/dist/browser/conformance.js'));

interface MutationResult {
  readonly expect: readonly string[];
  readonly applied: number;
  readonly failing: readonly string[];
  readonly passing: number;
}

async function runMutation(page: Page, url: string, name: string): Promise<MutationResult> {
  await page.goto(url);
  await page.waitForFunction(() => Boolean((window as unknown as Record<string, unknown>).__kehtoConformance));
  return page.evaluate(async (mutation) => {
    type Api = { runKehtoMutation(name: string, options: object): Promise<{ run: { checks: { id: string; status: string; severity: string }[] }; expect: string[]; applied: number }> };
    const api = (window as unknown as { __kehtoConformance: Api }).__kehtoConformance;
    const { run, expect: expected, applied } = await api.runKehtoMutation(mutation, { profile: 'minimal' });
    const failing = [...new Set(run.checks.filter((check) => check.status === 'fail' && check.severity === 'error').map((check) => check.id))].sort();
    return { expect: expected, applied, failing, passing: run.checks.filter((check) => check.status === 'pass').length };
  }, name);
}

const MUTATION_NAMES = [
  'inject-window-nostr',
  'expose-native-rtc',
  'wait-after-hello-fault',
  'accept-forged-source',
  'omit-granted-shell',
  'duplicate-shell-init',
  'gate-on-shell-ready',
  'advertise-uncovered-domain',
  'drop-correlation-id',
  'inc-dtag-identity',
  'retain-state-after-destroy',
  'advertise-disabled-backend',
  'supports-depends-on-init',
  'init-invents-domain',
];

test.describe('conformance mutation self-tests (kehto/web#187)', () => {
  test.describe.configure({ timeout: 120_000 });
  let server: { url: string; close(): Promise<void> };
  let names: string[] = [];

  test.beforeAll(async () => {
    const cli = (await import(CLI_MODULE)) as { startHarnessServer(bundle: URL): Promise<{ url: string; close(): Promise<void> }> };
    server = await cli.startHarnessServer(BUNDLE);
  });
  test.afterAll(async () => { await server?.close(); });

  test('the registry lists every mutation this spec runs', async ({ page }) => {
    await page.goto(server.url);
    await page.waitForFunction(() => Boolean((window as unknown as Record<string, unknown>).__kehtoConformance));
    names = await page.evaluate(() => (window as unknown as { __kehtoConformance: { MUTATIONS: { name: string }[] } }).__kehtoConformance.MUTATIONS.map((mutation) => mutation.name));
    expect(names).toEqual(MUTATION_NAMES);
  });

  test('the startup gamepad snapshot cannot finish a delayed Firewall subscription', async ({ page }) => {
    // The binding subscribes on injection. Hold just the probe's second send
    // so the collector can deliver its report ahead of that port message.
    await page.addInitScript(() => {
      const post = MessagePort.prototype.postMessage;
      let subscriptions = 0;
      MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown, transfer = []) {
        if ((message as { type?: string } | null)?.type === 'gamepad.subscribe' && ++subscriptions === 2
          && document.querySelector('meta[content="Reference probe: firewall-gamepad"]')) {
          setTimeout(() => Reflect.apply(post, this, [message, transfer]), 45);
          return;
        }
        Reflect.apply(post, this, [message, transfer]);
      };
    });
    await page.goto(server.url);
    const evidence = await page.evaluate(async () => {
      type Api = typeof import('../../packages/conformance/src/browser.js');
      const api = (window as unknown as { __kehtoConformance: Api }).__kehtoConformance;
      const run = await api.runKehtoConformance({ profile: 'full', domains: ['gamepad'] });
      return run.checks.filter((check) => check.id === 'catalog/firewall-denial').map((check) => ({
        variant: check.variant,
        status: check.status,
        snapshots: run.transcript
          .filter((entry) => entry.variant === check.variant && entry.endpoint.startsWith('fw-')
            && entry.tap === 'host' && entry.direction === 'runtime->napplet')
          .map((entry) => entry.envelope),
      }));
    });
    expect(evidence.map((row) => row.variant)).toEqual(['full/shell-present', 'full/shell-absent']);
    for (const row of evidence) {
      expect(row.status).toBe('pass');
      expect(row.snapshots).toContainEqual(expect.objectContaining({ type: 'gamepad.state', available: true }));
      expect(row.snapshots).toContainEqual(expect.objectContaining({
        type: 'gamepad.state', available: false, reason: 'blocked', focused: false, pads: [],
      }));
    }
  });

  for (const name of MUTATION_NAMES) {
    test(`${name} fails only its intended checks`, async ({ page }) => {
      const result = await runMutation(page, server.url, name);
      expect(result.applied, `${name} never applied`).toBeGreaterThan(0);
      expect(result.failing).toEqual([...new Set([...result.expect, ...KNOWN_KEHTO_FINDINGS.minimal])].sort());
      expect(result.passing, 'unrelated checks still pass').toBeGreaterThan(10);
    });
  }
});


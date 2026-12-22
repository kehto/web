/**
 * Runtime placement (kehto/web#568, phase 1): the same NIP-5D and NAP-INC
 * behaviour in both placements, in real Chromium, through the harness's
 * placement host. NIP-5D: nostr-protocol/nips#2303 at c56ab13d. NAP-INC:
 * napplet/naps 005a70f.
 */
import { expect, test, type Page } from '@playwright/test';

type Api = Window['__placement__'];

async function open(page: Page, placement: 'main' | 'worker'): Promise<void> {
  await page.goto(`/placement.html?placement=${placement}&observe=1`);
  await expect(page.locator('#status')).toHaveText(`ready:${placement}`);
}

const call = <T>(page: Page, fn: (api: Api, arg: never) => T | Promise<T>, arg?: unknown) =>
  page.evaluate(([source, value]) => {
    const run = new Function('api', 'arg', `return (${source})(api, arg)`) as (api: Api, arg: unknown) => unknown;
    return run(window.__placement__, value);
  }, [fn.toString(), arg] as const) as Promise<T>;

for (const placement of ['main', 'worker'] as const) {
  test.describe(`runtime placement: ${placement}`, () => {
    test('binds the hello port and routes NAP-INC both ways', async ({ page }) => {
      await open(page, placement);
      const id = await call<string>(page, (api) => api.loadFixture('nap-inc'));
      const frame = page.frameLocator(`#${id}`);
      await expect(frame.locator('#nap-status')).toHaveText('ready');
      await expect.poll(() => call(page, (api) => api.envelopes().map((e) => `${e.dir}:${e.type}`)))
        .toEqual(expect.arrayContaining(['in:inc.subscribe', 'out:inc.subscribe.result']));
      await frame.locator('#nap-inc-emit-btn').click();
      await expect.poll(() => call(page, (api) => api.envelopes().some((e) => e.dir === 'in' && e.type === 'inc.emit'))).toBe(true);
      expect(await call(page, (api) => api.revocations())).toEqual([]);
    });

    test('streams INC between napplets and survives a host revoke of one peer', async ({ page }) => {
      await open(page, placement);
      const ids = await call<string[]>(page, (api) => api.loadBench(1, { rateHz: 50, payloadBytes: 16, warmupMs: 300, durationMs: 400 }));
      const bench = page.waitForEvent('console', { predicate: (m) => m.text().startsWith('KEHTO_BENCH') });
      const result = JSON.parse((await bench).text().slice('KEHTO_BENCH '.length)) as { sent: number; received: number };
      expect(result.sent).toBeGreaterThan(5);
      expect(result.received).toBe(result.sent);
      await call(page, (api, id: string) => api.revoke(id), ids[0]);
      await expect.poll(() => call(page, (api) => api.revocations())).toEqual([{ windowId: ids[0], reason: 'host' }]);
    });

    test('revokes a napplet whose frame loads a second document', async ({ page }) => {
      await open(page, placement);
      const id = await call<string>(page, (api) => api.loadFixture('nap-inc'));
      await expect(page.frameLocator(`#${id}`).locator('#nap-status')).toHaveText('ready');
      await page.evaluate((frameId) => {
        const frame = document.getElementById(frameId) as HTMLIFrameElement;
        frame.srcdoc = '<p>replaced</p>';
      }, id);
      await expect.poll(() => call(page, (api) => api.revocations())).toEqual([{ windowId: id, reason: 'second-load' }]);
      await expect(page.locator(`#${id}`)).toHaveCount(0);
    });
  });
}

test('worker placement moves napplet traffic off the main thread', async ({ page }) => {
  await open(page, 'worker');
  await call(page, (api) => api.loadBench(2, { rateHz: 50, payloadBytes: 16, warmupMs: 300, durationMs: 300 }));
  await page.waitForEvent('console', { predicate: (m) => m.text().startsWith('KEHTO_BENCH') });
  const stats = await call<{ messages: number } | null>(page, (api) => api.workerStats());
  expect(stats?.messages).toBeGreaterThan(20);
});

// Phase 2 (kehto/web#568): services in their own workers. NAP-RELAY
// napplet/naps#2 @ 9f30b35: subscribe → events → EOSE → close, through a local
// NIP-01 relay on the harness server.
const PROBE_ID = 'f'.repeat(64);

async function openRelay(page: Page, placement: 'main' | 'worker', relay: 'main' | 'runtime' | 'worker'): Promise<void> {
  await page.goto(`/placement.html?placement=${placement}&relay=${relay}`);
  await expect(page.locator('#status')).toHaveText(`ready:${placement}`);
}

async function relayCheck(page: Page): Promise<{ events: number; hints: string[] }> {
  const line = page.waitForEvent('console', { predicate: (m) => m.text().startsWith('KEHTO_RELAY_CHECK') });
  await call(page, (api, probeId: string) => api.loadRelayBench(1, { mode: 'check', probeId, probeHz: 1, warmupMs: 0, durationMs: 0 }), PROBE_ID);
  return JSON.parse((await line).text().slice('KEHTO_RELAY_CHECK '.length)) as { events: number; hints: string[] };
}

const relayArms = [
  ['main', 'main'],
  ['worker', 'main'],
  ['worker', 'runtime'],
  ['worker', 'worker'],
] as const;

for (const [placement, relay] of relayArms) {
  test(`relay service (runtime ${placement}, relay ${relay}) answers subscribe and reports its relay tier`, async ({ page }) => {
    await openRelay(page, placement, relay);
    const result = await relayCheck(page);
    expect(result.events).toBe(1);
    // selectRelayTier is filter-specific: kind 1 goes to the `notes` tier. Phase 1's
    // main-thread pool, read from a worker runtime, falls back to the host's
    // default tier (`selectRelayTier([])` → `other`); phase 2 removes that limit.
    const tier = placement === 'worker' && relay === 'main' ? 'other' : 'notes';
    expect(result.hints).toEqual([expect.stringMatching(new RegExp(`/relay\\?tier=${tier}$`))]);
    expect(await call(page, (api) => api.revocations())).toEqual([]);
  });
}

test('a worker-placed relay service handles its link off the main thread', async ({ page }) => {
  await openRelay(page, 'worker', 'worker');
  await relayCheck(page);
  const stats = await call<Record<string, { messages: number }>>(page, (api) => api.serviceStats());
  expect(stats.relay?.messages).toBeGreaterThan(0);
});

test('audio blocks go napplet → runtime worker → AudioWorklet', async ({ page }) => {
  await page.goto('/placement.html?placement=worker&observe=1&audio=1');
  await expect(page.locator('#status')).toHaveText('ready:worker');
  await call(page, (api) => api.loadAudioSource(16));
  await expect.poll(() => call<number[]>(page, (api) => api.audioCounts()).then((counts) => Math.max(0, ...counts)), { timeout: 10_000 }).toBe(16);
});

test('attachMediaPort fails closed in main placement', async ({ page }) => {
  await open(page, 'main');
  const error = await page.evaluate(() => {
    try {
      window.__placement__.attachMediaPort();
      return null;
    } catch (failure) {
      return (failure as Error).message;
    }
  }).catch((failure: Error) => failure.message);
  expect(error).toContain('KEHTO_MEDIA_PORT_REQUIRES_WORKER');
});

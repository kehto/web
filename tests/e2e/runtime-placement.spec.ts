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

/**
 * NIP-5D port-bound identity in a real sandboxed iframe
 * (nostr-protocol/nips#2303 @ c56ab13d).
 *
 * The vulnerability: a Window survives same-frame navigation, so a napplet
 * could replace itself with unverified content that inherited its identity
 * and grants. The shell now binds identity to the napplet.hello port and
 * revokes + removes the frame on any evidence the verified document changed.
 */
import { test, expect, type Page } from '@playwright/test';
import { aclBeforeEach, waitForNappletReady } from './helpers/index.js';

test.describe.configure({ mode: 'serial' });

async function loadReadyNapplet(page: Page): Promise<string> {
  await aclBeforeEach(page);
  const windowId = await page.evaluate(() => window.__loadNapplet__('nap-storage'));
  await waitForNappletReady(page, windowId);
  await expect(page.frameLocator(`#${windowId}`).locator('#nap-status')).toContainText('value:fixture-v1');
  return windowId;
}

async function nappletFrame(page: Page, windowId: string) {
  const handle = await page.locator(`#${windowId}`).elementHandle();
  const frame = await handle?.contentFrame();
  if (!frame) throw new Error(`missing frame ${windowId}`);
  return frame;
}

async function expectRevoked(page: Page, windowId: string, reasons: readonly string[]): Promise<void> {
  await page.waitForFunction(
    (wid) => window.__getRevocations__().some((entry) => entry.windowId === wid),
    windowId,
    { timeout: 10_000 },
  );
  const revocation = await page.evaluate(
    (wid) => window.__getRevocations__().find((entry) => entry.windowId === wid),
    windowId,
  );
  expect(reasons).toContain(revocation?.reason);
  await expect(page.locator(`#${windowId}`)).toHaveCount(0);
  expect(await page.evaluate((wid) => window.__nappletReady__(wid), windowId)).toBe(false);
}

test('binds the napplet over its hello port without window-level NAP traffic', async ({ page }) => {
  const windowId = await loadReadyNapplet(page);
  const windowLevel = await page.evaluate(() => window.__TEST_MESSAGES__.map((message) => message.raw));
  // The tap only sees window-level messages: NAP envelopes never travel there.
  expect(JSON.stringify(windowLevel)).not.toContain('storage.');
  expect(await page.evaluate(() => window.__getRevocations__())).toEqual([]);
  expect(await page.evaluate((wid) => window.__getNapMessage__(wid, 'storage.get') !== null, windowId)).toBe(true);
});

test('revokes and removes a napplet that navigates its own frame', async ({ page }) => {
  const windowId = await loadReadyNapplet(page);
  const frame = await nappletFrame(page, windowId);
  // Same-frame navigation to unverified content keeps the Window but not the port.
  await frame.evaluate(() => {
    location.href = 'data:text/html,<script>parent.postMessage({type:"storage.get",id:"stolen",key:"nap-storage-key"},"*")</script>';
  }).catch(() => undefined);
  await expectRevoked(page, windowId, ['second-load', 'port-closed', 'window-message', 'second-hello']);
});

test('revokes a napplet that posts a NAP envelope at window level', async ({ page }) => {
  const windowId = await loadReadyNapplet(page);
  const frame = await nappletFrame(page, windowId);
  await frame.evaluate(() => parent.postMessage({ type: 'storage.get', id: 'forged', key: 'nap-storage-key' }, '*'));
  await expectRevoked(page, windowId, ['window-message']);
});

test('refuses to create a frame without a valid head policy', async ({ page }) => {
  await aclBeforeEach(page);
  await page.evaluate(() => {
    document.head.querySelector('meta[http-equiv="Content-Security-Policy"]')?.remove();
    const bodyPolicy = document.createElement('meta');
    bodyPolicy.httpEquiv = 'Content-Security-Policy';
    bodyPolicy.content = "frame-src 'none'";
    document.body.append(bodyPolicy);
    const duplicate = bodyPolicy.cloneNode() as HTMLMetaElement;
    duplicate.content = "frame-src 'self'; frame-src 'none'";
    document.head.append(duplicate);
  });
  await expect(page.evaluate(() => window.__loadNapplet__('nap-storage'))).rejects.toThrow(/frame-src lock/);
  await expect(page.locator('iframe')).toHaveCount(0);
});

test('enforces a fresh policy even when a parsed meta was edited in place', async ({ page }) => {
  await page.route('/', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace("frame-src 'none'", "frame-src 'self'");
    await route.fulfill({ response, body });
  });
  await aclBeforeEach(page);
  await page.evaluate(() => {
    const meta = document.head.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')!;
    if (meta.content !== "frame-src 'self'") throw new Error('Expected the weaker policy');
    // A browser can ignore changes made after parsing.
    meta.content = "frame-src 'none'";
  });
  const id = await page.evaluate(() => window.__loadNapplet__('nap-storage'));
  await waitForNappletReady(page, id);
  await expect(page.locator('head > meta[http-equiv="Content-Security-Policy"]')).toHaveCount(2);
  const target = new URL('/edited-meta-navigation', page.url()).href;
  const outcome = Promise.race([
    page.waitForRequest(target).then(() => 'requested'),
    page.evaluate(() => new Promise<string>((resolve) => {
      document.addEventListener('securitypolicyviolation', (event) => {
        if (event.effectiveDirective === 'frame-src') resolve(event.blockedURI);
      });
    })),
  ]);
  const frame = await nappletFrame(page, id);
  await frame.evaluate((url) => { location.href = url; }, target);
  expect(await outcome).toBe(target);
});

for (const timing of ['before', 'after'] as const) {
  test(`host CSP stops a network navigation ${timing} first load`, async ({ page }) => {
    await aclBeforeEach(page);
    const target = new URL('/blocked-navigation', page.url()).href;
    const requested: string[] = [];
    await page.route(target, async (route) => {
      requested.push(route.request().url());
      await route.fulfill({ body: 'unexpected navigation' });
    });
    const violation = page.evaluate(() => new Promise<string>((resolve) => {
      document.addEventListener('securitypolicyviolation', (event) => {
        if (event.effectiveDirective === 'frame-src') resolve(event.blockedURI);
      });
    }));
    if (timing === 'before') {
      await page.route('**/napplets/nap-storage/index.html', async (route) => {
        const response = await route.fetch();
        const body = (await response.text()).replace('</script>', `</script><script>location.href=${JSON.stringify(target)}</script>`);
        await route.fulfill({ response, body });
      });
    }
    const id = await page.evaluate(() => window.__loadNapplet__('nap-storage'));
    if (timing === 'after') {
      await waitForNappletReady(page, id);
      const frame = await nappletFrame(page, id);
      await frame.waitForLoadState('load');
      await frame.evaluate((url) => { location.href = url; }, target);
    }
    expect(await violation).toBe(target);
    expect(requested).toEqual([]);
  });
}

test('a WebRTC lockdown fault stops parsing and tears down the unbound frame', async ({ page }) => {
  await aclBeforeEach(page);
  const executed: string[] = [];
  page.on('console', (message) => { if (message.text() === 'authored script ran') executed.push(message.text()); });
  await page.route('**/napplets/nap-storage/index.html', async (route) => {
    const response = await route.fetch();
    // Model an engine with an immutable RTC property before the real bootstrap runs.
    const fault = '<script>Object.defineProperty(window, "RTCImmutable", { value: class {} })</script>';
    const body = (await response.text())
      .replace('</script>', '</script><script>console.log("authored script ran")</script>')
      .replace('<script data-kehto-nip5d-injection>', fault + '<script data-kehto-nip5d-injection>');
    await route.fulfill({ response, body });
  });
  const id = await page.evaluate(() => window.__loadNapplet__('nap-storage'));
  await expectRevoked(page, id, ['invalid-hello']);
  expect(executed).toEqual([]);
  expect(await page.evaluate(() => typeof RTCPeerConnection)).toBe('function');
});

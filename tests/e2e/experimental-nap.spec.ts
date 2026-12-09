import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Frame, type Page } from '@playwright/test';
import { startPajaServer, type PajaServer } from '../../packages/paja/dist/index.js';
import { createPermissionRules, serializePermissionRules } from '../../packages/firewall/dist/index.js';

// Experimental x- NAP (`x-echo` fixture) hosted without changing any kehto
// package. Kehto spec-gap policy: x- domains, x-<domain>:<action> capabilities
// and the host-facing unconfigured state are not in napplet/naps (master 43cb3a4).

const fixtureDir = fileURLToPath(new URL('../fixtures/experimental-nap', import.meta.url));
type Napplet = Window & { napplet?: Record<string, Record<string, (...args: unknown[]) => unknown>> };

// Runs inside the napplet frame: say() racing a short deadline, so a silent
// ACL/firewall drop (no invented envelope) shows up as 'timeout'.
async function say(frame: Frame, text: string): Promise<string> {
  return frame.evaluate((input) => {
    const echo = (window as Napplet).napplet?.['x-echo'];
    if (!echo) return Promise.resolve('missing');
    return Promise.race([
      (echo.say(input) as Promise<string>).then((value) => `ok:${value}`, (error: Error & { code?: string }) => `error:${error.code}`),
      new Promise<string>((done) => setTimeout(() => done('timeout'), 1_500)),
    ]);
  }, text);
}

async function listenHeard(frame: Frame): Promise<void> {
  await frame.evaluate(() => {
    const w = window as Napplet & { heard?: string[] };
    w.heard = [];
    w.napplet?.['x-echo'].onHeard((text: unknown) => w.heard!.push(String(text)));
  });
}

async function heard(frame: Frame): Promise<string[]> {
  return frame.evaluate(() => (window as Window & { heard?: string[] }).heard ?? []);
}

test.describe('x-echo in Paja', () => {
  let target: ReturnType<typeof createServer>;
  let targetUrl: string;
  const servers: PajaServer[] = [];

  test.beforeAll(async () => {
    target = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' });
      // NIP-5D: the injected prelude owns the port handshake; a window-level
      // envelope from the napplet would revoke it.
      response.end('<!doctype html><body><p>echo probe</p></body>');
    });
    await new Promise<void>((done) => target.listen(0, '127.0.0.1', done));
    const address = target.address();
    if (!address || typeof address === 'string') throw new Error('target did not bind');
    targetUrl = `http://127.0.0.1:${address.port}`;
  });

  test.afterAll(async () => {
    for (const server of servers) await server.close();
    await new Promise<void>((done, fail) => target.close((error) => error ? fail(error) : done()));
  });

  async function paja(config: Record<string, unknown>): Promise<PajaServer> {
    const dir = mkdtempSync(join(tmpdir(), 'paja-x-echo-e2e-'));
    const path = join(dir, 'paja.config.json');
    writeFileSync(path, JSON.stringify(config), 'utf8');
    const server = await startPajaServer({ options: { targetUrl, port: 0, configPath: path } });
    servers.push(server);
    return server;
  }

  async function open(page: Page, server: PajaServer): Promise<Frame> {
    await page.goto(server.url);
    await expect(page.frameLocator('#napplet-frame').locator('body')).toContainText('echo probe');
    const frame = await (await page.locator('#napplet-frame').elementHandle())?.contentFrame();
    if (!frame) throw new Error('Paja napplet frame missing');
    return frame;
  }

  test('advertises, configures, round-trips, pushes, denies by ACL and rejects a shadowing module', async ({ page }) => {
    const server = await paja({ extensions: [join(fixtureDir, 'x-echo.js'), join(fixtureDir, 'shadow-llm.js')] });
    const frame = await open(page, server);
    const toggle = page.locator('#interface-toggles [data-interface-domain="x-echo"]');
    await expect(toggle).toHaveAttribute('data-state', 'unconfigured');
    await expect(toggle).toHaveText(/^⚠ x-echo$/);
    await expect(page.locator('#message-log [data-message-type="paja.extension.loaded"]')).toHaveCount(1);
    await expect(page.locator('#simulation-status')).toContainText('x-echo:unconfigured');
    expect(await frame.evaluate(() => {
      const n = (window as Napplet).napplet!;
      return { supports: (n.shell.supports as (d: string) => boolean)('x-echo'), say: typeof n['x-echo'].say, llm: typeof n.llm?.generate };
    })).toEqual({ supports: true, say: 'function', llm: 'function' });

    // Collision: the shadowing module is refused; the built-in llm binding survives.
    await expect(page.locator('[data-extension-failure="shadow-llm.js"]')).toContainText('reserved NAP domain');
    await expect(page.locator('#message-log [data-message-type="paja.extension.error"]')).toHaveCount(1);

    expect(await say(frame, 'early')).toBe('error:not-configured');
    await page.locator('#paja-extension-x-echo-prefix').fill('echo>');
    await page.locator('#paja-extension-x-echo-save').click();
    await expect(toggle).toHaveAttribute('data-state', 'supported');
    await expect(toggle).toHaveText('x-echo');
    await expect(page.locator('#simulation-status')).toContainText('x-echo:supported');
    await expect(page.locator('#message-log [data-message-type="paja.extension.configured"]')).toHaveCount(1);

    await listenHeard(frame);
    expect(await say(frame, 'hi')).toBe('ok:echo>hi');
    await expect.poll(() => heard(frame)).toEqual(['echo>hi']);

    const sendAcl = page.locator('#acl-controls [data-acl-capability="x-echo:send"]');
    await sendAcl.click();
    await expect(sendAcl).toHaveAttribute('data-enabled', 'false');
    expect(await say(frame, 'denied')).toBe('timeout');
    await sendAcl.click();
    expect(await say(frame, 'again')).toBe('ok:echo>again');
  });

  test('withholds x-echo from a denied target environment', async ({ page }) => {
    const denied = await paja({ extensions: [{ module: join(fixtureDir, 'x-echo.js'), settings: { prefix: 'p' }, deniedDTags: ['dev-target'] }] });
    const deniedFrame = await open(page, denied);
    expect(await deniedFrame.evaluate(() => {
      const n = (window as Napplet).napplet!;
      return { present: 'x-echo' in n, supports: (n.shell.supports as (d: string) => boolean)('x-echo') };
    })).toEqual({ present: false, supports: false });
    expect(await say(deniedFrame, 'hi')).toBe('missing');
  });

  test('a Paja Firewall rule denying x-echo keeps it from answering', async ({ page }) => {
    // Paja's scoped permission runtime approves an x- domain as an interface
    // grant on that domain; a stored default rule of deny refuses it.
    const rules = serializePermissionRules(createPermissionRules({ default: 'allow', domains: { 'x-echo': 'deny' } }));
    await page.addInitScript((value) => window.localStorage.setItem('kehto:paja:firewall-rules:v1', value), rules);
    const server = await paja({ extensions: [{ module: join(fixtureDir, 'x-echo.js'), settings: { prefix: 'p' } }] });
    const frame = await open(page, server);
    expect(['missing', 'timeout']).toContain(await say(frame, 'hi'));
  });

  test('disables the interface from its toggle', async ({ page }) => {
    const server = await paja({ extensions: [{ module: join(fixtureDir, 'x-echo.js'), settings: { prefix: 'p' } }] });
    await open(page, server);
    const toggle = page.locator('#interface-toggles [data-interface-domain="x-echo"]');
    await toggle.click();
    await expect(toggle).toHaveAttribute('data-state', 'disabled');
    await expect(page.locator('#simulation-status')).toContainText('x-echo:off');
    await expect(page.frameLocator('#napplet-frame').locator('body')).toContainText('echo probe');
    await expect.poll(async () => {
      const frame = await (await page.locator('#napplet-frame').elementHandle())?.contentFrame();
      return frame?.evaluate(() => 'x-echo' in ((window as Napplet).napplet ?? {}));
    }).toBe(false);
  });
});

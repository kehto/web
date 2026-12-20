// Bundle local checkouts in memory. Serving the signed fixture requires no relay or installed wallet.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import { build } from 'vite';

const [, , checkout, screenshot] = process.argv;
if (!checkout) throw new Error('Pass the napplet/wasm checkout containing a built examples/snake');
const root = fileURLToPath(new URL('.', import.meta.url));
const sample = resolve(checkout, 'examples/snake/dist');
const template = JSON.parse(await readFile(resolve(sample, 'manifest.json'), 'utf8'));
const manifest = finalizeEvent({
  ...template,
  tags: [...template.tags.filter(([key]) => key !== 'url'), ['url', 'https://example.invalid/snake.wasm']],
}, generateSecretKey());
const bundle = await build({
  configFile: false, root, publicDir: false, logLevel: 'error',
  resolve: { alias: { '@napplet/wasm': resolve(checkout, 'src/index.js') } },
  build: { target: 'esnext', write: false },
});
const files = new Map(bundle.output.map((output) => [
  '/' + output.fileName, output.type === 'asset' ? output.source : output.code,
]));
files.set('/app.wasm', await readFile(resolve(sample, 'app.wasm')));
files.set('/manifest.json', JSON.stringify(manifest));
files.set('/inc-manifest.json', JSON.stringify(finalizeEvent({
  ...template, tags: [...manifest.tags, ['O', 'inc']],
}, generateSecretKey())));

const server = createServer(({ url }, response) => {
  const path = url === '/' ? '/index.html' : url;
  if (!files.has(path)) return response.writeHead(404).end();
  const types = { js: 'text/javascript', html: 'text/html', wasm: 'application/wasm', json: 'application/json' };
  response.writeHead(200, { 'Content-Type': types[path.split('.').pop()] }).end(files.get(path));
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    headless: true, args: ['--mute-audio', '--disable-gpu'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 780 } });
  const errors = [];
  page.on('pageerror', (error) => { errors.push(error.message); console.error(error); });
  await page.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(origin);
  await page.waitForFunction(() => window.demo?.requests.has('theme.get'));
  assert.equal(await page.locator('iframe').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.demo.domains), ['storage', 'theme']);
  assert.deepEqual(await page.evaluate(() => Array.from(window.demo.requests.keys()).sort()), ['storage.get', 'theme.get']);
  assert.equal(await page.evaluate(() => window.demo.rejected.length), 3);
  const surface = page.locator('canvas');
  await page.waitForFunction(() => document.querySelector('canvas button')?.textContent === 'Start');
  await page.waitForFunction(() => {
    const pixel = document.querySelector('canvas').getContext('2d').getImageData(0, 0, 1, 1).data;
    return pixel[0] === 16 && pixel[1] === 25 && pixel[2] === 23 && pixel[3] === 255;
  });
  const ready = await surface.screenshot();
  if (screenshot) await page.screenshot({ path: screenshot, fullPage: true });
  await surface.focus();
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.querySelector('canvas button')?.textContent === 'Pause');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.querySelector('canvas button')?.textContent === 'Resume');
  const paused = await surface.screenshot();
  assert.ok(!ready.equals(paused), 'Guest drawing changed after keyboard input');
  await page.evaluate(() => window.demo.changeTheme());
  await page.waitForFunction(() => {
    const pixel = document.querySelector('canvas').getContext('2d').getImageData(0, 0, 1, 1).data;
    return pixel[0] === 239 && pixel[1] === 244 && pixel[2] === 235 && pixel[3] === 255;
  });
  await page.evaluate(() => window.demo.checkInc());
  assert.equal(await page.evaluate(() => window.demo.close()), 0);
  assert.equal(await page.locator('canvas button').count(), 0);
  assert.deepEqual(errors, []);
  console.log('Verified signature, bytes, required and optional contracts, guest requests, input, theme push, mixed INC fanout, channel isolation and cleanup.');
} finally {
  await browser?.close();
  server.close();
}

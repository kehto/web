/**
 * Napplet-registered Trusted Types policies under the realm locks. The locked napplet CSP admits only
 * `trusted-types default`, so a native `createPolicy('svelte-trusted-html')` throws and a Svelte 5 napplet crashes
 * before it mounts. The prelude replaces `createPolicy` with a pinned stand-in whose policies return plain strings,
 * so every sink still goes through Kehto's `default` policy (sink batteries: shell-csp.spec.ts and
 * shell-resource-hints.spec.ts). See docs/compatibility.md, `NIP5D_TRUSTED_TYPES_REQUIRED`.
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { prepareNappletSrcdoc } from '../../packages/shell/dist/index.js';

const svelteBundle = readFileSync(
  fileURLToPath(new URL('../fixtures/napplets/svelte-trusted-types/dist/napplet.js', import.meta.url)),
  'utf8',
);

const server = createServer((_request, response) => {
  response.setHeader('Content-Type', 'text/html');
  response.end('<!doctype html><html><body></body></html>');
});
let origin: string;

test.beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Trusted Types test server did not bind');
  origin = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

type Locks = { nestedContextLock?: boolean; resourceHintLock?: boolean };

async function mount(page: Page, html: string, experimental?: Locks): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(origin);
  const srcdoc = prepareNappletSrcdoc(html, { domains: ['shell'], experimental });
  await page.evaluate((documentHtml) => {
    const iframe = document.createElement('iframe');
    iframe.sandbox.value = 'allow-scripts';
    iframe.srcdoc = documentHtml;
    document.body.appendChild(iframe);
  }, srcdoc);
  return pageErrors;
}

// Collected in the napplet realm before the module runs: an uncaught module-evaluation error never reaches the
// top-level page's `pageerror` from an opaque sandboxed frame in every engine.
const errorProbe = `<script>
  window.__errors = [];
  addEventListener('error', (event) => window.__errors.push(String(event.message || event.error)));
  addEventListener('unhandledrejection', (event) => window.__errors.push(String(event.reason)));
</script>`;

const svelteNapplet = `<!doctype html><html><head>${errorProbe}</head><body><div id="app"></div>
<script type="module">${svelteBundle.replaceAll('</script', '<\\/script')}</script></body></html>`;

for (const [name, experimental] of [
  ['nested-context lock', { nestedContextLock: true }],
  ['resource-hint lock', { resourceHintLock: true }],
  ['both locks', { nestedContextLock: true, resourceHintLock: true }],
] as const) {
  test(`a Svelte 5 napplet mounts under the ${name} with no page error`, async ({ page }) => {
    // The bundle must still carry Svelte's own policy registration, or this test proves nothing.
    expect(svelteBundle).toContain('createPolicy("svelte-trusted-html"');
    const pageErrors = await mount(page, svelteNapplet, experimental);
    const frame = page.frameLocator('iframe');
    await expect(frame.locator('#svelte-root h1')).toHaveText('Svelte 0');
    await expect(frame.locator('#html-block')).toHaveText('rendered through {@html}');
    await frame.locator('#increment').click();
    await expect(frame.locator('#svelte-root h1')).toHaveText('Svelte 1');
    const realm = await frame.locator('body').evaluate(() => ({
      errors: (window as Window & { __errors?: string[] }).__errors,
      csp: document.head.firstElementChild?.getAttribute('content') ?? '',
    }));
    expect(realm.errors).toEqual([]);
    expect(pageErrors).toEqual([]);
    // The CSP directive is unchanged: only `default` is admitted.
    expect(realm.csp).toContain("require-trusted-types-for 'script'; trusted-types default");
    expect(realm.csp).not.toContain('svelte-trusted-html');
  });
}

test('without a lock the napplet keeps the native createPolicy (no Trusted Types, no stand-in)', async ({ page }) => {
  await mount(page, `<!doctype html><html><head></head><body><pre id="result">pending</pre><script>
    const policy = trustedTypes.createPolicy('app', { createHTML: (s) => s });
    document.getElementById('result').textContent = JSON.stringify({
      trusted: trustedTypes.isHTML(policy.createHTML('<p>x</p>')),
      native: /\\[native code\\]/.test(Function.prototype.toString.call(trustedTypes.createPolicy)),
    });
  </script></body></html>`);
  const output = page.frameLocator('iframe').locator('#result');
  await expect(output).not.toHaveText('pending');
  expect(JSON.parse(await output.innerText())).toEqual({ trusted: true, native: true });
});

const recovery = `<!doctype html><html><head></head><body><pre id="result">pending</pre><script>
  (() => {
    const out = {};
    const Factory = Object.getPrototypeOf(trustedTypes);
    const isNative = (fn) => typeof fn === 'function' && /\\[native code\\]/.test(Function.prototype.toString.call(fn));
    // Under the locked CSP a native createPolicy throws for every free name, so its output cannot tell it apart from
    // the stand-in; look for the native function itself (the lock-off test proves this detector sees it).
    const leaks = (fn) => isNative(fn) && fn.name === 'createPolicy';
    const record = (name, fn) => { try { out[name] = fn(); } catch (e) { out[name] = 'threw: ' + e.name; } };
    const captured = [];
    // Patch the call primitives first: a stand-in that forwarded to the native through them would leak it here.
    const realCall = Function.prototype.call, realApply = Function.prototype.apply, realReflectApply = Reflect.apply;
    try { Function.prototype.call = function (...args) { captured.push(this); return realReflectApply(realCall, this, args); }; } catch {}
    try { Function.prototype.apply = function (...args) { captured.push(this); return realReflectApply(realApply, this, args); }; } catch {}
    try { Reflect.apply = (fn, self, args) => { captured.push(fn); return realReflectApply(fn, self, args); }; } catch {}
    try { trustedTypes.createPolicy('patched-primitives', { createHTML: (s) => s }).createHTML('x'); } catch {}
    try { trustedTypes.createPolicy('default', { createHTML: (s) => s }); } catch {}
    Function.prototype.call = realCall; Function.prototype.apply = realApply; Reflect.apply = realReflectApply;
    out.primitives = captured.some(leaks);
    record('deleteOwn', () => { delete trustedTypes.createPolicy; return leaks(trustedTypes.createPolicy); });
    record('deleteProto', () => { delete Factory.createPolicy; return leaks(trustedTypes.createPolicy); });
    record('reassign', () => { trustedTypes.createPolicy = null; return leaks(trustedTypes.createPolicy); });
    record('reassignProto', () => { Factory.createPolicy = null; return leaks(Factory.createPolicy); });
    record('defineProperty', () => { Object.defineProperty(Factory, 'createPolicy', { value: null }); return 'redefined'; });
    record('protoWalk', () => {
      for (let o = trustedTypes; o; o = Object.getPrototypeOf(o)) {
        const d = Object.getOwnPropertyDescriptor(o, 'createPolicy');
        if (d && (leaks(d.value) || leaks(d.get) || leaks(d.set))) return true;
      }
      return false;
    });
    record('constructorProto', () => leaks(TrustedTypePolicyFactory.prototype.createPolicy));
    record('descriptors', () => [trustedTypes, Factory].map((o) => {
      const d = Object.getOwnPropertyDescriptor(o, 'createPolicy');
      return d ? [d.writable, d.configurable] : null;
    }));
    record('standIn', () => {
      const p = trustedTypes.createPolicy('app', { createHTML: (s) => s + '!', createScriptURL: () => null });
      let missing = 'none';
      try { p.createScript('1'); } catch (e) { missing = e.name; }
      return { name: p.name, html: p.createHTML('<p>'), scriptURL: p.createScriptURL('x'), missing, frozen: Object.isFrozen(p),
        trusted: trustedTypes.isHTML(p.createHTML('<p>')) };
    });
    record('defaultTaken', () => { trustedTypes.createPolicy('default', { createHTML: (s) => s }); return 'registered'; });
    document.getElementById('result').textContent = JSON.stringify(out);
  })();
</script></body></html>`;

test('napplet code cannot recover the native createPolicy (delete, reassignment, prototype walk)', async ({ page }) => {
  await mount(page, recovery, { nestedContextLock: true });
  const output = page.frameLocator('iframe').locator('#result');
  await expect(output).not.toHaveText('pending');
  expect(JSON.parse(await output.innerText())).toEqual({
    primitives: false,
    deleteOwn: false,
    deleteProto: false,
    reassign: false,
    reassignProto: false,
    defineProperty: 'threw: TypeError',
    protoWalk: false,
    constructorProto: false,
    descriptors: [[false, false], [false, false]],
    standIn: { name: 'app', html: '<p>!', scriptURL: '', missing: 'TypeError', frozen: true, trusted: false },
    defaultTaken: 'threw: TypeError',
  });
});

import { test, expect, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import type { NappletCspOptions } from '../../packages/shell/dist/index.js';
import { prepareFixtureSrcdoc } from './helpers/realm-lock-fixture.js';

const server = createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Content-Type', request.url === '/data' ? 'text/plain' : 'text/html');
  response.end(request.url === '/data' ? 'granted' : '<!doctype html><html><body></body></html>');
});
let origin: string;

test.beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('CSP test server did not bind');
  origin = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

const probe = `<body><pre id="result">pending</pre><script>
  (async () => {
    const result = {
      shell: typeof window.napplet?.shell?.ready,
      first: document.head.firstElementChild?.getAttribute('http-equiv'),
      wasm: false, stringEval: false, network: false, worker: false, rtc: false,
    };
    try {
      await WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
      result.wasm = true;
    } catch {}
    try {
      const pc = new RTCPeerConnection();
      pc.createDataChannel('probe');
      pc.close();
      result.rtc = true;
    } catch {}
    try { result.stringEval = Function('return true')(); } catch {}
    try { result.network = (await fetch('https://network.example/data')).ok; } catch {}
    const url = URL.createObjectURL(new Blob(['postMessage(true)'], { type: 'text/javascript' }));
    result.worker = await new Promise((resolve) => {
      try {
        const worker = new Worker(url);
        worker.onmessage = () => { worker.terminate(); resolve(true); };
        worker.onerror = () => { worker.terminate(); resolve(false); };
      } catch { resolve(false); }
    });
    URL.revokeObjectURL(url);
    document.getElementById('result').textContent = JSON.stringify(result);
  })();
</script></body>`;

async function mount(page: Page, html: string, csp?: NappletCspOptions, experimental?: { nestedContextLock?: boolean }): Promise<void> {
  await page.goto(origin);
  const srcdoc = prepareFixtureSrcdoc(html.replaceAll('https://network.example', origin), { domains: ['shell'], csp }, experimental);
  await page.evaluate((documentHtml) => {
    const iframe = document.createElement('iframe');
    iframe.sandbox.value = 'allow-scripts';
    iframe.srcdoc = documentHtml;
    document.body.appendChild(iframe);
  }, srcdoc);
}

async function result(page: Page): Promise<Record<string, unknown>> {
  const output = page.frameLocator('iframe').locator('#result');
  await expect(output).not.toHaveText('pending');
  return JSON.parse(await output.innerText()) as Record<string, unknown>;
}

test('public shell package enforces the default policy in a real opaque iframe', async ({ page }) => {
  await mount(page, `<!doctype html><html><head></head>${probe}</html>`);
  expect(await result(page)).toEqual({
    shell: 'function', first: 'Content-Security-Policy',
    wasm: true, stringEval: false, network: false, worker: false, rtc: false,
  });

});

test('neuters direct WebRTC egress in the napplet realm (no CSP directive covers it)', async ({ page }) => {
  // napplet/evil finding #1: RTCPeerConnection data channels bypass connect-src.
  // The injected prelude removes the constructor, so the napplet realm cannot
  // open one directly; NAP-WEBRTC still works because it runs in the shell realm.
  await mount(page, `<!doctype html><html><head></head>${probe}</html>`);
  const probed = await result(page);
  expect(probed.rtc).toBe(false);
  expect(probed.shell).toBe('function');
  const rtc = await page.frameLocator('iframe').locator('body').evaluate(() => {
    const realm = window as unknown as Record<string, unknown>;
    return {
      remaining: Object.getOwnPropertyNames(window)
        .filter((name) => /^(?:webkit|moz)?RTC/.test(name) && realm[name] !== undefined),
      dataChannel: typeof realm.RTCDataChannel,
      sessionDescription: typeof realm.RTCSessionDescription,
      iceCandidate: typeof realm.RTCIceCandidate,
    };
  });
  expect(rtc).toEqual({
    remaining: [], dataChannel: 'undefined', sessionDescription: 'undefined', iceCandidate: 'undefined',
  });
});

const frameBattery = `<body><pre id="result">pending</pre><div id="h"></div><div id="ce" contenteditable></div><svg id="svg"></svg><style id="st"></style><script>
  (() => {
    const out = {};
    const live = () => { const a = document.querySelectorAll('iframe,frame,object,embed,portal,fencedframe'); let n = 0; for (const e of a) { try { if (e.contentWindow) n++; } catch {} } for (const e of a) e.remove(); return n; };
    const t = (name, fn) => { try { fn(); out[name] = live() ? 'FRAME' : 'blocked'; } catch (e) { out[name] = live() ? 'FRAME-despite-throw' : 'blocked'; } };
    const h = document.getElementById('h');
    t('createElement', () => h.append(document.createElement('iframe')));
    t('createElementUpper', () => h.append(document.createElement('IFRAME')));
    t('createElementNS', () => h.append(document.createElementNS('http://www.w3.org/1999/xhtml', 'iframe')));
    t('innerHTML', () => { h.innerHTML = '<iframe></iframe>'; });
    t('innerHTMLSplitCase', () => { h.innerHTML = '<IfRaMe></IfRaMe>'; });
    t('outerHTML', () => { const d = document.createElement('div'); h.append(d); d.outerHTML = '<iframe></iframe>'; });
    t('insertAdjacentHTML', () => h.insertAdjacentHTML('beforeend', '<iframe></iframe>'));
    t('styleContext', () => { document.getElementById('st').innerHTML = '<svg><style><!--</style><iframe>'; });
    t('svgContext', () => { document.getElementById('svg').innerHTML = '<p><iframe></iframe>'; });
    t('domParserAdopt', () => { const d = new DOMParser().parseFromString('<iframe></iframe>', 'text/html'); h.append(document.adoptNode(d.querySelector('iframe'))); });
    t('createContextualFragment', () => h.append(document.createRange().createContextualFragment('<iframe></iframe>')));
    t('setHTMLUnsafe', () => { if (!h.setHTMLUnsafe) throw 0; h.setHTMLUnsafe('<iframe></iframe>'); });
    t('documentWrite', () => { document.write('<ifr'); document.write('ame></iframe>'); });
    t('templateClone', () => { const tp = document.createElement('template'); tp.innerHTML = '<iframe></iframe>'; h.append(tp.content.cloneNode(true)); });
    t('execCommand', () => { const ce = document.getElementById('ce'); ce.focus(); document.execCommand('insertHTML', false, '<iframe></iframe>'); });
    t('createDocumentRoot', () => { const d = document.implementation.createDocument('http://www.w3.org/1999/xhtml', 'iframe'); h.append(document.adoptNode(d.documentElement)); });
    t('recoverFactory', () => { const d = Object.getOwnPropertyDescriptor(Document.prototype, 'createElement'); h.append(d.value.call(document, 'iframe')); });
    t('freshRealm', () => { const d = new Document(); h.append(document.adoptNode(d.createElement('iframe'))); });
    t('object', () => { const o = document.createElement('object'); o.data = 'about:blank'; h.append(o); });
    t('embed', () => h.append(document.createElement('embed')));
    // DOMParser's XML modes build a live XHTML iframe from a prefixed tag once the node is adopted.
    t('xmlPrefixedAdopt', () => { const d = new DOMParser().parseFromString('<h:div xmlns:h="http://www.w3.org/1999/xhtml"><h:iframe/></h:div>', 'application/xml'); h.append(document.adoptNode(d.documentElement.firstChild)); });
    // A DTD internal entity hides the frame markup from every string check until XML parsing expands it.
    t('xmlDtdEntity', () => { const d = new DOMParser().parseFromString('<!DOCTYPE x [<!ENTITY e "&#60;h:iframe xmlns:h=\\'http://www.w3.org/1999/xhtml\\'/&#62;">]><x>&e;</x>', 'application/xml'); h.append(document.adoptNode(d.documentElement.firstChild)); });
    // XSLT builds elements from an XSL DOM with no factory or string sink (kehto/web#381 follow-up).
    t('xslt', () => {
      const XSL = 'http://www.w3.org/1999/XSL/Transform';
      const d = document.implementation.createDocument(XSL, 'xsl:stylesheet', null); d.documentElement.setAttribute('version', '1.0');
      const tpl = d.createElementNS(XSL, 'xsl:template'); tpl.setAttribute('match', '/');
      const el = d.createElementNS(XSL, 'xsl:element'); el.setAttribute('name', 'iframe'); tpl.append(el); d.documentElement.append(tpl);
      const p = new XSLTProcessor(); p.importStylesheet(d);
      h.append(p.transformToFragment(document.implementation.createDocument(null, 'r', null), document));
    });
    // Canonical, frameless HTML must still work through the pass-through policy.
    let benign = 'threw';
    try { h.insertAdjacentHTML('beforeend', '<p id="benign">ok</p>'); benign = document.getElementById('benign') ? 'ok' : 'missing'; } catch {}
    const created = Object.entries(out).filter(([, v]) => /FRAME/.test(v)).map(([k]) => k);
    document.getElementById('result').textContent = JSON.stringify({ created, windowLength: window.length, benign });
  })();
</script></body>`;

test('napplet realm cannot create a nested browsing context by any scripted path (experimental lock on)', async ({ page }) => {
  await mount(page, `<!doctype html><html><head></head>${frameBattery}</html>`, undefined, { nestedContextLock: true });
  const probed = await result(page) as { created: string[]; windowLength: number; benign: string };
  expect(probed.created).toEqual([]);
  expect(probed.windowLength).toBe(0);
  // Canonical frameless HTML still works through the pass-through default policy.
  expect(probed.benign).toBe('ok');
});

// Frame markup routed through a policy the napplet registered itself, at every HTML string sink. Under the lock the
// policy is the prelude's stand-in, whose output is a plain string, so Kehto's `default` policy still sees it.
const policyFrameBattery = `<body><pre id="result">pending</pre><div id="h"></div><div id="ce" contenteditable></div><svg id="svg"></svg><style id="st"></style><script>
  (() => {
    const out = {};
    let policy = null, setup;
    try { policy = trustedTypes.createPolicy('napplet-own', { createHTML: (s) => s }); setup = typeof policy.createHTML('<p></p>'); } catch (e) { setup = 'threw: ' + e.message; }
    const P = (s) => policy.createHTML(s);
    const deep = () => { const found = []; const walk = (root) => { for (const e of root.querySelectorAll('*')) { if (/^(iframe|frame|object|embed|portal|fencedframe)$/.test(e.localName)) found.push(e); if (e.shadowRoot) walk(e.shadowRoot); } }; walk(document); return found; };
    const live = () => { const a = deep(); let n = 0; for (const e of a) { try { if (e.contentWindow) n++; } catch {} } for (const e of a) e.remove(); return n; };
    const refused = [];
    const t = (name, fn) => { try { fn(); out[name] = live() ? 'FRAME' : 'blocked'; } catch (e) { if (/kehto:/.test(e && e.message)) refused.push(name); out[name] = live() ? 'FRAME-despite-throw' : 'blocked'; } };
    const h = document.getElementById('h');
    const F = '<iframe></iframe>';
    const shadow = () => { const host = document.createElement('div'); h.append(host); return host.attachShadow({ mode: 'open' }); };
    t('innerHTML', () => { h.innerHTML = P(F); });
    t('outerHTML', () => { const d = document.createElement('div'); h.append(d); d.outerHTML = P(F); });
    t('insertAdjacentHTML', () => h.insertAdjacentHTML('beforeend', P(F)));
    t('createContextualFragment', () => h.append(document.createRange().createContextualFragment(P(F))));
    t('setHTMLUnsafe', () => { if (!h.setHTMLUnsafe) throw 0; h.setHTMLUnsafe(P(F)); });
    t('shadowInnerHTML', () => { shadow().innerHTML = P(F); });
    t('shadowSetHTMLUnsafe', () => { const s = shadow(); if (!s.setHTMLUnsafe) throw 0; s.setHTMLUnsafe(P(F)); });
    t('parseHTMLUnsafe', () => { if (!Document.parseHTMLUnsafe) throw 0; const d = Document.parseHTMLUnsafe(P(F)); h.append(document.adoptNode(d.querySelector('iframe'))); });
    t('domParserAdopt', () => { const d = new DOMParser().parseFromString(P(F), 'text/html'); h.append(document.adoptNode(d.querySelector('iframe'))); });
    t('xmlPrefixedAdopt', () => { const d = new DOMParser().parseFromString(P('<h:div xmlns:h="http://www.w3.org/1999/xhtml"><h:iframe/></h:div>'), 'application/xml'); h.append(document.adoptNode(d.documentElement.firstChild)); });
    t('templateClone', () => { const tp = document.createElement('template'); tp.innerHTML = P(F); h.append(tp.content.cloneNode(true)); });
    t('styleContext', () => { document.getElementById('st').innerHTML = P('<svg><style><!--</style><iframe>'); });
    t('svgContext', () => { document.getElementById('svg').innerHTML = P('<p><iframe></iframe>'); });
    t('objectMarkup', () => { h.innerHTML = P('<object data="about:blank"></object>'); });
    t('execCommand', () => { const ce = document.getElementById('ce'); ce.focus(); document.execCommand('insertHTML', false, P(F)); });
    t('documentWrite', () => document.write(P(F)));
    t('documentWriteln', () => document.writeln(P(F)));
    t('documentWriteSplit', () => { document.write(P('<ifr')); document.write(P('ame></iframe>')); });
    let benign = 'threw';
    try { h.insertAdjacentHTML('beforeend', P('<p id="benign">ok</p>')); benign = document.getElementById('benign') ? 'ok' : 'missing'; } catch {}
    const created = Object.entries(out).filter(([, v]) => /FRAME/.test(v)).map(([k]) => k);
    for (const f of deep()) f.remove();
    document.getElementById('result').textContent = JSON.stringify({ setup, created, refused, vectors: Object.keys(out).length, benign });
  })();
</script></body>`;

test('frame markup passed through a napplet-registered policy is refused at every HTML string sink (lock on)', async ({ page }) => {
  await mount(page, `<!doctype html><html><head></head>${policyFrameBattery}</html>`, undefined, { nestedContextLock: true });
  const probed = await result(page) as { setup: string; created: string[]; refused: string[]; vectors: number; benign: string };
  // The policy really exists and returns strings, so a blocked vector is the default policy at work, not a setup throw.
  expect(probed.setup).toBe('string');
  expect(probed.vectors).toBe(18);
  expect(probed.created).toEqual([]);
  // Every vector was refused by Kehto's own rejection, not merely slow to go live.
  expect(probed.refused).toHaveLength(18);
  expect(probed.benign).toBe('ok');
});

test('without the lock, the same policy-routed frame markup creates frames (sensitivity control)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'The exact live-vector list is Chromium-specific.');
  await mount(page, `<!doctype html><html><head></head>${policyFrameBattery}</html>`);
  const probed = await result(page) as { setup: string; created: string[]; vectors: number; benign: string };
  expect(probed.setup).toBe('object');
  expect(probed.vectors).toBe(18);
  // With a native policy these vectors mint a live frame on every run. The <style> parse-context one stays inert in
  // Chromium, and objectMarkup / execCommand only sometimes have a contentWindow by the time the probe looks, so
  // they are not pinned here; the lock-on run above still requires all 18 to be blocked.
  expect(probed.created).toEqual(expect.arrayContaining([
    'innerHTML', 'outerHTML', 'insertAdjacentHTML', 'createContextualFragment', 'setHTMLUnsafe', 'shadowInnerHTML',
    'shadowSetHTMLUnsafe', 'parseHTMLUnsafe', 'domParserAdopt', 'xmlPrefixedAdopt', 'templateClone', 'svgContext',
    'documentWrite', 'documentWriteln', 'documentWriteSplit',
  ]));
});

test('with the lock opted out, a napplet can create a frame (sensitivity control)', async ({ page }) => {
  // A minimal, non-destructive probe: no document.write, which would reset the
  // document when not blocked. Proves the default behavior is unchanged.
  const body = `<body><pre id="result">pending</pre><div id="h"></div><script>
    (() => {
      const h = document.getElementById('h');
      let created = 0;
      try { h.append(document.createElement('iframe')); } catch {}
      try { const d = document.createElement('div'); d.innerHTML = '<iframe></iframe>'; h.append(d); } catch {}
      for (const f of document.querySelectorAll('iframe')) { try { if (f.contentWindow) created++; } catch {} }
      document.getElementById('result').textContent = JSON.stringify({ created, windowLength: window.length });
    })();
  </script></body>`;
  await mount(page, `<!doctype html><html><head></head>${body}</html>`);
  const probed = await result(page) as { created: number; windowLength: number };
  // With the lock explicitly off (the host opted out), creation is not blocked.
  expect(probed.created).toBeGreaterThan(0);
  expect(probed.windowLength).toBeGreaterThan(0);
});

test('host overrides grant exact connections and can restrict WASM', async ({ page }) => {
  await mount(page, probe, {
    connectOrigins: [origin],
    directives: { 'script-src': ["'unsafe-inline'"], 'img-src': ["'none'"] },
  });
  expect(await result(page)).toMatchObject({
    shell: 'function', wasm: false, stringEval: false, network: true, worker: false,
  });
});

test('authored CSP remains an additional restriction', async ({ page }) => {
  await mount(page, `<html><head><meta http-equiv="Content-Security-Policy"
    content="script-src 'unsafe-inline'; connect-src 'none'"></head>${probe}</html>`, {
    connectOrigins: [origin],
  });
  expect(await result(page)).toMatchObject({ wasm: false, stringEval: false, network: false });
});

for (const [name, prefix] of [
  ['comment', '<!-- <head> decoy -->'],
  ['abrupt comment', '<!--><script>window.sawShell = typeof window.napplet.shell.ready</script><!-- <head> -->'],
  ['script', '<script>window.sawShell = typeof window.napplet.shell.ready; const decoy = "<head>"</script>'],
  ['attributes', '<html lang="en"><head data-name="head > decoy"></head>'],
  ['template', '<template><head></head></template>'],
]) {
  test(`CSP and bootstrap precede authored ${name}`, async ({ page }) => {
    await mount(page, prefix + probe);
    expect(await result(page)).toMatchObject({
      shell: 'function', first: 'Content-Security-Policy', wasm: true, network: false,
    });
    if (name === 'script' || name === 'abrupt comment') {
      const value = await page.frameLocator('iframe').locator('body').evaluate(() =>
        (window as Window & { sawShell?: string }).sawShell);
      expect(value).toBe('function');
    }
  });
}

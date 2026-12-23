// napplet/naps #170 6a8139c and #166 e52e453. The authenticated host path is
// exercised in runtime-worker-placement.test.ts. This checks the actual private
// port and guest task boundary in a sandboxed browser document.
import { test, expect } from '@playwright/test';
import { prepareNappletSrcdoc } from '../../packages/shell/dist/index.js';

const artifact = `<!doctype html><html><head></head><body><script>
  const api = window.napplet.flow;
  let privateEvent = false;
  function observe() {
    if (window.event?.currentTarget instanceof MessagePort) privateEvent = true;
  }
  api.onOpened(flow => {
    observe();
    flow.onSignal(value => {
      observe();
      flow.signal({ value, privateEvent, domains: Object.keys(window.napplet) });
    });
    flow.onPull(({ id, payload }) => {
      observe();
      const raw = payload.raw;
      const accepted = flow.reply(id, payload, { transfer: [raw] });
      flow.signal({ privateEvent, accepted, bytes: raw.byteLength });
    });
    flow.onClosed(reason => {
      observe();
      document.body.textContent = reason + ':' + privateEvent;
    });
  });
  // The host captured its port methods and task scheduler before authored code.
  MessagePort.prototype.postMessage = () => { throw new Error('guest override'); };
  if (window.scheduler) scheduler.postTask = callback => callback();
</script></body></html>`;

test('FLOW works offline, preserving binary identity without exposing the private port', async ({ page, context }) => {
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  page.on('websocket', socket => requests.push(socket.url()));
  await context.setOffline(true);
  const html = prepareNappletSrcdoc(artifact, { domains: ['flow'] });
  const result = await page.evaluate(async (source) => {
    const frame = document.createElement('iframe');
    frame.sandbox.add('allow-scripts');
    document.body.appendChild(frame);
    const handoffs: string[] = [];
    const hello = new Promise<MessagePort>(resolve => {
      window.addEventListener('message', event => {
        if (event.source !== frame.contentWindow) return;
        handoffs.push(event.data.type);
        if (event.ports.length === 1 && event.data.type === 'napplet.hello') resolve(event.ports[0]);
      });
    });
    frame.srcdoc = source;
    const port = await hello;
    const inbox: object[] = [];
    const complete = new Promise<void>(resolve => {
      port.onmessage = ({ data }) => {
        if (data.type === 'flow.pull.result') {
          const { pixels, raw, alias } = data.payload;
          inbox.push({
            type: data.type, id: data.id, flowId: data.flowId,
            shared: pixels.buffer === raw && pixels === alias,
            typeName: pixels.constructor.name, offset: pixels.byteOffset, count: pixels.length,
            bytes: Array.from(new Uint32Array(raw)), movedField: Object.hasOwn(data, 'transfer'),
          });
        } else inbox.push(data);
        if (inbox.length === 3) resolve();
      };
    });
    const flowId = 'single';
    const raw = new ArrayBuffer(16);
    const pixels = new Float32Array(raw, 4, 2);
    new Uint32Array(raw).set([7, 0x7fa12345, 0x80000000, 13]);
    port.postMessage({ type: 'flow.opened', flowId, format: 'example.thumbnail', capacity: 1, ticksPerSecond: 25 });
    port.postMessage({ type: 'flow.signal', flowId, payload: { type: 'keys.signEvent', url: 'https://example.invalid' } });
    port.postMessage({ type: 'flow.pull', flowId, id: 'a', start: 17, length: 1, payload: { raw, pixels, alias: pixels } }, [raw]);
    await complete;
    port.postMessage({ type: 'flow.closed', reason: 'revoked', flowId });
    return { handoffs, inbox, bytes: raw.byteLength };
  }, html);
  expect(result).toEqual({
    handoffs: ['napplet.hello'],
    bytes: 0,
    inbox: [
      { type: 'flow.signal', flowId: 'single', payload: {
        value: { type: 'keys.signEvent', url: 'https://example.invalid' }, privateEvent: false, domains: ['flow'],
      } },
      { type: 'flow.pull.result', id: 'a', flowId: 'single', shared: true, typeName: 'Float32Array',
        offset: 4, count: 2, bytes: [7, 0x7fa12345, 0x80000000, 13], movedField: false },
      { type: 'flow.signal', flowId: 'single', payload: { privateEvent: false, accepted: true, bytes: 0 } },
    ],
  });
  await expect(page.frameLocator('iframe').locator('body')).toHaveText('revoked:false');
  expect(requests).toEqual([]);
});

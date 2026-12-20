function next(port) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('INC reply timed out')), 4000);
    port.onmessage = ({ data }) => {
      clearTimeout(timer);
      resolve(data);
    };
  });
}

// Snake doesn't subscribe to INC. A separately signed test fixture opts in so
// the harness can inject a subscription and exercise the real worker binding.
export async function exerciseInc(bridge, options) {
  const manifest = await (await fetch('/inc-manifest.json')).json();
  const guest = await bridge.mountWasm({ ...options, manifest, domains: ['storage', 'inc'] });
  const peer = (dTag) => bridge.attachHostPeer({ dTag, aggregateHash: 'a'.repeat(64) });
  const source = await peer('test-source');
  const listener = await peer('test-listener');
  const topic = 'meter';
  const subscribe = { type: 'inc.subscribe', topic, id: 'subscribe' };
  try {
    listener.port.postMessage(subscribe);
    const subscribed = await next(listener.port);
    if (subscribed.type !== 'inc.subscribe.result' || subscribed.error) throw new Error('Subscription failed');
    bridge.runtime.handleMessage(guest.windowId, subscribe);

    // Check an earlier structured-clone recipient. Neither rejected message
    // should precede the first valid binary message on this FIFO.
    const delivery = next(listener.port);
    const binary = { samples: new Float32Array([0.25, -0.5]), bytes: new Uint8Array([0, 255]).buffer };
    for (const payload of [new Date(0), new ArrayBuffer(8 * 1024 * 1024), binary]) {
      source.port.postMessage({ type: 'inc.emit', topic, payload });
    }
    const event = await delivery;
    if (event.type !== 'inc.event' || !(event.payload.samples instanceof Float32Array) ||
        event.payload.samples[1] !== -0.5 || new Uint8Array(event.payload.bytes)[1] !== 255) {
      throw new Error('Mixed topic fanout changed a binary payload or allowed partial delivery');
    }

    const target = bridge.runtime.getIncEndpointId(guest.windowId);
    async function open(id) {
      source.port.postMessage({ type: 'inc.channel.open', id, target });
      const opened = await next(source.port);
      if (!opened.channelId || opened.peer !== target) throw new Error('INC open failed');
      return opened.channelId;
    }
    const first = await open('first');
    const second = await open('second');
    source.port.postMessage({ type: 'inc.channel.emit', channelId: first, payload: new Date(0) });
    const closed = await next(source.port);
    if (closed.type !== 'inc.channel.closed' || closed.channelId !== first || closed.reason !== 'delivery failed') {
      throw new Error('INC failure did not close the affected channel with a reason');
    }
    source.port.postMessage({ type: 'inc.channel.emit', channelId: second, payload: binary });
    source.port.postMessage({ type: 'inc.channel.list', id: 'survivors' });
    const { channels } = await next(source.port);
    if (channels?.length !== 1 || channels[0].id !== second) throw new Error('Healthy INC channel was lost');
  } finally {
    listener.close();
    source.close();
    guest.close();
  }
}

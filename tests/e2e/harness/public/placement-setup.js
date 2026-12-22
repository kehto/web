// Runtime worker setup module for the placement host (kehto/web#568).
// It reports each envelope's type and direction to the host page, so e2e specs
// can observe traffic that no longer passes through the main thread.
//
// Media path (phase 2): when the host hands over an AudioWorkletNode port named
// `pcm`, every `inc.emit` on topic `audio.block` is posted straight to it, so
// blocks go napplet -> runtime worker -> AudioWorklet without the main thread.
// The worklet's block counts come back over the same port and are reported
// with `notifyHost('audio', count)`.
export function setupRuntimeWorker(context) {
  let pcm;
  context.onMediaPort((name, port) => {
    if (name !== 'pcm') return;
    pcm = port;
    port.onmessage = (event) => context.notifyHost('audio', event.data.count);
  });
  return {
    onNappletMessage(windowId, message) {
      context.notifyHost('envelope', windowId, 'in', message.type);
      if (pcm && message.type === 'inc.emit' && message.topic === 'audio.block') pcm.postMessage(message.payload);
    },
    onSendToNapplet(windowId, message) {
      context.notifyHost('envelope', windowId, 'out', message.type);
    },
  };
}

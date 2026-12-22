// AudioWorklet sink for the placement host (kehto/web#568, phase 2). Counts the
// blocks posted to its port and answers with the running count on that port.
class PcmSink extends AudioWorkletProcessor {
  constructor() {
    super();
    this.count = 0;
    this.port.onmessage = () => {
      this.count += 1;
      this.port.postMessage({ count: this.count });
    };
  }

  process() {
    return true;
  }
}
registerProcessor('pcm-sink', PcmSink);

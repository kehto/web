/**
 * Synthetic napplet for the runtime placement benchmark (kehto/web#568).
 *
 * Napplets work in pairs over NAP-INC topics. The pinger emits a timestamped
 * payload at a fixed rate; the echoer sends it straight back; the pinger
 * records the round trip on its own clock. After the run, the pinger logs one
 * `KEHTO_BENCH` line, which the benchmark reads from the console.
 */

/** One napplet's role in a pair. */
export interface BenchNappletConfig {
  readonly role: 'ping' | 'echo';
  readonly pair: number;
  readonly rateHz: number;
  readonly payloadBytes: number;
  readonly warmupMs: number;
  readonly durationMs: number;
}

function nappletScript(config: BenchNappletConfig): string {
  return `
const cfg = ${JSON.stringify(config)};
const inc = window.napplet.inc;
const pingTopic = 'bench.ping.' + cfg.pair;
const pongTopic = 'bench.pong.' + cfg.pair;
if (cfg.role === 'echo') {
  inc.on(pingTopic, (event) => inc.emit(pongTopic, event.payload));
} else {
  const pad = 'x'.repeat(cfg.payloadBytes);
  const rtts = [];
  let sent = 0;
  let measuring = false;
  inc.on(pongTopic, (event) => {
    if (measuring && event.payload && typeof event.payload.t === 'number') rtts.push(performance.now() - event.payload.t);
  });
  setTimeout(() => {
    measuring = true;
    const timer = setInterval(() => { sent += 1; inc.emit(pingTopic, { t: performance.now(), pad }); }, 1000 / cfg.rateHz);
    setTimeout(() => {
      clearInterval(timer);
      setTimeout(() => {
        measuring = false;
        console.log('KEHTO_BENCH ' + JSON.stringify({ pair: cfg.pair, sent, received: rtts.length, rtts }));
      }, 500);
    }, cfg.durationMs);
  }, cfg.warmupMs);
}
`;
}

/**
 * Render a benchmark napplet's HTML, before `prepareNappletSrcdoc`.
 *
 * @param config - Role, pair and load settings
 * @returns The napplet HTML
 */
export function renderBenchNapplet(config: BenchNappletConfig): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>bench ${config.role} ${config.pair}</title></head><body><script>${nappletScript(config)}</script></body></html>`;
}

/** One relay benchmark napplet (kehto/web#568, phase 2). */
export interface RelayBenchConfig {
  readonly index: number;
  /** `check`: one probe subscribe that logs its result and relay hints; `bench`: firehose plus probes. */
  readonly mode: 'check' | 'bench';
  readonly probeId: string;
  readonly probeHz: number;
  readonly warmupMs: number;
  readonly durationMs: number;
}

function relayScript(config: RelayBenchConfig): string {
  return `
const cfg = ${JSON.stringify(config)};
const relay = window.napplet.relay;
if (cfg.mode === 'check') {
  const hints = [];
  const sub = relay.subscribe({ kinds: [1], ids: [cfg.probeId] }, (result) => {
    hints.push(...((result.sidecar && result.sidecar.relayHints) || []));
  }, () => {
    console.log('KEHTO_RELAY_CHECK ' + JSON.stringify({ index: cfg.index, events: hints.length > 0 ? 1 : 0, hints }));
    sub.close();
  });
} else {
  let fire = 0;
  let measuring = false;
  const rtts = [];
  let probes = 0;
  // The benchmark runs the firehose only during the measured window, so every firehose event counts.
  relay.subscribe({ kinds: [1], '#t': ['fire'] }, () => { fire += 1; }, () => {});
  setTimeout(() => {
    measuring = true;
    const timer = setInterval(() => {
      probes += 1;
      const started = performance.now();
      let done = false;
      const sub = relay.subscribe({ ids: [cfg.probeId] }, () => {}, () => {
        if (done) return;
        done = true;
        if (measuring) rtts.push(performance.now() - started);
        sub.close();
      });
    }, 1000 / cfg.probeHz);
    setTimeout(() => {
      clearInterval(timer);
      setTimeout(() => {
        measuring = false;
        console.log('KEHTO_RELAY_BENCH ' + JSON.stringify({ index: cfg.index, probes, answered: rtts.length, rtts, fire }));
      }, 500);
    }, cfg.durationMs);
  }, cfg.warmupMs);
}
`;
}

/**
 * Render a relay benchmark napplet's HTML, before `prepareNappletSrcdoc`.
 *
 * @param config - Mode, probe and timing settings
 * @returns The napplet HTML
 */
export function renderRelayBenchNapplet(config: RelayBenchConfig): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>relay bench ${config.index}</title></head><body><script>${relayScript(config)}</script></body></html>`;
}

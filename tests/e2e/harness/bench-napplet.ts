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

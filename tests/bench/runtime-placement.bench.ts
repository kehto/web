/**
 * Runtime placement benchmark (kehto/web#568, phase 1 acceptance).
 *
 * Synthetic workload, not the wubl#109 sweep: napplets work in pairs over
 * NAP-INC topics (tests/e2e/harness/bench-napplet.ts). Each pinger emits a
 * timestamped payload at BENCH_RATE_HZ; its echoer sends it straight back.
 * For each module count and placement it reports:
 *   - main-thread busy %: CDP Performance `TaskDuration` of the shell page's
 *     renderer main thread over the measured window;
 *   - runtime-worker busy %: time the worker spent handling messages
 *     (self-measured, `bridge.getRuntimeWorkerStats()`);
 *   - INC round trip p50/p99 as each pinger measured it on its own clock;
 *   - delivery: echoes received / pings sent.
 * Results go to test-results/runtime-placement-bench.{json,md}.
 */
import { test } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MODULES = (process.env.BENCH_MODULES ?? '8,16,32,64,96,128').split(',').map(Number);
const RUNS = Number(process.env.BENCH_RUNS ?? 3);
const RATE_HZ = Number(process.env.BENCH_RATE_HZ ?? 100);
const PAYLOAD_BYTES = Number(process.env.BENCH_PAYLOAD_BYTES ?? 256);
const WARMUP_MS = 2500;
const DURATION_MS = Number(process.env.BENCH_DURATION_MS ?? 5000);

interface Sample {
  placement: 'main' | 'worker'; modules: number; run: number;
  mainBusyPct: number; workerBusyPct: number | null; p50: number; p99: number; delivery: number; oopifs: number;
}

const percentile = (sorted: number[], p: number): number => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : Number.NaN;
const median = (values: number[]): number => percentile([...values].sort((a, b) => a - b), 0.5);

test('runtime placement sweep', async ({ browser }) => {
  test.skip(process.env.BENCH_SCENARIO === 'relay', 'BENCH_SCENARIO=relay runs the relay sweep only');
  const samples: Sample[] = [];
  for (const modules of MODULES) {
    for (const placement of ['main', 'worker'] as const) {
      for (let run = 1; run <= RUNS; run++) {
        const page = await browser.newPage();
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Performance.enable', { timeDomain: 'timeTicks' });
        const pairs = modules / 2;
        const results: Array<{ sent: number; received: number; rtts: number[] }> = [];
        page.on('console', (message) => {
          if (message.text().startsWith('KEHTO_BENCH ')) results.push(JSON.parse(message.text().slice(12)));
        });
        await page.goto(`/placement.html?placement=${placement}`);
        await page.waitForFunction((p) => document.getElementById('status')?.textContent === `ready:${p}`, placement);
        await page.evaluate(([n, load]) => window.__placement__.loadBench(n, load), [pairs, { rateHz: RATE_HZ, payloadBytes: PAYLOAD_BYTES, warmupMs: WARMUP_MS, durationMs: DURATION_MS }] as const);
        await page.waitForTimeout(WARMUP_MS + 200);
        const metric = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
        const stats = () => page.evaluate(() => window.__placement__.workerStats());
        const [m0, w0] = [await metric(), await stats()];
        await page.waitForTimeout(DURATION_MS - 400);
        const [m1, w1] = [await metric(), await stats()];
        await page.waitForFunction(() => true);
        const deadline = Date.now() + 15000;
        while (results.length < pairs && Date.now() < deadline) await page.waitForTimeout(100);
        const { targetInfos } = await cdp.send('Target.getTargets');
        const rtts = results.flatMap((r) => r.rtts).sort((a, b) => a - b);
        const sent = results.reduce((sum, r) => sum + r.sent, 0);
        samples.push({
          placement, modules, run,
          mainBusyPct: 100 * (m1.TaskDuration - m0.TaskDuration) / (m1.Timestamp - m0.Timestamp),
          workerBusyPct: w0 && w1 ? 100 * (w1.busyMs - w0.busyMs) / (w1.uptimeMs - w0.uptimeMs) : null,
          p50: percentile(rtts, 0.5), p99: percentile(rtts, 0.99),
          delivery: sent ? rtts.length / sent : 0,
          oopifs: targetInfos.filter((t) => t.type === 'iframe').length,
        });
        console.log(JSON.stringify(samples.at(-1)));
        await page.close();
      }
    }
  }
  const rows = MODULES.flatMap((modules) => (['main', 'worker'] as const).map((placement) => {
    const set = samples.filter((s) => s.modules === modules && s.placement === placement);
    const pick = (key: keyof Sample) => median(set.map((s) => Number(s[key])));
    return { modules, placement, main: pick('mainBusyPct'), worker: placement === 'worker' ? pick('workerBusyPct') : Number.NaN,
      p50: pick('p50'), p99: pick('p99'), delivery: pick('delivery') };
  }));
  const f = (n: number, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : '—');
  const table = [
    '| Modules | Placement | Main thread busy % | Runtime worker busy % | INC RTT p50 (ms) | INC RTT p99 (ms) | Delivered |',
    '|---:|---|---:|---:|---:|---:|---:|',
    ...rows.map((r) => `| ${r.modules} | ${r.placement} | ${f(r.main)} | ${f(r.worker)} | ${f(r.p50, 2)} | ${f(r.p99, 2)} | ${f(100 * r.delivery)}% |`),
  ].join('\n');
  const meta = { browser: browser.version(), runs: RUNS, rateHz: RATE_HZ, payloadBytes: PAYLOAD_BYTES, durationMs: DURATION_MS, headless: process.env.BENCH_HEADED !== '1' };
  fs.mkdirSync('test-results', { recursive: true });
  fs.writeFileSync(path.join('test-results', 'runtime-placement-bench.json'), JSON.stringify({ meta, samples, rows }, null, 2));
  fs.writeFileSync(path.join('test-results', 'runtime-placement-bench.md'), `${JSON.stringify(meta)}\n\n${table}\n`);
  console.log(`\n${table}`);
});

/**
 * Relay-heavy scenario (kehto/web#568, phase 2): `BENCH_SCENARIO=relay`.
 * Each napplet holds one firehose subscription (the harness relay broadcasts
 * kind-1 `#t: fire` events at BENCH_FIREHOSE_HZ, only during the measured
 * window) and runs subscribe probes (`{ ids: [probe] }`, time to EOSE on the
 * napplet's clock) at BENCH_PROBE_HZ. Arms:
 *   - main/main: runtime and relay pool on the main thread (reference);
 *   - phase 1: runtime worker, relay pool on the main thread via the link;
 *   - runtime: relay service inside the runtime worker (setup module);
 *   - phase 2: relay service in its own worker (`servicePlacement`).
 * Results go to test-results/runtime-placement-relay-bench.{json,md}.
 */
const RELAY_ARMS = [
  { label: 'main thread (reference)', placement: 'main', relay: 'main' },
  { label: 'phase 1: runtime worker, relay pool on main', placement: 'worker', relay: 'main' },
  { label: 'relay service in runtime worker', placement: 'worker', relay: 'runtime' },
  { label: 'phase 2: relay service in own worker', placement: 'worker', relay: 'worker' },
] as const;
const RELAY_MODULES = (process.env.BENCH_MODULES ?? '8,32,64').split(',').map(Number);
const FIREHOSE_HZ = Number(process.env.BENCH_FIREHOSE_HZ ?? 50);
const PROBE_HZ = Number(process.env.BENCH_PROBE_HZ ?? 20);
const PROBE_ID = 'f'.repeat(64);

interface RelaySample {
  arm: string; modules: number; run: number; mainBusyPct: number; workerBusyPct: number | null; serviceBusyPct: number | null;
  p50: number; p99: number; probeDelivery: number; firehoseDelivery: number;
}

test('relay placement sweep', async ({ browser, baseURL }) => {
  test.skip(process.env.BENCH_SCENARIO !== 'relay', 'set BENCH_SCENARIO=relay');
  const control = (query: string) => fetch(`${baseURL}/relay-control?${query}`).then((r) => r.json() as Promise<{ firehoseSent: number }>);
  const samples: RelaySample[] = [];
  for (const modules of RELAY_MODULES) {
    for (const arm of RELAY_ARMS) {
      for (let run = 1; run <= RUNS; run++) {
        await control('firehoseHz=0&reset=1');
        const page = await browser.newPage();
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Performance.enable', { timeDomain: 'timeTicks' });
        const results: Array<{ probes: number; answered: number; rtts: number[]; fire: number }> = [];
        page.on('console', (message) => {
          if (message.text().startsWith('KEHTO_RELAY_BENCH ')) results.push(JSON.parse(message.text().slice(18)));
        });
        await page.goto(`/placement.html?placement=${arm.placement}&relay=${arm.relay}`);
        await page.waitForFunction((p) => document.getElementById('status')?.textContent === `ready:${p}`, arm.placement);
        await page.evaluate(([n, load]) => window.__placement__.loadRelayBench(n, load),
          [modules, { mode: 'bench', probeId: PROBE_ID, probeHz: PROBE_HZ, warmupMs: WARMUP_MS, durationMs: DURATION_MS }] as const);
        await page.waitForTimeout(WARMUP_MS);
        await control(`firehoseHz=${FIREHOSE_HZ}`);
        const metric = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
        const snapshot = () => page.evaluate(async () => ({ worker: await window.__placement__.workerStats(), services: await window.__placement__.serviceStats() }));
        const [m0, s0] = [await metric(), await snapshot()];
        await page.waitForTimeout(DURATION_MS - 200);
        const [m1, s1] = [await metric(), await snapshot()];
        const { firehoseSent } = await control('firehoseHz=0');
        const deadline = Date.now() + 15000;
        while (results.length < modules && Date.now() < deadline) await page.waitForTimeout(100);
        const busy = (a?: { busyMs: number; uptimeMs: number } | null, b?: { busyMs: number; uptimeMs: number } | null) =>
          (a && b ? 100 * (b.busyMs - a.busyMs) / (b.uptimeMs - a.uptimeMs) : null);
        const rtts = results.flatMap((r) => r.rtts).sort((a, b) => a - b);
        const probes = results.reduce((sum, r) => sum + r.probes, 0);
        samples.push({
          arm: arm.label, modules, run,
          mainBusyPct: 100 * (m1.TaskDuration - m0.TaskDuration) / (m1.Timestamp - m0.Timestamp),
          workerBusyPct: busy(s0.worker, s1.worker),
          serviceBusyPct: busy(s0.services.relay, s1.services.relay),
          p50: percentile(rtts, 0.5), p99: percentile(rtts, 0.99),
          probeDelivery: probes ? results.reduce((sum, r) => sum + r.answered, 0) / probes : 0,
          firehoseDelivery: firehoseSent ? results.reduce((sum, r) => sum + r.fire, 0) / firehoseSent : 0,
        });
        console.log(JSON.stringify(samples.at(-1)));
        await page.close();
      }
    }
  }
  const rows = RELAY_MODULES.flatMap((modules) => RELAY_ARMS.map((arm) => {
    const set = samples.filter((s) => s.modules === modules && s.arm === arm.label);
    const pick = (key: keyof RelaySample) => median(set.map((s) => (s[key] === null ? Number.NaN : Number(s[key]))));
    return { modules, arm: arm.label, main: pick('mainBusyPct'), worker: pick('workerBusyPct'), service: pick('serviceBusyPct'),
      p50: pick('p50'), p99: pick('p99'), probe: pick('probeDelivery'), fire: pick('firehoseDelivery') };
  }));
  const f = (n: number, d = 1) => (Number.isFinite(n) ? n.toFixed(d) : '—');
  const table = [
    '| Modules | Placement | Main thread busy % | Runtime worker busy % | Relay worker busy % | Relay RTT p50 (ms) | Relay RTT p99 (ms) | Probes answered | Firehose delivered |',
    '|---:|---|---:|---:|---:|---:|---:|---:|---:|',
    ...rows.map((r) => `| ${r.modules} | ${r.arm} | ${f(r.main)} | ${f(r.worker)} | ${f(r.service)} | ${f(r.p50, 2)} | ${f(r.p99, 2)} | ${f(100 * r.probe)}% | ${f(100 * r.fire)}% |`),
  ].join('\n');
  const meta = {
    browser: browser.version(), runs: RUNS, firehoseHz: FIREHOSE_HZ, probeHz: PROBE_HZ, durationMs: DURATION_MS, warmupMs: WARMUP_MS,
    headless: process.env.BENCH_HEADED !== '1', machine: `${os.cpus()[0]?.model ?? 'unknown'} (${os.cpus().length} cores), ${os.platform()} ${os.arch()}, ${Math.round(os.totalmem() / 2 ** 30)} GiB`,
  };
  fs.mkdirSync('test-results', { recursive: true });
  fs.writeFileSync(path.join('test-results', 'runtime-placement-relay-bench.json'), JSON.stringify({ meta, samples, rows }, null, 2));
  fs.writeFileSync(path.join('test-results', 'runtime-placement-relay-bench.md'), `${JSON.stringify(meta)}\n\n${table}\n`);
  console.log(`\n${table}`);
});

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_NESTED_CONTEXT_LOCK_SETTING,
  describeNestedContextLockRisk,
  PajaOptionsError,
  createPajaHostConfig,
  createPajaRuntimeHostConfig,
  formatPajaUrl,
  normalizePajaOptions,
} from './index.js';

describe('@kehto/paja options', () => {
  it('normalizes external target URL mode', () => {
    const options = normalizePajaOptions({
      targetUrl: 'http://127.0.0.1:5173',
    });

    expect(options).toMatchObject({
      targetUrl: 'http://127.0.0.1:5173/',
      host: '127.0.0.1',
      port: 5197,
      readyTimeoutMs: 30_000,
      mode: 'external-target',
      simulation: {
        identity: { mode: 'anonymous', pubkey: '' },
        relay: {
          mode: 'live',
          urls: [
            'wss://relay.damus.io',
            'wss://nos.lol',
            'wss://relay.primal.net',
            'wss://relay.snort.social',
          ],
        },
        storage: { mode: 'local' },
        theme: { mode: 'dark' },
      },
    });
    expect(formatPajaUrl(options)).toBe('http://127.0.0.1:5197/');
  });

  it('preserves arbitrary command argv without framework-specific parsing', () => {
    const options = normalizePajaOptions({
      targetUrl: 'http://localhost:4321/app/',
      command: { mode: 'argv', argv: ['pnpm', 'astro', 'dev', '--host', '127.0.0.1'] },
      port: '5200',
    });

    expect(options.mode).toBe('managed-command');
    expect(options.command).toEqual({
      mode: 'argv',
      argv: ['pnpm', 'astro', 'dev', '--host', '127.0.0.1'],
    });
    expect(options.port).toBe(5200);
  });

  it('defaults experimental.nestedContextLock to on and preserves an explicit choice', () => {
    expect(normalizePajaOptions({ targetUrl: 'http://127.0.0.1:5173' }).experimental)
      .toEqual({ nestedContextLock: 'on' });
    expect(normalizePajaOptions({ targetUrl: 'http://127.0.0.1:5173', experimental: {} }).experimental)
      .toEqual({ nestedContextLock: 'on' });
    expect(normalizePajaOptions({ targetUrl: 'http://127.0.0.1:5173', experimental: { nestedContextLock: 'off' } }).experimental)
      .toEqual({ nestedContextLock: 'off' });
    expect(() => normalizePajaOptions({ targetUrl: 'http://127.0.0.1:5173', experimental: { nestedContextLock: 'maybe' as never } }))
      .toThrow(/must be "on", "off", or "auto"/);
  });

  it('rejects missing target URL even when a command is provided', () => {
    expect(() => normalizePajaOptions({
      command: { mode: 'shell', command: 'pnpm vite' },
    })).toThrow(/Missing --target-url/);
  });

  it('rejects invalid URL protocols and invalid ports', () => {
    expect(() => normalizePajaOptions({ targetUrl: 'file:///tmp/index.html' }))
      .toThrow(PajaOptionsError);
    expect(() => normalizePajaOptions({ targetUrl: 'http://127.0.0.1:5173', port: '70000' }))
      .toThrow(/Invalid --port/);
  });

  it('creates framework-agnostic host config with minimal chrome defaults', () => {
    const options = normalizePajaOptions({
      targetUrl: 'https://example.test/napplet',
      readyTimeoutMs: '1000',
      configPath: 'kehto.dev.json',
    });
    const hostConfig = createPajaHostConfig(options, new Date('2026-06-21T00:00:00.000Z'));

    expect(hostConfig).toMatchObject({
      version: 1,
      window: {
        id: 'kehto-paja-window',
        dTag: 'dev-target',
        aggregateHash: 'paja',
      },
      target: {
        mode: 'iframe-url',
        url: 'https://example.test/napplet',
        hmrStrategy: 'iframe-target-url',
        command: undefined,
      },
      runtime: {
        host: '127.0.0.1',
        port: 5197,
        readyTimeoutMs: 1000,
        configPath: 'kehto.dev.json',
        reloadToken: 'reload-20260621T000000000Z',
        createdAt: '2026-06-21T00:00:00.000Z',
      },
      chrome: {
        topBar: true,
        bottomBar: true,
        sidePanels: false,
      },
      simulation: {
        relay: { mode: 'live' },
        upload: { mode: 'memory', rail: 'dev-memory' },
        intent: { enabled: true },
      },
    });
  });

  it('creates static runtime config for pointer-loaded napplets without HMR', () => {
    const hostConfig = createPajaRuntimeHostConfig({
      pointer: 'naddr1test',
      relays: ['wss://relay.example'],
      blossomServers: ['https://blossom.example'],
      maxWaitMs: 2500,
    }, new Date('2026-06-30T00:00:00.000Z'));

    expect(hostConfig.target).toEqual({
      mode: 'runtime-pointer',
      url: 'about:blank',
      hmrStrategy: 'none',
      pointer: {
        value: 'naddr1test',
        relays: ['wss://relay.example'],
        blossomServers: ['https://blossom.example'],
        maxWaitMs: 2500,
      },
    });
    expect(hostConfig.runtime).toMatchObject({
      host: 'static',
      port: 0,
      readyTimeoutMs: 1,
    });
  });

  it('passes an explicit simulation override through to the static runtime', () => {
    const hostConfig = createPajaRuntimeHostConfig({
      simulation: {
        relay: { mode: 'live', urls: ['wss://relay.example'] },
        upload: { mode: 'blossom', servers: ['https://blossom.example'] },
      },
    }, new Date('2026-06-30T00:00:00.000Z'));

    expect(hostConfig.simulation.relay).toMatchObject({
      mode: 'live',
      urls: ['wss://relay.example'],
    });
    expect(hostConfig.simulation.upload).toMatchObject({
      mode: 'blossom',
      servers: ['https://blossom.example'],
    });
  });

  it('carries host CSP through the serialized runtime configuration', () => {
    const csp = {
      connectOrigins: ['https://api.example'],
      directives: { 'media-src': ['blob:'], 'img-src': ["'none'"] },
    };
    const config = createPajaRuntimeHostConfig({ csp });
    expect(JSON.parse(JSON.stringify(config)).csp).toEqual(csp);
  });

  it('normalizes fixed identity and disabled capability modes', () => {
    const pubkey = '1'.repeat(64);
    const options = normalizePajaOptions({
      targetUrl: 'http://127.0.0.1:5173',
      simulation: {
        capabilities: { domains: { relay: false, upload: false, intent: false } },
        identity: { mode: 'fixed', pubkey },
        relay: { mode: 'disabled' },
        upload: { mode: 'disabled' },
        intent: { enabled: false },
        theme: { mode: 'light' },
      },
    });

    expect(options.simulation.identity).toEqual({ mode: 'fixed', pubkey });
    expect(options.simulation.relay.mode).toBe('disabled');
    expect(options.simulation.upload.mode).toBe('disabled');
    expect(options.simulation.intent.enabled).toBe(false);
    expect(options.simulation.theme.mode).toBe('light');
    expect(options.simulation.capabilities.disabledDomains).toEqual(expect.arrayContaining(['relay', 'outbox', 'upload', 'intent']));
  });

  it('keeps the memory storage fixture unadvertised', () => {
    const options = normalizePajaOptions({
      targetUrl: 'http://127.0.0.1:5173',
      simulation: { storage: { mode: 'memory' } },
    });

    expect(options.simulation.storage.mode).toBe('memory');
    expect(options.simulation.capabilities.disabledDomains).toContain('storage');
  });

  it('rejects invalid fixed identity config before serving', () => {
    expect(() => normalizePajaOptions({
      targetUrl: 'http://127.0.0.1:5173',
      simulation: { identity: { mode: 'fixed', pubkey: 'short' } },
    })).toThrow(/identity.pubkey/);
  });

  it.each([
    ['relative', 'relay.example'],
    ['HTTP', 'https://relay.example'],
    ['credentials', 'wss://user:secret@relay.example'],
  ])('rejects %s live relay URLs before advertising relay access', (_case, url) => {
    expect(() => normalizePajaOptions({
      targetUrl: 'http://127.0.0.1:5173',
      simulation: { relay: { mode: 'live', urls: [url] } },
    })).toThrow(/live relay URLs/);
  });

  it('normalizes shell-owned Blossom upload policy and keeps memory as the default simulator', () => {
    const defaults = normalizePajaOptions({ targetUrl: 'http://127.0.0.1:5173' });
    const blossom = normalizePajaOptions({
      targetUrl: 'http://127.0.0.1:5173',
      simulation: {
        upload: {
          mode: 'blossom',
          servers: [
            'https://blossom.example/',
            'https://blossom.example',
            'http://127.12.0.4:3000/',
            'http://[::1]:3001/',
          ],
          maxBytes: 4096,
          mimeTypes: ['image/png', 'application/pdf'],
        },
      },
    });

    expect(defaults.simulation.upload).toMatchObject({ mode: 'memory', rail: 'dev-memory' });
    expect(blossom.simulation.upload).toEqual({
      mode: 'blossom',
      servers: [
        'https://blossom.example',
        'http://127.12.0.4:3000',
        'http://[::1]:3001',
      ],
      discoverServers: true,
      maxBytes: 4096,
      mimeTypes: ['image/png', 'application/pdf'],
    });
  });

  it.each([
    ['non-loopback HTTP', { servers: ['http://blossom.example'] }],
    ['credentials', { servers: ['https://user:secret@blossom.example'] }],
    ['empty server', { servers: ['  '] }],
    ['zero byte limit', { maxBytes: 0 }],
    ['empty MIME type', { mimeTypes: [''] }],
  ])('rejects invalid Blossom policy: %s', (_case, upload) => {
    expect(() => normalizePajaOptions({
      targetUrl: 'http://127.0.0.1:5173',
      simulation: { upload: { mode: 'blossom', ...upload } },
    })).toThrow(/upload/i);
  });

  it('validates config-file settings and embeds only browser-scope values in the host page', () => {
    const options = normalizePajaOptions({
      targetUrl: 'http://127.0.0.1:5173',
      settings: { 'relay.liveQueryWaitMs': 9000, 'server.resourceTimeoutMs': 60_000 },
    });
    expect(options.settings).toEqual({ 'relay.liveQueryWaitMs': 9000, 'server.resourceTimeoutMs': 60_000 });
    expect(createPajaHostConfig(options).settings).toEqual({ 'relay.liveQueryWaitMs': 9000 });
    expect(createPajaHostConfig(normalizePajaOptions({ targetUrl: 'http://127.0.0.1:5173' }))).not.toHaveProperty('settings');
    expect(createPajaRuntimeHostConfig({ settings: { 'fs.maxWatchCount': 4 } }).settings).toEqual({ 'fs.maxWatchCount': 4 });
  });

  it('rejects unknown or out-of-range config-file settings instead of clamping', () => {
    expect(() => normalizePajaOptions({
      targetUrl: 'http://127.0.0.1:5173',
      settings: { 'fs.maxWatchCount': 0, 'relay.tyop': 1 },
    })).toThrow('Invalid settings: fs.maxWatchCount: Use a value from 1 to 256.; relay.tyop: unknown setting');
  });
});

describe('frame-creation lock warning (KEHTO_PAJA_FRAME_LOCK_WEAKENED)', () => {
  it('defaults to on and stays quiet there', () => {
    expect(DEFAULT_NESTED_CONTEXT_LOCK_SETTING).toBe('on');
    expect(describeNestedContextLockRisk('on')).toBeNull();
  });

  it('gives off and auto a strong, specific warning', () => {
    expect(describeNestedContextLockRisk('off')).toMatch(/^SECURITY WARNING: the frame-creation lock is OFF\./);
    expect(describeNestedContextLockRisk('off')).toContain('exfiltrate private data');
    expect(describeNestedContextLockRisk('auto')).toMatch(/^SECURITY WARNING: the frame-creation lock is limited/);
    expect(describeNestedContextLockRisk('auto')).toContain('Choose On');
  });
});

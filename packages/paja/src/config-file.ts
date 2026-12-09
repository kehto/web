import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

import { rebasePajaExtensions } from './extensions.js';

import type { PajaRawOptions } from './options.js';
import type { PajaSimulationRawOptions } from './simulation.js';
import { PajaSimulationError } from './simulation.js';

/**
 * Load a JSON Paja config file from disk.
 *
 * @param configPath - Path to a JSON config file.
 * @returns Raw options parsed from the config file.
 */
export function loadPajaConfigFile(configPath: string): PajaRawOptions {
  const resolved = resolve(configPath);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(resolved, 'utf8'));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new PajaSimulationError(`Unable to read --config "${configPath}": ${detail}`);
  }

  if (!isRecord(parsed)) {
    throw new PajaSimulationError(`Invalid --config "${configPath}": expected a JSON object.`);
  }
  if (isRecord(parsed.simulation) && Object.prototype.hasOwnProperty.call(parsed.simulation, 'firewall')) {
    throw new PajaSimulationError('simulation.firewall was removed; approve exact scopes in Paja Firewall grants.');
  }

  const raw = parsed as PajaRawOptions;
  // Extension module paths are relative to the config file, not the cwd.
  const extensions = rebasePajaExtensions(raw.extensions, (modulePath) =>
    isAbsolute(modulePath) ? modulePath : resolve(dirname(resolved), modulePath));
  return extensions ? { ...raw, extensions } : raw;
}

/**
 * Resolve raw options by merging an optional config file with explicit values.
 *
 * @param raw - CLI/config options, optionally including `configPath`.
 * @returns Raw options with config-file defaults applied.
 */
export function resolvePajaRawOptions(raw: PajaRawOptions): PajaRawOptions {
  if (!raw.configPath?.trim()) return raw;
  return mergePajaRawOptions(loadPajaConfigFile(raw.configPath), raw);
}

/**
 * Merge two raw Paja option objects, with override values taking precedence.
 *
 * @param base - Base options, usually from a config file.
 * @param override - Explicit options, usually from CLI args.
 * @returns Merged raw options.
 */
export function mergePajaRawOptions(
  base: PajaRawOptions,
  override: PajaRawOptions,
): PajaRawOptions {
  return {
    targetUrl: override.targetUrl ?? base.targetUrl,
    command: override.command ?? base.command,
    host: override.host ?? base.host,
    port: override.port ?? base.port,
    readyTimeoutMs: override.readyTimeoutMs ?? base.readyTimeoutMs,
    configPath: override.configPath ?? base.configPath,
    experimental: override.experimental ?? base.experimental,
    simulation: mergeSimulationOptions(base.simulation, override.simulation),
    ...(override.extensions ?? base.extensions ? { extensions: override.extensions ?? base.extensions } : {}),
    ...(base.settings || override.settings ? { settings: { ...base.settings, ...override.settings } } : {}),
  };
}

function mergeSimulationOptions(
  base: PajaSimulationRawOptions | undefined,
  override: PajaSimulationRawOptions | undefined,
): PajaSimulationRawOptions | undefined {
  if ((base && Object.prototype.hasOwnProperty.call(base, 'firewall'))
    || (override && Object.prototype.hasOwnProperty.call(override, 'firewall'))) {
    throw new PajaSimulationError('simulation.firewall was removed; approve exact scopes in Paja Firewall grants.');
  }
  if (!base) return override;
  if (!override) return base;

  return {
    capabilities: {
      ...base.capabilities,
      ...override.capabilities,
      domains: {
        ...base.capabilities?.domains,
        ...override.capabilities?.domains,
      },
    },
    acl: { ...base.acl, ...override.acl },
    identity: { ...base.identity, ...override.identity },
    relay: { ...base.relay, ...override.relay },
    storage: { ...base.storage, ...override.storage },
    cache: { ...base.cache, ...override.cache },
    upload: { ...base.upload, ...override.upload },
    media: { ...base.media, ...override.media },
    notifications: { ...base.notifications, ...override.notifications },
    config: {
      ...base.config,
      ...override.config,
      values: { ...base.config?.values, ...override.config?.values },
    },
    theme: {
      ...base.theme,
      ...override.theme,
      values: { ...base.theme?.values, ...override.theme?.values },
    },
    intent: { ...base.intent, ...override.intent },
    cvm: { ...base.cvm, ...override.cvm },
    multiplayer: override.multiplayer ?? base.multiplayer,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

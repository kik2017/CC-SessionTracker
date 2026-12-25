// The dashboard's own choices, kept in config.json in the data folder (SCHEMA.md 7.6).
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { plainly, writeWhole } from './hooks.mjs';

// Only these two are kept, and only a real `true` turns one on.
const clean = config => ({ codex: config?.codex === true, onboarded: config?.onboarded === true });
const configFile = dataDir => join(dataDir, 'config.json');

/** The stored choices. A file that is missing or broken gives the defaults: everything off. */
export function loadConfig(dataDir) {
  try { return clean(JSON.parse(readFileSync(configFile(dataDir), 'utf8'))); } catch { return clean(); }
}

/** Stores the choices, whole or not at all, for this user only. Returns what was stored; throws when it cannot. */
export function saveConfig(dataDir, config) {
  const kept = clean(config);
  plainly(configFile(dataDir), 'change', () => {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    writeWhole(configFile(dataDir), `${JSON.stringify(kept, null, 2)}\n`, 0o600);
  });
  return kept;
}

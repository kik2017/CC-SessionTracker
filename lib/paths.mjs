// Where things live on each system. Everything is worked out from the arguments, so it can be tested.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const DEFAULT_PORT = 58431;

export function readPort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : DEFAULT_PORT;
}

// Claude Code keeps its user settings and session files here. It moves them when CLAUDE_CONFIG_DIR is set.
export function claudeDir(env = process.env, home = homedir()) {
  return env.CLAUDE_CONFIG_DIR ? resolve(env.CLAUDE_CONFIG_DIR) : join(home, '.claude');
}

// CCDASH_SETTINGS points install and remove at another file, for trying them on a copy.
export function settingsFile(env = process.env, home = homedir()) {
  return env.CCDASH_SETTINGS ? resolve(env.CCDASH_SETTINGS) : join(claudeDir(env, home), 'settings.json');
}

// The log's folder: CCDASH_DATA, else data/ beside the code if a log is already there, else the home folder,
// so that replacing or deleting the program does not lose the history.
export function dataDir(appDir, env = process.env, home = homedir()) {
  if (env.CCDASH_DATA) return resolve(env.CCDASH_DATA);
  const beside = join(appDir, 'data');
  return existsSync(join(beside, 'events.jsonl')) ? beside : join(home, '.cc-dashboard', 'data');
}

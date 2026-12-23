// Where things live on each system. Everything is worked out from the arguments, so it can be tested.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path, { join, resolve } from 'node:path';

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

// Transcript paths arrive in hook payloads, and anyone who can reach the port can send one. A file is only
// ever touched inside these folders: Claude Code's own, and those named in CCDASH_TRANSCRIPT_ROOTS
// (separated like PATH: ";" on Windows, ":" elsewhere).
export function transcriptRoots(env = process.env, home = homedir()) {
  const extra = (env.CCDASH_TRANSCRIPT_ROOTS ?? '').split(path.delimiter).filter(Boolean);
  return [claudeDir(env, home), ...extra].filter(p => !NETWORK.test(p)).map(p => resolve(p));
}

// Two leading separators: a UNC path (\\host\share) or a device path (\\?\, \\.\). Looking at one can
// send the user's Windows sign-in to another computer, so no root makes one acceptable.
const NETWORK = /^[\\/]{2}/;
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:[.:]|$)/i;

/** Whether a path may be read: absolute, local, and inside one of the folders. Judged from the text alone. */
export function isAllowedPath(file, roots, system = path) {
  if (typeof file !== 'string' || file.includes('\0') || NETWORK.test(file) || !system.isAbsolute(file)) return false;
  const full = system.resolve(file);
  if (system === path.win32 && full.split('\\').some(part => DEVICE_NAME.test(part))) return false;
  return roots.some(root => {
    const inside = system.relative(root, full);
    return inside !== '' && inside !== '..' && !inside.startsWith(`..${system.sep}`) && !system.isAbsolute(inside);
  });
}

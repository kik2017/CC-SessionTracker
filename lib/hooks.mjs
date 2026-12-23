// Adds or removes the dashboard's hooks in the user-level Claude Code settings.
//
// Hooks from other tools in the same file are never touched: the dashboard's entries are recognised
// by their URL (http hooks) or by the hook-forward.mjs path (the SessionStart hook).
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT, readPort, settingsFile } from './paths.mjs';

const APP_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// Every event the dashboard listens to. SessionStart cannot be an HTTP hook, so it runs a tiny
// forwarder script in the background (async), which never delays the session.
export const HTTP_EVENTS = [
  'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure',
  'PermissionRequest', 'PermissionDenied', 'Notification',
  'SubagentStart', 'SubagentStop', 'Stop', 'StopFailure', 'SessionEnd',
  'TaskCreated', 'TaskCompleted', 'TeammateIdle',
];

const USAGE = `usage: cc-dashboard hooks show | install | remove [--port N]
   or: node hooks.mjs show | install | remove [--port N]
  show     print what install would add; changes nothing
  install  back up settings.json, then add the hooks
  remove   back up settings.json, then remove only the dashboard's hooks`;

const slashes = p => (process.platform === 'win32' ? p.replace(/\\/g, '/') : p);
const hookUrl = port => `http://127.0.0.1:${port}/hook`;
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);

// npx runs the program from npm's cache, which npm may clear or replace. The SessionStart hook holds a
// path, so from there it gets its own copy of the forwarder in a folder that stays.
export function forwarderPath(appDir = APP_DIR, home = os.homedir()) {
  const inCache = /[\\/]_npx[\\/]/.test(appDir);
  return slashes(path.join(inCache ? path.join(home, '.cc-dashboard') : appDir, 'hook-forward.mjs'));
}

// A dashboard installed earlier from another folder (moved, upgraded) is recognised by the folder's name.
const OLD_FORWARDER = /(^|\/)\.?cc-dashboard[^/]*\/(app\/)?hook-forward\.mjs$/i;
const isForwarder = (arg, own) => typeof arg === 'string' && (slashes(arg) === own || OLD_FORWARDER.test(slashes(arg)));

const allHooks = settings => Object.values(isObject(settings.hooks) ? settings.hooks : {})
  .flatMap(groups => (Array.isArray(groups) ? groups : []))
  .flatMap(g => (Array.isArray(g?.hooks) ? g.hooks : []));

// Says whether one hook entry is the dashboard's, given what the file already holds.
function recogniser(settings, port, script) {
  const forwards = h => Array.isArray(h?.args) && h.args.some(a => isForwarder(a, script));
  const ports = new Set([DEFAULT_PORT, port]);
  for (const h of allHooks(settings).filter(forwards)) { // an earlier install on another port
    const i = h.args.indexOf('--port');
    if (i >= 0) ports.add(readPort(h.args[i + 1]));
  }
  const urls = new Set([...ports].map(hookUrl));
  return h => !!h && (urls.has(h.url) || forwards(h));
}

export function withoutOurs(settings, isOurs) {
  const out = structuredClone(settings);
  if (!isObject(out.hooks)) return out;
  let removed = false;
  for (const [event, groups] of Object.entries(out.hooks)) {
    if (!Array.isArray(groups) || !groups.some(g => Array.isArray(g?.hooks) && g.hooks.some(isOurs))) continue;
    removed = true;
    const kept = groups.flatMap(g => {
      if (!Array.isArray(g?.hooks) || !g.hooks.some(isOurs)) return [g];
      const rest = g.hooks.filter(h => !isOurs(h));
      return rest.length ? [{ ...g, hooks: rest }] : [];
    });
    if (kept.length) out.hooks[event] = kept;
    else delete out.hooks[event];
  }
  if (removed && Object.keys(out.hooks).length === 0) delete out.hooks;
  return out;
}

const startGroup = (port, script) => ({
  hooks: [{
    type: 'command',
    command: slashes(process.execPath),
    args: [script, ...(port === DEFAULT_PORT ? [] : ['--port', String(port)])],
    async: true,
    timeout: 5,
  }],
});
// timeout is in seconds. No decision is ever returned, and a failed HTTP hook is non-blocking.
const httpGroup = port => ({ hooks: [{ type: 'http', url: hookUrl(port), timeout: 2 }] });

function withOurs(settings, isOurs, port, script) {
  const out = withoutOurs(settings, isOurs); // so install twice does not duplicate
  out.hooks ??= {};
  (out.hooks.SessionStart ??= []).push(startGroup(port, script));
  for (const event of HTTP_EVENTS) (out.hooks[event] ??= []).push(httpGroup(port));
  return out;
}

// Two settings mean the same when only key order or empty hook lists differ.
function canonical(settings) {
  const copy = structuredClone(settings);
  if (isObject(copy.hooks)) {
    for (const [event, groups] of Object.entries(copy.hooks)) {
      if (Array.isArray(groups) && !groups.length) delete copy.hooks[event];
    }
    if (!Object.keys(copy.hooks).length) delete copy.hooks;
  }
  return JSON.stringify(copy, (_, v) => (isObject(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
}

function parse(text) {
  const value = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!isObject(value)) throw new Error('the file does not hold a JSON object');
  return value;
}

// Keeps the file's own line endings, indentation, final newline and byte-order mark.
function render(settings, text) {
  const eol = text?.includes('\r\n') ? '\r\n' : '\n';
  const indent = /\n([ \t]+)\S/.exec(text ?? '')?.[1] ?? '  ';
  const body = JSON.stringify(settings, null, indent).replace(/\n/g, eol);
  const newline = text === null || text.endsWith('\n') ? eol : '';
  return (text?.startsWith('\uFEFF') ? '\uFEFF' : '') + body + newline;
}

// Windows refuses to replace a file while another program holds it open, usually only for a moment.
function replace(from, to) {
  for (let i = 1; ; i++) {
    try { return fs.renameSync(from, to); } catch (err) {
      if (i > 8 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * i);
    }
  }
}

// Writes a file whole or not at all: into a new file beside it, then renamed over it, so a crash or a full
// disk leaves the old one. A symbolic link stays a link, permissions are kept, a read-only file is refused.
function writeWhole(file, data) {
  let target = file;
  let mode;
  try {
    target = fs.realpathSync(file);
    fs.accessSync(target, fs.constants.W_OK);
    mode = fs.statSync(target).mode & 0o7777;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) { // a link to a file not yet there
      target = path.resolve(path.dirname(file), fs.readlinkSync(file));
    }
  }
  const temp = `${target}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    const handle = fs.openSync(temp, 'wx', mode);
    try {
      fs.writeFileSync(handle, data);
      if (mode !== undefined) fs.fchmodSync(handle, mode); // the umask may have narrowed it
      fs.fsyncSync(handle);
    } finally { fs.closeSync(handle); }
    replace(temp, target);
  } catch (err) {
    fs.rmSync(temp, { force: true });
    throw err;
  }
}

// Never overwrites an earlier backup, even two in the same second.
function backup(file) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
  for (let i = 0; ; i++) {
    const dest = `${file}.bak-ccdash-${stamp}${i ? `-${i}` : ''}`;
    try {
      fs.copyFileSync(file, dest, fs.constants.COPYFILE_EXCL);
      return dest;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

// The newest backup from before the dashboard was added, and whether one of them says what `after` says.
// Writing that one back restores the file byte for byte.
function cleanBackups(file, after, port, script) {
  const prefix = `${path.basename(file)}.bak-ccdash-`;
  const names = fs.readdirSync(path.dirname(file)).filter(n => n.startsWith(prefix))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  let any = false;
  for (const name of names) {
    try {
      const bytes = fs.readFileSync(path.join(path.dirname(file), name));
      const old = parse(bytes.toString('utf8'));
      if (canonical(withoutOurs(old, recogniser(old, port, script))) !== canonical(old)) continue;
      any = true;
      if (canonical(old) === canonical(after)) return { any, match: bytes };
    } catch { /* an unreadable backup is no use */ }
  }
  return { any, match: null };
}

function portFrom(args, env) {
  if (!args.length) return readPort(env.CCDASH_PORT);
  const value = args.length === 2 && args[0] === '--port' ? args[1]
    : args.length === 1 && args[0].startsWith('--port=') ? args[0].slice(7) : null;
  if (value === null || String(readPort(value)) !== value) throw new Error(`cannot use "${args.join(' ')}"\n${USAGE}`);
  return Number(value);
}

/** True when the settings file holds any of the dashboard's hooks. Never throws. */
export function hooksInstalled(env = process.env) {
  try {
    const settings = parse(fs.readFileSync(settingsFile(env), 'utf8'));
    return allHooks(settings).some(recogniser(settings, readPort(env.CCDASH_PORT), forwarderPath()));
  } catch { return false; }
}

/** `hooks show|install|remove`. Returns the exit code. */
export function runHooks(argv, env = process.env) {
  const [mode, ...rest] = argv;
  if (!['show', 'install', 'remove'].includes(mode)) {
    console.log(USAGE);
    return mode === undefined || mode === '--help' || mode === '-h' ? 0 : 1;
  }
  const file = settingsFile(env);
  try {
    const port = portFrom(rest, env);
    const script = forwarderPath();
    let text = null; // null: there is no settings file yet
    try { text = fs.readFileSync(file, 'utf8'); } catch (err) { if (err.code !== 'ENOENT') throw err; }
    const before = text === null ? {} : parse(text);
    const isOurs = recogniser(before, port, script);

    if (mode === 'show') {
      console.log(`File: ${file}${text === null ? ' (does not exist yet; install creates it)' : ''}`);
      console.log(`\nAdded to "hooks.SessionStart" (one extra entry):\n${JSON.stringify(startGroup(port, script), null, 2)}`);
      console.log(`\nAdded to each of these ${HTTP_EVENTS.length} events (one extra entry each):\n  ${HTTP_EVENTS.join(', ')}\n${JSON.stringify(httpGroup(port), null, 2)}`);
      const missing = HTTP_EVENTS.filter(e => !before.hooks?.[e]);
      console.log(`\nEvents that have no hooks today and get a new key: ${missing.join(', ') || 'none'}`);
      console.log('Nothing else in the file changes.');
      return 0;
    }

    if (mode === 'install') {
      const after = withOurs(before, isOurs, port, script);
      const own = slashes(path.join(APP_DIR, 'hook-forward.mjs'));
      if (script !== own) { // run by npx
        fs.mkdirSync(path.dirname(script), { recursive: true });
        writeWhole(script, fs.readFileSync(own));
      }
      if (text !== null && canonical(after) === canonical(before)) {
        console.log(`The dashboard's hooks are already in ${file}. Nothing changed.`);
      } else {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const saved = text === null ? null : backup(file);
        writeWhole(file, render(after, text));
        console.log(`Installed dashboard hooks in ${file}`);
        console.log(saved ? `Backup of the previous file: ${saved}` : 'There was no settings file before, so there is no backup.');
      }
      if (before.disableAllHooks === true) console.log('Note: this file has "disableAllHooks": true, so no hook runs until you change that.');
      if (before.allowedHttpHookUrls) console.log(`Note: this file has "allowedHttpHookUrls". Add ${hookUrl(port)} to it, or the hooks are not sent.`);
      return 0;
    }

    const after = withoutOurs(before, isOurs);
    if (text === null || canonical(after) === canonical(before)) {
      console.log(`No dashboard hooks in ${file}. Nothing changed.`);
      return 0;
    }
    const clean = cleanBackups(file, after, port, script);
    const saved = backup(file);
    const createdByUs = !clean.any && canonical(after) === '{}' && !fs.lstatSync(file).isSymbolicLink();
    if (createdByUs) fs.unlinkSync(file);
    else writeWhole(file, clean.match ?? render(after, text));
    console.log(`Removed dashboard hooks from ${file}`);
    if (createdByUs) console.log('The file held nothing else, so it was deleted, as it did not exist before.');
    else if (clean.match) console.log('The file is exactly as it was before the hooks were added.');
    console.log(`Backup of the previous file: ${saved}`);
    return 0;
  } catch (err) {
    console.error(`${file}: ${err.message}\nYour settings file was not changed.`);
    return 1;
  }
}

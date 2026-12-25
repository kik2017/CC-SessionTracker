// Adds or removes the dashboard's hooks in the user-level settings of Claude Code, and in Codex's hooks.json.
//
// Hooks from other tools in the same file are never touched: the dashboard's entries are recognised
// by their URL (Claude Code's http hooks) or by the hook-forward.mjs path (its SessionStart hook, and
// every Codex hook).
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PORT, claudeDir, readPort, settingsFile } from './paths.mjs';

const APP_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// Every event the dashboard listens to. SessionStart cannot be an HTTP hook, so it runs a tiny
// forwarder script in the background (async), which never delays the session.
export const HTTP_EVENTS = [
  'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure',
  'PermissionRequest', 'PermissionDenied', 'Notification',
  'SubagentStart', 'SubagentStop', 'Stop', 'StopFailure', 'SessionEnd',
  'TaskCreated', 'TaskCompleted', 'TeammateIdle',
];

// Claude Code sends Interrupt when Esc ends a turn. A version before this one that finds the name in the
// settings file warns at the start of every session, so it is added only when every Claude Code in recent use
// here is new enough (see claudeVersion). It is never part of what counts as connected.
export const INTERRUPT_SINCE = '2.1.335';

// Codex writes everything else into its session files. PermissionRequest is the one thing only a hook can
// tell; the other two make the dashboard look at a session's file at once instead of a little later.
export const CODEX_EVENTS = ['PermissionRequest', 'SessionStart', 'Stop'];

const USAGE = `usage: cc-dashboard hooks show | install | remove [--tool claude|codex] [--port N]
   or: node hooks.mjs show | install | remove [--tool claude|codex] [--port N]
  show     print what install would add; changes nothing
  install  back up the file, then add the hooks
  remove   back up the file, then remove only the dashboard's hooks
  --tool   claude: Claude Code's settings.json (the default); codex: Codex's hooks.json`;

const TRUST = 'Codex runs new or changed hooks only after you trust them once: type /hooks in the terminal, or open Settings > Hooks in the app.';

const slashes = p => (process.platform === 'win32' ? p.replace(/\\/g, '/') : p);
const hookUrl = port => `http://127.0.0.1:${port}/hook`;
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);

// Codex keeps its settings and session files here. CCDASH_CODEX_HOOKS points install and remove at another
// file, for trying them on a copy.
export function codexDir(env = process.env, home = os.homedir()) {
  return env.CODEX_HOME ? path.resolve(env.CODEX_HOME) : path.join(home, '.codex');
}
export function codexHooksFile(env = process.env, home = os.homedir()) {
  return env.CCDASH_CODEX_HOOKS ? path.resolve(env.CCDASH_CODEX_HOOKS) : path.join(codexDir(env, home), 'hooks.json');
}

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
const hooksOn = (settings, event) => allHooks({ hooks: { [event]: settings.hooks?.[event] } });

// ---- which Claude Code is in use ----

const RECENT_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_LOOKED = 5000;
const MAX_READ = 30;
const TAIL = 256 * 1024;
const KEEP_MS = 60_000;
const answers = new Map(); // projects folder -> { at, version }

const compareVersions = (a, b) => {
  const [x, y] = [a, b].map(v => v.split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};
const newEnough = version => version !== null && compareVersions(version, INTERRUPT_SINCE) >= 0;

const entries = dir => {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
};

// The transcripts directly inside each project folder that changed since `since`, newest first. Agents'
// transcripts lie deeper and are not looked at.
function recentTranscripts(projects, since) {
  const found = [];
  let looked = 0;
  for (const folder of entries(projects)) {
    if (!folder.isDirectory() && !folder.isSymbolicLink()) continue;
    const dir = path.join(projects, folder.name);
    for (const { name } of entries(dir)) {
      if (!name.endsWith('.jsonl')) continue;
      if (looked++ >= MAX_LOOKED) return found.sort((a, b) => b.changed - a.changed);
      try {
        const file = path.join(dir, name);
        const stat = fs.statSync(file);
        if (stat.isFile() && stat.mtimeMs >= since) found.push({ file, changed: stat.mtimeMs });
      } catch { /* gone, or not ours to look at */ }
    }
  }
  return found.sort((a, b) => b.changed - a.changed);
}

// The "version" of the last line that has one at its top level, from the end of the file only. Nothing else
// of the line is used.
function lastVersion(file) {
  const handle = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(handle);
    const start = Math.max(0, size - TAIL);
    const buffer = Buffer.alloc(size - start);
    const lines = buffer.toString('utf8', 0, fs.readSync(handle, buffer, 0, buffer.length, start)).split('\n');
    if (start > 0) lines.shift(); // the end of a line that began before what was read
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"version"')) continue;
      try {
        const version = JSON.parse(lines[i])?.version;
        if (typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version)) return version;
      } catch { /* half written, or not JSON */ }
    }
    return null;
  } finally { fs.closeSync(handle); }
}

/**
 * The lowest Claude Code version in recent use, read from the session transcripts, or null when none says.
 * Never throws. The answer is kept for a minute; `fresh` reads again.
 */
export function claudeVersion(env = process.env, { now = Date.now(), fresh = false } = {}) {
  try {
    const projects = path.join(claudeDir(env), 'projects');
    const kept = answers.get(projects);
    if (!fresh && kept && Math.abs(now - kept.at) < KEEP_MS) return kept.version;
    let lowest = null;
    for (const { file } of recentTranscripts(projects, now - RECENT_MS).slice(0, MAX_READ)) {
      let version = null;
      try { version = lastVersion(file); } catch { /* a file nobody can read says nothing */ }
      if (version && (lowest === null || compareVersions(version, lowest) < 0)) lowest = version;
    }
    answers.set(projects, { at: now, version: lowest });
    return lowest;
  } catch { return null; }
}

// What install does about the Interrupt hook: whether it adds it, and whether one of ours is there now.
function interruptPlan({ env, before, isOurs }) {
  const version = claudeVersion(env);
  return { version, add: newEnough(version), there: hooksOn(before, 'Interrupt').some(isOurs) };
}

// The one sentence that says it, "will be" before the install and "was" after.
function interruptSentence({ version, add, there }, tense) {
  const what = `The Interrupt hook, which lets the dashboard see a turn stopped with Esc, ${tense}`;
  const used = `the oldest Claude Code used here in the last 7 days is ${version}`;
  if (add) return `${what} added: ${used}, and the hook needs ${INTERRUPT_SINCE} or later.`;
  const done = there ? 'taken out' : 'left out';
  return version
    ? `${what} ${done}: ${used}, older than the ${INTERRUPT_SINCE} the hook needs.`
    : `${what} ${done}: no Claude Code version could be read from the sessions of the last 7 days, and the hook needs ${INTERRUPT_SINCE} or later.`;
}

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

const httpEvents = plan => (plan.add ? [...HTTP_EVENTS, 'Interrupt'] : HTTP_EVENTS);

function withOurs(settings, isOurs, port, script, plan) {
  const out = withoutOurs(settings, isOurs); // so install twice does not duplicate
  out.hooks ??= {};
  (out.hooks.SessionStart ??= []).push(startGroup(port, script));
  for (const event of httpEvents(plan)) (out.hooks[event] ??= []).push(httpGroup(port));
  return out;
}

// ---- Codex ----

// Codex takes one command line and hands it to a shell: sh on macOS and Linux, and on Windows either
// PowerShell or cmd, whichever the session uses. They do not agree on how to start a program whose path is
// in quotes. Going through "cmd /c call" is a line both read the same way.
export function codexCommand(port, script, node = process.execPath, platform = process.platform) {
  const flags = `--app codex${port === DEFAULT_PORT ? '' : ` --port ${port}`}`;
  if (platform !== 'win32') {
    const quote = p => `'${p.replaceAll("'", "'\\''")}'`;
    return `${quote(node)} ${quote(script)} ${flags}`;
  }
  const paths = [node, script].map(p => p.replaceAll('/', '\\'));
  // PowerShell drops the quotes around a path without spaces, and cmd then trips over more characters
  const odd = paths.find(p => /[$`%^\u201c-\u201e]/.test(p) || (!p.includes(' ') && /[&,;=]/.test(p)));
  if (odd) throw new Error(`a hook cannot run from "${odd}": Windows reads a special character in that path as part of the command. Move it to another folder`);
  return `cmd.exe /d /c call "${paths[0]}" "${paths[1]}" ${flags}`;
}

// The words of a command line, without the quotes codexCommand puts around them.
const words = command => (typeof command === 'string' ? [...command.matchAll(/'((?:[^']|'\\'')*)'|"([^"]*)"|[^\s"']+/g)] : [])
  .map(m => m[1]?.replaceAll("'\\''", "'") ?? m[2] ?? m[0]);

const codexHandler = (port, script) => ({ type: 'command', command: codexCommand(port, script), async: true, timeout: 5 });
const codexRecogniser = (_, port, script) => h => words(h?.command).some(w => isForwarder(w, script));

// Codex remembers which hooks the user trusts by their place in the file (event, group, entry), so an entry
// that moves is no longer trusted and stops running. To leave other tools' hooks where they are, ours is
// replaced where it stands, a new one goes last, and one taken out from before another tool's group leaves
// an empty group behind.
function codexEdit(settings, isOurs, handler) {
  const out = structuredClone(settings);
  if (out.hooks !== undefined && !isObject(out.hooks)) throw new Error('"hooks" in this file is not an object');
  const wanted = new Set(handler ? CODEX_EVENTS : []);
  let changed = false;
  for (const [event, groups] of Object.entries(out.hooks ?? {})) {
    if (!Array.isArray(groups)) throw new Error(`"hooks.${event}" in this file is not a list`);
    const emptied = new Set();
    for (const group of groups) {
      if (!Array.isArray(group?.hooks) || !group.hooks.some(isOurs)) continue;
      changed = true;
      group.hooks = group.hooks.flatMap(h => (!isOurs(h) ? [h] : wanted.delete(event) ? [handler] : []));
      if (!group.hooks.length) emptied.add(group);
    }
    while (emptied.has(groups.at(-1))) groups.pop();
    if (emptied.size && !groups.length) delete out.hooks[event];
  }
  for (const event of wanted) ((out.hooks ??= {})[event] ??= []).push({ hooks: [handler] });
  if (changed && !Object.keys(out.hooks).length) delete out.hooks;
  return out;
}

// ---- both tools ----

const existing = (args, own) => args.some(a => isForwarder(a, own) && fs.existsSync(a));
const portIn = args => (args.includes('--port') ? readPort(args[args.indexOf('--port') + 1]) : DEFAULT_PORT);

const TOOLS = {
  claude: {
    file: settingsFile,
    fileName: 'settings file',
    events: ['SessionStart', ...HTTP_EVENTS],
    recogniser,
    without: withoutOurs,
    with: withOurs,
    // whether an entry of ours would really reach a dashboard on this port
    reaches: (h, port, script) => h.url === hookUrl(port)
      || (Array.isArray(h.args) && existing(h.args, script) && portIn(h.args) === port),
    plan: interruptPlan,
    show: (before, port, script, plan) => [
      `Added to "hooks.SessionStart" (one extra entry):\n${JSON.stringify(startGroup(port, script), null, 2)}`,
      `Added to each of these ${httpEvents(plan).length} events (one extra entry each):\n  ${httpEvents(plan).join(', ')}\n${JSON.stringify(httpGroup(port), null, 2)}`,
      interruptSentence(plan, 'will be'),
      `Events that have no hooks today and get a new key: ${httpEvents(plan).filter(e => !before.hooks?.[e]).join(', ') || 'none'}\nNothing else in the file changes.`,
    ],
    notes: (before, port, plan) => [
      ...(before.disableAllHooks === true ? ['Note: this file has "disableAllHooks": true, so no hook runs until you change that.'] : []),
      ...(before.allowedHttpHookUrls ? [`Note: this file has "allowedHttpHookUrls". Add ${hookUrl(port)} to it, or the hooks are not sent.`] : []),
      ...(plan.add ? [] : [interruptSentence(plan, 'was')]),
    ],
  },
  codex: {
    file: codexHooksFile,
    fileName: 'hooks file',
    events: CODEX_EVENTS,
    recogniser: codexRecogniser,
    without: (settings, isOurs) => codexEdit(settings, isOurs, null),
    with: (settings, isOurs, port, script) => codexEdit(settings, isOurs, codexHandler(port, script)),
    reaches: (h, port, script) => {
      const args = words(h.command);
      return existing(args, script) && args.includes('codex') && portIn(args) === port;
    },
    show: (before, port, script) => [
      `Added to each of these ${CODEX_EVENTS.length} events (one extra entry each):\n  ${CODEX_EVENTS.join(', ')}\n${JSON.stringify({ hooks: [codexHandler(port, script)] }, null, 2)}`,
      `Events that have no hooks today and get a new key: ${CODEX_EVENTS.filter(e => !before.hooks?.[e]).join(', ') || 'none'}\nNothing else in the file changes.`,
      TRUST,
    ],
    notes: before => {
      const extra = Object.keys(before).filter(k => k !== 'hooks' && k !== 'description');
      return [TRUST, ...(extra.length ? [`Note: Codex ignores a hooks file that holds anything but "hooks" and "description". This one also has: ${extra.join(', ')}.`] : [])];
    },
  },
};
/** The tools the installer knows. */
export const TOOL_NAMES = Object.keys(TOOLS);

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
  let value;
  try { value = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (err) { throw new Error(`this file is not valid JSON: ${err.message}`); }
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

// Why a file could not be read or changed, in words that say what to do about it. The system's own code stays
// at the end for bug reports. Null for anything unusual, which keeps its own message.
function reason(err, file, verb) {
  const { code, syscall } = err;
  // On Windows a file that another program holds open cannot be replaced, and that is reported as "not
  // permitted". A read-only one never gets as far as the rename.
  const denied = ['EPERM', 'EACCES', 'EROFS'].includes(code);
  if (code === 'EBUSY' || code === 'ETXTBSY' || (denied && syscall === 'rename' && process.platform === 'win32')) {
    return `Another program is using ${file} or has locked it. Close that program, then try again.`;
  }
  if (denied) return `You are not allowed to ${verb} ${file}: the file or its folder is read-only or protected. Change its permissions, then try again.`;
  if (code === 'ENOSPC' || code === 'EDQUOT') return `The disk is full, so ${file} could not be written. Free some space, then try again.`;
  if (['ENOENT', 'ENOTDIR', 'EEXIST'].includes(code) && err.path) {
    const folder = syscall === 'mkdir' ? err.path : path.dirname(err.path);
    // Node 20 throws here when something on the way to the folder is a file; later versions answer "no entry".
    let there = false;
    try { there = fs.statSync(folder).isDirectory(); } catch { /* not there, or not reachable */ }
    if (!there) {
      return `Cannot ${verb} ${file}: the folder ${folder} does not exist and could not be made. Check the path or create the folder, then try again.`;
    }
  }
  return null;
}

/** Runs `action`, which reads or changes `file`, and puts the common ways it can fail into plain words. */
export function plainly(file, verb, action) {
  try { return action(); } catch (err) {
    let text = null;
    try { text = err.plain ? null : reason(err, file, verb); } catch { /* the error itself matters more */ }
    if (!text) throw err;
    throw Object.assign(new Error(`${text} (${err.code})`, { cause: err }), { code: err.code, plain: true });
  }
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
// disk leaves the old one. A symbolic link stays a link, a read-only file is refused, and permissions are kept
// unless `only` names them.
export function writeWhole(file, data, only) {
  let target = file;
  let mode = only;
  try {
    target = fs.realpathSync(file);
    fs.accessSync(target, fs.constants.W_OK);
    mode ??= fs.statSync(target).mode & 0o7777;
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
const backupName = file => `${file}.bak-ccdash-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}`;
function backup(file) {
  const name = backupName(file);
  for (let i = 0; ; i++) {
    const dest = `${name}${i ? `-${i}` : ''}`;
    try {
      fs.copyFileSync(file, dest, fs.constants.COPYFILE_EXCL);
      return dest;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

// Backs the file up, then changes it. A change that fails leaves the file as it was, so it leaves no new
// backup either. Returns the backup's name.
function changeWithBackup(file, change) {
  fs.accessSync(file, fs.constants.W_OK); // deleting would not mind a read-only file
  const saved = backup(file);
  try { change(); } catch (err) {
    try { fs.rmSync(saved, { force: true }); } catch { /* why the change failed matters more */ }
    throw err;
  }
  return saved;
}

// The newest backup from before the dashboard was added, and whether one of them says what `after` says.
// Writing that one back restores the file byte for byte.
function cleanBackups({ tool, file, port, script }, after) {
  const prefix = `${path.basename(file)}.bak-ccdash-`;
  const names = fs.readdirSync(path.dirname(file)).filter(n => n.startsWith(prefix))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  let any = false;
  for (const name of names) {
    try {
      const bytes = fs.readFileSync(path.join(path.dirname(file), name));
      const old = parse(bytes.toString('utf8'));
      if (canonical(tool.without(old, tool.recogniser(old, port, script))) !== canonical(old)) continue;
      any = true;
      if (canonical(old) === canonical(after)) return { any, match: bytes };
    } catch { /* an unreadable backup is no use */ }
  }
  return { any, match: null };
}

// The file as it is now, and what is needed to change it. Throws when it cannot be read as JSON.
function look(name, { env = process.env, port = readPort(env.CCDASH_PORT) } = {}) {
  if (!TOOL_NAMES.includes(name)) throw new Error(`unknown tool "${name}"`);
  const tool = TOOLS[name];
  const file = tool.file(env);
  const script = forwarderPath();
  let text = null; // null: there is no such file yet
  plainly(file, 'read', () => {
    try { text = fs.readFileSync(file, 'utf8'); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  });
  const before = text === null ? {} : parse(text);
  return { tool, env, file, port, script, text, before, isOurs: tool.recogniser(before, port, script) };
}

// Whether an entry of ours under this event would reach the dashboard.
const reached = ({ tool, before, port, script, isOurs }, event) =>
  hooksOn(before, event).some(h => isOurs(h) && tool.reaches(h, port, script));

const missingEvents = found => found.tool.events.filter(event => !reached(found, event));

// For all of these, `name` is one of TOOL_NAMES and the options are { env, port }. Apart from hooksStatus
// they throw when the file cannot be read or written, and the file is then as it was.

/** What install would add, as `hooks show` prints it. Changes nothing. */
export function previewHooks(name, options) {
  const found = look(name, options);
  const { tool, file, port, script, text, before } = found;
  const exists = text !== null;
  const lines = [`File: ${file}${exists ? '' : ' (does not exist yet; install creates it)'}`, ...tool.show(before, port, script, tool.plan?.(found))];
  return { file, exists, backup: exists ? backupName(file) : null, text: lines.join('\n\n') };
}

/** Which events reach a dashboard on this port: { hooks: "installed" | "partial" | "missing", missing: [event…] }. Never throws. */
export function hooksStatus(name, options) {
  const { events } = TOOLS[name];
  let missing = events;
  try { missing = missingEvents(look(name, options)); } catch { /* a file nobody can read runs no hooks */ }
  return { hooks: !missing.length ? 'installed' : missing.length < events.length ? 'partial' : 'missing', missing: [...missing] };
}

/** Adds the hooks: { file, changed, backup, added: [event…], notes: [text…] }. */
export function installHooks(name, options) {
  const found = look(name, options);
  const { tool, file, port, script, text, before, isOurs } = found;
  const plan = tool.plan?.(found);
  const after = tool.with(before, isOurs, port, script, plan);
  const added = missingEvents(found);
  if (plan?.add && !reached(found, 'Interrupt')) added.push('Interrupt');
  const result = { file, changed: false, backup: null, added, notes: tool.notes(before, port, plan) };
  const own = slashes(path.join(APP_DIR, 'hook-forward.mjs'));
  if (script !== own) { // run by npx
    plainly(script, 'change', () => {
      fs.mkdirSync(path.dirname(script), { recursive: true });
      writeWhole(script, fs.readFileSync(own));
    });
  }
  if (text !== null && canonical(after) === canonical(before)) return result;
  plainly(file, 'change', () => {
    const write = () => writeWhole(file, render(after, text));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (text === null) write();
    else result.backup = changeWithBackup(file, write);
  });
  return { ...result, changed: true };
}

/** Takes only our hooks out: { file, changed, backup, notes: [text…] }. */
export function removeHooks(name, options) {
  const found = look(name, options);
  const { tool, file, text, before, isOurs } = found;
  const after = tool.without(before, isOurs);
  if (text === null || canonical(after) === canonical(before)) return { file, changed: false, backup: null, notes: [] };
  let clean;
  let createdByUs;
  const saved = plainly(file, 'change', () => {
    clean = cleanBackups(found, after);
    createdByUs = !clean.any && canonical(after) === '{}' && !fs.lstatSync(file).isSymbolicLink();
    return changeWithBackup(file, () => {
      if (createdByUs) fs.unlinkSync(file);
      else writeWhole(file, clean.match ?? render(after, text));
    });
  });
  const note = createdByUs ? 'The file held nothing else, so it was deleted, as it did not exist before.'
    : clean.match ? 'The file is exactly as it was before the hooks were added.' : null;
  return { file, changed: true, backup: saved, notes: note ? [note] : [] };
}

/**
 * The Interrupt hook of Claude Code: { version, interrupt }. "on": ours is in the file and reaches this
 * dashboard. Otherwise it is not installed, and "off" means it can be, "old" that the version is too low,
 * "unknown" that no version could be read. Never throws.
 */
export function interruptStatus(options = {}) {
  const version = claudeVersion(options.env);
  let on = false;
  try { on = reached(look('claude', options), 'Interrupt'); } catch { /* a file nobody can read runs no hooks */ }
  const without = version === null ? 'unknown' : newEnough(version) ? 'off' : 'old';
  return { version, interrupt: on ? 'on' : without };
}

/** True when the settings file holds any of the dashboard's hooks, Interrupt aside. Never throws. */
export function hooksInstalled(env = process.env) {
  try {
    const { before, isOurs } = look('claude', { env });
    const { Interrupt, ...rest } = isObject(before.hooks) ? before.hooks : {};
    return allHooks({ hooks: rest }).some(isOurs);
  } catch { return false; }
}

// The words after show, install or remove.
function optionsFrom(args, env) {
  const values = {};
  for (let i = 0; i < args.length; i++) {
    const [, name, , value] = /^--(tool|port)(=(.*))?$/.exec(args[i]) ?? [];
    if (!name || name in values) throw new Error(`cannot use "${args.join(' ')}"`);
    values[name] = value ?? args[++i];
  }
  const { tool = 'claude', port = String(readPort(env.CCDASH_PORT)) } = values;
  if ('tool' in values && !TOOL_NAMES.includes(values.tool)) throw new Error(`--tool needs ${TOOL_NAMES.join(' or ')}, not "${values.tool ?? ''}"`);
  if ('port' in values && String(readPort(values.port)) !== values.port) throw new Error(`cannot use "${args.join(' ')}"`);
  return { name: tool, port: Number(port) };
}

/** `hooks show|install|remove`. Returns the exit code. */
export function runHooks(argv, env = process.env) {
  const [mode, ...rest] = argv;
  if (!['show', 'install', 'remove'].includes(mode)) {
    console.log(USAGE);
    return mode === undefined || mode === '--help' || mode === '-h' ? 0 : 1;
  }
  let name;
  let port;
  try { ({ name, port } = optionsFrom(rest, env)); } catch (err) {
    console.error(`${err.message}\n${USAGE}\nNothing was changed.`);
    return 1;
  }
  try {
    if (mode === 'show') {
      console.log(previewHooks(name, { env, port }).text);
    } else if (mode === 'install') {
      const { file, changed, backup: saved, notes } = installHooks(name, { env, port });
      if (!changed) console.log(`The dashboard's hooks are already in ${file}. Nothing changed.`);
      else {
        console.log(`Installed dashboard hooks in ${file}`);
        console.log(saved ? `Backup of the previous file: ${saved}` : `There was no ${TOOLS[name].fileName} before, so there is no backup.`);
      }
      for (const note of notes) console.log(note);
    } else {
      const { file, changed, backup: saved, notes } = removeHooks(name, { env, port });
      if (!changed) console.log(`No dashboard hooks in ${file}. Nothing changed.`);
      else {
        console.log(`Removed dashboard hooks from ${file}`);
        for (const note of notes) console.log(note);
        console.log(`Backup of the previous file: ${saved}`);
      }
    }
    return 0;
  } catch (err) {
    console.error(`${err.plain ? '' : `${TOOLS[name].file(env)}: `}${err.message}\nYour ${TOOLS[name].fileName} was not changed.`);
    return 1;
  }
}

// Reads Codex session files (SCHEMA.md 7.3, docs/codex-format.md) and turns their records into log events.
// The files are opened for reading only, the format is undocumented, and nothing here may ever throw into
// the server. Message text, command output, diffs and scripts are looked at but never put in an event.
import { existsSync } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { redact } from './normalize.mjs';

const FAST_MS = 1000;           // how often the live files are looked at
const SLOW_EVERY = 5;           // every fifth look also lists the folders for new files
const SWEEP_MS = 60_000;        // how often the folders of the days before yesterday are looked at
const SWEEP_DAYS = 30;          // and how many days back: a thread stays in the folder of the day it began
const OLD_MS = 12 * 3600_000;   // a file whose last record is older than this is not imported
const TOKENS_MS = 2000;         // at most one Tokens event per node in this time
const CHUNK = 4 * 1024 * 1024;
const TAIL = 64 * 1024;         // how much of a file's end is read to find out when it was last written to
const MAX_TAIL = 4 * 1024 * 1024; // and how far that may grow when the last record does not fit
const LIMIT = 4000;             // only this much of a command, script or prompt is looked at

const str = v => (typeof v === 'string' && v ? v : undefined);
const num = v => (Number.isFinite(v) ? v : 0);

// ---- text: everything that ends up in an event goes through here ----

// One redacted line, cut after redacting so a cut can never leave half a secret unrecognised.
const line = (v, max) => (str(v) && redact(v.replace(/\s+/g, ' ').trim()).slice(0, max)) || undefined;
const firstLine = (text, max) => line(text.split('\n').find(l => l.trim()), max);
// Names of tools, servers and reasons: identifiers, so anything else in them is replaced.
const word = (v, max = 80) => str(v)?.replace(/[^\w.:-]+/g, '_').slice(0, max);

// The editor and the desktop app put their own context in front of what was typed.
const REQUEST = '## My request for Codex:';

function promptOf(content) {
  for (const part of Array.isArray(content) ? content : []) {
    if (part?.type !== 'text' || !str(part.text)) continue;
    const at = part.text.lastIndexOf(REQUEST);
    const asked = (at < 0 ? part.text : part.text.slice(at + REQUEST.length)).trimStart().slice(0, LIMIT);
    // a line that is only a tag, such as <task>, says nothing
    const text = firstLine(asked.replace(/^[ \t]*<\/?[\w-]+>[ \t]*$/gm, ''), 120);
    if (text) return text;
  }
}

const SHELL = new Set(['exec', 'exec_command', 'shell', 'shell_command', 'local_shell', 'container.exec']);

// The command itself out of ["powershell.exe", "-Command", "…"] or ["bash", "-lc", "…"].
function commandText(command) {
  if (!Array.isArray(command)) return str(command);
  const args = command.filter(a => typeof a === 'string');
  const flag = args.findIndex(a => /^(-l?c|-command|\/c)$/i.test(a));
  // an argument with a space is quoted, so that a secret in it is redacted whole
  return flag > 0 ? args.slice(flag + 1).join(' ') : args.map(a => (/\s/.test(a) ? `"${a}"` : a)).join(' ');
}

const pathList = paths => line(paths.slice(0, 10).join(', '), 100) ?? '';
const patchPaths = patch => [...patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.{1,300})/gm)].map(m => m[1].trim());

// Only the first line of a command: the lines after it can be the content of a file.
function shellCall(command) {
  const text = commandText(command) ?? '';
  if (text.includes('*** Begin Patch')) return { name: 'Patch', summary: pathList(patchPaths(text)) };
  return { name: 'Shell', summary: firstLine(text.slice(0, LIMIT), 100) ?? '' };
}

const ESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' };
const unescape = text => text.replace(/\\(?:u\{([0-9a-f]{1,6})\}|u([0-9a-f]{4})|x([0-9a-f]{2})|\r?\n|([\s\S]))/gi,
  (_, long, four, two, one) => {
    const code = long ?? four ?? two;
    if (code) return parseInt(code, 16) <= 0x10ffff ? String.fromCodePoint(parseInt(code, 16)) : '';
    return one ? ESCAPES[one] ?? one : '';
  });

// The value of the JavaScript string that starts at `at`. Undefined when what is there is not a string.
function literal(script, at) {
  const [, raw, quote] = /^\s*(String\.raw)?(["'`])/.exec(script.slice(at, at + 40)) ?? [];
  if (!quote) return undefined;
  const start = script.indexOf(quote, at) + 1;
  let end = start;
  while (end < script.length && script[end] !== quote) end += script[end] === '\\' ? 2 : 1;
  const text = script.slice(start, end);
  return raw ? text : unescape(text);
}

// Codex may run its tools from a small script: exec("await tools.exec_command({ cmd: \"…\" })").
// The script itself is never stored. When the command or the paths are not written out in it, the summary
// stays empty until the finished item says what ran. Most real scripts name no tool, for a reason not yet
// known: a cmd: "…" in one still counts as its command, and without that the call is `unsure`, so that the
// item gives the name too.
function scriptCall(script) {
  const tool = /\btools\.([\w$]{1,120})\s*\(/.exec(script);
  if (!tool || SHELL.has(tool[1])) {
    const from = tool ? tool.index : 0;
    const key = /["'\s{,](?:cmd|command)["']?\s*:/.exec(script.slice(from, from + LIMIT));
    const command = key && literal(script, from + key.index + key[0].length);
    return { ...shellCall(command ?? ''), unsure: !tool && !command };
  }
  if (tool[1] !== 'apply_patch') return { name: word(tool[1]), summary: '' };
  const begin = script.indexOf('*** Begin Patch');
  const quote = begin < 0 ? -1 : Math.max(...['"', "'", '`'].map(q => script.lastIndexOf(q, begin)));
  const raw = quote >= 10 && script.slice(quote - 10, quote) === 'String.raw';
  const patch = quote < 0 ? undefined : literal(script, raw ? quote - 10 : quote);
  return { name: 'Patch', summary: pathList(patchPaths(patch ?? '')) };
}

function describeCall(p) {
  const name = str(p.name) ?? '';
  const input = str(p.input);
  if (p.type === 'custom_tool_call' && name === 'exec') return { ...scriptCall(input ?? ''), script: true };
  if (p.type === 'local_shell_call') return shellCall(p.action?.command);
  let args = {};
  if (str(p.arguments)) try { args = JSON.parse(p.arguments) ?? {}; } catch { /* no summary then */ }
  if (name === 'apply_patch') return { name: 'Patch', summary: pathList(patchPaths(input ?? str(args.input) ?? '')) };
  const server = str(p.namespace);
  if (SHELL.has(name) && !server?.startsWith('mcp__')) return shellCall(args.cmd ?? args.command ?? input);
  return { name: word(server?.startsWith('mcp__') ? `${server}__${name}` : name, 120) ?? 'tool', summary: '' };
}

// What a finished item says about the call it belongs to.
function describeItem(item) {
  const bad = ['failed', 'declined'].includes(item.status) ? item.status : undefined;
  const ms = item.duration && Math.round(num(item.duration.secs) * 1000 + num(item.duration.nanos) / 1e6);
  if (item.type === 'CommandExecution') {
    const code = Number.isInteger(item.exit_code) && item.exit_code !== 0 ? `exit code ${item.exit_code}` : undefined;
    return { ...shellCall(item.command), ms, error: bad === 'declined' ? bad : code ?? bad };
  }
  if (item.type === 'FileChange') return { name: 'Patch', summary: pathList(Object.keys(item.changes ?? {})), ms, error: bad };
  if (item.type === 'McpToolCall') {
    return {
      name: word(`mcp__${str(item.server)?.replace(/^mcp__/, '')}__${item.tool}`, 120), summary: '', ms,
      error: bad ?? (item.result?.isError === true ? 'failed' : undefined),
    };
  }
}

// ---- who a thread is ----

const SURFACES = {
  'codex desktop': 'desktop', 'codex-tui': 'cli', codex_cli_rs: 'cli', codex_exec: 'exec',
  codex_vscode: 'vscode', 'claude code': 'plugin',
};
const PLUMBING = ['guardian_review', 'memory_consolidation'];

function readMeta(p) {
  const sub = p.source?.subagent; // "review", { other: "…" } or { thread_spawn: { … } }
  const kind = typeof sub === 'string' ? sub : sub && Object.keys(sub)[0];
  const spawn = sub?.thread_spawn;
  const from = str(p.originator)?.toLowerCase();
  return {
    sid: p.id,
    cwd: str(p.cwd),
    surface: SURFACES[from] ?? line(from, 24),
    parentSid: str(p.parent_thread_id) ?? str(spawn?.parent_thread_id),
    nick: line(p.agent_nickname ?? spawn?.agent_nickname, 60),
    helper: PLUMBING.includes(p.thread_source) ? p.thread_source
      : kind && kind !== 'thread_spawn' ? word(kind, 40) : undefined,
    // a thread, most often a guardian's, can begin with records copied from another one
    ownFrom: Number.isInteger(p.subagent_history_start_ordinal) ? p.subagent_history_start_ordinal : 0,
  };
}

// The totals of a token_count record, less those taken over with copied records.
function readTokens(u, base) {
  const t = {
    in: num(u.input_tokens) - num(u.cached_input_tokens), // input_tokens includes the cached ones
    out: num(u.output_tokens),
    cw: num(u.cache_write_input_tokens),
    cr: num(u.cached_input_tokens),
  };
  for (const key of Object.keys(t)) t[key] = Math.max(0, t[key] - (base?.[key] ?? 0));
  return t;
}

// ---- files ----

const THREAD_FILE = /^rollout-.*?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i;
const parse = text => { try { return JSON.parse(text); } catch { return undefined; } };
const timeOf = row => Date.parse(row?.timestamp) || undefined;

// Hands over each complete line from byte `from` on; returns where the next one will start.
// onLine returns false to stop.
async function readLines(path, from, onLine) {
  const handle = await open(path, 'r');
  try {
    const { size } = await handle.stat();
    let offset = from;
    let chunk = CHUNK;
    while (offset < size) {
      const buffer = Buffer.alloc(Math.min(chunk, size - offset));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
      const end = buffer.subarray(0, bytesRead).lastIndexOf(10) + 1;
      if (!end) { // no line end: still being written, or a line longer than the chunk
        if (bytesRead < buffer.length || offset + bytesRead >= size) break;
        chunk *= 4;
        continue;
      }
      for (let start = 0; start < end;) {
        const stop = buffer.indexOf(10, start);
        const text = buffer.toString('utf8', start, stop);
        start = stop + 1;
        if (onLine(text) === false) return offset + start;
      }
      offset += end;
    }
    return offset;
  } finally { await handle.close(); }
}

// When the last complete record was written, from the end of the file only. Undefined when no record there
// can be read.
async function lastTime(path, size) {
  const handle = await open(path, 'r');
  try {
    for (let span = TAIL; ; span *= 8) {
      const from = Math.max(0, size - span);
      const buffer = Buffer.alloc(size - from);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, from);
      const lines = buffer.toString('utf8', 0, bytesRead).split('\n').slice(from ? 1 : 0, -1);
      for (const text of lines.reverse()) {
        const at = timeOf(parse(text));
        if (at) return at;
      }
      if (!from || span >= MAX_TAIL) return undefined;
    }
  } finally { await handle.close(); }
}

export function createCodexSource({ state, emit, env = process.env, now = Date.now, log = console } = {}) {
  const home = resolve(env.CODEX_HOME || join(homedir(), '.codex'));
  const sessions = join(home, 'sessions');
  const forced = { 1: true, 0: false }[env.CCDASH_CODEX];
  let wanted = false;
  const enabled = () => forced ?? wanted;

  const files = new Map();   // path -> what is known about that file
  const threads = new Map(); // thread id -> the same object, once its first record is read
  const titles = new Map();  // thread id -> title
  const due = new Set();     // thread ids whose token figures may have changed
  const sent = new Map();    // thread id -> { figures, when } of the last Tokens event
  let titlesSize = -1;
  let recent = new Set(); // the folders of today and yesterday
  let recalled = false;   // the threads the log knows have been looked for
  let sweptAt = null;
  let unparsed = 0;
  let lastEventAt = null;
  let timer = null;
  let started = false;
  let busy = false;
  let looks = 0;
  let chain = Promise.resolve(); // one scan at a time, so no file is read twice at once

  const warned = new Set();
  function warnOnce(kind, err) {
    if (warned.has(kind)) return;
    warned.add(kind);
    // the code only: a parser's message can quote the line it failed on
    log?.warn?.(`warning: Codex: ${kind}${err ? ` (${err.code ?? err.name})` : ''} (further warnings of this kind are suppressed)`);
  }

  const knownOrd = sid => state?.codex?.get(sid)?.ord ?? -1;
  const nodeOf = sid => state?.nodes?.get(`s:${sid}`);

  // ---- records to events ----

  function post(sid, ord, at, fields) {
    lastEventAt = Math.max(lastEventAt ?? 0, at);
    const event = { src: 'codex', app: 'codex', sid, ord, at, ...fields };
    emit(JSON.parse(JSON.stringify(event))); // drops the undefined fields
  }

  // One event of a thread. No record gives more than one, so whatever is at or below the last ordinal sent
  // (or found in the log after a restart) has been reported before.
  function send(f, ord, at, fields) {
    if (ord <= f.last) return;
    if (f.meta.helper && fields.ev !== 'SessionStart') return; // plumbing: only its tokens count
    if (fields.ev !== 'TurnStart') startTurn(f);
    f.last = ord;
    post(f.meta.sid, ord, at, fields);
  }

  // The model is in the turn_context record that follows task_started, so the start waits for it.
  function startTurn(f) {
    const turn = f.turn;
    if (!turn) return;
    f.turn = null;
    send(f, turn.ord, turn.at, { ev: 'TurnStart', model: f.model, effort: f.effort });
  }

  function onMeta(f, p, ord, at) {
    if (f.meta || !str(p.id)) return; // a forked thread may carry a second one, of the thread it came from
    f.meta = readMeta(p);
    const { sid, cwd, surface, parentSid, nick, helper } = f.meta;
    threads.set(sid, f);
    f.last = Math.max(f.last, knownOrd(sid));
    f.title = f.last < 0 ? titles.get(sid) : f.title ?? nodeOf(sid)?.name;
    send(f, ord, at, { ev: 'SessionStart', cwd, surface, title: f.title, parentSid, nick, helper });
  }

  function onCall(f, p, ord, at) {
    const id = word(p.call_id, 120);
    if (!id) return;
    const call = { ...describeCall(p), at };
    f.calls.set(id, call);
    send(f, ord, at, { ev: 'PreToolUse', tool: { name: call.name, id, summary: call.summary } });
  }

  function onOutput(f, p, ord, at) {
    const id = word(p.call_id, 120);
    const call = f.calls.get(id);
    if (!call) return; // the call was never seen, so there is nothing to finish
    f.calls.delete(id);
    const { name, summary, error, ms = Math.max(0, at - call.at) } = call;
    send(f, ord, at, { ev: error ? 'PostToolUseFailure' : 'PostToolUse', tool: { name, id, summary, ms, error } });
  }

  // A finished item is not a second call: it says how the call that is still open went.
  function onItem(f, item, ord, at) {
    if (item?.type === 'UserMessage') {
      const prompt = promptOf(item.content);
      send(f, ord, at, { ev: 'UserPromptSubmit', prompt });
      return;
    }
    const found = item && describeItem(item);
    if (!found) return;
    let call = f.calls.get(word(item.id, 120));
    if (call) call.ms = found.ms;
    else {
      // What a script runs has ids of its own. With several scripts open, only the same command tells whose it is.
      const scripts = [...f.calls.values()].filter(c => c.script);
      call = scripts.length === 1 ? scripts[0]
        : scripts.find(c => c.summary && c.name === found.name && c.summary === found.summary);
    }
    if (!call) return;
    call.error ??= found.error;
    // a later command says more than the name of an MCP tool
    if (call.unsure) Object.assign(call, { name: found.name, summary: found.summary, unsure: !found.summary });
    else if (!call.summary && call.name === found.name) call.summary = found.summary;
  }

  function onTokens(f, p, ord, at) {
    if (!p.info?.total_token_usage) return;
    if (ord < f.meta.ownFrom) { // copied: the file it came from reports it
      f.base = readTokens(p.info.total_token_usage);
      return;
    }
    f.msgs++;
    f.tokens = { ...readTokens(p.info.total_token_usage, f.base), msgs: f.msgs };
    f.tokensOrd = ord;
    f.tokensAt = at;
    const owner = ownerOf(f);
    if (owner) due.add(owner);
  }

  const RECORDS = {
    'event_msg/task_started': (f, p, ord, at) => { startTurn(f); f.turn = { ord, at }; },
    'event_msg/item_completed': (f, p, ord, at) => onItem(f, p.item, ord, at),
    'event_msg/token_count': onTokens,
    'event_msg/task_complete': (f, p, ord, at) => {
      f.calls.clear();
      if (p.error) send(f, ord, at, { ev: 'StopFailure', fail: { error: line(p.error.message ?? p.error, 160) } });
      else send(f, ord, at, { ev: 'Stop' });
    },
    'event_msg/turn_aborted': (f, p, ord, at) => {
      f.calls.clear();
      send(f, ord, at, { ev: 'Stop', abort: word(p.reason, 40) ?? 'interrupted' });
    },
    'response_item/function_call': onCall,
    'response_item/custom_tool_call': onCall,
    'response_item/local_shell_call': onCall,
    'response_item/function_call_output': onOutput,
    'response_item/custom_tool_call_output': onOutput,
  };

  function onLine(f, text) {
    if (!text.trim()) return;
    const row = parse(text);
    const p = row?.payload;
    const ord = Number.isInteger(row?.ordinal) ? row.ordinal : f.next;
    f.next = ord + 1;
    if (!p || typeof p !== 'object') { unparsed++; return; }
    const at = timeOf(row) ?? f.lastAt ?? now();
    f.lastAt = Math.max(f.lastAt ?? 0, at);
    try {
      if (row.type === 'session_meta') onMeta(f, p, ord, at);
      else if (!f.meta) warnOnce('a session file does not begin with session_meta');
      else if (row.type === 'turn_context') {
        f.model = str(p.model) ?? f.model;
        f.effort = str(p.effort) ?? f.effort;
        startTurn(f);
      } else {
        const key = `${row.type}/${p.type}`;
        if (!Object.hasOwn(RECORDS, key)) return;
        if (ord >= f.meta.ownFrom || key === 'event_msg/token_count') RECORDS[key](f, p, ord, at);
      }
    } catch (err) {
      unparsed++;
      warnOnce('a record could not be used', err);
    }
  }

  // ---- tokens ----

  // The thread that a thread's usage is shown under: itself, or for a helper the first parent that is not one.
  function ownerOf(f) {
    const seen = new Set();
    while (f?.meta.helper && !seen.has(f)) {
      seen.add(f);
      const next = threads.get(f.meta.parentSid);
      if (!next) return f.meta.parentSid;
      f = next;
    }
    return seen.has(f) ? undefined : f.meta.sid;
  }

  function sendTokens() {
    for (const sid of due) {
      const own = threads.get(sid);
      const node = nodeOf(sid);
      if (!own && !node) continue; // a helper whose parent has not been seen yet
      const before = sent.get(sid);
      const when = now();
      if (before && when - before.when < TOKENS_MS) continue; // the next look sends it
      due.delete(sid);
      const mine = [...threads.values()].filter(f => f.meta.helper && f.tokens && ownerOf(f) === sid);
      const total = mine.reduce((sum, { tokens: t }) => sum + t.in + t.out + t.cw + t.cr, 0);
      // After a restart old helper files may not be read again; what they used is still used.
      const helpers = {
        total: Math.max(total, node?.helpers?.total ?? 0),
        agents: Math.max(mine.length, node?.helpers?.agents ?? 0),
      };
      const tokens = own?.tokens ?? node?.tokens ?? { in: 0, out: 0, cw: 0, cr: 0, msgs: 0 };
      const show = t => t && [t.in, t.out, t.cw, t.cr].join();
      const figures = `${show(tokens)}/${helpers.total}`;
      if (figures === (before?.figures ?? `${show(node?.tokens)}/${node?.helpers?.total ?? 0}`)) continue;
      sent.set(sid, { figures, when });
      const at = Math.max(own?.tokensAt ?? 0, ...mine.map(f => f.tokensAt));
      // the parent's own ordinal: a helper's would say the parent was read further than it was
      const ord = own ? own.tokensOrd ?? Math.max(own.last, 0) : Math.max(knownOrd(sid), 0);
      post(sid, ord, at, { ev: 'Tokens', node: `s:${sid}`, tokens, helpers: helpers.agents ? helpers : undefined });
    }
  }

  // ---- titles ----

  async function readTitles() {
    const path = join(home, 'session_index.jsonl');
    try {
      const { size } = await stat(path);
      if (size === titlesSize) return;
      const text = await readFile(path, 'utf8');
      titlesSize = size;
      for (const row of text.split('\n').map(parse)) {
        const title = line(row?.thread_name, 120);
        if (title && str(row.id)) titles.set(row.id, title);
      }
    } catch (err) {
      if (err.code !== 'ENOENT') warnOnce('cannot read the titles', err);
    }
  }

  function sendTitles() {
    for (const [sid, f] of threads) {
      const title = titles.get(sid);
      if (!title || title === f.title || f.meta.helper || f.last < 0) continue;
      f.title = title;
      post(sid, f.last, f.lastAt, { ev: 'AppId', title });
    }
  }

  // ---- finding and following files ----

  function track(path) {
    const sid = THREAD_FILE.exec(basename(path))?.[1];
    if (!sid || files.has(path)) return;
    files.set(path, {
      path, sid, offset: null, next: 0, asleep: false, meta: null, last: -1, lastAt: null, title: undefined,
      turn: null, model: undefined, effort: undefined, calls: new Map(), tokens: null, base: null, tokensOrd: null, tokensAt: 0, msgs: 0,
    });
  }

  async function list(dir, options) {
    try { return (await readdir(dir, options)).sort().map(name => join(dir, name)); } catch (err) {
      if (err.code !== 'ENOENT') warnOnce('cannot list the session folder', err);
      return [];
    }
  }

  async function discover() {
    await readTitles();
    // Once: threads from earlier days that the log knows. They may still be running.
    if (!recalled) {
      recalled = true;
      if (state?.codex?.size) {
        for (const path of await list(sessions, { recursive: true })) {
          if (state.codex.has(THREAD_FILE.exec(basename(path))?.[1])) track(path);
        }
      }
    }
    const days = [dayFolder(1), dayFolder(0)]; // yesterday first, so that a parent comes before its children
    recent = new Set(days);
    for (const dir of days) for (const path of await list(dir)) track(path);
  }

  // Codex goes on writing to the file of the day a thread began, so a thread of last week can be running now.
  async function sweep() {
    for (let back = SWEEP_DAYS; back > 1; back--) for (const path of await list(dayFolder(back))) track(path);
  }

  function dayFolder(back) { // local dates, as Codex names them
    const day = new Date(now());
    day.setDate(day.getDate() - back);
    return join(sessions, ...[day.getFullYear(), day.getMonth() + 1, day.getDate()].map(n => String(n).padStart(2, '0')));
  }

  async function follow(f) {
    try {
      const { size } = await stat(f.path); // the size, never the time: on Windows that stands still while the file grows
      if (f.offset === null) {
        const last = size ? await lastTime(f.path, size) : undefined;
        // in an old folder, a file that does not say when it was last written to is taken to be quiet
        f.asleep = last === undefined ? !recent.has(dirname(f.path)) : now() - last > OLD_MS;
        f.offset = f.asleep ? size : 0;
        f.lastAt = last ?? null;
      }
      const held = f.turn;
      if (size < f.offset) restart(f); // written anew
      if (size !== f.offset) {
        if (f.asleep) await wake(f);
        f.offset = await readLines(f.path, f.offset, text => onLine(f, text));
      }
      if (held && held === f.turn) startTurn(f); // no turn_context came: start without it
    } catch (err) {
      if (err.code !== 'ENOENT') warnOnce('cannot read a session file', err);
      else if (!f.meta) files.delete(f.path); // gone before it was followed; should it return, it is listed again
    }
  }

  function restart(f) {
    Object.assign(f, { offset: 0, next: 0, asleep: false, meta: null, turn: null, tokens: null, base: null, msgs: 0 });
    f.calls.clear();
  }

  // An old thread was taken up again. One the log knows is read from the top, like after a restart; of any
  // other only the new records count, but its first record says who it is.
  async function wake(f) {
    if (knownOrd(f.sid) >= 0) return restart(f);
    await readLines(f.path, 0, text => { onLine(f, text); return false; });
    f.asleep = false;
  }

  // Whether it is this file's turn. One that is not followed costs one stat, every 5 s in the folders of
  // today and yesterday and once a sweep in the others.
  function isDue(f, everything, sweeping) {
    if (f.offset === null || f.asleep) return sweeping || (everything && recent.has(dirname(f.path)));
    return everything || now() - (f.lastAt ?? now()) < OLD_MS;
  }

  async function look(everything) {
    if (!enabled()) return;
    const sweeping = everything && (sweptAt === null || now() - sweptAt >= SWEEP_MS);
    if (sweeping) {
      sweptAt = now();
      await sweep();
    }
    if (everything) await discover();
    for (const f of [...files.values()]) {
      if (!enabled()) return;
      if (isDue(f, everything, sweeping)) await follow(f);
    }
    sendTitles();
    sendTokens();
  }

  async function lookAt(sid) {
    if (!enabled() || !/^[\w-]{1,100}$/.test(sid)) return;
    const mine = () => [...files.values()].filter(f => f.sid === sid);
    if (!mine().length) await discover();
    if (!mine().length) {
      for (const path of await list(sessions, { recursive: true })) if (path.endsWith(`-${sid}.jsonl`)) track(path);
    }
    for (const f of mine()) await follow(f);
    sendTitles();
    sendTokens();
  }

  const queue = job => (chain = chain.then(job).catch(err => warnOnce('a scan failed', err)));

  function tick() {
    if (busy) return; // a long import is still going
    busy = true;
    queue(() => look(looks++ % SLOW_EVERY === 0)).then(() => { busy = false; });
  }

  // The timer runs only between start() and stop(), and only while the source is on.
  function setTimer() {
    clearInterval(timer);
    timer = null;
    if (!started || !enabled()) return;
    looks = 0;
    sweptAt = null; // switched on: sweep at once
    timer = setInterval(tick, FAST_MS);
    timer.unref();
    tick();
  }

  return {
    start() { started = true; setTimer(); },
    stop() { started = false; setTimer(); },
    /** Reads at once: everything, or only the file of one thread. */
    scanNow: sid => queue(() => (sid === undefined ? look(true) : lookAt(String(sid)))),
    enabled,
    setEnabled(value) {
      const before = enabled();
      wanted = !!value;
      if (enabled() !== before) setTimer();
    },
    status: () => ({
      home, found: existsSync(home), enabled: enabled(),
      threads: [...threads.values()].filter(f => !f.meta.helper).length,
      lastEventAt,
      unparsed, // lines that were skipped
    }),
  };
}

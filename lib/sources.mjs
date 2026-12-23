// The two jobs that read files: token totals from transcripts, and parent links from the
// desktop app's undocumented files. Neither may ever throw into the server.
// Transcript paths come from hook payloads, so every one is checked before the file system sees it.
import { existsSync } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { claudeDir, isAllowedPath, transcriptRoots } from './paths.mjs';
import { isPlaceholder, running } from './tree.mjs';

const warned = new Set();
function warnOnce(kind, detail) {
  if (warned.has(kind)) return;
  warned.add(kind);
  console.warn(`warning: ${kind}: ${detail} (further warnings of this kind are suppressed)`);
}

// ---- transcripts ----

const subagentsDir = node => node.tpath && join(dirname(node.tpath), node.sid, 'subagents');

async function listFiles(dir, roots) {
  if (!isAllowedPath(dir, roots)) return [];
  try { return (await readdir(dir, { recursive: true })).map(f => join(dir, f)); } catch { return []; }
}

// The places a node's transcript can be, best first.
function candidates(state, node) {
  if (node.kind === 'session') return [node.tpath].filter(Boolean);
  if (node.kind === 'workflow') return [];
  const file = `agent-${node.id.slice(2)}.jsonl`;
  const workflowDir = state.nodes.get(node.parent)?.transcriptDir;
  return [
    node.atpath,
    subagentsDir(node) && join(subagentsDir(node), file),
    workflowDir && join(workflowDir, file),
  ].filter(Boolean);
}

// Where the node's transcript is. The answer may be a path that is only named, never looked at, because
// it is outside the allowed folders: whoever reads the file must check it again.
export async function transcriptPath(state, node, roots = transcriptRoots()) {
  const list = candidates(state, node);
  const found = list.find(f => isAllowedPath(f, roots) && existsSync(f));
  if (found) return found;
  if (node.kind !== 'session' && node.kind !== 'workflow' && subagentsDir(node)) {
    const name = `agent-${node.id.slice(2)}.jsonl`;
    const match = (await listFiles(subagentsDir(node), roots)).find(f => f.endsWith(name));
    if (match) return match;
  }
  return list[0] ?? '';
}

export function createTokenScanner(state, emit, env = process.env) {
  const roots = transcriptRoots(env);
  const files = new Map(); // path -> { offset, messages: id -> usage, partial }
  const queued = new Set();
  let chain = Promise.resolve(); // one scan at a time, so no file is read twice at once

  // Reads the complete lines added since last time. Null when the file cannot be read.
  async function readUsage(path) {
    if (!path) return null;
    if (!isAllowedPath(path, roots)) {
      warnOnce('transcript not read, no token count', 'it is outside the Claude Code folder (see CCDASH_TRANSCRIPT_ROOTS)');
      return null;
    }
    try {
      const { size } = await stat(path);
      let f = files.get(path);
      if (!f || size < f.offset) files.set(path, f = { offset: 0, messages: new Map(), partial: false });
      if (size === f.offset) return f;
      const handle = await open(path);
      try {
        const buffer = Buffer.alloc(size - f.offset);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, f.offset);
        const end = buffer.subarray(0, bytesRead).lastIndexOf(10) + 1;
        for (const text of buffer.toString('utf8', 0, end).split('\n')) {
          if (!text.trim()) continue;
          try {
            const row = JSON.parse(text);
            // one API message spans several lines that repeat its usage: keep one per id
            if (row?.type === 'assistant' && row.message?.usage) {
              f.messages.set(row.message.id ?? row.uuid, row.message.usage);
            }
          } catch { f.partial = true; }
        }
        f.offset += end;
      } finally { await handle.close(); }
      return f;
    } catch { return null; }
  }

  function total(list) {
    const t = { in: 0, out: 0, cw: 0, cr: 0, msgs: 0 };
    for (const f of list) {
      for (const u of f.messages.values()) {
        t.in += Number(u.input_tokens) || 0;
        t.out += Number(u.output_tokens) || 0;
        t.cw += Number(u.cache_creation_input_tokens) || 0;
        t.cr += Number(u.cache_read_input_tokens) || 0;
        t.msgs++;
      }
    }
    return t;
  }

  async function scanNode(id) {
    const node = state.nodes.get(id);
    if (!node || node.kind === 'workflow' || isPlaceholder(node)) return;
    const own = await readUsage(await transcriptPath(state, node, roots));
    // A transcript that has gone (cleaned up, moved) must not wipe the figure already recorded.
    if (!own && node.tokens) return;
    const read = own ? [own] : [];
    let helpers;
    if (node.kind === 'session' && subagentsDir(node)) {
      const unclaimed = [];
      for (const path of await listFiles(subagentsDir(node), roots)) {
        const aid = /agent-([^\\/]+)\.jsonl$/.exec(path)?.[1];
        const usage = aid && !state.nodes.has(`a:${aid}`) && await readUsage(path);
        if (usage) unclaimed.push(usage);
      }
      const t = total(unclaimed);
      helpers = { total: t.in + t.out + t.cw + t.cr, agents: unclaimed.length };
      read.push(...unclaimed);
    }
    const tokens = total(own ? [own] : []);
    if (!node.tokens && !tokens.msgs && !helpers?.total) return; // no figure yet
    const partial = read.some(f => f.partial) || undefined;
    const before = JSON.stringify([node.tokens, node.helpers, node.partial]);
    if (before === JSON.stringify([tokens, helpers ?? null, !!partial])) return;
    emit({ src: 'transcript', ev: 'Tokens', node: id, tokens, helpers, partial });
  }

  function scan(id) {
    if (queued.has(id)) return;
    queued.add(id);
    chain = chain
      .then(() => { queued.delete(id); return scanNode(id); })
      .catch(err => warnOnce('token scan failed', err.message));
  }

  return {
    scan,
    scanActive(now) {
      for (const n of state.nodes.values()) {
        if (running(n) || now - Math.max(n.lastEventAt, n.endedAt ?? 0) < 60_000) scan(n.id);
      }
    },
    idle: () => chain,
  };
}

// ---- undocumented app files (secondary: the dashboard works without them) ----

const APP_ID = /^local_[\w-]+$/;

async function readJson(path, kind) {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch (err) {
    if (err.code !== 'ENOENT') warnOnce(kind, err.code ?? 'unreadable JSON');
    return null;
  }
}

async function subfolders(dir) {
  try {
    return (await readdir(dir, { withFileTypes: true })).filter(d => d.isDirectory()).map(d => join(dir, d.name));
  } catch { return []; }
}

// ~/.claude/sessions/<pid>.json maps a Claude Code session id to the app's id.
async function findAppId(sid) {
  const dir = join(claudeDir(), 'sessions');
  let names;
  try { names = await readdir(dir); } catch (err) {
    if (err.code !== 'ENOENT') warnOnce('cannot list session files', err.code);
    return;
  }
  for (const name of names.filter(n => n.endsWith('.json'))) {
    const row = await readJson(join(dir, name), 'cannot read a session file');
    if (row?.sessionId !== sid) continue;
    if (typeof row.hostSessionId === 'string' && APP_ID.test(row.hostSessionId)) return row.hostSessionId;
    if (row.hostSessionId !== undefined) warnOnce('unexpected session file', 'hostSessionId has an unknown form');
  }
}

// The folders that hold the app's session records, as <folder>/<account>/<org>/local_<id>.json.
// The Windows location was seen on a real installation. Where the app keeps them on macOS and Linux is
// not documented and has not been seen, so nothing is guessed there: CCDASH_APP_SESSIONS names the folder.
export async function appSessionDirs(env = process.env, platform = process.platform, home = homedir()) {
  if (env.CCDASH_APP_SESSIONS) return [env.CCDASH_APP_SESSIONS];
  if (platform !== 'win32') return [];
  const base = join(env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Claude-Data');
  return (await subfolders(base)).map(profile => join(profile, 'claude-code-sessions'));
}

// The app's record of a session says which session spawned it.
// Undefined: no record found. { parentAppId: undefined }: found, and it has no parent.
async function findParent(appId) {
  for (const sessions of await appSessionDirs()) {
    for (const account of await subfolders(sessions)) {
      for (const org of await subfolders(account)) {
        const row = await readJson(join(org, `${appId}.json`), 'cannot read an app session record');
        if (!row) continue;
        const title = typeof row.title === 'string' ? row.title.replace(/\s+/g, ' ').trim().slice(0, 120) : undefined;
        const parentAppId = row.spawnedFrom?.sessionId;
        if (parentAppId === undefined) return { title };
        if (typeof parentAppId !== 'string' || !APP_ID.test(parentAppId)) {
          return warnOnce('unexpected app session record', 'spawnedFrom.sessionId has an unknown form');
        }
        const parent = await readJson(join(org, `${parentAppId}.json`), 'cannot read an app session record');
        const parentSid = typeof parent?.cliSessionId === 'string' ? parent.cliSessionId : undefined;
        return { title, parentAppId, parentSid };
      }
    }
  }
}

export function createAppLookup(state, emit) {
  if (process.env.CCDASH_NO_APPFILES === '1') return () => {};
  const finished = new Set();
  const reported = new Set();

  async function lookup(sid) {
    const node = state.nodes.get(`s:${sid}`);
    if (!node || finished.has(sid) || node.link === 'confirmed') return;
    const appId = await findAppId(sid) ?? node.appId;
    if (!appId) return;
    if (!reported.has(sid)) {
      reported.add(sid);
      emit({ src: 'appfiles', ev: 'AppId', sid, appId });
    }
    const found = await findParent(appId);
    if (!found) return;
    finished.add(sid);
    // the app's title names sessions that were already running when the dashboard started
    if (found.title && node.rank < 2) emit({ src: 'appfiles', ev: 'AppId', sid, appId, title: found.title });
    if (found.parentAppId) emit({ src: 'appfiles', ev: 'Link', sid, appId, parentAppId: found.parentAppId, parentSid: found.parentSid });
  }

  return sid => {
    for (const delay of [2000, 15_000, 60_000]) {
      setTimeout(() => lookup(sid).catch(err => warnOnce('app file lookup failed', err.message)), delay).unref();
    }
  };
}

// Local dashboard of Claude Code and Codex sessions and their agents. Contracts: SCHEMA.md.
import { randomBytes } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createCodexSource } from './lib/codex.mjs';
import { loadConfig, saveConfig } from './lib/config.mjs';
import { normalize } from './lib/normalize.mjs';
import { dataDir as findDataDir, readPort } from './lib/paths.mjs';
import { setupRoutes } from './lib/setup.mjs';
import { periodStats, waitList } from './lib/stats.mjs';
import { createAppLookup, createStartWatcher, createTokenScanner, transcriptPath } from './lib/sources.mjs';
import { apply, createState, gapSince, nodeDetail, ownerNode, runList, runTree, snapshot } from './lib/tree.mjs';

process.on('uncaughtException', err => console.error('survived:', err));
process.on('unhandledRejection', err => console.error('survived:', err));

const here = dirname(fileURLToPath(import.meta.url));
const port = readPort(process.env.CCDASH_PORT);
const dataDir = findDataDir(here);
const logFile = join(dataDir, 'events.jsonl');
const aliveFile = join(dataDir, 'alive'); // when this server was last known to be running; not part of the log
const sampleFile = join(here, 'sample', 'events.jsonl');
const page = join(here, 'public', 'index.html');
const { version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
const MAX_BODY = 2 * 1024 * 1024;

const state = createState();
const streams = new Set();
let dirty = false;

function reduce(event) {
  try {
    if (apply(state, event)) dirty = true;
  } catch (err) {
    console.error(`could not apply a ${event?.ev} event:`, err);
  }
}

// Every change to the tree goes through the log, in the order it was applied.
function commit(event) {
  reduce(event);
  try {
    appendFileSync(logFile, JSON.stringify(event) + '\n', { mode: 0o600 }); // a new log is for this user only
  } catch (err) {
    console.error('could not write the log:', err.message);
  }
}
const emit = fields => {
  noticeGap();
  commit({ v: 1, ts: Date.now(), ...fields });
};

// ---- when the dashboard was not running (SCHEMA.md 9.1) ----

// Set once the server is listening. Whatever runs first after the computer slept, or the process was frozen,
// says so before it does anything else, so that nothing is logged or counted across the gap.
let lastRan = null;
function noticeGap() {
  if (lastRan === null) return;
  const now = Date.now();
  const from = gapSince(lastRan, now);
  lastRan = now;
  if (from !== null) commit({ v: 1, ts: now, src: 'server', ev: 'Gap', from });
}

function lastAlive() {
  try {
    const text = readFileSync(aliveFile, 'utf8').trim();
    return text ? Number(text) : NaN;
  } catch {
    return NaN;
  }
}

function beat() {
  noticeGap(); // first: a sleep must be in the log before the file says that we ran after it
  try {
    writeFileSync(aliveFile, `${Date.now()}\n`, { mode: 0o600 });
  } catch { /* the next start then goes by the log alone */ }
}

const tokens = createTokenScanner(state, emit);
const lookupSession = createAppLookup(state, emit);
const toolStarts = createStartWatcher(state, emit);
const codex = createCodexSource({ state, emit });

// ---- the dashboard's own choices ----

mkdirSync(dataDir, { recursive: true, mode: 0o700 });
let config = { codex: false, onboarded: false, ...loadConfig(dataDir) };

// CCDASH_CODEX wins over what was chosen on the page.
function switchCodex() {
  const forced = process.env.CCDASH_CODEX;
  codex.setEnabled(forced === '1' || (forced !== '0' && config.codex));
}

function setConfig(patch) {
  const chosen = {};
  for (const key of ['codex', 'onboarded']) if (typeof patch?.[key] === 'boolean') chosen[key] = patch[key];
  if (!Object.keys(chosen).length) return config;
  const next = { ...config, ...chosen };
  saveConfig(dataDir, next); // if this fails nothing has changed, and the caller hears of it
  config = next;
  emit({ src: 'server', ev: 'Config', ...chosen });
  switchCodex();
  return config;
}

// What the setup API gets. The token is made at every start and never stored or logged.
const setupContext = {
  port, dataDir, version, setConfig, codex, state,
  token: randomBytes(32).toString('hex'),
  get config() { return config; },
};

function handleHook(body) {
  let payload;
  try { payload = JSON.parse(body); } catch { return; }
  noticeGap();
  const event = normalize(payload, Date.now());
  if (!event) return;
  const known = state.nodes.has(`s:${event.sid}`);
  commit(event);
  if (event.app === 'codex') {
    // the hook only says that there is something to read
    if (['SessionStart', 'Stop'].includes(event.ev) && codex.enabled()) {
      codex.scanNow(event.sid).catch(err => console.error('codex scan failed:', err.message));
    }
    return;
  }
  // a session can be resumed in another place than it was started in
  if ((!known || event.ev === 'SessionStart') && state.nodes.has(`s:${event.sid}`)) lookupSession(event.sid);
  // the last message of a turn is often written just after the hook fires
  if (['Stop', 'SubagentStop', 'SessionEnd', 'StopFailure', 'Interrupt'].includes(event.ev)) {
    for (const delay of [1000, 5000]) {
      setTimeout(() => {
        if (event.aid) tokens.scan(`a:${event.aid}`);
        tokens.scan(`s:${event.sid}`);
      }, delay);
    }
  }
}

// Answers 200 whatever arrives, and only then looks at it.
function receiveHook(req, res, trusted) {
  let chunks = [];
  let size = 0;
  const reply = () => {
    if (!res.writableEnded) res.writeHead(200, { 'Content-Length': 0 }).end();
  };
  req.on('data', chunk => {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
    else { chunks = []; reply(); } // too big: drop it, keep draining
  });
  req.on('end', () => {
    reply();
    if (!trusted || req.method !== 'POST' || size > MAX_BODY) return;
    setImmediate(() => {
      try { handleHook(Buffer.concat(chunks).toString('utf8')); } catch (err) { console.error('hook ignored:', err); }
    });
  });
  req.on('error', () => {});
}

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(body);
}
const json = (res, value) => (value ? send(res, 200, JSON.stringify(value)) : send(res, 404, '{}'));

const stateMessage = of => `event: state\ndata: ${JSON.stringify(snapshot(of, Date.now()))}\n\n`;

function openStream(req, res, of, list) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
  res.write(stateMessage(of));
  list.add(res);
  res.on('close', () => list.delete(res));
}

// ---- the sample run (SCHEMA.md 7.7): a made-up log in a state of its own, moved to end just now ----

const SAMPLE_AGE = 20_000;
const sampleStreams = new Set();
let sampleLog = null;
let sample = null; // { state, events, builtAt }

function sampleRun() {
  // Moving the sample changes its times and its run's id, so it stays put for a quarter of an hour while a
  // page is watching it.
  const keep = sampleStreams.size ? 15 * 60_000 : 60_000;
  if (sample && Date.now() - sample.builtAt < keep) return sample;
  if (!sampleLog) {
    if (!existsSync(sampleFile)) return null;
    sampleLog = readFileSync(sampleFile, 'utf8').split('\n').filter(Boolean).map(text => JSON.parse(text));
  }
  const builtAt = Date.now();
  const shift = builtAt - SAMPLE_AGE - sampleLog.at(-1).ts;
  const events = sampleLog.map(e => ({ ...e, ts: e.ts + shift, ...(e.at !== undefined && { at: e.at + shift }) }));
  const own = createState();
  for (const e of events) apply(own, e);
  sample = { state: own, events, builtAt };
  for (const res of sampleStreams) res.write(stateMessage(own));
  return sample;
}

// A page can still hold the id the run had before the sample was moved.
const sampleRunId = (own, id) => (own.runs.has(id) ? id
  : [...own.runs.values()].find(r => /^r:.*:\d+$/.test(id ?? '') && id.startsWith(`r:${r.root.slice(2)}:`))?.id);

async function sampleRoute(path, id, req, res, params) {
  const it = sampleRun();
  if (!it) return json(res, null);
  if (path === '/api/state') return json(res, snapshot(it.state, Date.now()));
  if (path === '/api/runs') return json(res, runList(it.state));
  if (path === '/api/run') return json(res, runTree(it.state, sampleRunId(it.state, id)));
  if (path === '/api/run/events') return json(res, await runEvents(it.state, it.events, sampleRunId(it.state, id)));
  if (path === '/api/node') {
    const detail = nodeDetail(it.state, id);
    return json(res, detail && { node: detail.node, transcript: '', events: detail.events });
  }
  if (path === '/api/stats') return json(res, periodStats(it.state, { now: Date.now(), sample: true }));
  if (path === '/api/waits') return json(res, waitList(it.state, { ...waitScope(params, id => sampleRunId(it.state, id)), now: Date.now(), sample: true }));
  if (path === '/api/stream') return openStream(req, res, it.state, sampleStreams);
  return json(res, null);
}

// ---- requests ----

// Which waits a receipt is about (SCHEMA.md 9.3): ?run=<id>, ?root=<id>, else today.
function waitScope(params, runId = id => id) {
  if (params.has('run')) return { scope: 'run', id: runId(params.get('run')) };
  if (params.has('root')) return { scope: 'root', id: params.get('root') };
  return { scope: 'today' };
}

async function route(req, res) {
  noticeGap(); // a figure asked for right after a sleep must not count through it
  const [path, query] = req.url.split('?');
  // Refuse other host names (DNS rebinding), and hook posts made by a web page.
  const local = [`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host);
  if (path === '/hook') return receiveHook(req, res, local && !req.headers.origin);
  if (!local) return send(res, 403, '{"error":"forbidden"}');
  if (path.startsWith('/api/setup') && await setupRoutes(req, res, setupContext)) return;
  if (req.method !== 'GET') return send(res, 405, '{"error":"method not allowed"}');
  const params = new URLSearchParams(query);
  const id = params.get('id');

  if (path === '/') {
    const html = existsSync(page) ? readFileSync(page) : '<p>public/index.html is missing.</p>';
    return send(res, 200, html, 'text/html');
  }
  // the Show tab's host script and one file per style, the first-run screen and the tour
  if (/^\/(show(-[a-z-]+)?|onboarding|tour)\.js$/.test(path)) {
    const script = join(here, 'public', path.slice(1));
    return existsSync(script) ? send(res, 200, readFileSync(script), 'text/javascript') : json(res, null);
  }
  // the receipt, and "What each light means" (SCHEMA.md 9.6)
  const extra = {
    '/receipt.js': [join(here, 'public', 'receipt.js'), 'text/javascript'],
    '/lights': [join(here, 'public', 'lights.html'), 'text/html'],
    '/lights.md': [join(here, 'docs', 'what-each-light-means.md'), 'text/markdown'],
  }[path];
  if (extra) return existsSync(extra[0]) ? send(res, 200, readFileSync(extra[0]), extra[1]) : json(res, null);
  if (path.startsWith('/api/') && params.get('sample') === '1') return sampleRoute(path, id, req, res, params);
  if (path === '/api/state') return json(res, snapshot(state, Date.now()));
  if (path === '/api/stats') return json(res, periodStats(state, { now: Date.now() }));
  if (path === '/api/waits') return json(res, waitList(state, { ...waitScope(params), now: Date.now() }));
  if (path === '/api/runs') return json(res, runList(state));
  if (path === '/api/run') return json(res, runTree(state, id));
  if (path === '/api/run/events') return json(res, existsSync(logFile) ? await runEvents(state, readLog(), id) : null);
  if (path === '/api/node') {
    const detail = nodeDetail(state, id);
    if (!detail) return json(res, null);
    const transcript = await transcriptPath(state, detail.stored);
    return json(res, { node: detail.node, transcript, events: detail.events });
  }
  if (path === '/api/stream') return openStream(req, res, state, streams);
  return json(res, null);
}

// What really happened during one run, for the Show tab: each tool call (name only) and each rise in a
// node's tokens, read back from the log. Nothing here can identify the work: no summaries, no names.
function bornInRun(of, run, id) {
  if (id === run.root) return false;
  const node = of.nodes.get(id) ?? run.final?.get(id);
  return id.startsWith('a:') || !!node?.fromStart;
}

async function* readLog() {
  for await (const line of createInterface({ input: createReadStream(logFile), crlfDelay: Infinity })) {
    let e;
    try { e = JSON.parse(line); } catch { continue; } // a half-written line
    if (e) yield e;
  }
}

async function runEvents(of, log, id) {
  const run = of.runs.get(id);
  if (!run) return null;
  const nodes = new Set([run.root, ...run.members]);
  const end = run.endedAt ?? Date.now();
  const events = [];
  const seen = new Map(); // node -> token total at its previous sample
  // Which events belong to the run goes by the log's own time; the moment shown is when it happened.
  const add = (e, node, more) => events.push({ ts: Math.max(run.startedAt, e.at ?? e.ts), node, ...more });
  for await (const e of log) {
    if (!(e.ts <= end)) continue;
    const owner = e.ev === 'Tokens' && e.tokens && ownerNode(of, e.node);
    if (nodes.has(owner)) {
      const t = e.tokens;
      const total = t.in + t.out + t.cw + t.cr + (e.helpers?.total ?? 0);
      const before = seen.get(e.node);
      seen.set(e.node, total);
      // A first sample is the node's whole life so far. That is this run's work only for a node born in
      // the run: a subagent, or a session we saw start. For anything older it is just a baseline.
      const amount = before === undefined ? (bornInRun(of, run, owner) ? total : 0) : total - before;
      if (amount > 0 && e.ts >= run.startedAt) add(e, owner, { type: 'tokens', amount });
    } else if (e.ev === 'PreToolUse' && e.tool?.name && e.ts >= run.startedAt) {
      const node = e.aid ? `a:${e.aid}` : `s:${e.sid}`;
      if (nodes.has(node)) add(e, node, { type: 'tool', tool: e.tool.name.startsWith('mcp__') ? 'MCP' : e.tool.name });
    }
  }
  events.sort((x, y) => x.ts - y.ts); // a Codex call is logged a moment after it was made
  // a very long run is thinned evenly rather than cut off
  const step = Math.ceil(events.length / 4000);
  return {
    run: { id: run.id, startedAt: run.startedAt, endedAt: run.endedAt ?? null },
    thinned: step > 1,
    events: step > 1 ? events.filter((_, i) => i % step === 0) : events,
  };
}

async function replay() {
  if (!existsSync(logFile)) return 0;
  let count = 0;
  for await (const e of readLog()) { reduce(e); count++; }
  return count;
}

// A crash can leave the last line unfinished; new events must not be glued to it.
function endLastLine() {
  if (!existsSync(logFile)) return;
  const text = readFileSync(logFile);
  if (text.length && text.at(-1) !== 10) appendFileSync(logFile, '\n');
}

const replayed = await replay();
const server = createServer((req, res) => {
  route(req, res).catch(err => {
    console.error('request failed:', err);
    if (!res.headersSent) send(res, 500, '{"error":"internal"}');
  });
});
server.on('error', err => {
  console.error(`cannot listen on 127.0.0.1:${port}: ${err.message}`);
  if (err.code === 'EADDRINUSE') console.error('Is the dashboard already running? Open the address above, or stop the other program.');
  process.exit(1);
});
/** Resolves with the page's address once the server is listening. */
export const ready = new Promise(resolve => server.once('listening', () => resolve(`http://127.0.0.1:${port}`)));
// The log is only written once the port is ours, so a second copy cannot touch it.
server.listen(port, '127.0.0.1', () => {
  endLastLine();
  lastRan = Date.now();
  const alive = lastAlive(); // what the previous run left, read before this one writes its own
  const ts = Date.now();
  commit({ v: 1, ts, src: 'server', ev: 'ServerStart', ...(Number.isFinite(alive) && alive <= ts && { alive }) });
  beat();
  reduce({ ev: 'Tick', ts: Date.now() });
  // config.json wins over what the log says was chosen
  const { codex: read, onboarded } = config;
  if (read !== state.config.codex || onboarded !== state.config.onboarded) emit({ src: 'server', ev: 'Config', codex: read, onboarded });
  switchCodex();
  codex.start();
  console.log(`cc-dashboard http://127.0.0.1:${port}`);
  console.log(`data folder: ${dataDir}  (replayed ${replayed} events)`);
  // recent sessions that still have no proper name, confirmed parent or known surface get one more lookup
  for (const n of state.nodes.values()) {
    const recent = Date.now() - n.lastEventAt < 12 * 3600_000;
    if (n.kind !== 'session' || n.app !== 'claude' || !n.sid || !recent) continue;
    if (n.rank < 2 || !n.surface || (n.parent && n.link !== 'confirmed')) lookupSession(n.sid);
  }

  setInterval(beat, 30_000);
  setInterval(() => toolStarts.check(), 1000); // nothing to do unless a node is waiting about a tool call
  setInterval(() => {
    noticeGap();
    reduce({ ev: 'Tick', ts: Date.now() }); // not logged: replay applies the same time rules itself
    tokens.scanActive(Date.now());
  }, 5000);
  setInterval(() => {
    if (!dirty) return;
    dirty = false;
    if (!streams.size) return;
    const message = stateMessage(state);
    for (const res of streams) res.write(message);
  }, 300);
  setInterval(() => {
    if (sampleStreams.size) sampleRun(); // moves it, and says so, when it has become too old
    for (const res of [...streams, ...sampleStreams]) res.write('event: ping\ndata: {}\n\n');
  }, 15_000);
});

// Local dashboard of Claude Code sessions and subagents. Contracts: SCHEMA.md.
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { normalize } from './lib/normalize.mjs';
import { dataDir as findDataDir, readPort } from './lib/paths.mjs';
import { createAppLookup, createTokenScanner, transcriptPath } from './lib/sources.mjs';
import { apply, createState, nodeDetail, runList, runTree, snapshot } from './lib/tree.mjs';

process.on('uncaughtException', err => console.error('survived:', err));
process.on('unhandledRejection', err => console.error('survived:', err));

const here = dirname(fileURLToPath(import.meta.url));
const port = readPort(process.env.CCDASH_PORT);
const dataDir = findDataDir(here);
const logFile = join(dataDir, 'events.jsonl');
const page = join(here, 'public', 'index.html');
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
const emit = fields => commit({ v: 1, ts: Date.now(), ...fields });

const tokens = createTokenScanner(state, emit);
const lookupParent = createAppLookup(state, emit);

function handleHook(body) {
  let payload;
  try { payload = JSON.parse(body); } catch { return; }
  const event = normalize(payload, Date.now());
  if (!event) return;
  const known = state.nodes.has(`s:${event.sid}`);
  commit(event);
  if (!known && state.nodes.has(`s:${event.sid}`)) lookupParent(event.sid);
  // the last message of a turn is often written just after the hook fires
  if (['Stop', 'SubagentStop', 'SessionEnd', 'StopFailure'].includes(event.ev)) {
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

const stateMessage = () => `event: state\ndata: ${JSON.stringify(snapshot(state, Date.now()))}\n\n`;

async function route(req, res) {
  const [path, query] = req.url.split('?');
  // Refuse other host names (DNS rebinding), and hook posts made by a web page.
  const local = [`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host);
  if (path === '/hook') return receiveHook(req, res, local && !req.headers.origin);
  if (!local) return send(res, 403, '{"error":"forbidden"}');
  if (req.method !== 'GET') return send(res, 405, '{"error":"method not allowed"}');
  const id = new URLSearchParams(query).get('id');

  if (path === '/') {
    const html = existsSync(page) ? readFileSync(page) : '<p>public/index.html is missing.</p>';
    return send(res, 200, html, 'text/html');
  }
  if (/^\/show(-[a-z-]+)?\.js$/.test(path)) { // the Show tab: its host script and one file per style
    const script = join(here, 'public', path.slice(1));
    return existsSync(script) ? send(res, 200, readFileSync(script), 'text/javascript') : json(res, null);
  }
  if (path === '/api/state') return json(res, snapshot(state, Date.now()));
  if (path === '/api/runs') return json(res, runList(state));
  if (path === '/api/run') return json(res, runTree(state, id));
  if (path === '/api/run/events') return json(res, await runEvents(id));
  if (path === '/api/node') {
    const detail = nodeDetail(state, id);
    if (!detail) return json(res, null);
    const transcript = await transcriptPath(state, detail.stored);
    return json(res, { node: detail.node, transcript, events: detail.events });
  }
  if (path === '/api/stream') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    res.write(stateMessage());
    streams.add(res);
    res.on('close', () => streams.delete(res));
    return;
  }
  return json(res, null);
}

// What really happened during one run, for the Show tab: each tool call (name only) and each rise in a
// node's tokens, read back from the log. Nothing here can identify the work: no summaries, no names.
function bornInRun(run, id) {
  if (id === run.root) return false;
  const node = state.nodes.get(id) ?? run.final?.get(id);
  return id.startsWith('a:') || !!node?.fromStart;
}

async function runEvents(id) {
  const run = state.runs.get(id);
  if (!run || !existsSync(logFile)) return null;
  const nodes = new Set([run.root, ...run.members]);
  const end = run.endedAt ?? Date.now();
  const events = [];
  const seen = new Map(); // node -> token total at its previous sample
  for await (const line of createInterface({ input: createReadStream(logFile), crlfDelay: Infinity })) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (!(e.ts <= end)) continue;
    if (e.ev === 'Tokens' && nodes.has(e.node) && e.tokens) {
      const t = e.tokens;
      const total = t.in + t.out + t.cw + t.cr + (e.helpers?.total ?? 0);
      const before = seen.get(e.node);
      seen.set(e.node, total);
      // A first sample is the node's whole life so far. That is this run's work only for a node born in
      // the run: a subagent, or a session we saw start. For anything older it is just a baseline.
      const amount = before === undefined ? (bornInRun(run, e.node) ? total : 0) : total - before;
      if (amount > 0 && e.ts >= run.startedAt) events.push({ ts: e.ts, node: e.node, type: 'tokens', amount });
    } else if (e.ev === 'PreToolUse' && e.tool?.name && e.ts >= run.startedAt) {
      const node = e.aid ? `a:${e.aid}` : `s:${e.sid}`;
      if (nodes.has(node)) events.push({ ts: e.ts, node, type: 'tool', tool: e.tool.name.startsWith('mcp__') ? 'MCP' : e.tool.name });
    }
  }
  // a very long run is thinned evenly rather than cut off
  const step = Math.ceil(events.length / 4000);
  return {
    run: { id: run.id, startedAt: run.startedAt, endedAt: run.endedAt ?? null },
    thinned: step > 1,
    events: step > 1 ? events.filter((_, i) => i % step === 0) : events,
  };
}

async function replay() {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (!existsSync(logFile)) return 0;
  let count = 0;
  for await (const line of createInterface({ input: createReadStream(logFile), crlfDelay: Infinity })) {
    try { reduce(JSON.parse(line)); count++; } catch { /* a half-written line */ }
  }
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
  emit({ src: 'server', ev: 'ServerStart' });
  reduce({ ev: 'Tick', ts: Date.now() });
  console.log(`cc-dashboard http://127.0.0.1:${port}`);
  console.log(`data folder: ${dataDir}  (replayed ${replayed} events)`);
  // recent sessions that still have no proper name or confirmed parent get one more lookup
  for (const n of state.nodes.values()) {
    const recent = Date.now() - n.lastEventAt < 12 * 3600_000;
    if (n.kind === 'session' && n.sid && recent && (n.rank < 2 || (n.parent && n.link !== 'confirmed'))) lookupParent(n.sid);
  }

  setInterval(() => {
    reduce({ ev: 'Tick', ts: Date.now() }); // not logged: replay applies the same time rules itself
    tokens.scanActive(Date.now());
  }, 5000);
  setInterval(() => {
    if (!dirty) return;
    dirty = false;
    if (!streams.size) return;
    const message = stateMessage();
    for (const res of streams) res.write(message);
  }, 300);
  setInterval(() => { for (const res of streams) res.write('event: ping\ndata: {}\n\n'); }, 15_000);
});

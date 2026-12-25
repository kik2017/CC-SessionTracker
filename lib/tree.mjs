// The reducer (SCHEMA.md sections 2 and 7.4) and the snapshot builders (section 3).
// apply() depends only on the state and the event, so replaying the log rebuilds the same tree.

const PLACEHOLDER_MS = 120_000; // a spawned session that has not reported in by then failed
const QUIET_MS = 90_000;        // a run closes after this much quiet
const INFER_MS = 600_000;       // how old a placeholder may be for a guess without a hash match
const LIVE_MS = 12 * 3600_000;
const LOG_SIZE = 50;
const CALL_MS = 30_000;         // how long after a Claude call ended a Codex thread may still come from it
const CALL_MAX_MS = 600_000;    // and how long after the call began, however long it runs
const CALLS_KEPT = 5000;        // of those that mention codex: a thread can be read hours after its call
const GAP_MS = 60_000;          // a server that has not run for longer than this was asleep or frozen
const DOWN_MS = 1000;           // a shorter stretch without recording is not a downtime

const BAD_TASK = ['failed', 'killed', 'stopped', 'cancelled'];
const WAIT_NOTICES = ['permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input'];

export const running = n => n?.status === 'working' || n?.status === 'waiting';
// When an event happened, for the times shown on a node. Every time rule goes by ts, which never runs backwards.
const when = e => (Number.isFinite(e.at) ? e.at : e.ts);
const isCodex = e => e.app === 'codex' || e.src === 'codex';
const over = n => n.status === 'done' || n.status === 'failed';
export const isPlaceholder = n => n.id.startsWith('p:');

/** The `from` of a Gap event when the server last ran at `lastRan` and runs again at `now`, else null (9.1). */
export const gapSince = (lastRan, now) => (lastRan !== null && now - lastRan > GAP_MS ? lastRan : null);

export function createState() {
  return {
    nodes: new Map(),
    runs: new Map(),
    open: new Set(),         // ids of open runs
    placeholders: new Set(), // ids of p: nodes
    pending: new Map(),      // sid -> Agent calls still waiting for their SubagentStart
    hints: new Map(),        // agentId -> parent and name, from the Agent call's result
    proposals: new Map(),    // taskId -> prompt hash and title of a proposed session
    spawned: new Map(),      // child app id -> id of the node that spawned it
    codex: new Map(),        // Codex thread id -> { ord }: how much of its session file has been applied
    helpers: new Map(),      // plumbing thread id -> { parentSid, total }: threads that get no node
    orphans: new Map(),      // thread id not seen yet -> ids of the threads it spawned
    codexCalls: [],          // Claude shell calls that run or mention codex, oldest first
    codexRunning: new Map(), // session and tool call id -> those of them that run it and have not ended
    config: { codex: false, onboarded: false },
    // which real events have arrived, per tool (SCHEMA.md 9.4): each null or { first, last, count }
    heard: { claude: { hook: null }, codex: { hook: null, files: null, ask: null } },
    // what the wait feeds are made from (SCHEMA.md 9.2). None of it is sent to the page as it is.
    openWaits: new Map(),    // node id -> the stay in waiting that is being counted: { app, from, start }
    waits: [],               // the finished ones, in the order they ended
    downs: [],               // stretches during which nothing was recorded: { from, to, why }
    gone: new Map(),         // node id -> name and kind of a node taken out of the tree
    began: new Map(),        // node id -> { tool, wait }: its latest wait, when a ToolStart is what ended it
    cutStays: new Set(),     // "node id, waitingSince" of the stays in waiting that a downtime cut off
    firstTs: null,           // ts of the log's first event
    lastTs: null,            // and of the latest one
    serverStartedAt: null,
  };
}

/** Applies one log event. Returns true when something may have changed. */
export function apply(state, e) {
  if (!e || typeof e.ts !== 'number') return false;
  const changed = advance(state, e.ts);
  if (e.ev === 'Tick') return changed;
  noteDowntime(state, e); // first: it ends the counting of the waits that were open before this event
  state.firstTs ??= e.ts;
  state.lastTs = e.ts;
  hear(state, e);
  noteOrdinal(state, e);
  if (e.ev === 'ServerStart') state.serverStartedAt = e.ts;
  else if (e.ev === 'Tokens') applyTokens(state, e);
  else if (e.ev === 'AppId') applyAppId(state, e);
  else if (e.ev === 'Link') applyLink(state, e);
  else if (e.ev === 'Surface') applySurface(state, e);
  else if (e.ev === 'Config') applyConfig(state, e);
  else if (isToolStart(e)) applyToolStart(state, e);
  else applyHook(state, e);
  endWaits(state, e);
  setBack(state, e);
  settle(state, e.ts);
  return true;
}

// ---- downtime, waits and what has been heard from (SCHEMA.md section 9) ----

// Called before the event counts as the latest one: state.lastTs is the event before it.
function noteDowntime(state, e) {
  if (e.src !== 'server' || state.lastTs === null) return; // the first event of a log makes none
  let from;
  let why;
  if (e.ev === 'ServerStart') {
    // `alive` says how long the previous run went on in silence. A log written before 0.3 does not have it.
    from = Number.isFinite(e.alive) && e.alive <= e.ts ? Math.max(e.alive, state.lastTs) : state.lastTs;
    why = 'stopped';
  } else if (e.ev === 'Gap' && Number.isFinite(e.from)) {
    from = Math.max(e.from, state.lastTs);
    why = 'asleep';
  } else return;
  if (e.ts - from < DOWN_MS) return;
  state.downs.push({ from, to: e.ts, why });
  // A wait is never counted through a downtime. The node goes on saying waiting: nothing is known about it.
  for (const [id, wait] of state.openWaits) {
    keepWait(state, id, wait, from, { ev: 'Down', why }, true);
    state.cutStays.add(`${id} ${state.nodes.get(id)?.waitingSince}`);
  }
  state.openWaits.clear();
}

function keepWait(state, id, { app, from, start }, to, end, cut) {
  const wait = { id, app, from, to: Math.max(from, to), start, end, cut };
  state.waits.push(wait);
  state.began.delete(id); // it is no longer the node's latest
  return wait;
}

// ToolStart is the server's own: the node's transcript says that the tool it was waiting about began to run.
const isToolStart = e => e.ev === 'ToolStart' && e.src === 'transcript';

function applyToolStart(state, e) {
  const node = state.nodes.get(e.node);
  if (node?.status !== 'waiting' || !e.tool?.id || node.tool?.id !== e.tool.id) return;
  setStatus(node, 'working', when(e)); // the tool stays: it is running now
  node.lastEventAt = Math.max(node.lastEventAt, when(e));
  record(node, e, describe(e));
}

// The tool's own report of how long it ran can put its start earlier than the transcript did, never later.
function setBack(state, e) {
  if (e.ev !== 'PostToolUse' && e.ev !== 'PostToolUseFailure') return;
  const id = e.aid ? `a:${e.aid}` : `s:${e.sid}`;
  const found = state.began.get(id);
  if (!found || found.tool !== e.tool?.id) return;
  state.began.delete(id);
  found.wait.to = Math.max(found.wait.from, Math.min(found.wait.to, waitEnd(e)));
}

// What is kept of the event that began or ended a wait: the line a node's event list shows for it.
const stamp = e => ({ ev: e.ev, ...(e.tool?.name && { tool: e.tool.name }), text: describe(e) });

// A stay begins when a node enters waiting. A PermissionRequest for a node whose stay a downtime cut off is a
// new one: the answer to the old question may well have gone unrecorded.
function beginWait(state, node, e, was) {
  if (node.status !== 'waiting' || state.openWaits.has(node.id)) return;
  if (was === 'waiting') {
    if (e.ev !== 'PermissionRequest') return;
    node.waitingSince = when(e); // a new question after a cut one: the node's clock starts again with it
  }
  state.openWaits.set(node.id, { app: node.app, from: when(e), start: stamp(e) });
}

// Where a wait that this event closed ended. Claude Code sends nothing when a prompt is answered: the next word
// is the tool's PostToolUse, after the tool has run. Its tool.ms is that run alone, which nobody waited through
// for a person. The node's own times are not touched.
function waitEnd(e) {
  const ran = e.ev === 'PostToolUse' || e.ev === 'PostToolUseFailure' ? e.tool?.ms : undefined;
  return Number.isFinite(ran) && ran > 0 ? when(e) - ran : when(e);
}

// Records every stay that this event has ended, also that of a node the event has removed.
function endWaits(state, e) {
  for (const [id, wait] of state.openWaits) {
    if (state.nodes.get(id)?.status === 'waiting') continue;
    state.openWaits.delete(id);
    const kept = keepWait(state, id, wait, waitEnd(e), stamp(e), false); // never before it began: keepWait sees to that
    if (isToolStart(e)) state.began.set(id, { tool: e.tool.id, wait: kept });
  }
}

// Real events per tool, for the connection check.
function hear(state, e) {
  const codex = e.app === 'codex';
  const count = (of, key) => {
    const seen = of[key] ??= { first: e.ts, last: e.ts, count: 0 };
    seen.last = e.ts;
    seen.count++;
  };
  if (e.src === 'codex') count(state.heard.codex, 'files');
  if (e.src !== 'hook') return;
  count(codex ? state.heard.codex : state.heard.claude, 'hook');
  if (codex && e.ev === 'PermissionRequest') count(state.heard.codex, 'ask');
}

// Time rules. Each takes effect at its own deadline, not at the time it happens to be checked.
function advance(state, now) {
  let changed = false;
  for (const id of state.placeholders) {
    const n = state.nodes.get(id);
    if (n.status !== 'working' || now - n.startedAt < PLACEHOLDER_MS) continue;
    setStatus(n, 'failed', n.startedAt + PLACEHOLDER_MS, 'did not start');
    settle(state, n.endedAt);
    changed = true;
  }
  for (const id of state.open) {
    const run = state.runs.get(id);
    if (run.quietSince === null || now - run.quietSince < QUIET_MS) continue;
    closeRun(state, run, run.quietSince);
    changed = true;
  }
  return changed;
}

// Note when each open run went quiet.
function settle(state, ts) {
  for (const id of state.open) {
    const run = state.runs.get(id);
    const busy = [run.root, ...run.members].some(n => running(state.nodes.get(n)));
    run.quietSince = busy ? null : run.quietSince ?? ts;
  }
}

// ---- nodes ----

function makeNode(state, fields) {
  const from = state.nodes.get(fields.parent); // what a session starts runs where the session does
  const node = {
    app: from?.app ?? 'claude', surface: from?.surface ?? '',
    parent: null, run: null, name: '', rank: 0, status: 'working', detail: '', tool: null,
    model: '', effort: '', agentType: '', endedAt: null, waitingSince: null, link: 'none',
    sid: '', appId: '', cwd: '', tokens: null, helpers: null, partial: false, log: [],
    lastEventAt: fields.startedAt, ...fields,
  };
  state.nodes.set(node.id, node);
  return node;
}

function session(state, sid, ts) {
  return state.nodes.get(`s:${sid}`) ?? makeNode(state, {
    id: `s:${sid}`, kind: 'session', sid, name: `session ${sid.slice(0, 8)}`, status: 'idle', startedAt: ts,
  });
}

// Higher rank wins: 1 first prompt, 2 spawn description/title, 3 session title, 4 nickname of a Codex thread.
function setName(node, name, rank) {
  if (!name || rank < node.rank) return;
  node.name = name;
  node.rank = rank;
}

function setStatus(node, status, ts, detail = '') {
  node.status = status;
  node.detail = detail;
  node.endedAt = over(node) ? ts : null;
  node.waitingSince = status === 'waiting' ? node.waitingSince ?? ts : null;
  if (!running(node)) node.tool = null;
}

const rootOf = (state, node) => {
  while (state.nodes.has(node.parent)) node = state.nodes.get(node.parent);
  return node;
};
const isUnder = (state, node, ancestor) => {
  for (; node; node = state.nodes.get(node.parent)) if (node === ancestor) return true;
  return false;
};
const childrenOf = (state, id) => [...state.nodes.values()].filter(n => n.parent === id);

// ---- runs ----

const openRunOf = (state, rootId) => [...state.open].map(id => state.runs.get(id)).find(r => r.root === rootId);

const figures = n => n?.tokens && {
  in: n.tokens.in, out: n.tokens.out, cw: n.tokens.cw, cr: n.tokens.cr, helpers: n.helpers?.total ?? 0,
};

function newRun(state, root, ts) {
  const run = {
    id: `r:${root.sid}:${ts}`, root: root.id, startedAt: ts, endedAt: null, quietSince: null,
    members: new Set(), final: null,
    // What the root had already used. A session seen from its start had used nothing;
    // otherwise with no figure yet, the first one to arrive is taken as the baseline.
    base: figures(root) ?? (root.fromStart ? { in: 0, out: 0, cw: 0, cr: 0, helpers: 0 } : null),
  };
  state.runs.set(run.id, run);
  state.open.add(run.id);
  return run;
}

// Puts a spawned node (and any ancestor missing from it) into its root's open run.
function addToRun(state, node, ts, startedAt = ts) {
  const root = rootOf(state, node);
  if (root === node) return;
  const run = openRunOf(state, root.id) ?? newRun(state, root, startedAt);
  for (let n = node; n && n !== root; n = state.nodes.get(n.parent)) {
    run.members.add(n.id);
    n.run = run.id;
  }
  root.run = run.id;
}

function closeRun(state, run, endedAt) {
  run.endedAt = endedAt;
  run.quietSince = null;
  run.final = new Map([run.root, ...run.members]
    .filter(id => state.nodes.has(id))
    .map(id => [id, { ...state.nodes.get(id), log: undefined }]));
  state.open.delete(run.id);
}

// ---- linking ----

// Hangs a session under a parent, taking over its placeholder if there is one.
function attach(state, child, parentId, link, ts, ph = state.nodes.get(`p:${child.appId}`)) {
  const parent = state.nodes.get(parentId);
  if (!parent || isUnder(state, parent, child)) return;
  if (ph) {
    setName(child, ph.name, 2);
    child.startedAt = Math.min(child.startedAt, ph.startedAt); // keeps sibling order
    child.appId ||= ph.appId;
    for (const id of state.open) state.runs.get(id).members.delete(ph.id);
    state.nodes.delete(ph.id);
    state.placeholders.delete(ph.id);
  }
  const moved = child.parent !== parentId;
  child.parent = parentId;
  child.link = link;
  if (!moved && !ph) return;
  // A run the child opened while we took it for a root folds into the real root's run.
  const own = openRunOf(state, child.id);
  if (own) {
    state.runs.delete(own.id);
    state.open.delete(own.id);
  }
  addToRun(state, child, ts, own?.startedAt ?? ts);
  for (const id of own?.members ?? []) {
    const n = state.nodes.get(id);
    if (n) addToRun(state, n, ts);
  }
}

// First prompt of a session that was spawned: find the placeholder it belongs to.
function matchChild(state, node, child, ts) {
  node.taskHash = child.taskHash;
  if (node.parent) return;
  const waiting = [...state.placeholders].map(id => state.nodes.get(id));
  let link = 'hook';
  let ph = waiting.find(p => p.promptHash === child.taskHash);
  // A proposed session that the user started from its card: the parent never made a start call.
  const card = !ph && [...state.proposals.values()].find(p => p.promptHash === child.taskHash);
  if (card) {
    setName(node, card.title ?? card.name, 2);
    return attach(state, node, card.caller, link, ts);
  }
  if (!ph) {
    link = 'inferred';
    ph = waiting.find(p => ts - p.startedAt <= INFER_MS);
  }
  if (ph) attach(state, node, ph.parent, link, ts, ph);
}

function spawnSession(state, caller, e) {
  const s = e.spawn;
  if (s.taskId) state.proposals.set(s.taskId, { promptHash: s.promptHash, title: s.title, name: s.name, caller: caller.id });
  const key = s.childAppId ?? e.tool?.id;
  if (!s.started || !key || state.nodes.has(`p:${key}`)) return;
  const proposal = state.proposals.get(s.proposalId) ?? {};
  const promptHash = s.promptHash ?? proposal.promptHash;
  const sessions = [...state.nodes.values()].filter(n => n.kind === 'session' && !isPlaceholder(n));
  if (s.childAppId) {
    state.spawned.set(s.childAppId, caller.id);
    const known = sessions.find(n => n.appId === s.childAppId);
    if (known) return attach(state, known, caller.id, known.link === 'confirmed' ? 'confirmed' : 'hook', e.ts);
  }
  const ph = makeNode(state, {
    id: `p:${key}`, kind: 'session', parent: caller.id, link: 'hook', appId: s.childAppId ?? '',
    name: s.title ?? proposal.title ?? s.name ?? proposal.name ?? 'spawned session', rank: 2,
    startedAt: e.ts, promptHash,
  });
  state.placeholders.add(ph.id);
  addToRun(state, ph, e.ts);
  // The child may have reported in before this event did.
  const early = promptHash && sessions.find(n => !n.parent && n.taskHash === promptHash);
  if (early) attach(state, early, caller.id, 'hook', e.ts, ph);
}

function handBack(state, parent, note, ts) {
  if (!note.childSid) {
    const ph = state.nodes.get(`p:${note.childAppId}`);
    if (ph && note.failedToStart) setStatus(ph, 'failed', ts, 'did not start');
    return;
  }
  const child = session(state, note.childSid, ts);
  child.appId ||= note.childAppId;
  if (child.link !== 'confirmed') attach(state, child, parent.id, 'hook', ts);
}

function applyAppId(state, e) {
  const node = state.nodes.get(`s:${e.sid}`);
  if (node && isCodex(e)) return setName(node, e.title, 3); // the thread's title, which can change
  if (!node || !e.appId) return;
  node.appId = e.appId;
  setName(node, e.title, 2);
  const parentId = state.spawned.get(e.appId);
  if (parentId) attach(state, node, parentId, 'confirmed', e.ts);
}

function applyLink(state, e) {
  const node = state.nodes.get(`s:${e.sid}`);
  if (!node) return;
  if (e.appId) node.appId = e.appId;
  let parent;
  if (e.parentSid) {
    parent = session(state, e.parentSid, e.ts);
    parent.appId ||= e.parentAppId ?? '';
  } else if (e.parentAppId) {
    parent = [...state.nodes.values()].find(n => n.sid && n.kind === 'session' && n.appId === e.parentAppId);
  }
  if (parent) {
    attach(state, node, parent.id, 'confirmed', e.ts);
    record(node, e, 'linked to its parent session');
  }
}

function applyTokens(state, e) {
  if (isCodex(e)) {
    const sid = e.sid ?? e.node?.slice(2);
    addHelper(state, sid, e);
    const helper = state.helpers.get(sid);
    if (helper) {
      const t = e.tokens;
      helper.total = t.in + t.out + t.cw + t.cr;
      return shareHelpers(state, ownerOf(state, sid), e.ts);
    }
  }
  const node = state.nodes.get(e.node);
  if (node) setTokens(state, node, { tokens: e.tokens, helpers: e.helpers ?? helpersOf(state, node), partial: !!e.partial }, e.ts);
}

function setTokens(state, node, figure, ts) {
  Object.assign(node, figure);
  for (const run of state.runs.values()) {
    if (!run.final) {
      if (run.root === node.id) run.base ??= figures(node);
    } else if (ts - run.endedAt < 60_000 && run.final.has(node.id)) {
      // the last scan of a run closed by SessionEnd
      Object.assign(run.final.get(node.id), { tokens: node.tokens, helpers: node.helpers, partial: node.partial });
    }
  }
}

// ---- where a session runs, and the dashboard's own choices ----

/** The surface behind the entrypoint that Claude Code writes into its session file. */
export function claudeSurface(entrypoint) {
  if (typeof entrypoint !== 'string') return '';
  const text = entrypoint.trim().toLowerCase();
  if (text === 'claude-desktop') return 'desktop';
  if (text === 'claude-vscode') return 'vscode';
  if (text.startsWith('sdk')) return 'sdk';
  if (text.includes('jetbrains')) return 'jetbrains';
  return text.slice(0, 24);
}

function applySurface(state, e) {
  const node = state.nodes.get(`s:${e.sid}`);
  const surface = e.surface || claudeSurface(e.entrypoint);
  if (!node || !surface) return;
  node.surface = surface;
  // The session file is found a moment after the session: what it has spawned by then follows. What already
  // has a surface ran somewhere else, before the session was resumed here.
  const filled = [node];
  for (let i = 0; i < filled.length; i++) {
    for (const child of childrenOf(state, filled[i].id)) {
      if (child.surface || (child.kind === 'session' && !isPlaceholder(child))) continue;
      child.surface = surface;
      filled.push(child);
    }
  }
  const ids = new Set(filled.map(n => n.id));
  for (const run of state.runs.values()) {
    for (const n of run.final?.values() ?? []) if (ids.has(n.id)) n.surface ||= surface;
  }
}

function applyConfig(state, e) {
  for (const key of Object.keys(state.config)) if (typeof e[key] === 'boolean') state.config[key] = e[key];
}

// ---- Codex threads ----

// Where to go on reading after a restart. Threads that get no node count too.
function noteOrdinal(state, e) {
  if (e.src !== 'codex' || !Number.isInteger(e.ord)) return;
  const sid = e.sid ?? e.node?.slice(2);
  if (sid) state.codex.set(sid, { ord: Math.max(e.ord, state.codex.get(sid)?.ord ?? -1) });
}

function addHelper(state, sid, e) {
  if (!e.helper || !sid || state.helpers.has(sid)) return;
  state.helpers.set(sid, { parentSid: e.parentSid, total: 0 });
  // An approval hook can name the thread before its file says that it is plumbing.
  const node = state.nodes.get(`s:${sid}`);
  if (!node || childrenOf(state, node.id).length) return;
  state.gone.set(node.id, { name: node.name, kind: node.kind }); // a wait of it can still be listed
  state.nodes.delete(node.id);
  for (const id of state.open) state.runs.get(id).members.delete(node.id);
}

// The first thread at or above this one that has a node of its own.
function ownerOf(state, sid) {
  for (const seen = new Set(); state.helpers.has(sid) && !seen.has(sid);) {
    seen.add(sid);
    sid = state.helpers.get(sid).parentSid;
  }
  return sid;
}

/** The id of the node a token figure counts for: a plumbing thread's goes to the thread it works for. */
export const ownerNode = (state, id) => (state.helpers.has(id?.slice(2)) ? `s:${ownerOf(state, id.slice(2))}` : id);

function helpersOf(state, node) {
  if (node.app !== 'codex') return null;
  const own = [...state.helpers].filter(([sid, h]) => h.total && ownerOf(state, sid) === node.sid);
  return own.length ? { total: own.reduce((t, [, h]) => t + h.total, 0), agents: own.length } : null;
}

function shareHelpers(state, sid, ts) {
  const node = state.nodes.get(`s:${sid}`);
  const helpers = node && helpersOf(state, node);
  if (!helpers) return;
  const tokens = node.tokens ?? { in: 0, out: 0, cw: 0, cr: 0, msgs: 0 };
  setTokens(state, node, { tokens, helpers, partial: node.partial }, ts);
}

// Makes the node of a Codex thread, or finds it. Null when the event is not to change the tree: plumbing
// threads, and the hook events that only ask for the thread's file to be read.
function codexThread(state, e) {
  addHelper(state, e.sid, e);
  if (state.helpers.has(e.sid)) return null;
  let node = state.nodes.get(`s:${e.sid}`);
  // A turn that is over waits for nobody, also when the session files are not being read.
  const asks = e.ev === 'PermissionRequest' || (e.ev === 'Stop' && node?.status === 'waiting');
  if (e.src === 'hook' && !asks) return null;
  const at = when(e);
  const born = !node;
  node ??= makeNode(state, {
    id: `s:${e.sid}`, kind: 'session', app: 'codex', sid: e.sid, name: `session ${e.sid.slice(0, 8)}`,
    status: 'idle', startedAt: at,
  });
  if (e.src === 'codex') node.startedAt = Math.min(node.startedAt, at); // the hook may have come first
  if (e.surface) node.surface = e.surface;
  if (e.ev === 'SessionStart') node.fromStart = true; // a session file is read from its top
  if (e.parentSid && node.kind !== 'subagent') spawnedThread(state, node, e, born);
  else if (e.ev === 'SessionStart' && node.surface === 'plugin') calledByClaude(state, node, e);
  if (born) {
    for (const id of state.orphans.get(e.sid) ?? []) adopt(state, state.nodes.get(id), node, e.ts);
    state.orphans.delete(e.sid);
    shareHelpers(state, e.sid, e.ts);
  }
  return node;
}

function spawnedThread(state, node, e, born) {
  node.kind = 'subagent';
  if (born) node.status = 'working';
  if (!node.rank) node.name = 'agent';
  setName(node, e.nick, 4);
  node.agentType = e.nick ?? '';
  const parentSid = ownerOf(state, e.parentSid);
  const parent = state.nodes.get(`s:${parentSid}`);
  if (parent) return adopt(state, node, parent, e.ts);
  if (!state.orphans.has(parentSid)) state.orphans.set(parentSid, []);
  state.orphans.get(parentSid).push(node.id);
}

function adopt(state, node, parent, ts) {
  if (!node) return;
  node.surface ||= parent.surface;
  attach(state, node, parent.id, 'confirmed', ts, null);
}

const sameFolder = (a, b) => {
  const plain = p => p.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
  return Boolean(a && b) && plain(a) === plain(b);
};

// Only a call that runs the plugin's script (codexCall) can start a thread late: it may wait for an approval,
// or start several threads. One that merely mentions codex counts as over at once.
function noteCodexCall(state, node, e) {
  if (!['Bash', 'PowerShell'].includes(e.tool?.name)) return;
  const at = when(e);
  const key = `${e.sid} ${e.tool.id}`;
  if (['PostToolUse', 'PostToolUseFailure', 'PermissionDenied'].includes(e.ev)) {
    const call = state.codexRunning.get(key);
    if (call) call.end = at;
    state.codexRunning.delete(key);
  }
  const runs = e.codexCall === true;
  if (e.ev !== 'PreToolUse' || !(runs || /codex/i.test(e.tool.summary ?? ''))) return;
  const call = { id: node.id, at, cwd: e.cwd, runs, end: runs && e.tool.id ? Infinity : at };
  state.codexCalls.push(call);
  if (state.codexCalls.length > CALLS_KEPT) state.codexCalls.shift();
  if (call.end !== Infinity) return;
  // an interrupted call may never report its end
  for (const [id, c] of state.codexRunning) if (at - c.at > CALL_MAX_MS) state.codexRunning.delete(id);
  state.codexRunning.set(key, call);
}

// A thread that Claude Code's Codex plugin started does not say who asked. The shell call just before it does.
// The folder only helps to choose: the command may well change to another one before it starts Codex.
// A call logged after its thread is not looked for. Claude Code waits for the hook before it runs a command, so
// that takes a stalled server, and looking forward could hand the thread to a call that has nothing to do with it.
function calledByClaude(state, node, e) {
  if (node.parent) return;
  const at = when(e);
  const all = state.codexCalls.filter(c => c.at <= at && at - c.at <= CALL_MAX_MS && at - c.end <= CALL_MS
    && state.nodes.has(c.id));
  const sure = all.filter(c => c.runs);
  const calls = sure.length ? sure : all; // a mere mention never beats a call that runs the script
  const call = calls.findLast(c => sameFolder(c.cwd, e.cwd)) ?? calls.at(-1);
  if (call) attach(state, node, call.id, 'inferred', e.ts, null);
}

// ---- agents and workflows ----

function workflow(state, sid, runId, parentId, e) {
  let w = state.nodes.get(`w:${runId}`);
  if (!w) {
    w = makeNode(state, {
      id: `w:${runId}`, kind: 'workflow', parent: parentId, sid, link: 'hook', name: 'workflow', startedAt: when(e),
    });
    addToRun(state, w, e.ts);
  }
  return w;
}

function applyHint(state, node, hint) {
  const parent = state.nodes.get(hint.parent);
  if (parent && !isUnder(state, parent, node)) node.parent = parent.id;
  setName(node, hint.name, 2);
  node.toolId = hint.toolId;
}

function newAgent(state, e) {
  const node = makeNode(state, {
    id: `a:${e.aid}`, kind: e.task?.teammate ? 'teammate' : 'subagent', parent: `s:${e.sid}`, sid: e.sid,
    link: 'hook', agentType: e.atype, name: e.atype || `agent ${e.aid.slice(0, 6)}`, startedAt: when(e),
  });
  if (e.atype === 'workflow-subagent') {
    const w = [...state.nodes.values()].findLast(n => n.kind === 'workflow' && n.sid === e.sid && running(n));
    if (w) {
      node.parent = w.id;
      // hooks do not carry the label the workflow script gave this agent, so number them
      node.name = `${w.name} agent ${childrenOf(state, w.id).length}`;
    }
  } else if (e.ev === 'SubagentStart') {
    const queue = state.pending.get(e.sid) ?? [];
    const i = queue.findIndex(p => p.type === e.atype || (!p.type && e.atype === 'general-purpose'));
    if (i >= 0) applyHint(state, node, queue.splice(i, 1)[0]);
  }
  const hint = state.hints.get(e.aid);
  if (hint) applyHint(state, node, hint);
  addToRun(state, node, e.ts);
  return node;
}

function spawn(state, caller, e) {
  const s = e.spawn;
  const toolId = e.tool?.id;
  if (s.kind === 'session') {
    if (s.phase === 'post') spawnSession(state, caller, e);
  } else if (s.kind === 'workflow') {
    if (s.phase !== 'post' || !s.runId) return;
    const w = workflow(state, e.sid, s.runId, caller.id, e);
    setName(w, s.workflowName, 2);
    Object.assign(w, { transcriptDir: s.transcriptDir, taskId: s.taskId });
  } else if (s.kind === 'agent') {
    if (!state.pending.has(e.sid)) state.pending.set(e.sid, []);
    const queue = state.pending.get(e.sid);
    const i = queue.findIndex(p => p.toolId === toolId);
    if (s.phase === 'pre') {
      queue.push({ toolId, parent: caller.id, type: s.subagentType, name: s.description });
      return;
    }
    if (i >= 0) queue.splice(i, 1);
    if (s.phase === 'post' && s.agentId) {
      const hint = { parent: caller.id, name: s.description, toolId };
      state.hints.set(s.agentId, hint);
      const node = state.nodes.get(`a:${s.agentId}`);
      if (node) applyHint(state, node, hint);
    } else if (s.phase === 'failed' && toolId) {
      for (const n of state.nodes.values()) {
        if (n.toolId === toolId) setStatus(n, 'failed', when(e), 'agent call failed');
      }
    }
  }
}

// An agent stopped from outside sends no SubagentStop. Two signs remain: the TaskStop call that
// killed it, and its id dropping out of the session's background-task list while still running.
function stopped(state, e) {
  const stop = (n) => { if (n && running(n)) setStatus(n, 'failed', when(e), 'stopped'); };
  if (e.ev === 'PostToolUse' && e.tool?.name === 'TaskStop' && e.tool.target) {
    stop(state.nodes.get(`a:${e.tool.target}`));
    for (const w of state.nodes.values()) {
      if (w.kind !== 'workflow' || w.sid !== e.sid || w.taskId !== e.tool.target) continue;
      childrenOf(state, w.id).forEach(stop);
      stop(w);
    }
  }
  // The app also tells the session how each background task ended, as a prompt.
  for (const task of e.tasks ?? []) {
    const bad = BAD_TASK.includes(task.status);
    if (bad) stop(state.nodes.get(`a:${task.id}`));
    for (const w of state.nodes.values()) {
      if (w.kind !== 'workflow' || w.sid !== e.sid || w.taskId !== task.id || !running(w)) continue;
      if (bad) { childrenOf(state, w.id).forEach(stop); stop(w); }
      else if (task.status === 'completed') setStatus(w, 'done', when(e));
    }
  }
  if (!e.bg) return;
  const listed = new Set(e.bg.map(t => t.id));
  for (const n of state.nodes.values()) {
    if (n.sid !== e.sid || !n.id.startsWith('a:')) continue;
    if (listed.has(n.id.slice(2))) n.wasListed = true;
    else if (n.wasListed) stop(n);
  }
}

// A workflow ends when no agent of it is busy and its background task is no longer running.
function finishWorkflows(state, e) {
  const turnEnded = !e.aid && (e.ev === 'Stop' || e.ev === 'SessionEnd');
  if (!turnEnded && !e.bg) return;
  for (const w of state.nodes.values()) {
    if (w.kind !== 'workflow' || w.sid !== e.sid || !running(w)) continue;
    const task = e.bg?.find(t => t.id === w.taskId);
    if (BAD_TASK.includes(task?.status)) setStatus(w, 'failed', when(e), `task ${task.status}`);
    else if (task?.status !== 'running') {
      const agents = childrenOf(state, w.id);
      if (!agents.some(running) && (turnEnded || (w.taskId && agents.length))) setStatus(w, 'done', when(e));
    }
  }
}

// ---- hook events ----

function applyStatus(state, node, e) {
  const tool = e.tool;
  const at = when(e);
  const clearTool = () => {
    if (node.tool && (tool?.id ? node.tool.id === tool.id : node.tool.name === tool?.name)) node.tool = null;
  };
  // A session file is read a moment after the hook that said the thread waits: what it did before that
  // does not end the wait.
  if (e.src === 'codex' && node.status === 'waiting' && at < node.waitingSince) {
    if (e.ev === 'PostToolUse' || e.ev === 'PostToolUseFailure') clearTool();
    if (e.ev !== 'PreToolUse') return;
  }
  switch (e.ev) {
    case 'TurnStart':
    case 'UserPromptSubmit':
    case 'SubagentStart':
      return setStatus(node, 'working', at);
    case 'PreToolUse':
      if (node.status !== 'waiting') setStatus(node, 'working', at);
      node.tool = tool && { id: tool.id, name: tool.name, summary: tool.summary, since: at };
      return;
    case 'PostToolUse':
    case 'PostToolUseFailure':
      clearTool();
      // SubagentStop can arrive before the last PostToolUse, which must not revive the agent.
      if (!over(node)) setStatus(node, 'working', at);
      return;
    case 'PermissionDenied':
      clearTool();
      if (node.status === 'waiting') setStatus(node, 'working', at);
      return;
    case 'PermissionRequest':
      return setStatus(node, 'waiting', at, `permission_prompt: ${tool?.name ?? ''}`);
    case 'Notification': {
      const type = e.notif?.type;
      if (!WAIT_NOTICES.includes(type) || node.status === 'waiting') return;
      return setStatus(node, 'waiting', at, node.tool ? `${type}: ${node.tool.name}` : type);
    }
    case 'SessionStart':
      if (e.start?.source === 'startup') setStatus(node, 'idle', at);
      if (e.start?.source === 'resume') setStatus(node, 'working', at);
      return;
    case 'Stop':
      // a spawned Codex thread was started for one job; a session takes another prompt
      if (!e.aid) setStatus(node, node.kind === 'subagent' ? 'done' : 'idle', at);
      return;
    case 'Interrupt': // the user pressed Esc: the turn is over and no Stop follows
      if (!e.aid && !over(node)) setStatus(node, 'idle', at);
      return;
    case 'SubagentStop':
      if (e.aid && node.status !== 'failed') setStatus(node, 'done', at);
      return;
    case 'StopFailure':
      if (!e.aid) setStatus(node, 'failed', at, e.fail?.error ?? 'stop failed');
      return;
    case 'SessionEnd':
      if (e.aid) return;
      for (const n of state.nodes.values()) {
        if (n.sid === e.sid && (n.kind === 'subagent' || n.kind === 'teammate') && running(n)) {
          setStatus(n, 'failed', at, 'session ended');
        }
      }
      return setStatus(node, 'done', at);
  }
}

function record(node, e, text) {
  node.log.push({ ts: when(e), ev: e.ev, text });
  if (node.log.length > LOG_SIZE) node.log.shift();
}

function describe(e) {
  if (isToolStart(e)) return `${e.tool?.name ?? 'A tool'} began to run`;
  if (e.tool) {
    return [e.tool.name, e.tool.summary].filter(Boolean).join(': ') + (e.tool.error ? ` - ${e.tool.error}` : '');
  }
  return e.prompt ?? e.notif?.message ?? e.fail?.error ?? e.start?.source ?? e.end?.reason
    ?? e.interrupt?.reason ?? e.abort ?? e.task?.subject ?? e.atype ?? '';
}

function applyHook(state, e) {
  if (!e.sid) return;
  if (isCodex(e) && !codexThread(state, e)) return;
  let node = e.aid ? state.nodes.get(`a:${e.aid}`) : null;
  if (e.aid && !node && !e.atype) return; // an unnamed helper agent: no node
  const own = session(state, e.sid, when(e));
  if (e.aid) node ??= newAgent(state, e);
  else node = own;

  node.lastEventAt = e.at === undefined ? e.ts : Math.max(node.lastEventAt, when(e)); // hook and file can cross
  for (const key of ['cwd', 'model', 'effort', 'tpath', 'atpath']) if (e[key]) node[key] = e[key];
  if (e.tpath) own.tpath ??= e.tpath;
  if (e.aid && e.task?.teammate) node.kind = 'teammate';
  if (!e.aid) {
    setName(node, e.title, 3);
    if (e.start?.source === 'startup') node.fromStart = true;
    if (e.ev === 'UserPromptSubmit') {
      // app-generated prompts start with a tag and make poor names
      if (node.rank < 1 && !e.prompt?.startsWith('<')) setName(node, e.prompt, 1);
      if (!node.prompted && e.child) matchChild(state, node, e.child, e.ts);
      node.prompted = true;
    }
  }

  const runId = /[\\/]workflows[\\/]([^\\/]+)[\\/]/.exec(e.atpath ?? '')?.[1];
  if (e.aid && runId) {
    const w = workflow(state, e.sid, runId, own.id, e);
    if (node.parent !== w.id) {
      node.parent = w.id;
      addToRun(state, node, e.ts);
    }
  }

  record(node, e, describe(e));
  if (!isCodex(e)) noteCodexCall(state, node, e);
  const was = node.status;
  applyStatus(state, node, e);
  beginWait(state, node, e, was);
  if (e.ev === 'PermissionDenied') { // a refused Agent call will never start
    state.pending.set(e.sid, (state.pending.get(e.sid) ?? []).filter(p => p.toolId !== e.tool?.id));
  }
  if (e.spawn) spawn(state, node, e);
  if (!e.aid) for (const note of e.notes ?? []) handBack(state, node, note, e.ts);
  for (const task of e.bg ?? []) {
    const n = state.nodes.get(`a:${task.id}`);
    if (n && BAD_TASK.includes(task.status) && n.status !== 'failed') setStatus(n, 'failed', when(e), `task ${task.status}`);
  }
  stopped(state, e);
  finishWorkflows(state, e);
  if (e.ev === 'SessionEnd' && !e.aid && !node.parent) {
    const run = openRunOf(state, node.id);
    if (run) closeRun(state, run, run.quietSince ?? e.ts);
  }
}

// ---- snapshots ----

const sum = f => f.in + f.out + f.cw + f.cr + f.helpers;

function tokensOf(n) {
  const f = figures(n);
  return f ? { ...f, total: sum(f), estimated: running(n) || n.partial } : null;
}

// The root's own usage during one run: what it has now minus what it had when the run opened.
function share(run, root) {
  const now = figures(root);
  if (!now || !run.base) return null;
  const f = {};
  for (const key of Object.keys(now)) f[key] = Math.max(0, now[key] - run.base[key]);
  return { ...f, total: sum(f), estimated: !!run.final || running(root) || root.partial };
}

// Whether this node says waiting about a stay that a downtime cut and no new wait has taken up (SCHEMA.md 9.2).
// The node given may be a closed run's copy, which is why the stay is asked for and not only the node.
function waitCut(state, n) {
  if (n.status !== 'waiting' || !state.cutStays.has(`${n.id} ${n.waitingSince}`)) return false;
  return !(state.openWaits.has(n.id) && state.nodes.get(n.id)?.waitingSince === n.waitingSince);
}

// Stored nodes -> Node objects, with rollups computed over exactly the nodes given.
function view(state, list) {
  const out = list.sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id)).map(n => ({
    id: n.id, parent: n.parent, run: n.run, kind: n.kind, app: n.app, surface: n.surface, name: n.name, status: n.status, detail: n.detail,
    tool: n.tool && { name: n.tool.name, summary: n.tool.summary, since: n.tool.since },
    model: n.model, effort: n.effort, agentType: n.agentType,
    startedAt: n.startedAt, endedAt: n.endedAt, lastEventAt: n.lastEventAt, waitingSince: n.waitingSince,
    ...(waitCut(state, n) && { waitCut: true }),
    link: n.link, sid: n.sid, appId: n.appId, cwd: n.cwd,
    tokens: 'share' in n ? n.share : tokensOf(n),
    rollup: { total: 0, estimated: false, nodes: 0, working: 0, waiting: 0, failed: 0 },
  }));
  const byId = new Map(out.map(n => [n.id, n]));
  for (const n of out) {
    // workflows and placeholders have no transcript, so no figure is expected of them
    const missing = !n.tokens && n.kind !== 'workflow' && !isPlaceholder(n);
    for (let a = n; a; a = byId.get(a.parent)) {
      const r = a.rollup;
      r.total += n.tokens?.total ?? 0;
      r.estimated ||= missing || !!n.tokens?.estimated;
      r.nodes++;
      if (n.status === 'working' || n.status === 'waiting' || n.status === 'failed') r[n.status]++;
    }
  }
  return out;
}

function runNodes(state, run) {
  const list = run.final ? [...run.final.values()]
    : [run.root, ...run.members].map(id => state.nodes.get(id)).filter(Boolean);
  return view(state, list.map(n => (n.id === run.root
    ? { ...n, run: run.id, share: share(run, n) }
    : { ...n, run: run.id })));
}

function summarizeRun(run, nodes) {
  const root = nodes.find(n => n.id === run.root);
  const count = status => nodes.filter(n => n.status === status).length;
  return {
    id: run.id, root: run.root, name: root?.name ?? '',
    startedAt: run.startedAt, endedAt: run.endedAt, open: !run.final, nodes: nodes.length,
    tokens: {
      total: nodes.reduce((t, n) => t + (n.tokens?.total ?? 0), 0),
      estimated: !!run.final || !!root?.rollup.estimated,
    },
    working: count('working'), waiting: count('waiting'), failed: count('failed'),
    apps: [...new Set([root, ...nodes].filter(Boolean).map(n => n.app))], // the root's first
  };
}

const newestFirst = runs => runs.sort((a, b) => b.startedAt - a.startedAt);

export function runList(state) {
  return newestFirst([...state.runs.values()].map(run => summarizeRun(run, runNodes(state, run))));
}

export function runTree(state, id) {
  const run = state.runs.get(id);
  if (!run) return null;
  const nodes = runNodes(state, run);
  return { run: summarizeRun(run, nodes), nodes };
}

export function snapshot(state, now) {
  const kids = new Map(); // parent id -> children (Map.groupBy needs Node 21, and 20 is supported)
  for (const n of state.nodes.values()) {
    if (!kids.has(n.parent)) kids.set(n.parent, []);
    kids.get(n.parent).push(n);
  }
  const live = [];
  const roots = new Set();
  for (const root of kids.get(null) ?? []) {
    const tree = [root];
    for (let i = 0; i < tree.length; i++) tree.push(...(kids.get(tree[i].id) ?? []));
    if (!openRunOf(state, root.id) && !tree.some(n => now - n.lastEventAt <= LIVE_MS)) continue;
    roots.add(root.id);
    live.push(...tree);
  }
  return {
    serverStartedAt: state.serverStartedAt,
    now,
    nodes: view(state, live),
    runs: newestFirst([...state.runs.values()]
      .filter(r => roots.has(r.root))
      .map(r => summarizeRun(r, runNodes(state, r)))),
  };
}

export function nodeDetail(state, id) {
  // a placeholder replaced after its run closed lives on only in that run's final tree
  const node = state.nodes.get(id) ?? [...state.runs.values()].find(r => r.final?.has(id))?.final.get(id);
  if (!node) return null;
  const tree = [node];
  for (let i = 0; i < tree.length; i++) tree.push(...childrenOf(state, tree[i].id));
  return { node: view(state, tree).find(n => n.id === id), events: node.log?.toReversed() ?? [], stored: node };
}

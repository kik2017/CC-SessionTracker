// The reducer (SCHEMA.md section 2) and the snapshot builders (section 3).
// apply() depends only on the state and the event, so replaying the log rebuilds the same tree.

const PLACEHOLDER_MS = 120_000; // a spawned session that has not reported in by then failed
const QUIET_MS = 90_000;        // a run closes after this much quiet
const INFER_MS = 600_000;       // how old a placeholder may be for a guess without a hash match
const LIVE_MS = 12 * 3600_000;
const LOG_SIZE = 50;

const BAD_TASK = ['failed', 'killed', 'stopped', 'cancelled'];
const WAIT_NOTICES = ['permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input'];

export const running = n => n?.status === 'working' || n?.status === 'waiting';
const over = n => n.status === 'done' || n.status === 'failed';
export const isPlaceholder = n => n.id.startsWith('p:');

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
    serverStartedAt: null,
  };
}

/** Applies one log event. Returns true when something may have changed. */
export function apply(state, e) {
  if (!e || typeof e.ts !== 'number') return false;
  const changed = advance(state, e.ts);
  if (e.ev === 'Tick') return changed;
  if (e.ev === 'ServerStart') state.serverStartedAt = e.ts;
  else if (e.ev === 'Tokens') applyTokens(state, e);
  else if (e.ev === 'AppId') applyAppId(state, e);
  else if (e.ev === 'Link') applyLink(state, e);
  else applyHook(state, e);
  settle(state, e.ts);
  return true;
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
  const node = {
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

// Higher rank wins: 1 first prompt, 2 spawn description/title, 3 session title.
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
  const node = state.nodes.get(e.node);
  if (!node) return;
  Object.assign(node, { tokens: e.tokens, helpers: e.helpers ?? null, partial: !!e.partial });
  for (const run of state.runs.values()) {
    if (!run.final) {
      if (run.root === node.id) run.base ??= figures(node);
    } else if (e.ts - run.endedAt < 60_000 && run.final.has(node.id)) {
      // the last scan of a run closed by SessionEnd
      Object.assign(run.final.get(node.id), { tokens: node.tokens, helpers: node.helpers, partial: node.partial });
    }
  }
}

// ---- agents and workflows ----

function workflow(state, sid, runId, parentId, ts) {
  let w = state.nodes.get(`w:${runId}`);
  if (!w) {
    w = makeNode(state, {
      id: `w:${runId}`, kind: 'workflow', parent: parentId, sid, link: 'hook', name: 'workflow', startedAt: ts,
    });
    addToRun(state, w, ts);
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
    link: 'hook', agentType: e.atype, name: e.atype || `agent ${e.aid.slice(0, 6)}`, startedAt: e.ts,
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
    const w = workflow(state, e.sid, s.runId, caller.id, e.ts);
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
        if (n.toolId === toolId) setStatus(n, 'failed', e.ts, 'agent call failed');
      }
    }
  }
}

// An agent stopped from outside sends no SubagentStop. Two signs remain: the TaskStop call that
// killed it, and its id dropping out of the session's background-task list while still running.
function stopped(state, e) {
  const stop = (n) => { if (n && running(n)) setStatus(n, 'failed', e.ts, 'stopped'); };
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
      else if (task.status === 'completed') setStatus(w, 'done', e.ts);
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
    if (BAD_TASK.includes(task?.status)) setStatus(w, 'failed', e.ts, `task ${task.status}`);
    else if (task?.status !== 'running') {
      const agents = childrenOf(state, w.id);
      if (!agents.some(running) && (turnEnded || (w.taskId && agents.length))) setStatus(w, 'done', e.ts);
    }
  }
}

// ---- hook events ----

function applyStatus(state, node, e) {
  const tool = e.tool;
  const clearTool = () => {
    if (node.tool && (tool?.id ? node.tool.id === tool.id : node.tool.name === tool?.name)) node.tool = null;
  };
  switch (e.ev) {
    case 'UserPromptSubmit':
    case 'SubagentStart':
      return setStatus(node, 'working', e.ts);
    case 'PreToolUse':
      if (node.status !== 'waiting') setStatus(node, 'working', e.ts);
      node.tool = tool && { id: tool.id, name: tool.name, summary: tool.summary, since: e.ts };
      return;
    case 'PostToolUse':
    case 'PostToolUseFailure':
      clearTool();
      // SubagentStop can arrive before the last PostToolUse, which must not revive the agent.
      if (!over(node)) setStatus(node, 'working', e.ts);
      return;
    case 'PermissionDenied':
      clearTool();
      if (node.status === 'waiting') setStatus(node, 'working', e.ts);
      return;
    case 'PermissionRequest':
      return setStatus(node, 'waiting', e.ts, `permission_prompt: ${tool?.name ?? ''}`);
    case 'Notification': {
      const type = e.notif?.type;
      if (!WAIT_NOTICES.includes(type) || node.status === 'waiting') return;
      return setStatus(node, 'waiting', e.ts, node.tool ? `${type}: ${node.tool.name}` : type);
    }
    case 'SessionStart':
      if (e.start?.source === 'startup') setStatus(node, 'idle', e.ts);
      if (e.start?.source === 'resume') setStatus(node, 'working', e.ts);
      return;
    case 'Stop':
      if (!e.aid) setStatus(node, 'idle', e.ts);
      return;
    case 'SubagentStop':
      if (e.aid && node.status !== 'failed') setStatus(node, 'done', e.ts);
      return;
    case 'StopFailure':
      if (!e.aid) setStatus(node, 'failed', e.ts, e.fail?.error ?? 'stop failed');
      return;
    case 'SessionEnd':
      if (e.aid) return;
      for (const n of state.nodes.values()) {
        if (n.sid === e.sid && (n.kind === 'subagent' || n.kind === 'teammate') && running(n)) {
          setStatus(n, 'failed', e.ts, 'session ended');
        }
      }
      return setStatus(node, 'done', e.ts);
  }
}

function record(node, e, text) {
  node.log.push({ ts: e.ts, ev: e.ev, text });
  if (node.log.length > LOG_SIZE) node.log.shift();
}

function describe(e) {
  if (e.tool) {
    return [e.tool.name, e.tool.summary].filter(Boolean).join(': ') + (e.tool.error ? ` - ${e.tool.error}` : '');
  }
  return e.prompt ?? e.notif?.message ?? e.fail?.error ?? e.start?.source ?? e.end?.reason
    ?? e.task?.subject ?? e.atype ?? '';
}

function applyHook(state, e) {
  if (!e.sid) return;
  let node = e.aid ? state.nodes.get(`a:${e.aid}`) : null;
  if (e.aid && !node && !e.atype) return; // an unnamed helper agent: no node
  const own = session(state, e.sid, e.ts);
  if (e.aid) node ??= newAgent(state, e);
  else node = own;

  node.lastEventAt = e.ts;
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
    const w = workflow(state, e.sid, runId, own.id, e.ts);
    if (node.parent !== w.id) {
      node.parent = w.id;
      addToRun(state, node, e.ts);
    }
  }

  record(node, e, describe(e));
  applyStatus(state, node, e);
  if (e.ev === 'PermissionDenied') { // a refused Agent call will never start
    state.pending.set(e.sid, (state.pending.get(e.sid) ?? []).filter(p => p.toolId !== e.tool?.id));
  }
  if (e.spawn) spawn(state, node, e);
  if (!e.aid) for (const note of e.notes ?? []) handBack(state, node, note, e.ts);
  for (const task of e.bg ?? []) {
    const n = state.nodes.get(`a:${task.id}`);
    if (n && BAD_TASK.includes(task.status) && n.status !== 'failed') setStatus(n, 'failed', e.ts, `task ${task.status}`);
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

// Stored nodes -> Node objects, with rollups computed over exactly the nodes given.
function view(list) {
  const out = list.sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id)).map(n => ({
    id: n.id, parent: n.parent, run: n.run, kind: n.kind, name: n.name, status: n.status, detail: n.detail,
    tool: n.tool && { name: n.tool.name, summary: n.tool.summary, since: n.tool.since },
    model: n.model, effort: n.effort, agentType: n.agentType,
    startedAt: n.startedAt, endedAt: n.endedAt, lastEventAt: n.lastEventAt, waitingSince: n.waitingSince,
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
  return view(list.map(n => (n.id === run.root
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
    nodes: view(live),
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
  return { node: view(tree).find(n => n.id === id), events: node.log?.toReversed() ?? [], stored: node };
}

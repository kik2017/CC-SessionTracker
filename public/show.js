// The Show tab's host: canvas, animation loop, scene, HUD, controls, replay and export.
// The contracts are SCHEMA.md sections 4 (styles), 5 (Jarvis mode panels), 6 (colours and the
// power budget) and 9 (the wait clock, exports, what may move), where the later one wins. Styles and panels
// get nothing that could identify the work: real names stay in this file unless the viewer ticks "Show names".
'use strict';
(() => {

const T = window.ShowTheme;   // every colour comes from show-theme.js
const PALETTE = Object.freeze({
  bg: T.bg, core: T.iceHot, working: T.ice, accent: T.iris, done: T.status.done, waiting: T.status.waiting,
  failed: T.status.failed, idle: T.status.idle, link: T.border, text: T.text,
});
const SANS = 'system-ui, "Segoe UI", sans-serif';
const MONO = 'ui-monospace, "Cascadia Mono", Consolas, monospace';
// replay, in seconds: the root alone, then the run up to PLAY, then the held final frame
const LEAD = 0.8, PLAY = 13, END = 15;
const ENDED = new Set(['done', 'failed']);
const APPS = ['claude', 'codex'];
const appOf = data => (data.app === 'codex' ? 'codex' : 'claude');   // a node that does not say is Claude's
// Jarvis mode draws the panels in this order, after the stage. 'frame' and 'overlay' cover the whole
// canvas and belong to the frame file: decoration below the panels, callout and reactions above them.
const PANELS = ['frame', 'top', 'logMain', 'toolMix', 'roster', 'logSnap', 'fleet', 'depth', 'throughput', 'timeline', 'activity', 'terrain', 'bars3d', 'cube', 'overlay'];
const LOG_MAX = 200, SERIES = 60;
// hud.history keeps at most this many records, and is cut back to the second figure
const HISTORY_MAX = 8000, HISTORY_KEEP = 6000;
// on a time axis no quiet stretch counts for more than this, in ms
const IDLE_CAP = 8000;
const PANEL_FPS = 15;     // a panel's repaints a second at Full power, unless it says otherwise
const SETTLE = 600;       // ms a panel keeps repainting after its stamp changed, so that easings finish
// Idle looks idle (9.12): what the host holds still when nothing works, one switch each.
const IDLE_DOT_BEAT = false;       // true: at idle the dot before the source label breathes slowly
const IDLE_CALLOUT_TOUR = false;   // true: at idle the callout card goes round all the agents
const IDLE_WAIT_RING = false;      // true: at idle a waiting node's ring still pulses (a wait the feeds do not count)
const IDLE_RATES_RUN = false;      // true: at idle the rate charts' minute slides on; false: it holds the last minute of work
const TOUR_SECONDS = 4;            // how long the callout card stays on one of several working agents
// ms between looks at the waits of a live tree, and while one of them is open
const WAITS_EVERY = 60000, WAITS_OPEN = 10000;
// a clip is recorded in the first of these the browser can do (9.9)
const VIDEO_TYPES = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1.42E01E', 'video/mp4',
  'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const styles = [];
const panels = new Map();
const failedPanels = new Set();
let hudMode = 'jarvis';
try { if (localStorage.getItem('show.hud') === 'clean') hudMode = 'clean'; } catch {}
let panelsFor = null;   // the tree the panels were last reset for
const layers = new Map();   // panel name -> its own offscreen canvas and when it was painted

/* ---------- power (SCHEMA.md section 6) ---------- */

let powerChoice = 'auto';
try {
  const stored = localStorage.getItem('show.power');
  if (stored === 'full' || stored === 'lite') powerChoice = stored;
} catch {}
// what Auto starts from; from there it follows measurements
let autoPower = motion.matches || navigator.hardwareConcurrency <= 4 || navigator.deviceMemory <= 4 ? 'lite' : 'full';
let autoChanged = -Infinity, calmSince = 0, measuredSince = 0, governedAt = 0, lastTick = 0, nextDue = 0;
let gaps = [], costs = [];   // the last few seconds: ms between display frames, ms spent drawing
// hud.perf, replaced once a second
let perf = Object.freeze({ ms: 0, fps: 0, power: powerChoice === 'auto' ? autoPower : powerChoice, auto: powerChoice === 'auto' });

const exporting = () => !!recorder || wantRecord || wantSave;
// pictures that leave the page are always drawn in full
const powerNow = () => (exporting() ? 'full' : powerChoice === 'auto' ? autoPower : powerChoice);

function forgetMeasurements(now) {
  gaps = [];
  costs = [];
  measuredSince = now;
  calmSince = now;
  lastTick = 0;
}

const average = list => (list.length ? list.reduce((sum, s) => sum + s.ms, 0) / list.length : 0);
const since = (list, from) => list.filter(s => s.at > from);

// Once a second: publish the real figures, and let Auto move between Full and Lite.
function govern(now) {
  if (now - governedAt < 1000) return;
  governedAt = now;
  gaps = since(gaps, now - 3000);
  costs = since(costs, now - 3000);
  const second = since(costs, now - 1000);
  const before = powerNow();
  if (now - measuredSince >= 3000 && !exporting()) {
    const ms = average(costs), gap = average(gaps);
    const settled = now - autoChanged >= 10000;
    if (autoPower === 'full') {
      if (settled && (ms > 8 || gap > 21)) { autoPower = 'lite'; autoChanged = calmSince = now; }
    } else {
      // late frames also count against going back: on a slow display it would flip for ever
      if (ms >= 3 || gap > 21) calmSince = now;
      if (settled && now - calmSince >= 15000) { autoPower = 'full'; autoChanged = now; }
    }
  }
  const power = powerNow();
  perf = Object.freeze({
    ms: Math.round(average(second.length ? second : costs) * 10) / 10,
    fps: second.length,
    power, auto: powerChoice === 'auto',
  });
  if (power !== before || (ui && ui.receipt.hidden === !!window.Receipt)) renderControls();
  renderPerf();
  renderAttention();   // the waits get longer
  // at least once a minute while live, and more often while a wait is open (9.7)
  if (Date.now() - waitsAsked >= (waits.items.some(w => w.to === null) ? WAITS_OPEN : WAITS_EVERY)) loadWaits();
}

// The host's own figures about drawing the picture, in the gear menu: never on the canvas,
// so in no saved image or clip.
function renderPerf() {
  if (!ui || !perf.fps || ui.settings.hidden) return;
  ui.perf.textContent = `${perf.ms.toFixed(1)} ms · ${perf.fps} fps · ${perf.power === 'lite' ? 'Lite' : 'Full'}${perf.auto ? ' (auto)' : ''}`;
}

function setPower(next) {
  powerChoice = next;
  try { localStorage.setItem('show.power', next); } catch {}
  forgetMeasurements(performance.now());
  renderControls();
}

let ui = null, ctx = null;
let active = false, raf = 0, lastFrame = 0, time = 0, refresh = 0;
let styleId = '', instance = null, broken = false, needsReset = false;
let names = false, portrait = false;
let splitTokens = false;   // the token counter's second line: tokens per app

let liveNodes = [], hasData = false, liveDirty = false, nodesAreSample = false;
let runs = [], runsLoaded = false;
let choice = '';        // 'live:<root node id>' | 'run:<run id>'
let picked = false;     // the viewer chose it; until then the host may change it
let mode = 'live';
let tree = newTree();
let replay = null;
let seq = 0;
const rootNumber = new Map();

let recorder = null, wantRecord = false, wantSave = false;
const videoTypes = window.MediaRecorder && HTMLCanvasElement.prototype.captureStream
  ? VIDEO_TYPES.filter(type => MediaRecorder.isTypeSupported(type)) : [];
const fileKind = type => (type?.startsWith('video/mp4') ? 'mp4' : 'webm');

// The connection, as the page tells it (9.6): until it says otherwise the server is there. `heldAt` is when it
// was last lost, the moment the picture is held at; `snapshotAt` is when the last snapshot came.
let online = true, heldAt = 0, snapshotAt = 0;
const offline = () => !online && mode === 'live';
// The counted waits of the tree on screen, from /api/waits (9.3). `key` is the choice they belong to.
const NO_WAITS = Object.freeze({ items: [], from: 0, at: 0, wait: null, truncated: false });
const NO_FIGURES = Object.freeze({ active: false, ms: 0, total: 0, count: 0 });
let waits = { ...NO_WAITS, key: '' }, waitsAsked = 0, waitRequest = 0, waitingNodes = '';

/* ---------- the scene ---------- */

// info holds what a style must not see: data ids and real names.
function newTree() {
  return {
    root: null, list: [], events: [], info: new Map(), byData: new Map(), tags: new Map(), nextTag: 1, hud: newHud(), pinned: null,
    shownAt: 0,         // when its nodes were first looked at: one born after that was born on screen
    reads: new Map(),   // data id -> the last token reading of a node that has left the tree
    catchUp: false,     // the next look at the live nodes only takes note: what changed is already past
    failed: false,      // its run could not be loaded
  };
}

// what Jarvis mode remembers about one tree
function newHud() {
  const zeros = () => new Array(SERIES).fill(0);
  return {
    log: [], history: [], pinnedLog: null, pinnedKey: '', seq: 0, tools: new Map(), toolList: [], activity: [], axis: null, axisKey: '',
    calls: new Map(), matrix: null, matrixAgents: null,   // tool calls by agent tag
    spawns: null, spawnsFor: null, spawnsAlong: null,
    series: { tokensPerMin: zeros(), eventsPerSec: zeros() }, buckets: zeros(), second: null, added: 0, addedTokens: 0, seen: 0,
    focus: null, focusSince: 0, pin: null, pinUntil: 0, bursts: [],
    moments: { spawnBurst: -Infinity, failure: -Infinity, waiting: -Infinity, finale: -Infinity },
  };
}

const clip = (text, max) => (text.length > max ? text.slice(0, max - 1) + '…' : text);
// no label at all unless the viewer asked for names
const labelOf = sn => (names ? clip(tree.info.get(sn).name || '', 42) : '');
// the tool's name only; anything from an MCP server is just "MCP"
function toolName(tool) {
  if (!tool) return null;
  if (tool.name.startsWith('mcp__')) return 'MCP';
  return /^\w{1,24}$/.test(tool.name) ? tool.name : 'TOOL';
}
function shortModel(model) {
  const short = String(model || '').replace(/^claude-/, '').replace(/-\d{8}$/, '');
  return /^[a-z0-9.-]{1,24}$/.test(short) ? short : '';
}

function addNode(data, parent, status, quiet) {
  const sn = {
    id: 'n' + ++seq,            // never the data id: that one contains the session id
    parent, children: [], depth: parent ? parent.depth + 1 : 0,
    index: parent ? tree.info.get(parent).next++ : 0,
    kind: data.kind, app: appOf(data), status, tool: null, model: shortModel(data.model), label: '', color: '', lit: 0, dim: 0, hot: 0, rim: 0,
    tokens: data.tokens?.total ?? 0, born: time, ended: ENDED.has(status) ? time : null, s: {},
  };
  tree.info.set(sn, {
    dataId: data.id, appId: data.appId, name: data.name, next: 0, toolKey: '', read: tree.reads.get(data.id),
    startedAt: data.startedAt, endedAt: data.endedAt, lastAt: data.startedAt, run: data.run, agent: null, toolUntil: 0,
  });
  sn.label = labelOf(sn);
  tree.byData.set(data.id, sn);
  if (parent) parent.children.push(sn); else tree.root = sn;
  if (!quiet) tree.events.push({ type: 'spawn', node: sn, at: time });
  return sn;
}

function dropNode(sn) {
  for (const child of [...sn.children]) dropNode(child);
  if (tree.pinned === sn) tree.pinned = null;
  if (sn.parent) sn.parent.children.splice(sn.parent.children.indexOf(sn), 1); else tree.root = null;
  const info = tree.info.get(sn);
  if (info.agent) tree.tags.set(info.dataId, info.agent.tag);   // it keeps its tag if it comes back
  if (info.read !== undefined) tree.reads.set(info.dataId, info.read);
  tree.byData.delete(info.dataId);
  tree.info.delete(sn);
  tree.events = tree.events.filter(e => e.node !== sn);
}

function setStatus(sn, status, quiet) {
  if (sn.status === status) return;
  if (!quiet) tree.events.push({ type: 'status', node: sn, at: time, from: sn.status, to: status });
  sn.status = status;
  sn.ended = ENDED.has(status) ? sn.ended ?? time : null;
}

function relist() {
  tree.list = [];
  const walk = sn => { tree.list.push(sn); sn.children.forEach(walk); };
  if (tree.root) walk(tree.root);
}

// A root and everything under it, parents first, siblings in start order.
function subtree(rootId, nodes) {
  const kids = Map.groupBy(nodes, n => n.parent);
  const list = nodes.filter(n => n.id === rootId);
  for (let i = 0; i < list.length; i++) list.push(...(kids.get(list[i].id) ?? []));
  return list;
}

function syncLive() {
  liveDirty = false;
  const data = subtree(choice.slice(5), liveNodes);
  if (!data.length) return;
  const first = !tree.root;   // nodes present when the tree is first shown just exist
  // and what changed while the tab was away is not happening now: the log has it (prefill)
  const quiet = first || tree.catchUp;
  tree.catchUp = false;
  if (first) tree.shownAt = Date.now();
  const wanted = new Map(data.map(d => [d.id, d]));

  // a placeholder that turned into a real session keeps its scene node
  for (const [dataId, sn] of [...tree.byData]) {
    if (wanted.has(dataId) || !dataId.startsWith('p:')) continue;
    const appId = tree.info.get(sn).appId || dataId.slice(2);
    const real = data.find(d => d.appId === appId && !tree.byData.has(d.id));
    if (!real) continue;
    tree.byData.delete(dataId);
    tree.byData.set(real.id, sn);
    tree.info.get(sn).dataId = real.id;
  }
  // gone, or moved under another parent (a corrected link): drop it, and re-add it below
  for (const [dataId, sn] of [...tree.byData]) {
    if (!tree.info.has(sn)) continue;
    const d = wanted.get(dataId);
    if (!d || (sn.parent && tree.byData.get(d.parent) !== sn.parent)) dropNode(sn);
  }

  for (const d of data) {
    let sn = tree.byData.get(d.id);
    const fresh = !sn;
    if (fresh) sn = addNode(d, tree.root ? tree.byData.get(d.parent) : null, d.status, quiet);
    const info = tree.info.get(sn);
    info.name = d.name;
    info.appId = d.appId;
    info.startedAt = d.startedAt;
    info.endedAt = d.endedAt;
    info.lastAt = d.lastEventAt || d.startedAt;
    info.run = d.run;
    sn.app = appOf(d);
    sn.kind = d.kind;
    sn.model = shortModel(d.model);
    sn.label = labelOf(sn);
    setStatus(sn, d.status, quiet);

    const toolKey = d.tool ? `${d.tool.name} ${d.tool.since}` : '';
    sn.tool = toolName(d.tool);
    if (toolKey && toolKey !== info.toolKey && !quiet) tree.events.push({ type: 'tool', node: sn, at: time, tool: sn.tool });
    info.toolKey = toolKey;

    const total = d.tokens?.total;
    if (total !== undefined) {
      // A first reading is the node's whole life so far. It is a rise only for a node born while the tree was
      // on screen (the rule of /api/run/events); for anything older it is a baseline.
      const had = info.read ?? (!quiet && d.startedAt >= tree.shownAt ? 0 : total);
      if (total > had && !quiet) tree.events.push({ type: 'tokens', node: sn, at: time, amount: total - had });
      info.read = sn.tokens = total;
    }
  }
  relist();
  if (first) prefill();
}

/* ---------- history from the log ---------- */

// Every tool call (name only) and every rise in a node's tokens during these runs.
async function fetchHistory(runIds) {
  const parts = await Promise.all(runIds.map(id => getJSON('/api/run/events?id=' + encodeURIComponent(id))
    .then(reply => reply.events ?? [])
    .catch(err => { console.error('Show: could not load the run history', err); return []; })));
  return parts.flat().sort((a, b) => a.ts - b.ts);
}

// A live tree starts with what its root's run has already done. This fills the HUD's data only:
// nothing here becomes a scene event, so no style animates the past.
async function prefill() {
  if (mode !== 'live' || !tree.root) return;
  const target = tree, hud = (tree.hud = newHud()), shownAt = Date.now();
  panelsFor = null;
  const run = tree.info.get(tree.root).run;
  if (!run) return;
  const history = await fetchHistory([run]);
  if (tree === target && tree.hud === hud) addHistory(history, run, shownAt);
}

// Only what is older than `shownAt`: everything later arrives as an ordinary live event.
function addHistory(history, run, shownAt) {
  agentList();
  const h = tree.hud, records = [], amounts = [];
  const tagOf = sn => tree.info.get(sn).agent.tag;
  const record = (clock, tag, type, text, status, amount) => {
    if (clock < shownAt) records.push({ seq: 0, at: -Infinity, clock, tag, type, text, status, amount });
  };
  // births and ends are on the nodes themselves
  for (const sn of tree.list) {
    const info = tree.info.get(sn);
    if (info.run !== run) continue;
    if (sn.parent) record(info.startedAt, tagOf(sn.parent), 'SPAWN', info.agent.tag);
    if (ENDED.has(sn.status) && info.endedAt) record(info.endedAt, info.agent.tag, 'STATUS', sn.status.toUpperCase(), sn.status);
  }
  for (const e of history) {
    const sn = tree.byData.get(e.node);
    if (!sn || e.ts >= shownAt) continue;
    if (e.type === 'tool') {
      const name = toolName({ name: String(e.tool) });
      record(e.ts, tagOf(sn), 'TOOL', name);
      countCall(tagOf(sn), name);
    } else if (e.type === 'tokens' && e.amount > 0) {
      record(e.ts, tagOf(sn), 'TOKENS', '+' + Math.floor(e.amount).toLocaleString('en-US'), undefined, e.amount);
      amounts.push(e);
    }
  }
  records.sort((a, b) => a.clock - b.clock);
  // in front of what has arrived since, in the same array
  const all = records.concat(h.history);
  all.forEach((r, i) => { r.seq = i + 1; });
  h.seq = all.length;
  h.log = all.slice(-LOG_MAX);
  h.history.length = 0;
  for (const r of all.slice(-HISTORY_MAX)) h.history.push(r);
  h.activity.push(...records.map(r => r.clock));
  fillSeries(records, amounts, shownAt);
}

const anyWorking = () => tree.list.some(sn => sn.status === 'working');

// the last minute of the series, as it would have been sampled; where nothing works, the last minute of work
function fillSeries(records, amounts, shownAt) {
  const h = tree.hud, wall = performance.now(), epoch = Date.now();
  const last = records.at(-1)?.clock;
  const late = IDLE_RATES_RUN || !last || anyWorking() ? 0 : shownAt - last;   // how long the window has stood
  h.second = late ? Math.floor(wall / 1000) : h.second ?? Math.floor(wall / 1000);
  const secondOf = ts => Math.floor((wall - (epoch - ts - late)) / 1000);
  const perSecond = list => {
    const sums = new Map();
    for (const [ts, v] of list) sums.set(secondOf(ts), (sums.get(secondOf(ts)) ?? 0) + v);
    return sums;
  };
  const events = perSecond(records.filter(r => r.clock + late > shownAt - 61000).map(r => [r.clock, 1]));
  const tokens = perSecond(amounts.filter(e => e.ts + late > shownAt - 121000).map(e => [e.ts, e.amount]));
  const eventsPerSec = [], tokensPerMin = [], buckets = [];
  for (let i = 0; i < SERIES; i++) {
    const second = h.second - SERIES + i;
    let minute = 0;
    for (let k = 0; k < 60; k++) minute += tokens.get(second - k) ?? 0;
    eventsPerSec.push(h.series.eventsPerSec[i] + (events.get(second) ?? 0));
    tokensPerMin.push(h.series.tokensPerMin[i] + minute);
    buckets.push(h.buckets[i] + (tokens.get(second) ?? 0));
  }
  h.series = { eventsPerSec, tokensPerMin };
  h.buckets = buckets;
  h.added += events.get(h.second) ?? 0;
  h.addedTokens += tokens.get(h.second) ?? 0;
}

/* ---------- waits (SCHEMA.md 9.3 and 9.7) ---------- */

// The host takes its waits from the feed alone and never works one out from the tree's statuses.

const waitQuery = key => (key.startsWith('run:') ? 'run=' + encodeURIComponent(key.slice(4)) : 'root=' + encodeURIComponent(key.slice(5)));

// The counted waits of one tree, oldest first; null when they cannot be had.
async function fetchWaits(key) {
  try {
    const reply = await getJSON('/api/waits?' + waitQuery(key));
    const items = (Array.isArray(reply.items) ? reply.items : [])
      .filter(w => w?.type === 'wait' && Number.isFinite(w.from) && (w.to === null || Number.isFinite(w.to)))
      .sort((a, b) => a.from - b.from);
    return { items, from: reply.from || 0, at: reply.now || Date.now(), wait: reply.wait ?? null, truncated: !!reply.truncated };
  } catch (err) {
    console.warn('Show: could not load the waits', err);
    return null;
  }
}

// asks again for the live tree on screen
async function loadWaits() {
  const key = choice;
  if (!active || !online || mode !== 'live' || !key) return;
  const request = ++waitRequest;
  waitsAsked = Date.now();
  const data = await fetchWaits(key);
  if (request !== waitRequest || key !== choice || mode !== 'live' || !online) return;
  waits = { ...(data ?? NO_WAITS), key };
  if (!data) waitsAsked -= WAITS_EVERY - 5000;   // after a failure nothing is shown, and it asks again soon
}

// The figures at one moment: the union of the waits from the scope's start up to then.
function waitAt(data, moment, start) {
  let total = 0, count = 0, from = 0, to = -Infinity, covered = false;
  for (const w of data.items) {   // oldest first
    const began = Math.max(w.from, start);
    if (began > moment) break;
    if (w.to !== null && w.to <= start) continue;
    count++;
    if (w.to === null || w.to > moment) covered = true;
    const end = Math.max(began, Math.min(w.to ?? moment, moment));
    if (began > to) {
      total += Math.max(0, to - from);
      from = began;
      to = end;
    } else to = Math.max(to, end);
  }
  if (count) total += to - from;
  const ms = covered ? moment - from : 0;   // the unbroken stretch that reaches this moment
  // only the latest waits were sent: the feed's own sums say how much there really was
  if (data.truncated && data.wait && moment >= data.at) {
    total = Math.max(total, data.wait.ms + (covered && data.wait.open ? moment - data.at : 0));
    count = Math.max(count, data.wait.count);
  }
  return Object.freeze({ active: covered, ms, total, count });
}

// The moment on screen: the real clock in live (held where it was when the server was lost), the run's own
// clock in a replay.
function momentNow() {
  if (replay) return finale() ? replay.t1 : Math.round(replay.line.toReal(replay.t));
  return offline() ? heldAt : Date.now();
}

function waitNow(moment) {
  if (!tree.root) return NO_FIGURES;
  const data = replay ? replay.waits : waits.key === choice ? waits : NO_WAITS;
  const own = choice.startsWith('run:') ? replay?.t0 : tree.info.get(tree.root).startedAt;
  return waitAt(data, moment, Math.max(data.from, own || 0));
}

// the first that applies (9.7)
const stateOf = wait => (offline() ? 'offline' : wait.active ? 'waiting' : anyWorking() ? 'working' : 'idle');

// Where a picture comes from (9.9): no setting, mode or view takes it away.
function sourceLabel() {
  const speed = replayRate() ?? 0, tenths = Math.floor(speed * 10) / 10;
  const times = speed >= 0.1 ? ` ×${tenths >= 10 ? Math.floor(speed) : tenths}` : '';
  const again = finale() ? 'REPLAY ENDED' : 'REPLAY' + times;
  if (sampleOn()) return mode === 'replay' ? `SAMPLE · ${again}` : 'SAMPLE';
  if (mode === 'replay') return again;
  return online ? 'LIVE' : 'DISCONNECTED';
}

/* ---------- replay ---------- */

// Maps a run's real time onto the replay. Long quiet gaps are capped so none takes over.
function timeline(times) {
  const points = [...new Set(times)].sort((a, b) => a - b);
  const gaps = points.slice(1).map((t, i) => t - points[i]);
  const length = cap => gaps.reduce((sum, g) => sum + Math.min(g, cap), 0);
  // no gap gets more than this share of the replay (a larger share when there are only a few)
  const share = Math.max(0.14, 1.5 / gaps.length);
  let low = 0, cap = Math.max(0, ...gaps);
  if (cap > share * length(cap)) {
    for (let i = 0; i < 50; i++) {
      const mid = (low + cap) / 2;
      if (mid > share * length(mid)) cap = mid; else low = mid;
    }
  }
  cap = Math.min(cap, IDLE_CAP);
  const total = length(cap) || 1;
  const at = [LEAD];
  for (const g of gaps) at.push(at.at(-1) + Math.min(g, cap) / total * (PLAY - LEAD));
  const between = (from, to, x) => {
    let i = 1, high = from.length - 1;   // the first point at or after x
    while (i < high) {
      const mid = (i + high) >> 1;
      if (from[mid] < x) i = mid + 1; else high = mid;
    }
    const span = from[i] - from[i - 1];
    const part = span ? Math.min(1, Math.max(0, (x - from[i - 1]) / span)) : 1;
    return to[i - 1] + (to[i] - to[i - 1]) * part;
  };
  return {
    toReplay: real => (points.length > 1 ? between(points, at, real) : LEAD),
    toReal: rt => (points.length > 1 ? between(at, points, rt) : points[0]),
  };
}

const MARKED = { failed: true, waiting: true };
const BEFORE = 0.35;   // a jump lands this long before the moment, so that it is seen to happen

// data: root first. Replayed: each node's recorded start and end, the tool calls and token rises
// the log holds for these runs, and the waits the feed gives.
function startReplay(data, from, to, history = [], waited = NO_WAITS) {
  const root = data[0];
  const byId = new Map(data.map(d => [d.id, d]));
  const t0 = Math.min(from, to), t1 = Math.max(from, to);
  const within = t => Math.min(t1, Math.max(t0, t));
  const ends = d => d.endedAt && ENDED.has(d.status);
  const known = history.filter(e => byId.has(e.node) && e.ts >= t0 && e.ts <= t1
    && (e.type === 'tool' || (e.type === 'tokens' && e.amount > 0)));
  const line = timeline([t0, t1, ...data.slice(1).map(d => within(d.startedAt)), ...data.filter(ends).map(d => within(d.endedAt)), ...known.map(e => e.ts),
    ...waited.items.flatMap(w => [within(w.from), within(w.to ?? t1)])]);

  // at the same moment: births, the ends of waits, what happened, the starts of waits, then ends
  const steps = [];
  const step = (kind, rank, ts, order, d, extra) => steps.push({ kind, rank, ts, at: line.toReplay(ts), order, d, ...extra });
  // while a recorded wait lasts its node shows waiting, and so is not counted as working
  const held = new Set();
  waited.items.forEach((w, order) => {
    const d = byId.get(w.node);
    if (!d) return;
    const start = Math.max(w.from, d.startedAt, t0), end = Math.min(w.to ?? t1, t1);
    if (end <= start) return;
    held.add(d);
    step('wait', 1.5, start, order, d);
    // one cut short by a downtime goes on showing waiting until the node is heard from again
    if (w.to !== null && w.to < t1) step(w.cut ? 'cut' : 'resume', 0.5, end, order, d);
  });
  data.forEach((d, order) => {
    if (d !== root) step('spawn', 0, within(d.startedAt), order, d);
    // no end recorded: the run's final status, at the end
    if (ends(d)) step('end', 2, within(d.endedAt), order, d);
    // still waiting when the run was read: it has been since then
    else if (d.status === 'waiting' && d.waitingSince >= t0 && d.waitingSince <= t1) {
      if (!held.has(d)) step('end', 2, d.waitingSince, order, d);
    } else step('end', 2, t1, order, d, { at: PLAY });
  });
  const gained = new Map();
  known.forEach((e, order) => {
    if (e.type === 'tool') step('tool', 1, e.ts, order, byId.get(e.node), { tool: toolName({ name: String(e.tool) }) });
    else {
      step('tokens', 1, e.ts, order, byId.get(e.node), { amount: e.amount });
      gained.set(e.node, (gained.get(e.node) ?? 0) + e.amount);
    }
  });
  const inOrder = (a, b) => a.at - b.at || a.rank - b.rank || a.order - b.order;
  steps.sort(inOrder);
  // spawns a moment apart arrive together: one burst, and the same picture on every replay
  let burst = -1;
  for (const s of steps) {
    if (s.kind !== 'spawn') continue;
    if (s.at - burst < 0.2) s.at = burst; else burst = s.at;
  }
  steps.sort(inOrder);
  // the moments worth jumping to: agents launched, every wait, a failure
  const marks = [];
  for (const s of steps) {
    const type = s.kind === 'spawn' ? 'launch' : s.kind === 'wait' ? 'waiting'
      : s.kind === 'end' && s.at < PLAY && s.d.status in MARKED ? s.d.status : '';
    if (type && !marks.some(m => m.type === type && s.at - m.at < 0.05)) marks.push({ type, at: s.at, t: (s.at - LEAD) / (PLAY - LEAD) });
  }

  // a node starts with what the log does not account for, and rises to its final figure
  const start = new Map(data.map(d => [d.id, Math.max(0, (d.tokens?.total ?? 0) - (gained.get(d.id) ?? 0))]));
  tree = newTree();
  needsReset = true;
  mode = 'replay';
  replay = { data, byId, root, t0, t1, line, history, waits: waited, start, steps, marks, next: 0, t: 0, series: spanSeries(steps, line, t0, t1, root), shown: null };
  addNode(root, null, 'working', true).tokens = start.get(root.id);
  relist();
  renderControls();
}

// The two series of a whole replayed run: 60 equal slices of its squeezed time axis.
function spanSeries(steps, line, t0, t1, root) {
  const slot = PLAY - LEAD;
  const bounds = Array.from({ length: SERIES + 1 }, (_, i) => (i === 0 ? t0 : i === SERIES ? t1 : line.toReal(LEAD + slot * i / SERIES)));
  const count = new Array(SERIES).fill(0);
  for (const s of steps) {
    if (s.kind === 'cut' || (s.kind === 'end' && s.d.status === 'working')) continue;
    if (s.kind === 'spawn' && s.d === root) continue;
    const i = Math.floor((line.toReplay(s.ts) - LEAD) / slot * SERIES);
    count[Math.min(SERIES - 1, Math.max(0, i))]++;
  }
  const amounts = steps.filter(s => s.kind === 'tokens').sort((a, b) => a.ts - b.ts);
  let first = 0, last = 0, minute = 0;
  const tokensPerMin = [];
  for (let i = 0; i < SERIES; i++) {
    const end = bounds[i + 1];
    while (last < amounts.length && amounts[last].ts <= end) minute += amounts[last++].amount;
    while (first < last && amounts[first].ts <= end - 60000) minute -= amounts[first++].amount;
    tokensPerMin.push(minute);
  }
  return {
    eventsPerSec: count.map((n, i) => Math.floor(n / Math.max(1, (bounds[i + 1] - bounds[i]) / 1000) * 10) / 10),
    tokensPerMin,
  };
}

function stepReplay(dt) {
  if (!replay) return;
  replay.t = Math.min(END, replay.t + dt);
  let changed = false;
  const ensure = d => tree.byData.get(d.id) ?? (changed = true, born(d));
  const born = d => {
    const sn = addNode(d, ensure(replay.byId.get(d.parent) ?? replay.root), 'working', false);
    sn.tokens = replay.start.get(d.id);
    tree.events.at(-1).ts = d.startedAt;
    return sn;
  };
  while (replay.next < replay.steps.length && replay.steps[replay.next].at <= replay.t + 1e-6) {
    const step = replay.steps[replay.next++];
    const sn = ensure(step.d);
    // a final status with no recorded moment of its own is nothing the node did
    const info = tree.info.get(sn);
    if (step.kind !== 'end' || step.at < PLAY) info.lastAt = step.ts;
    const change = status => {
      const before = tree.events.length;
      setStatus(sn, status);
      if (tree.events.length > before) tree.events.at(-1).ts = step.ts;
    };
    // heard from again after a wait that a downtime cut short
    if (info.cut && (step.kind === 'tool' || step.kind === 'tokens')) {
      info.cut = false;
      if (sn.status === 'waiting') change('working');
    }
    if (step.kind === 'end') {
      change(step.d.status);
      sn.tool = null;
      sn.tokens = step.d.tokens?.total ?? sn.tokens;
    } else if (step.kind === 'wait') {
      if (!ENDED.has(sn.status)) change('waiting');
    } else if (step.kind === 'resume') {
      if (sn.status === 'waiting') change('working');
    } else if (step.kind === 'cut') {
      info.cut = true;
    } else if (step.kind === 'tool') {
      sn.tool = step.tool;
      info.toolUntil = replay.t + 1.2;   // the log does not say when a call ended
      tree.events.push({ type: 'tool', node: sn, at: time, tool: step.tool, ts: step.ts });
    } else if (step.kind === 'tokens') {
      sn.tokens = Math.min(step.d.tokens?.total ?? Infinity, sn.tokens + step.amount);
      tree.events.push({ type: 'tokens', node: sn, at: time, amount: step.amount, ts: step.ts });
    }
  }
  if (changed) relist();
  for (const sn of tree.list) if (sn.tool && tree.info.get(sn).toolUntil < replay.t) sn.tool = null;
}

// Puts the replay at `t` as if it had played to there: nothing on the way is animated.
function seek(t) {
  const held = tree.pinned && tree.info.get(tree.pinned).dataId;
  if (t < replay.t) startReplay(replay.data, replay.t0, replay.t1, replay.history, replay.waits);
  stepReplay(Math.max(0, t - replay.t));
  agentList();
  addRecords(tree.events, Math.round(replay.line.toReal(replay.t)));
  tree.events = [];
  Object.assign(tree.hud, { moments: newHud().moments, bursts: [], pin: null });
  tree.pinned = tree.byData.get(held) ?? null;
}

// to the next moment on the replay's timeline, or the one before; just after one, back means the one before it
function jump(forward) {
  if (!replay || recorder || wantRecord) return;
  const from = replay.t + BEFORE + 0.02;
  const mark = forward ? replay.marks.find(m => m.at > from) : replay.marks.findLast(m => m.at < replay.t - 0.5);
  if (mark) seek(Math.max(0, mark.at - BEFORE));
  else if (!forward) seek(0);
}

/* ---------- a pinned node ---------- */

// Holds the picture on one node, by its scene node; the same one again, or null, lets go.
function pin(sn) {
  tree.pinned = sn && sn !== tree.pinned ? sn : null;
}

// Each node's part in it, eased: `lit` for the pinned one and the line back to the core, `dim` for the rest.
function easePin(dt) {
  const line = new Set(), over = hovered && tree.byData.get(hovered), bright = new Set();
  for (let sn = tree.pinned; sn; sn = sn.parent) line.add(sn);
  for (let sn = over; sn; sn = sn.parent) bright.add(sn);   // pointed at in the waiting strip: lit, the rest stays as it is
  const k = motion.matches ? 1 : 1 - Math.exp(-dt / 0.12);
  const towards = (v, to) => (Math.abs(to - v) < 0.01 ? to : v + (to - v) * k);
  for (const sn of tree.list) {
    const lit = line.has(sn) || bright.has(sn);
    sn.lit = towards(sn.lit, lit ? 1 : 0);
    sn.dim = towards(sn.dim, line.size && !lit ? 1 : 0);
    sn.hot = towards(sn.hot, sn === tree.pinned || sn === over ? 1 : 0);
  }
}

// The node drawn at (x, y) on the canvas, or null. `placedAt` says how the style's coordinates lie on it.
let placedAt = null, spoken = '';
function nodeAt(x, y) {
  if (!placedAt) return null;
  const { view, core, zoom, reach } = placedAt;
  if (x < view.x || y < view.y || x > view.x + view.w || y > view.y + view.h) return null;
  let best = null, nearest = Infinity;
  for (const sn of tree.list) {
    if (!sn.at) continue;
    const away = Math.hypot(view.x + core.x + (sn.at.x - core.x) * zoom - x, view.y + core.y + (sn.at.y - core.y) * zoom - y);
    // the core is drawn large, and gives way to any node beside it
    if (away > (sn.parent ? reach : reach * 2)) continue;
    const score = sn.parent ? away : away + reach;
    if (score < nearest) { nearest = score; best = sn; }
  }
  return best;
}

/* ---------- which tree ---------- */

function liveRoots() {
  const ids = new Set(liveNodes.map(n => n.id));
  return liveNodes.filter(n => !ids.has(n.parent)).map(n => ({ node: n, count: subtree(n.id, liveNodes).length }));
}

function bestChoice() {
  const roots = liveRoots().sort((a, b) => b.count - a.count || b.node.lastEventAt - a.node.lastEventAt);
  if (roots.length) return 'live:' + roots[0].node.id;
  const run = hasData && runsLoaded && runs.find(r => !r.open);
  return run ? 'run:' + run.id : '';
}

// Keeps a tree selected. A live tree, once chosen, stays until it is gone.
function settleChoice(reconsider) {
  if (!active) return;
  // never switch trees under a recording; the picker is still kept up to date
  if (!recorder) {
    if (choice.startsWith('live:') && mode === 'live' && hasData && !liveNodes.some(n => n.id === choice.slice(5))) {
      choice = '';
      picked = false;
    }
    if (!picked && (reconsider || !choice.startsWith('live:'))) {
      const best = bestChoice();
      if (best && best !== choice) select(best);
    }
  }
  renderPicker();
}

function select(key) {
  choice = key;
  tree = newTree();
  replay = null;
  needsReset = true;
  if (key.startsWith('live:')) {
    mode = 'live';
    liveDirty = true;
    loadWaits();
  } else {
    mode = 'replay';
    loadRun(key);
  }
  renderControls();
}

async function loadRun(key) {
  try {
    const id = key.slice(4);
    const [{ run, nodes }, history, waited] = await Promise.all([getJSON('/api/run?id=' + encodeURIComponent(id)), fetchHistory([id]), fetchWaits(key)]);
    if (choice !== key) return;
    const root = nodes.find(n => n.id === run.root);
    if (!root) throw new Error('the run has no root');
    const ids = new Set(nodes.map(n => n.id));
    const linked = nodes.map(n => (n === root || ids.has(n.parent) ? n : { ...n, parent: root.id }));
    startReplay(subtree(root.id, linked), run.startedAt, run.endedAt ?? Date.now(), history, waited ?? NO_WAITS);
  } catch (err) {
    console.error('Show: could not load the run', err);
    if (choice === key) tree.failed = true;
  }
}

// true from the replay's held final frame until the tree or the mode changes
const finale = () => !!replay && replay.t >= PLAY - 1e-6;

// Replay button: restart, or replay the chosen live tree from its recorded starts and ends.
async function playReplay() {
  if (replay) return startReplay(replay.data, replay.t0, replay.t1, replay.history, replay.waits);
  if (!choice.startsWith('live:')) return loadRun(choice);
  const key = choice;
  const data = subtree(key.slice(5), liveNodes);
  if (!data.length) return;
  picked = true;
  // a live tree can span several runs of its root
  const [history, waited] = await Promise.all([fetchHistory([...new Set(data.map(d => d.run).filter(Boolean))]), fetchWaits(key)]);
  if (choice !== key || replay) return;
  const starts = data.slice(1).map(d => d.startedAt);
  let from = starts.length ? Math.min(...starts) : data[0].startedAt;
  // from the first launch, or from the first wait where one came before it
  const first = waited?.items.find(w => (w.to ?? Infinity) > data[0].startedAt)?.from;
  if (first !== undefined) from = Math.max(data[0].startedAt, Math.min(from, first));
  const to = data.some(d => !d.endedAt) ? Date.now() : Math.max(...data.map(d => d.endedAt));
  startReplay(data, from, to, history, waited ?? NO_WAITS);
}

function goLive() {
  if (!choice.startsWith('live:')) return;
  picked = true;
  select(choice);
}

// The page says where the data comes from: the real log, or the sample run.
const sampleOn = () => !!window.CCDash?.sample;
const api = path => window.CCDash?.api?.(path) ?? path;

async function getJSON(path) {
  const reply = await fetch(api(path), { cache: 'no-store' });
  if (!reply.ok) throw new Error(reply.status);
  return reply.json();
}

async function loadRuns() {
  if (!online) return;   // there is no one to ask
  const sample = sampleOn();
  try {
    const list = await getJSON('/api/runs');
    if (sample !== sampleOn()) return;   // asked before the page changed over
    runs = list;
    runsLoaded = true;
    settleChoice(false);
  } catch (err) {
    console.error('Show: could not load the runs', err);
  }
}

// The page went over to the sample run, or back: nothing of the other one stays on screen.
function changeSource() {
  stopRecording();
  rootNumber.clear();   // the other source counts its sessions from one
  runs = [];
  runsLoaded = false;
  waits = { ...NO_WAITS, key: '' };
  waitingNodes = '';
  if (nodesAreSample !== sampleOn()) { liveNodes = []; hasData = false; snapshotAt = 0; }   // the page may have sent the new ones already
  choice = '';
  picked = false;
  mode = 'live';
  tree = newTree();
  replay = null;
  needsReset = true;
  settleChoice(true);
  renderControls();
  renderAttention();
  if (active) loadRuns();
}

/* ---------- Jarvis: layout and data (SCHEMA.md section 5) ---------- */

// 1 at a 1080px-high wide canvas (less if it is narrower than 16:9); in portrait, 18px type at this
// unit is 28px on a 1080px-wide canvas.
const unit = (w, h) => (portrait ? w / 694 : Math.min(h / 1080, w / 1920));

function layout(w, h, u) {
  const g = 12 * u;
  // a cell given in fractions of the canvas, less half a gutter inside and a whole one at the edge
  const cell = (x0, y0, x1, y1) => {
    const left = x0 * w + (x0 <= 0 ? g : g / 2), right = x1 * w - (x1 >= 1 ? g : g / 2);
    const top = y0 * h + (y0 <= 0 ? g : g / 2), bottom = y1 * h - (y1 >= 1 ? g : g / 2);
    const x = Math.round(left), y = Math.round(top);
    return { x, y, w: Math.max(1, Math.round(right) - x), h: Math.max(1, Math.round(bottom) - y) };
  };
  if (!portrait) {
    const top = 0.12, floor = 0.85, column = floor - top;
    const logEnd = top + column * 0.38, terrainEnd = logEnd + column * 0.32;
    const roster = top + column * 0.38, cube = roster + column * 0.28, snap = cube + column * 0.18;
    return {
      top: cell(0, 0, 1, top),
      logMain: cell(0, top, 0.25, logEnd),
      terrain: cell(0, logEnd, 0.25, terrainEnd),
      bars3d: cell(0, terrainEnd, 0.25, floor),
      toolMix: null,   // bars3d shows the same totals
      stage: cell(0.25, top, 0.75, floor),
      roster: cell(0.75, top, 1, roster),
      cube: cell(0.75, roster, 1, cube),
      logSnap: cell(0.75, cube, 1, snap),
      fleet: cell(0.75, snap, 0.875, floor),
      depth: cell(0.875, snap, 1, floor),
      throughput: cell(0, floor, 0.3, 1),
      timeline: cell(0.3, floor, 0.7, 1),
      activity: cell(0.7, floor, 1, 1),
    };
  }
  const stage = cell(0, 0.10, 1, 0.50), throughput = cell(0, 0.50, 0.5, 0.57);
  // two equal gauges on the stage's lower corners, 10 units above the chart strip
  const gw = Math.round(stage.w * 0.26), gh = Math.round(stage.h * 0.22);
  const gy = Math.round(throughput.y - 10 * u) - gh;
  return {
    top: cell(0, 0, 1, 0.10),
    stage,
    fleet: { x: stage.x, y: gy, w: gw, h: gh },
    toolMix: { x: stage.x + stage.w - gw, y: gy, w: gw, h: gh },
    throughput,
    activity: cell(0.5, 0.50, 1, 0.57),
    logMain: cell(0, 0.57, 1, 0.75),
    roster: cell(0, 0.75, 1, 0.87),
    terrain: cell(0, 0.87, 0.5, 1),
    cube: cell(0.5, 0.87, 1, 1),
    bars3d: null, logSnap: null, timeline: null, depth: null,
  };
}

// where a style's core sits in its canvas, and how much Jarvis magnifies the style about that point
const coreOf = safe => ({ x: safe.x + safe.w / 2, y: safe.y + safe.h * 0.505 });
const zoomNow = () => (portrait ? 1.2 : 1.35);
// Portrait has two gauges on the stage's lower corners: the style's safe box stops above them.
const PORTRAIT_CLEAR = 0.8;

// gives new nodes their tags in the order they were spawned, and lists the agents CORE first.
// Sorted again only when the tree itself changes.
function agentList() {
  if (tree.sortedFor === tree.list) return tree.sorted;
  const fresh = tree.list.filter(sn => !tree.info.get(sn).agent);
  fresh.sort((a, b) => tree.info.get(a).startedAt - tree.info.get(b).startedAt);
  for (const sn of fresh) {
    const info = tree.info.get(sn);
    const tag = sn === tree.root ? 'CORE'
      : tree.tags.get(info.dataId) ?? 'A-' + String(tree.nextTag++).padStart(2, '0');
    sn.color = T.agentColor(tag);
    info.agent = {
      tag, color: sn.color, name: '', app: sn.app, kind: sn.kind, status: sn.status, depth: sn.depth, model: sn.model, tool: sn.tool,
      tokens: sn.tokens, elapsed: 0, quiet: null, changedAt: sn.born, node: sn, at: null,
    };
  }
  const number = a => (a.tag === 'CORE' ? 0 : Number(a.tag.slice(2)));
  tree.sortedFor = tree.list;
  tree.sorted = tree.list.map(sn => tree.info.get(sn).agent).sort((a, b) => number(a) - number(b));
  return tree.sorted;
}

function updateAgents(now, stage, core, zoom) {
  const agents = agentList();   // already sorted by draw()
  for (const a of agents) {
    const sn = a.node, info = tree.info.get(sn);
    if (a.status !== sn.status || a.tool !== sn.tool || a.tokens !== sn.tokens) a.changedAt = time;
    a.name = sn.label;
    a.app = sn.app;
    a.kind = sn.kind;
    a.status = sn.status;
    a.depth = sn.depth;
    a.model = sn.model;
    a.tool = sn.tool;
    a.tokens = sn.tokens;
    const end = ENDED.has(sn.status) && info.endedAt ? Math.min(now, info.endedAt) : now;
    a.elapsed = Math.max(0, (end - info.startedAt) / 1000) || 0;
    // seconds since anything was heard of it; one that has ended, or only groups others, is not silent
    a.quiet = ENDED.has(sn.status) || sn.kind === 'workflow' ? null : Math.max(0, (now - info.lastAt) / 1000) || 0;
    const at = sn.at;
    a.at = null;
    a.rim = (sn.rim || 8) * zoom;   // how far it reaches from there, on the canvas
    if (!stage || !at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) continue;
    const x = core.x + (at.x - core.x) * zoom, y = core.y + (at.y - core.y) * zoom;
    // magnified out of the stage: not on screen
    if (x >= 0 && x <= stage.w && y >= 0 && y <= stage.h) a.at = { x: stage.x + x, y: stage.y + y };
  }
  return agents;
}

function countCall(tag, name) {
  const h = tree.hud;
  h.tools.set(name, (h.tools.get(name) ?? 0) + 1);
  if (!h.calls.has(tag)) h.calls.set(tag, new Map());
  h.calls.get(tag).set(name, (h.calls.get(tag).get(name) ?? 0) + 1);
  h.toolList = null;
  h.matrix = null;
}

// who called what: the same object until a call is added (or one of its agents leaves the tree)
function toolMatrix(agents) {
  const h = tree.hud;
  if (!h.matrix || h.matrixAgents !== agents) {
    const listed = agents.filter(a => h.calls.has(a.tag));
    const tools = h.toolList.map(t => t.name);
    h.matrixAgents = agents;
    h.matrix = { tools, agents: listed.map(a => a.tag), counts: listed.map(a => tools.map(name => h.calls.get(a.tag).get(name) ?? 0)) };
  }
  return h.matrix;
}

// one record for each real event of this frame; also notes the moments the frame reacts to
function addRecords(events, now) {
  const h = tree.hud, added = [];
  for (const e of events) {
    const info = tree.info.get(e.node);
    if (!info?.agent) continue;
    const record = { seq: 0, at: time, clock: e.ts ?? now, tag: info.agent.tag, type: '', text: '', status: undefined, amount: undefined };
    if (e.type === 'spawn') {
      record.type = 'SPAWN';
      record.tag = tree.info.get(e.node.parent)?.agent?.tag ?? 'CORE';
      record.text = info.agent.tag;
      h.bursts = h.bursts.filter(t => time - t <= 0.5);
      h.bursts.push(time);
      if (h.bursts.length >= 3 && time - h.moments.spawnBurst > 0.5) h.moments.spawnBurst = time;
    } else if (e.type === 'status') {
      record.type = 'STATUS';
      record.status = e.to;
      record.text = e.to.toUpperCase();
      if (e.to === 'failed') { h.moments.failure = time; h.pin = info.agent; h.pinUntil = time + 6; }
      if (e.to === 'waiting') h.moments.waiting = time;
    } else if (e.type === 'tool') {
      record.type = 'TOOL';
      record.text = e.tool;
      countCall(record.tag, e.tool);
    } else if (e.type === 'tokens') {
      record.type = 'TOKENS';
      record.amount = e.amount;
      record.text = '+' + Math.floor(e.amount).toLocaleString('en-US');
    } else continue;
    record.seq = ++h.seq;
    added.push(record);
  }
  if (added.length) {
    h.log = [...h.log, ...added].slice(-LOG_MAX);
    for (const r of added) h.history.push(r);
    if (h.history.length > HISTORY_MAX) h.history.splice(0, h.history.length - HISTORY_KEEP);
    h.activity.push(...added.map(r => r.clock));
    if (h.activity.length > 8000) h.activity = h.activity.slice(-6000);
  }
  h.toolList ??= [...h.tools].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return added;
}

// One sample a second of real time. What happened while the loop was stopped is only noticed when it
// starts again, so it is logged but not counted as this second's traffic. While nothing works the window
// stands on the last minute of work, once all that was counted is in it (9.12).
function sampleSeries(added) {
  const h = tree.hud, wall = performance.now(), second = Math.floor(wall / 1000);
  h.second ??= second;
  const holds = !IDLE_RATES_RUN && !added.length && !h.added && !h.addedTokens && !anyWorking();
  const passed = holds ? 0 : Math.min(SERIES, second - h.second);
  for (let i = 0; i < passed; i++) {
    h.buckets = [...h.buckets.slice(1), i ? 0 : h.addedTokens];
    h.series = {
      eventsPerSec: [...h.series.eventsPerSec.slice(1), i ? 0 : h.added],
      tokensPerMin: [...h.series.tokensPerMin.slice(1), h.buckets.reduce((a, b) => a + b, 0)],
    };
  }
  if (passed > 0) { h.second = second; h.added = h.addedTokens = 0; }
  if (!h.seen || wall - h.seen < 5000) {
    h.added += added.length;
    for (const r of added) if (r.type === 'TOKENS') h.addedTokens += r.amount;
  }
  h.seen = wall;
}

// The records about one agent: its own, and its launch, which is written under its parent. The same array
// until a record is added, as the whole log is.
function pinnedLog(tag) {
  const h = tree.hud, key = `${tag} ${h.history.length} ${h.seq}`;
  if (h.pinnedKey !== key) {
    h.pinnedKey = key;
    h.pinnedLog = h.history.filter(r => (r.type === 'SPAWN' ? r.text === tag || r.tag === tag : r.tag === tag)).slice(-LOG_MAX);
  }
  return h.pinnedLog;
}

// the pinned node, else waiting, which beats a fresh failure, which beats the tour of the working agents. The
// card goes round only while two or more work: with one it stays on it, with none it does not move by itself.
function pickFocus(agents, state) {
  const h = tree.hud;
  if (tree.pinned) {
    const held = tree.info.get(tree.pinned).agent;
    if (h.focus !== held) { h.focus = held; h.focusSince = time; }
    return held;
  }
  const here = a => a && agents.includes(a);
  const waiting = agents.filter(a => a.status === 'waiting');
  let next = null;
  if (waiting.length) {
    next = waiting.includes(h.focus) ? h.focus : waiting.reduce((a, b) => (b.changedAt < a.changedAt ? b : a));
  } else if (here(h.pin) && h.pin.status === 'failed' && time < h.pinUntil) {
    next = h.pin;
  } else {
    const all = IDLE_CALLOUT_TOUR && state === 'idle';
    const round = agents.filter(a => a.kind !== 'workflow' && (all || a.status === 'working'));
    // a replay that has ended is at rest
    if (round.includes(h.focus) && (finale() || time - h.focusSince < TOUR_SECONDS)) next = h.focus;
    else {
      const from = agents.indexOf(h.focus);
      next = round.find(a => agents.indexOf(a) > from) ?? round[0] ?? null;
    }
  }
  if (next !== h.focus) { h.focus = next; h.focusSince = time; }
  return next;
}

// Where a moment falls between start and now when long quiet stretches are squeezed: 0 to 1.
// Rebuilt once a second, or when something new happened.
function liveAxis(start, now) {
  const h = tree.hud;
  const key = `${start} ${Math.floor(now / 1000)} ${h.activity.length} ${tree.list.length}`;
  if (h.axisKey === key) return h.axis;
  const moments = [start, now, ...h.activity];
  for (const sn of tree.list) {
    const info = tree.info.get(sn);
    moments.push(info.startedAt, info.endedAt || start);
  }
  const points = [...new Set(moments.filter(t => t >= start && t <= now))].sort((a, b) => a - b);
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.min(points[i] - points[i - 1], IDLE_CAP));
  const length = along.at(-1) || 1;
  h.axisKey = key;
  h.axis = t => {
    let low = 0, high = points.length - 1;
    while (high - low > 1) {
      const mid = (low + high) >> 1;
      if (points[mid] <= t) low = mid; else high = mid;
    }
    const gap = points[high] - points[low];
    const part = gap ? Math.min(1, Math.max(0, (t - points[low]) / gap)) : 0;
    return (along[low] + (along[high] - along[low]) * part) / length;
  };
  return h.axis;
}

function spawnSpan(now) {
  const h = tree.hud;
  if (h.spawnsFor !== tree.list) {
    h.spawnsFor = tree.list;
    h.starts = tree.list.filter(sn => sn.parent && sn.kind !== 'workflow')
      .map(sn => tree.info.get(sn).startedAt).sort((a, b) => a - b);
    h.spawns = null;
  }
  const starts = h.starts;
  const span = replay ? { start: replay.t0, end: replay.t1 }
    : { start: starts[0] ?? (tree.root ? tree.info.get(tree.root).startedAt : now), end: now };
  const clamp01 = v => Math.min(1, Math.max(0, v));
  if (replay && !replay.along) {
    const line = replay.line;
    replay.along = t => clamp01((line.toReplay(t) - LEAD) / (PLAY - LEAD));
  }
  const along = replay ? replay.along : liveAxis(span.start, now);
  if (!h.spawns || h.spawnsAlong !== along) {
    h.spawnsAlong = along;
    const spawns = [];
    let last = -Infinity, total = tree.root ? 1 : 0;   // the root is the first agent
    for (const t of starts) {
      total++;
      if (t - last <= 1000) {   // within a second: one moment
        spawns.at(-1).count++;
        spawns.at(-1).total = total;
      } else {
        last = t;
        spawns.push({ t: along(t), count: 1, total });
      }
    }
    h.spawns = spawns;
  }
  return { span, spawns: h.spawns, along, progress: replay ? clamp01((replay.t - LEAD) / (PLAY - LEAD)) : 1 };
}

// a replay's series are filled in as far as it has got
function replaySeries(progress) {
  const filled = finale() ? SERIES : Math.ceil(progress * SERIES);
  if (replay.shown?.filled !== filled) {
    const part = list => list.map((v, i) => (i < filled ? v : 0));
    replay.shown = { filled, series: { eventsPerSec: part(replay.series.eventsPerSec), tokensPerMin: part(replay.series.tokensPerMin) } };
  }
  return replay.shown.series;
}

// run seconds per replay second
const replayRate = () => (replay ? (replay.t1 - replay.t0) / ((PLAY - LEAD) * 1000) : null);

// Tokens by app, for the counter's second line: each node's own figure once, never a sum of what is under it.
// nodes of each tool, workflows among them; null while a run has only one
function appCounts(list) {
  const counts = APPS.map(app => ({ app, nodes: list.filter(n => n.app === app).length }));
  return counts.every(c => c.nodes) ? counts : null;
}
function appTotals(list) {
  return APPS.map(app => ({ app, tokens: list.reduce((sum, n) => (n.app === app && n.kind !== 'workflow' ? sum + n.tokens : sum), 0) }))
    .filter(({ app }) => list.some(n => n.app === app && n.kind !== 'workflow'));
}

// Called every frame in both HUD modes, so the log and the series are complete after a switch. `shown` is the
// moment on screen and what follows from it: { now, wait, state, source }.
function buildHud(events, dt, u, rects, safe, zoom, power, { now, wait, state, source }) {
  const h = tree.hud;
  const stage = rects?.stage ?? null;
  const core = coreOf(safe);
  const agents = updateAgents(now, stage, core, zoom);
  const added = addRecords(events, now);
  if (!offline()) sampleSeries(added);   // nothing is heard from a lost server: the series stand
  if (!finale()) h.moments.finale = -Infinity;
  else if (h.moments.finale === -Infinity) h.moments.finale = time;
  if (!rects) return null;

  // a workflow is a grouping, not an agent: it is in the list and in no count but its own
  const totals = { agents: 0, working: 0, waiting: 0, idle: 0, done: 0, failed: 0, tokens: 0, workflows: 0 };
  const models = new Map();
  const depths = [];
  for (const a of agents) {
    if (a.kind === 'workflow') { totals.workflows++; continue; }
    totals.agents++;
    if (a.status in totals) totals[a.status]++;
    totals.tokens += a.tokens;
    if (a.model) models.set(a.model, (models.get(a.model) ?? 0) + 1);
    depths[a.depth] = (depths[a.depth] ?? 0) + 1;
  }
  const root = tree.root && tree.info.get(tree.root);
  const until = root && ENDED.has(tree.root.status) && root.endedAt ? Math.min(now, root.endedAt) : now;
  const since = replay ? replay.t0 : root?.startedAt;
  const spread = spawnSpan(now);
  const pinned = tree.pinned && tree.info.get(tree.pinned).agent;
  if (splitTokens) totals.apps = appTotals(agents);
  return {
    time, dt, u, frame: portrait ? 'portrait' : 'wide', mode, finale: finale(), reducedMotion: motion.matches,
    palette: PALETTE, rects, zoom, power, perf,
    stageCentre: { x: stage.x + core.x, y: stage.y + core.y },
    now, wait, state, source, uptime: root ? Math.max(0, ((replay ? now : until) - since) / 1000) || 0 : 0,
    rate: replayRate(),
    agents, pinned, style: styleId, credit: creditBox(rects.stage, u, portrait),
    apps: appCounts(agents),
    log: pinned ? pinnedLog(pinned.tag) : h.log,
    marks: replay?.marks ?? [],
    focus: pickFocus(agents, state),
    totals,
    series: replay ? replaySeries(spread.progress) : h.series,
    seriesMode: replay ? 'span' : 'rolling',
    tools: h.toolList,
    history: h.history,
    toolMatrix: toolMatrix(agents),
    models: [...models].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    depths: Array.from(depths, n => n ?? 0),
    ...spread,
    moments: { ...h.moments },
  };
}

// One panel into a context, clipped to its rectangle; whatever it throws stays its own problem.
function drawPanel(g, name, panel, hud, rect) {
  g.save();
  g.beginPath();
  g.rect(rect.x, rect.y, rect.w, rect.h);
  g.clip();
  g.beginPath();
  try {
    panel.draw(g, hud, { ...rect });
  } catch (err) {
    if (!failedPanels.has(name)) console.error(`Show: the "${name}" panel failed`, err);
    failedPanels.add(name);
  }
  for (let i = 0; i < 64; i++) g.restore();   // whatever was left on the state stack
}

// what a panel says about itself through stamp() or tick(); a throw counts as not said
function ask(panel, question, hud) {
  if (!panel[question]) return undefined;
  try { return panel[question](hud); } catch { return undefined; }
}

// Each panel is kept in a canvas of its own and repainted only when it is due; `now` is the frame's time.
function drawPanels(hud, w, h, now, power) {
  if (panelsFor !== tree) {
    panelsFor = tree;
    for (const [name, panel] of panels) {
      try { panel.reset?.(); } catch (err) { console.error(`Show: the "${name}" panel failed to reset`, err); }
    }
    for (const layer of layers.values()) layer.key = '';
  }
  const sx = ui.canvas.width / w, sy = ui.canvas.height / h;
  const whole = { x: 0, y: 0, w, h };
  const frameDt = hud.dt;
  const lost = hud.state === 'offline';   // a panel is painted once to say so, and then stands
  for (const name of PANELS) {
    if (name !== 'frame') T.release(ctx);   // the nodes, over the targeting display's lines
    const panel = panels.get(name);
    const rect = name === 'frame' || name === 'overlay' ? whole : hud.rects[name];
    if (!panel || !rect) { layers.delete(name); continue; }
    // the callout follows a moving node, so it is never cached
    if (panel.direct ?? name === 'overlay') { drawPanel(ctx, name, panel, hud, rect); continue; }

    // the layer covers the rectangle's device pixels, so it goes back down without resampling
    const px = Math.floor(rect.x * sx), py = Math.floor(rect.y * sy);
    const pw = Math.max(1, Math.ceil((rect.x + rect.w) * sx) - px), ph = Math.max(1, Math.ceil((rect.y + rect.h) * sy) - py);
    let layer = layers.get(name);
    if (!layer) {
      const canvas = document.createElement('canvas');
      layers.set(name, layer = { canvas, g: canvas.getContext('2d'), key: '', at: now, atTime: time, stamp: undefined, tick: undefined, changed: time });
    }
    // the source and the state are part of every layer's identity, whatever a panel's own stamp says
    const key = `${rect.x} ${rect.y} ${rect.w} ${rect.h} ${sx} ${sy} ${hud.state} ${hud.source}`;
    const fresh = layer.key !== key;
    const fps = power === 'lite' ? Math.max(2, (panel.fps || PANEL_FPS) / 2) : panel.fps || PANEL_FPS;
    if (fresh || (!lost && now - layer.at >= 1000 / fps - 4)) {
      const stamp = ask(panel, 'stamp', hud), tick = ask(panel, 'tick', hud);
      if (fresh || stamp !== layer.stamp) layer.changed = time;
      // Still settling if the LAST PAINT fell inside the window: so there is always one paint after it,
      // however far apart the frames are. A tick alone is one paint and opens no window. The window is
      // measured on the animation clock, which panels ease by: it runs slow when frames are very far apart.
      if (fresh || stamp === undefined || stamp !== layer.stamp || tick !== layer.tick || layer.atTime - layer.changed < SETTLE / 1000) {
        const { canvas, g } = layer;
        if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
        else {   // drawPanel's save and restore keep the state clean; reset() would drop the backing store
          g.setTransform(1, 0, 0, 1, 0, 0);
          g.clearRect(0, 0, pw, ph);
        }
        g.setTransform(sx, 0, 0, sy, -px, -py);
        hud.dt = fresh || lost ? frameDt : Math.min(0.25, (now - layer.at) / 1000);
        drawPanel(g, name, panel, hud, rect);
        hud.dt = frameDt;
        layer.key = key;
        layer.at = now;
        layer.atTime = time;
        layer.stamp = stamp;
        layer.tick = tick;
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(layer.canvas, px, py);
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
  }
}

/* ---------- HUD ---------- */

// Rounded down: a figure may be too low, never too high.
function compact(n) {
  if (n < 1000) return String(Math.floor(n));
  const [unit, size] = n < 1e6 ? ['K', 1e3] : n < 1e9 ? ['M', 1e6] : ['B', 1e9];
  const tenths = Math.floor(n / (size / 10));
  return String(tenths < 1000 ? tenths / 10 : Math.floor(tenths / 10)) + unit;
}

function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const pad = n => String(n).padStart(2, '0');
  if (s < 60) return s + 's';
  if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${pad(Math.floor(s / 60) % 60)}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor(s / 3600) % 24}h`;
}

// the wait clock: 00:47, or 1:02:47 from an hour
function clockText(ms) {
  const s = Math.floor(ms / 1000), pad = n => String(n).padStart(2, '0');
  const minutes = pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60);
  return s < 3600 ? minutes : `${Math.floor(s / 3600)}:${minutes}`;
}

function totalsOf(list) {
  const t = { agents: 0, working: 0, waiting: 0, failed: 0, tokens: 0 };
  for (const n of list) {
    const agent = n.kind !== 'workflow';
    if (agent) t.agents++;
    if (agent && n.status === 'working') t.working++;
    if (n.status === 'waiting') t.waiting++;
    if (n.status === 'failed') t.failed++;
    t.tokens += n.tokens;
  }
  return t;
}

// a piece of a line is text, or an app's mark
function setPiece(p, k) {
  ctx.font = `${p.weight || 400} ${p.size * k}px ${p.family || SANS}`;
  ctx.letterSpacing = `${(p.space || 0) * p.size * k}px`;
}
const pieceWidth = (p, k) => (p.mark ? p.size * 0.7 * k : ctx.measureText(p.text).width);
const lineWidth = (pieces, k = 1) => pieces.reduce((sum, p) => { setPiece(p, k); return sum + pieceWidth(p, k) + (p.gap || 0) * p.size * k; }, 0);

// Draws pieces of differently styled text as one centred line, shrunk to fit maxWidth.
function line(pieces, x, y, maxWidth) {
  let k = 1, width = lineWidth(pieces);
  if (width > maxWidth) { k = maxWidth / width; width = lineWidth(pieces, k); }
  let at = x - width / 2;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  for (const p of pieces) {
    setPiece(p, k);
    at += (p.gap || 0) * p.size * k;
    ctx.globalAlpha = p.alpha ?? 1;
    p.x = at;
    p.w = pieceWidth(p, k);
    if (p.mark) T.mark(ctx, p.mark, at + p.size * 0.35 * k, y - p.size * 0.33 * k, p.size * 0.7 * k);
    else {
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, at, y);
    }
    at += p.w;
  }
  ctx.globalAlpha = 1;
  ctx.letterSpacing = '0px';
  return at;   // where the line ends; each piece's `x` says where it began, `w` how wide it came out
}

// a wide frame has margin around the safe box, so a line may use nearly all of it
const roomFor = (safe, w) => safe.w * (safe.w < w - 1 ? 0.99 : 0.94);

// The first words of every picture: where it comes from, on the scrim, with nothing drawn over it. The dot
// before them is steady and takes the state's colour.
function topLine(safe, width, source, state) {
  const small = Math.max(9, safe.h * 0.0175);
  const color = state === 'offline' ? T.text3 : mode === 'replay' ? T.silver
    : state === 'waiting' ? T.status.waiting : state === 'working' ? T.status.working : T.status.idle;
  const beat = IDLE_DOT_BEAT && state === 'idle' && !motion.matches ? 0.7 + 0.3 * Math.sin(time * 2.4) : 1;
  line([
    { text: '●', size: small, color, alpha: beat },
    { text: source + ' · AI CODING SESSION', size: small, family: MONO, space: .18, gap: .7, color: PALETTE.text, alpha: .92 },
  ], safe.x + safe.w / 2, safe.y + safe.h * 0.042, width);
}

function scrims(w, h, safe) {
  const scrim = (from, to) => {
    const g = ctx.createLinearGradient(0, from, 0, to);
    g.addColorStop(0, T.alpha(T.bg, 0.72));
    g.addColorStop(1, T.alpha(T.bg, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, Math.min(from, to), w, Math.abs(to - from));
  };
  scrim(0, safe.y + safe.h * 0.14);
  scrim(h, safe.y + safe.h * 0.88);
}

// Clean mode's figures under the top line: the headline, and the tokens by app once asked for.
function headline(safe, width, totals) {
  const cx = safe.x + safe.w / 2;
  const big = Math.max(18, safe.h * 0.05), foot = Math.max(10, safe.h * 0.0203);
  const number = (text, color, gap) => ({ text, size: big, weight: 600, color, gap });
  const word = text => ({ text, size: big * 0.41, weight: 600, space: .08, gap: .36, color: PALETTE.text, alpha: .68 });
  const counter = number(totals.tokens ? compact(totals.tokens) : '—', T.copper, .55);
  const end = line([
    number(String(totals.agents), T.text, 0), word(totals.agents === 1 ? 'AGENT' : 'AGENTS'),
    number(String(totals.working), totals.working ? T.status.working : T.text3, .55), word('WORKING'),
    counter, word('TOKENS'),
  ], cx, safe.y + safe.h * 0.1, width);
  tokensAt = { x: counter.x, y: safe.y + safe.h * 0.1 - big * 0.85, w: end - counter.x, h: big };
  if (splitTokens) {
    const figure = (text, color, gap) => ({ text, size: foot, family: MONO, color, gap });
    line(appTotals(tree.list).flatMap(({ app, tokens }, i) => [
      { mark: app, size: foot, gap: i ? 1.6 : 0 }, figure(app.toUpperCase(), T.text2, .5), figure(tokens ? compact(tokens) : '—', T.copper, .6),
    ]), cx, safe.y + safe.h * 0.123, width);
  }
}

// The foot of the picture: in Clean the run's figures, in both modes how long a human was waited for, where
// that is anything. Returns where the waited figure stands, for a click on it, or null. `dense` is Jarvis's layout
// unit, 0 in Clean: there the figure takes the panels' type, and in Portrait stands just clear of the gauges.
function footLine(safe, width, totals, wait, moment, dense) {
  const full = !dense;
  const cx = safe.x + safe.w / 2, base = safe.y + safe.h * (dense && portrait ? 0.94 : 0.952);
  const size = Math.max(10, safe.h * 0.0203, 19 * dense);
  const part = (text, color, gap = 0, alpha = 1) => ({ text, size, family: MONO, space: .02, color, gap, alpha });
  const dot = () => part('·', PALETTE.text, 1.1, .5);
  const waited = wait.total >= 1000 && wait.count
    ? part(`WAITED FOR A HUMAN ${duration(wait.total).toUpperCase()} · ${wait.count} ${wait.count === 1 ? 'WAIT' : 'WAITS'}`, T.status.waiting)
    : null;
  const box = y => (waited ? { x: waited.x, y: y - size, w: waited.w, h: size * 1.5 } : null);
  let row = base;   // where the waited figure goes if it does not share the line

  if (full && tree.pinned) {   // held on one node: its own figures instead of the run's
    const { agent } = tree.info.get(tree.pinned);
    line([
      { mark: agent.app, size }, part(agent.tag, T.text, .5), part(agent.model, T.text2, 1),
      part(agent.status, T.status[agent.status], 1), part(agent.tokens ? compact(agent.tokens) + ' tokens' : '— tokens', T.copper, 1),
      part(duration(agent.elapsed * 1000), T.silver, 1),
    ], cx, base, width);
    row -= size * 1.7;
  } else if (full) {
    let elapsed;
    if (replay) elapsed = moment - replay.t0;
    else {
      const data = liveNodes.find(n => n.id === choice.slice(5));
      elapsed = data ? (data.endedAt || moment) - data.startedAt : 0;
    }
    const first = part(duration(elapsed) + ' elapsed', T.silver, 0, .9), rest = [];
    const also = (count, what, color) => {
      if (count) rest.push(dot(), part(`${count} ${what}`, color, 1.1));
    };
    if (!waited) also(totals.waiting, 'waiting', PALETTE.waiting);   // a wait the feeds do not count
    also(totals.failed, 'failed', PALETTE.failed);
    const shared = waited && [first, dot(), { ...waited, gap: 1.1 }, ...rest];
    if (shared && lineWidth(shared) <= width) {
      line(shared, cx, base, width);
      Object.assign(waited, { x: shared[2].x, w: shared[2].w });
      return box(base);
    }
    // one line would have to shrink: the waited figure takes a line of its own above the others
    line([first, ...rest], cx, base, width);
    row -= size * 1.7;
  }
  if (!waited) return null;
  if (!full) {   // Jarvis has no scrim down here
    const wide = Math.min(width, lineWidth([waited]));
    ctx.fillStyle = T.alpha(T.bg, 0.78);
    ctx.beginPath();
    ctx.roundRect(cx - wide / 2 - size * 0.7, row - size * 1.15, wide + size * 1.4, size * 1.65, size * 0.4);
    ctx.fill();
  }
  line([waited], cx, row, width);
  return box(row);
}

// While waiting: the words and the clock, just under the core, in the middle of the safe box. The digits are
// at least 9% of the safe box's height in Portrait and 7% in Wide, fixed in width, and never ease or blink.
let digitTall = 0;   // a digit's height as a share of its font size
function waitClock(safe, coreY, zoom, ms, dense) {
  const cx = safe.x + safe.w / 2, text = clockText(ms);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if (!digitTall) {
    ctx.font = `700 100px ${MONO}`;
    const m = ctx.measureText('0123456789');
    digitTall = (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) / 100 || 0.7;
  }
  let font = safe.h * (portrait ? 0.092 : 0.072) / digitTall;
  ctx.font = `700 ${font}px ${MONO}`;
  const room = safe.w * 0.9;
  let digits = ctx.measureText(text).width;
  if (digits > room) { font *= room / digits; digits = room; }
  const tall = font * digitTall;
  const words = { text: 'WAITING FOR A HUMAN', size: Math.max(10, safe.h * 0.023, 17 * dense), weight: 700, space: .12, color: T.status.waiting };
  const pad = tall * 0.26, gap = words.size * 0.6;
  const wide = Math.min(safe.w, Math.max(digits, Math.min(room, lineWidth([words]))) + pad * 2.4);
  const high = pad * 2 + words.size * 0.75 + gap + tall;
  // under the core's own mark; higher only where the foot lines need the room, and never over the core's middle
  const top = Math.max(coreY + safe.h * 0.055 * zoom, Math.min(coreY + safe.h * 0.088 * zoom, safe.y + safe.h * 0.9 - high));

  // dark enough to read on, thin enough that a node behind it, the waiting one often, still shows
  ctx.fillStyle = T.alpha(T.bg, 0.6);
  ctx.strokeStyle = T.alpha(T.status.waiting, 0.45);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(cx - wide / 2, top, wide, high, pad);
  ctx.fill();
  ctx.stroke();
  line([words], cx, top + pad + words.size * 0.75, room);
  ctx.textAlign = 'center';
  ctx.font = `700 ${font}px ${MONO}`;
  ctx.lineJoin = 'round';
  ctx.lineWidth = font * 0.09;
  ctx.strokeStyle = T.bg;
  ctx.strokeText(text, cx, top + high - pad);
  ctx.fillStyle = T.status.waiting;
  ctx.fillText(text, cx, top + high - pad);
  return { x: cx - wide / 2, y: top, w: wide, h: high };
}

// A server that is lost looks broken (9.12): the frame stands back, all but the strip that holds the source
// label, and says so across the middle.
function dim(w, h, keep) {
  ctx.fillStyle = T.alpha(T.bg, 0.62);
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  if (keep) ctx.rect(keep.x, keep.y, keep.w, keep.h);
  ctx.fill('evenodd');
}

function lostServer(safe) {
  const cx = safe.x + safe.w / 2, mid = safe.y + safe.h / 2, width = safe.w * 0.92;
  const big = safe.h * 0.052, small = Math.max(10, safe.h * 0.019), since = Math.max(11, safe.h * 0.027);
  const high = big + since + small + big * 1.7, top = mid - high / 2;
  ctx.fillStyle = T.alpha(T.bg, 0.9);
  ctx.fillRect(safe.x, top, safe.w, high);
  ctx.fillStyle = T.status.failed;
  ctx.fillRect(safe.x, top, safe.w, 2);
  ctx.fillRect(safe.x, top + high - 2, safe.w, 2);
  const at = snapshotAt ? 'NO DATA SINCE ' + new Date(snapshotAt).toLocaleTimeString('en-GB') : 'NO DATA YET';
  line([{ text: 'DISCONNECTED', size: big, weight: 700, space: .08, color: T.status.failed }], cx, top + big * 1.4, width);
  line([{ text: at, size: since, family: MONO, color: T.text }], cx, top + big * 1.4 + since * 1.9, width);
  line([{ text: 'The dashboard server is not answering.', size: small, color: T.text2 }], cx, top + big * 1.4 + since * 1.9 + small * 2, width);
}

// Who made this: part of the picture, so it is in saved images, clips and full screen too. It says nothing about
// the session. It keeps to the outer strip of the style's canvas, where no style puts a node: along the foot,
// or, where the gauges stand there, along the top of the stage, ending before the globe's edge.
const CREDIT = ['CC-SESSIONTRACKER', '© 2026 @WAITINGONTHECAT'], MONO_WIDTH = 0.6;
function creditBox(stage, u, high, alone = false) {   // alone: Clean, with nothing else along the foot
  const chars = CREDIT.join(' · ').length * MONO_WIDTH, room = stage.w * (alone ? 0.85 : 0.35);
  // one line if that ends short of the middle, where the display's lower and upper marks are, else two
  let px = high ? Math.min(12 * u, room / chars) : Math.max(11, 13 * u), rows = 1;
  if (high ? px < 9.5 : px * chars > room * 1.04) {
    rows = 2;
    px = high ? Math.min(10, room * 0.94 / (CREDIT[1].length * MONO_WIDTH)) : 11;
  }
  const h = px * (1 + (rows - 1) * 1.2), left = Math.max(10, 10 * u), low = Math.max(8, 10 * u);
  return { x: stage.x + left, y: high ? stage.y + 7 * u : stage.y + stage.h - low - h, w: (rows > 1 ? CREDIT[1].length * MONO_WIDTH : chars) * px, h, px, rows };
}
function credit({ x, y, px, rows }) {
  ctx.save();
  ctx.font = `500 ${px}px ${MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = T.text2;
  (rows > 1 ? CREDIT : [CREDIT.join(' · ')]).forEach((text, i) => ctx.fillText(text, x, y + px * (0.86 + i * 1.2)));
  ctx.restore();
}

/* ---------- drawing ---------- */

// Canvas size in CSS pixels, and how many canvas pixels each one gets.
let placed = '', sized = { w: 1, h: 1 };
function fit(power) {
  const stageW = ui.stage.clientWidth, stageH = ui.stage.clientHeight;
  let w = stageW, h = stageH;
  if (portrait) {
    w = Math.round(stageH * 9 / 16);
    if (w > stageW) { w = stageW; h = Math.round(stageW * 16 / 9); }
    else h = stageH;
  }
  w = Math.max(1, w);
  h = Math.max(1, h);
  // While a clip is recorded the picture keeps its size: an MP4 encoder cannot take a change part-way, and
  // goes on with the old frame. Full screen or a resized window only move it.
  if (recorder) ({ w, h } = sized);
  else sized = { w, h };
  const dpr = window.devicePixelRatio || 1;
  let scale = Math.min(dpr, power === 'lite' ? 1.25 : 2);
  // saved images and clips are at least 1080 pixels on the short side
  if (exporting()) scale = Math.max(dpr, Math.min(4, 1080 / Math.min(w, h)));
  const pw = Math.round(w * scale / 2) * 2;
  // exactly 9:16 in portrait, so a 1080 export is 1080 x 1920
  const ph = Math.round((portrait ? pw * 16 / 9 : h * scale) / 2) * 2;
  const canvas = ui.canvas;
  if (!recorder && (canvas.width !== pw || canvas.height !== ph)) { canvas.width = pw; canvas.height = ph; }
  const left = Math.floor((stageW - w) / 2), top = Math.floor((stageH - h) / 2);
  const place = `${w} ${h} ${left} ${top}`;
  if (place !== placed) {
    placed = place;
    Object.assign(canvas.style, { width: w + 'px', height: h + 'px', left: left + 'px', top: top + 'px' });
  }
  return { w, h };
}

function clean(w, h) {
  if (ctx.reset) ctx.reset();
  ctx.setTransform(ui.canvas.width / w, 0, 0, ui.canvas.height / h, 0, 0);
}

// The flat background with its glow behind the centrepiece, centred on (x, y). Painted once for a
// size and then only copied, pixel for pixel.
let back = null, backKey = '';
function backdrop(w, h, x, y) {
  const pw = ui.canvas.width, ph = ui.canvas.height;
  const key = `${pw} ${ph} ${w} ${h} ${x} ${y}`;
  if (key !== backKey) {
    backKey = key;
    back ??= document.createElement('canvas');
    back.width = pw;
    back.height = ph;
    const g = back.getContext('2d', { alpha: false });
    g.setTransform(pw / w, 0, 0, ph / h, 0, 0);
    g.fillStyle = T.bg;
    g.fillRect(0, 0, w, h);
    const rx = w * 0.325, ry = Math.min(rx, h * 0.42);   // about 65% of the width across
    g.translate(x, y);
    g.scale(rx, ry);
    const glow = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    glow.addColorStop(0, T.bgCentre);
    glow.addColorStop(0.8, T.bgEdge);
    glow.addColorStop(1, T.alpha(T.bgEdge, 0));   // no ring where it meets the flat background
    g.fillStyle = glow;
    g.fillRect(-1, -1, 2, 2);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(back, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.setTransform(pw / w, 0, 0, ph / h, 0, 0);
}

function safeBox(w, h, stage) {
  const sw = Math.min(w, h * 9 / 16), sh = Math.min(h, w * 16 / 9);
  // a portrait canvas is 9:16 to within rounding: there the safe box is the whole canvas.
  // The Jarvis stage is wider than that in both frames, so it always gets the centred box.
  if (portrait && !stage) return { x: 0, y: 0, w, h };
  return { x: (w - sw) / 2, y: (h - sh) / 2, w: sw, h: sh };
}

function message(w, h, text) {
  ctx.fillStyle = PALETTE.text;
  ctx.font = `600 14px ${SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2, w * 0.9);
}

// The style draws into `view`: the whole canvas, or the stage, which to the style is a canvas of its own.
// The least radius of a node's core, in the style's own units: 15px across on a stage 450px on its short side,
// and in proportion from there. A crowd has to do with less.
function leastCore(view, zoom) {
  const across = Math.min(view.w, view.h) * (zoom > 1 ? 1 / 30 : 1 / 40);
  return across / 2 / zoom * Math.max(0.6, Math.min(1, Math.sqrt(24 / (tree.list.length || 1))));
}

function drawStyle(view, safe, dt, events, totals, zoom, power, { wait, state }) {
  const style = styles.find(s => s.id === styleId);
  const inView = () => {
    ctx.save();
    ctx.translate(view.x, view.y);
    ctx.beginPath();
    ctx.rect(0, 0, view.w, view.h);
    ctx.clip();
    ctx.beginPath();
  };
  const unwind = () => { for (let i = 0; i < 64; i++) ctx.restore(); };   // whatever was left on the state stack
  for (const sn of tree.list) sn.at = null;   // a style says where each node is, every frame
  if (style && !broken) {
    inView();
    if (zoom !== 1) {   // Jarvis magnifies the style about its core, within the stage
      const core = coreOf(safe);
      ctx.translate(core.x, core.y);
      ctx.scale(zoom, zoom);
      ctx.translate(-core.x, -core.y);
    }
    try {
      if (!instance) instance = style.create();
      else if (needsReset) instance.reset?.();
      needsReset = false;
      instance.frame(ctx, {
        w: view.w, h: view.h, safe, zoom, time, dt, reducedMotion: motion.matches, mode, finale: finale(), root: tree.root, nodes: tree.list, pinned: tree.pinned,
        events, totals, wait, state, palette: PALETTE, power, least: leastCore(view, zoom),
        headroom: zoom > 1 && portrait && creditBox(view, unit(view.w, view.h), true).rows > 1 ? 8 / zoom : 0,   // the credit's second line
      });
    } catch (err) {
      broken = true;
      console.error(`Show: the "${style.id}" style failed`, err);
    }
    unwind();
  }
  if (!style || broken) {
    inView();
    ctx.fillStyle = PALETTE.bg;
    ctx.fillRect(0, 0, view.w, view.h);
    message(view.w, view.h, style ? 'This style stopped with an error. Pick another style, or reload.' : 'No visual styles are loaded.');
    unwind();
  }
}

// the layout only changes with the canvas and the frame
let laid = null, laidKey = '';
function rectsFor(w, h, u) {
  const key = `${w} ${h} ${portrait}`;
  if (key !== laidKey) { laidKey = key; laid = layout(w, h, u); }
  return laid;
}

// Where the clock and the waited figure stand in this frame: a click on either opens the receipt.
let hits = [];

// `dt` is the animation clock's step, 0 while the server is lost; `real` is the display's, for the viewer's own acts.
function draw(dt, now, real) {
  const power = powerNow();
  const { w, h } = fit(power);
  const jarvis = hudMode === 'jarvis';
  const u = unit(w, h);
  const rects = jarvis ? rectsFor(w, h, u) : null;
  const view = rects ? rects.stage : { x: 0, y: 0, w, h };
  const safe = safeBox(view.w, view.h * (jarvis && portrait ? PORTRAIT_CLEAR : 1), jarvis);
  const zoom = jarvis ? zoomNow() : 1;
  const totals = totalsOf(tree.list);
  const events = tree.events;
  tree.events = [];
  agentList();   // tags, and so identity colours, before the style draws
  clean(w, h);
  const core = coreOf(safe);
  easePin(real);
  const says = PICTURE + (tree.pinned ? `, held on ${tree.info.get(tree.pinned).agent.tag}` : '');
  if (says !== spoken) ui.canvas.setAttribute('aria-label', spoken = says);
  const moment = momentNow(), wait = waitNow(moment), state = stateOf(wait);
  const shown = { now: moment, wait, state, source: sourceLabel() };
  backdrop(w, h, view.x + core.x, view.y + core.y);
  T.hold(state === 'idle' && !IDLE_WAIT_RING);
  drawStyle(view, safe, dt, events, totals, zoom, power, shown);
  placedAt = { view, core, zoom, reach: Math.max(18, safe.h * 0.03 * zoom) };
  const hud = buildHud(events, dt, u, rects, safe, zoom, power, shown);

  // what the host draws itself, in canvas coordinates
  const box = { x: view.x + safe.x, y: view.y + safe.y, w: safe.w, h: safe.h };
  const width = roomFor(box, w);
  const empty = !choice && hasData && runsLoaded ? 'NO SESSIONS YET' : tree.failed ? 'COULD NOT LOAD THIS RUN' : 'LOADING';
  let waited = null;
  if (!hud) {
    T.release(ctx);
    layers.clear();
    tokensAt = null;
    scrims(w, h, box);
    if (tree.root) {
      headline(box, width, totals);
      waited = footLine(box, width, totals, wait, moment, 0);
    } else line([{ text: empty, size: Math.max(9, box.h * 0.0175), family: MONO, space: .3, color: PALETTE.text, alpha: .7 }], box.x + box.w / 2, box.y + box.h * 0.07, width);
  } else {
    drawPanels(hud, w, h, now, power);
    tokensAt = tree.root ? panels.get('top')?.tokensAt ?? null : null;
    if (tree.root) waited = footLine(box, view.w * 0.9, totals, wait, moment, u);   // the stage is free beside the safe box
    else {
      ctx.save();
      message(2 * (view.x + view.w / 2), 2 * (view.y + view.h / 2), empty);
      ctx.restore();
    }
  }
  if (state === 'offline') {
    const top = panels.has('top') && hud?.rects.top, out = 6 * u;
    dim(w, h, top && { x: top.x - out, y: top.y - out, w: top.w + out * 2, h: top.h + out * 2 });
  }
  // The source label. In Jarvis the top strip writes it from hud.source; where no panel does, the host.
  if (!hud || !tree.root || !panels.has('top') || failedPanels.has('top')) topLine(box, width, shown.source, state);
  hits = waited ? [waited] : [];
  if (state === 'waiting' && wait.ms >= 1000) {
    const at = tree.root.at;
    const coreY = view.y + core.y + (Number.isFinite(at?.y) ? (at.y - core.y) * zoom : 0);
    hits.push(waitClock(box, coreY, zoom, wait.ms, jarvis ? u : 0));
  }
  credit(hud ? hud.credit : creditBox(view, u, false, true));
  if (state === 'offline') lostServer(box);
  placeCounter();
}

// The token counter is painted; an invisible button over it makes it one for the pointer and the keyboard.
let tokensAt = null, counterKey = '';
function placeCounter() {
  const r = tokensAt, el = ui.counter;
  const key = r ? `${placed} ${Math.round(r.x)} ${Math.round(r.y)} ${Math.round(r.w)} ${Math.round(r.h)}` : '';
  if (key === counterKey) return;
  counterKey = key;
  el.hidden = !r;
  if (r) Object.assign(el.style, { left: ui.canvas.offsetLeft + r.x - 6 + 'px', top: ui.canvas.offsetTop + r.y - 2 + 'px', width: r.w + 12 + 'px', height: r.h + 4 + 'px' });
}

function loop(now) {
  raf = requestAnimationFrame(loop);
  if (lastTick && now - lastTick < 500) gaps.push({ at: now, ms: now - lastTick });
  lastTick = now;
  // at most 60 frames a second, 30 in Lite, by leaving whole display frames out
  const interval = 1000 / (powerNow() === 'lite' ? 30 : 60);
  if (lastFrame && !wantSave && !wantRecord && now < nextDue - 3) return govern(now);
  nextDue = lastFrame && nextDue + interval > now ? nextDue + interval : now + interval;
  const gap = lastFrame ? Math.max(0, (now - lastFrame) / 1000) : 0;
  const real = Math.min(0.25, gap);    // styles never see a jump
  const dt = offline() ? 0 : real;     // a lost server stops the animation clock: everything on it holds still
  lastFrame = now;
  time += dt;
  // a replay keeps real time even when frames are slow, so it and its clip stay about 15 s
  if (replay) stepReplay(Math.min(1.5, gap));
  else if (liveDirty && choice.startsWith('live:')) syncLive();
  const started = performance.now();
  draw(dt, now, real);
  costs.push({ at: now, ms: performance.now() - started });
  if (wantSave) { wantSave = false; save(); }
  if (wantRecord) { wantRecord = false; record(); }
  else if (recorder && replay && replay.t >= END) stopRecording();
  govern(now);
}

function run() {
  if (!active || raf || document.hidden || !ui) return;
  lastFrame = 0;
  forgetMeasurements(performance.now());
  raf = requestAnimationFrame(loop);
}
function halt() {
  cancelAnimationFrame(raf);
  raf = 0;
  wantRecord = wantSave = false;
  stopRecording();
}

/* ---------- export ---------- */

function download(blob, extension) {
  const stamp = new Date().toLocaleString('sv-SE').replace(/\D/g, '');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `show-${styleId || 'view'}-${stamp.slice(0, 8)}-${stamp.slice(8)}.${extension}`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

function save() {
  ui.canvas.toBlob(blob => blob && download(blob, 'png'), 'image/png');
}

// The browser said it could record this kind and then could not: off the list it goes, and the button says
// what will be made instead.
function cannotRecord(type) {
  const at = videoTypes.indexOf(type);
  if (at >= 0) videoTypes.splice(at, 1);
  renderControls();
}

function record() {
  const type = videoTypes[0];
  if (!type) return;
  const stream = ui.canvas.captureStream(60);
  const release = () => stream.getTracks().forEach(t => t.stop());
  const chunks = [];
  let made;
  try {
    made = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 12_000_000 });
    made.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    made.onstop = () => {
      release();
      if (chunks.length) download(new Blob(chunks, { type: 'video/' + fileKind(type) }), fileKind(type));
    };
    made.onerror = e => {
      console.error('Show: recording failed', e.error ?? e);
      if (!chunks.length) cannotRecord(type);
      if (recorder === made) stopRecording();
    };
    made.start(1000);
  } catch (err) {
    console.error('Show: recording is not possible', err);
    release();
    cannotRecord(type);
    record();   // the next kind, if there is one
    return;
  }
  recorder = made;
  renderControls();
  renderAttention();
}

function stopRecording() {
  if (!recorder) return;
  const current = recorder;
  recorder = null;
  if (current.state !== 'inactive') current.stop();
  renderControls();
  renderAttention();
}

/* ---------- who is waiting for the viewer ---------- */

// What this tab calls a live node: its name if the viewer asked for names, else its session's number in the
// picker with its tag in the roster. In a tree that is not on screen, the tag it would get there.
const numberOf = id => {
  if (!rootNumber.has(id)) rootNumber.set(id, rootNumber.size + 1);
  return rootNumber.get(id);
};
function calledAs(n, roots, named = names) {
  if (named) return n.name || 'unnamed';
  let root = roots.find(r => r.id === n.id), list = null;
  for (let i = 0; !root && i < roots.length; i++) {
    list = subtree(roots[i].id, liveNodes);
    if (list.includes(n)) root = roots[i];
  }
  const session = 'session ' + numberOf(root.id);
  if (root === n) return session;
  const sn = tree.byData.get(n.id);
  const tag = tree.info.get(sn)?.agent?.tag
    ?? 'A-' + String(list.filter(d => d !== root).sort((a, b) => a.startedAt - b.startedAt).indexOf(n) + 1).padStart(2, '0');
  return `${session} · ${tag}`;
}

// The strip between the toolbar and the picture. It is part of the page and never of the picture: not on the
// canvas, so in no saved image or clip; not in full screen, where only the picture is shown; and away altogether
// in Clean, in a replay and while recording. Like the rest of the tab it shows names only when asked to.
let attentionKey = '', hovered = null;   // the node whose tag the pointer or the keyboard is on
// A wait a downtime has cut (9.2): the tree still says waiting, but an age would count the time away.
const CUT_WAIT = 'The dashboard was not running for part of this wait, so it cannot say how long.';
// 'since 20:41', local time, with the date when that was not today
function sinceText(ts) {
  const when = new Date(ts), clock = when.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const day = when.toDateString() === new Date().toDateString() ? '' : when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ';
  return `since ${day}${clock}`;
}
function renderAttention() {
  if (!ui) return;
  const shown = mode === 'live' && hudMode === 'jarvis' && !recorder && !wantRecord;
  const waiting = shown ? liveNodes.filter(n => n.status === 'waiting') : [];
  const from = n => n.waitingSince ?? n.lastEventAt;
  waiting.sort((a, b) => from(a) - from(b));
  const roots = waiting.length ? liveRoots().map(r => r.node) : [];
  const called = waiting.map(n => calledAs(n, roots));
  const key = JSON.stringify(waiting.map((n, i) => [n.id, called[i], n.app]));
  if (key !== attentionKey) {   // otherwise the buttons stay, and with them the keyboard's place
    attentionKey = key;
    hovered = null;
    ui.waits = waiting.map((n, i) => {
      const app = appOf(n), age = element('span', { className: 'age' });
      const go = button('', () => window.CCDash?.focusNode?.(n.id));
      const tool = app === 'codex' ? 'Codex' : 'Claude', dot = () => element('span', { className: 'dot', textContent: '·' });
      go.title = `${tool} · ${called[i]}: find this session`;
      go.append(element('i', { className: 'app ' + app }), tool, dot(), element('span', { className: 'who', textContent: called[i] }), dot(), age);
      go.onpointerenter = go.onfocus = () => { hovered = n.id; };
      go.onpointerleave = go.onblur = () => { if (hovered === n.id) hovered = null; };
      return { go, age };
    });
    ui.attention.replaceChildren(element('strong', { textContent: waiting.length === 1 ? 'Waiting for you' : `${waiting.length} waiting for you` }), ...ui.waits.map(w => w.go));
    ui.attention.hidden = !waiting.length;
  }
  waiting.forEach((n, i) => {
    const { age } = ui.waits[i];
    const text = n.waitCut ? sinceText(from(n)) : duration((online ? Date.now() : heldAt) - from(n));
    if (age.textContent !== text) age.textContent = text;
    // no empty title where there is nothing to say: it would hide the button's own
    if (n.waitCut) age.title = CUT_WAIT; else age.removeAttribute('title');
  });
}

/* ---------- the receipt (SCHEMA.md 9.11, public/receipt.js) ---------- */

// What this tab calls a node with names off: in a past run its tag, in a live tree what the strip above calls it.
function labelFor(nodeId) {
  if (replay && choice.startsWith('run:')) {
    const [root, ...rest] = replay.data;
    if (root.id === nodeId) return 'CORE';
    const at = rest.sort((a, b) => a.startedAt - b.startedAt).findIndex(d => d.id === nodeId);
    return at < 0 ? 'agent' : 'A-' + String(at + 1).padStart(2, '0');
  }
  const node = liveNodes.find(n => n.id === nodeId);
  if (node) return calledAs(node, liveRoots().map(r => r.node), false);
  const sn = tree.byData.get(nodeId);
  return (sn && tree.info.get(sn).agent?.tag) || 'agent';
}

function openReceipt() {
  if (!window.Receipt || !choice) return;
  const which = choice.startsWith('run:') ? { run: choice.slice(4) } : { root: choice.slice(5) };
  window.Receipt.open(which, { names, label: labelFor });
}

const hitAt = (x, y) => !!window.Receipt && hits.some(r => x >= r.x && y >= r.y && x <= r.x + r.w && y <= r.y + r.h);

/* ---------- controls ---------- */

const PICTURE = 'Picture of the session tree';

const CSS = `
#show { display: flex; flex-direction: column; height: calc(100vh - var(--top, 48px)); min-height: 360px; }
.showbar { position: relative; z-index: 2; display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; padding: 6px 12px; border-bottom: 1px solid var(--line); }
.showbar .group { display: flex; flex-wrap: wrap; gap: 6px 8px; align-items: center; }
.showbar .group + .group { border-left: 1px solid var(--line); padding-left: 10px; }
.showbar select { font: inherit; color: inherit; background: var(--panel); border: 1px solid var(--line); border-radius: 5px; padding: 3px 6px; max-width: 230px; min-width: 0; }
.showbar label { display: flex; align-items: center; gap: 5px; cursor: pointer; }
.showbar .seg { display: flex; }
.showbar .seg button { border-radius: 0; margin-left: -1px; }
.showbar .seg button:first-of-type { border-radius: 5px 0 0 5px; margin-left: 0; }
.showbar .seglabel { color: var(--muted); }
.showbar .perf { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; min-width: 15.5em; }
.showbar .lights { color: inherit; text-underline-offset: 3px; }
.showbar .seg button:last-of-type { border-radius: 0 5px 5px 0; }
.showbar button[aria-pressed="true"] { background: var(--text); color: var(--bg); border-color: var(--text); font-weight: 600; }
.showbar button.primary { background: ${T.ice}; border-color: ${T.ice}; color: ${T.bg}; font-weight: 600; }
.showbar button.primary:hover { background: ${T.iceHot}; }
.showbar button.primary.recording { background: ${T.status.failed}; border-color: ${T.status.failed}; }
.showgear { position: relative; }
.showgear > button { padding: 3px 7px; }
.showgear svg { display: block; width: 16px; height: 16px; }
.showgear > div { position: absolute; top: calc(100% + 6px); right: 0; display: grid; gap: 8px; padding: 12px; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 8px 24px #0009; white-space: nowrap; }
.showwaits { display: flex; align-items: center; gap: 8px; padding: 5px 12px; overflow-x: auto; white-space: nowrap; background: ${T.rowWaiting}; border-bottom: 1px solid var(--line); }
.showwaits strong { color: ${T.status.waiting}; }
.showwaits button { flex: none; display: flex; align-items: center; gap: 7px; background: ${T.panel}; border-color: ${T.alpha(T.status.waiting, 0.45)}; }
.showwaits .who { max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
.showwaits .age { color: ${T.status.waiting}; font-variant-numeric: tabular-nums; min-width: 3.2ch; }
.showwaits .dot { color: var(--muted); margin: 0 -2px; }
.showwaits .app { width: 11px; height: 11px; border-radius: 50%; background: ${T.app.claude}; }
.showwaits .app.codex { border-radius: 2px; background: ${T.app.codex}; }
.showcounter, .showcounter:hover:not(:disabled) { position: absolute; padding: 0; border: 0; background: none; }
.showstage { position: relative; flex: 1; min-height: 0; overflow: hidden; background: ${PALETTE.bg}; }
.showstage canvas { position: absolute; display: block; }
`;

function element(tag, props, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}
const GEAR = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="8" cy="8" r="4.4" stroke-width="1.6"/><circle cx="8" cy="8" r="6.4" stroke-width="2.2" stroke-dasharray="2.5 2.527"/></svg>';
const button = (text, onclick) => element('button', { type: 'button', textContent: text, onclick });

function mount(container) {
  if (ui) return;
  const canvas = element('canvas', {});
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', PICTURE);
  canvas.tabIndex = 0;
  canvas.onclick = e => {
    if (hitAt(e.offsetX, e.offsetY)) return openReceipt();   // the clock or the waited figure lies over the picture
    const sn = nodeAt(e.offsetX, e.offsetY);
    if (sn) pin(sn);
  };
  canvas.onpointermove = e => {
    const cursor = hitAt(e.offsetX, e.offsetY) || nodeAt(e.offsetX, e.offsetY) ? 'pointer' : '';
    if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
  };
  const counter = button('', () => {
    splitTokens = !splitTokens;
    counter.setAttribute('aria-expanded', splitTokens);
  });
  Object.assign(counter, { className: 'showcounter', title: 'Tokens by app', hidden: true });
  counter.setAttribute('aria-label', 'Tokens by app');
  counter.setAttribute('aria-expanded', false);
  const style = element('select', { title: 'Style', onchange: e => setStyle(e.target.value) });
  style.setAttribute('aria-label', 'Style');
  const pick = element('select', { title: 'Which tree', onchange: e => { picked = true; select(e.target.value); }, onblur: () => renderPicker() });
  pick.setAttribute('aria-label', 'Which tree');
  const live = button('Live', goLive);
  const again = button('Replay', playReplay);
  const showNames = element('input', { type: 'checkbox', autocomplete: 'off', checked: false, onchange: e => setNames(e.target.checked) });
  const wide = button('Wide', () => setFrame(false));
  const tall = button('Portrait', () => setFrame(true));
  const plain = button('Clean', () => setHudMode('clean'));
  const dense = button('Jarvis', () => setHudMode('jarvis'));
  const powers = ['auto', 'full', 'lite'].map(value => [value, button(value[0].toUpperCase() + value.slice(1), () => setPower(value))]);
  const image = button('Save image', () => { wantSave = true; });
  const receipt = button('Waits', openReceipt);
  receipt.title = 'The waits behind the figure: who, when and for how long';
  const clipButton = button('Record clip', () => {
    if (recorder) return stopRecording();
    if (mode === 'replay') playReplay();   // the clip holds the whole replay
    wantRecord = true;
    renderAttention();   // gone before the first frame, so the picture keeps its size throughout
  });
  clipButton.className = 'primary';
  const full = button('Full screen', () => ui.stage.requestFullscreen().catch(err => console.error('Show: full screen refused', err)));
  full.hidden = !document.fullscreenEnabled;
  const stage = element('div', { className: 'showstage' }, canvas, counter);
  const attention = element('div', { className: 'showwaits', hidden: true });
  attention.setAttribute('role', 'group');
  attention.setAttribute('aria-label', 'Sessions waiting for you');
  const perfText = element('span', { className: 'perf', title: 'Drawing time a frame, frames in the last second, and the power in use' });
  const group = (name, ...children) => {
    const el = element('div', { className: 'group' }, ...children);
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', name);
    return el;
  };
  const seg = (title, ...buttons) => element('span', { className: 'seg', title }, ...buttons);
  // the gear: what is set once and then left alone
  const lights = element('a', { className: 'lights', href: '/lights', target: '_blank', rel: 'noopener', textContent: 'What each light means' });
  const settings = group('Settings', element('span', { className: 'seglabel', textContent: 'Power' }), seg('', ...powers.map(([, b]) => b)), perfText, lights);
  settings.className = '';
  settings.id = 'showSettings';
  settings.hidden = true;
  const gearButton = button('', () => openSettings(settings.hidden));
  gearButton.innerHTML = GEAR;
  gearButton.title = 'Settings';
  gearButton.setAttribute('aria-label', 'Settings');
  gearButton.setAttribute('aria-expanded', false);
  gearButton.setAttribute('aria-controls', settings.id);
  const gear = element('span', { className: 'showgear' }, gearButton, settings);
  gear.addEventListener('focusout', e => { if (e.relatedTarget && !gear.contains(e.relatedTarget)) openSettings(false); });
  document.addEventListener('pointerdown', e => { if (!gear.contains(e.target)) openSettings(false); });
  document.addEventListener('keydown', onKey);
  const bar = element('div', { className: 'showbar' },
    group('Session', pick, seg('', live, again), receipt),
    group('Look', style, seg('HUD', plain, dense), seg('Frame', wide, tall), element('label', {}, showNames, ' Show names')),
    group('Capture', image, clipButton, full, gear));
  document.head.append(element('style', { textContent: CSS }));
  container.append(bar, attention, stage);
  ui = { canvas, stage, attention, waits: [], counter, gearButton, settings, style, pick, live, again, receipt, wide, tall, plain, dense, powers, clipButton, perf: perfText };
  // public/receipt.js loads after this file: its button shows once it is there
  addEventListener('DOMContentLoaded', renderControls);
  ctx = canvas.getContext('2d');
  document.addEventListener('visibilitychange', () => (document.hidden ? halt() : run()));
  window.CCDash?.onSample?.(changeSource);
  renderStyles();
  renderControls();
}

function openSettings(open) {
  ui.settings.hidden = !open;
  ui.gearButton.setAttribute('aria-expanded', open);
  renderPerf();
}

function onKey(e) {
  if (!active || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Escape') {   // one thing at a time: the menu, then the pinned node
    if (!ui.settings.hidden) {
      const inside = ui.settings.contains(document.activeElement);
      openSettings(false);
      if (inside) ui.gearButton.focus();
    } else pin(null);
    return;
  }
  if (/^(SELECT|INPUT|TEXTAREA)$/.test(document.activeElement?.tagName)) return;   // arrows are theirs
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    if (mode !== 'replay') return;
    e.preventDefault();
    jump(e.key === 'ArrowRight');
  } else if (document.activeElement === ui.canvas && tree.root && ['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key)) {
    e.preventDefault();   // the keyboard's way to a node: Enter holds the one the card is on, up and down move along
    const list = agentList(), held = tree.pinned && tree.info.get(tree.pinned).agent;
    if (e.key === 'Enter') return pin(held ? null : (tree.hud.focus ?? list[0]).node);
    const step = e.key === 'ArrowDown' ? 1 : -1;
    const next = held ? list[(list.indexOf(held) + step + list.length) % list.length] : tree.hud.focus ?? list[0];
    if (next !== held) pin(next.node);
  }
}

function renderStyles() {
  if (!ui) return;
  ui.style.replaceChildren(...styles.map(s => element('option', { value: s.id, textContent: s.name })));
  ui.style.value = styleId;
  ui.style.hidden = !styles.length;
}

function renderPicker() {
  if (!ui || document.activeElement === ui.pick) return;
  const option = ([value, textContent]) => element('option', { value, textContent });
  const agents = n => `${n} ${n === 1 ? 'node' : 'nodes'}`;
  const live = liveRoots().map(({ node, count }) => {
    return ['live:' + node.id, `Live · ${names ? clip(node.name, 40) : 'session ' + numberOf(node.id)} · ${agents(count)}`];
  });
  const past = runs.filter(r => !r.open).map(r => {
    const when = new Date(r.startedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return ['run:' + r.id, `Run ${when} · ${names ? clip(r.name, 30) + ' · ' : ''}${agents(r.nodes)}`];
  });
  const signature = JSON.stringify([live, past]);
  if (ui.pick.dataset.signature !== signature) {
    ui.pick.dataset.signature = signature;
    const groups = [['Live', live], ['Past runs', past]].filter(([, list]) => list.length);
    ui.pick.replaceChildren(...groups.map(([label, list]) => element('optgroup', { label }, ...list.map(option))));
  }
  ui.pick.value = choice;
  ui.pick.hidden = !live.length && !past.length;
}

function renderControls() {
  if (!ui) return;
  ui.live.disabled = !choice.startsWith('live:');
  ui.live.setAttribute('aria-pressed', mode === 'live');
  ui.again.disabled = !choice;
  ui.again.setAttribute('aria-pressed', mode === 'replay');
  ui.again.title = mode === 'replay' ? 'Play again. Left and right arrow: to the launch, wait or failure before or after' : '';
  ui.wide.setAttribute('aria-pressed', !portrait);
  ui.tall.setAttribute('aria-pressed', portrait);
  ui.wide.disabled = ui.tall.disabled = !!recorder;   // a recording keeps its shape
  ui.plain.setAttribute('aria-pressed', hudMode === 'clean');
  ui.dense.setAttribute('aria-pressed', hudMode === 'jarvis');
  for (const [value, el] of ui.powers) {
    el.setAttribute('aria-pressed', powerChoice === value);
    if (value === 'auto') el.title = powerChoice === 'auto' ? 'Auto: now ' + (autoPower === 'full' ? 'Full' : 'Lite') : 'Follow how fast this device draws';
  }
  ui.receipt.hidden = !window.Receipt;
  ui.receipt.disabled = !choice;
  const kind = videoTypes.length ? ` (${fileKind(videoTypes[0]) === 'mp4' ? 'MP4' : 'WebM'})` : '';
  ui.clipButton.textContent = recorder ? '■ Stop recording' : 'Record clip' + kind;
  ui.clipButton.classList.toggle('recording', !!recorder);
  ui.clipButton.disabled = !recorder && !videoTypes.length;
  ui.clipButton.title = ui.clipButton.disabled ? 'This browser cannot record video from the page. Save image still works.' : '';
  if (choice) ui.pick.value = choice;
  renderAttention();
}

function setStyle(id) {
  styleId = id;
  instance = null;
  broken = false;
  needsReset = false;
  for (const sn of tree.list) { sn.s = {}; sn.at = null; }   // the next style starts with empty storage
  tree.events = [];
}

function setNames(on) {
  names = on;
  for (const sn of tree.list) sn.label = labelOf(sn);
  renderPicker();
  renderAttention();
}

function setFrame(tall) {
  portrait = tall;
  renderControls();
}

function setHudMode(next) {
  hudMode = next;
  panelsFor = null;   // reset the panels before they are drawn again
  try { localStorage.setItem('show.hud', next); } catch {}
  renderControls();
}

/* ---------- what the page, the styles and the panels call ---------- */

window.Show = {
  palette: PALETTE,
  get perf() { return perf; },
  register(style) {
    if (!style || typeof style.id !== 'string' || typeof style.create !== 'function') return;
    const at = styles.findIndex(s => s.id === style.id);
    if (at < 0) styles.push(style); else styles[at] = style;
    styleId ||= style.id;
    renderStyles();
  },
  panel(name, panel) {
    if (typeof name !== 'string' || typeof panel?.draw !== 'function') return;
    panels.set(name, panel);
    layers.delete(name);
    failedPanels.delete(name);
    panelsFor = null;
  },
  mount,
  setNodes(nodes) {
    liveNodes = nodes;
    nodesAreSample = sampleOn();
    hasData = true;
    liveDirty = true;
    snapshotAt = Date.now();
    settleChoice(false);
    // the waits are asked for again whenever which nodes are waiting changes
    const waiting = nodes.filter(n => n.status === 'waiting').map(n => `${n.id} ${n.waitingSince} ${n.lastEventAt}`).join();
    if (waiting !== waitingNodes) { waitingNodes = waiting; loadWaits(); }
    if (active) renderAttention();
  },
  // The page says when the stream to the server is lost, and when a snapshot has arrived again (9.6).
  setOnline(on) {
    if (!!on === online) return;
    online = !!on;
    if (!online) heldAt = Date.now();
    else {
      waits = { ...NO_WAITS, key: '' };   // what was read before may have run on through the gap
      loadWaits();
      // what changed while it was lost is not this second's traffic: take note of it, and read the log again
      if (mode === 'live' && tree.root) { tree.catchUp = true; prefill(); }
    }
    renderAttention();
  },
  setActive(on) {
    if (!ui || on === active) return;
    active = on;
    clearInterval(refresh);
    if (on) {
      liveDirty = true;
      tree.catchUp = !!tree.root;
      settleChoice(true);
      prefill();   // the same tree as before: fetch what happened while the tab was away
      renderControls();
      loadRuns();
      loadWaits();
      refresh = setInterval(loadRuns, 10000);
      run();
    } else {
      halt();
      if (document.fullscreenElement === ui.stage) document.exitFullscreen().catch(() => {});
    }
  },
};

})();

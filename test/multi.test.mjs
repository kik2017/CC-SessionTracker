// More than one tool in the tree (SCHEMA.md section 7): Codex threads and hooks, where a session runs, the
// dashboard's choices, and the sample run. Everything is made up and lives in throwaway folders.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer, request } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { codexTool, normalize } from '../lib/normalize.mjs';
import { createAppLookup, createStartWatcher, createTokenScanner, transcriptPath } from '../lib/sources.mjs';
import { apply, claudeSurface, createState, nodeDetail, ownerNode, runList, runTree, snapshot } from '../lib/tree.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const temps = [];
const temp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc multi '));
  temps.push(dir);
  return dir;
};
after(() => temps.forEach(dir => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));

const T0 = 1_800_000_000_000;
const CLAUDE = '11111111-aaaa-4bbb-8ccc-000000000001';
const [X1, X2, X3, X4] = [1, 2, 3, 4].map(n => `019a0000-0000-7000-8000-00000000000${n}`);

function world() {
  const state = createState();
  const log = [];
  const push = e => { log.push(e); apply(state, e); return e; };
  let ord = 0;
  return {
    state, log, push,
    claude: (at, ev, extra = {}) => push(normalize({ hook_event_name: ev, session_id: CLAUDE, cwd: 'C:\\demo', ...extra }, T0 + at * 1000)),
    // an event read from a session file: it happened at `at` and was logged `late` seconds after
    codex: (at, sid, ev, extra = {}, late = 1) => push({
      v: 1, ts: T0 + (at + late) * 1000, at: T0 + at * 1000, src: 'codex', app: 'codex', ev, sid, ord: ord++, ...extra,
    }),
    codexHook: (at, sid, ev, extra = {}) => push(normalize({
      _app: 'codex', hook_event_name: ev, session_id: X1, transcript_path: `/x/sessions/2026/12/25/rollout-2026-12-25T10-00-00-${sid}.jsonl`, ...extra,
    }, T0 + at * 1000)),
    tick: at => apply(state, { ev: 'Tick', ts: T0 + at * 1000 }),
    node: sid => state.nodes.get(`s:${sid}`),
    snap: (at = 100) => snapshot(state, T0 + at * 1000),
  };
}
const usage = (n, more = {}) => ({ tokens: { in: n, out: 0, cw: 0, cr: 0, msgs: 1 }, ...more });
const shell = (id, summary = 'ls') => ({ tool: { name: 'Shell', id, summary } });
const bash = (id, command) => ({ tool_name: 'Bash', tool_use_id: id, tool_input: { command } });

// ---- old logs ----

test('a log written by 0.1 gives the tree it always gave, with only the new fields added', () => {
  const { events, now, expected } = JSON.parse(fs.readFileSync(path.join(root, 'test', 'fixtures', 'log-0.1.json'), 'utf8'));
  const state = createState();
  for (const e of events) apply(state, e);
  apply(state, { ev: 'Tick', ts: now });
  const got = JSON.parse(JSON.stringify({
    snapshot: snapshot(state, now), runs: runList(state), trees: [...state.runs.keys()].map(id => runTree(state, id)),
    details: [...state.nodes.keys()].map(id => nodeDetail(state, id)).map(({ node, events: list }) => ({ id: node.id, events: list })),
  }));
  const strip = value => {
    if (Array.isArray(value)) return value.map(strip);
    if (!value || typeof value !== 'object') return value;
    const { app, surface, apps, ...rest } = value;
    if (app !== undefined) assert.deepEqual([app, surface], ['claude', '']);
    if (apps !== undefined) assert.deepEqual(apps, ['claude']);
    return Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, strip(v)]));
  };
  assert.ok(got.snapshot.nodes.length > 5 && got.snapshot.nodes.every(n => n.app === 'claude'));
  assert.deepEqual(strip(got), expected);
});

// ---- Codex threads ----

test('a root Codex thread is a session: working in a turn, idle after it, never done', () => {
  const w = world();
  w.codex(0, X1, 'SessionStart', { cwd: 'C:\\demo', surface: 'desktop' });
  const n = w.node(X1);
  assert.deepEqual([n.kind, n.app, n.surface, n.status, n.parent], ['session', 'codex', 'desktop', 'idle', null]);
  w.codex(1, X1, 'TurnStart', { model: 'gpt-x', effort: 'high' });
  assert.deepEqual([n.status, n.model, n.effort], ['working', 'gpt-x', 'high']);
  w.codex(2, X1, 'UserPromptSubmit', { prompt: 'tidy the tests' });
  assert.equal(n.name, 'tidy the tests');
  w.codex(3, X1, 'PreToolUse', shell('c1', 'npm test'));
  assert.equal(n.tool.summary, 'npm test');
  w.codex(4, X1, 'PostToolUse', shell('c1'));
  assert.equal(n.tool, null);
  w.codex(5, X1, 'Stop');
  assert.deepEqual([n.status, n.endedAt], ['idle', null]);
  w.codex(6, X1, 'TurnStart');
  w.codex(7, X1, 'Stop', { abort: 'interrupted' });
  assert.equal(n.status, 'idle');
  assert.equal(nodeDetail(w.state, `s:${X1}`).events[0].text, 'interrupted');
  w.codex(8, X1, 'StopFailure', { fail: { error: 'quota' } });
  assert.deepEqual([n.status, n.detail], ['failed', 'quota']);
  w.codex(9, X1, 'TurnStart');
  assert.equal(n.status, 'working');
});

for (const order of ['before', 'after']) {
  test(`a spawned thread hangs under its parent when it arrives ${order} it`, () => {
    const w = world();
    const parent = () => { w.codex(0, X1, 'SessionStart', { surface: 'desktop' }); w.codex(0, X1, 'TurnStart'); };
    const child = () => { w.codex(1, X2, 'SessionStart', { parentSid: X1, nick: 'scout' }); w.codex(1, X2, 'TurnStart'); };
    if (order === 'after') { parent(); child(); } else { child(); assert.equal(w.node(X2).parent, null); parent(); }
    const n = w.node(X2);
    assert.deepEqual([n.id, n.kind, n.parent, n.link, n.name, n.agentType, n.app, n.surface, n.status],
      [`s:${X2}`, 'subagent', `s:${X1}`, 'confirmed', 'scout', 'scout', 'codex', 'desktop', 'working']);
    assert.equal(runList(w.state).length, 1, 'the root opened one run');
    assert.deepEqual(runList(w.state)[0].apps, ['codex']);
    w.codex(5, X2, 'Stop');
    assert.deepEqual([n.status, n.endedAt], ['done', T0 + 5000]);
    w.codex(6, X2, 'PostToolUse', shell('late'));
    assert.equal(n.status, 'done');
    w.codex(7, X2, 'TurnStart');
    assert.deepEqual([n.status, n.endedAt], ['working', null], 'a later turn revives it');
    w.codex(8, X2, 'StopFailure', { fail: { error: 'boom' } });
    assert.deepEqual([n.status, n.detail], ['failed', 'boom']);
  });
}

test('a chain that arrives from the bottom up ends as one tree and one run', () => {
  const w = world();
  w.codex(0, X3, 'SessionStart', { parentSid: X2, nick: 'leaf' });
  w.codex(1, X2, 'SessionStart', { parentSid: X1, nick: 'branch' });
  w.codex(2, X1, 'SessionStart', {});
  assert.deepEqual([w.node(X3).parent, w.node(X2).parent, w.node(X1).parent], [`s:${X2}`, `s:${X1}`, null]);
  const runs = runList(w.state);
  assert.deepEqual([runs.length, runs[0].root, runs[0].nodes], [1, `s:${X1}`, 3]);
});

test('a thread naming itself or its own child as parent does no harm', () => {
  const w = world();
  w.codex(0, X1, 'SessionStart', { parentSid: X1 });
  w.codex(1, X2, 'SessionStart', { parentSid: X3 });
  w.codex(2, X3, 'SessionStart', { parentSid: X2 });
  assert.equal(w.snap().nodes.length, 3);
});

test('a spawned thread without a nickname is named by its prompt, else "agent"; a title names a root', () => {
  const w = world();
  w.codex(0, X1, 'SessionStart');
  w.codex(1, X2, 'SessionStart', { parentSid: X1 });
  assert.equal(w.node(X2).name, 'agent');
  w.codex(2, X2, 'UserPromptSubmit', { prompt: 'count the files' });
  assert.equal(w.node(X2).name, 'count the files');
  w.codex(3, X1, 'UserPromptSubmit', { prompt: 'first prompt' });
  w.codex(4, X1, 'AppId', { title: 'A title' });
  w.codex(5, X1, 'AppId', { title: 'A better title' });
  assert.equal(w.node(X1).name, 'A better title');
  w.codex(6, X3, 'SessionStart', { parentSid: X1, nick: 'scout' });
  w.codex(7, X3, 'AppId', { title: 'generated' });
  assert.equal(w.node(X3).name, 'scout');
  w.codex(8, X4, 'AppId', { title: 'not seen yet' });
  assert.equal(w.node(X4), undefined);
});

test('a plumbing thread makes no node and its tokens count as the helpers of the thread it works for', () => {
  const w = world();
  const guardian = { parentSid: X1, helper: 'guardian_review' };
  w.codex(0, X2, 'SessionStart', guardian);
  w.codex(1, X2, 'Tokens', { node: `s:${X2}`, ...usage(30) }); // before its parent is known
  w.codex(2, X1, 'SessionStart');
  assert.equal(w.node(X2), undefined);
  const figure = () => w.snap().nodes.find(n => n.id === `s:${X1}`).tokens;
  assert.deepEqual([figure().total, figure().helpers], [30, 30]);
  w.codex(3, X1, 'Tokens', { node: `s:${X1}`, ...usage(100) });
  w.codex(4, X2, 'Tokens', { node: `s:${X2}`, ...usage(50) });
  w.codex(5, X3, 'SessionStart', { parentSid: X1, helper: 'review' });
  w.codex(6, X3, 'Tokens', { node: `s:${X3}`, ...usage(5) });
  for (const ev of ['TurnStart', 'PreToolUse', 'Stop']) w.codex(7, X2, ev, ev === 'PreToolUse' ? shell('c') : {});
  assert.deepEqual([figure().total, figure().helpers, w.snap().nodes.length], [155, 55, 1]);
  assert.equal(w.node(X1).status, 'idle', 'what plumbing does is not the thread\'s doing');
  assert.equal(ownerNode(w.state, `s:${X2}`), `s:${X1}`);
  // memory consolidation can have no parent at all
  w.codex(8, X4, 'SessionStart', { helper: 'memory_consolidation' });
  w.codex(9, X4, 'Tokens', { node: `s:${X4}`, ...usage(5) });
  assert.equal(w.snap().nodes.length, 1);
});

test('the highest ordinal of every thread is kept, plumbing included, also by replay', () => {
  const w = world();
  w.codex(0, X1, 'SessionStart', { ord: 0 });
  w.codex(1, X1, 'TurnStart', { ord: 7 });
  w.codex(2, X1, 'AppId', { title: 't', ord: undefined });
  w.push({ v: 1, ts: T0 + 3000, src: 'codex', app: 'codex', ev: 'Tokens', node: `s:${X1}`, ord: 9, ...usage(1) });
  w.codex(4, X1, 'Stop', { ord: 8 });
  w.codex(5, X2, 'SessionStart', { parentSid: X1, helper: 'review', ord: 3 });
  w.codexHook(6, X3, 'PermissionRequest', { tool_name: 'Bash' });
  const expected = [[X1, { ord: 9 }], [X2, { ord: 3 }]];
  assert.deepEqual([...w.state.codex], expected);
  const again = createState();
  for (const e of JSON.parse(JSON.stringify(w.log))) apply(again, e);
  assert.deepEqual([...again.codex], expected);
  assert.deepEqual(snapshot(again, T0), snapshot(w.state, T0));
});

test('nodes show when things happened, runs go by when they were logged', () => {
  const w = world();
  const late = 3600; // imported an hour after the fact
  w.codex(0, X1, 'SessionStart', {}, late);
  w.codex(10, X1, 'PreToolUse', shell('c1'), late);
  w.codex(20, X2, 'SessionStart', { parentSid: X1 }, late);
  w.codex(30, X2, 'Stop', {}, late);
  const [a, b] = [w.node(X1), w.node(X2)];
  assert.deepEqual([a.startedAt, a.lastEventAt, a.tool.since], [T0, T0 + 10_000, T0 + 10_000]);
  assert.deepEqual([b.startedAt, b.endedAt, b.lastEventAt], [T0 + 20_000, T0 + 30_000, T0 + 30_000]);
  assert.equal(nodeDetail(w.state, `s:${X2}`).events[0].ts, T0 + 30_000);
  assert.equal(runList(w.state)[0].startedAt, T0 + (20 + late) * 1000);
  w.codex(40, X1, 'Stop', {}, late);
  w.tick(40 + late + 89);
  assert.equal(runList(w.state)[0].open, true);
  w.tick(40 + late + 91);
  assert.deepEqual([runList(w.state)[0].open, runList(w.state)[0].endedAt], [false, T0 + (40 + late) * 1000]);
});

// ---- waiting ----

test('only an approval hook makes a Codex thread wait, and reading its file does not end that too early', () => {
  const w = world();
  w.codex(0, X1, 'SessionStart');
  w.codex(1, X1, 'TurnStart');
  w.codexHook(10, X1, 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'npm publish' } });
  const n = w.node(X1);
  assert.deepEqual([n.status, n.detail, n.waitingSince], ['waiting', 'permission_prompt: Shell', T0 + 10_000]);
  // read after the hook, but older than it
  w.codex(8, X1, 'PostToolUse', shell('c0'), 3);
  w.codex(9, X1, 'PreToolUse', shell('c1', 'npm publish'), 3);
  assert.deepEqual([n.status, n.tool.summary], ['waiting', 'npm publish']);
  w.codex(11, X1, 'PreToolUse', shell('c1', 'npm publish'), 3);
  assert.equal(n.status, 'waiting', 'a call read later does not clear it');
  w.codex(20, X1, 'PostToolUse', shell('c1'));
  assert.deepEqual([n.status, n.waitingSince], ['working', null]);
  for (const [ev, status] of [['PostToolUseFailure', 'working'], ['Stop', 'idle'], ['TurnStart', 'working'], ['UserPromptSubmit', 'working']]) {
    w.codexHook(30, X1, 'PermissionRequest', { tool_name: 'apply_patch' });
    assert.equal(n.status, 'waiting');
    w.codex(31, X1, ev, ev.startsWith('Post') ? shell('c2') : {});
    assert.equal(n.status, status, ev);
  }
});

test('other Codex hooks change nothing, except that a finished turn waits for nobody', () => {
  const w = world();
  w.codexHook(0, X2, 'SessionStart', { source: 'startup' });
  w.codexHook(1, X2, 'Stop');
  assert.equal(w.state.nodes.size, 0);
  w.codexHook(2, X2, 'PermissionRequest', { tool_name: 'Bash' });
  assert.deepEqual([w.node(X2).app, w.node(X2).status], ['codex', 'waiting']);
  w.codexHook(3, X2, 'Stop');
  assert.equal(w.node(X2).status, 'idle', 'also when the session files are not read');
});

test('a thread first heard of through an approval still finds its place, or its absence, in the tree', () => {
  const w = world();
  w.codex(0, X1, 'SessionStart');
  w.codexHook(5, X2, 'PermissionRequest', { tool_name: 'Bash' });
  w.codex(3, X2, 'SessionStart', { parentSid: X1, nick: 'scout' }, 4);
  w.codex(4, X2, 'TurnStart', {}, 4);
  const n = w.node(X2);
  assert.deepEqual([n.kind, n.parent, n.name, n.startedAt, n.status], ['subagent', `s:${X1}`, 'scout', T0 + 3000, 'waiting']);
  w.codexHook(9, X3, 'PermissionRequest', { tool_name: 'Bash' });
  w.codex(9, X3, 'SessionStart', { parentSid: X1, helper: 'guardian_review' });
  assert.equal(w.node(X3), undefined);
  assert.equal(w.snap().nodes.length, 2);
});

// ---- Claude calling Codex ----

function plugin(at, { cwd = 'C:\\demo', call = 'codex exec "x"', who = {}, surface = 'plugin' } = {}) {
  const w = world();
  w.claude(0, 'UserPromptSubmit', { prompt: 'work' });
  w.claude(1, 'SubagentStart', { agent_id: 'a1', agent_type: 'Explore' });
  w.claude(10, 'PreToolUse', bash('t1', call));
  w.claude(12, 'PreToolUse', { ...who, ...bash('t2', call) });
  w.codex(at, X1, 'SessionStart', { cwd, surface });
  return w;
}

test('a thread started by the plugin hangs under the Claude node whose shell call came last before it', () => {
  let w = plugin(15);
  assert.deepEqual([w.node(X1).parent, w.node(X1).link, w.node(X1).kind], [`s:${CLAUDE}`, 'inferred', 'session']);
  assert.deepEqual(runList(w.state)[0].apps, ['claude', 'codex']);
  w = plugin(15, { who: { agent_id: 'a1', agent_type: 'Explore' } });
  assert.equal(w.node(X1).parent, 'a:a1');
  assert.equal(plugin(41, {}).node(X1).link, 'inferred', '29 s after the call');
  assert.equal(plugin(15, { cwd: 'c:/demo/' }).node(X1).link, 'inferred', 'the same folder written differently');
  assert.equal(plugin(15, { cwd: undefined }).node(X1).link, 'inferred', 'an unknown folder does not rule it out');
});

test('without such a call the thread stays a root', () => {
  for (const [why, w] of Object.entries({
    'too long ago': plugin(43),
    'before the call': plugin(9),
    'no mention of codex': plugin(15, { call: 'npm test' }),
    'not from the plugin': plugin(15, { surface: 'cli' }),
  })) assert.deepEqual([w.node(X1).parent, w.node(X1).link], [null, 'none'], why);
});

// Sessions that mention Codex in a command, from their own folders: [second, session, folder] each.
function callers(calls, at, cwd = 'C:\\empty') {
  const w = world();
  for (const [sec, sid, folder] of calls) w.claude(sec, 'PreToolUse', { session_id: sid, cwd: folder, ...bash(`t${sec}`, 'codex exec "x"') });
  w.codex(at, X1, 'SessionStart', { cwd, surface: 'plugin' });
  return w.node(X1);
}

test('the folder does not have to match, it only decides between several calls', () => {
  const one = callers([[10, 'A', 'C:\\one']], 13);
  assert.deepEqual([one.parent, one.link], ['s:A', 'inferred'], 'the command went to another folder first');
  assert.equal(callers([[10, 'A', 'C:\\empty'], [12, 'B', 'C:\\two']], 13).parent, 's:A', 'the same folder beats a later call');
  assert.equal(callers([[8, 'A', 'c:/empty/'], [10, 'B', 'C:\\empty'], [12, 'C', 'C:\\two']], 13).parent, 's:B', 'the later of two in the folder');
  assert.equal(callers([[10, 'A', 'C:\\one'], [12, 'B', 'C:\\two']], 13).parent, 's:B', 'none in the folder: the latest');
  assert.equal(callers([[10, 'A', undefined], [12, 'B', 'C:\\two']], 13).parent, 's:B', 'an unknown folder is not the same folder');
  assert.equal(callers([[10, 'A', 'C:\\empty'], [45, 'B', 'C:\\two']], 50).parent, 's:B', 'the same folder, but too long ago');
  assert.equal(callers([[10, 'A', 'C:\\one']], 41).parent, null, 'too long ago');
});

test('a thread read long after its call is still linked, and a replay of the log gives the same tree', () => {
  const w = world();
  w.claude(0, 'UserPromptSubmit', { prompt: 'work' });
  w.claude(10, 'PreToolUse', bash('t', 'cd /tmp/empty && node codex-companion.mjs task x'));
  for (let i = 0; i < 1000; i++) w.claude(60 + i, 'PreToolUse', bash(`u${i}`, 'npm test'));
  for (let i = 0; i < 1000; i++) w.claude(1100 + i, 'PreToolUse', bash(`c${i}`, 'node --test test/codex.test.mjs'));
  w.codex(13, X1, 'SessionStart', { cwd: '/tmp/empty', surface: 'plugin' }, 3600);
  w.codex(14, X1, 'TurnStart', {}, 3600);
  const n = w.node(X1);
  assert.deepEqual([n.parent, n.link, n.startedAt], [`s:${CLAUDE}`, 'inferred', T0 + 13_000]);
  const again = createState();
  for (const e of w.log) apply(again, JSON.parse(JSON.stringify(e)));
  assert.deepEqual(snapshot(again, T0 + 4e6), w.snap(4000));
  assert.deepEqual(runList(again), runList(w.state));
  // a restart between the call and the reading of the thread
  const half = createState();
  for (const e of w.log.slice(0, -2)) apply(half, e);
  assert.deepEqual(half.codexCalls.length, 1001);
  for (const e of w.log.slice(-2)) apply(half, e);
  assert.deepEqual(snapshot(half, T0 + 4e6), w.snap(4000));
});

const COMPANION = 'node "C:/plugins/codex/scripts/codex-companion.mjs" task x';
const starts = (w, at, late) => w.codex(at, X1, 'SessionStart', { cwd: 'C:\\empty', surface: 'plugin' }, late) && w.node(X1).parent;

test('the log says that a command runs the companion script, and nothing more about the command', () => {
  const pre = (tool_name, tool_input, ev = 'PreToolUse') => normalize({ hook_event_name: ev, session_id: 'A', tool_name, tool_use_id: 't', tool_input }, T0);
  const description = 'Ask for a second opinion on the layout of the settings page and on the wording of its three buttons';
  const command = `cd "C:/private place" && ${COMPANION.replace('codex-companion', 'Codex-Companion')} --note zebra`;
  for (const name of ['Bash', 'PowerShell']) {
    const e = pre(name, { description, command });
    assert.deepEqual(e, {
      v: 1, ts: T0, src: 'hook', ev: 'PreToolUse', sid: 'A', codexCall: true,
      tool: { name, id: 't', summary: `${description} - ${command}`.slice(0, 100) },
    });
    assert.doesNotMatch(JSON.stringify(e), /companion|zebra|private place/i);
  }
  for (const e of [
    pre('Bash', { command: 'grep -n codex README.md' }), pre('Bash', { description: 'codex-companion', command: 'ls' }),
    pre('Bash', { command }, 'PostToolUse'), pre('Read', { file_path: 'codex-companion.mjs', command }),
    pre('Bash', { command: { toString: 1 } }), pre('Bash', null), pre('Bash', { command: ['codex-companion'] }),
  ]) assert.equal('codexCall' in e, false);
});

test('a call that runs the companion script is known without its summary, and beats a mere mention', () => {
  const long = { ...bash('t', COMPANION), tool_input: { description: 'x'.repeat(120), command: COMPANION } };
  let w = world();
  const call = w.claude(10, 'PreToolUse', long);
  assert.doesNotMatch(call.tool.summary, /codex/i);
  assert.equal(starts(w, 13), `s:${CLAUDE}`);
  for (const cwd of ['C:\\two', 'C:\\empty']) {
    w = world();
    w.claude(10, 'PreToolUse', { session_id: 'A', cwd: 'C:\\one', ...long });
    w.claude(12, 'PreToolUse', { session_id: 'B', cwd, ...bash('g', 'grep -n codex README.md') });
    assert.equal(starts(w, 13), 's:A', `the mention in ${cwd}`);
  }
  const two = (...folders) => {
    const v = world();
    folders.forEach((cwd, i) => v.claude(10 + i, 'PreToolUse', { session_id: `S${i}`, cwd, ...bash('t', COMPANION) }));
    return starts(v, 13);
  };
  assert.equal(two('C:\\empty', 'C:\\two'), 's:S0', 'the same folder first');
  assert.equal(two('C:\\one', 'C:\\two'), 's:S1', 'then the latest');
});

test('a call that runs the companion script counts until it ends, for ten minutes at most', () => {
  const at = (start, end, how = 'PostToolUse', late = 1) => {
    const w = world();
    w.claude(10, 'PreToolUse', bash('t', COMPANION));
    if (end !== undefined && late > 1) w.claude(end, how, bash('t', COMPANION));
    const parent = starts(w, start, late);
    if (end !== undefined && late === 1 && end > start) w.claude(end, how, bash('t', COMPANION));
    return parent;
  };
  const LINKED = `s:${CLAUDE}`;
  assert.equal(at(50), LINKED, 'after 40 s');
  assert.equal(at(310), LINKED, 'after 5 minutes');
  assert.equal(at(670), null, 'after 11 minutes');
  for (const how of ['PostToolUse', 'PostToolUseFailure', 'PermissionDenied']) {
    assert.equal(at(51, 20, how, 60), null, `31 s after ${how}`);
    assert.equal(at(49, 20, how, 60), LINKED, `29 s after ${how}`);
  }
  assert.equal(at(310, 320, 'PostToolUse', 900), LINKED, 'read long after the call ended, begun while it ran');
  assert.equal(at(670, 680, 'PostToolUse', 900), null);
  // a mention has no such time, whether it ends or not
  const w = world();
  w.claude(10, 'PreToolUse', bash('t', 'codex exec "x"'));
  assert.equal(starts(w, 41), null);
});

test('calls that ended, or never said so, do not pile up', () => {
  const w = world();
  for (let i = 0; i < 50; i++) {
    w.claude(i, 'PreToolUse', bash(`a${i}`, COMPANION));
    w.claude(i, i % 2 ? 'PostToolUse' : 'PostToolUseFailure', bash(`a${i}`, COMPANION));
  }
  assert.equal(w.state.codexRunning.size, 0);
  for (let i = 0; i < 50; i++) w.claude(100 + i, 'PreToolUse', bash(`b${i}`, COMPANION)); // interrupted
  w.claude(900, 'PreToolUse', bash('c', COMPANION));
  assert.equal(w.state.codexRunning.size, 1);
  w.claude(901, 'PreToolUse', { ...bash('', COMPANION), tool_use_id: undefined });
  assert.equal(w.state.codexRunning.size, 1, 'one without an id could never be ended');
  assert.equal(w.state.codexCalls.length, 102);
});

test('a replay links the same threads, and a log from before the flag links by mention as it did', () => {
  const w = world();
  w.claude(0, 'UserPromptSubmit', { prompt: 'work' });
  w.claude(10, 'PreToolUse', bash('t', COMPANION));
  w.claude(12, 'PreToolUse', { session_id: 'B', cwd: 'C:\\two', ...bash('g', 'grep -n codex README.md') });
  w.codex(13, X1, 'SessionStart', { cwd: 'C:\\empty', surface: 'plugin' });
  w.codex(200, X2, 'SessionStart', { cwd: 'C:\\empty', surface: 'plugin' });
  w.claude(210, 'PostToolUse', bash('t', COMPANION));
  w.codex(260, X3, 'SessionStart', { cwd: 'C:\\empty', surface: 'plugin' });
  const parents = log => {
    const state = createState();
    for (const e of log) apply(state, JSON.parse(JSON.stringify(e)));
    return { snap: snapshot(state, T0 + 3e5), runs: runList(state), of: [X1, X2, X3].map(x => state.nodes.get(`s:${x}`).parent) };
  };
  const now = parents(w.log);
  assert.deepEqual(now.of, [`s:${CLAUDE}`, `s:${CLAUDE}`, null]);
  assert.deepEqual(now.snap, w.snap(300));
  assert.deepEqual(now.runs, runList(w.state));
  assert.deepEqual(parents(w.log.map(({ codexCall, ...e }) => e)).of, ['s:B', null, null]);
});

// ---- surfaces and choices ----

test('entrypoints map to surfaces', () => {
  const pairs = { cli: 'cli', 'claude-desktop': 'desktop', 'claude-vscode': 'vscode', 'sdk-ts': 'sdk', sdk: 'sdk', 'my-JetBrains-ide': 'jetbrains', 'Something-Else-That-Is-Very-Long': 'something-else-that-is-v' };
  for (const [entrypoint, surface] of Object.entries(pairs)) assert.equal(claudeSurface(entrypoint), surface);
  for (const odd of [undefined, null, 7, {}, '']) assert.equal(claudeSurface(odd), '');
});

test('a surface reaches the agents already there and those that come later, but not other sessions', () => {
  const w = world();
  const place = (at, entrypoint) => w.push({ v: 1, ts: T0 + at * 1000, src: 'appfiles', ev: 'Surface', sid: CLAUDE, entrypoint });
  w.claude(0, 'UserPromptSubmit', { prompt: 'x' });
  w.claude(1, 'SubagentStart', { agent_id: 'a1', agent_type: 'Explore' });
  w.claude(1, 'PostToolUse', { tool_name: 'Workflow', tool_use_id: 't', tool_input: {}, tool_response: { runId: 'wf1', workflowName: 'w' } });
  w.push({ v: 1, ts: T0 + 1500, src: 'hook', ev: 'SessionStart', sid: 'kid' });
  w.push({ v: 1, ts: T0 + 1600, src: 'appfiles', ev: 'Link', sid: 'kid', parentSid: CLAUDE });
  place(2, 'cli');
  w.claude(3, 'SubagentStart', { agent_id: 'a2', agent_type: 'Explore' });
  place(4, 'claude-desktop'); // resumed in the app
  w.claude(5, 'SubagentStart', { agent_id: 'a3', agent_type: 'Explore' });
  const surfaces = Object.fromEntries(w.snap().nodes.map(n => [n.id, n.surface]));
  assert.deepEqual(surfaces, { [`s:${CLAUDE}`]: 'desktop', 'a:a1': 'cli', 'w:wf1': 'cli', 's:kid': '', 'a:a2': 'cli', 'a:a3': 'desktop' });
  apply(w.state, { ts: T0 + 6000, ev: 'Surface', sid: 'nobody', surface: 'cli' });
  assert.equal(w.node('nobody'), undefined);
});

test('Config changes the choices and makes no node', () => {
  const w = world();
  assert.deepEqual(w.state.config, { codex: false, onboarded: false });
  w.push({ v: 1, ts: T0, src: 'server', ev: 'Config', codex: true });
  w.push({ v: 1, ts: T0, src: 'server', ev: 'Config', onboarded: true, codex: 'yes', other: true });
  assert.deepEqual(w.state.config, { codex: true, onboarded: true });
  assert.equal(w.state.nodes.size, 0);
});

test('Esc ends a Claude turn: Interrupt makes the session idle, waiting or not', () => {
  const w = world();
  w.claude(0, 'UserPromptSubmit', { prompt: 'x' });
  w.claude(1, 'PermissionRequest', bash('t', 'ls'));
  w.claude(2, 'Interrupt', { source: 'user', reason: 'permission_denied' });
  assert.deepEqual([w.node(CLAUDE).status, w.node(CLAUDE).tool], ['idle', null]);
  assert.equal(nodeDetail(w.state, `s:${CLAUDE}`).events[0].text, 'permission_denied');
});

// Runs the lookup over made-up session files and gives what it reported.
async function lookedUp(rows, env = {}) {
  const claude = temp();
  fs.mkdirSync(path.join(claude, 'sessions'));
  rows.forEach((row, i) => fs.writeFileSync(path.join(claude, 'sessions', `${1000 + i}.json`), JSON.stringify(row)));
  const w = world();
  w.claude(0, 'UserPromptSubmit', { prompt: 'x' });
  const got = [];
  const emit = e => { got.push(e); apply(w.state, { v: 1, ts: T0 + 1000, ...e }); };
  const lookup = createAppLookup(w.state, emit, { env: { CLAUDE_CONFIG_DIR: claude, CCDASH_APP_SESSIONS: temp(), ...env }, delays: [0, 40, 80] });
  lookup(CLAUDE);
  await new Promise(resolve => setTimeout(resolve, 300));
  return { got, node: w.node(CLAUDE) };
}

test('the surface is read from Claude Code\'s session file and reported once', async () => {
  const row = { pid: 1, sessionId: CLAUDE, entrypoint: 'claude-vscode', kind: 'interactive' };
  const { got, node } = await lookedUp([{ sessionId: 'other', entrypoint: 'cli' }, row]);
  assert.deepEqual(got, [{ src: 'appfiles', ev: 'Surface', sid: CLAUDE, surface: 'vscode', entrypoint: 'claude-vscode' }]);
  assert.equal(node.surface, 'vscode');
  // the newest start wins when a session was resumed elsewhere
  assert.equal((await lookedUp([{ ...row, startedAt: 2000, entrypoint: 'claude-desktop' }, { ...row, startedAt: 1000 }])).node.surface, 'desktop');
  assert.deepEqual((await lookedUp([row], { CCDASH_NO_APPFILES: '1' })).got, []);
  assert.deepEqual((await lookedUp([{ ...row, entrypoint: { a: 1 } }, null, 7])).got, []);
});

// ---- the moment of approval, from the transcript (SCHEMA.md 9.2) ----

// A made-up Claude Code folder with one session, and the watcher on it. Times are seconds after a minute ago.
function watching({ outside = false } = {}) {
  const claude = temp();
  const project = path.join(outside ? temp() : claude, 'projects', 'made-up');
  fs.mkdirSync(project, { recursive: true });
  const tpath = path.join(project, `${CLAUDE}.jsonl`);
  const state = createState();
  const got = [];
  const t0 = Date.now() - 60_000;
  const emit = e => { got.push(e); apply(state, { v: 1, ts: Date.now(), ...e }); };
  const watcher = createStartWatcher(state, emit, { env: { CLAUDE_CONFIG_DIR: claude } });
  const hook = (s, ev, extra = {}) => apply(state, normalize({ hook_event_name: ev, session_id: CLAUDE, transcript_path: tpath, ...extra }, t0 + s * 1000));
  return {
    state, got, t0, tpath, project, hook, check: () => watcher.check(),
    ask: (s, id, extra = {}) => {
      hook(s, 'PreToolUse', { ...bash(id, 'rm -r build'), ...extra });
      hook(s, 'PermissionRequest', { ...bash(id, 'rm -r build'), ...extra });
    },
    line: (s, id, more = {}) => `${JSON.stringify({
      type: 'call-started', sessionId: CLAUDE, timestamp: new Date(t0 + s * 1000).toISOString(), toolUseId: id, name: 'Bash',
      input: { command: 'PRIVATE-INPUT' }, cwd: 'PRIVATE-CWD', ...more,
    })}\n`,
    write: (text, file = tpath) => fs.appendFileSync(file, text),
  };
}

test('a call-started line for the tool a node waits about becomes one ToolStart, with the id and the time only', async () => {
  const w = watching();
  w.write(w.line(0, 'earlier'));
  await w.check(); // nothing waits
  w.ask(1, 't1');
  await w.check();
  // the id in other records, another call's start, and a line that is not JSON
  w.write(`${JSON.stringify({ type: 'assistant', toolUseId: 't1', timestamp: new Date(w.t0 + 2000).toISOString() })}\n`);
  w.write(w.line(3, 't10') + 'call-started t1 {not json\n');
  await w.check();
  assert.deepEqual([w.got, w.state.nodes.get(`s:${CLAUDE}`).status], [[], 'waiting']);
  w.write(w.line(5, 't1') + w.line(9, 't1'));
  await w.check();
  await w.check();
  assert.deepEqual(w.got, [{ src: 'transcript', ev: 'ToolStart', node: `s:${CLAUDE}`, tool: { id: 't1', name: 'Bash' }, at: w.t0 + 5000 }]);
  assert.ok(!('sid' in w.got[0]) && !('aid' in w.got[0]), '0.2.0 ignores it');
  assert.equal(w.state.nodes.get(`s:${CLAUDE}`).status, 'working');
  assert.doesNotMatch(JSON.stringify([w.got, w.state.waits, nodeDetail(w.state, `s:${CLAUDE}`)]), /PRIVATE/);
  // the next prompt of the same session is watched in its turn
  w.ask(10, 't2');
  await w.check();
  w.write(w.line(12, 't2'));
  await w.check();
  assert.deepEqual(w.got.map(e => [e.tool.id, e.at - w.t0]), [['t1', 5000], ['t2', 12_000]]);
});

test('only whole lines written since the wait began are taken, from the end of the file', async () => {
  const w = watching();
  const filler = size => `${JSON.stringify({ type: 'user', text: 'x'.repeat(size) })}\n`;
  const ids = () => w.got.map(e => e.tool.id);
  // a dialog that opened while its tool was already running: that start is no answer to it
  w.write(w.line(5, 'mcp'));
  w.ask(10, 'mcp');
  await w.check();
  assert.deepEqual(ids(), []);
  w.hook(11, 'PostToolUse', bash('mcp', 'rm -r build'));
  // half a line
  w.ask(20, 'half');
  const text = w.line(21, 'half');
  w.write(text.slice(0, -20));
  await w.check();
  w.write(text.slice(-20, -1));
  await w.check();
  assert.deepEqual(ids(), [], 'not until the line is complete');
  w.write('\n');
  await w.check();
  assert.deepEqual(ids(), ['half']);
  // a long unrelated line after it
  w.ask(30, 'near');
  w.write(w.line(31, 'near') + filler(200_000));
  await w.check();
  assert.deepEqual(ids(), ['half', 'near']);
  // one that pushes it out of the last 256 KB: not found, and a later line still is
  w.ask(40, 'far');
  w.write(w.line(41, 'far') + filler(300_000));
  await w.check();
  assert.deepEqual(ids(), ['half', 'near']);
  w.write(w.line(42, 'far'));
  await w.check();
  assert.deepEqual(ids(), ['half', 'near', 'far']);
  // a time that is none, and one that is still to come
  w.ask(50, 'odd');
  w.write(w.line(0, 'odd', { timestamp: 'soon' }) + w.line(0, 'odd', { timestamp: 7 }));
  await w.check();
  assert.equal(w.got.length, 3);
  const asked = Date.now();
  w.write(w.line(3600, 'odd'));
  await w.check();
  assert.ok(w.got.at(-1).at >= asked && w.got.at(-1).at <= Date.now(), 'never later than now');
});

test('a subagent\'s own transcript is read, and no file outside the folder, of Codex or after the wait', async () => {
  const w = watching();
  const kid = { agent_id: 'a1', agent_type: 'Explore' };
  w.hook(1, 'UserPromptSubmit', { prompt: 'x' });
  w.hook(1, 'SubagentStart', kid);
  w.ask(2, 'k1', kid);
  w.write(w.line(3, 'k1')); // in the session's file, where it is not looked for
  await w.check();
  assert.deepEqual(w.got, []);
  const own = path.join(w.project, CLAUDE, 'subagents', 'agent-a1.jsonl');
  fs.mkdirSync(path.dirname(own), { recursive: true });
  w.write(w.line(4, 'k1'), own);
  await w.check();
  assert.deepEqual(w.got.map(e => [e.node, e.at - w.t0]), [['a:a1', 4000]]);

  // answered or refused before the line was looked at
  w.ask(10, 'gone');
  w.write(w.line(11, 'gone'));
  w.hook(12, 'PermissionDenied', bash('gone', 'rm -r build'));
  await w.check();
  assert.equal(w.got.length, 1);

  const away = watching({ outside: true });
  away.ask(1, 't1');
  away.write(away.line(2, 't1'));
  await away.check();
  assert.deepEqual([away.got, away.state.nodes.get(`s:${CLAUDE}`).status], [[], 'waiting']);

  const codex = watching();
  apply(codex.state, normalize({ _app: 'codex', hook_event_name: 'PermissionRequest', session_id: X1, tool_name: 'Bash' }, codex.t0));
  apply(codex.state, { v: 1, ts: codex.t0 + 1, src: 'codex', app: 'codex', ev: 'PreToolUse', sid: X1, ...shell('c1') });
  Object.assign(codex.state.nodes.get(`s:${X1}`), { tpath: codex.tpath });
  codex.write(codex.line(2, 'c1'));
  await codex.check();
  assert.deepEqual([codex.got, codex.state.nodes.get(`s:${X1}`).status], [[], 'waiting']);
});

// ---- Codex hooks -> log events ----

test('a Codex hook becomes a Codex log event that names the thread, not the shared session', () => {
  const file = `C:\\u\\.codex\\sessions\\2026\\12\\25\\rollout-2026-12-25T10-00-00-${X2}.jsonl`;
  const e = normalize({
    _app: 'codex', hook_event_name: 'PermissionRequest', session_id: X1, transcript_path: file, cwd: 'C:\\demo', model: 'gpt-x',
    tool_name: 'Bash', tool_input: { command: 'deploy --token abc123', description: 'private' }, prompt: 'private', last_assistant_message: 'private',
  }, T0);
  assert.deepEqual(e, {
    v: 1, ts: T0, src: 'hook', app: 'codex', ev: 'PermissionRequest', sid: X2, cwd: 'C:\\demo', model: 'gpt-x',
    tool: { name: 'Shell', summary: 'deploy --token [redacted]' },
  });
  const sid = transcript_path => normalize({ _app: 'codex', hook_event_name: 'Stop', session_id: X1, transcript_path }, 1).sid;
  assert.deepEqual([null, undefined, 7, 'notes.jsonl', `/x/rollout-1-${X3}.jsonl`].map(sid), [X1, X1, X1, X1, X3]);
  assert.equal(normalize({ _app: 'codex', hook_event_name: 'Stop' }, 1), null);
  assert.equal(normalize({ hook_event_name: 'Stop', session_id: 's' }, 1).app, undefined, 'a Claude event is as it was');
});

test('Codex tools are stored under steady names, with one known field or nothing', () => {
  const patch = '*** Begin Patch\n*** Update File: src/a.js\n@@\n-private\n+private\n*** Add File: src/b.js\n*** End Patch';
  for (const [name, input, expected] of [
    ['exec_command', { cmd: 'ls -la' }, ['Shell', 'ls -la']],
    ['shell', { command: ['bash', '-lc', 'npm test'] }, ['Shell', 'bash -lc npm test']],
    ['local_shell', 'pwd', ['Shell', 'pwd']],
    ['apply_patch', { command: patch }, ['Patch', 'src/a.js, src/b.js']],
    ['apply_patch', patch, ['Patch', 'src/a.js, src/b.js']],
    ['apply_patch', { changes: { 'x.js': { type: 'add' } } }, ['Patch', 'x.js']],
    ['mcp__mail__send', { body: 'private' }, ['mcp__mail__send', '']],
    ['view_image', { path: 'private.png' }, ['view_image', '']],
    ['shell', null, ['Shell', '']], ['shell', { command: { a: 1 } }, ['Shell', '']], ['apply_patch', 7, ['Patch', '']],
  ]) {
    const tool = codexTool(name, input);
    assert.deepEqual([tool.name, tool.summary], expected);
  }
});

test('no Codex file is opened for tokens or for a transcript path', async () => {
  const w = world();
  w.codex(0, X1, 'TurnStart');
  w.node(X1).tpath = path.join(temp(), 'x.jsonl');
  const got = [];
  const scanner = createTokenScanner(w.state, e => got.push(e), { CLAUDE_CONFIG_DIR: temp() });
  scanner.scanActive(T0);
  await scanner.idle();
  assert.deepEqual(got, []);
  assert.equal(await transcriptPath(w.state, w.node(X1)), '');
});

// ---- the server ----

async function serve(t, { before = '', env = {}, data = temp(), node = [] } = {}) {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  const home = temp();
  const logFile = path.join(data, 'events.jsonl');
  if (before || !fs.existsSync(logFile)) fs.writeFileSync(logFile, before);
  const server = spawn(process.execPath, [...node, path.join(root, 'server.mjs')], {
    env: {
      ...process.env, HOME: home, USERPROFILE: home, CCDASH_DATA: data, CCDASH_PORT: String(port), CCDASH_NO_APPFILES: '1', CCDASH_CODEX: '0',
      CLAUDE_CONFIG_DIR: path.join(home, 'claude'), CODEX_HOME: path.join(home, 'codex'), CCDASH_SETTINGS: path.join(home, 'settings.json'), ...env,
    },
  });
  let output = '';
  server.stderr.on('data', d => { output += d; });
  t.after(async () => { if (server.exitCode === null && server.signalCode === null) { server.kill(); await once(server, 'close'); } });
  await new Promise((resolve, reject) => {
    const limit = setTimeout(() => reject(new Error(`no start: ${output}`)), 15_000);
    server.stdout.on('data', d => { if (String(d).includes('data folder:')) { clearTimeout(limit); resolve(); } });
  });
  const url = `http://127.0.0.1:${port}`;
  const get = async p => {
    const response = await fetch(url + p, { signal: AbortSignal.timeout(5000) });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  const stop = async () => { server.kill(); await once(server, 'close'); };
  const events = () => fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  const post = payload => fetch(`${url}/hook`, { method: 'POST', body: JSON.stringify(payload) });
  return { port, url, get, data, stop, events, post, log: () => fs.readFileSync(logFile, 'utf8'), errors: () => output };
}

const ask = (port, target, headers) => new Promise((resolve, reject) => {
  request({ host: '127.0.0.1', port, path: target, headers }, res => { res.resume(); resolve(res.statusCode); }).on('error', reject).end();
});

test('sample=1 answers every endpoint from the sample, and the real log is not touched', async t => {
  const own = normalize({ hook_event_name: 'UserPromptSubmit', session_id: 'mine', prompt: 'my own work' }, Date.now() - 1000);
  const s = await serve(t, { before: `${JSON.stringify(own)}\n` });
  const before = s.log();
  const asked = Date.now();
  const { body: state } = await s.get('/api/state?sample=1');
  assert.ok(state.nodes.length > 8);
  assert.ok(!state.nodes.some(n => n.sid === 'mine'));
  const count = (key, value) => state.nodes.filter(n => n[key] === value).length;
  assert.deepEqual([count('status', 'waiting'), count('status', 'failed'), count('kind', 'workflow')], [1, 1, 1]);
  assert.deepEqual([...new Set(state.nodes.map(n => n.surface))].sort(), ['cli', 'plugin']);
  const called = state.nodes.find(n => n.app === 'codex' && n.link === 'inferred');
  assert.equal(state.nodes.find(n => n.id === called.parent).app, 'claude');
  assert.equal(state.nodes.find(n => n.parent === called.id).kind, 'subagent');
  const last = Math.max(...state.nodes.map(n => n.lastEventAt));
  assert.ok(Math.abs(asked - last - 20_000) < 5000, `its last event was ${asked - last} ms ago`);

  const { body: runs } = await s.get('/api/runs?sample=1');
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].apps, ['claude', 'codex']);
  const id = encodeURIComponent(runs[0].id);
  const tree = await s.get(`/api/run?id=${id}&sample=1`);
  assert.equal(tree.body.nodes.length, runs[0].nodes);
  const { body: played } = await s.get(`/api/run/events?sample=1&id=${id}`);
  assert.ok(played.events.some(e => e.tool === 'Shell') && played.events.some(e => e.type === 'tokens' && e.node === called.id));
  assert.deepEqual(played.events.map(e => e.ts), played.events.map(e => e.ts).sort((a, b) => a - b));
  // the sample moves with the clock, and its run's id with it: an id from a minute ago still works
  const old = encodeURIComponent(runs[0].id.replace(/\d+$/, n => String(n - 60_000)));
  assert.equal((await s.get(`/api/run?id=${old}&sample=1`)).status, 200);
  const detail = await s.get(`/api/node?id=${encodeURIComponent(called.id)}&sample=1`);
  assert.equal(detail.body.transcript, '');
  assert.ok(detail.body.events.length > 5);
  for (const missing of ['/api/node?sample=1&id=s:mine', '/api/node?sample=1', '/api/run?sample=1&id=r:x:1', '/api/run?sample=1', '/api/nothing?sample=1']) {
    assert.equal((await s.get(missing)).status, 404, missing);
  }

  const stop = new AbortController();
  const stream = await fetch(`${s.url}/api/stream?sample=1`, { signal: stop.signal });
  const first = new TextDecoder().decode((await stream.body.getReader().read()).value);
  stop.abort();
  assert.match(first, /^event: state\ndata: \{/);
  assert.ok(first.includes(called.id) && !first.includes('my own work'));

  assert.deepEqual((await s.get('/api/state')).body.nodes.map(n => n.sid), ['mine'], 'the real tree is as it was');
  assert.deepEqual((await s.get('/api/state?sample=0')).body.nodes.map(n => n.sid), ['mine']);
  // the wait clock: the made-up figures of scripts/make-sample.mjs, a little older by now
  const { body: stats } = await s.get('/api/stats?sample=1');
  assert.deepEqual([stats.sample, stats.today.wait.count, stats.today.wait.open, stats.today.down], [true, 3, true, { ms: 0, count: 0, beforeMs: 0 }]);
  assert.equal(stats.today.wait.ms, stats.today.wait.longestMs + 32_000);
  assert.ok(stats.today.wait.longestMs >= 110_000 && stats.today.wait.longestMs < 190_000, `${stats.today.wait.longestMs}`);
  const { body: receipt } = await s.get('/api/waits?sample=1');
  assert.deepEqual([receipt.scope, receipt.items.map(i => i.type)], ['today', ['wait', 'wait', 'wait']]);
  for (const query of [`run=${id}`, `run=${old}`, `root=${encodeURIComponent(state.nodes.find(n => !n.parent && n.app === 'claude').id)}`]) {
    assert.equal((await s.get(`/api/waits?sample=1&${query}`)).body.wait.count, 3, query);
  }
  for (const missing of ['/api/waits?sample=1&run=r:x:1', '/api/waits?sample=1&root=s:mine', '/api/waits?sample=1&run=', '/api/waits?run=r:x:1', '/api/waits?root=nobody']) {
    const answer = await s.get(missing);
    assert.deepEqual([answer.status, answer.body], [404, {}], missing);
  }

  assert.equal(s.log(), before);
  assert.equal(s.errors(), '');
});

test('the heartbeat file lets the next start say when the last run ended', async t => {
  const first = await serve(t);
  const alive = () => Number(fs.readFileSync(path.join(first.data, 'alive'), 'utf8'));
  const [started] = first.events();
  assert.ok(started.ev === 'ServerStart' && !('alive' in started), 'no file yet: nothing to say');
  assert.ok(alive() >= started.ts && alive() <= Date.now());
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(first.data, 'alive')).mode & 0o777, 0o600);
  await first.post({ hook_event_name: 'SubagentStart', session_id: 'mine', agent_id: 'a1', agent_type: 'Explore' }); // a run
  await first.post({ hook_event_name: 'PermissionRequest', session_id: 'mine', tool_name: 'Bash', tool_input: { command: 'ls' } });
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.ok(!JSON.stringify((await first.get('/api/state')).body).includes('waitCut'));
  const open = (await first.get('/api/stats')).body.today.wait;
  assert.deepEqual([open.count, open.open], [1, true]);
  await first.stop();
  const left = alive();
  await new Promise(resolve => setTimeout(resolve, 1200));

  const second = await serve(t, { data: first.data });
  const restarted = second.events().findLast(e => e.ev === 'ServerStart');
  assert.equal(restarted.alive, left);
  assert.ok(alive() >= restarted.ts);
  const { body: list } = await second.get('/api/waits?scope=today');
  const down = list.items.findLast(i => i.type === 'down');
  assert.deepEqual([down.why, down.to], ['stopped', restarted.ts]);
  assert.ok(down.ms >= 1000 && down.ms < restarted.ts - second.events()[1].ts + 1);
  const wait = list.items.find(i => i.type === 'wait');
  assert.deepEqual([wait.cut, wait.open, wait.end], [true, false, { ev: 'Down', why: 'stopped' }]);
  // the tree still says waiting, and says that nobody is counting: in every place that sends a node
  const marked = nodes => nodes.map(n => [n.id, n.status, n.waitCut]).sort();
  const expected = [['a:a1', 'working', undefined], ['s:mine', 'waiting', true]];
  const { body: state } = await second.get('/api/state');
  assert.deepEqual(marked(state.nodes), expected);
  assert.deepEqual(marked((await second.get(`/api/run?id=${encodeURIComponent(state.runs[0].id)}`)).body.nodes), expected);
  assert.equal((await second.get('/api/node?id=s:mine')).body.node.waitCut, true);
  const stop = new AbortController();
  const stream = await fetch(`${second.url}/api/stream`, { signal: stop.signal });
  const sent = new TextDecoder().decode((await stream.body.getReader().read()).value);
  stop.abort();
  assert.deepEqual(marked(JSON.parse(sent.slice(sent.indexOf('{'))).nodes), expected);
  await second.stop();

  // a file that says nothing is no error
  for (const text of ['', 'soon', '9999999999999']) {
    fs.writeFileSync(path.join(first.data, 'alive'), text);
    const next = await serve(t, { data: first.data });
    assert.ok(!('alive' in next.events().findLast(e => e.ev === 'ServerStart')), JSON.stringify(text));
    assert.equal(next.errors(), '');
    await next.stop();
  }
});

test('the server turns the light off when the transcript shows that the approved tool began', async t => {
  const claude = temp();
  const tpath = path.join(claude, 'projects', 'made-up', 'mine.jsonl');
  fs.mkdirSync(path.dirname(tpath), { recursive: true });
  fs.writeFileSync(tpath, '');
  const s = await serve(t, { env: { CLAUDE_CONFIG_DIR: claude } });
  const call = { session_id: 'mine', transcript_path: tpath, tool_name: 'Bash', tool_input: { command: 'make all' } };
  await s.post({ ...call, hook_event_name: 'PreToolUse', tool_use_id: 't1' });
  await s.post({ ...call, hook_event_name: 'PermissionRequest' });
  const status = async () => (await s.get('/api/state')).body.nodes[0].status;
  await new Promise(resolve => setTimeout(resolve, 1200));
  assert.equal(await status(), 'waiting');
  const began = Date.now();
  fs.appendFileSync(tpath, `${JSON.stringify({ type: 'call-started', timestamp: new Date(began).toISOString(), toolUseId: 't1', input: { command: 'PRIVATE' } })}\n`);
  for (let i = 0; i < 40 && await status() === 'waiting'; i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(await status(), 'working');
  const { body: list } = await s.get('/api/waits');
  const wait = list.items.find(i => i.type === 'wait');
  assert.deepEqual([wait.to, wait.open, wait.end], [began, false, { ev: 'ToolStart', tool: 'Bash', text: 'Bash began to run' }]);
  assert.equal((await s.get('/api/stats')).body.today.wait.open, false);
  assert.equal((await s.get('/api/node?id=s:mine')).body.events[0].text, 'Bash began to run');
  await new Promise(resolve => setTimeout(resolve, 1200));
  assert.equal(s.events().filter(e => e.ev === 'ToolStart').length, 1);
  assert.doesNotMatch(s.log(), /PRIVATE/);
  assert.equal(s.errors(), '');
});

// The clock of the server alone is moved two minutes on, as after a sleep, a moment after it starts.
test('a server that finds it has not run for over a minute logs a Gap before anything else', async t => {
  const jump = 'const real = Date.now; let slept = 0; Date.now = () => real() + slept; setTimeout(() => { slept = 120_000; }, 1500);';
  const s = await serve(t, { node: ['--import', `data:text/javascript,${encodeURIComponent(jump)}`] });
  await s.post({ hook_event_name: 'PermissionRequest', session_id: 'mine', tool_name: 'Bash', tool_input: { command: 'ls' } });
  await new Promise(resolve => setTimeout(resolve, 2000));
  await s.post({ hook_event_name: 'UserPromptSubmit', session_id: 'other', prompt: 'back again' });
  await new Promise(resolve => setTimeout(resolve, 200));
  const events = s.events();
  assert.deepEqual(events.map(e => e.ev), ['ServerStart', 'PermissionRequest', 'Gap', 'UserPromptSubmit']);
  const gap = events[2];
  assert.deepEqual([gap.src, gap.sid, gap.from >= events[1].ts, gap.ts - gap.from > 120_000], ['server', undefined, true, true]);
  assert.ok(events[3].ts >= gap.ts, 'the log does not run backwards');
  const { body: list } = await s.get('/api/waits');
  const wait = list.items.find(i => i.type === 'wait');
  assert.deepEqual([wait.cut, wait.end], [true, { ev: 'Down', why: 'asleep' }]);
  assert.ok(wait.ms < 5000 && list.items.some(i => i.type === 'down' && i.why === 'asleep'));
});

test('the server takes a Codex hook, and answers a foreign Host with 403 everywhere', async t => {
  const s = await serve(t);
  const payload = { _app: 'codex', hook_event_name: 'PermissionRequest', session_id: X1, tool_name: 'Bash', tool_input: { command: 'ls' } };
  const post = body => fetch(`${s.url}/hook`, { method: 'POST', body: JSON.stringify(body) });
  assert.equal((await post(payload)).status, 200);
  assert.equal((await post({ ...payload, hook_event_name: 'SessionStart', session_id: X2 })).status, 200);
  for (const odd of [{ _app: 'codex' }, { _app: 'codex', hook_event_name: 5, session_id: {} }, { ...payload, tool_input: [1, null], transcript_path: {} }, { ...payload, _app: { a: 1 } }]) {
    assert.equal((await post(odd)).status, 200);
  }
  await new Promise(resolve => setTimeout(resolve, 150));
  const { nodes } = (await s.get('/api/state')).body;
  assert.deepEqual(nodes.map(n => [n.sid, n.app, n.status]), [[X1, 'codex', 'waiting']]);
  for (const target of ['/', '/api/state', '/api/state?sample=1', '/api/stream?sample=1', '/api/run/events?sample=1&id=x', '/api/setup', '/tour.js', '/onboarding.js']) {
    assert.equal(await ask(s.port, target, { Host: 'evil.example' }), 403, target);
  }
  assert.equal(await ask(s.port, '/api/state?sample=1', { Host: `localhost:${s.port}` }), 200);
  assert.doesNotMatch(s.errors(), /survived|could not apply/);
});

test('a choice kept in the log is put right by config.json at start', async t => {
  const s = await serve(t, { before: `${JSON.stringify({ v: 1, ts: Date.now() - 1000, src: 'server', ev: 'Config', codex: true, onboarded: true })}\n` });
  const events = s.log().trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(events.map(e => e.ev), ['Config', 'ServerStart', 'Config']);
  assert.deepEqual([events[2].codex, events[2].onboarded], [false, false]);
});

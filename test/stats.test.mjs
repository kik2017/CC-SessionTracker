// The wait clock's two feeds (SCHEMA.md 9.3), on made-up events, the made-up 0.3 log and the sample run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { normalize } from '../lib/normalize.mjs';
import { CODEX_WAITS, counted, length, merge, periodStats, waitList } from '../lib/stats.mjs';
import { apply, createState, nodeDetail, runList, runTree, snapshot } from '../lib/tree.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
const replay = events => {
  const state = createState();
  for (const e of events) apply(state, e);
  return state;
};

const fixture = read('test', 'fixtures', 'log-0.3.jsonl');
const sample = read('sample', 'events.jsonl');
const PLANNER = 's:7e57a000-0000-4000-8000-00000000000a';

// Local midnight, so that "today" is the same figure in every time zone.
const DAY = new Date(2026, 11, 24).getTime();

function world(base = DAY) {
  const state = createState();
  const at = s => base + s * 1000;
  const push = e => { apply(state, e); return e; };
  const call = id => ({ tool_name: 'Bash', tool_use_id: id, tool_input: { command: id } });
  const hook = (s, sid, ev, extra = {}) => push(normalize({ hook_event_name: ev, session_id: sid, ...extra }, at(s)));
  return {
    state, at, push, hook,
    server: (s, ev, extra = {}) => push({ v: 1, ts: at(s), src: 'server', ev, ...extra }),
    ask: (s, sid, extra = {}) => hook(s, sid, 'PermissionRequest', { ...call(`ask-${sid}`), ...extra }),
    done: (s, sid, extra = {}) => hook(s, sid, 'PostToolUse', { ...call(`ask-${sid}`), ...extra }),
    codexAsk: (s, sid) => push(normalize({ _app: 'codex', hook_event_name: 'PermissionRequest', session_id: sid, tool_name: 'Bash' }, at(s))),
    codexStop: (s, sid) => push(normalize({ _app: 'codex', hook_event_name: 'Stop', session_id: sid }, at(s))),
    list: (s, options = {}) => waitList(state, { now: at(s), ...options }),
    today: (s, options = {}) => periodStats(state, { now: at(s), ...options }).today,
  };
}
const waitsOf = list => list.items.filter(i => i.type === 'wait');
const downsOf = list => list.items.filter(i => i.type === 'down');
const sum = list => list.reduce((total, w) => total + w.counted, 0);

test('the union helpers: overlapping and touching spans are one, and each adds only what is new', () => {
  const spans = [{ from: 0, to: 10 }, { from: 2, to: 5 }, { from: 8, to: 14 }, { from: 14, to: 15 }, { from: 20, to: 20 }, { from: 20, to: 30 }];
  assert.deepEqual(merge(spans), [{ from: 0, to: 15 }, { from: 20, to: 30 }]);
  assert.deepEqual(merge([...spans].reverse()), merge(spans), 'any order');
  assert.deepEqual(spans[0], { from: 0, to: 10 }, 'the spans given are left as they are');
  assert.equal(length(merge(spans)), 25);
  assert.deepEqual(counted(spans), [10, 0, 4, 1, 0, 10]);
  assert.equal(counted(spans).reduce((a, b) => a + b), length(merge(spans)));
  assert.deepEqual([merge([]), length([]), counted([])], [[], 0, []]);
});

test('two nodes waiting together are counted once, and an open wait counts up to now', () => {
  const w = world();
  w.server(0, 'ServerStart');
  w.hook(1, 'a', 'UserPromptSubmit', { prompt: 'plan' });
  w.ask(10, 'a');
  w.ask(40, 'b');
  w.done(70, 'a');
  w.done(100, 'b');
  w.ask(200, 'a');
  const today = w.today(260);
  assert.deepEqual(today, {
    from: DAY, to: w.at(260),
    wait: { ms: 150_000, count: 3, longestMs: 60_000, open: true, openSince: w.at(200) },
    down: { ms: 0, count: 0, beforeMs: 0 },
  });
  const list = w.list(260);
  assert.deepEqual(waitsOf(list).map(i => [i.name, i.ms, i.counted, i.open, i.to]), [
    ['plan', 60_000, 60_000, false, w.at(70)],
    ['session b', 60_000, 30_000, false, w.at(100)],
    ['plan', 60_000, 60_000, true, null],
  ]);
  assert.equal(sum(waitsOf(list)), list.wait.ms);
  assert.deepEqual([list.scope, list.truncated, list.sample, list.now], ['today', false, false, w.at(260)]);
  // the stretch that reaches now began with the earlier wait when two run into each other
  w.ask(250, 'b');
  w.done(255, 'a');
  assert.deepEqual([w.today(260).wait.openSince, w.today(260).wait.ms], [w.at(200), 150_000]);
  // one that has just begun is there, without a length yet
  w.done(261, 'b');
  w.ask(270, 'a');
  assert.deepEqual(w.today(270).wait, { ms: 151_000, count: 5, longestMs: 60_000, open: true, openSince: w.at(270) });
});

test('a wait carries the two events as a node\'s event list shows them', () => {
  const w = world();
  w.server(0, 'ServerStart');
  w.hook(1, 'a', 'SessionStart', { source: 'startup' });
  w.hook(2, 'a', 'Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission' });
  w.hook(3, 'a', 'UserPromptSubmit', { prompt: 'go on' });
  const [wait] = waitsOf(w.list(10));
  assert.deepEqual(wait.start, { ev: 'Notification', text: 'Claude needs your permission' });
  assert.deepEqual(wait.end, { ev: 'UserPromptSubmit', text: 'go on' });
  assert.ok(!('tool' in wait.start) && !('root' in wait), 'no tool, and a root has no root');
  assert.deepEqual([wait.node, wait.app, wait.kind, wait.cut, wait.open], ['s:a', 'claude', 'session', false, false]);
});

test('the run time of an approved command is not waiting', () => {
  const w = world();
  w.server(0, 'ServerStart');
  // the prompt is open for 20 s, then the command runs for ten minutes
  w.ask(10, 'a');
  w.done(630, 'a', { duration_ms: 600_000 });
  assert.deepEqual(w.today(700).wait, { ms: 20_000, count: 1, longestMs: 20_000, open: false, openSince: null });
  // while an approved command runs the figure can be ahead; its report sets it back
  w.ask(700, 'a');
  assert.deepEqual([w.today(760).wait.ms, w.today(760).wait.open], [80_000, true]);
  w.done(800, 'a', { duration_ms: 90_000 });
  assert.equal(w.today(800).wait.ms, 30_000);
  // a run longer than the whole stay leaves a wait of no length, which is still listed
  w.ask(900, 'b');
  w.done(910, 'b', { duration_ms: 60_000 });
  const list = w.list(1000);
  const none = waitsOf(list).at(-1);
  assert.deepEqual([none.node, none.from, none.to, none.ms, none.counted, none.open, none.end.ev], ['s:b', w.at(900), w.at(900), 0, 0, false, 'PostToolUse']);
  assert.deepEqual([list.wait.ms, list.wait.count, list.wait.longestMs], [30_000, 3, 20_000]);
  // a closing event that says nothing about a run ends the wait when it came
  w.ask(1100, 'a');
  w.done(1125, 'a');
  assert.deepEqual([w.today(1200).wait.ms, w.today(1200).wait.count], [55_000, 4]);
});

test('a wait and a downtime are cut to the scope', () => {
  const w = world();
  w.server(-7200, 'ServerStart');
  w.ask(-60, 'a');
  w.done(30, 'a');
  w.ask(-3600, 'b'); // the log's clock is not asked whether it runs backwards
  w.done(-3000, 'b');
  const list = w.list(100);
  assert.deepEqual(waitsOf(list).map(i => [i.node, i.from, i.to, i.ms]), [['s:a', DAY, w.at(30), 30_000]]);
  assert.deepEqual(list.wait, { ms: 30_000, count: 1, longestMs: 30_000, open: false, openSince: null });
  w.server(200, 'ServerStart', { alive: w.at(40) });
  assert.deepEqual(w.today(300).down, { ms: 160_000, count: 1, beforeMs: 0 });
  assert.deepEqual(w.today(300, { now: w.at(120) }).down, { ms: 80_000, count: 1, beforeMs: 0 });
});

test('downtime of all three kinds, and the time before the first record', () => {
  const w = world();
  w.server(3600, 'ServerStart'); // the first event: makes none
  w.hook(3700, 'a', 'UserPromptSubmit', { prompt: 'x' });
  w.server(3900, 'ServerStart'); // as 0.2 wrote it: from the event before it
  w.server(4500, 'ServerStart', { alive: w.at(4000) });
  w.server(6000, 'Gap', { from: w.at(5000) });
  const list = w.list(6010);
  assert.deepEqual(downsOf(list).map(d => [d.why, d.from - DAY, d.to - DAY, d.ms]), [
    ['before', 0, 3_600_000, 3_600_000],
    ['stopped', 3_700_000, 3_900_000, 200_000],
    ['stopped', 4_000_000, 4_500_000, 500_000],
    ['asleep', 5_000_000, 6_000_000, 1_000_000],
  ]);
  assert.deepEqual(list.down, { ms: 5_300_000, count: 4, beforeMs: 3_600_000 });
  assert.deepEqual(w.today(6010).down, list.down);
  // the sample is a day of its own, from its first event
  const own = w.today(6010, { sample: true });
  assert.deepEqual([own.from, own.down], [w.at(3600), { ms: 1_700_000, count: 3, beforeMs: 0 }]);
});

test('a downtime that begins where the record does is one stretch with it', () => {
  const w = world();
  w.server(100, 'ServerStart');
  w.server(200, 'ServerStart');
  const list = w.list(210);
  assert.deepEqual(downsOf(list).map(d => d.why), ['before', 'stopped']);
  assert.deepEqual(list.down, { ms: 200_000, count: 1, beforeMs: 100_000 });
});

test('beforeMs is the part of the day before the log had begun, apart from the downtime', () => {
  const day = (w, s) => [w.today(s).down, w.list(s).down];
  const both = down => [down, down];
  // an empty log: the dashboard has recorded nothing of the day
  assert.deepEqual(day(world(), 7200), both({ ms: 7_200_000, count: 1, beforeMs: 7_200_000 }));
  // a log that began yesterday: nothing of today is from before it
  const old = world();
  old.server(-3600, 'ServerStart');
  assert.deepEqual(day(old, 7200), both({ ms: 0, count: 0, beforeMs: 0 }));
  old.server(100, 'ServerStart', { alive: old.at(40) });
  assert.deepEqual(day(old, 7200), both({ ms: 60_000, count: 1, beforeMs: 0 }));
  // one that began an hour ago, and was stopped for a minute since
  const fresh = world();
  fresh.server(3600, 'ServerStart');
  assert.deepEqual(day(fresh, 7200), both({ ms: 3_600_000, count: 1, beforeMs: 3_600_000 }));
  fresh.server(4000, 'ServerStart', { alive: fresh.at(3940) });
  assert.deepEqual(day(fresh, 7200), both({ ms: 3_660_000, count: 2, beforeMs: 3_600_000 }));
});

test('the sample never marks a wait as cut', () => {
  const state = createState();
  for (const e of sample) {
    apply(state, e);
    assert.ok(!snapshot(state, e.ts).nodes.some(n => 'waitCut' in n));
  }
  const [run] = runList(state);
  const nodes = [...runTree(state, run.id).nodes, ...[...state.nodes.keys()].map(id => nodeDetail(state, id).node)];
  assert.ok(nodes.some(n => n.status === 'waiting') && !nodes.some(n => 'waitCut' in n));
});

test('a wait cut by a downtime is not counted again, and the next question is a new wait', () => {
  const w = world();
  w.server(0, 'ServerStart');
  w.ask(10, 'a');
  w.server(500, 'ServerStart', { alive: w.at(40) });
  assert.equal(w.state.nodes.get('s:a').status, 'waiting', 'the tree is left as it was');
  let list = w.list(5000);
  assert.deepEqual(list.wait, { ms: 30_000, count: 1, longestMs: 30_000, open: false, openSince: null });
  assert.deepEqual(waitsOf(list)[0].end, { ev: 'Down', why: 'stopped' });
  assert.deepEqual([waitsOf(list)[0].cut, waitsOf(list)[0].to], [true, w.at(40)]);
  w.hook(600, 'a', 'Notification', { notification_type: 'permission_prompt' });
  assert.equal(w.list(5000).wait.count, 1, 'a reminder of the same prompt is no new wait');
  w.ask(700, 'a');
  list = w.list(760);
  assert.deepEqual(list.wait, { ms: 90_000, count: 2, longestMs: 60_000, open: true, openSince: w.at(700) });
  assert.equal(w.state.nodes.get('s:a').waitingSince, w.at(700), 'and the node\'s clock starts with it');
  w.done(800, 'a');
  assert.equal(w.list(900).wait.ms, 130_000);
});

test('whether Codex waits are counted is one switch, and it is off', () => {
  assert.equal(CODEX_WAITS, false);
  const w = world();
  w.server(0, 'ServerStart');
  w.ask(10, 'a');
  w.done(20, 'a');
  w.codexAsk(15, 'x');
  w.codexStop(45, 'x');
  w.codexAsk(50, 'y');
  assert.equal(w.state.nodes.get('s:y').status, 'waiting', 'the tree shows it either way');
  assert.deepEqual(w.today(60).wait, { ms: 10_000, count: 1, longestMs: 10_000, open: false, openSince: null });
  assert.deepEqual(waitsOf(w.list(60)).map(i => i.app), ['claude']);
  assert.deepEqual(w.today(60, { codexWaits: true }).wait, { ms: 45_000, count: 3, longestMs: 30_000, open: true, openSince: w.at(50) });
  assert.deepEqual(waitsOf(w.list(60, { codexWaits: true })).map(i => [i.app, i.counted]), [['claude', 10_000], ['codex', 25_000], ['codex', 10_000]]);
  assert.equal(w.list(60, { scope: 'root', id: 's:y' }).wait.count, 0);
  assert.equal(w.list(60, { scope: 'root', id: 's:y', codexWaits: true }).wait.count, 1);
});

test('the three scopes, over the made-up 0.3 log', () => {
  const state = replay(fixture);
  const T0 = fixture[0].ts;
  const now = fixture.at(-1).ts;
  const s = ms => (ms - T0) / 1000;
  const today = waitList(state, { now, sample: true });
  assert.deepEqual(today.wait, { ms: 367_000, count: 8, longestMs: 69_000, open: true, openSince: T0 + 2_801_000 });
  assert.deepEqual(today.down, { ms: 1_520_000, count: 3, beforeMs: 0 });
  assert.deepEqual(periodStats(state, { now, sample: true }).today, { from: T0, to: now, wait: today.wait, down: today.down });
  assert.deepEqual(today.items.map(i => [i.type, i.name ?? i.why, s(i.from), i.to === null ? null : s(i.to), i.counted, i.cut]), [
    ['wait', 'Seed catalogue', 21, 81, 60_000, false],
    ['wait', 'Check the sowing dates', 121, 181, 60_000, false],
    ['wait', 'Bakery order form', 151, 211, 30_000, false],
    ['down', 'stopped', 300, 600, undefined, undefined],
    ['wait', 'Bakery order form', 631, 700, 69_000, true],
    ['down', 'stopped', 700, 900, undefined, undefined],
    ['wait', 'Seed catalogue', 921, 980, 59_000, true],
    ['down', 'asleep', 980, 2000, undefined, undefined],
    ['wait', 'Bakery order form', 2150, 2170, 20_000, false], // its command then ran for ten minutes
    ['wait', 'Bakery order form', 2785, 2795, 10_000, false], // ended by the transcript, its command still running
    ['wait', 'Seed catalogue', 2801, null, 59_000, false],
  ]);
  const long = fixture.find(e => e.ev === 'PostToolUse' && e.tool.ms === 600_000);
  assert.equal(long.ts, T0 + 2_770_000);
  assert.deepEqual(waitsOf(today).at(-2).end, { ev: 'ToolStart', tool: 'Bash', text: 'Bash began to run' });
  assert.equal(sum(waitsOf(today)), today.wait.ms);
  assert.equal(waitsOf(today)[1].root, 'Seed catalogue');
  assert.deepEqual(waitsOf(today).filter(i => i.cut).map(i => i.end.why), ['stopped', 'asleep']);

  // with Codex: its wait from the approval hook at 231 to the command's end at 260 is one more
  const all = waitList(state, { now, sample: true, codexWaits: true });
  assert.deepEqual([all.wait.ms, all.wait.count], [396_000, 9]);
  assert.deepEqual(waitsOf(all)[3], {
    type: 'wait', node: 's:019a7e57-0000-7000-8000-00000000000c', name: 'Speed up the tile loader', app: 'codex', kind: 'session',
    from: T0 + 231_000, to: T0 + 260_000, ms: 29_000, counted: 29_000, open: false, cut: false,
    start: { ev: 'PermissionRequest', tool: 'Shell', text: 'Shell: npm run bench' },
    end: { ev: 'PostToolUse', tool: 'Shell', text: 'Shell: npm run bench' },
  });

  // a run: the planner and its agent, from the launch at 100.2 to the end of the turn at 300
  const [run] = runList(state);
  const ran = waitList(state, { scope: 'run', id: run.id, now });
  assert.deepEqual([ran.scope, s(ran.from), s(ran.to)], ['run', 100.2, 300]);
  assert.deepEqual(ran.wait, { ms: 60_000, count: 1, longestMs: 60_000, open: false, openSince: null });
  assert.deepEqual([waitsOf(ran).map(i => i.name), downsOf(ran)], [['Check the sowing dates'], []], 'the earlier wait is outside it, the later one too');

  // a tree: that session and what is under it now, since it started
  const tree = waitList(state, { scope: 'root', id: PLANNER, now });
  assert.deepEqual([tree.scope, s(tree.from), tree.to], ['root', 5, now]);
  assert.deepEqual([tree.wait.ms, tree.wait.count, tree.down.ms], [238_000, 4, 1_520_000]);
  const one = waitList(state, { scope: 'root', id: 'a:a7e5700000000001', now });
  assert.deepEqual([one.wait.ms, one.wait.count, waitsOf(one)[0].root], [60_000, 1, 'Seed catalogue']);

  for (const missing of [{ scope: 'run', id: 'r:none:1' }, { scope: 'run' }, { scope: 'root', id: 's:none' }, { scope: 'root' }, { scope: 'week' }]) {
    assert.equal(waitList(state, { now, ...missing }), null, JSON.stringify(missing));
  }
  assert.deepEqual(waitList(replay(fixture), { now, sample: true }), today, 'replaying again gives the same');
});

test('an open run goes on to now, and a wait in it is clipped to its start', () => {
  const w = world();
  w.server(0, 'ServerStart');
  w.ask(10, 'a');
  w.hook(30, 'a', 'SubagentStart', { agent_id: 'k', agent_type: 'Explore' });
  const [run] = runList(w.state);
  const list = w.list(90, { scope: 'run', id: run.id });
  assert.deepEqual([list.from, list.to, list.wait.ms, list.wait.open, list.wait.openSince], [w.at(30), w.at(90), 60_000, true, w.at(30)]);
});

test('a long list is cut to its latest 500 items, and the figures stay those of everything', () => {
  const w = world();
  w.server(0, 'ServerStart');
  for (let i = 0; i < 600; i++) {
    w.ask(10 + i * 3, 'a');
    w.done(11 + i * 3, 'a');
  }
  const list = w.list(4000);
  assert.deepEqual([list.items.length, list.truncated, list.wait.count, list.wait.ms], [500, true, 600, 600_000]);
  assert.equal(list.items[0].from, w.at(10 + 100 * 3));
  assert.equal(list.items.at(-1).from, w.at(10 + 599 * 3));
});

// The figures written by hand in scripts/make-sample.mjs.
test('the sample: 122 s of waiting in 3 waits at its last event, 142 s twenty seconds later', () => {
  const state = replay(sample);
  const [first, last] = [sample[0].ts, sample.at(-1).ts];
  assert.equal(last - first, 239_000);
  // the two answered waits end 4.2 s and 0.2 s before the reports that close them
  const reports = sample.filter(e => e.ev === 'PostToolUse' && /npm install idb-keyval|cp dev\.db/.test(e.tool?.summary));
  assert.deepEqual(reports.map(e => [(e.ts - first) / 1000, e.tool.ms]), [[120.2, 4200], [128.2, 200]]);
  const root = 's:5a11ad00-0000-4000-8000-000000000001';
  assert.deepEqual(periodStats(state, { now: last, sample: true }), {
    now: last, sample: true,
    today: {
      from: first, to: last,
      wait: { ms: 122_000, count: 3, longestMs: 90_000, open: true, openSince: first + 149_000 },
      down: { ms: 0, count: 0, beforeMs: 0 },
    },
  });
  const now = last + 20_000; // where the server puts it
  const list = waitList(state, { now, sample: true });
  assert.deepEqual(list.wait, { ms: 142_000, count: 3, longestMs: 110_000, open: true, openSince: first + 149_000 });
  assert.deepEqual(list.items.map(i => [i.name, i.root, i.app, (i.from - first) / 1000, i.ms, i.counted]), [
    ['Plumwick offline mode', undefined, 'claude', 96, 20_000, 20_000],
    ['Review the storage schema', 'Plumwick offline mode', 'claude', 108, 20_000, 12_000],
    ['Review the storage schema', 'Plumwick offline mode', 'claude', 149, 110_000, 110_000],
  ]);
  const [run] = runList(state);
  for (const scope of [{ scope: 'run', id: run.id }, { scope: 'root', id: root }]) {
    assert.deepEqual(waitList(state, { now, sample: true, ...scope }).wait, list.wait, scope.scope);
  }
  assert.equal(waitList(state, { scope: 'root', id: 'a:a5a0000000000004', now }).wait.ms, 130_000);
  assert.deepEqual(waitList(state, { now, sample: true, codexWaits: true }), list, 'no Codex wait in it');
});

// 0.2.0 reads the same log. It ignores an event without a sid; the others have to be ones it knows.
test('every event of a 0.3 log has no sid or is one that 0.2.0 already knew', () => {
  const known = [
    'SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure',
    'PermissionRequest', 'PermissionDenied', 'Notification', 'Stop', 'StopFailure', 'SubagentStart', 'SubagentStop',
    'TaskCreated', 'TaskCompleted', 'TeammateIdle', 'Interrupt',
    'ServerStart', 'Tokens', 'Link', 'AppId', 'Surface', 'Config', 'TurnStart',
  ];
  for (const e of [...fixture, ...sample]) assert.ok(e.sid === undefined || known.includes(e.ev), e.ev);
  const added = [...fixture, ...sample].filter(e => !known.includes(e.ev));
  assert.deepEqual([...new Set(added.map(e => e.ev))], ['Gap', 'ToolStart'], 'the two new events');
  assert.ok(added.every(e => !('sid' in e)));
});

test('both feeds answer in well under 100 ms after 100,000 events with thousands of waits', () => {
  const state = createState();
  let ts = DAY;
  const push = e => apply(state, { v: 1, ts: (ts += 500), ...e });
  push({ src: 'server', ev: 'ServerStart' });
  push({ src: 'hook', ev: 'SubagentStart', sid: 'p0', aid: 'k', atype: 'Explore' });
  const waiting = new Set();
  for (let i = 0; i < 100_000; i++) {
    if (i % 9973 === 9972) { push({ src: 'server', ev: 'ServerStart' }); waiting.clear(); continue; }
    const sid = `p${i % 97}`;
    const tool = { name: 'Bash', id: `t${i}`, summary: `echo ${i}` };
    if (waiting.delete(sid)) push({ src: 'hook', ev: 'PostToolUse', sid, tool });
    else if (i % 11 === 0) { waiting.add(sid); push({ src: 'hook', ev: 'PermissionRequest', sid, tool }); }
    else push({ src: 'hook', ev: 'PreToolUse', sid, tool });
  }
  assert.ok(state.waits.length > 3000, `${state.waits.length} waits`);
  const [run] = runList(state);
  for (const [what, ask] of [
    ['the day\'s figure', () => periodStats(state, { now: ts })],
    ['today\'s receipt', () => waitList(state, { now: ts })],
    ['a run\'s', () => waitList(state, { now: ts, scope: 'run', id: run.id })],
    ['a tree\'s', () => waitList(state, { now: ts, scope: 'root', id: 's:p0' })],
  ]) {
    const began = performance.now();
    assert.ok(ask(), what);
    const took = performance.now() - began;
    assert.ok(took < 100, `${what} took ${took.toFixed(1)} ms`);
  }
});

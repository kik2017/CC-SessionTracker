// The Codex reader, on made-up session files (test/fixtures/codex) in a temporary CODEX_HOME.
// Everything in the fixtures that must never reach the log contains the word LEAK.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createCodexSource } from '../lib/codex.mjs';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'codex');
const fixture = name => fs.readFileSync(path.join(fixtures, `${name}.jsonl`), 'utf8');
const [ROOT, CHILD, GUARD, PLUGIN] = [1, 2, 3, 4].map(n => `01990000-0000-7000-8000-00000000000${n}`);
const IDS = { root: ROOT, child: CHILD, guardian: GUARD, aborted: PLUGIN };
const NOON = Date.parse('2026-12-20T12:00:00Z');
const HOUR = 3600_000;

const temps = [];
after(() => temps.forEach(dir => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));

// A Codex folder, a clock, and a sink that keeps state.codex the way the reducer does.
function setup({ env = {}, state = { codex: new Map(), nodes: new Map() } } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cc codex '));
  temps.push(home);
  const t = { home, state, events: [], warnings: [], time: NOON };
  t.folder = (daysBack = 0) => {
    const day = new Date(NOON - daysBack * 24 * HOUR);
    const dir = path.join(home, 'sessions', String(day.getFullYear()),
      String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0'));
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  t.file = (name, daysBack) => path.join(t.folder(daysBack), `rollout-2026-12-20T10-00-0${Object.keys(IDS).indexOf(name)}-${IDS[name]}.jsonl`);
  t.put = (name, text = fixture(name), daysBack = 0) => { fs.writeFileSync(t.file(name, daysBack), text); return t.file(name, daysBack); };
  t.title = (id, title) => fs.appendFileSync(path.join(home, 'session_index.jsonl'), JSON.stringify({ id, thread_name: title }) + '\n');
  t.open = () => createCodexSource({
    state, now: () => t.time, env: { CODEX_HOME: home, CCDASH_CODEX: '1', ...env },
    log: { warn: text => t.warnings.push(text) },
    emit: e => {
      t.events.push(e);
      if (e.ord > (state.codex.get(e.sid)?.ord ?? -1)) state.codex.set(e.sid, { ord: e.ord });
    },
  });
  t.source = t.open();
  t.of = (sid, ev) => t.events.filter(e => e.sid === sid && (!ev || e.ev === ev));
  t.tool = id => t.events.filter(e => e.tool?.id === id).map(e => [e.ev, e.tool.name, e.tool.summary]);
  return t;
}
const names = events => events.map(e => e.ev);
const lines = name => fixture(name).trimEnd().split('\n');

test('codex: a root thread with two turns', async () => {
  const t = setup();
  t.title(ROOT, 'Lighthouse door');
  t.put('root');
  await t.source.scanNow();
  const [first] = t.events;
  assert.deepEqual(first, {
    src: 'codex', app: 'codex', sid: ROOT, ord: 0, at: Date.parse('2026-12-20T10:00:00Z'), ev: 'SessionStart',
    cwd: 'C:\\work\\lighthouse', surface: 'desktop', title: 'Lighthouse door',
  });
  assert.deepEqual(t.of(ROOT, 'TurnStart').map(e => [e.model, e.effort]), [['gpt-example', 'high'], ['gpt-example-mini', 'low']]);
  assert.deepEqual(t.of(ROOT, 'UserPromptSubmit').map(e => e.prompt), ['Paint the lighthouse door red', 'Check the paint is dry']);
  assert.equal(t.of(ROOT, 'Stop').length, 2);
  assert.ok(t.events.every(e => e.app === 'codex' && e.src === 'codex' && e.sid && Number.isInteger(e.ord) && e.at > 0));
  const ords = t.events.filter(e => e.ev !== 'Tokens').map(e => e.ord);
  assert.deepEqual(ords, [...ords].sort((a, b) => a - b), 'in the order of the file');
});

test('codex: tool calls get a name, a one-line summary and one result', async () => {
  const t = setup();
  t.put('root');
  await t.source.scanNow();
  const both = (id, name, summary) => assert.deepEqual(t.tool(id), [['PreToolUse', name, summary], ['PostToolUse', name, summary]]);
  both('call_script', 'Shell', 'npm run paint -- --door "front"');
  both('call_direct', 'Shell', "node door.mjs <<'EOF'");
  both('call_patch', 'Patch', 'src/door.js, src/paint.js');
  both('call_script_patch', 'Patch', 'C:\\work\\new\\hinge.js');
  both('call_mcp', 'mcp__almanac__lookup', '');
  both('call_spawn', 'spawn_agent', '');
  assert.deepEqual(t.tool('call_built'), [['PreToolUse', 'Shell', ''], ['PostToolUse', 'Shell', 'git status']],
    'a command the script only builds is known when it has run');
  assert.deepEqual(t.tool('call_opaque'), [['PreToolUse', 'Shell', ''], ['PostToolUse', 'Shell', 'git log -3']]);
  assert.deepEqual(t.tool('call_opaque_mcp'), [['PreToolUse', 'Shell', ''], ['PostToolUseFailure', 'mcp__almanac__tides', '']]);
  assert.equal(t.of(ROOT, 'PostToolUse').find(e => e.tool.id === 'call_direct').tool.ms, 1500);
  assert.equal(t.of(ROOT, 'PostToolUse').find(e => e.tool.id === 'call_script').tool.ms, 3000);
});

test('codex: every way a command can be written down', async () => {
  const t = setup();
  const [meta] = lines('aborted');
  const call = (id, payload) => JSON.stringify({ timestamp: '2026-12-20T10:02:03Z', type: 'response_item', payload: { call_id: id, ...payload } });
  const direct = (id, name, args) => call(id, { type: 'function_call', name, arguments: JSON.stringify(args) });
  const script = (id, input) => call(id, { type: 'custom_tool_call', name: 'exec', input });
  t.put('aborted', [meta,
    direct('string', 'shell_command', { command: 'ls -la' }),
    direct('list', 'shell', { command: ['git', 'commit', '-m', 'LEAK-free message', '--token', 'two words'] }),
    call('local', { type: 'local_shell_call', action: { type: 'exec', command: ['bash', '-lc', 'make'] } }),
    direct('heredoc patch', 'exec_command', { cmd: "apply_patch <<'EOF'\n*** Begin Patch\n*** Delete File: a.js\n+LEAK\nEOF" }),
    direct('broken', 'exec_command', null),
    script('raw', 'await tools.exec_command({"cmd": String.raw`dir C:\\new`})'),
    script('raw patch', 'await tools.apply_patch(String.raw`*** Begin Patch\n*** Add File: C:\\new\\b.js\n+LEAK\n*** End Patch`)'),
    script('open', 'await tools.exec_command({cmd: "never closed'),
    script('variable', 'const cmd = "LEAK"; await tools.exec_command({cmd})'),
    script('key', 'await tools.exec_command({cmd: "deploy --api-key abc123"})'), ''].join('\n'));
  await t.source.scanNow();
  assert.deepEqual(t.of(PLUGIN, 'PreToolUse').map(e => [e.tool.name, e.tool.summary]), [
    ['Shell', 'ls -la'],
    ['Shell', 'git commit -m "LEAK-free message" --token [redacted]'],
    ['Shell', 'make'],
    ['Patch', 'a.js'],
    ['Shell', ''],
    ['Shell', 'dir C:\\new'],
    ['Patch', 'C:\\new\\b.js'],
    ['Shell', 'never closed'],
    ['Shell', ''],
    ['Shell', 'deploy --api-key [redacted]'],
  ]);
  assert.equal(t.source.status().unparsed, 0);
});

test('codex: a failed command', async () => {
  const t = setup();
  t.put('root');
  await t.source.scanNow();
  assert.deepEqual(t.of(ROOT, 'PostToolUseFailure').map(e => [e.tool.id, e.tool.summary, e.tool.error]),
    [['call_fail', 'npm test', 'exit code 3'], ['call_script_fail', 'npm run lint', 'exit code 1'], ['call_opaque_mcp', '', 'failed']]);
});

test('codex: a spawned thread names its parent and leaves out the records copied from it', async () => {
  const t = setup();
  t.put('root');
  t.put('child');
  await t.source.scanNow();
  assert.deepEqual(names(t.of(CHILD)), ['SessionStart', 'TurnStart', 'PreToolUse', 'PostToolUse', 'Stop', 'Tokens']);
  const [start] = t.of(CHILD);
  assert.deepEqual([start.parentSid, start.nick, start.surface, start.helper], [ROOT, 'Scout', 'desktop', undefined]);
  assert.deepEqual(t.of(CHILD, 'Tokens')[0].tokens, { in: 100, out: 30, cw: 0, cr: 300, msgs: 1 },
    'without the usage it took over from its parent');
});

test('codex: a helper thread is flagged, silent, and counted for its parent', async () => {
  const t = setup();
  t.put('root');
  t.put('guardian');
  await t.source.scanNow();
  assert.deepEqual(names(t.of(GUARD)), ['SessionStart']);
  assert.deepEqual([t.of(GUARD)[0].helper, t.of(GUARD)[0].parentSid], ['guardian_review', ROOT]);
  const tokens = t.of(ROOT, 'Tokens');
  assert.equal(tokens.length, 1);
  assert.equal(tokens[0].node, `s:${ROOT}`);
  assert.deepEqual(tokens[0].tokens, { in: 1500, out: 250, cw: 10, cr: 3500, msgs: 3 });
  assert.deepEqual(tokens[0].helpers, { total: 520, agents: 1 });
  assert.equal(t.source.status().threads, 1);
});

test('codex: a helper that begins with copied records counts only its own tokens', async () => {
  const t = setup();
  const [meta, start, context, prompt, tokens, done] = lines('guardian').map(l => JSON.parse(l));
  meta.payload.subagent_history_start_ordinal = 3;
  const copied = structuredClone(tokens); // 500 in, 100 of them cached, 20 out
  Object.assign(tokens.payload.info.total_token_usage, { input_tokens: 900, cached_input_tokens: 300, output_tokens: 50 });
  t.put('guardian', [meta, copied, context, start, prompt, tokens, done]
    .map((row, ordinal) => JSON.stringify({ ...row, ordinal })).join('\n') + '\n');
  t.put('root');
  await t.source.scanNow();
  assert.deepEqual(t.of(ROOT, 'Tokens')[0].helpers, { total: 430, agents: 1 });
});

test('codex: a script that names no tool', async () => {
  const t = setup();
  const [meta] = lines('aborted');
  const row = payload => JSON.stringify({ timestamp: '2026-12-20T10:02:03Z', payload, type: payload.type === 'item_completed' ? 'event_msg' : 'response_item' });
  const script = (id, input, ...items) => [
    row({ type: 'custom_tool_call', call_id: id, name: 'exec', input }),
    ...items.map((item, n) => row({ type: 'item_completed', item: { id: `exec-${id}-${n}`, status: 'completed', ...item } })),
    row({ type: 'custom_tool_call_output', call_id: id, output: 'LEAK' }),
  ];
  const mcp = { type: 'McpToolCall', server: 'almanac', tool: 'tides' };
  const command = text => ({ type: 'CommandExecution', command: ['bash', '-lc', text], exit_code: 0 });
  t.put('aborted', [meta,
    ...script('written', 'await load.LEAK({ cmd: "git fetch --token abc" })', mcp, command('git fetch --token abc')),
    ...script('hidden', 'await load.LEAK("LEAK")', mcp, command('git pull')),
    ...script('mcp', 'await load.LEAK("LEAK")', mcp), ''].join('\n'));
  await t.source.scanNow();
  assert.deepEqual(t.tool('written'), [['PreToolUse', 'Shell', 'git fetch --token [redacted]'], ['PostToolUse', 'Shell', 'git fetch --token [redacted]']]);
  assert.deepEqual(t.tool('hidden'), [['PreToolUse', 'Shell', ''], ['PostToolUse', 'Shell', 'git pull']]);
  assert.deepEqual(t.tool('mcp'), [['PreToolUse', 'Shell', ''], ['PostToolUse', 'mcp__almanac__tides', '']]);
  assert.ok(!JSON.stringify(t.events).includes('LEAK'));
});

test('codex: subagent kinds other than thread_spawn are helpers', async () => {
  const t = setup();
  const [meta, ...rest] = lines('guardian');
  const row = JSON.parse(meta);
  delete row.payload.thread_source;
  row.payload.source = { subagent: 'review' };
  t.put('guardian', [JSON.stringify(row), ...rest].join('\n') + '\n');
  await t.source.scanNow();
  assert.deepEqual(t.events.map(e => [e.ev, e.helper]), [['SessionStart', 'review']]);
});

test('codex: an aborted turn, the plugin surface, and secrets', async () => {
  const t = setup();
  t.put('aborted');
  await t.source.scanNow();
  assert.deepEqual(names(t.of(PLUGIN)), ['SessionStart', 'TurnStart', 'UserPromptSubmit', 'PreToolUse', 'Stop']);
  assert.equal(t.events[0].surface, 'plugin');
  assert.equal(t.events[2].prompt, 'Tidy the harbour, password: [redacted]');
  assert.equal(t.events.at(-1).abort, 'interrupted');
  const text = JSON.stringify(t.events);
  for (const secret of ['hunter2', 'abc.def', 's3cr3t']) assert.ok(!text.includes(secret), secret);
  assert.match(t.events[3].tool.summary, /^curl .*\[redacted\]/);
});

test('codex: a turn that ends in an error', async () => {
  const t = setup();
  const rows = lines('aborted').slice(0, 5);
  rows.push(JSON.stringify({ timestamp: '2026-12-20T10:02:06Z', ordinal: 5, type: 'event_msg', payload: { type: 'task_complete', error: { message: 'usage limit, api_key=zzz' } } }));
  t.put('aborted', rows.join('\n') + '\n');
  await t.source.scanNow();
  assert.deepEqual([t.events.at(-1).ev, t.events.at(-1).fail], ['StopFailure', { error: 'usage limit, api_key=[redacted]' }]);
});

test('codex: message text, scripts, output and diffs never reach an event', async () => {
  const t = setup();
  for (const name of Object.keys(IDS)) {
    assert.ok(name === 'child' || name === 'aborted' || fixture(name).includes('LEAK'));
    t.put(name);
  }
  await t.source.scanNow();
  assert.ok(t.events.length > 30);
  assert.ok(!JSON.stringify([t.events, t.warnings]).includes('LEAK'));
  assert.ok(t.events.every(e => (e.tool?.summary ?? '').length <= 100 && !/\n/.test(e.tool?.summary ?? '')));
});

test('codex: a file that grows, with a half-written last line', async () => {
  const t = setup();
  const all = lines('root');
  const half = all[12].length >> 1;
  const file = t.put('root', all.slice(0, 12).join('\n') + '\n' + all[12].slice(0, half));
  const old = new Date(NOON - 30 * HOUR);
  fs.utimesSync(file, old, old); // the modified time says nothing
  await t.source.scanNow();
  const before = t.events.length;
  assert.equal(t.tool('call_direct').length, 0);
  await t.source.scanNow();
  assert.equal(t.events.length, before, 'nothing new');
  fs.appendFileSync(file, all[12].slice(half) + '\n' + all.slice(13).join('\n') + '\n');
  t.time += 5000;
  await t.source.scanNow(ROOT);
  assert.equal(t.source.status().unparsed, 0);

  const whole = setup();
  whole.put('root');
  await whole.source.scanNow();
  const steps = x => x.events.filter(e => e.ev !== 'Tokens');
  assert.deepEqual(steps(t), steps(whole), 'the same events as when read in one go');
  assert.deepEqual(t.of(ROOT, 'Tokens').at(-1), whole.of(ROOT, 'Tokens').at(-1));
});

test('codex: tokens at most every two seconds, and only when they changed', async () => {
  const t = setup();
  const all = lines('root');
  const file = t.put('root', all.slice(0, 7).join('\n') + '\n');
  await t.source.scanNow();
  assert.equal(t.of(ROOT, 'Tokens').length, 1);
  fs.appendFileSync(file, all.slice(7).join('\n') + '\n');
  t.time += 1000;
  await t.source.scanNow();
  assert.equal(t.of(ROOT, 'Tokens').length, 1);
  t.time += 1000;
  await t.source.scanNow();
  assert.equal(t.of(ROOT, 'Tokens').length, 2);
  t.time += 9000;
  await t.source.scanNow();
  assert.equal(t.of(ROOT, 'Tokens').length, 2);
});

test('codex: after a restart nothing is sent twice', async () => {
  const t = setup();
  const all = lines('root');
  const cut = all.findIndex(l => l.includes('"call_fail"')) + 1; // the call is in the log, its result is not
  const file = t.put('root', all.slice(0, cut).join('\n') + '\n');
  await t.source.scanNow();
  const { tokens } = t.of(ROOT, 'Tokens')[0];
  t.state.nodes.set(`s:${ROOT}`, { name: 'x', tokens, helpers: null });
  t.events.length = 0;
  t.source = t.open();
  await t.source.scanNow();
  assert.deepEqual(t.events, []);
  fs.appendFileSync(file, all.slice(cut).join('\n') + '\n');
  await t.source.scanNow();
  assert.deepEqual(names(t.events), ['PostToolUseFailure', 'PreToolUse', 'PostToolUseFailure',
    'PreToolUse', 'PostToolUse', 'PreToolUse', 'PostToolUseFailure', 'Stop', 'Tokens']);
  assert.equal(t.events[0].tool.summary, 'npm test', 'the call from before the restart is remembered');
  assert.equal(t.events.at(-1).tokens.msgs, 3);
});

test('codex: beyond the sweep, a restart finds a known thread and leaves unknown ones alone', async () => {
  const t = setup();
  t.put('root', undefined, 40);
  t.put('aborted', undefined, 40);
  t.state.codex.set(ROOT, { ord: 0 });
  await t.source.scanNow();
  assert.ok(t.of(ROOT).length > 5);
  assert.equal(t.of(PLUGIN).length, 0);
  await t.source.scanNow(PLUGIN);
  assert.ok(t.of(PLUGIN).length > 3, 'asked for by name');
});

// ---- the sweep over older folders ----

// Counts what the reader does to the file system while `run` is going: stats and bytes read, per file.
async function watched(run, onStat = () => {}) {
  const real = { stat: fsp.stat, open: fsp.open };
  const stats = new Map();
  const bytes = new Map();
  const add = (map, key, n) => map.set(key, (map.get(key) ?? 0) + n);
  fsp.stat = async file => { add(stats, file, 1); onStat(file); return real.stat(file); };
  fsp.open = async (file, ...rest) => {
    const handle = await real.open(file, ...rest);
    const read = handle.read.bind(handle);
    handle.read = async (...args) => { const result = await read(...args); add(bytes, file, result.bytesRead); return result; };
    return handle;
  };
  syncBuiltinESMExports();
  try { await run(); } finally { Object.assign(fsp, real); syncBuiltinESMExports(); }
  return { stats, bytes };
}
const MINUTE = 60_000;
const DAY = 24 * HOUR;
// The same thread, with every record from ordinal `from` on moved to another time.
const shifted = (name, by, from = 0) => lines(name).map(JSON.parse).map(row => (row.ordinal < from ? row
  : { ...row, timestamp: new Date(Date.parse(row.timestamp) + by).toISOString() })).map(row => JSON.stringify(row) + '\n');
const secondTurn = lines('root').findIndex(l => l.includes('"t2"'));

test('codex: a thread begun days ago and active just now is found at first sight, with its real times', async () => {
  const t = setup();
  const rows = shifted('root', -3 * DAY);
  const recent = shifted('root', 0).slice(secondTurn);
  t.put('root', [...rows.slice(0, secondTurn), ...recent].join(''), 3);
  await t.source.scanNow();
  assert.deepEqual(names(t.events).slice(0, 3), ['SessionStart', 'TurnStart', 'UserPromptSubmit']);
  assert.equal(t.of(ROOT, 'TurnStart').length, 2);
  assert.equal(t.events[0].at, Date.parse('2026-12-17T10:00:00Z'));
  assert.equal(t.of(ROOT, 'Stop').at(-1).at, Date.parse('2026-12-20T10:01:10Z'));
});

test('codex: an old quiet file is adopted when it grows, with its new records only', async () => {
  const t = setup();
  const rows = shifted('root', -3 * DAY);
  const file = t.put('root', rows.slice(0, secondTurn).join(''), 3);
  fs.utimesSync(file, new Date(NOON - 3 * DAY), new Date(NOON - 3 * DAY));
  await t.source.scanNow();
  assert.deepEqual([t.events.length, t.source.status().threads], [0, 0]);
  fs.appendFileSync(file, shifted('root', 0).slice(secondTurn).join(''));
  fs.utimesSync(file, new Date(NOON - 3 * DAY), new Date(NOON - 3 * DAY));
  t.time += MINUTE - 1;
  await t.source.scanNow();
  assert.equal(t.events.length, 0, 'not yet time for a sweep');
  t.time += 1;
  await t.source.scanNow();
  assert.equal(t.events[0].at, Date.parse('2026-12-17T10:00:00Z'), 'it began then');
  assert.deepEqual(t.of(ROOT, 'UserPromptSubmit').map(e => e.prompt), ['Check the paint is dry']);
  assert.deepEqual(t.of(ROOT, 'Tokens')[0].tokens, { in: 1500, out: 250, cw: 10, cr: 3500, msgs: 1 }, 'the whole thread');

  // from now on it is followed like any other
  fs.appendFileSync(file, shifted('root', 2 * HOUR)[secondTurn].replace(/"ordinal":\d+/, '"ordinal":900'));
  t.time += 1000;
  await t.source.scanNow();
  await t.source.scanNow();
  assert.equal(t.of(ROOT, 'TurnStart').length, 2);
});

test('codex: an old quiet file costs one look at its tail and then one stat a sweep', async () => {
  const t = setup();
  const filler = JSON.stringify({ timestamp: '2026-12-17T10:00:01Z', type: 'compacted', payload: { message: 'x'.repeat(1000) } }) + '\n';
  const file = t.put('root', shifted('root', -3 * DAY).join('') + filler.repeat(1000), 3);
  const first = await watched(() => t.source.scanNow());
  assert.equal(first.bytes.get(file), 64 * 1024);
  const between = await watched(async () => { for (let i = 0; i < 5; i++) { t.time += 5000; await t.source.scanNow(); } });
  assert.deepEqual([between.stats.get(file), between.bytes.get(file)], [undefined, undefined]);
  t.time += MINUTE;
  const later = await watched(() => t.source.scanNow());
  assert.deepEqual([later.stats.get(file), later.bytes.get(file)], [1, undefined]);
  assert.equal(t.events.length, 0);
});

test('codex: old files that vanish, are locked, are empty or say nothing do no harm', async () => {
  const t = setup();
  const root = t.put('root', undefined, 3);
  const plugin = t.put('aborted', undefined, 3);
  t.put('guardian', '', 3);
  t.put('child', 'no record\n', 3);
  await watched(() => t.source.scanNow(), file => {
    if (file === root) fs.rmSync(file, { force: true });
    if (file === plugin) throw Object.assign(new Error('locked'), { code: 'EBUSY' });
  });
  assert.equal(t.events.length, 0);
  assert.equal(t.warnings.length, 1);
  t.put('root', undefined, 3);
  t.time += MINUTE;
  await t.source.scanNow();
  assert.ok(t.of(ROOT).length > 5, 'it came back');
  assert.ok(t.of(PLUGIN).length > 3, 'it was let go');
  assert.equal(t.of(CHILD).length + t.of(GUARD).length, 0);
});

test('codex: an adopted old thread is not sent again after a restart', async () => {
  for (const grows of [false, true]) {
    const t = setup();
    const rows = [...shifted('root', -3 * DAY).slice(0, secondTurn), ...shifted('root', 0).slice(secondTurn)];
    const file = t.put('root', rows.slice(0, grows ? secondTurn : undefined).join(''), 3);
    await t.source.scanNow();
    if (grows) fs.appendFileSync(file, rows.slice(secondTurn).join(''));
    t.time += MINUTE;
    await t.source.scanNow();
    const { tokens } = t.of(ROOT, 'Tokens').at(-1);
    assert.ok(t.events.length > 5);
    t.state.nodes.set(`s:${ROOT}`, { name: 'x', tokens, helpers: null });
    t.events.length = 0;
    t.source = t.open();
    await t.source.scanNow();
    t.time += MINUTE;
    await t.source.scanNow();
    assert.deepEqual(t.events, [], `grows: ${grows}`);
  }
});

test('codex: switching the source on again sweeps at once', async () => {
  const t = setup({ env: { CCDASH_CODEX: undefined } });
  t.source.start();
  t.source.setEnabled(true);
  await t.source.scanNow();
  t.source.setEnabled(false);
  t.put('root', undefined, 3);
  t.source.setEnabled(true);
  await t.source.scanNow();
  t.source.stop();
  assert.ok(t.of(ROOT).length > 5);
});

test('codex: a thread quiet for 12 hours is not imported, but is followed when it is taken up again', async () => {
  const t = setup();
  const all = lines('root');
  const cut = all.findIndex(l => l.includes('"t2"'));
  const file = t.put('root', all.slice(0, cut).join('\n') + '\n');
  t.time = NOON + 11 * HOUR;
  await t.source.scanNow();
  assert.deepEqual(t.events, []);
  assert.equal(t.source.status().threads, 0);
  fs.appendFileSync(file, all.slice(cut).join('\n') + '\n');
  await t.source.scanNow();
  assert.deepEqual(names(t.events).slice(0, 3), ['SessionStart', 'TurnStart', 'UserPromptSubmit']);
  assert.equal(t.of(ROOT, 'TurnStart').length, 1);
});

test('codex: a title that arrives later is sent once', async () => {
  const t = setup();
  t.put('aborted');
  await t.source.scanNow();
  t.title(PLUGIN, 'Harbour, token: abc');
  await t.source.scanNow();
  await t.source.scanNow();
  assert.deepEqual(t.of(PLUGIN, 'AppId').map(e => e.title), ['Harbour, token: [redacted]']);
});

test('codex: a start with no turn_context after it is sent at the next look', async () => {
  const t = setup();
  t.put('aborted', lines('aborted').slice(0, 2).join('\n') + '\n');
  await t.source.scanNow();
  assert.deepEqual(names(t.events), ['SessionStart']);
  await t.source.scanNow();
  assert.deepEqual(names(t.events), ['SessionStart', 'TurnStart']);
});

test('codex: broken lines, vanished files and a missing folder do no harm', async () => {
  const t = setup();
  await t.source.scanNow();
  await t.source.scanNow('../../etc');
  const all = lines('aborted');
  const file = t.put('aborted', [all[0], '{"broken', 'null', '{"type":"event_msg","payload":{"type":"item_completed"}}',
    '{"type":"event_msg","payload":{"type":"constructor"}}', '{"type":"response_item","payload":{"type":"function_call","call_id":7}}',
    all[1], ''].join('\n'));
  fs.mkdirSync(path.join(t.folder(), `rollout-2026-12-20T10-00-09-${GUARD}.jsonl`)); // a folder where a file should be
  await t.source.scanNow();
  assert.equal(t.events[0].ev, 'SessionStart');
  assert.equal(t.source.status().unparsed, 2);
  fs.rmSync(file);
  await t.source.scanNow();
  await t.source.scanNow(PLUGIN);

  const gone = createCodexSource({ state: undefined, emit() { throw new Error('sink'); }, env: { CODEX_HOME: t.home, CCDASH_CODEX: '1' }, log: null });
  t.put('root');
  await gone.scanNow();
});

test('codex: off until it is switched on, and the environment decides first', async () => {
  const t = setup({ env: { CCDASH_CODEX: undefined } });
  t.put('aborted');
  t.source.start();
  await t.source.scanNow();
  assert.deepEqual([t.source.enabled(), t.events.length, t.source.status().found], [false, 0, true]);
  t.source.setEnabled(true);
  await t.source.scanNow();
  assert.ok(t.events.length > 0);
  t.source.stop();
  const { home, enabled, threads, lastEventAt } = t.source.status();
  assert.deepEqual([home, enabled, threads, lastEventAt], [t.home, true, 1, Date.parse('2026-12-20T10:02:05Z')]);

  const on = setup();
  on.source.setEnabled(false);
  assert.equal(on.source.enabled(), true);
  const off = setup({ env: { CCDASH_CODEX: '0' } });
  off.source.setEnabled(true);
  assert.equal(off.source.enabled(), false);
});

test('codex: the timer reads by itself, and stop() ends it', async () => {
  const t = setup();
  const file = t.put('aborted', lines('aborted').slice(0, 4).join('\n') + '\n');
  const until = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 50)); assert.ok(check()); };
  t.source.start();
  await until(() => t.events.length === 3);
  fs.appendFileSync(file, lines('aborted').slice(4).join('\n') + '\n');
  await until(() => t.events.at(-1).ev === 'Stop');
  t.source.stop();
  const count = t.events.length;
  fs.appendFileSync(file, '{"type":"event_msg","payload":{"type":"task_complete"}}\n');
  await new Promise(r => setTimeout(r, 1300));
  assert.equal(t.events.length, count);
});

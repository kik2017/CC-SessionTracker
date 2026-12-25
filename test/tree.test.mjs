import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { normalize, redact } from '../lib/normalize.mjs';
import { apply, createState, nodeDetail, runList, runTree, snapshot } from '../lib/tree.mjs';
import { waitList } from '../lib/stats.mjs';

const T0 = 1_800_000_000_000;
const SID = '11111111-aaaa-bbbb-cccc-000000000001';
const KID = '22222222-aaaa-bbbb-cccc-000000000002';
const APP = 'local_33333333-aaaa-bbbb-cccc-000000000003';

// A made-up session: each call adds one event, `at` seconds after T0.
function world() {
  const state = createState();
  const log = [];
  const push = event => {
    log.push(event);
    apply(state, event);
    return event;
  };
  const w = {
    state, log, push,
    hook: (at, ev, extra = {}, sid = SID) => push(normalize({
      hook_event_name: ev, session_id: sid, cwd: 'C:\\demo',
      transcript_path: `C:\\demo\\${sid}.jsonl`, ...extra,
    }, T0 + at * 1000)),
    tick: at => apply(state, { ev: 'Tick', ts: T0 + at * 1000 }),
    tokens: (at, node, out, more = {}) => push({
      v: 1, ts: T0 + at * 1000, src: 'transcript', ev: 'Tokens', node,
      tokens: { in: 0, out, cw: 0, cr: 0, msgs: 1 }, ...more,
    }),
    node: id => state.nodes.get(id),
    snap: (at = 100) => snapshot(state, T0 + at * 1000),
  };
  return w;
}

const agent = (aid, type = 'Explore') => ({ agent_id: aid, agent_type: type });
const tool = (name, id, input, response) => ({
  tool_name: name, tool_use_id: id, tool_input: input, ...(response && { tool_response: response }),
});
const call = (id, description, type = 'Explore') =>
  tool('Agent', id, { description, subagent_type: type, prompt: 'look around' });
const launched = (id, description, agentId) => ({
  ...call(id, description), tool_response: { status: 'async_launched', agentId },
});

function startSubagent(w, at, aid, description, toolId = `t-${aid}`) {
  w.hook(at, 'PreToolUse', call(toolId, description));
  w.hook(at, 'SubagentStart', agent(aid));
  w.hook(at, 'PostToolUse', launched(toolId, description, aid));
}

const TASK = 'Refactor the api client.\nKeep the tests green.';
const wrapped = task => `Background (from the session that started this one):\nA made-up project.\n\nTask:\n${task}\n\n`
  + `Shared notes folder for this group of sessions (outside the repo): C:\\n\\side-session-notes\\${APP}`;
const spawnInput = { title: 'api-refactor', name: 'api-refactor', prompt: TASK };
const startedText = [{ type: 'text', text: `Started session "api-refactor" (session_id: ${APP}, name: api-refactor). It runs on its own.` }];
const spawnSession = (w, at) => w.hook(at, 'PostToolUse',
  tool('mcp__ccd_session__start_session', 't-spawn', spawnInput, startedText));
const begin = (w, at = 0) => w.hook(at, 'UserPromptSubmit', { prompt: 'Plan the work', session_title: 'architect' });

test('subagent is linked to its session and named from the call', () => {
  const w = world();
  begin(w);
  startSubagent(w, 1, 'a1', 'map the routes');
  const n = w.node('a:a1');
  assert.equal(n.parent, `s:${SID}`);
  assert.equal(n.name, 'map the routes');
  assert.equal(n.status, 'working');
  w.hook(2, 'PreToolUse', { ...agent('a1'), ...tool('Bash', 't9', { command: 'ls' }) });
  assert.equal(w.node('a:a1').tool.summary, 'ls');
  w.hook(3, 'SubagentStop', agent('a1'));
  w.hook(3, 'PostToolUse', { ...agent('a1'), ...tool('SubagentHandback', 't10', {}) });
  assert.equal(w.node('a:a1').status, 'done', 'the trailing PostToolUse does not revive it');
});

test('nested subagent hangs under the subagent that called Agent', () => {
  const w = world();
  begin(w);
  startSubagent(w, 1, 'a1', 'outer');
  w.hook(2, 'PreToolUse', { ...agent('a1'), ...call('t2', 'inner') });
  w.hook(2, 'SubagentStart', agent('a2'));
  assert.equal(w.node('a:a2').parent, 'a:a1');
  assert.equal(w.node('a:a2').name, 'inner');
  assert.equal(w.snap().nodes.find(n => n.id === `s:${SID}`).rollup.nodes, 3);
});

test('the post event corrects two same-type agents that started out of order', () => {
  const w = world();
  begin(w);
  w.hook(1, 'PreToolUse', call('t1', 'first'));
  w.hook(1, 'PreToolUse', call('t2', 'second'));
  w.hook(1, 'SubagentStart', agent('b'));
  w.hook(1, 'SubagentStart', agent('a'));
  w.hook(1, 'PostToolUse', launched('t1', 'first', 'a'));
  w.hook(1, 'PostToolUse', launched('t2', 'second', 'b'));
  assert.deepEqual([w.node('a:a').name, w.node('a:b').name], ['first', 'second']);
});

test('workflow agents are grouped under the workflow run', () => {
  const w = world();
  begin(w);
  w.hook(1, 'PostToolUse', tool('Workflow', 't1', { script: 'x' },
    { status: 'async_launched', taskId: 'task9', runId: 'wf_demo-1', workflowName: 'sweep' }));
  w.hook(2, 'SubagentStart', agent('a1', 'workflow-subagent'));
  w.hook(2, 'SubagentStart', agent('a2', 'workflow-subagent'));
  assert.equal(w.node('a:a1').parent, 'w:wf_demo-1');
  assert.equal(w.node('w:wf_demo-1').name, 'sweep');
  const running = [{ id: 'task9', type: 'workflow', status: 'running' }];
  w.hook(3, 'SubagentStop', { ...agent('a1', 'workflow-subagent'), background_tasks: running });
  w.hook(3, 'SubagentStop', { ...agent('a2', 'workflow-subagent'), background_tasks: running });
  w.hook(4, 'Stop', { background_tasks: running });
  assert.equal(w.node('w:wf_demo-1').status, 'working', 'its task is still running');
  w.hook(5, 'Stop', { background_tasks: [] });
  assert.equal(w.node('w:wf_demo-1').status, 'done');
});

test('SubagentStop transcript path puts an agent under the right workflow', () => {
  const w = world();
  begin(w);
  w.hook(1, 'SubagentStart', agent('a1', 'workflow-subagent'));
  w.hook(2, 'SubagentStop', {
    ...agent('a1', 'workflow-subagent'),
    agent_transcript_path: 'C:\\demo\\s\\subagents\\workflows\\wf_late-2\\agent-a1.jsonl',
  });
  assert.equal(w.node('a:a1').parent, 'w:wf_late-2');
});

test('spawned session replaces its placeholder by prompt hash', () => {
  const w = world();
  begin(w);
  spawnSession(w, 1);
  assert.equal(w.node(`p:${APP}`).parent, `s:${SID}`);
  w.hook(5, 'SessionStart', { source: 'startup' }, KID);
  const e = w.hook(6, 'UserPromptSubmit', { prompt: wrapped(TASK) }, KID);
  assert.equal(e.child.taskHash, createHash('sha1').update(TASK).digest('hex'));
  assert.equal(e.child.groupAppId, APP);
  assert.equal(e.prompt, 'Refactor the api client.');
  assert.equal(w.node(`p:${APP}`), undefined);
  const child = w.node(`s:${KID}`);
  assert.deepEqual([child.parent, child.name, child.link, child.appId], [`s:${SID}`, 'api-refactor', 'hook', APP]);
  assert.equal(child.startedAt, T0 + 1000, 'keeps the placeholder position among siblings');
});

test('a proposed session started later keeps the proposal hash', () => {
  const w = world();
  begin(w);
  w.hook(1, 'PostToolUse', tool('mcp__ccd_session__start_session', 't1', spawnInput,
    [{ type: 'text', text: 'Proposed "api-refactor" (task_id: task_abc123). The user sees a card.' }]));
  assert.equal(w.state.placeholders.size, 0);
  w.hook(2, 'PostToolUse', tool('mcp__ccd_session__start_session', 't2', { proposal_id: 'task_abc123' }, startedText));
  w.hook(3, 'UserPromptSubmit', { prompt: wrapped(TASK) }, KID);
  assert.equal(w.node(`s:${KID}`).link, 'hook');
});

test('a wrapped prompt with another task is linked as inferred, a plain session stays a root', () => {
  const w = world();
  begin(w);
  spawnSession(w, 1);
  w.hook(2, 'UserPromptSubmit', { prompt: 'unrelated' }, 'other');
  assert.equal(w.node('s:other').parent, null);
  w.hook(3, 'UserPromptSubmit', { prompt: wrapped('Something reworded') }, KID);
  assert.equal(w.node(`s:${KID}`).link, 'inferred');
});

test('hand-back note re-parents by exact id', () => {
  const w = world();
  begin(w);
  spawnSession(w, 1);
  w.hook(2, 'UserPromptSubmit', { prompt: 'no wrapper here' }, KID);
  assert.equal(w.node(`s:${KID}`).parent, null);
  w.hook(3, 'UserPromptSubmit', {
    prompt: `<system-reminder>\nThe session "api-refactor" you started (${APP}) finished a turn. Its Claude Code session is ${KID}.\n</system-reminder>`,
  });
  const child = w.node(`s:${KID}`);
  assert.deepEqual([child.parent, child.link, child.name], [`s:${SID}`, 'hook', 'api-refactor']);
  assert.equal(w.node(`p:${APP}`), undefined);
});

test('notes quoted in a subagent report are not parsed', () => {
  const w = world();
  const e = w.hook(0, 'UserPromptSubmit', {
    prompt: `<agent-message from="a1">\nThe session "x" you started (${APP}) finished a turn. Its Claude Code session is ${KID}.`,
  });
  assert.equal(e.notes, undefined);
});

test('app files confirm the link', () => {
  const w = world();
  begin(w);
  w.hook(1, 'SessionStart', { source: 'startup' }, KID);
  w.push({ v: 1, ts: T0 + 3000, src: 'appfiles', ev: 'Link', sid: KID, appId: APP, parentSid: SID });
  assert.deepEqual([w.node(`s:${KID}`).parent, w.node(`s:${KID}`).link], [`s:${SID}`, 'confirmed']);
});

test('placeholder fails after 120 s, or on a note, and a later match revives it', () => {
  const w = world();
  begin(w);
  spawnSession(w, 1);
  w.tick(120);
  assert.equal(w.node(`p:${APP}`).status, 'working');
  w.tick(122);
  const ph = w.node(`p:${APP}`);
  assert.deepEqual([ph.status, ph.detail, ph.endedAt], ['failed', 'did not start', T0 + 121_000]);
  w.hook(125, 'UserPromptSubmit', { prompt: `The session "api-refactor" you started (${APP}) failed to start (no trust), so` });
  assert.equal(w.node(`p:${APP}`).status, 'failed');
  w.hook(200, 'UserPromptSubmit', { prompt: wrapped(TASK) }, KID);
  assert.equal(w.node(`s:${KID}`).status, 'working');
  assert.equal(w.node(`p:${APP}`), undefined);
});

test('PermissionRequest sets waiting and PostToolUse clears it', () => {
  const w = world();
  begin(w);
  w.hook(1, 'PreToolUse', tool('Bash', 't1', { command: 'npm test' }));
  w.hook(2, 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'npm test' } });
  w.hook(7, 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'npm test' } });
  w.hook(8, 'Notification', { notification_type: 'permission_prompt', message: 'needs permission' });
  const s = w.node(`s:${SID}`);
  assert.deepEqual([s.status, s.detail, s.waitingSince], ['waiting', 'permission_prompt: Bash', T0 + 2000]);
  w.hook(9, 'PostToolUse', tool('Bash', 't1', { command: 'npm test' }, {}));
  assert.deepEqual([s.status, s.waitingSince, s.tool], ['working', null, null]);
});

test('a background task reported failed marks the subagent failed', () => {
  const w = world();
  begin(w);
  startSubagent(w, 1, 'a1', 'flaky job');
  w.hook(2, 'Stop', { background_tasks: [{ id: 'a1', type: 'subagent', status: 'failed' }] });
  assert.deepEqual([w.node('a:a1').status, w.node('a:a1').detail], ['failed', 'task failed']);
});

test('SessionEnd fails agents that were still working', () => {
  const w = world();
  begin(w);
  startSubagent(w, 1, 'a1', 'slow job');
  w.hook(2, 'SessionEnd', { reason: 'logout' });
  assert.deepEqual([w.node('a:a1').status, w.node(`s:${SID}`).status], ['failed', 'done']);
  assert.equal(runList(w.state)[0].open, false);
});

test('a run opens on fan-out and closes after 90 s of quiet', () => {
  const w = world();
  begin(w);
  assert.equal(runList(w.state).length, 0);
  startSubagent(w, 1, 'a1', 'job');
  w.hook(10, 'SubagentStop', agent('a1'));
  w.hook(20, 'Stop');
  w.tick(109);
  assert.equal(runList(w.state)[0].open, true);
  w.tick(111);
  const [run] = runList(w.state);
  assert.deepEqual([run.open, run.endedAt, run.nodes, run.name], [false, T0 + 20_000, 2, 'architect']);
  assert.equal(run.id, `r:${SID}:${T0 + 1000}`);
  // later activity does not change the final tree, and a new fan-out opens a new run
  begin(w, 200);
  assert.equal(runTree(w.state, run.id).nodes[0].status, 'idle');
  startSubagent(w, 201, 'a2', 'more');
  assert.equal(runList(w.state).length, 2);
  assert.equal(runTree(w.state, run.id).nodes.length, 2);
});

test('rollup totals, estimated flags and the root share of a run', () => {
  const w = world();
  w.hook(0, 'SessionStart', { source: 'resume' });
  begin(w);
  w.tokens(0.5, `s:${SID}`, 1000);
  startSubagent(w, 1, 'a1', 'job');
  w.tokens(2, 'a:a1', 50);
  w.tokens(3, `s:${SID}`, 1300, { helpers: { total: 7, agents: 1 } });
  let root = w.snap().nodes.find(n => n.id === `s:${SID}`);
  assert.equal(root.tokens.total, 1307);
  assert.equal(root.tokens.helpers, 7);
  assert.deepEqual([root.rollup.total, root.rollup.estimated], [1357, true]);
  w.hook(4, 'SubagentStop', agent('a1'));
  w.hook(5, 'Stop');
  root = w.snap().nodes.find(n => n.id === `s:${SID}`);
  assert.equal(root.rollup.estimated, false, 'everything has stopped');
  w.tick(100);
  const [run] = runList(w.state);
  assert.deepEqual(run.tokens, { total: 357, estimated: true }); // 300 + 7 helpers + 50
  w.hook(101, 'SubagentStart', agent('a3'));
  assert.equal(w.snap().nodes.find(n => n.id === `s:${SID}`).rollup.estimated, true, 'a3 has no figure');
});

test('helper agents with no node and no type are ignored', () => {
  const w = world();
  begin(w);
  w.hook(1, 'SubagentStop', { agent_id: 'helper1', agent_type: '' });
  assert.equal(w.node('a:helper1'), undefined);
  assert.equal(w.state.nodes.size, 1);
});

test('secrets are redacted and only summaries are stored', () => {
  const w = world();
  const e = w.hook(0, 'PreToolUse', tool('Bash', 't1', { command: 'curl -d token=abc123 https://x.test' }));
  assert.equal(e.tool.summary, 'curl -d token=[redacted] https://x.test');
  assert.equal(redact('use sk0123456789abcdefghij0123456789ABCD now'), 'use [redacted] now');
  assert.equal(redact('Authorization: Bearer abc.def'), 'Authorization: [redacted]');
  assert.equal(redact('curl -H "x: Bearer abc.def" done'), 'curl -H "x: Bearer [redacted]');
  assert.equal(redact('"password": "hunter2"'), '"password": [redacted]');
  const web = w.hook(1, 'PreToolUse', tool('WebFetch', 't2', { url: 'https://user:pw@x.test/a?key=1', prompt: 'p' }));
  assert.equal(web.tool.summary, 'https://x.test/a');
  const mcp = w.hook(2, 'PostToolUse', tool('mcp__mail__send', 't3', { body: 'private' }, { secret: 'private' }));
  const prompt = w.hook(3, 'UserPromptSubmit', { prompt: 'first line\nsecond private line', last_assistant_message: 'private' });
  assert.equal(prompt.prompt, 'first line');
  assert.ok(!JSON.stringify([mcp, prompt]).includes('private'));
});

test('node detail lists events newest first', () => {
  const w = world();
  begin(w);
  w.hook(1, 'PreToolUse', tool('Read', 't1', { file_path: 'C:\\demo\\a.txt' }));
  const { node, events } = nodeDetail(w.state, `s:${SID}`);
  assert.equal(node.name, 'architect');
  assert.deepEqual(events[0], { ts: T0 + 1000, ev: 'PreToolUse', text: 'Read: C:\\demo\\a.txt' });
});

test('a placeholder frozen in a closed run is still readable', () => {
  const w = world();
  begin(w);
  spawnSession(w, 1);
  w.hook(2, 'Stop');
  w.tick(300);
  w.hook(400, 'UserPromptSubmit', { prompt: wrapped(TASK) }, KID);
  assert.equal(nodeDetail(w.state, `p:${APP}`).node.status, 'failed');
  assert.equal(nodeDetail(w.state, 'a:nobody'), null);
});

test('replaying the log twice gives the same snapshot', () => {
  const w = world();
  begin(w);
  startSubagent(w, 1, 'a1', 'job');
  spawnSession(w, 2);
  w.tokens(3, 'a:a1', 5);
  w.hook(4, 'SubagentStop', agent('a1'));
  w.hook(5, 'Stop');
  w.tick(125);  // placeholder expires between events
  w.tick(215);  // run closes between events
  begin(w, 300);
  startSubagent(w, 301, 'a2', 'next');
  const replay = () => {
    const state = createState();
    for (const e of JSON.parse(JSON.stringify(w.log))) apply(state, e);
    apply(state, { ev: 'Tick', ts: T0 + 400_000 });
    return [snapshot(state, T0 + 400_000), runList(state), [...state.runs.keys()].map(id => runTree(state, id))];
  };
  w.tick(400);
  const live = [w.snap(400), runList(w.state), [...w.state.runs.keys()].map(id => runTree(w.state, id))];
  assert.deepEqual(replay(), live);
  assert.deepEqual(replay(), replay());
  assert.equal(live[1].length, 2);
});

test('an agent stopped from outside is failed, by TaskStop or by leaving the task list', () => {
  const bg = (...ids) => ({ background_tasks: ids.map(id => ({ id, type: 'subagent', status: 'running' })) });
  // by TaskStop
  let w = world();
  begin(w);
  startSubagent(w, 1, 'a1', 'lint-fix');
  w.hook(2, 'PostToolUse', tool('TaskStop', 't-stop', { task_id: 'a1' }, { message: 'stopped' }));
  assert.equal(w.node('a:a1').status, 'failed');
  assert.equal(w.node('a:a1').detail, 'stopped');
  // by vanishing from background_tasks without a SubagentStop
  w = world();
  begin(w);
  startSubagent(w, 1, 'a1', 'lint-fix');
  startSubagent(w, 1, 'a2', 'write-tests');
  w.hook(2, 'Stop', bg('a1', 'a2'));
  w.hook(3, 'SubagentStop', { ...agent('a2'), ...bg('a1', 'a2') });
  assert.equal(w.node('a:a1').status, 'working', 'still listed');
  w.hook(4, 'Stop', bg());
  assert.equal(w.node('a:a1').status, 'failed');
  assert.equal(w.node('a:a2').status, 'done', 'a normal finish is not turned into a failure');
});

test('a session started from a proposal card links by prompt hash, behind a system reminder', () => {
  const w = world();
  begin(w);
  w.hook(1, 'PostToolUse', tool('mcp__ccd_session__start_session', 't-prop', { ...spawnInput, initiation: 'own_initiative' },
    [{ type: 'text', text: 'Proposed "api-refactor" (task_id: task_abc123). The user sees a card.' }]));
  const reminder = '<system-reminder>\nLinked sessions now: none.\n</system-reminder>\n\n';
  w.hook(300, 'UserPromptSubmit', { prompt: reminder + wrapped(TASK) }, KID);
  const kid = w.node(`s:${KID}`);
  assert.equal(kid.parent, `s:${SID}`);
  assert.equal(kid.link, 'hook');
  assert.equal(kid.name, 'api-refactor');
});

// ---- downtime, waits and what has been heard from (SCHEMA.md section 9) ----

const server = (w, at, ev, more = {}) => w.push({ v: 1, ts: T0 + at * 1000, src: 'server', ev, ...more });
const ms = at => T0 + at * 1000;

test('a downtime is read from a ServerStart, with or without alive, and from a Gap', () => {
  const w = world();
  server(w, 0, 'ServerStart', { alive: ms(-50) }); // the first event of a log: none, whatever it says
  w.hook(10, 'UserPromptSubmit', { prompt: 'x' });
  w.tick(400); // never logged, so it is not the last logged event
  server(w, 500, 'ServerStart');
  server(w, 1000, 'ServerStart', { alive: ms(600) });
  server(w, 1100, 'ServerStart', { alive: ms(20) }); // older than the last event: that one counts
  server(w, 1200, 'ServerStart', { alive: ms(9999) }); // after the start itself: not believed
  server(w, 1300, 'ServerStart', { alive: 'soon' });
  server(w, 2000, 'Gap', { from: ms(1500) });
  server(w, 2100, 'Gap', { from: ms(1700) }); // the log went on after `from`
  server(w, 2100.999, 'ServerStart'); // under a second
  server(w, 2200, 'ServerStart', { alive: ms(2199.5) });
  server(w, 2300, 'Gap'); // says nothing
  w.hook(2400, 'Gap', { from: ms(0) }); // a hook that borrows the name is not the server
  assert.deepEqual(w.state.downs.map(d => [d.why, (d.from - T0) / 1000, (d.to - T0) / 1000]), [
    ['stopped', 10, 500],
    ['stopped', 600, 1000],
    ['stopped', 1000, 1100],
    ['stopped', 1100, 1200],
    ['stopped', 1200, 1300],
    ['asleep', 1500, 2000],
    ['asleep', 2000, 2100],
  ]);
  assert.equal(w.state.firstTs, ms(0));
});

test('a Gap without a sid changes no node', () => {
  const w = world();
  begin(w);
  startSubagent(w, 1, 'a1', 'map');
  const before = JSON.stringify(w.snap().nodes);
  server(w, 90, 'Gap', { from: ms(2) });
  assert.equal(JSON.stringify(w.snap().nodes), before);
});

test('each stay in waiting is one wait, from the event that began it to the one that ended it', () => {
  const w = world();
  begin(w);
  w.hook(1, 'PreToolUse', tool('Bash', 'b', { command: 'deploy --token abc123' }));
  w.hook(2, 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'deploy --token abc123' } });
  w.hook(5, 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'deploy' } });
  w.hook(6, 'Notification', { notification_type: 'permission_prompt', message: 'asks' });
  w.hook(8, 'PreToolUse', tool('Read', 'r', { file_path: 'a.txt' }));
  assert.deepEqual([w.state.waits.length, w.state.openWaits.size], [0, 1]);
  w.hook(30, 'PostToolUse', tool('Bash', 'b', { command: 'deploy --token abc123' }));
  assert.equal(w.state.openWaits.size, 0);
  const [wait] = w.state.waits;
  assert.deepEqual(wait, {
    id: `s:${SID}`, app: 'claude', from: ms(2), to: ms(30), cut: false,
    start: { ev: 'PermissionRequest', tool: 'Bash', text: 'Bash: deploy --token [redacted]' },
    end: { ev: 'PostToolUse', tool: 'Bash', text: 'Bash: deploy --token [redacted]' },
  });
  const listed = nodeDetail(w.state, `s:${SID}`).events;
  for (const half of [wait.start, wait.end]) assert.ok(listed.some(e => e.ev === half.ev && e.text === half.text));
  w.hook(40, 'PermissionRequest', { tool_name: 'Edit', tool_input: { file_path: 'a.txt' } });
  w.hook(50, 'PermissionDenied', { tool_name: 'Edit', tool_input: { file_path: 'a.txt' } });
  assert.deepEqual(w.state.waits.map(x => [x.from, x.to, x.end.ev]), [[ms(2), ms(30), 'PostToolUse'], [ms(40), ms(50), 'PermissionDenied']]);
});

test('a downtime ends every open wait for counting, and leaves the tree alone', () => {
  const w = world();
  begin(w);
  startSubagent(w, 1, 'a1', 'map');
  w.hook(2, 'PermissionRequest', { ...agent('a1'), ...tool('Bash', undefined, { command: 'ls' }) });
  w.hook(3, 'PermissionRequest', tool('Bash', undefined, { command: 'ls' }));
  server(w, 100, 'ServerStart', { alive: ms(50) });
  assert.deepEqual(w.state.waits.map(x => [x.id, x.from, x.to, x.cut, x.end]), [
    ['a:a1', ms(2), ms(50), true, { ev: 'Down', why: 'stopped' }],
    [`s:${SID}`, ms(3), ms(50), true, { ev: 'Down', why: 'stopped' }],
  ]);
  assert.deepEqual([w.node('a:a1').status, w.node('a:a1').waitingSince], ['waiting', ms(2)]);
  w.hook(200, 'PreToolUse', { ...agent('a1'), ...tool('Read', 'r', { file_path: 'x' }) });
  server(w, 300, 'Gap', { from: ms(210) });
  w.hook(400, 'PostToolUse', { ...agent('a1'), ...tool('Read', 'r', { file_path: 'x' }) });
  assert.deepEqual([w.state.waits.length, w.state.openWaits.size], [2, 0], 'that stay is not counted again');
  w.hook(500, 'PermissionRequest', { ...agent('a1'), ...tool('Bash', undefined, { command: 'ls' }) });
  w.hook(510, 'SubagentStop', agent('a1'));
  assert.deepEqual(w.state.waits.at(-1).to - w.state.waits.at(-1).from, 10_000);
});

test('a wait ends with its node, however that happens, and never before it began', () => {
  const w = world();
  begin(w);
  startSubagent(w, 1, 'a1', 'map');
  w.hook(2, 'PermissionRequest', { ...agent('a1'), ...tool('Bash', undefined, { command: 'ls' }) });
  w.hook(9, 'SessionEnd', { reason: 'exit' });
  assert.deepEqual(w.state.waits.map(x => [x.id, x.to, x.end.ev, x.end.text]), [['a:a1', ms(9), 'SessionEnd', 'exit']]);

  // a Codex thread that turns out to be plumbing while it waits: its node goes, the wait is kept
  const thread = '019a0000-0000-7000-8000-000000000001';
  const hook = normalize({ _app: 'codex', hook_event_name: 'PermissionRequest', session_id: thread, tool_name: 'Bash' }, ms(20));
  w.push(hook);
  const record = { v: 1, ts: ms(25), at: ms(15), src: 'codex', app: 'codex', sid: thread, parentSid: SID };
  w.push({ ...record, ev: 'TurnStart' });
  assert.equal(w.state.openWaits.size, 1, 'what the file says happened before the question does not end it');
  w.push({ ...record, ev: 'SessionStart', helper: 'guardian_review' });
  assert.equal(w.node(`s:${thread}`), undefined);
  // the record's own time is before the wait began: the wait ends where it began
  assert.deepEqual([w.state.waits.at(-1).id, w.state.waits.at(-1).app, w.state.waits.at(-1).from, w.state.waits.at(-1).to],
    [`s:${thread}`, 'codex', ms(20), ms(20)]);
  assert.equal(w.state.openWaits.size, 0);
  assert.ok(w.state.gone.get(`s:${thread}`).name, 'its name is kept for the receipt');
});

test('a wait closed by the tool\'s own report ends where the tool began, and the tree goes by the event', () => {
  const w = world();
  begin(w);
  const input = { command: 'npm run build' };
  const ask = at => w.hook(at, 'PermissionRequest', { tool_name: 'Bash', tool_input: input });
  const report = (at, ev, more) => w.hook(at, ev, { ...tool('Bash', 'b', input), ...more });
  const span = () => [w.state.waits.at(-1).from, w.state.waits.at(-1).to];
  const node = () => w.node(`s:${SID}`);

  // a prompt open for 20 s, then a command of ten minutes: the wait is the 20 s
  ask(10);
  w.tick(600);
  assert.deepEqual([node().status, w.state.openWaits.size], ['waiting', 1], 'nothing has said it was answered');
  report(630, 'PostToolUse', { duration_ms: 600_000 });
  assert.deepEqual(span(), [ms(10), ms(30)]);
  assert.deepEqual(w.state.waits.at(-1).end, { ev: 'PostToolUse', tool: 'Bash', text: 'Bash: npm run build' });
  assert.deepEqual([node().status, node().lastEventAt], ['working', ms(630)]);

  ask(700);
  report(720, 'PostToolUseFailure', { duration_ms: 5_000, error: 'exit code 1' });
  assert.deepEqual(span(), [ms(700), ms(715)]);

  // a run longer than the whole stay: nothing was waited, and the wait is still there
  ask(800);
  report(810, 'PostToolUse', { duration_ms: 60_000 });
  assert.deepEqual(span(), [ms(800), ms(800)]);
  assert.equal(w.state.waits.length, 3);

  // nothing to take off
  for (const [at, more] of [[900, {}], [1000, { duration_ms: 0 }], [1100, { duration_ms: -5 }]]) {
    ask(at);
    report(at + 40, 'PostToolUse', more);
    assert.deepEqual(span(), [ms(at), ms(at + 40)], JSON.stringify(more));
  }
  // only a PostToolUse or a PostToolUseFailure says how long the tool ran
  ask(1200);
  report(1240, 'PermissionDenied', { duration_ms: 30_000 });
  assert.deepEqual(span(), [ms(1200), ms(1240)]);

  // the same for a record read from a Codex file, by the record's own time
  const thread = '019a0000-0000-7000-8000-000000000001';
  w.push(normalize({ _app: 'codex', hook_event_name: 'PermissionRequest', session_id: thread, tool_name: 'Bash' }, ms(2000)));
  w.push({
    v: 1, ts: ms(2101), at: ms(2100), src: 'codex', app: 'codex', ev: 'PostToolUse', sid: thread,
    tool: { name: 'Shell', id: 'c1', summary: 'make', ms: 50_000 },
  });
  assert.deepEqual(span(), [ms(2000), ms(2050)]);
});

test('replaying a log twice gives the same waits and downtimes', () => {
  const w = world();
  begin(w);
  w.hook(1, 'PermissionRequest', tool('Bash', undefined, { command: 'a' }));
  w.hook(5, 'Stop');
  w.hook(6, 'PermissionRequest', tool('Bash', undefined, { command: 'b' }));
  server(w, 100, 'ServerStart', { alive: ms(40) });
  const again = () => {
    const state = createState();
    for (const e of w.log) apply(state, e);
    return [state.waits, state.downs, [...state.openWaits], state.heard];
  };
  assert.deepEqual(again(), [w.state.waits, w.state.downs, [], w.state.heard]);
  assert.deepEqual(again(), again());
  assert.equal(w.state.waits.length, 2);
});

test('heard says which real events have arrived from each tool', () => {
  const w = world();
  server(w, 0, 'ServerStart');
  w.tokens(1, `s:${SID}`, 5);
  server(w, 2, 'Config', { codex: true });
  assert.deepEqual(w.state.heard, { claude: { hook: null }, codex: { hook: null, files: null, ask: null } });
  w.hook(3, 'SessionStart', { source: 'startup' });
  w.hook(4, 'UserPromptSubmit', { prompt: 'x' });
  assert.deepEqual(w.state.heard.claude.hook, { first: ms(3), last: ms(4), count: 2 });
  const thread = '019a0000-0000-7000-8000-000000000001';
  w.push({ v: 1, ts: ms(5), at: ms(4), src: 'codex', app: 'codex', ev: 'SessionStart', sid: thread });
  assert.deepEqual(w.state.heard.codex, { hook: null, files: { first: ms(5), last: ms(5), count: 1 }, ask: null });
  w.push(normalize({ _app: 'codex', hook_event_name: 'SessionStart', session_id: thread }, ms(6)));
  assert.deepEqual([w.state.heard.codex.hook.count, w.state.heard.codex.ask], [1, null]);
  w.push(normalize({ _app: 'codex', hook_event_name: 'PermissionRequest', session_id: thread, tool_name: 'Bash' }, ms(7)));
  assert.deepEqual(w.state.heard.codex.hook, { first: ms(6), last: ms(7), count: 2 });
  assert.deepEqual(w.state.heard.codex.ask, { first: ms(7), last: ms(7), count: 1 });
  assert.equal(w.state.heard.claude.hook.count, 2, 'a Codex hook is not Claude\'s');
});

// ---- ToolStart: the transcript says that an approved tool began to run (SCHEMA.md 9.2) ----

const started = (w, at, id, node = `s:${SID}`) => w.push({
  v: 1, ts: ms(at + 1), src: 'transcript', ev: 'ToolStart', node, tool: { id, name: 'Bash' }, at: ms(at),
});
const BUILD = { command: 'npm run build --token abc123' };
// a call that needs a yes: PreToolUse names it, then the prompt
const prompted = (w, at, id) => {
  w.hook(at, 'PreToolUse', tool('Bash', id, BUILD));
  w.hook(at, 'PermissionRequest', { tool_name: 'Bash', tool_input: BUILD });
};

test('ToolStart ends the wait of the node that waits about that tool call, and of no other', () => {
  const w = world();
  begin(w);
  prompted(w, 2, 'b1');
  const node = () => w.node(`s:${SID}`);
  const seen = () => JSON.stringify([w.snap().nodes, w.state.waits, nodeDetail(w.state, `s:${SID}`).events]);
  const before = seen();
  started(w, 3, 'another');
  started(w, 3, 'b1', 's:nobody');
  assert.equal(seen(), before);
  w.hook(5, 'ToolStart', {}); // a hook that borrows the name is not the server
  assert.equal(node().status, 'waiting');
  assert.deepEqual([w.state.waits.length, w.state.openWaits.size], [0, 1]);
  started(w, 8, 'b1');
  assert.deepEqual([node().status, node().waitingSince, node().detail, node().tool.id, node().lastEventAt], ['working', null, '', 'b1', ms(8)]);
  assert.deepEqual(w.state.waits, [{
    id: `s:${SID}`, app: 'claude', from: ms(2), to: ms(8), cut: false,
    start: { ev: 'PermissionRequest', tool: 'Bash', text: 'Bash: npm run build --token [redacted]' },
    end: { ev: 'ToolStart', tool: 'Bash', text: 'Bash began to run' },
  }]);
  assert.equal(nodeDetail(w.state, `s:${SID}`).events[0].text, 'Bash began to run');
  const after = seen();
  started(w, 9, 'b1'); // not waiting: nothing to do
  assert.equal(seen(), after);
  const again = createState();
  for (const e of w.log) apply(again, e);
  assert.deepEqual([again.waits, snapshot(again, ms(100))], [w.state.waits, w.snap()], 'replay gives the same');
});

test('a ToolStart for a subagent, one from before the wait, and one after a downtime', () => {
  const w = world();
  begin(w);
  startSubagent(w, 1, 'a1', 'map');
  w.hook(2, 'PreToolUse', { ...agent('a1'), ...tool('Bash', 's1', BUILD) });
  w.hook(3, 'PermissionRequest', { ...agent('a1'), ...tool('Bash', undefined, BUILD) });
  started(w, 9, 's1'); // the session has no such tool
  assert.equal(w.node('a:a1').status, 'waiting');
  started(w, 1, 's1', 'a:a1');
  assert.deepEqual([w.node('a:a1').status, w.state.waits.at(-1).from, w.state.waits.at(-1).to], ['working', ms(3), ms(3)], 'never before its start');
  prompted(w, 20, 'b1');
  server(w, 100, 'ServerStart', { alive: ms(50) });
  started(w, 110, 'b1');
  assert.equal(w.node(`s:${SID}`).status, 'working', 'the light goes off even though the wait was cut');
  assert.deepEqual([w.state.waits.length, w.state.waits.at(-1).to, w.state.waits.at(-1).cut], [2, ms(50), true]);
});

test('the tool\'s own report can move a ToolStart\'s wait back, never forward', () => {
  const w = world();
  begin(w);
  // a prompt at t+10, the transcript's line at t+20, the report at t+120
  const round = (t, id, more, between = () => {}) => {
    prompted(w, t + 10, id);
    started(w, t + 20, id);
    const wait = w.state.waits.at(-1);
    between();
    w.hook(t + 120, 'PostToolUse', { ...tool('Bash', id, BUILD), ...more });
    return [(wait.from - T0) / 1000 - t, (wait.to - T0) / 1000 - t];
  };
  assert.deepEqual(round(0, 'b1', { duration_ms: 105_000 }), [10, 15]);
  assert.deepEqual(round(200, 'b2', { duration_ms: 20_000 }), [10, 20], 'a later moment does not replace the line\'s');
  assert.deepEqual(round(400, 'b3', { duration_ms: 500_000 }), [10, 10], 'never before the wait began');
  assert.deepEqual(round(600, 'b4', {}), [10, 20]);
  assert.deepEqual(round(800, 'b5', { duration_ms: 0 }), [10, 20]);
  // another tool's report leaves it alone
  assert.deepEqual(round(1000, 'b6', { duration_ms: 110_000, tool_use_id: 'other' }), [10, 20]);
  // and once the node has waited again, the earlier wait is not its latest
  assert.deepEqual(round(1200, 'b7', { duration_ms: 115_000 }, () => {
    w.hook(1230, 'PermissionRequest', { tool_name: 'Edit', tool_input: { file_path: 'a' } });
    w.hook(1240, 'PermissionDenied', { tool_name: 'Edit', tool_input: { file_path: 'a' } });
  }), [10, 20]);
  // a failed call reports its run time too
  prompted(w, 1410, 'b8');
  started(w, 1420, 'b8');
  w.hook(1520, 'PostToolUseFailure', { ...tool('Bash', 'b8', BUILD), duration_ms: 104_000, error: 'exit code 1' });
  assert.equal(w.state.waits.at(-1).to, ms(1416));
});

// ---- waitCut: the node still says waiting, and nobody is counting (SCHEMA.md 9.2) ----

// every Node the three snapshot builders make of this state, as "id:waitCut" for those that have the field
const cutMarks = w => {
  const nodes = [
    ...w.snap(1000).nodes,
    ...[...w.state.runs.keys()].flatMap(id => runTree(w.state, id).nodes),
    ...[...w.state.nodes.keys()].map(id => nodeDetail(w.state, id).node),
  ];
  return [...new Set(nodes.filter(n => 'waitCut' in n).map(n => `${n.id}:${n.waitCut}`))].sort();
};
const bashAsk = (w, at, extra = {}) => w.hook(at, 'PermissionRequest', { ...extra, ...tool('Bash', undefined, { command: 'ls' }) });

test('waitCut marks a waiting node whose stay a downtime cut, until it leaves waiting or is asked again', () => {
  const w = world();
  begin(w);
  startSubagent(w, 1, 'a1', 'map');
  startSubagent(w, 1, 'a2', 'read');
  bashAsk(w, 2, agent('a1'));
  bashAsk(w, 3);
  assert.deepEqual(cutMarks(w), [], 'no downtime: never');
  server(w, 100, 'ServerStart', { alive: ms(50) });
  assert.deepEqual(cutMarks(w), ['a:a1:true', `s:${SID}:true`]);
  w.hook(110, 'Notification', { notification_type: 'permission_prompt' });
  assert.deepEqual(cutMarks(w), ['a:a1:true', `s:${SID}:true`], 'a reminder begins no wait');
  bashAsk(w, 120);
  assert.deepEqual(cutMarks(w), ['a:a1:true'], 'a new counted wait');
  w.hook(130, 'PostToolUse', { ...agent('a1'), ...tool('Bash', 'x', { command: 'ls' }) });
  assert.deepEqual(cutMarks(w), []);
  bashAsk(w, 140, agent('a2'));
  assert.deepEqual(cutMarks(w), []);
  server(w, 300, 'Gap', { from: ms(200) });
  assert.deepEqual(cutMarks(w), ['a:a2:true', `s:${SID}:true`]);
});

test('asked again after a cut, the node\'s clock starts with the new question, as the feed\'s wait does', () => {
  const w = world();
  begin(w);
  const node = () => w.node(`s:${SID}`);
  bashAsk(w, 10);
  bashAsk(w, 20);
  assert.equal(node().waitingSince, ms(10), 'the same wait: the clock stays');
  server(w, 100, 'ServerStart', { alive: ms(50) });
  w.hook(110, 'Notification', { notification_type: 'permission_prompt' });
  assert.deepEqual([node().waitingSince, cutMarks(w)], [ms(10), [`s:${SID}:true`]], 'a reminder moves nothing');
  bashAsk(w, 200);
  assert.deepEqual([node().status, node().waitingSince, cutMarks(w)], ['waiting', ms(200), []]);
  assert.equal(w.snap(260).nodes[0].waitingSince, ms(200));
  const open = waitList(w.state, { now: ms(260) }).items.find(i => i.type === 'wait' && i.open);
  assert.deepEqual([open.from, open.ms], [ms(200), 60_000]);
  bashAsk(w, 230);
  assert.equal(node().waitingSince, ms(200));
});

test('a closed run\'s copy is marked only if its own stay was cut', () => {
  const ended = () => {
    const w = world();
    begin(w);
    spawnSession(w, 1);
    w.hook(2, 'UserPromptSubmit', { prompt: wrapped(TASK) }, KID);
    w.hook(3, 'PermissionRequest', tool('Bash', undefined, { command: 'ls' }), KID);
    w.hook(4, 'SessionEnd', { reason: 'exit' });
    const [run] = [...w.state.runs.keys()];
    const kid = () => runTree(w.state, run).nodes.find(n => n.id === `s:${KID}`);
    assert.equal(kid().status, 'waiting', 'the run closed while the child waited');
    return { w, kid };
  };
  // answered later, with no downtime: the copy still says waiting, and nothing was cut
  const calm = ended();
  calm.w.hook(10, 'PostToolUse', tool('Bash', 'x', { command: 'ls' }), KID);
  assert.ok(!('waitCut' in calm.kid()));
  // cut after the run closed, then answered: the copy is marked
  const cut = ended();
  server(cut.w, 100, 'ServerStart', { alive: ms(50) });
  assert.equal(cut.kid().waitCut, true);
  cut.w.hook(110, 'PostToolUse', tool('Bash', 'x', { command: 'ls' }), KID);
  assert.equal(cut.kid().waitCut, true);
});

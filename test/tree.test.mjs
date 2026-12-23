import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { normalize, redact } from '../lib/normalize.mjs';
import { apply, createState, nodeDetail, runList, runTree, snapshot } from '../lib/tree.mjs';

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

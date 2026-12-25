// Writes sample/events.jsonl: the made-up run a new user can look at before connecting anything (SCHEMA.md 7.7).
//
//   node scripts/make-sample.mjs
//
// Everything in it is invented: the project, the files, the ids. Claude Code events go through normalize(), so
// the sample always has the shape a real log has. The output is the same on every run.
//
// The waits, by hand (SCHEMA.md 9.3), in seconds from the first event. test/stats.test.mjs checks them.
//
//   the root             96 to 116      20 s
//   the schema review   108 to 128      20 s, 8 of them inside the root's wait: 12 s counted
//   the schema review   149, still open  90 s at the last event (239)
//
// The first two end where the approved command began, not where it finished: its PostToolUse comes 4.2 s and
// 0.2 s after the yes, and says it ran that long.
//
// At the last event: 20 + 12 + 90 = 122 s of waiting in 3 waits, the longest 90 s. The server moves the sample
// to end 20 s before it builds it, so there the figure is 142 s, the longest 110 s, and both go on rising.
// All three are Claude's, and there is no downtime.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { codexTool, normalize } from '../lib/normalize.mjs';

const T0 = 1_790_000_000_000; // the server moves the times, so only their distances matter
const FOLDER = '/home/demo/plumwick';
const ROOT = '5a11ad00-0000-4000-8000-000000000001';
const CODEX = '019a0000-0000-7000-8000-000000000002';
const SCOUT = '019a0000-0000-7000-8000-000000000003';
const OPUS = 'claude-opus-5-6';
const SONNET = 'claude-sonnet-5-6';
const HAIKU = 'claude-haiku-5-5';
const GPT = 'gpt-5.4';

// A small fixed random source: uneven enough to look alive, the same every time.
let seed = 7;
const random = (from, to) => {
  seed = (seed * 16807) % 2147483647;
  return from + (seed / 2147483647) * (to - from);
};

const log = [];
const add = (at, e) => log.push({ v: 1, ts: Math.round(T0 + at * 1000), ...e });
let calls = 0;

// ---- Claude Code ----

const main = { model: OPUS, effort: 'high', node: `s:${ROOT}` };
const agent = (aid, type, model, name, effort = 'medium') => ({ aid, type, model, name, effort, node: `a:${aid}` });

function hook(at, who, ev, more = {}) {
  const e = normalize({
    hook_event_name: ev, session_id: ROOT, cwd: FOLDER, permission_mode: 'default',
    model: who.model, effort: { level: who.effort },
    ...(who.aid && { agent_id: who.aid, agent_type: who.type }), ...more,
  }, 0);
  log.push({ ...e, ts: Math.round(T0 + at * 1000) });
}

const toolFields = (name, input) => ({ tool_name: name, tool_input: input, tool_use_id: `toolu_sample${String(++calls).padStart(3, '0')}` });

// One tool call. Without a length it is still running when the sample ends.
function use(at, who, name, input, seconds, { error, response = {} } = {}) {
  const fields = toolFields(name, input);
  hook(at, who, 'PreToolUse', fields);
  if (seconds === undefined) return;
  const end = { ...fields, duration_ms: Math.round(seconds * 1000) };
  if (error) hook(at + seconds, who, 'PostToolUseFailure', { ...end, error });
  else hook(at + seconds, who, 'PostToolUse', { ...end, tool_response: response });
}

function launch(at, caller, child) {
  const input = { description: child.name, subagent_type: child.type, prompt: 'made up' };
  const fields = toolFields('Agent', input);
  hook(at, caller, 'PreToolUse', fields);
  hook(at + 0.2, { ...child, model: undefined, effort: undefined }, 'SubagentStart');
  hook(at + 0.4, caller, 'PostToolUse', { ...fields, tool_response: { status: 'async_launched', agentId: child.aid } });
}

// Spreads tool calls over a stretch of time: [name, input] or [name, input, { error }].
function work(who, from, to, list, run = use) {
  const step = (to - from) / list.length;
  list.forEach(([name, input, options], i) => {
    const start = from + i * step + random(0, step * 0.25);
    run(start, who, name, input, step * random(0.3, 0.65), options);
  });
}

// ---- Codex: read from its session file, so each event is logged a moment after it happened ----

const read = new Map(); // thread -> when its last event was logged: a file is read in order
function codex(at, sid, ev, more = {}) {
  const logged = Math.max(at + random(0.2, 0.9), (read.get(sid) ?? 0) + 0.001);
  read.set(sid, logged);
  add(logged, { src: 'codex', app: 'codex', ev, sid, at: Math.round(T0 + at * 1000), ...more });
}

function codexUse(at, who, name, input, seconds, { error } = {}) {
  const tool = { ...codexTool(name, input), id: `call_sample${String(++calls).padStart(3, '0')}` };
  codex(at, who.sid, 'PreToolUse', { tool });
  if (seconds === undefined) return;
  const ms = Math.round(seconds * 1000);
  codex(at + seconds, who.sid, error ? 'PostToolUseFailure' : 'PostToolUse', { tool: { ...tool, ms, ...(error && { error }) } });
}

// ---- tokens: rising in uneven steps to a final figure ----

function tokens(who, from, to, total, every = 7) {
  let done = 0;
  let msgs = 0;
  const steps = Math.max(2, Math.round((to - from) / every));
  for (let i = 1; i <= steps; i++) {
    done = i === steps ? 1 : Math.min(0.97, done + random(0.5, 1.5) / steps);
    const at = from + ((to - from) * i) / steps;
    const sum = total * done;
    const figure = { in: sum * 0.006, out: sum * 0.034, cw: who.sid ? 0 : sum * 0.12, cr: sum * (who.sid ? 0.72 : 0.84), msgs: msgs += 1 + (i % 3) };
    if (who.sid) figure.in = sum * 0.246; // Codex reports what was not cached as plain input
    for (const key of Object.keys(figure)) figure[key] = Math.round(figure[key]);
    if (who.sid) codex(at, who.sid, 'Tokens', { node: `s:${who.sid}`, tokens: figure });
    else add(at, { src: 'transcript', ev: 'Tokens', node: who.node, tokens: figure });
  }
}

// ---- the story: a team of agents adds an offline mode to a made-up notes app, Plumwick ----

const mapper = agent('a5a0000000000001', 'Explore', HAIKU, 'Map the sync layer', 'low');
const queue = agent('a5a0000000000002', 'general-purpose', SONNET, 'Build the offline queue');
const settings = agent('a5a0000000000003', 'general-purpose', SONNET, 'Move settings to local storage');
const schema = agent('a5a0000000000004', 'db-reviewer', OPUS, 'Review the storage schema', 'high');
const edges = agent('a5a0000000000005', 'Explore', HAIKU, 'Find retry edge cases', 'low');
const guide = agent('a5a0000000000006', 'docs-writer', HAIKU, 'Write the offline guide', 'low');
const checks = [HAIKU, SONNET, HAIKU].map((model, i) => agent(`a5a000000000001${i}`, 'workflow-subagent', model, '', 'low'));
const file = name => `${FOLDER}/${name}`;

add(0, { src: 'server', ev: 'ServerStart' });
hook(0.5, main, 'SessionStart', { source: 'startup' });
hook(1, main, 'UserPromptSubmit', { prompt: 'Add an offline mode to Plumwick and get it ready to ship', session_title: 'Plumwick offline mode' });
add(2.5, { src: 'appfiles', ev: 'Surface', sid: ROOT, surface: 'cli', entrypoint: 'cli' });
work(main, 3, 15, [
  ['Read', { file_path: file('README.md') }],
  ['Glob', { pattern: 'src/sync/**/*.ts' }],
  ['mcp__plumwick-board__list_cards', { board: 'offline' }],
]);
tokens(main, 4, 238, 911_842, 9);

launch(16, main, mapper);
work(mapper, 17, 58, [
  ['Grep', { pattern: 'class SyncClient' }],
  ['Read', { file_path: file('src/sync/client.ts') }],
  ['Read', { file_path: file('src/sync/merge.ts') }],
  ['Grep', { pattern: 'fetch\\(' }],
  ['Read', { file_path: file('src/net/transport.ts') }],
  ['Bash', { command: 'git log --oneline -n 20 -- src/sync' }],
]);
tokens(mapper, 19, 59, 147_655, 6);
hook(60, mapper, 'SubagentStop');

launch(24, main, schema);
const review = [
  ['Read', { file_path: file('src/store/schema.sql') }],
  ['Read', { file_path: file('src/store/migrations/014_drafts.sql') }],
  ['Grep', { pattern: 'CREATE INDEX' }],
  ['Bash', { description: 'Show the tables', command: 'sqlite3 dev.db .schema' }],
  ['WebFetch', { url: 'https://docs.example.com/sqlite/partial-indexes', prompt: 'made up' }],
  ['Read', { file_path: file('src/store/drafts.ts') }],
  ['Write', { file_path: file('src/store/migrations/015_offline.sql') }],
  ['Edit', { file_path: file('src/store/schema.sql') }],
  ['Bash', { command: 'npm run lint -- src/store' }],
];
// in two stretches: in between it waits for a yes, and at the end it waits again
work(schema, 26, 106, review.slice(0, 6));
work(schema, 130, 146, review.slice(6));
tokens(schema, 28, 148, 386_217, 120 / 21);

launch(62, main, queue);
work(queue, 64, 104, [
  ['Read', { file_path: file('src/sync/client.ts') }],
  ['Write', { file_path: file('src/offline/queue.ts') }],
  ['Edit', { file_path: file('src/sync/client.ts') }],
  ['Bash', { command: 'npm test -- queue' }, { error: 'Exit code 1: 2 tests failed, 31 passed' }],
  ['Edit', { file_path: file('src/offline/queue.ts') }],
]);
launch(106, queue, edges);
work(edges, 107, 148, [
  ['Grep', { pattern: 'retryAfter' }],
  ['Read', { file_path: file('src/offline/queue.ts') }],
  ['Read', { file_path: file('src/net/backoff.ts') }],
  ['Grep', { pattern: 'AbortController' }],
  ['Read', { file_path: file('test/queue.test.ts') }],
]);
tokens(edges, 109, 149, 95_731, 6);
hook(150, edges, 'SubagentStop');
work(queue, 110, 228, [
  ['Read', { file_path: file('src/net/backoff.ts') }],
  ['Edit', { file_path: file('src/offline/queue.ts') }],
  ['Bash', { command: 'npm test -- queue' }],
  ['Write', { file_path: file('test/queue.retry.test.ts') }],
  ['Bash', { command: 'npm test -- queue.retry' }, { error: 'Exit code 1: 1 test failed, 8 passed' }],
  ['Edit', { file_path: file('src/offline/queue.ts') }],
  ['Bash', { command: 'npm test -- queue.retry' }],
  ['Edit', { file_path: file('src/sync/merge.ts') }],
]);
use(233, queue, 'Bash', { description: 'Run the whole suite', command: 'npm test' });
tokens(queue, 67, 239, 623_904, 8);

launch(66, main, settings);
work(settings, 68, 126, [
  ['Read', { file_path: file('src/settings/panel.tsx') }],
  ['Edit', { file_path: file('src/settings/panel.tsx') }],
  ['Edit', { file_path: file('src/settings/store.ts') }],
  ['Bash', { command: 'npm run typecheck' }, { error: 'Exit code 2: src/settings/store.ts(41,7): type error' }],
  ['Edit', { file_path: file('src/settings/store.ts') }],
  ['Bash', { command: 'npm run typecheck' }, { error: 'Exit code 2: src/settings/store.ts(58,3): type error' }],
]);
tokens(settings, 70, 127, 171_388, 7);
// Its task ended badly: the next event that lists the background tasks says so.
hook(131, main, 'Stop', { background_tasks: [
  { id: settings.aid, type: 'subagent', status: 'failed' },
  { id: queue.aid, type: 'subagent', status: 'running' },
  { id: schema.aid, type: 'subagent', status: 'running' },
] });

// Claude asks Codex for a second opinion, and Codex sends out a scout of its own.
const ask = { description: 'Ask Codex for a second opinion', command: 'codex-companion task "Look for races in the offline queue"' };
use(78, main, 'Bash', ask, 8);
const second = { sid: CODEX };
const scout = { sid: SCOUT };
const thread = { cwd: FOLDER, surface: 'plugin' };
codex(80, CODEX, 'SessionStart', thread);
codex(80.3, CODEX, 'AppId', { title: 'Look for races in the offline queue' });
codex(80.6, CODEX, 'TurnStart', { model: GPT, effort: 'high' });
codex(81, CODEX, 'UserPromptSubmit', { prompt: 'Look for races in the offline queue' });
work(second, 83, 118, [
  ['exec_command', { cmd: 'rg -n "enqueue|flush" src/offline' }],
  ['exec_command', { cmd: 'sed -n 1,160p src/offline/queue.ts' }],
  ['exec_command', { cmd: 'git diff --stat' }],
], codexUse);
codex(120, SCOUT, 'SessionStart', { ...thread, parentSid: CODEX, nick: 'scout' });
codex(120.4, SCOUT, 'TurnStart', { model: GPT, effort: 'medium' });
codex(120.8, SCOUT, 'UserPromptSubmit', { prompt: 'Trace every caller of flush()' });
work(scout, 122, 176, [
  ['exec_command', { cmd: 'rg -n "flush\\(" src test' }],
  ['exec_command', { cmd: 'sed -n 1,90p src/sync/client.ts' }],
  ['mcp__plumwick-board__read_card', {}],
  ['exec_command', { cmd: 'npm test -- flush' }],
], codexUse);
tokens(scout, 124, 177, 117_946, 7);
codex(178, SCOUT, 'Stop');
work(second, 126, 230, [
  ['exec_command', { cmd: 'sed -n 1,120p src/net/backoff.ts' }],
  ['exec_command', { cmd: 'npm test -- queue' }, { error: 'Exit code 1' }],
  ['apply_patch', { input: '*** Begin Patch\n*** Update File: src/offline/queue.ts\n*** Add File: test/queue.race.test.ts\n*** End Patch' }],
  ['exec_command', { cmd: 'npm test -- queue.race' }],
  ['exec_command', { cmd: 'git diff src/offline' }],
], codexUse);
codexUse(235, second, 'exec_command', { cmd: 'npm run bench -- offline' });
tokens(second, 84, 238, 401_573, 8);

// The root goes on when its helpers report back.
hook(136, main, 'UserPromptSubmit', { prompt: 'Carry on without the settings change, and start the release checks' });
use(139, main, 'Read', { file_path: file('src/settings/store.ts') }, 1.5);
const flow = toolFields('Workflow', { name: 'release-checks' });
hook(144, main, 'PreToolUse', flow);
hook(145, main, 'PostToolUse', { ...flow, tool_response: { status: 'async_launched', runId: 'wf_sample-001', workflowName: 'release-checks', taskId: 'wsample1' } });
const checkCalls = [
  [['Bash', { command: 'npm audit --omit=dev' }], ['Read', { file_path: file('package.json') }]],
  [['Bash', { command: 'npm run build' }], ['Bash', { command: 'du -sh dist' }], ['Read', { file_path: file('dist/manifest.json') }]],
  [['Grep', { pattern: 'TODO' }], ['Read', { file_path: file('CHANGELOG.md') }], ['Edit', { file_path: file('CHANGELOG.md') }]],
];
checks.forEach((who, i) => {
  const [from, to] = [146 + i * 0.4, [183, 204, 196][i]];
  hook(from, { ...who, model: undefined, effort: undefined }, 'SubagentStart');
  work(who, from + 2, to - 2, checkCalls[i]);
  tokens(who, from + 3, to - 1, [53_816, 132_459, 70_922][i], 7);
  // the schema review is still listed: an agent that drops out of this list counts as stopped, and its wait with it
  hook(to, who, 'SubagentStop', { background_tasks: [
    { id: 'wsample1', type: 'workflow', status: i === 1 ? 'completed' : 'running' },
    { id: schema.aid, type: 'subagent', status: 'running' },
  ] });
});

launch(158, main, guide);
work(guide, 160, 218, [
  ['Read', { file_path: file('docs/index.md') }],
  ['Skill', { skill: 'plain-language' }],
  ['Write', { file_path: file('docs/offline.md') }],
  ['WebSearch', { query: 'how to explain sync conflicts to users' }],
  ['Edit', { file_path: file('docs/offline.md') }],
]);
tokens(guide, 162, 219, 88_163, 7);
hook(220, guide, 'SubagentStop');
work(main, 162, 226, [
  ['Read', { file_path: file('src/offline/queue.ts') }],
  ['Bash', { description: 'See what changed', command: 'git status --short' }],
  ['Edit', { file_path: file('src/app/status-bar.tsx') }],
  ['Read', { file_path: file('docs/offline.md') }],
]);
use(231, main, 'Bash', { description: 'Check the app starts offline', command: 'npm run e2e -- offline' });

// The schema review wants to run something that needs a yes. Nobody has answered when the sample ends.
const migrate = toolFields('Bash', { description: 'Try the new migration', command: 'npm run migrate -- 015_offline' });
hook(148.9, schema, 'PreToolUse', migrate);
hook(149, schema, 'PermissionRequest', { tool_name: migrate.tool_name, tool_input: migrate.tool_input });
hook(155, schema, 'Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });

// Two calls that needed a yes and got it, one asked while the other was still waiting. They are written last, so
// that the calls above keep their numbers.
// Claude Code says nothing at the moment of the yes: the next event comes when the command has run.
function answered(asked, yes, ran, who, input) {
  const fields = toolFields('Bash', input);
  hook(asked - 0.1, who, 'PreToolUse', fields);
  hook(asked, who, 'PermissionRequest', { tool_name: fields.tool_name, tool_input: fields.tool_input });
  hook(yes + ran, who, 'PostToolUse', { ...fields, duration_ms: Math.round(ran * 1000), tool_response: {} });
}
answered(96, 116, 4.2, main, { description: 'Add the storage library', command: 'npm install idb-keyval' });
answered(108, 128, 0.2, schema, { description: 'Copy the dev database', command: 'cp dev.db dev-copy.db' });

const target = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'sample', 'events.jsonl');
mkdirSync(path.dirname(target), { recursive: true });
log.sort((a, b) => a.ts - b.ts);
const ords = new Map(); // each thread's file numbers its records from 0
for (const e of log.filter(x => x.src === 'codex')) {
  e.ord = ords.get(e.sid) ?? 0;
  ords.set(e.sid, e.ord + 1);
}
writeFileSync(target, log.map(e => `${JSON.stringify(e)}\n`).join(''));
console.log(`${log.length} events, ${(log.at(-1).ts - log[0].ts) / 1000} s, in ${target}`);

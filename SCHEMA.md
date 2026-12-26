# Contracts

Three contracts hold the dashboard together. The server and the page are built against this file.

1. **Log event**: what one hook payload becomes before it is stored. One JSON object per line in
   `events.jsonl` in the data folder (`CCDASH_DATA`, else `data/` beside `server.mjs` if a log is already there, else `~/.cc-dashboard/data`). The whole tree and the run history are rebuilt by replaying this file.
2. **Reducer rules**: how log events change the tree.
3. **Snapshot / HTTP API**: what the page receives.

Port: **58431** by default (`--port` or `CCDASH_PORT` change it), bound to `127.0.0.1` only.

---

## 1. Log event (v1)

`normalize(payload)` turns a raw hook payload into one log event. Raw payloads are never stored.
Absent fields are omitted, not written as null.

```jsonc
{
  "v": 1,
  "ts": 1798019900994,            // server receive time, epoch ms
  "src": "hook",                  // "hook" | "transcript" | "appfiles" | "server"
  "ev": "PreToolUse",             // hook_event_name, or a synthetic name (see below)
  "sid": "11111111-…",            // session_id (Claude Code id)
  "aid": "a1111111111111111",     // agent_id, only inside a subagent / workflow agent / teammate
  "atype": "Explore",             // agent_type
  "prompt_id": "33333333-…",
  "cwd": "C:\\…",
  "tpath": "C:\\…\\<sid>.jsonl",  // transcript_path
  "atpath": "C:\\…\\agent-<aid>.jsonl", // agent_transcript_path (SubagentStop)
  "model": "claude-haiku-5-5",
  "effort": "low",                // effort.level
  "pmode": "auto",                // permission_mode
  "title": "Example task",           // session_title when the payload has one (spawned sessions have none), max 120

  // tool events: PreToolUse, PostToolUse, PostToolUseFailure, PermissionRequest, PermissionDenied
  "tool": {
    "name": "Bash",
    "id": "toolu_…",              // tool_use_id (absent on PermissionRequest)
    "summary": "echo example-1",  // see "Tool summaries"
    "ms": 234,                    // duration_ms
    "error": "Exit code 1 …",     // PostToolUseFailure, max 160 chars, redacted
    "interrupt": false,           // is_interrupt
    "target": "a8888888888888888" // TaskStop only: the id of the background task it stops
  },

  // only when the tool call spawns something (Agent, Workflow, start_session)
  "spawn": {
    "kind": "agent",              // "agent" | "workflow" | "session"
    "phase": "post",              // "pre" (PreToolUse) | "post" (PostToolUse) | "failed" (PostToolUseFailure)
    "agentId": "a111…",           // agent: tool_response.agentId
    "subagentType": "Explore",    // agent: tool_input.subagent_type
    "description": "Example subagent", // agent: tool_input.description, max 120
    "status": "async_launched",   // agent/workflow: tool_response.status
    "runId": "wf_00000000-001",   // workflow
    "workflowName": "example-flow", // workflow
    "transcriptDir": "C:\\…",     // workflow
    "childAppId": "local_bbbb…",  // session: parsed from the response text
    "title": "Example child task", // session: tool_input.title or parsed from the response text
    "name": "child-task",    // session: tool_input.name or parsed
    "proposalId": "task_0000…",   // session: tool_input.proposal_id (starting a card proposed earlier)
    "taskId": "task_0000…",       // session: parsed from a "Proposed … (task_id: …)" response.
                                  // workflow: tool_response.taskId, the id used in background_tasks
    "promptHash": "9f2c…",        // session: sha1 of tool_input.prompt, trimmed. The prompt itself is not stored.
    "started": true               // session: true only when the response text says "Started session"
  },

  "prompt": "first line of the prompt, max 120 chars",   // UserPromptSubmit

  // UserPromptSubmit whose prompt is the wrapper the app puts around the first prompt of a spawned session:
  //   Background (from the session that started this one):\n…\n\nTask:\n<task>\n\nShared notes folder for this
  //   group of sessions (…): C:\…\side-session-notes\local_<id>
  "child": {
    "taskHash": "9f2c…",          // sha1 of the text between "Task:" and the "Shared notes folder" line, trimmed
    "groupAppId": "local_aaaa…",  // from the side-session-notes path: app id of the root of this group
    "firstLine": "first line of the task, max 120"   // also used as "prompt" for these events
  },

  // UserPromptSubmit on a parent whose prompt contains the app's hand-back note:
  //   The session "<title>" you started (local_<id>) finished a turn. Its Claude Code session is <uuid>.
  //   The session "<title>" you started (local_<id>) failed to start (…)
  "notes": [ { "childAppId": "local_bbbb…", "childSid": "22222222-…", "failedToStart": false } ],

  // UserPromptSubmit carrying the app's <task-notification> blocks: how a background agent or
  // workflow ended (completed, killed, failed, …)
  "tasks": [ { "id": "a8888888888888888", "status": "killed" } ],
  "notif": { "type": "permission_prompt", "message": "max 160 chars" },  // Notification
  "start": { "source": "startup" },                       // SessionStart
  "end": { "reason": "…" },                               // SessionEnd
  "fail": { "error": "max 160 chars" },                   // StopFailure
  "bg": [ { "id": "a999…", "type": "subagent", "status": "running" } ],   // Stop / SubagentStop background_tasks
  "task": { "id": "…", "subject": "max 120", "teammate": "…", "team": "…" } // TaskCreated/Completed, TeammateIdle
}
```

### Synthetic events (written by the server, replayed like any other)

| `ev` | `src` | Extra fields | Meaning |
|---|---|---|---|
| `ServerStart` | `server` | | The server started. Nothing happened between the previous event and this one that the log knows about. |
| `Tokens` | `transcript` | `node` (node id), `tokens: {in,out,cw,cr,msgs}`, `helpers: {total, agents}` (sessions only), `partial: true` when a line failed to parse | Cumulative usage of one node, counted once per `message.id`. `helpers` is the summed usage of agent transcripts in the session's `subagents` folder that belong to no node. Written only when the totals change. |
| `Link` | `appfiles` | `sid` (child), `appId`, `parentAppId`, `parentSid` | The undocumented files say which session spawned `sid`. Any field may be missing. |
| `AppId` | `appfiles` | `sid`, `appId`, `title` (optional) | Maps a Claude Code session id to the app's id. `title` is the app's own title for the session, used as its name when hooks have supplied none. |
| `Tick` | none | `ts` | Never logged. Applies the time-based rules (placeholder expiry, run closing) while live; replay applies the same rules at each event's `ts` and once at the end. |

### Tool summaries (the secrets rule)

Tool inputs can contain secrets. Only `tool.summary` is stored: one line, at most **100 characters**,
built from one known field per tool and then redacted. For a failed call, `tool.error` is stored too:
at most 160 characters of the error text, redacted the same way. Nothing else from `tool_response` is
stored except the spawn fields above.

| Tool | Field used |
|---|---|
| Bash, PowerShell | `command` (or `description` when present, followed by the command) |
| Read, Edit, Write, NotebookEdit | `file_path` |
| Glob, Grep | `pattern` |
| WebFetch | `url` with the query string removed |
| WebSearch | `query` |
| Agent | `description` |
| Workflow | `name`, else `"inline script"` |
| Skill | `skill` |
| AskUserQuestion | first question's `header` |
| `mcp__*` and anything else | no input at all; summary is empty |

Redaction, applied to every stored free-text field (`summary`, `error`, `prompt`, `notif.message`,
titles and descriptions), replaces each of these with `[redacted]`:

- the value part of `key=value` / `key: value` where the key matches
  `/(pass(word)?|secret|token|api[_-]?key|authorization|bearer|credential)/i`
- anything after `Bearer `
- well-known key shapes of any length: `sk-…`, `pk-…`, `ghp_…`, `xoxb-…`, `AKIA…`
- any unbroken run of 32+ characters from `[A-Za-z0-9_\-+=]` that mixes letters and digits and is not
  a session id (a uuid, with or without the `local_` prefix). Slashes break a run, so file paths
  survive.
- the value after a flag whose name ends in password, secret, token, api key, access key,
  authorization, bearer, pass or pwd: `--token x`, `--api-key x`, `-Password x`
- the text given to `ConvertTo-SecureString`
- the password in `curl -u name:password` and in `scheme://name:password@host`
- the same key and value shapes when the JSON is escaped inside a string

Only the first 4,000 characters of any text are examined, and every pattern is bounded, so a very long
input cannot stall the server.

This is a best-effort filter, not a guarantee: a short secret typed straight into a command, with no
recognisable key name, would be stored in that command's 100-character summary.

`PostToolBatch` events are dropped: they only repeat tool calls already seen one by one.

### Paths from hook payloads

Anyone who can reach the port can post a hook event, so a path in one is not trusted. A transcript
file or a workflow's transcript folder is opened only when it lies inside Claude Code's own folder
(`CLAUDE_CONFIG_DIR`, else `~/.claude`) or a folder named in `CCDASH_TRANSCRIPT_ROOTS`
(`lib/paths.mjs`, `isAllowedPath`). Network paths (`\\host\share`) and device paths are never
opened. A node whose path is refused simply has no token figures.

---

## 2. Reducer rules

`apply(state, event)` is a pure function. Live operation and replay go through the same function.

### Node ids

| Node | Id |
|---|---|
| Session | `s:<sid>` |
| Subagent, workflow agent, teammate | `a:<aid>` |
| Workflow run | `w:<runId>` |
| Spawned session that has not reported in yet | `p:<childAppId>` (falls back to `p:<tool_use_id>`) |

### Kind

- `session`: any event without `aid` creates or updates `s:<sid>`.
- `subagent`: an event with `aid`.
- `workflow`: created by a `spawn.kind = "workflow"` post event. Agents with `atype = "workflow-subagent"`
  are children of the session's most recent workflow run that is still open; `SubagentStop.atpath`
  containing `\workflows\<runId>\` corrects the parent if needed.
- `teammate`: an event with `aid` whose payload also carries a teammate name, or a `TeammateIdle`.
  Untested on this machine.

### Parent

- Subagent: the caller of the matching `Agent` tool call. A `spawn.kind = "agent"`, `phase: "pre"`
  event queues a pending spawn on its caller (`a:<aid>` if the caller is itself a subagent, else
  `s:<sid>`). The next `SubagentStart` in that session with the same `subagentType` takes the oldest
  pending spawn: that gives parent and name. The `post` event's `agentId` then confirms or corrects it.
  With no pending spawn, the parent is the session.
- Session: see FINDINGS.md "Chosen linking method". In order of arrival:
  1. A `spawn.kind = "session"` post event with `started: true` creates the placeholder
     `p:<childAppId>` under the caller, named from `title`. Its `promptHash` comes from the same event,
     or from the earlier proposal event with the same `taskId` when it was started by `proposalId`.
  2. A new session whose first `UserPromptSubmit` has `child.taskHash` equal to a placeholder's
     `promptHash` replaces that placeholder and keeps its name (`link: "hook"`). With no hash match
     but a `child` block, it takes the oldest unmatched placeholder spawned in the last 10 minutes
     (`link: "inferred"`). With neither, it is a root.
     A session the user starts from a proposal card has no placeholder, because the parent never makes
     a start call: its `child.taskHash` is matched against the `promptHash` of earlier proposal events
     instead, and it is attached to the session that proposed it (`link: "hook"`).
  3. A `notes` entry with `childSid` on the parent re-parents `s:<childSid>` under that parent by exact
     id (`link: "hook"`). An entry with `failedToStart` marks the placeholder `failed`, detail
     `"did not start"`; a later match revives it.
  4. A `Link` or `AppId` event (undocumented files) re-parents by exact id and sets
     `link: "confirmed"`.
  5. A placeholder with no match after 120 s becomes `failed`, detail `"did not start"`. A later match
     still replaces it.
- An event for an `aid` that has no node and an empty `atype` is ignored: Claude Code runs unnamed
  helper agents that send `SubagentStop` without ever sending `SubagentStart`.

### Status

| Status | Set by |
|---|---|
| `working` | `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SessionStart` with source `resume` |
| `waiting` | `PermissionRequest`; `Notification` of type `permission_prompt`, `elicitation_dialog`, `elicitation_url_dialog`, `agent_needs_input`. Applies to `a:<aid>` when the event has `aid`, else to the session. Cleared by the next `PostToolUse`, `PostToolUseFailure`, `PermissionDenied`, `UserPromptSubmit` or `Stop` on the same node. |
| `idle` | Session: `Stop`, `SessionStart` (startup). Its turn ended and it can take another prompt. |
| `done` | Subagent: `SubagentStop`. Session: `SessionEnd`. Workflow: a `tasks` entry saying its task `completed`; or no agent of it working and its background task no longer listed as `running`; or the parent session's `Stop`/`SessionEnd` with no agent working. A workflow is never done while its task is still listed as running. |
| `failed` | Session: `StopFailure`. Subagent: a `spawn` failed event for it; a `bg` or `tasks` entry with status `failed`, `killed`, `stopped` or `cancelled`; still `working` when its session gets `SessionEnd`; or stopped from outside (below). Workflow: its task failed, killed or stopped. Placeholder: never reported in. `detail` says which. |

An agent stopped from outside sends no `SubagentStop`. It is marked `failed`, detail `stopped`, by any
of: the `PostToolUse` of the `TaskStop` call whose `tool.target` is its id; a `tasks` entry with a bad
status; or its id having appeared in a `bg` list of its session and then missing from a later one
while it is still working.

`SubagentStop` can arrive before the agent's last `PostToolUse`. A `done` or `failed` node ignores
post-tool events; only `PreToolUse` or `SubagentStart` revives it.

`waitingSince` is set when a node enters `waiting` and is not changed by later events of the same
wait. `tool` on a node is the tool of its latest `PreToolUse` and is cleared by the matching post
event. Workflow agents are named `<workflow name> agent <n>`, because hooks do not carry the label
the workflow script gave them.

### Runs

A run is one root session's fan-out.

- Opens when a root session (a session with no parent) spawns anything while it has no open run.
- Every node spawned while it is open belongs to it. The root belongs to each of its runs.
- Closes when the root is not `working` and no node of the run is `working` or `waiting`, and that has
  stayed true for 90 s of event time (or the root gets `SessionEnd`). `endedAt` is the moment it
  became true, not 90 s later.
- Run id: `r:<root sid>:<startedAt>`.
- Run tokens: the tokens of every non-root node in the run, plus the root's own usage between the
  run's start and end.

---

## 3. Snapshot and HTTP API

All figures are plain numbers; the page formats them. Wherever nodes are sent as a list they are
ordered by `startedAt`, then id; the page shows that order and never sorts. Reads are refused with
`403` when the `Host` header is not `127.0.0.1:58431` or `localhost:58431`, and `/hook` ignores (but
still answers `200` to) posts that carry an `Origin` header, so a web page cannot inject events.

### Node (as sent to the page)

```jsonc
{
  "id": "a:a1111111111111111",
  "parent": "s:11111111-…",       // null for a root
  "run": "r:11111111-…:1798019204316",  // null when not part of a fan-out
  "kind": "subagent",              // session | subagent | teammate | workflow
  "name": "Example subagent",    // title, description, or first prompt line; never empty
  "status": "working",             // working | waiting | idle | done | failed
  "detail": "permission_prompt: Bash",  // short reason for waiting / failed, else ""
  "tool": { "name": "Bash", "summary": "echo example", "since": 1798019900994 },  // or null
  "model": "claude-haiku-5-5",     // "" when unknown
  "effort": "low",                 // "" when unknown
  "agentType": "Explore",          // "" for sessions
  "startedAt": 1798019900000,
  "endedAt": null,                 // set when done or failed
  "lastEventAt": 1798019904655,
  "waitingSince": null,
  "link": "hook",                  // hook | inferred | confirmed | none   (how the parent was found)
  "sid": "11111111-…",             // Claude Code session id this node lives in ("" for a placeholder)
  "appId": "local_aaaa…",          // the app's id when known, else ""
  "cwd": "C:\\…",
  "tokens": {                      // null when no transcript figure exists yet
    "in": 4, "out": 459, "cw": 19747, "cr": 59603,
    "total": 79813,                // in + out + cw + cr (+ helpers for a session)
    "helpers": 0,                  // sessions only: usage of unnamed helper agents, included in total
    "estimated": false             // true when the figure may be incomplete (see below)
  },
  "rollup": {                      // this node plus everything beneath it
    "total": 79813,
    "estimated": false,            // true if any figure beneath is estimated or missing
    "nodes": 1, "working": 0, "waiting": 0, "failed": 0
  }
}
```

`tokens.estimated` is true when the transcript was read while the node was still running (the last
message may not be written yet), when the transcript could not be fully parsed, or for a root's share
of a past run (cut by time window). Otherwise the figure is the transcript's own total.

### Endpoints

| Method and path | Returns |
|---|---|
| `POST /hook` | Always `200` with an empty body, as fast as possible, whatever the payload. |
| `GET /` | The page (`public/index.html`). |
| `GET /api/state` | `{ "serverStartedAt", "now", "nodes": [Node…], "runs": [RunSummary…] }` for live nodes: every node of an open run, plus root sessions with activity in the last 12 hours. |
| `GET /api/stream` | Server-sent events. Event `state`: the same object as `/api/state`, sent on connect and at most every 300 ms when something changed. Event `ping` with data `{}` every 15 s. |
| `GET /api/node?id=<id>` | `{ "node": Node, "transcript": "C:\\…", "events": [ { "ts", "ev", "text" } … ] }`: the last 50 log events for that node, newest first, `text` already summarised and redacted. Works for nodes of closed runs too. Unknown id: `404` with `{}`. |
| `GET /api/runs` | `[RunSummary…]`, newest first, open and closed. |
| `GET /api/run?id=<id>` | `{ "run": RunSummary, "nodes": [Node…] }`: the run's final tree. |
| `GET /api/run/events?id=<id>` | The run's real tool calls (name only) and token rises, for the Show tab. See section 5. A node's first token reading counts as a rise only for a node born in the run (a subagent, or a session seen starting); for anything older it is a baseline. |

```jsonc
// RunSummary
{
  "id": "r:11111111-…:1798019204316",
  "root": "s:11111111-…",
  "name": "architect",             // the root's name
  "startedAt": 1798019204316,
  "endedAt": 1798019999000,        // null while open
  "open": false,
  "nodes": 7,
  "tokens": { "total": 512345, "estimated": true },
  "working": 0, "waiting": 0, "failed": 1
}
```

---

## 4. The Show tab: host and styles

The Show tab is a third view made to be screenshotted and recorded. It draws one tree (one root and
everything beneath it) on a canvas, in a choice of visual styles.

- `public/show.js` is the **host**. It owns the canvas, the animation loop, the data, the on-canvas
  HUD, the controls, replay and export. It knows nothing about how a style looks.
- `public/show-<id>.js` is a **style** (`show-reactor.js`, `show-brain.js`, `show-globe.js`). It draws
  the scene it is given and nothing else. It never fetches, never reads the DOM outside its canvas,
  and never sees a session's real name unless the viewer switched names on.

The server serves `/show.js` and `/show-<id>.js` from `public/`. `index.html` loads the host first and
then each style file; a style file that is missing simply does not register.

### Privacy rule

This view is meant to be posted publicly. The host hands styles **no** prompt text, tool summaries,
paths, commands, session ids or transcript paths. A node's only text is `label`, which is the empty
string unless the viewer ticks "Show names" (then it is the node's real name), and `tool`, which is
the tool's name only (`Bash`, `Edit`), shortened to `MCP` for any `mcp__…` tool. "Show names" is off
on every page load. Styles draw nothing for an empty label.

The header and the waiting banner above the canvas are part of the ordinary page and do show real
names. "Save image" and "Record clip" capture the canvas only.

### Registering a style

```js
Show.register({
  id: 'reactor',                 // matches the file name show-<id>.js
  name: 'Neural Reactor',        // shown in the style picker
  create() {                     // called once each time the style is switched to
    return {
      frame(ctx, scene) {},      // draw one whole frame; required
      reset() {},                // optional: the tree was replaced (new root, replay restarted)
    };
  },
});
```

`frame` is called once per animation frame while the Show tab is visible. `ctx` is the canvas's 2D
context, already scaled so that one unit is one CSS pixel, with the default transform and state
restored before every call. The style must paint the full background itself every frame.

### The scene

```js
scene = {
  w, h,                // canvas size in CSS pixels
  safe: { x, y, w, h },// centred 9:16 box (the whole canvas in the Portrait frame). The HUD sits in it.
                       // In the Wide frame a style may spread to about 55% of the canvas width.
  time,                // seconds on the animation clock; keeps increasing, also in replay
  dt,                  // seconds since the previous frame (0 on the first)
  reducedMotion,       // true: no travelling, spinning or rocking; brief brightness changes only
  mode,                // 'live' | 'replay'
  finale,              // true once a replay has reached its held final frame
  root,                // SceneNode, or null when there is nothing to show
  nodes,               // every SceneNode, parents before children, siblings in start order
  events,              // what happened since the previous frame (see below); each delivered once
  totals: { agents, working, waiting, failed, tokens },
  palette,             // see below
}

SceneNode = {
  id,                  // stable string
  parent,              // SceneNode | null
  children,            // SceneNode[], in start order; a new child is always appended, never inserted
  depth,               // 0 for the root
  index,               // position among its siblings; never changes once given
  kind,                // 'session' | 'subagent' | 'teammate' | 'workflow'
  status,              // 'working' | 'waiting' | 'idle' | 'done' | 'failed'
  tool,                // tool name while a tool is running, else null
  model,               // short model name, e.g. 'haiku-5-5', or ''
  label,               // '' unless names are switched on (see the privacy rule)
  tokens,              // the node's own token total (number, 0 when unknown)
  born,                // scene.time at which the node first appeared
  ended,               // scene.time at which it became done or failed, else null
  s: {},               // the style's own per-node storage; the host never touches it
}
```

The same `SceneNode` object represents a node for as long as the tree is shown, so a style can keep
positions and animation state in `node.s`. **A style gives each node a position once and never moves
it because other nodes arrived**: new nodes take free space next to their siblings.

`scene.events` entries, each with `node` and `at` (scene time):

| `type` | Extra | When |
|---|---|---|
| `spawn` | | The node appeared. Not sent for nodes present when the tree was first shown; those just exist. |
| `status` | `from`, `to` | Its status changed. |
| `tool` | `tool` | It started a tool call (`tool` is the name). |
| `tokens` | `amount` | Its own token total rose by `amount`. |

In replay the host only produces what the log really recorded for a past run: `spawn` at each node's
start, and `status` to `done` or `failed` at its end. No invented tool calls or token flows.

### Palette

`scene.palette` (also `Show.palette`), shared by all styles so that status colours mean the same
thing everywhere. A style may add its own decorative colours, but must use these for status.

```js
{ bg: '#050A12', core: '#F0FFFF', working: '#36E4FF', accent: '#8480FF', done: '#53E6AE',
  waiting: '#FFBF55', failed: '#FF6178', idle: '#6B7C93', link: '#203747', text: '#DCE7F5' }
```

### What the host draws and does

- After the style's `frame`, the host draws the HUD on the same canvas, so it is part of any
  screenshot or recording: `● LIVE · AI CODING SESSION` (or `REPLAY ×N`, then `REPLAY ENDED`) and one
  headline at the top of the safe area (`23 AGENTS   4 WORKING   1.2M TOKENS`), and
  `49m 34s elapsed · 1 waiting · 1 failed` at the bottom. Styles keep the top 12% and bottom 10% of the safe area free of labels.
- Controls (ordinary DOM, outside the canvas): style picker, which tree to show (each live root, each
  past run), Live / Replay, Show names, Save image (PNG), Record clip (WebM from the canvas),
  full screen.
- Replay plays a past run in about 15 seconds: 13 for the run with long idle gaps compressed, 2
  holding the final frame.
- The loop stops while the tab is not the Show tab or the page is hidden.

### How the host reads this contract

Details a style author needs, as the host (`public/show.js`) actually behaves:

- `node.id` is an opaque `n1`, `n2`… and changes whenever the tree is replaced. The real node id is
  kept from styles because it contains the session id.
- `node.s` is emptied when the viewer switches style, so each style should keep its data under its own
  key (`node.s.brain`).
- `index` is never reused, so it can have gaps. A node that moves to another parent is removed and
  added again as a new node.
- `create()` runs on the first frame after a style is picked; `reset()` runs just before the first
  frame of a replaced tree.
- Units are CSS pixels; `dt` is in seconds and capped at 0.25.
- `scene.safe` is the centred 9:16 box in the Wide frame and the whole canvas in the Portrait frame.
  Its size changes on resize and during export.
- `totals.agents` and `totals.working` do not count workflow nodes.
- Replay: nodes show `working` until their recorded end; nodes with no recorded end (the root, idle
  sessions) take their final status at 13 s; each node carries its final token count from the start;
  spawns less than 0.2 s apart arrive together; `Replay` also works on a live tree.
- `scene.finale` is `true` from the moment a replay reaches its held final frame, and `false`
  otherwise. Styles use it to play their closing pulse once.

---

## 5. Jarvis mode: the dense HUD around the Show tab

The Show tab has two HUD modes. **Clean** is section 4 as it stands. **Jarvis** wraps the same
centrepiece in panels: scrolling logs, charts, gauges and frame decoration. It is meant to look
excessive. It is still bound by two rules:

- **Privacy** as in section 4. Panels receive anonymous tags (`CORE`, `A-01`, `A-02` …), tool names,
  model names, numbers and times. No names, prompts, paths, commands or tool arguments exist in the
  data they are given. With "Show names" on, an agent also carries its real `name`; nothing else changes.
- **Nothing invented.** Every number, label and log line comes from the real tree and its real events.
  Decoration that claims nothing (brackets, rings, grids, tick marks, scan sweeps) is free, but never
  carries a number or a word.

### Who draws what

| File | Owns |
|---|---|
| `public/show.js` (host) | The mode switch, the layout rectangles, the `hud` data below, the panel registry, and drawing the style inside the stage |
| `public/show-hud-frame.js` | The top strip (headline, LIVE / REPLAY, uptime, model mix), frame decoration, the callout card, and the whole-HUD reactions to spawn bursts, failures, waiting and replay end |
| `public/show-hud-logs.js` | The two log panels: `logMain` (EVENT STREAM) and `logSnap` (NODE SNAPSHOTS) |
| `public/show-hud-charts.js` | The instruments: `throughput`, `activity`, `timeline`, `toolMix`, `roster`, `fleet`, `depth` |

A panel file that is missing simply leaves its rectangles empty.

### The stage

In Jarvis mode the style is unchanged and unaware. The host gives it a **virtual canvas** that is the
`stage` rectangle: the context is translated and clipped to it, and `scene.w`, `scene.h` and
`scene.safe` describe the stage, not the whole canvas. Styles need no change.

### Registering a panel

```js
Show.panel('logMain', {            // the rectangle's name
  draw(ctx, hud, rect) {},         // draw inside rect = { x, y, w, h } (CSS pixels); required
  reset() {},                      // optional: the tree was replaced or the mode switched
});
```

`draw` is called every frame in Jarvis mode, after the style has drawn the stage. The context is in
canvas coordinates with default state. A panel draws only inside its rectangle (the host clips to it),
paints no opaque background (the host has already filled the canvas with `palette.bg`), and keeps any
state it needs in its own closure. A rectangle that is `null` in the current frame is not drawn.

### Layout

Percentages of the canvas. Gutters of `hud.u * 12` between rectangles are already taken off.

**Wide frame**

| Rectangle | Where |
|---|---|
| `top` | Full width, top 12% (drawn by the frame file) |
| `logMain` | Left 23%, from below `top` down to 72% of the remaining height |
| `toolMix` | Left 23%, the rest of the left column |
| `stage` | Centre 54%, between `top` and the bottom strip |
| `roster` | Right 23%, top 42% of the column |
| `logSnap` | Right 23%, next 40% |
| `fleet` | Right 23%, bottom 18%, left half |
| `depth` | Right 23%, bottom 18%, right half |
| `throughput` | Bottom strip (13%), left 30% |
| `timeline` | Bottom strip, middle 40% |
| `activity` | Bottom strip, right 30% |

**Portrait frame** (top to bottom, full width unless noted)

| Rectangle | Where |
|---|---|
| `top` | Top 10% |
| `stage` | Next 43% |
| `fleet` | Bottom-left corner of the stage, 26% of its width, 22% of its height (drawn over the stage) |
| `toolMix` | Bottom-right corner of the stage, same size |
| `throughput`, `activity` | Next 8%, left and right halves |
| `logMain` | Next 27%, keeping the right 12% of the width empty |
| `roster` | Last 12%, keeping the bottom 3% of the canvas empty |
| `logSnap`, `timeline`, `depth` | `null` |

### The data: `hud`

One object, rebuilt by the host every frame. Arrays are replaced, not mutated, but their records keep
their identity from frame to frame (same object for the same log record or agent).

```js
hud = {
  time,            // seconds on the animation clock, same as scene.time
  dt,
  u,               // layout unit: 1 at a 1080px-high wide canvas, smaller on smaller ones.
                   // Type sizes below are multiplied by it and never go under 9px.
  frame,           // 'wide' | 'portrait'
  mode,            // 'live' | 'replay'
  finale,          // true once a replay holds its final frame
  reducedMotion,
  palette,         // section 4's palette
  rects,           // every rectangle above by name, or null
  stageCentre,     // { x, y } of the stage, where the centrepiece's core sits
  now,             // the moment being shown, epoch ms: the real clock in live, the run's clock in replay
  uptime,          // seconds since the root started, at `now`

  agents,          // [Agent], CORE first, then in spawn order; never reordered
  log,             // [Record], oldest first, at most the last 200
  focus,           // the Agent the callout card points at, or null. The host changes it every 4 s
                   // among working agents, and pins it on a waiting agent, or on a failed one for 6 s.
  totals,          // { agents, working, waiting, idle, done, failed, tokens }
  series: {        // one sample a second, newest last, exactly 60 long, zero-filled at the start
    tokensPerMin,  // tokens added over the last 60 s, sampled each second
    eventsPerSec,  // records added in that second
  },
  tools,           // [{ name, count }] tool calls seen, most used first
  models,          // [{ name, count }] agents per model, most used first
  depths,          // [count] agents at depth 0, 1, 2 …
  spawns,          // [{ t, count }] spawn moments, t from 0 to 1 across the span shown
  span,            // { start, end } epoch ms of that span (the run so far, or the whole replayed run)
  moments: {       // animation-clock time of the latest one, or -Infinity
    spawnBurst,    // three or more spawns within half a second
    failure,
    waiting,
    finale,
  },
}

Agent = {
  tag,             // 'CORE', 'A-01', 'A-02' …; fixed for as long as the tree is shown
  name,            // '' unless "Show names" is on
  kind,            // 'session' | 'subagent' | 'teammate' | 'workflow'
  status,          // 'working' | 'waiting' | 'idle' | 'done' | 'failed'
  depth,
  model,           // short model name or ''
  tool,            // tool name while a tool is running, else null
  tokens,          // own tokens
  elapsed,         // seconds from its start to `now`, or to its end
  changedAt,       // animation-clock time when status, tool or tokens last changed
  node,            // the SceneNode (section 4), for position-independent facts only
}

Record = {
  seq,             // increasing integer
  at,              // animation-clock time it was added
  clock,           // epoch ms of the event (`now` when it was seen)
  tag,             // the agent it is about; for a spawn, the parent's tag
  type,            // 'SPAWN' | 'TOOL' | 'STATUS' | 'TOKENS'
  text,            // the last column: child tag, tool name, STATUS IN CAPITALS, or '+1,284'
  status,          // for STATUS records: the new status
  amount,          // for TOKENS records: the number
}
```

Records come only from the scene's real events (section 4). In replay there are only `SPAWN` and
`STATUS` records, `tools` is empty and `series.tokensPerMin` is all zeros; a panel with nothing true
to show draws its frame and label and leaves the rest empty.

### Type

System monospace (`Consolas, ui-monospace, monospace`) for logs and labels; the system sans-serif for
big numerals. At `u = 1`: log text 18px regular, panel labels 15px semibold uppercase with 2px
letter-spacing, big numerals 48 to 58px bold. Portrait uses the same `u` rule, which the host scales so
that log text is about 28px on a 1080px-wide portrait canvas. Tool and model names keep their casing.

### Rules against mush

- Only the centrepiece glows. Panels use hairlines, flat fills and text; no bloom, no blur.
- Panel geometry and labels never move. Only the contents do.
- Every instrument shows a real quantity and says which, in a label. Decoration never has a number.

### Where a node is on screen

A style may publish each node's position by setting `node.at = { x, y }` every frame, in the
coordinates it draws in. The host converts it to canvas coordinates as `agent.at` (or `null` when the
style has not set one). The callout card uses it to draw its leader line; without it the card is drawn
with no leader.

### Revision after the first review

These override anything above in this section that they contradict.

**Real history from the log.** `GET /api/run/events?id=<run id>` returns
`{ run: { id, startedAt, endedAt }, thinned, events: [ { ts, node, type: 'tool', tool } | { ts, node, type: 'tokens', amount } ] }`:
every tool call (name only, `MCP` for `mcp__…` tools) and every rise in a node's tokens during that run,
read back from the log. `node` is the real node id as in `/api/run`. The host uses it two ways:

- **Replay** plays those events at their real moments, so a replay has `TOOL` and `TOKENS` records,
  tool counts and token rates, not only spawns and finishes.
- **Live** is prefilled from the root's open run when the tab opens or the tree changes: the log panel
  starts full, `tools` counts the whole run, and the series start with the last minute's real values.

**Counting.** A workflow node is a grouping, not an agent. `totals` (every field), `depths`, `models`
and the headline leave workflow nodes out. `hud.agents` still lists them, with `kind: 'workflow'`, and
`totals.workflows` says how many there are.

**New and changed `hud` fields**

| Field | Meaning |
|---|---|
| `progress` | 0 to 1: how far along the shown span `now` is, on the gap-compressed axis below. 1 in live. |
| `spawns[].t` | 0 to 1 on a **gap-compressed** axis in both modes: idle stretches longer than a few seconds are squeezed, as replay already does, so ticks never bunch at one end. Each entry also has `total`, the number of agents alive-or-finished after it (for a staircase). |
| `seriesMode` | `'rolling'`: the two series are the last 60 seconds, one sample a second (live). `'span'`: 60 equal slices of the whole replayed run on the gap-compressed axis, filled in up to `progress`, later slices zero (replay). Values are always per minute and per second of the run's own time. |
| `uptime` | In replay: the run's own elapsed time at `now`, so it agrees with the timeline. |
| `log[].seq` | Restarts at 1 for each tree. |
| `zoom` | The factor by which the host magnifies the style inside the stage (about 1.35 wide, 1.2 portrait), about the stage centre, clipped to the stage. `agent.at` already includes it. |

**Layout changes.** Wide: the bottom strip is 15% of the height, not 13%. Portrait: the header has no
`AI CODING SESSION`, puts mode, speed and uptime on one line and keeps the model mix in the rightmost
42%; `fleet` and `toolMix` are the same size, sit 10 units above the chart strip and have their
inward-facing corner chamfered by the frame; `logMain` runs the full width; `roster` reaches the bottom
edge.

### 3D panels

These override anything above in this section that they contradict.

Three more panels, all in `public/show-hud-solid.js`, drawn with every style in both frames. They are
3D charts drawn on the same 2D canvas: no WebGL, no library.

| Panel | Label | What it shows (all real) |
|---|---|---|
| `terrain` | `ACTIVITY TERRAIN` | A ridged surface. One row per agent, 32 slices of the shown span across (`hud.along(record.clock)`), height = records of that agent in that slice. At most 10 rows: if there are more agents, the 10 with the most records, still in `hud.agents` order. Tags along the near edge. In replay a marker stands at `hud.progress`. Header figure: the tallest cell, with the word `PEAK`. |
| `bars3d` | `TOOL MATRIX` | A field of 3D bars. Across: the 6 most used tools. Deep: at most 8 agents (the 8 with the most calls, in `hud.agents` order). Bar height = calls of that tool by that agent. Tool names with their totals along the front edge, tags along the side. Header figure: all tool calls, with the word `CALLS`. |
| `cube` | `AGENT SPACE` | A wire cube holding one point per agent (workflow nodes left out). Across = runtime (`elapsed`), up = own tokens, deep = depth in the tree. A drop line from each point to the floor, the point coloured by status. Each axis is named (`RUNTIME`, `TOKENS`, `DEPTH`) and carries its real maximum at its far end. The focus agent's tag is written beside its point; every tag is, when there are 8 agents or fewer. Header figure: the number of agents. |

**Rules for a 3D panel**

- Perspective projection, painted back to front. Flat fills and hairlines only; depth is shown by
  dimming, never by blur, shadow or glow.
- The plot turns, slowly, about its vertical axis only. `cube` turns all the way round, no faster than
  one turn in 40 seconds. `terrain` and `bars3d` swing at most 20 degrees either side of a
  three-quarter view, so their labelled edges stay nearest. With `reducedMotion` each holds its
  three-quarter view. This is the one exception to "panel geometry never moves"; the header does not move.
- Everything with a height or a position is a real quantity. The floor grid, the cube's frame and axis
  ticks are decoration and carry no number; an axis maximum is a real number and is allowed.
- Text is upright, anchored at a projected point, never under 9px. A label with no room is left out.
- Heights and positions ease to new values in about 300 ms, as the other instruments do.
- With nothing to show, a panel draws its header and its empty floor or frame.
- A panel must draw without error when `history`, `along` or `toolMatrix` is missing, as empty.
- Cache the counting: recount when `history` grows or once a second, not every frame.

**As built**

- `terrain`: workflow nodes get no row, as they are in no count. Records from before the shown span
  are left out, not piled into the first slice. `PEAK` is the tallest cell among the rows shown.
- `bars3d`: tool names with their totals, and the tags, stand in columns beside the plot with leader
  lines to their rows, because only four of six names fitted along the edge itself.
- `cube`: the runtime and token axes are logarithmic and say so (`RUNTIME · LOG`, `TOKENS · LOG`),
  because the root outweighs its agents by orders of magnitude; depth is linear. The header figure is
  followed by the word `AGENTS`. A faint layer marks each depth level in use.
- Any non-zero cell or bar is at least about 2px high, so one record does not vanish beside a peak.
- Each plot is fitted to its rectangle: with its labels it spans at least 90% of the width.

**New `hud` fields**

| Field | Meaning |
|---|---|
| `history` | `[Record]`: every record of this tree so far, oldest first, the same objects as in `log`. Kept to the last 8000. The same array from frame to frame, appended to; a panel tells that it changed from its length and its last record's `seq`. In replay, spawns that arrive as one burst can sit a few milliseconds of run time out of order (as in `log`); place records by `along(clock)`, not by index. |
| `along` | `function (epochMs) → 0..1`: where a moment falls on the gap-compressed axis, the one `spawns[].t` and `progress` use. |
| `toolMatrix` | `{ tools: [name], agents: [tag], counts: [[n]] }`: `counts[i][j]` is how often `agents[i]` called `tools[j]`. Tools in the order of `hud.tools`, agents in the order of `hud.agents`, only those with at least one call. Exact for the whole run. The same object until a call is added. |

**Layout with the 3D panels**

Wide: the side columns are 25% of the width each and the stage is the middle 50%. The top strip and
the bottom strip are unchanged.

| Rectangle | Where |
|---|---|
| `logMain` | Left column, top 38% of it |
| `terrain` | Left column, next 32% |
| `bars3d` | Left column, the rest (30%) |
| `toolMix` | `null` in Wide: `bars3d` shows the same totals |
| `roster` | Right column, top 36% |
| `cube` | Right column, next 30% |
| `logSnap` | Right column, next 18% |
| `fleet`, `depth` | Right column, bottom 16%, left and right halves |

Portrait, top to bottom: `top` 10%; `stage` 40% with `fleet` and `toolMix` on its lower corners as
before; `throughput` and `activity` 7%, left and right halves; `terrain` and `cube` 13%, left and right
halves; `logMain` 18%; `roster` the last 12%. `bars3d`, `logSnap`, `timeline` and `depth` are `null`.

Panels are drawn in this order: `frame`, `top`, `logMain`, `toolMix`, `roster`, `logSnap`, `fleet`,
`depth`, `throughput`, `timeline`, `activity`, `terrain`, `bars3d`, `cube`, `overlay`.

**Type and colour.** At `u = 1`: panel labels 22px, headline numerals 64 to 70px, the callout card and
highlighted log rows 24px; ordinary log text stays 18px and is treated as texture. Secondary text
`#829DAF`, current data `#D5EDF5`, panel borders `#205263`, secondary geometry `#287788`, highlights
`#40E5FF`. Bright cyan is for activity, mint for completion, `#FF526F`/coral for failure only.

## 6. Copper & Ice: colour, hierarchy and the power budget

This section overrides sections 4 and 5 wherever they differ. It answers two complaints: the Show tab
looked monotone (everything cyan on navy, every panel the same weight), and it was heavy to run (the
whole canvas, every panel included, repainted on every frame at full pixel density).

### Colours come from one file

`public/show-theme.js` defines `window.ShowTheme` and is loaded before every other Show file. Every
Show file takes its colours from it; no file keeps hex colours of its own, except a style's private
glow sprites derived from these.

| Token | Value | Use |
|---|---|---|
| `bg`, `bgCentre`, `bgEdge` | `#080B14`, `#17243C`, `#070910` | Canvas; the background glow behind the centrepiece |
| `panel`, `raised`, `rowHi`, `rowWaiting` | `#101423`, `#1A2134`, `#202940`, `#342E17` | Panel fill; header bands and cards; a highlighted row; a waiting row |
| `border`, `borderHi`, `grid`, `cubeFrame` | `#303B52`, `#52647E`, `#202A3C`, `#39465F` | Panel edges; emphasised edges and main axes; chart grids and 3D floors; the cube's frame |
| `text`, `text2`, `text3` | `#F3F5FA`, `#AEBBD0`, `#72809A` | Current data and headings; labels and older rows; timestamps, units, disabled |
| `ice`, `iceHot`, `iceDeep` | `#70DEFF`, `#F5FEFF`, `#376DA0` | **Architecture**: the centrepiece, its rings and brackets, tree depth, spawn records |
| `copper` | `#FF9C71` | **Energy**: every token figure, token chart, token bar, token delta |
| `iris`, `irisHi`, `irisDeep` | `#B299FF`, `#C8B5FF`, `#8061DA` | **Activity**: events a second, tool names, tool counts, tool records |
| `silver` | `#CCD7EB` | **Time**: spawn timeline, uptime, durations, playheads |
| `steel` | `#647B9B` | The second colour of a two-colour legend (model mix) |
| `status.*` | working `#C5F862`, waiting `#FFE047`, idle `#98A4B9`, done `#46D9AC`, failed `#FF5975` | Status only: glyphs, status words, fleet ring, the centrepiece's node endpoints |
| `core`, `agentRamp` | `#B8DEFF` (pale ice: near-white read as unstyled grey at chart size); `#71A1FF #F495CC #E0B482 #C598FF #4FC3D9 #8F9BC2 #8E8CFF` (no green, yellow or red: those are status hues) | Identity: see below |

Helpers: `ShowTheme.alpha(hex, opacity)` gives a CSS colour; `ShowTheme.agentColor(tag)` gives an
agent's identity colour; `ShowTheme.glyph(ctx, status, x, y, size)` draws a status glyph.

**Rules**

- About 80% of what is on screen is neutral: `text*`, `border*`, `grid`, the surfaces. No cyan on
  ordinary borders, grids, timestamps or labels. A saturated colour always means its role.
- **Status** is never colour alone: wherever a status colour is used on a row or a point, its glyph
  (working filled diamond, waiting pause bars, idle hollow circle, done check, failed cross) or its
  word is there too. Status colours are used for nothing else.
- **Identity**: every agent has one colour, from its tag (`CORE` its own, `A-01` … the ramp in order,
  repeating after seven). Identity owns: the swatch in the roster, runtime bars, the small accent
  before a tag in a log row, terrain ridges, tool-matrix rows, cube points, the callout's leader line,
  and a thin ring on the agent's node in the centrepiece. Tags themselves are written in `text`, not
  in the identity colour. A failed agent keeps its identity colour and gains the failed glyph.
- **Gradients** (two stops, vertical unless said): token area `copper` 40% → 2%; event bars `irisHi` →
  `irisDeep`; timeline area `silver` 22% → 2%; a terrain ridge its agent colour 48% → 6%; a hero
  header rule its accent 100% → 0%, left to right. Runtime bars and big numerals are solid.
- Fonts stay the system fonts (no downloads): the system sans for big numerals, the system monospace
  for the rest.

### Which panel is loud

| Treatment | Panels | What it looks like | Who draws it |
|---|---|---|---|
| Command deck | `top` | `raised` fill, no outline. `6 AGENTS` in `text`, `1 WORKING` in `status.working` (in `text3` when 0), `4.4M TOKENS` in `copper`; labels `text2`. No circuit flourishes between the figures. Below: mode, uptime in `silver`, model mix in `ice` and `steel`, and the render readout (see power) in `text3`. | frame file |
| Live telemetry | `logMain`, `roster` | A filled header band in `raised` and a 3-unit rail down the left edge: `iris` for `logMain`, `ice` for `roster`. | frame file draws band and rail; the panel draws its header text on the band |
| Instrument | `throughput`, `activity` | The big value and the chart in the role colour (`copper`, `iris`), and a header rule fading left to right. | the panel |
| Quiet | every other panel | `panel` fill, a 1px `border` edge, heading in `text2`. No corner brackets. | frame file draws fill and edge |

Corner brackets, tick rings and circuit lines remain only around the stage and the outer canvas edge,
in `border`/`borderHi`/`ice`, and they are static.

**Per panel**

| Panel | Colours |
|---|---|
| `logMain`, `logSnap` | Timestamp `text3`; identity accent then tag in `text` (`text2` on older rows); type word and last column by type: `TOOL` `iris`, `TOKENS` `copper` (with its bar), `SPAWN` `ice`, `STATUS` in the status colour with its glyph. The density strip's marks take the same type colours. A waiting agent's row is tinted `rowWaiting`. |
| `roster` | Identity swatch, tag `text`, model `text2`, runtime `silver`, tokens `copper`, tool `iris`, status glyph and word in the status colour. Runtime bars solid in the identity colour. |
| `toolMix` | Bars `iris`, names `text2`, counts `text`. |
| `fleet` | Ring segments and legend in status colours, each legend row with its glyph. |
| `depth` | `ice`. |
| `throughput` | `copper`: value, line, area gradient. Grid `grid`. |
| `activity` | `iris`: value, bars with the event-bar gradient. |
| `timeline` | `silver`: staircase, area gradient, playhead `text`. Spawn ticks in the identity colour of the first agent spawned at that moment. |
| `terrain` | Ridges in identity colours as translucent glass: gradient fill, 1.5-unit crest, back to front; no vertical subdivision lines; floor in `grid`; the replay gate `silver`. |
| `bars3d` | Solid blocks, coloured by agent row: top face 100% of the identity colour, front 65%, side 38%; no bright outlines. Tool names `iris`, counts `text`, floor `grid`. |
| `cube` | Solid identity-coloured diamonds with a dark keyline and the status glyph beside each; frame `cubeFrame`, the three main axes `borderHi`; axis names `text2`; maxima: runtime `silver`, tokens `copper`, depth `ice`. |
| callout card (`overlay`) | `raised` fill, `borderHi` edge; identity swatch and tag in `text`; status line in the status colour with its glyph; tokens `copper`; leader line in the identity colour. |

### The centrepiece and the styles

- The centrepiece is always ice: `iceHot` at its hottest point, `ice` for luminous geometry, `iceDeep`
  for depth. It never changes hue with state.
- **Changed in 0.2 (section 8 wins):** a node's core shows which tool it is, a copper circle for
  Claude or an ice rounded square for Codex, and its status is the outer ring with the status glyph at
  two o'clock. The identity colour no longer rings the node; it stays on bars, ridges, leader lines and
  log accents. The same mark replaces the square swatch in the roster and the callout card and the
  diamonds in `cube`. Because a square now means Codex, plain colour keys (model mix, callout) are
  short bars. Drawing helpers: `ShowTheme.app`, `ShowTheme.mark()`, `ShowTheme.node()`.
- New scene fields for styles: `scene.pinned`; on nodes `app`, `lit` (on the pinned node's line back
  to the core) and `dim`. New for panels: `hud.pinned`, `hud.marks` (replay marks for launches, waits
  and failures), `hud.totals.apps`; on agents `app` and `quiet` (seconds since last activity, or null).
- The host still sets `node.color` (the identity colour) on every scene node.
- Styles read `ShowTheme` directly. `scene.palette` stays for old code, with new values
  (`bg #080B14`, `core #F5FEFF`, `working #70DEFF` meaning the centrepiece's ice, `done`, `waiting`,
  `failed`, `idle` as `status.*`, `text #F3F5FA`).
- The host paints the background in both HUD modes before the style draws: `bg`, then one cached
  elliptical glow centred on the core, `bgCentre` at the centre to `bgEdge`, about 65% of the canvas
  width across. A style paints no opaque background and no vignette of its own.
- `scene.power` is `'full'` or `'lite'`. In `'lite'` a style draws about half its ambient particles
  and decoration; nodes, links and status are unchanged.

### The power budget

**Layers.** The host keeps each panel in its own offscreen canvas (the size of its rectangle at the
current pixel scale) and composites them onto the main canvas each frame. A panel is repainted only
when it is due:

```js
Show.panel('roster', {
  draw(ctx, hud, rect) {},   // as before
  reset() {},
  fps: 15,                   // the most repaints a second at Full power; default 15
  stamp(hud) {},             // optional: a string or number that changes whenever the panel's DATA
                             // changes (records, statuses, tokens, focus): a change opens the
                             // 0.6 s settle window, so easings and flashes can play out
  tick(hud) {},              // optional: a value that changes when the panel needs exactly ONE
                             // repaint and nothing eases: a clock's second, a page turn
  direct: false,             // true: not cached, drawn straight onto the main canvas every frame
});
```

A change of `tick` alone causes one repaint and opens no settle window. When a settle window closes,
the host repaints the panel once more, so nothing is left frozen part-way through a flash.

- A panel is repainted when its rectangle or the pixel scale changed, after `reset`, and otherwise
  when at least `1 / fps` seconds have passed since its last repaint **and** either it has no `stamp`,
  or its stamp differs from the one at its last repaint, or its stamp last changed less than 0.6
  seconds ago (so easings settle).
- For a repaint the host clears the panel's layer and calls `draw(ctx, hud, rect)` with a context
  already translated so that `rect` coordinates work as before, and `hud.dt` set to the seconds since
  that panel's last repaint (at most 0.25). The layer is transparent: a panel cannot rely on what is
  under it, and still paints nothing outside its rectangle.
- A panel with nothing moving must have a `stamp`. A clock that shows seconds puts the second in its
  stamp. `hud.power`, `hud.frame` and `hud.mode` belong in every stamp.
- `frame` is cached like any other panel and is static apart from its reactions to `hud.moments`
  (which go in its stamp). `overlay` (the callout and its leader, which follow a moving node) is
  `direct`.

**Power.** `hud.power` and `scene.power` are `'full'` or `'lite'`.

| | Full | Lite |
|---|---|---|
| Centrepiece (the style) | every display frame, at most 60 a second | 30 a second |
| Pixel scale | the device's, at most 2 | the device's, at most 1.25 |
| Panel `fps` | as declared | half, at least 2 |
| 3D panels | `terrain`, `bars3d`: a drift of 12 degrees either side over 24 seconds; `cube`: a full turn in 40 seconds or more; `fps` 15 | camera fixed at the three-quarter view; repaint on data (they have a `stamp` in Lite) |
| Charts, runtime bars | `fps` 15 | 8 |
| Logs, roster, top strip | on change | on change |
| Ambient particles in a style | all | about half |

The viewer picks **Power: Auto / Full / Lite** (stored as `show.power`). Auto starts in Full, or in
Lite when the system asks for reduced motion or reports four or fewer processor cores or 4 GB or less
of memory. Then it follows measurements: it drops to Lite when, over the last 3 seconds, the host's
drawing took more than 8 ms a frame on average or frames arrived more than 21 ms apart on average; it
returns to Full after 15 seconds in Lite with drawing under 3 ms a frame. At most one change every 10
seconds. Saving an image and recording a clip always use Full, at the export scale.

`hud.perf = { ms, fps, power, auto }`: the host's average drawing time per frame in milliseconds, the
frames drawn in the last second, the power in force, and whether Auto chose it. The top strip prints
it (`RENDER 2.4 MS · 60 FPS · FULL`), updated once a second. They are real figures.

**The page.** While the Show tab is open, the Live tree's DOM is not re-rendered on every update; it
is rendered when the viewer goes back to it. The loop still stops when the tab is not Show or the page
is hidden.

### Page controls

Grouped, left to right: **Session** (run picker, Live / Replay) · **Look** (style, Clean / Jarvis,
Wide / Portrait, Show names) · **Power** (Auto / Full / Lite) · **Capture** (Save image, Record clip,
Full screen). Record clip is the one filled primary button. In full screen the toolbar is hidden. On
the Show tab the page-wide waiting banner shrinks to a compact amber badge in the header that still
names how many sessions wait and still has its Show button; on Live and History it is unchanged.

### Who owns what in this round

| File | Owner |
|---|---|
| `public/show-theme.js`, this section | lead |
| `public/show.js`, `public/index.html` | host session |
| `public/show-hud-logs.js`, `public/show-hud-charts.js` | panels session |
| `public/show-hud-solid.js` | 3D session |
| `public/show-hud-frame.js` | host session, after the host work |
| `public/show-reactor.js`, `show-brain.js`, `show-globe.js` | styles session |

### After the design review

These override the rest of this section where they differ.

- **Wide layout:** `roster` is the top 38% of the right column and `cube` the next 28%.
- **Portrait layout,** top to bottom: `top`; `stage` with `fleet` and `toolMix` on its lower corners;
  `throughput` | `activity`; `logMain`; `roster`; `terrain` | `cube` last. The story comes before the
  analytical extras. The callout card is docked in the gap between `fleet` and `toolMix`, under the
  centrepiece, with its leader line running up to the node; it no longer floats over the stage.
- **Portrait safe box:** the style's safe box is the top 80% of the stage, so no node sits under the
  two gauges.
- **Render readout:** `hud.perf` is shown beside the Power control in the page toolbar, not on the
  canvas, so it is in no screenshot or clip.
- **Targeting marks:** the four cardinal markers are `ice` at 65% opacity and the principal ring is 2
  units thick.
- **3D panels:** labels are at least 10px at a 1600px-wide canvas (they scale with `hud.u` from
  there, with the usual 9px floor). Terrain ridges are filled with their identity colour at 20%
  opacity at the foot; the upright end plane is gone. The cube stays a cube: the review asked for a
  flat scatterplot instead, and that was declined because 3D charts were asked for by name.
- **Reactor:** the solid white nucleus is about a third smaller and its white glow is capped at 75%
  opacity, so the orbit lines show through.
- **Brain:** every node stays at least 16 units inside the stage.
- **All three styles** keep every node, with its rings and glyph, at least 16 units inside the stage.
- **Terrain footing:** every ridge stands on the same low footing (about an eighth of the plot
  height) so that a quiet row still has a sheet of glass to show. It is the same for every row and
  carries no number; counts rise in proportion above it.
- **Settle window:** it is measured on the animation clock (`hud.time`), which panels ease by, not on
  the wall clock, so a flash cannot be left frozen when frames arrive very far apart.

---

## 7. More tools (0.2): Claude Code everywhere, and Codex

From 0.2 the tree holds sessions of more than one tool. Everything in sections 1 to 6 still holds;
this section adds fields and rules. Nothing here changes the meaning of an old log: an event without
`app` is a Claude Code event.

Words used here: an **app** is the tool that ran the session (`claude` or `codex`). A **surface** is
where it ran (terminal, desktop app, editor, and so on).

### Who owns what in this round

One owner per file. Nobody edits a file they do not own; a needed change is reported to the lead.

| Owner | Files |
|---|---|
| lead | `SCHEMA.md`, `docs/codex-format.md`, `package.json`, merges |
| codex-source | `lib/codex.mjs`, `test/codex.test.mjs`, `test/fixtures/codex/**` |
| server-core | `sample/**`, `scripts/make-sample.mjs`, `lib/tree.mjs`, `lib/normalize.mjs`, `lib/sources.mjs`, `lib/paths.mjs`, `server.mjs`, `test/tree.test.mjs`, `test/platform.test.mjs`, `test/security.test.mjs`, new `test/multi.test.mjs` |
| setup | `lib/setup.mjs`, `lib/config.mjs`, `lib/hooks.mjs`, `hooks.mjs`, `cli.mjs`, `hook-forward.mjs`, new `test/setup.test.mjs` |
| page | `public/index.html`, new `public/onboarding.js`, `public/tour.js` |
| show | `public/show*.js` |
| docs | `README.md`, `docs/development.md`, `FINDINGS.md`, images in `docs/` |

Build sessions never read the real `~/.claude` or `~/.codex`, never write a real settings file, and
never touch port 58431. Tests and trial servers run on made-up data with `CCDASH_DATA`,
`CLAUDE_CONFIG_DIR`, `CODEX_HOME` and `CCDASH_SETTINGS` pointing into the session's own temp folder.

### 7.1 Log event additions

```jsonc
{
  "app": "codex",            // "claude" | "codex". Absent means "claude".
  "surface": "desktop",      // see "Surfaces". Absent when unknown.
  "src": "codex",            // new value: the event was read from a Codex session file.
                             //   A Codex hook event has src "hook" and app "codex".
  "at": 1798019900000,       // when it really happened (epoch ms), when that differs from ts.
                             //   ts stays the time the server logged it, and never goes backwards in the log.
  "ord": 412,                // codex: the record's ordinal in its session file (resume point after a restart)
  "parentSid": "0199…",      // codex: the thread that spawned this one (session_meta.parent_thread_id)
  "nick": "scout",           // codex: agent_nickname of a spawned thread, max 60
  "helper": "guardian_review" // codex: this thread is plumbing, not work the user asked for (see 7.3)
}
```

New `ev` values, all replayed like any other:

| `ev` | `src` | Fields | Meaning |
|---|---|---|---|
| `TurnStart` | `codex` | `sid`, `at`, `model`, `effort` | A turn began (`task_started`). The node is `working`. |
| `Surface` | `appfiles` | `sid`, `surface`, `entrypoint` | Claude Code's own session file says where `sid` runs. |
| `Config` | `server` | `codex: true\|false`, `onboarded: true` | A setup choice changed. Not shown in a node's event list. |

Codex events reuse the existing names so the reducer has one vocabulary: `SessionStart` (first sight
of a thread: `cwd`, `surface`, `title`, `parentSid`, `nick`, `helper`), `UserPromptSubmit` (`prompt`:
first line, redacted, max 120), `PreToolUse` / `PostToolUse` / `PostToolUseFailure` (`tool.name`,
`tool.id` = `call_id`, `tool.summary`, `tool.ms`, `tool.error`), `Stop` (`task_complete`; with
`abort: "interrupted"` and so on for `turn_aborted`), `StopFailure` (`task_complete.error`), and
`Tokens` (same shape as today: `node`, `tokens: {in,out,cw,cr,msgs}`).

Codex token mapping, from `token_count.info.total_token_usage`: `in` = `input_tokens` minus
`cached_input_tokens`; `cr` = `cached_input_tokens`; `cw` = `cache_write_input_tokens` or 0; `out` =
`output_tokens` (it already includes reasoning); `msgs` = number of `token_count` records seen.
A `Tokens` event is written only when the total changed, and at most once every 2 s per node.

### 7.2 The secrets rule for Codex

The same rule as section 1: only a one-line summary of at most 100 characters, redacted, from one known
field per tool. Nothing else of a record is stored: no message text, no command output, no diff, no
reasoning, no file content.

| Codex tool | Field used |
|---|---|
| shell tools (`exec`, `exec_command`, `shell`, `local_shell`, and `CommandExecution` items) | the command line |
| `apply_patch` and `FileChange` items | the changed file paths, comma separated |
| `mcp__*`, `McpToolCall` and anything else | no input at all; summary is empty. The name is `mcp__<server>__<tool>`. |

Shell tools are stored under the name `Shell` and patches under `Patch`, whatever Codex calls them
this month. `lib/codex.mjs` uses `redact` and the line helpers from `lib/normalize.mjs` (server-core
exports them; nothing is copied).

### 7.3 Reading Codex (`lib/codex.mjs`)

Record format: `docs/codex-format.md`.

```js
// Never throws into the server. emit(fields) is the server's emit; state is the reducer state (read only).
export function createCodexSource({ state, emit, env = process.env, now = Date.now, log = console })
// -> { start(), stop(), scanNow(sid?): Promise<void>, enabled(): boolean, setEnabled(bool), status(): {...} }
// status(): { home, found: bool, enabled: bool, threads: number, lastEventAt: number|null }
```

- Folder: `CODEX_HOME`, else `~/.codex`. Only `sessions/**/rollout-*.jsonl` and `session_index.jsonl`
  inside it are ever opened. Nothing in that folder is written, ever.
- It runs only while enabled: `CCDASH_CODEX=1` forces it on, `CCDASH_CODEX=0` off; otherwise the
  stored config decides (7.6), and it is off until the user turns it on.
- **Poll sizes, not times.** On Windows a Codex session file keeps its creation mtime while it grows,
  and `fs.watch` cannot be trusted for the same reason. Every 1 s: `stat` the files known to be live.
  Every 5 s: list the folders for today and yesterday (local dates) for new files. Once a minute, on
  the first look and whenever reading is switched on: sweep the folders from 2 to 30 days back, one
  `stat` per file not yet followed, because a thread stays in the folder of the day it began however
  long it runs. Read from the last byte offset, whole lines only. A line that will not parse is
  skipped and counted.
- **First sight of a file.** If its last record is older than 12 hours, remember its size and import
  nothing. Otherwise import it from the top. Imported events carry `at` (the record's time) and are
  logged with `ts` = now. In an older folder the last record is found by reading the file's tail
  (64 KB, up to 4 MB), and a file with no readable last record counts as quiet. A quiet file that
  later grows is adopted: it gets a `SessionStart` with its original time and then only its new
  records, so its turns before that are not shown and its name, without a Codex title, is its first
  new prompt. A thread that began more than 30 days ago is found only if the log already knows it or
  a hook names it.
- **Restart.** The reducer keeps, per Codex thread, the highest `ord` applied (`state.codex`, a Map of
  thread id to `{ ord }`, filled during replay). A file is re-read from the top and records with an
  ordinal at or below that are skipped, so nothing is logged twice.
- **Ids.** `sid` is the thread id (`session_meta.id`), never the shared `session_id`.
- **Threads that are plumbing.** `thread_source` of `guardian_review` or `memory_consolidation`, and
  `source.subagent` kinds other than `thread_spawn`, get `helper`. They make no node; their tokens are
  added to the parent's `helpers`, exactly like Claude Code's unnamed helper agents.
- **Titles** come from `session_index.jsonl` (`thread_name`), re-read when its size changes, and are
  sent as a `SessionStart`-less update: an `AppId` event with `app: "codex"`, `sid`, `title`.
- **Surface** from `originator`: `Codex Desktop` → `desktop`; `codex-tui`, `codex_cli_rs` → `cli`;
  `codex_exec` → `exec`; `codex_vscode` → `vscode`; `Claude Code` → `plugin`; anything else → the
  originator, lower-cased, max 24. A spawned thread takes its parent's.
- A tool call record becomes `PreToolUse` when it is read and its output record becomes `PostToolUse`
  (or `PostToolUseFailure` when the matching completed item says `failed`, or the exit code is not 0).
  Completed-item records are not turned into second copies of calls already reported.

### 7.4 Reducer additions (`lib/tree.mjs`)

- A node gains `app` (`"claude"` default) and `surface` (`""` when unknown). A subagent, workflow or
  placeholder takes them from its parent.
- Node times use `at` when an event has one: `startedAt`, `lastEventAt`, `endedAt`, `waitingSince`,
  `tool.since`. Run opening and closing, placeholder expiry and every other time rule keep using `ts`.
- A Codex thread with `parentSid` (and no `helper`) is a node of kind `subagent`, id `s:<sid>`, child of
  `s:<parentSid>`, `link: "confirmed"`, named from `nick`, else its first prompt, else `"agent"`.
  Its `agentType` is `nick`. It is `done` at its own `Stop`, `failed` at `StopFailure`, and revived by a
  later `TurnStart`. A parent that arrives later adopts it.
- A root Codex thread is a `session`: `working` on `TurnStart`, `UserPromptSubmit` and tool events;
  `idle` on `Stop`; `failed` on `StopFailure`. Codex writes no end record, so a Codex session is never
  `done`; it leaves the live list by the ordinary 12-hour rule.
- `waiting` for Codex comes only from a hook `PermissionRequest` with `app: "codex"` (7.5). While a
  node is `waiting`, a `PreToolUse` with `src: "codex"` leaves it waiting (the file is read a moment
  after the hook fires). `PostToolUse`, `PostToolUseFailure`, `Stop`, `TurnStart` and
  `UserPromptSubmit` clear it, as for Claude.
- Runs: a root Codex session that spawns threads opens a run under the existing rules.
- **Claude calling Codex.** A Codex root whose surface is `plugin` is attached to the Claude node that
  called it, with `link: "inferred"`. A Claude `PreToolUse` of `Bash` or `PowerShell` whose whole
  command names the plugin's script (`codex-companion`, any case) is logged with `codexCall: true`:
  a boolean at the top level of the event, left out when false, and nothing else of the command is
  stored beyond the usual summary. Candidates are calls whose node still exists and that began at or
  before the thread's `at`. A flagged call counts while it is running (until its `PostToolUse`,
  `PostToolUseFailure` or `PermissionDenied`) and for 30 s after it ended, and never more than
  10 minutes after it began. A call without the flag whose summary mentions `codex` (logs written
  before the flag, or another caller) counts for 30 s from its start. Order of preference: flagged in
  the same `cwd`, flagged in any folder, a mention in the same `cwd`, a mention in any folder; the
  latest wins within a tier. A call logged after its thread is not linked, and no match leaves the
  thread a root. Known gap: any command that names the script is flagged, a `grep` for it included.
- `Surface` sets `surface` on `s:<sid>`: `entrypoint` `cli` → `cli`; `claude-desktop` → `desktop`;
  `claude-vscode` → `vscode`; a value starting `sdk` → `sdk`; containing `jetbrains` → `jetbrains`;
  anything else → the value, max 24.
- `Config` updates `state.config` (`{ codex: bool, onboarded: bool }`) and makes no node.

Node, as sent to the page, gains:

```jsonc
"app": "codex",          // "claude" | "codex"
"surface": "desktop",    // "" | cli | desktop | vscode | jetbrains | sdk | exec | plugin | other text
```

`RunSummary` gains `"apps": ["claude", "codex"]`: the apps of its nodes, root's first.
`/api/run/events` is unchanged; Codex tool names arrive as `Shell`, `Patch`, `MCP`.

### 7.5 Hooks for Codex, and new Claude events (`lib/hooks.mjs`, `hook-forward.mjs`)

- Claude: unchanged, plus any event server-core asks for in its report. `cc-dashboard hooks …` keeps
  working exactly as before; `--tool claude` is the default.
- Codex: `cc-dashboard hooks show|install|remove --tool codex` works on `CODEX_HOME/hooks.json`
  (`CCDASH_CODEX_HOOKS` points it at another file, for trying it on a copy). It adds one entry each for
  `PermissionRequest`, `SessionStart` and `Stop`: `type: "command"`, `async: true`, `timeout: 5`,
  running `node <path>/hook-forward.mjs --app codex [--port N]`. Entries of other tools in the file
  are never touched; ours are recognised by the forwarder path. A backup is written first, as for
  Claude. Codex asks the user to trust new hooks once; the installer says so.
- `hook-forward.mjs --app codex` posts `{ "_app": "codex", ...payload }`. Still silent, still exit 0,
  still under 2 s. `normalize` turns that into a log event with `app: "codex"`, `src: "hook"`; `sid` is
  the thread id taken from the file name in `transcript_path` when there is one, else `session_id`.
  Only `PermissionRequest` changes the tree; `SessionStart` and `Stop` from a Codex hook only make the
  Codex source read that thread's file at once instead of at the next poll.

### 7.6 Setup: config, the first-run API, and the guarded write

`lib/config.mjs` (`loadConfig(dataDir)`, `saveConfig(dataDir, config)`): `config.json` in the data folder, mode 0600: `{ "codex": false, "onboarded": false }`.
Read at start; every change is also logged as a `Config` event so replay and the file agree (the
file wins at start).

`lib/setup.mjs` exports `async setupRoutes(req, res, ctx)`, which resolves `true` when it handled the
request. `server.mjs` awaits it first for any path starting `/api/setup`, before its own method check. `ctx`: `{ port, dataDir, version, config, setConfig,
codex (the source), state, token }`. `setConfig(patch)` is the server's: it merges, saves, logs the `Config`
event and switches the Codex source on or off. Placeholder versions of `lib/codex.mjs`, `lib/config.mjs` and
`lib/setup.mjs` with these signatures are on the branch, so each owner can build against the others.

| Method and path | Returns |
|---|---|
| `GET /api/setup` | `{ version, firstRun, token, onboarded, sample: true, claude: ToolStatus, codex: ToolStatus }` |
| `GET /api/setup/preview?tool=claude\|codex` | `{ file, exists, backup, text }`: what Connect would add, as the same text `hooks show` prints |
| `POST /api/setup/hooks` `{ tool, action: "install"\|"remove" }` | `{ ok, file, backup, added: [event…], note }` |
| `POST /api/setup/config` `{ codex?, onboarded? }` | `{ ok, config }` |

```jsonc
// ToolStatus
{
  "found": true,                  // the tool's own folder exists on this computer
  "folder": "C:\\Users\\…\\.codex",
  "hooks": "installed",           // "installed" | "partial" | "missing"
  "missing": ["PermissionRequest"],
  "reading": true,                // codex only: the session files are being read
  "sessions": 12,                 // sessions of this app the dashboard has seen
  "lastEventAt": 1798019904655,   // null when nothing has ever arrived
  "surfaces": ["desktop", "cli"]  // seen so far
}
```

`firstRun` is true when `onboarded` is false and the log holds no session at all.

**The guarded write.** `POST /api/setup/*` changes files, so it is refused (`403`) unless all of these
hold: the `Host` header is the dashboard's own; the `Origin` header is present and is exactly
`http://127.0.0.1:<port>` or `http://localhost:<port>`; the `X-CCDash-Token` header equals the token;
the content type is `application/json`; the body is under 4 KB. The token is 32 random bytes made at
server start, kept in memory only, and given out only by `GET /api/setup`, which a page on another
origin cannot read. `tool` and `action` are checked against the two fixed lists; no path or command
ever comes from the request. The only files this API can write are the two settings files the
installer already knows and `config.json`.

### 7.7 The sample run (owner: server-core)

A made-up run ships with the program so a new user can see every view before connecting anything.

- `sample/events.jsonl`: a log in the format of section 1, written by `scripts/make-sample.mjs` (kept,
  so it can be regenerated). All names are invented. It holds one run: a Claude Code root in the
  terminal with subagents and a workflow, a Codex thread it called through the plugin (`surface:
  "plugin"`) with one spawned Codex thread, one node `waiting` on a permission prompt, one `failed`
  node, tool calls and token rises throughout, about four minutes long.
- The server replays it into a second, separate state. It never touches the real log.
- Every `GET /api/*` endpoint of section 3 answers from the sample when the query has `sample=1`
  (`/api/stream?sample=1` too). Times are shifted so the sample's last event is about 20 s before the
  request; the shifted state is rebuilt at most once a minute.

### 7.8 Not in this round

Codex cloud tasks, ChatGPT conversations, approving a request from the dashboard, and any change to
the three Show styles' own drawing beyond node identity and status. Also left out: a history of waits
in `/api/run/events`, so a replay marks only the waits still open at the end of the run.

### 7.9 Settled while building

Where 7.1 to 7.7 were silent or wrong, this is what the code does. These lines win over the text above.

**Log and reducer**

- A wait set by a Codex hook is not cleared by a tailed record whose `at` is before `waitingSince`: a
  file read just after the hook can still hold older records.
- A Codex hook `Stop` ends a wait and does nothing else, so approval alerts work with reading off.
- `Stop` with `abort` makes a spawned thread `done` and a root `idle`; the reason is in the event list.
- A Codex title (`AppId` with `app: "codex"`, `title`, no `appId`) outranks the first prompt and can
  be replaced by a later title. A nickname outranks both.
- The 12-hour rule uses `lastEventAt`, so an imported thread counts from when it last did something.
- `state.codex` keeps the highest `ord` per thread as a maximum only. Events at or below it are still
  applied (`Tokens` and `AppId` can carry one); the reader does the de-duplication.
- A helper thread sends one event, `SessionStart` with `helper` and `parentSid`, and makes no node. Its
  usage arrives as a `Tokens` event of the parent with `helpers: { total, agents }`. A helper of a
  helper goes to the first real thread.
- An unadopted Codex thread is, until its parent is seen, a root of kind `subagent`.
- Imported history: runs go by `ts`, so a fan-out read after the fact has a run that starts at import
  time, while its nodes show their real times.
- `Surface` also fills in agents already under the session that have no surface yet.
- At start a `Config` event is logged when `config.json` and the replayed log disagree.
- `UserPromptSubmit` can have no `prompt` (an image only). A command's summary is its first line only;
  a failed command stores `exit code N` and nothing of its output.
- Claude Code's `Interrupt` event (Esc ends the turn; Claude Code 2.1.335 and later) is understood by
  the reducer: stored as `interrupt: { source, reason }`, the session becomes `idle`. **The installer
  does not add it in 0.2**: an older Claude Code that reads the same settings file shows a warning at
  the start of every terminal session for an event name it does not know.

**Setup API**

- What the guard is for: it stops a web page in the user's browser from changing anything, which is
  the attack a local server is exposed to. It does not stop another program on the same computer: a
  non-browser client can read the token from `GET /api/setup` and send any `Origin`. Such a program
  can only pick from the fixed lists (install or remove this dashboard's own hooks, turn Codex reading
  on or off); it cannot choose a path or a command. On a computer with several user accounts, another
  account can reach `127.0.0.1` too, as it already could read the page in 0.1.
- `ctx` is `{ port, dataDir, version, setConfig, codex, state, token, config }`; `config` is a getter,
  read on every request. `setConfig(patch)` takes only the booleans `codex` and `onboarded`, saves
  first, and throws without changing anything when it cannot save.
- Answers: 403 `{ error }` when a guard fails (a body of 4096 bytes or more included); 405 for a wrong
  method; 400 `{ ok: false, error }` for an unknown tool or action or a bad body; 409
  `{ ok: false, error }` when the settings file cannot be read or written (it is left untouched); 500
  with the message when saving the config fails.
- `hooks: "installed"` means the entries are in the file, aim at this dashboard's port and the
  forwarder exists. It does not mean Codex trusts them.
- `note` is a string, `""` when there is nothing to say; `backup` is null when there was no file or
  nothing changed; `added` lists only events that did not reach this dashboard before.
- The Codex command uses the full path to Node, because the portable package has no `node` on PATH.
  Install refuses a path holding characters such as `%` or `$` that would break the command line.
- The forwarder's 2 s limit covers reading its input and sending together.

**Sample**

- Only `sample=1` counts. The sample's times move: it stays put while a `/api/stream?sample=1` is open
  (up to 15 minutes) and otherwise moves after a minute. An older sample run id still answers.

---

## 8. The page in 0.2: tool identity, first run, tour, a more useful Show

Decided with the outside design review of 25 December 2026. Owners: `page` for `index.html`,
`onboarding.js`, `tour.js`; `show` for `show*.js`. (`public/sample.js` in the table of 7 is not
needed: the sample comes from the server, 7.7.)

### Shared between the two owners

`index.html` defines, before any other script runs:

```js
window.CCDash = {
  sample: false,                 // true while the sample run is on screen
  api(path),                     // the path with sample=1 added when sample is on, joined with ? or &
  onSample(fn),                  // fn(sample) is called whenever sample mode changes
  focusNode(id),                 // Live tab: open that node's row and detail
};
```

Every request either owner makes for `/api/…` goes through `CCDash.api`. The Show host re-reads its
run list when `onSample` fires. The server must serve `/onboarding.js` and `/tour.js` (server-core adds
them to the static routes).

### Tool identity

- **Shape and colour together.** Claude Code: a copper circle. Codex: an ice rounded square. These
  are the dashboard's own marks; neither tool's logo is used. Copper and ice come from
  `show-theme.js`; no new colours.
- **Live and History rows:** the mark (12 x 12 px, the Codex square with a 2 px corner) sits right
  after the tree indentation, before the name, and is named `Claude Code` or `OpenAI Codex`. A muted
  label says how a session was started: `Terminal`, `Desktop app`, `VS Code`, `JetBrains`, `SDK`,
  `exec`, `started from Claude` (surface `plugin`). It shows only on root sessions and on a Codex
  session shown under a Claude session; descendants show none, so a label can never be read as
  parentage. The name gives way before the label does. An unknown surface shows no label. The
  tooltip and the drawer's `Runs in` keep the full line, for example `Codex · started from Claude`.
  Tree lines stay neutral.
- **Status keeps its own channel:** the status column and the row background belong to status and
  nothing else. Each status has a glyph and a word, never colour alone: pause bars for waiting, a
  cross for failed, a tick for done, a turning arc for working, a hollow circle for idle.
- **Filter chips** `All`, `Claude`, `Codex`, shown only when both apps have nodes. Filtering to one
  app keeps the ancestors of its nodes on screen, dimmed.
- **Honest about Codex.** Codex shows `waiting` only when its approval alerts are connected. When
  they are not, the Codex chip carries a muted `no approval alerts` note that opens Setup; nothing is
  ever guessed from silence. A Codex tool call is labelled `Last used`, not as running, with the
  tooltip `Codex's files do not say what is running right now. This is its most recent tool call.`
- `quiet 9h` beside a working row becomes `no activity for 9h`. The ancestor badge reads
  `↓ 1 waiting`. A failed row keeps its reason on the same line and drops a reason that says nothing
  new (`failed`, `task failed`).
- **The waiting banner** leads with who waits: `Needs input`, the tool mark, the session's name, then
  `· in <root>` in muted text, and the button `View session`, which expands ancestors, lifts a filter
  that hides the row, scrolls to it, selects it and opens its drawer. With several waiting:
  `2 sessions need input`, the first named as above, then one button per other session. The drawer
  of a waiting session says where to answer: `Answer it in Claude Code (Terminal).`,
  `Answer it in Codex (Desktop app).`, or without the brackets when the surface is unknown.

### First run (`onboarding.js`)

One welcome surface with states, in front of the ordinary page. Shown when `/api/setup` says
`firstRun`; always reachable from a help menu (`?`) in the header holding `Setup` and `Take the tour`.

1. **Welcome**: heading `See which AI session needs you`; text `Follow Claude Code and Codex sessions
   on this computer. Spot agents waiting for input, even several levels deep.`; smaller, `Your session
   data stays on this computer.`; two equal buttons, each with a small line beneath:
   `Explore a sample run` / `Try it without changing anything.` and `Connect my tools` / `Review the
   settings change before applying it.` The illustration's three lower nodes are captioned `Claude`,
   `Codex`, `Needs input`.
2. **What we found**: one card per app, surfaces listed inside the card. Neither found: `We didn't
   find Claude Code or Codex on this computer.` with `Explore a sample run`, `Check again`, and links
   to each tool's install page. One found: its card, the other folded under `Other supported tools`.
   Connecting both is never required.
3. **Connect Claude Code**: `We'll add a small setting so Claude Code can tell this dashboard what's
   happening. We'll save a backup first.` `See exactly what changes` opens the file path and the exact
   text from `/api/setup/preview`. Buttons `Back up and connect`, `Cancel`. Setup also has `Disconnect`.
4. **Connect Codex**: `Start tracking Codex`, with `We'll read Codex's own session files on this
   computer. Nothing is changed.` Once on: `Activity tracking on`. Then, separately:
   `Want approval alerts too?` / `Codex already shares activity through local files. Enable alerts to
   see when it needs your permission.` Button `Enable approval alerts`, then the instruction
   `Choose Trust in Codex` (terminal: `/hooks`; app: Settings > Hooks). A `What's tracked` disclosure
   lists the limits: a tool call appears when it starts and its result when it finishes, the row says
   `Last used` because Codex's files do not say what is running at this moment; cloud tasks are not
   visible.
5. **Ready**: `Ready for your first session` / `Start a session or send a message in Claude Code.
   We'll confirm when we hear from it.` State line `Settings saved · Waiting for first activity`, then
   `First activity received ✓`. `Open dashboard` is available at once. No spinner without end, no
   timeout error, no forced test. Approval alerts are confirmed separately from activity.

Closing the welcome surface posts `onboarded: true`. Nothing is written to any file without a click
on a button that says what it does.

### Sample mode

`Explore a sample run` sets `CCDash.sample`, opens the Show tab on the sample run, and shows a fixed
badge `Sample data · Exit sample` on every tab until the user leaves it. It invites the tour; it does
not start it.

### Tour (`tour.js`)

Five steps on the sample run, about 40 seconds, opt-in only. Progress shown; `Next`, `Skip` and
Escape always work, `Back` from step 2 on; it never advances by itself and never opens over real
work unasked.

1. **Follow a session across tools**: `Copper circles are Claude. Ice squares are Codex. Follow the
   branch from “Plumwick offline mode” to “Look for races in the offline queue” to see Claude start
   Codex.` The two marks are drawn beside the words. The spotlight covers the Name column with its
   tree lines; the card sits beside it without covering the two named rows.
2. **Find who needs you**: `Yellow means someone is waiting for your input. Select the alert to find
   them.` The user clicks the alert to go on.
3. **See what a session is doing**: `Select any session to inspect its activity, model and token
   usage.`
4. **Review past sessions**: `Find previous runs and replay how they unfolded.`
5. **Watch the run in Show**: `Watch a run come alive, change its style or record a clip.`

### Empty states

Live: `Nothing running right now.` with `View history` and `Explore a sample run`. History: `Your
past sessions will appear here.`

### Show (owner: show)

Keep the spectacle: type, orbits, glow, panels and the three styles stay as they are.

- **Identity in the core, status on the rim.** A node's core is a copper circle (Claude) or an ice
  rounded square (Codex). Status is an outer ring with a small glyph at two o'clock: waiting pulses
  slowly, failed keeps a cross. It must still read in greyscale and at half size: cores are always
  solid (glow sits behind them), a dark gap separates core and ring, the ring is round for both
  tools, and cores have a minimum size (about 14 px, more for the waiting or pinned node, in a
  901 x 825 Wide window). When a run has both tools the top band carries a key with the real marks
  and node counts, `● Claude 11   ■ Codex 2`.
- **Attention strip:** sessions waiting on the user, each with the tool mark, a tag and how long it
  has waited, in fixed-width digits: `● Claude · session 1 · A-02 · 28s`, or the real name in place
  of the tag when `Show names` is ticked. Pointing at a tag lights its node and its line back to the
  core; clicking one focuses it on the Live tab. Hidden when nobody waits. Live runs only, never
  during a replay, and never in a saved image, a clip, full screen or Clean.
- **The waiting node's card** stays at least 12 px clear of the node and is joined to it by a fine
  leader line.
- **Credit:** `CC-SESSIONTRACKER · © 2026 @WAITINGONTHECAT`, drawn with the frame in `text2`, in
  every mode and in saved images and clips. It holds no session data.
- **Pin a node:** clicking a node locks the view on it, lights its ancestry, and filters the event
  panels to it. Click again or Escape to release.
- **Since last activity** beside each node's runtime in the roster, so long silence shows.
- **Per-app tokens** as a second line under the token counter, revealed by clicking it. Descendants
  are never counted twice.
- **Toolbar:** power budget and frame-rate read-outs move into a gear menu. Style, layout, run and
  replay stay on the bar.
- If time allows: marks on the replay timeline for failures, waits and agent launches, with jump keys.

Not taken from the review: removing the Node Snapshots, Agent Space and Activity Terrain panels. The
dense panels were asked for by the owner and are part of the look.

---

## 9. 0.3: every light has a reason

The waiting-on-you clock and its receipt, recorded downtime, the connection check, the `Interrupt`
hook, exports that say where they came from, and an honesty pass on the Show tab. Everything in
sections 1 to 8 still holds unless this section says otherwise. Nothing here changes the meaning of
an old log, and a log written by 0.3 is still read by 0.2.0: the one new event has no `sid`, which
0.2.0 ignores, and the new field on `ServerStart` is not looked at.

### Who owns what in this round

One owner per file. Nobody edits a file they do not own; a needed change is reported to the architect.

| Owner | Files |
|---|---|
| architect | `SCHEMA.md`, `package.json`, merges, the placeholder versions named below |
| core | `lib/tree.mjs`, `lib/stats.mjs`, `server.mjs`, `lib/sources.mjs`, `lib/normalize.mjs`, `sample/**`, `scripts/make-sample.mjs`, `test/tree.test.mjs`, `test/multi.test.mjs`, `test/codex.test.mjs`, new `test/stats.test.mjs`, new `test/fixtures/log-0.3.jsonl` |
| setup | `lib/hooks.mjs`, `hooks.mjs`, `lib/setup.mjs`, `lib/paths.mjs`, `lib/config.mjs`, `cli.mjs`, `hook-forward.mjs`, `test/setup.test.mjs`, `test/platform.test.mjs`, `test/security.test.mjs` |
| page | `public/index.html`, `public/onboarding.js`, `public/tour.js`, new `public/receipt.js`, new `public/lights.html` |
| show-host | `public/show.js`, `public/show-theme.js` |
| show-styles | `public/show-reactor.js`, `public/show-brain.js`, `public/show-globe.js` |
| show-panels | `public/show-hud-frame.js`, `public/show-hud-logs.js`, `public/show-hud-charts.js`, `public/show-hud-solid.js` |
| docs (after the rest is merged) | `README.md`, `CHANGELOG.md`, `docs/**`, `FINDINGS.md` |

Placeholder versions are on the branch before anyone starts, so each owner can build against the
others: `lib/stats.mjs` with the `/api/stats` and `/api/waits` routes (fixed made-up figures in the
final shape), `state.heard` (all null), and the static routes of 9.6.

The rules of section 7 for build sessions apply unchanged: never read the real `~/.claude` or
`~/.codex`, never write a real settings file, never touch port 58431; tests and trial servers run on
made-up data in the session's own temp folder, on a five-digit port from 58433 up.

### 9.1 Downtime: what is logged

The dashboard only knows what happened while it ran. From 0.3 the log says when it did not.

- **The heartbeat file.** `alive` in the data folder holds one number: the epoch ms at which the
  server last knew it was running. The server writes it when it starts listening (after reading the
  old value) and every 30 s. It is not part of the log and is never replayed; it exists only so the
  next start can say when the previous run ended. Mode 0600. A missing or unreadable file is no error.
- **`ServerStart` gains `alive`**: the number read from that file at start, when it is a finite
  number not after `ts`. Absent otherwise, and in every log written before 0.3.
- **New synthetic event `Gap`** (`src: "server"`, fields `from`, `ts`): the server's own 5 s tick
  found that it had not run since `from`, more than 60 s ago. The computer was asleep, or the process
  was frozen. Logged once, when the tick runs again. It has no `sid`.

| `ev` | `src` | Extra fields | Meaning |
|---|---|---|---|
| `ServerStart` | `server` | `alive` (optional) | As before. `alive`: when the previous run was last known to be running. |
| `Gap` | `server` | `from` | The server did not run between `from` and `ts`. |

**A downtime** is a stretch `{ from, to, why }` during which nothing was recorded:

| From the event | `from` | `to` | `why` |
|---|---|---|---|
| `ServerStart` with `alive` | the later of `alive` and the `ts` of the last logged event before it | its `ts` | `stopped` |
| `ServerStart` without `alive` (an older log) | the `ts` of the last logged event before it | its `ts` | `stopped` |
| `Gap` | its `from`, or the `ts` of the last logged event before it if that is later | its `ts` | `asleep` |

The first event of a log makes no downtime. A downtime shorter than 1 s is dropped. The rule for an
older log overstates downtime (the server may have run on in silence), which is the safe direction:
a wait is cut short, never stretched. `Tick` events are not logged and do not count as "the last
logged event".

### 9.2 Waits, and the wait-time rule

**A wait** is one stay of one node in `waiting`: from its `waitingSince` until the event that takes
it out of `waiting` (the same clock the node's times use: `at` when the event has one, else `ts`;
never before its start). It belongs to the node, whatever its kind or app.

**Where a wait ends.** Claude Code sends no event when the user answers a permission prompt. The
next thing the dashboard hears is the tool's `PostToolUse`, after the tool has run. That event's
`tool.ms` is the tool's own run time and does not include the time the prompt was open (in real
logs a question left open for minutes reports 0 ms). So a wait closed by a `PostToolUse` or
`PostToolUseFailure` that carries `tool.ms` ends at that event's time minus `tool.ms`, never
before the wait's own start: the run time of an approved command is not time spent waiting for a
person. A wait closed by any other event ends at that event. Two limits follow, and "What each
light means" states both:

- Until the closing event arrives the node still says `waiting`, and a live clock still counts.
  While an approved command is running, the clock on screen can therefore be ahead; it is set back
  to the moment the tool began as soon as the tool finishes. The recorded figure never includes
  the run time.
- A wait whose closing event never arrives (a terminal that was killed; an Esc on a Claude Code
  without the `Interrupt` hook, until the next prompt) counts until the next downtime.

- If an approved command is still running when something else ends the wait (a restart, a sleep,
  an interrupt, a new prompt, the session's end), its run time up to that moment is counted, unless
  the hint below came first.

**The answer, when the transcript shows it.** Claude Code 2.1.353 and later writes a line of type
`call-started` into a session's transcript when a tool call begins to run, with the call's
`toolUseId` and a `timestamp`. It is undocumented. For a tool that needed permission, that is the
moment the user approved (in a real log it fell 6.3 s after the prompt, where the prompt-to-finish
time was 6.4 s and the run 0.1 s). So while a Claude Code node is `waiting` and its latest
`PreToolUse` named a tool with an id, the server reads the end of that node's transcript about
once a second (only a path it is allowed to open, section 1), and when it finds a `call-started`
line with that id it logs one synthetic event:

| `ev` | `src` | Extra fields | Meaning |
|---|---|---|---|
| `ToolStart` | `transcript` | `node` (node id), `tool: { id, name }`, `at` | The tool that node was waiting about began to run at `at`. It has no `sid`, so 0.2.0 ignores it. |

The reducer: a node that is `waiting` and whose tool has that id becomes `working`, and its wait
ends at `at`, never before its start, with `end: { ev: "ToolStart", tool, text: "<tool> began to
run" }`. Any other `ToolStart` changes nothing. When that tool's `PostToolUse` later arrives with
`tool.ms`, the wait that `ToolStart` ended is moved back to the finish time minus `tool.ms` if
that is earlier; it is never moved later. Only the line's `type`, `toolUseId` and `timestamp` are
read. The line also holds the tool's input, which is never stored or logged. If no such line comes
(an older Claude Code, a tool that writes none, a transcript that cannot be read), nothing changes
and the first limit above applies. Codex has no such hint.

A `call-started` line written before the wait began is not an answer to it and is ignored: a
dialog can open while its tool is already running. The node's tool is that of its latest
`PreToolUse`, so if Claude Code ever began a second call while a prompt for the first was still
open, the second call's start would end the wait early. That errs low, like every other doubt
here. The reader looks again only when the transcript has grown, and gives up on a line that more
than 256 KB of later writing has pushed out of reach.

A `PermissionRequest` for a node whose wait a downtime has cut begins a new wait, although the
node never left `waiting`: the answer to the old question may have gone unrecorded.

**A waiting node whose stay is no longer counted** (a downtime cut it) is marked in the snapshot:
the Node of section 3 gains `"waitCut": true`, present only then. The tree still says `waiting`,
but the dashboard cannot vouch for how long: the Show tab's waiting strip writes `since 20:41` for
such a node in place of an age, because an age would count the time the dashboard was away.

**A wait is never counted through a downtime.** When a downtime begins, every wait then open ends,
for counting, at the downtime's `from`. The node itself is left as it is: it still says `waiting`
in the tree until its next event, exactly as in 0.2, because the dashboard cannot know what happened
while it was away. That stay is not counted again after the downtime, however long the node goes on
saying `waiting`. A new stay in `waiting` (a later `PermissionRequest`) is a new wait.

**Wait time** over a period is the length of the union of the waits inside it: the time during
which at least one node was waiting. Two nodes waiting together are counted once. A wait still open
is counted up to now.

The reducer keeps every finished wait as `{ id, app, from, to, start, end, cut }` (`state.waits`, in
the order they ended; `start` and `end` as in 9.3) and every downtime (`state.downs`, in order), for as long as the log is replayed. Neither is
sent to the page as a list; they feed 9.3 only.

Known limit, stated in the README and in "What each light means": a real wait that spans a restart
or a sleep is counted only up to that moment, so downtime can make the figure too low and never too
high. The only things that can make it too high are the limits listed under "Where a wait ends".

### 9.3 The two feeds: `GET /api/stats` and `GET /api/waits`

Both are computed from the reducer's state, never by reading the log again, and must answer quickly
on a log of 100,000 events. With `sample=1` they answer from the sample's state.

**`/api/stats`** is the day's figure, light enough to ask for often. Numbers and times only.

```jsonc
{
  "now": 1798019904655,
  "sample": false,
  "today": {
    "from": 1797984000000,   // the server's local midnight. Sample: the sample's first event.
    "to": 1798019904655,     // now
    "wait": {
      "ms": 2820000,         // wait time in the period, by the rule of 9.2, up to "now"
      "count": 3,            // waits with any part in the period
      "longestMs": 1260000,  // the longest single wait, counting only its part inside the period
      "open": true,          // a counted wait is open at "now": the page may count on from "ms" by itself
      "openSince": 1798019000000   // where the unbroken stretch of waiting that reaches "now" began; null when not open
    },
    "down": {
      "ms": 7200000,         // time in the period that was not recorded: the downtimes of 9.1, plus the
                             //   part of the period before the log's first event
      "count": 2,            // how many separate stretches that was
      "beforeMs": 0          // the part of "ms" that lies before the log's first event: the dashboard was
                             //   not stopped then, it had never run. 0 when the log began before the period.
    }
  }
}
```

**`/api/waits`** is the receipt: the waits and the downtimes behind a figure. It holds names and
one-line event summaries, like `/api/node`, so the Show tab shows it under its own privacy rule (9.11).

| Query | Which nodes | From | To |
|---|---|---|---|
| `scope=today` | every node | as `today` above | now |
| `run=<run id>` | the run's root and members (a closed run: its final tree) | the run's `startedAt` | its `endedAt`, or now while open |
| `root=<node id>` | that node and everything beneath it now | its `startedAt` | now |

An unknown run or node answers `404` with `{}`.

```jsonc
{
  "now": 1798019904655, "sample": false,
  "scope": "today",                 // "today" | "run" | "root"
  "from": 1797984000000, "to": 1798019904655,
  "wait": { "ms": …, "count": …, "longestMs": …, "open": …, "openSince": … },   // as in /api/stats, over this scope
  "down": { "ms": …, "count": … },
  "items": [ Wait | Down, … ],      // oldest first by "from"
  "truncated": false                // true when only the latest 500 items are given. "wait" and "down"
                                    //   are still of everything, so the listed "counted" values then add up to less
}

// Wait
{
  "type": "wait",
  "node": "a:a1111111111111111",
  "name": "Example subagent",       // the node's name
  "root": "Example task",           // its root's name; absent when the node is a root
  "app": "claude", "kind": "subagent",
  "from": 1798019000000,
  "to": 1798019060000,              // null while it is open
  "ms": 60000,                      // its length inside the scope, up to "now" while open
  "counted": 52000,                 // the part of "ms" not already covered by a wait that began earlier.
                                    //   The "counted" values of all waits add up to wait.ms exactly.
  "open": false,
  "cut": false,                     // true: a downtime ended its counting (9.2)
  "start": { "ev": "PermissionRequest", "tool": "Bash", "text": "Bash: echo example" },
  "end":   { "ev": "PostToolUse", "tool": "Bash", "text": "Bash: echo example" }
                                    // null while open. For a cut wait: { "ev": "Down", "why": "stopped" }
}

// Down
{ "type": "down", "from": …, "to": …, "ms": …, "why": "stopped" }   // "stopped" | "asleep" | "before"
                                    // "before": the part of the scope before the log's first event
```

- `start` and `end` are the events that put the node into `waiting` and took it out. `text` is the
  event's one-line description exactly as a node's event list shows it (`/api/node`): it was redacted
  and cut to length when it was logged, and nothing more of the event is kept. `tool` is the tool's
  name when the event has one, and is left out otherwise.
- A wait and a downtime are clipped to the scope. Items of both kinds are in one list so that a
  gap appears where it happened.
- **Codex waits.** A Codex node is `waiting` only through a Codex approval hook (7.4), so a Codex
  wait exists only when approval alerts are really connected. Whether such waits are *counted* by
  these two feeds is a release decision in the code, not a setting: the constant `CODEX_WAITS` in
  `lib/stats.mjs`. It is `false` until the alerts have been seen working on a real Codex, and no
  environment variable, option or page control changes it, so nobody can turn on a figure that has
  not been proven. Left out, a Codex wait is in neither feed; the tree still shows the node as
  `waiting`, as in 0.2. "What each light means" says so, and why.
- The sample: `scripts/make-sample.mjs` gives the sample run two finished waits that overlap each
  other, as well as the wait still open at its end, so the union rule can be checked by hand. The
  expected figures are written as a comment in that script and asserted in `test/stats.test.mjs`.
  The sample holds no downtime. Its open wait is a Claude node, so the clock runs in the sample
  whatever `CODEX_WAITS` says. The server moves the sample to end just now at least every 15
  minutes (7.9), so that open wait never reads more than about 17 minutes however long the sample
  is left on screen.
- There is no figure for sessions, agents, tokens or tool calls in 0.3, and no week.

`lib/stats.mjs` exports `periodStats(state, { now, sample, codexWaits })` and
`waitList(state, { scope, id, now, sample, codexWaits })` (null for an unknown id); `server.mjs`
picks the state and calls them. The union helpers are exported for tests.

### 9.4 The connection check

Setup shows, for each tool, whether a real event has ever arrived and when the last one did. "Real"
means it went through the real log; the sample lives in a state of its own and can never count.

The reducer keeps `state.heard`, filled during replay and live:

```js
state.heard = {
  claude: { hook: null },                          // each is null, or { first, last, count }
  codex:  { hook: null, files: null, ask: null },  // epoch ms of the log's own clock (ts)
};
```

| Key | Counts |
|---|---|
| `claude.hook` | an event with `src: "hook"` whose app is not `codex` |
| `codex.hook` | an event with `src: "hook"` and `app: "codex"`: any of the three Codex hooks ran, so they are installed and trusted |
| `codex.ask` | of those, the `PermissionRequest` events: an approval alert was seen working |
| `codex.files` | an event with `src: "codex"`: a record read from a Codex session file |

`ToolStatus` (7.6) gains `"heard"`: for `claude` `{ hook }`, for `codex` `{ hook, files, ask }`, each
`null` or `{ first, last, count }`. `lastEventAt`, `sessions` and the rest are unchanged.

### 9.5 The `Interrupt` hook and its version rule

Claude Code 2.1.335 and later sends `Interrupt` when an interrupt ends the main conversation's turn
(Esc). The reducer has understood it since 0.2 (7.9): the session becomes `idle`. An older Claude
Code that finds the event name in the settings file opens every interactive session with a warning,
so the installer adds the hook only when it can see that every Claude Code in recent use here is
new enough.

- **Reading the version** (`claudeVersion(env)` in `lib/hooks.mjs`, never throws): look at the
  session transcripts directly inside `projects/*/` of Claude Code's folder that were modified in
  the last 7 days, the 30 newest at most. In each, find the last line that is a JSON object with a
  top-level string `version` of the form `N.N.N`, reading at most the final 256 KB. Only that field
  is used and nothing is stored. The answer is the **lowest** version found, or `null` when no file
  gave one. At most 5,000 files are looked at, and the answer is kept for 60 s.
- **Eligible** means that answer is not `null` and is at least `2.1.335`, compared part by part as
  numbers. When the version cannot be read the hook is not installed.
- **Install** (`hooks install`, `POST /api/setup/hooks` with `install`): when eligible, add one
  entry under `Interrupt` of the same kind as the other HTTP events (`type: "http"`, the same URL,
  `timeout: 2`, no matcher). When not eligible, add none and take out one of ours that is there.
  `added` names `Interrupt` when it was newly added; `note` says in one sentence why it was left
  out, when it was. `hooks show` and the preview say which of the two will happen.
- **Remove** takes it out with the rest.
- **Status.** `Interrupt` never appears in `hooks` or `missing`, so nobody is told their connection
  is partial because of it. `ToolStatus` for `claude` gains:

```jsonc
"version": "2.1.355",     // the lowest version in recent use, or null
"interrupt": "off"        // "on": our entry is in the file and reaches this dashboard
                          // "off": eligible, not installed (Setup offers to add it)
                          // "old": the version is below 2.1.335, not installed
                          // "unknown": the version could not be read, not installed
```

### 9.6 Files the server serves, and what the page shares

New static routes:

| Path | File | Type |
|---|---|---|
| `/receipt.js` | `public/receipt.js` | `text/javascript` |
| `/lights` | `public/lights.html` | `text/html` |
| `/lights.md` | `docs/what-each-light-means.md` | `text/markdown` |

A file that is missing answers 404 and its part of the page simply does not appear.

`index.html` loads `/receipt.js` after the Show files and before `onboarding.js`.

The page tells the Show host about the connection: it calls `window.Show?.setOnline?.(on)` with
`false` when the stream to the server is lost and `true` when a snapshot arrives again. The host
provides `Show.setOnline(on)`; until it is called the host takes the page to be online.

### 9.7 The clock on Show (`show.js`, the three styles)

When a session waits for the user, the Show tab says so in a way that reads in a silent 15-second
vertical clip: the centrepiece changes state and a clock counts up.

**Where the figures come from.** The host asks `/api/waits` for the tree it shows: `run=<id>` for
a past run, `root=<id>` for a live tree. It asks when a tree is chosen, whenever a snapshot changes
which nodes are waiting, and at least once a minute while live. From the items it works out, for
the moment being shown (`hud.now`: the real clock in live, the run's clock in a replay):

```js
scene.wait = hud.wait = {
  active,   // a counted wait covers this moment
  ms,       // how long the unbroken stretch of waiting that covers this moment has lasted; 0 when not active
  total,    // wait time from the start of the scope up to this moment (the union, as in 9.2)
  count,    // waits begun up to this moment
};
scene.state = hud.state =   // the first that applies
    'offline'   // live, and the page has lost the server (9.6)
  | 'waiting'   // wait.active
  | 'working'   // at least one node of the tree is working at this moment
  | 'idle';     // none of the above
```

In a replay the clock follows the replay: the same sums at the replay's own moment, so the clock
runs at the replay's speed and stops where a wait really ended. A wait the feeds do not count
(9.3, Codex) changes neither `wait` nor `state`; the node keeps its own waiting ring.

**What the host draws,** on the canvas, in both HUD modes and both frames, so that it is in every
saved image and clip:

- While `waiting`: the words `WAITING FOR A HUMAN` and under them the clock, `00:47` (`1:02:47`
  from an hour), in the waiting colour, in fixed-width digits that change once a second and never
  ease or blink. It sits just below the core, inside the safe box, and never covers the core's
  middle. The digits are at least 9% of the safe box's height in Portrait and 7% in Wide.
- At any time when `total` is above zero: `WAITED FOR A HUMAN 2M 40S · 3 WAITS` in the foot line of
  the HUD, where `1 waiting` stood. It stays after the wait is over and through the end of a replay.
- Both are drawn from `hud.wait` alone. Neither is shown for a figure of zero.

**What a style does.** Section 6 said the centrepiece never changes hue with state; that is
overridden for one state. While `scene.state` is `waiting` the centrepiece takes
`ShowTheme.status.waiting` in place of ice. What else it does depends on whether anything is
still working (`scene.totals.working`), because the picture must not show less than is true:

- **Waiting, and nothing working:** everything that travels, spins or streams stops. A slow, even
  pulse of the centrepiece's glow (one cycle in 2 s or more) is allowed, because waiting is the one
  thing being said.
- **Waiting, while others still work:** the centrepiece is yellow and the clock runs, and the
  sessions that are working keep what is theirs: the steady motion that says something is working,
  and a pulse for each of their real events, at their own nodes. A viewer reads both "it is waiting
  for a human" and "these others are still busy" from the same picture.

The change of colour takes at most 0.6 s each way. With `reducedMotion` it is the colour change
alone. Nodes keep their own marks and rings throughout.

So the centrepiece has three states a viewer can tell apart, and a fourth when the server is lost:

| State | What the centrepiece does | What it means |
|---|---|---|
| `working` | ice; steady motion, and a pulse for each real event at its node | sessions are working |
| `waiting` | yellow, with the clock; still apart from a slow even pulse, unless others still work | a session is waiting for a person |
| `idle` | ice; the heartbeat of 9.12 rule 2 and nothing else | nothing is working |
| `offline` | the whole frame held still and dimmed, under `DISCONNECTED` | the page has lost its server |

**The receipt.** Clicking the clock or the foot's waited figure opens the receipt of 9.11 for the
same scope. The toolbar's Session group gets a `Waits` button that does the same, so it can be
reached from the keyboard. The attention strip of section 8 is unchanged.

The host may also use the waits to mark every wait on the replay timeline (`hud.marks`), which
lifts the limit of 7.8.

### 9.8 The wait timer on Live (`#waitTimer`, page)

One line on the Live tab, in a strip above the tree's toolbar, shown on Live only. It is a button:

```html
<div id="waitStrip"><button id="waitTimer" type="button"></button></div>
```

Its words come from `today` of `/api/stats`:

- `Waited for you today: 47 min`, then muted `3 waits · longest 21 min`.
- No waits: `Nothing has waited for you today.`
- With real downtime (`down.ms` minus `down.beforeMs`) of a minute or more, muted, after the rest:
  `dashboard off for 2 h 10 min today`. Its tooltip: `Waits are counted only while the dashboard is
  running.`
- With `down.beforeMs` above zero, muted: `recording since 14:02` (the local time of the log's
  first event), in place of counting that stretch as "off". A new user must not be told on their
  first day that the dashboard was off for hours before they had it.
- In sample mode the line reads `Waited for you in this sample: …`.
- Durations are rounded down, never up: under a minute `42 s`; under an hour `47 min`; else
  `1 h 12 min`.

The page asks again when a snapshot arrives (at most once in 5 s) and at least once a minute, and
while `wait.open` is true it counts on by itself between answers. The figure is the server's; the
page never works out a wait from the tree. Clicking the line opens the receipt (9.11) for
`scope=today`. At 375 px wide the strip is at most 64 px high.

### 9.9 Exports (`show.js`)

- **MP4 where the browser can.** The clip is recorded in the first of these that
  `MediaRecorder.isTypeSupported` accepts: `video/mp4;codecs=avc1.640028`,
  `video/mp4;codecs=avc1.42E01E`, `video/mp4`, then the WebM types of 0.2. The button says which
  the user will get, `Record clip (MP4)` or `Record clip (WebM)`, and the file's extension and type
  match. With no recorder at all the button is disabled and its tooltip says why.
- **A source label in every picture.** Every frame the host draws carries exactly one of these, as
  part of the canvas, so every saved PNG and every recorded clip has it:

  | Label | When |
  |---|---|
  | `SAMPLE` | the sample run is on screen (`SAMPLE · REPLAY` in a replay of it) |
  | `REPLAY` | a replay of a real run (with its speed, and `REPLAY ENDED` at the end, as today) |
  | `LIVE` | a real tree, live |
  | `DISCONNECTED` | a real tree, live, with the server lost (9.12) |

  It is the first words of the line at the top of the safe box, in both HUD modes and both frames,
  at least 14 px at a 1080 px wide export, on the scrim, with nothing ever drawn over it. No
  setting, mode or full-screen view removes it.

### 9.10 Contrast

The `working below` count on a row that is waiting, selected and collapsed reaches at least 4.5:1
against the row (it was 4.45:1).

### 9.11 The receipt (`public/receipt.js`, page)

The first inspectable element: the list of waits behind a figure. One implementation, used by the
Live timer and by the Show host.

```js
window.Receipt = {
  // which: { scope: 'today' } | { run: id } | { root: id }
  // names: false hides names and summaries (the Show tab with "Show names" off)
  // label(nodeId): the text to show for a node when names is false (the Show host's own tags)
  open(which, { names = true, label = null } = {}) {},
  close() {},
};
```

It fetches `CCDash.api('/api/waits?…')` and shows a dialog over the page (Escape and a `Close`
button close it; focus returns to what opened it; it reads again every 5 s while a wait is open).

- **Head:** `Waited for you today` (or `in this run`, `in this session`, `in this sample`), then the
  figure in the timer's words: `47 min · 3 waits · longest 21 min`.
- **One row per item, oldest first.** A wait: its start and end as local times with seconds
  (`14:02:11 → 14:23:15`, with the date when it is not today; `still waiting` while open), its
  length, the tool mark of section 8, the node's name and `· in <root>`. Under it, `Began:` and
  `Ended:` with the two events' texts. A cut wait ends `Ended: the dashboard stopped` (or
  `the computer slept`) `· not counted after this`. Where `counted` is less than `ms`:
  `8 s of this overlaps an earlier wait and is counted once`.
- **A downtime** is a row of its own in the same list, set apart: `Dashboard not running`
  (`Computer asleep`, `Before the dashboard's first record`), its two times and its length.
- **Foot:** `Counted: 47 min 12 s`, the sum of the counted parts, which is the figure.
- **Durations in the receipt** carry seconds below an hour, rounded down (`42 s`, `1 min 9 s`,
  `47 min 12 s`, then `1 h 12 min`), in the head, the rows and the foot, so that a reader can add
  the rows up and reach the foot.
- **With `names: false`:** the node is shown as `label(node)` and the two events as their kind and
  the tool's name only (`Permission request · Bash`, `Tool finished · Bash`, `Prompt sent`,
  `Turn ended`, `Interrupted`, `Session ended`), never their text. This is the Show tab's privacy
  rule (section 4) applied to the receipt. The dialog is page, not canvas, so it is in no export.
- Nothing else on the page becomes inspectable in 0.3.

### 9.12 Honesty rules for the Show tab

These bind the host, the three styles and every panel, and override sections 4 to 6 where they
differ. They are what "every light has a reason" means in code.

1. **Nothing moves without data.** Whatever moves, counts, flashes or changes on the canvas does so
   because of the tree or one of its real events. Still decoration that claims nothing (a frame, a
   bracket, a grid, a steady glow) is allowed. Decoration that moves by itself is not: it is tied
   to a real quantity or made still.
2. **Idle looks idle.** While `scene.state` is `idle`, nothing streams, spins, drifts, sweeps,
   blinks, flashes or counts, and nothing reads as activity. This holds in every power mode and for
   the 3D panels' cameras. One thing is allowed, by the owner's ruling: **the heartbeat.** In a live
   view the centrepiece's glow rises and falls slowly, one cycle in about 4 s, by a small amount,
   in its ice colour, with nothing travelling. It is a resting animation: it shows that nothing is
   working, and claims nothing else. It must be plainly slower and calmer than anything real work
   does, so the two cannot be confused in a clip. It is not drawn in a replay, and with
   `reducedMotion` the glow is steady. It is not a sign of the connection: while the page is
   `offline` the whole frame is held still (rule 5), the heartbeat with it, like everything else.
3. **Working.** While it is `working`, steady ambient motion in the centrepiece is allowed: it says
   that something is working, which is true. A discrete signal (a pulse along a link, a flash, a
   burst, a particle sent somewhere) happens only for a real event of that kind, at that node.
4. **Waiting** is 9.7.
5. **Disconnected looks broken.** While it is `offline` the host stops the animation clock, so
   every style and panel holds still, dims the frame, and writes across the middle of the safe box:
   `DISCONNECTED`, `NO DATA SINCE 14:02:11`, and smaller, `The dashboard server is not answering.`
   The source label reads `DISCONNECTED`. Everything resumes when a snapshot arrives.
6. **A replay** obeys the same rules at its own moment. The closing pulse at `finale` marks a real
   end and stays; after it the picture is at rest.
7. **No figure without a source.** Every number on the canvas is in "What each light means" with
   what it counts. A panel that has nothing true to show draws its frame and label and leaves the
   rest empty, as section 5 already says.

**Clocks keep counting.** Elapsed time is real, so a clock is not fake activity: uptime, the
runtime of anything still open, the spawn span and "4s ago" count on at idle. The runtime of a
finished node holds at its end. A rate is different: the rate charts hold their last 60 s of work,
captioned so, when nothing is working.

**One switch per idle behaviour.** The owner judges how calm is too calm when they test. So each
thing that these rules hold still at idle (each centrepiece's ambient motion, the heartbeat's
period, the 3D cameras, the dot before the label, the roster's order, the rate charts, the callout's
tour) is a named constant or a single test at the top of its file, so that letting one of them move
a little at idle is a one-line change.

**As audited.** Every element of the host, the three styles and the panels was listed with what
drove it, and what was moved by the clock alone or by chance was tied to data or made still.
`docs/what-each-light-means.md` is the lasting record of the result. In short:

- **Styles.** The reactor's rock, orbits, beads and shells, the brain's breathing, sliding layers
  and bobbing branches, the globe's turn, the symbol columns and the code rain move only while
  something is working. The brain's timed pulses became one pulse per real tool call. Chance was
  removed: droplet timing and angles are fixed, a flash sits at the node it belongs to, and the
  rain is one seeded set.
- **Panels.** Node snapshots appear on a change, not every 1.6 s. `TOKENS / MIN` prints its
  sample. The rate charts hold the last 60 s of work at idle. The roster is ordered by need, not
  turned every 4 s. The 3D cameras move only while something works. The dot before the label is
  steady and takes the state's colour.
- **Host.** The callout tours only while two or more agents work. A late first token reading is a
  baseline, not a minute's use. Compact figures round down. A run that cannot be loaded says so.

The switches, all held still by default:

| File | Names |
|---|---|
| `show-reactor.js` | `IDLE_ROCK`, `IDLE_ORBIT`, `IDLE_BREATH`, `IDLE_RAIN`, `RAIN_MOVES`, `HEART_PERIOD`, `HEART_DEPTH` |
| `show-brain.js` | `IDLE_ROCK`, `IDLE_SWAY`, `IDLE_BREATH`, `HEART_PERIOD`, `HEART_DEPTH` |
| `show-globe.js` | `IDLE_TURN`, `IDLE_BREATH`, `IDLE_RAIN`, `RAIN_MOVES`, `HEART_PERIOD`, `HEART_DEPTH` |
| `show.js` | `IDLE_DOT_BEAT`, `IDLE_CALLOUT_TOUR`, `IDLE_WAIT_RING`, `IDLE_RATES_RUN` |
| `show-hud-frame.js` | `IDLE_DOT_BREATH`, `IDLE_BRACKET_BREATH` |
| `show-hud-charts.js` | `RATES_HOLD_AT_IDLE`, `ROSTER_IDLE_TURN_SECONDS` |
| `show-hud-logs.js` | `SNAPSHOTS_PACED_AT_IDLE` |
| `show-hud-solid.js` | `IDLE_DRIFT` |

Known and left: the animation clock advances by at most 0.25 s a frame, so in a browser tab that is
throttled to about one frame a second the heartbeat takes about 16 s, not 4.

### 9.13 "What each light means"

`docs/what-each-light-means.md` lists every element of the Show tab: the source label, the clock,
the headline and foot figures, the node marks and rings, each centrepiece, each panel. For each:
what drives it, and what the tracker cannot know. `public/lights.html` shows that file in the
app's own look, reading `/lights.md` and turning its headings, paragraphs, lists, tables, bold and
code into HTML with a small routine of its own (no library). The `?` menu in the header
links to `/lights` as `What each light means`, opened in a new tab, and the README links to the
file. The Show toolbar carries no link to it: the page is the reference, not a step on the way.

### 9.14 Not in this round

Sound, a share card, week figures, counts of sessions, agents, tokens or tool
calls, any figure in money, stale or stuck detection, rebuilding missed events from the tools'
files, new centrepieces or skins, making charts inspectable. `Interrupt` for Codex: Codex already
reports an aborted turn in its session file (7.1).

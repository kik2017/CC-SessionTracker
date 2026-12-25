# How sessions are linked: the findings

Evidence gathered on one Windows 11 machine on 2026-12-23, before the dashboard was written. Desktop app
sessions ran Claude Code **2.1.355** (bundled with the app). Nothing here was checked on macOS or Linux.
**Every id, name, path and process number below is made up**; their shapes and the relations between
them are as observed.

Sources:

- Current docs, read from https://code.claude.com/docs/llms.txt (hooks, sub-agents, agent-view,
  sessions, workflows, agent-teams pages).
- A temporary logging hook (a small script wired up in this project's `.claude/settings.local.json`)
  that recorded every hook payload to a file. The hook, the script and the raw payload log were
  deleted once the evidence below was written up, because raw payloads contain full tool inputs.
- A small fan-out from the test session: one subagent, one two-agent workflow, one child session.

## Corrections to the starting notes

| Starting note | What is true here |
|---|---|
| `claude agents --json --all` prints state, status, waitingFor, name, sessionId | The docs list those fields, but on this machine every entry had only `pid, cwd, kind, startedAt, sessionId, name, status`, with `status` = `idle` or `busy`. No `state`, no `waitingFor`, no parent field. The docs also say subagents and teammates are never listed as rows. |
| Is the app's Claude Code on PATH? | No. `claude` is not on PATH at all. The app's copy is at `%LOCALAPPDATA%\Claude-Data\<profile>\claude-code\2.1.355\<build>\claude.exe`. A separate terminal install at `~\.local\bin\claude.exe` is version 2.1.311. |
| `~/.claude/jobs/<id>/state.json` per session | The folder does not exist on this machine. Per-session files are `~/.claude/sessions/<pid>.json` instead (undocumented). |
| SessionStart can be an HTTP hook | No. The docs say SessionStart takes only `command` and `mcp_tool` hooks. All the other events used here accept `http`. |
| Hook payloads have no model or effort | They do: `model`, `effort.level` and `context_window` are on tool and stop events (documented, v2.1.345+). `SubagentStart` and `Notification` do not carry them. |
| Hooks might not fire inside workflow agents | They do. See question 3. |
| Default hook timeout | 600 seconds unless `timeout` is set. A failed, timed-out or unreachable HTTP hook is non-blocking by default. |

Also worth knowing: edits to hooks in a settings file were picked up by an already-running session
within seconds (the docs say "normally picked up automatically by the file watcher").

## 1. Where is the parent-to-child session link stored?

There are two different links, with very different answers.

**Session to subagent: in every hook payload (documented).** Events fired inside a subagent carry
the parent's `session_id` plus the subagent's `agent_id` and `agent_type`. Real pair:

- parent session `11111111-1111-4111-8111-111111111111`
- child subagent `a1111111111111111` (`agent_type: "Explore"`)
- the parent's `PostToolUse` for the `Agent` tool returned `tool_response.agentId = "a1111111111111111"`
  for `tool_use_id toolu_01EXAMPLE`
- the subagent's transcript is `<project>/11111111-…/subagents/agent-a1111111111111111.jsonl`, and its
  `agent-a1111111111111111.meta.json` holds the same `toolUseId` and `spawnDepth: 1`

**Session to session: only in the desktop app's own data folder (undocumented).** No hook payload,
no transcript line, no `claude agents` field and no `~/.claude/sessions` field names a parent
session. The app stores it in one JSON file per session:

`%LOCALAPPDATA%\Claude-Data\<profile>\claude-code-sessions\<account>\<org>\local_<uuid>.json`

Relevant keys: `sessionId` (the app's id, `local_<uuid>`), `cliSessionId` (the Claude Code session
id that hooks report), `spawnedFrom.sessionId` (the parent's app id), `spawnedFrom.title`,
`spawnedFrom.name`, `startChain.firstSessionId` (the root's app id) and `startChain.depth`.
Most session files on the test machine had `spawnedFrom`, and every parent id in one resolved to another file.

Real pair, from the child session started in this test:

- child app id `local_bbbbbbbb-2222-4222-8222-222222222222`
- its record: `spawnedFrom.sessionId = local_aaaaaaaa-1111-4111-8111-111111111111`,
  `startChain = { firstSessionId: local_aaaaaaaa-…, depth: 1 }`
- parent app id `local_aaaaaaaa-1111-4111-8111-111111111111`, whose record has
  `cliSessionId = 11111111-1111-4111-8111-111111111111` (the test session)

A second undocumented file maps the two id types from the Claude Code side:
`~/.claude/sessions/<pid>.json` has `sessionId` (Claude Code id) and `hostSessionId` (app id). For the
test session: `1001.json` → `sessionId 11111111-…`, `hostSessionId local_aaaaaaaa-…`.

After the folder was trusted and the child ran, its record gained
`cliSessionId = 22222222-2222-4222-8222-222222222222`, and `~/.claude/sessions/2002.json` appeared with
`sessionId 22222222-…` and `hostSessionId local_bbbbbbbb-…`.

**Hooks carry the link too, in prompt text.** Two `UserPromptSubmit` payloads identify the pair
without any undocumented file:

- The child's first prompt is wrapped by the app: `Background (from the session that started this
  one): … Task: <the exact prompt the parent passed to the spawn tool> … Shared notes folder for this
  group of sessions (…): …\side-session-notes\local_aaaaaaaa-…`. The task text matches the parent's
  `tool_input.prompt`, and the path names the group's root app id.
- When the child ends a turn, the parent gets a note as a prompt: `The session "Hook test: child
  session" you started (local_bbbbbbbb-…) finished a turn. Its Claude Code session is 22222222-….`

The child's own events (`SessionStart`, `UserPromptSubmit`, tool events) carry no title, no app id and
no parent field. Its subagent (`a2222222222222222`, Explore) linked to it the normal way, so the test
tree is two levels deep: session `11111111` → session `22222222` → subagent `a2222222222222222`.

## 2. Which tool spawns a full session, and what does its PostToolUse contain?

The tool is `mcp__ccd_session__start_session`, an MCP tool built into the desktop app
(`mcp_server: { name: "ccd_session", source: "sdk", built_in: true }`).

Its `PostToolUse` payload has `tool_input` (`title`, `name`, `prompt`, `background`, `model`,
`effort`, or just `proposal_id` when starting a proposed card) and a `tool_response` that is a text
block, not structured data:

`Started session "Example child task" (session_id: local_bbbbbbbb-2222-4222-8222-222222222222, name: hook-test-child-session). …`

So it does include the child's id, but it is the **app id** inside a sentence, not the Claude Code
`session_id` that the child's own hooks report. The two are bridged by the prompt text described in
question 1 (hooks), or by the undocumented files.

## 3. Do hooks fire inside dynamic workflow agents?

Yes. A two-agent workflow (`two-agent-probe`, run id `wf_00000000-001`) produced, for each agent,
`SubagentStart`, `PreToolUse`, `PostToolUse`, `PostToolBatch` and `SubagentStop`, all with the
parent's `session_id`, the agent's own `agent_id` (`a3333333333333333`, `a4444444444444444`) and
`agent_type: "workflow-subagent"`.

The payloads do not name the workflow run. The link from agent to run is:

- the parent's `PostToolUse` for the `Workflow` tool returns `runId`, `workflowName` and
  `transcriptDir`
- each agent's `SubagentStop.agent_transcript_path` sits inside that directory
  (`…/subagents/workflows/wf_00000000-001/agent-<agent_id>.jsonl`)

So a workflow can be shown agent by agent, with the run as their parent node.

## 4. Where do per-message token counts live?

In the transcripts, not in hooks.

- Transcript: every `assistant` line has `message.usage` with `input_tokens`, `output_tokens`,
  `cache_creation_input_tokens` and `cache_read_input_tokens`; the model is at `message.model`.
- One API message is written as several lines (one per content block) and each repeats the same
  usage. In the test session, 71 assistant lines were 24 distinct `message.id` values, and usage never
  differed between lines of the same id. **Count once per `message.id`**, or totals come out about
  three times too high.
- Subagent and workflow-agent transcripts have the same layout, in their own files under
  `<session-id>/subagents/`. Their usage is not included in the parent's file.
- Hook payloads carry no token counts, with one exception: the `Agent` tool's `tool_response` on a
  foreground run has `totalTokens` and `usage`, which the docs say cover "the final request only".
  Not usable as a total.

The transcript path comes from documented hook fields (`transcript_path`, `agent_transcript_path`),
but the line format is described by the docs as internal and liable to change between versions.

## 5. What signals that a session is waiting on me?

Hook events, and they are enough on their own. Captured when the test session showed a question
dialog:

| Time | Event |
|---|---|
| 09:58:20.994 | `PreToolUse`, `tool_name: "AskUserQuestion"` |
| 09:58:20.999 | `PermissionRequest`, `tool_name: "AskUserQuestion"` |
| 09:58:26.999 | `Notification`, `notification_type: "permission_prompt"`, message "Claude needs your permission to use AskUserQuestion" |
| 09:58:46.413 | `PostToolUse` for the same `tool_use_id` (answered) |

`PermissionRequest` did not fire for any of the dozens of tool calls that auto mode approved by
itself, so it is a clean signal. The waiting state ends at the next `PostToolUse`,
`PostToolUseFailure` or `PermissionDenied` for that session.

Status fields exist too but are weaker here: `~/.claude/sessions/<pid>.json` has `status`
(`idle`/`busy` seen), and the app's session record has `interruptedAwaitingPerson`. The documented
`status: "waiting"` plus `waitingFor` in `claude agents --json` did not appear in this version's
output.

**Not captured:** an ordinary tool permission prompt (as opposed to a question dialog), and a prompt
raised from inside a subagent. Both are checked in step 3.

## Other things the payloads showed

- Claude Code runs unnamed helper agents: `SubagentStop` arrived for three agent ids with an empty
  `agent_type` and no `SubagentStart` (`a5555555555555555`, `a6666666666666666`, `a7777777777777777`).
  They have transcripts and use tokens but are not part of the fan-out, so they get no node; their
  usage is added to their session's figure.
- A background subagent's parent gets `Stop` while the subagent is still running; the `Stop` payload
  lists it under `background_tasks` with `status: "running"`.
- `SessionStart` for a spawned session has only `session_id`, `transcript_path` and `source`.

## What blocked the test

On the first attempt the child session was created by the app but never ran. From the app's log:

`Workspace C:\Users\you\cc-dashboard is not trusted (session_start)` /
`side session … did not start: Workspace requires trust approval before starting a session.`

This folder's `hasTrustDialogAccepted` flag in `~/.claude.json` is `false`. A session that another
session spawns will not start here until the folder is trusted. The user approved trust and restarted
it, after which it ran normally. The same thing will happen in any untrusted folder the orchestrator spawns into, and a session that
fails this way fires no hooks at all; the only trace is the parent's `start_session` call.

## Chosen linking method

1. **Subagents, nested subagents and workflow agents: hooks only.** `agent_id` and `agent_type` on
   each event attach a node to its session. The `Agent` tool's `PreToolUse`/`PostToolUse` on the
   caller (which carries the caller's own `agent_id` when a subagent spawns a subagent) gives the
   exact parent and the description used as the node's name. The `Workflow` tool's `PostToolUse`
   gives the run that workflow agents hang under. All documented.
2. **Session to child session: hooks first, undocumented files to confirm.**
   - From hooks: the parent's `start_session` call is recorded as a pending child (title, app id,
     time, and a hash of the prompt it passed). A new session whose wrapped first prompt hashes to the
     same value is attached to that parent at once. The parent's later hand-back note, which states
     the child's app id and Claude Code id together, fixes the link by exact id.
   - Both signals arrive in documented hook fields (`tool_input`, `tool_response`, `prompt`), but the
     wording inside them belongs to the desktop app and could change. If it does, links fall back to
     "oldest pending child", marked as inferred.
   - From the two undocumented files, when they are readable and still have the expected keys: the
     app record's `spawnedFrom.sessionId` and the id mapping (`cliSessionId`, or `hostSessionId` in
     `~/.claude/sessions`) confirm or correct the link, which is then marked confirmed.
   - If those files move or change shape, the dashboard logs one warning and carries on with the
     hook links. A session that matches nothing is shown as its own root.
   - A pending child that never reports in is shown as failed ("did not start"), which is exactly the
     trust failure above.
3. **Tokens: transcripts**, counted once per `message.id`, read from the paths the hooks supply. If a
   transcript cannot be parsed the node shows no figure rather than a wrong one.
4. **Waiting: hooks** (`PermissionRequest`, and `Notification` of type `permission_prompt`,
   `elicitation_dialog` or `agent_needs_input`).

Not used: `claude agents --json` (no parent field, no waiting field in this version, and it does not
list subagents) and `~/.claude/jobs` (absent here).

## 0.2: what was learned about Codex

Added in December 2026 for Codex support. It rests on two things: the `openai/codex` source and its
app-server schema, and the structure of real session files written by codex-cli 0.179 and the Codex
desktop app on the same Windows 11 machine (key names and enum values only; no content was copied).
Codex does not document any of this. **Seen** below means observed in real files; **source** means read
in Codex's source and not seen happening. The record by record description is in
[docs/codex-format.md](docs/codex-format.md).

### Where does Codex record what a session does?

One file per thread, `sessions/<year>/<month>/<day>/rollout-<local time>-<thread id>.jsonl` in
`CODEX_HOME` (default `~/.codex`), dated by when the thread started, and appended line by line while it
runs (**seen**). The first line is `session_meta`. Its `id` is the thread's own id; `session_id` is
shared by a whole tree, so it cannot name a node (**seen**). A title is written only to
`session_index.jsonl`, and not every thread has one (**seen**). Codex also has an older mode that
numbers no lines (**source**).

A thread stays in that folder however long it runs. So the reader looks for new files under today's and
yesterday's date every few seconds, and goes through the folders from 2 to 30 days back once a minute.
A thread that began longer ago is found only if the log already knows it or a hook names it.

### Can a file's time say that a session is live?

No. On Windows a session file keeps the modified time of its creation while it grows, for hours
(**seen**). The reader compares sizes instead, and does not rely on `fs.watch`.

### Where is a thread running?

`originator` in `session_meta` says it. `source` does not: the desktop app and plugins that drive Codex
both write `vscode`.

| Where | `originator` | Basis |
|---|---|---|
| Desktop app | `Codex Desktop` | seen |
| Started by Claude Code's Codex plugin | `Claude Code` | seen |
| A spawned thread | its parent's | seen |
| Editor extension | `codex_vscode` | source |
| Terminal | `codex-tui` or `codex_cli_rs` | source |
| `codex exec` | `codex_exec` | seen |

### Has Codex been followed for real?

Partly (**seen**, 25 December 2026, on Windows). With reading turned on, the dashboard picked up a
`codex exec` run within 5 seconds of its start and labelled it `exec`. It went from working to idle,
its tokens rose, and each shell call was recorded with a one-line summary; the calls failed inside
Codex and showed as failed. Two threads started by Claude Code's Codex plugin appeared, labelled
`started from Claude`. Not seen: a desktop app thread followed while it runs, a terminal or editor
session, approval alerts and hook trust.

### What signals that Codex is waiting for the user?

Nothing in the session files: approval and question requests are not written to them (**source**). The
`PermissionRequest` hook is the only local signal (**source**). No real hook payload has been
received, so the dashboard's handling of one is built from the source and documentation alone.

### Is `exec` a shell command?

No. Its input is a short JavaScript program that calls `tools.exec_command`, `tools.apply_patch` and
others, so one `exec` can run several commands (**seen**). In the files checked, 123 of 192 such
programs never mention `tools` at all, for a reason not known; the public 0.179.0 source does not
explain it. Where one holds a `cmd: '…'`, that command is shown while it runs; otherwise the call shows
as `Shell` with no summary. The finished items that follow say what ran, and carry ids of their own
that do not match the call's (**seen**). So some calls get their name and summary only when they end.

### Does a thread's file hold only its own records?

No. It can start with records copied from its parent (**seen**).
`session_meta.subagent_history_start_ordinal` says where the thread's own records begin, and the copied
token total is inside the thread's figures, so it is subtracted. In the files checked, only guardian
helper threads had copied history (6 of 11); none of the 7 spawned threads did.

### How does Codex decide that a hook is trusted?

By position (**source**, tag `rust-v0.179.0`): the file, the event, the group's index and the
handler's index, with a hash of the entry. So moving another tool's entry would silently untrust it.
The installer edits its own entries where they stand and never reorders the file. Whether a hook is
trusted cannot be read from the file; only an event arriving shows it. Also from the source: a
`hooks.json` with any top-level key other than `hooks` and `description` is ignored as a whole, and
there is no HTTP hook type.

### What runs a hook's command on Windows?

The session's shell, `powershell -NoProfile -Command` or `cmd /C` (**source**). A quoted program path
followed by a quoted argument is a syntax error in PowerShell, so the installed line is
`cmd.exe /d /c call "<node>" "<forwarder>" --app codex`, which both read the same way. A path holding
characters such as `%` or `$` would still break it, and the installer refuses one.

### Not verified

Codex's hooks running inside Codex and its trust step; a desktop app thread followed while it runs;
sessions from a terminal or an editor extension; anything on macOS or Linux.

## 0.2: Claude Code outside the desktop app

A `claude -p` run reached the dashboard through the user-level hooks and was labelled `SDK`: its entry
point reports itself that way (**seen**). It failed at login, so only its start and failure were seen. An interactive
terminal session has not been tried. A `claude` started from inside a desktop app session inherits the
app's marker and is labelled `Desktop app`.

## 0.3: what was learned about waiting

From Claude Code's hooks reference and the structure of real logs and transcripts on one Windows 11
machine, December 2026. Structure only: no value from any session is given. **Seen** and **docs** are
used as above.

### Does Claude Code say when a permission prompt is answered?

No. No hook event fires at approval (**seen**). The next event is the tool's `PostToolUse`, after the tool
has run.

### Can the approval be worked out afterwards?

`PostToolUse` carries `duration_ms`, the tool's run time, which excludes time spent in a permission prompt
(**docs**: the hooks reference says so). So the prompt was answered about `duration_ms` before the event,
and the dashboard ends the wait there.

### Which Claude Code wrote a transcript?

Transcript lines carry a top-level `version` (**seen**). The dashboard reads it from the end of recent
transcripts to decide whether the `Interrupt` hook may be added. The line format is internal to Claude
Code.

### Does anything say that an approved tool has started?

Claude Code 2.1.353 and later writes a transcript line of type `call-started` with the call's
`toolUseId` and a `timestamp` (**seen**). It is written for tools that do things, not for read-only tools or
for questions to the user (**seen**). For a tool that needed permission, its time was when the prompt was
answered, not when the tool finished (**seen**). It is undocumented. The line also holds the tool's input, which the dashboard neither stores nor logs.
The dashboard's reader was derived from this structure and tested on made-up files; it has not been run
against a live session.

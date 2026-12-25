# Codex session files, as the dashboard reads them

What `lib/codex.mjs` relies on. Worked out from codex-cli 0.179 and the Codex desktop app in December
2026, from the `openai/codex` source and from the structure of real files (key names and enum values
only; no content was copied). Codex does not document this format, so it can change.

Things marked **seen** were observed in files. Things marked **source** come from Codex's source or
its app-server schema and were not observed.

## Where

`CODEX_HOME` (default `~/.codex`):

- `sessions/YYYY/MM/DD/rollout-<local time>-<thread id>.jsonl`: one file per thread, created when the
  thread starts, appended and flushed line by line while it runs. Every file ends in a newline. A
  thread stays in the folder of the day it began, however long it runs.
- `session_index.jsonl`: `{ id, thread_name, updated_at }` per line. The only place a thread's title is
  written as text. Not every thread has a line.

**Windows:** a file's modified time stays at its creation time while it grows, for hours. Poll the
size. Do not rely on `fs.watch` or mtime.

## One line

```jsonc
{ "timestamp": "2026-12-24T02:39:32.118Z", "ordinal": 0, "type": "session_meta", "payload": { … } }
```

`ordinal` counts from 0 without gaps. Line 1 is always `session_meta`. Codex's source also has an older
mode that writes no `ordinal`; the reader then counts lines instead.

## Records

| `type` / `payload.type` | Payload keys the dashboard uses | Notes |
|---|---|---|
| `session_meta` | `id` (thread id), `session_id` (root thread id, shared by the whole tree), `parent_thread_id?`, `cwd`, `originator`, `source` (a string, or `{ subagent: { thread_spawn \| other \| review \| compact } }`), `thread_source?` (`user \| subagent \| guardian_review \| memory_consolidation`), `agent_nickname?`, `agent_path?`, `cli_version` | seen. `source.subagent.thread_spawn` holds `parent_thread_id`, `depth`, `agent_path`, `agent_nickname`. |
| `turn_context` | `turn_id`, `cwd`, `model`, `effort`, `approval_policy`, `sandbox_policy.type` | seen |
| `event_msg` / `task_started` | `turn_id`, `started_at` (unix seconds) | seen. A turn is running from here until `task_complete` or `turn_aborted` with the same `turn_id`. |
| `event_msg` / `task_complete` | `turn_id`, `duration_ms`, `error?{ message }` | seen; `error` is source only |
| `event_msg` / `turn_aborted` | `turn_id`, `reason` (`interrupted`; source: `replaced`, `review_ended`, `budget_limited`) | seen |
| `event_msg` / `token_count` | `info.total_token_usage { input_tokens, cached_input_tokens, cache_write_input_tokens, output_tokens, reasoning_output_tokens, total_tokens }`, `rate_limits` | seen. `input_tokens` includes the cached ones. `info` can be null. |
| `event_msg` / `item_completed` | `turn_id`, `item { type, id, … }` | seen. Item types below. Written only when the item is finished. |
| `response_item` / `function_call` | `name`, `namespace?`, `arguments` (a JSON string), `call_id` | seen. Written before the tool runs. |
| `response_item` / `function_call_output` | `call_id`, `output` | seen. Written after. |
| `response_item` / `custom_tool_call`, `custom_tool_call_output` | `name`, `input` (string), `call_id`; `call_id`, `output` | seen. See "The `exec` tool" below. |
| `response_item` / `message` | `role`, `content[]` | seen. Not used: user-role messages include text the harness injected. Take prompts from `UserMessage` items. |
| anything else | | ignored: `reasoning` (encrypted), `compacted`, `world_state`, `thread_settings_applied`, `token_usage_record`, `agent_message`, and the rest |

`item.type` values (PascalCase):

| Item | Keys | Use |
|---|---|---|
| `UserMessage` | `content[] { type: text \| image, text }` | The prompt the user typed. First line only. |
| `CommandExecution` | `command[]`, `exit_code`, `status` (`completed \| failed \| declined`), `duration { secs, nanos }` | Tells whether a shell call failed. |
| `FileChange` | `changes { <path>: { type } }`, `status` | Changed paths. |
| `McpToolCall` | `server`, `tool`, `status`, `result.isError` | Name only. |
| `SubAgentActivity` | `agent_thread_id`, `kind` (`started \| interacted \| interrupted \| completed`) | A child thread's life, seen from the parent. |
| `AgentMessage`, `Reasoning`, `CollabAgentToolCall`, `ImageView`, `ContextCompaction`, `Extension` | | Not used. |

## The `exec` tool

`exec` is not a shell call. Its `input` is a short JavaScript program that calls
`tools.exec_command(...)`, `tools.apply_patch(...)` and others, so one `exec` can run several
commands. The reader stores only the command line or the changed paths it finds in that program,
never the program itself, and counts the `exec` as failed if any command in it failed.

- Many `exec` inputs never mention `tools` at all (123 of 192 in the files this was checked against;
  the cause is not known, and the public 0.179.0 source does not explain it). When such a program
  holds a `cmd: '…'`, the reader shows that command while it runs; otherwise the call shows as `Shell`
  with no summary. Either way it gets its real name and summary from the finished items, so a
  `PostToolUse` can differ from its `PreToolUse` in name and summary. They share `tool.id`.
- `encrypted_content` on a tool call sits beside a readable `input`; it does not replace it.
- Items produced inside a program (`CommandExecution`, `FileChange`) carry ids of their own that do not
  match the `call_id`; they belong to the program that is open at that moment.
- Other tool names seen, stored by name with an empty summary: `view_image`, `write_stdin`,
  `wait_agent`, `spawn_agent`, `list_agents`, `send_message`, `list_agent_models`, `sleep`.

## Copied history

Seen: a thread's file can begin with records copied from its parent. `session_meta` then holds
`subagent_history_start_ordinal`, the ordinal where the thread's own records begin, and the thread's
`token_count` figures include the copied total, so the reader subtracts it. In the files this was
checked against, only guardian helper threads had copied history (6 of 11); none of the 7 spawned
threads did. The subtraction therefore lowers the parent's `helpers` total.

`turn_context` can arrive several records after `task_started`; a turn's model and effort are known
only then.

## Which surface

`source` alone is not enough: the desktop app and plugins that drive Codex both write `vscode`. Use `originator`.

| Surface | `originator` | Basis |
|---|---|---|
| Desktop app | `Codex Desktop` | seen |
| Started by Claude Code's Codex plugin | `Claude Code` | seen |
| Editor extension | `codex_vscode` | source |
| Terminal | `codex-tui` or `codex_cli_rs` | source |
| `codex exec` | `codex_exec` | source |
| A spawned thread | its parent's | seen |

## What the files do not say

- **Waiting for the user.** Approval and question requests are never written. The `PermissionRequest`
  hook is the only local signal (section 7.5 of `SCHEMA.md`).
- A tool call in progress, beyond "called, no output yet". Items appear only when finished.
- Streaming text, reasoning, which thread is open in the app.
- Anything about Codex cloud tasks.

## Hooks, briefly

Codex has hooks (stable in 0.179): `CODEX_HOME/hooks.json`, shape `{ "hooks": { "<Event>": [ { "matcher"?, "hooks": [ { "type": "command", "command", "commandWindows"?, "timeout", "async" } ] } ] } }`.
Payload on stdin: `session_id`, `transcript_path` (the rollout file, or null), `cwd`,
`hook_event_name`, `model`, and per event `turn_id`, `tool_name`, `tool_input`, `source`, `reason`.
Hooks are synchronous unless `async: true`. A new or changed hook runs only after the user trusts it
(`/hooks` in the terminal, Settings > Hooks in the app). There is no HTTP hook type. `notify` in
`config.toml` holds one command and the desktop app uses it, so the dashboard leaves it alone.

Checked in Codex's source at tag `rust-v0.179.0`:

- **Trust goes by position.** A hook's trust is stored under file, event, group index and handler
  index, with a hash of the entry. Moving another tool's entry silently untrusts it, so the installer
  edits its own entries in place and never reorders the file. Removing ours from in front of another
  tool's entry leaves an empty group behind for the same reason.
- **On Windows the command goes to the session's shell**, `powershell -NoProfile -Command` or
  `cmd /C`. A quoted program path followed by a quoted argument is a syntax error in PowerShell, so
  the installer writes `cmd.exe /d /c call "<node>" "<forwarder>" --app codex`, which runs in both.
  `commandWindows` exists as an override and is not used.
- **Unknown top-level keys make Codex ignore the whole file.** Only `hooks` and `description` are
  allowed; the installer warns when it finds another.
- Whether a hook is trusted cannot be read from the file. Only an event arriving proves it.

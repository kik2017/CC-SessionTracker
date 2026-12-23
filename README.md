# cc-dashboard

See your Claude Code sessions, subagents and workflows in a live tree on your own computer.

`CC-SessionTracker` is the repository name. The program and command are called `cc-dashboard`.

This is an unofficial fan project, not affiliated with or endorsed by Anthropic.

[Quick start](#quick-start) · [Privacy and safety](#privacy-and-safety) · [Platforms and known limits](#platforms-and-known-limits) · [Removing everything](#removing-everything)

![The Show tab in Wide: a glowing brain in the middle, surrounded by an event stream, agent roster, charts and three 3D charts](docs/show-wide.jpg)

<details>
<summary>See the live session tree and the vertical layout for clips</summary>

![The Live tab: a tree of sessions, subagents and a workflow, with one failed and one waiting for input](docs/live-tree.jpg)

<img src="docs/show-portrait.jpg" alt="The Show tab in Portrait, for vertical clips" width="420">

</details>

All names in these screenshots are made up.

## Quick start

Already using Claude Code? The portable download includes Node.js and everything
the dashboard needs. There's nothing else to install.

**Before you start:** `hooks install` backs up your Claude Code settings and adds
hooks that send session events to the dashboard on this computer. The dashboard
keeps a local event log and has no password. Other users on the same computer
can read the page and post made-up events to it.
[Read about privacy and safety](#privacy-and-safety).

**[Download the latest release](https://github.com/kik2017/CC-SessionTracker/releases/latest)**

Choose the file ending that matches your computer.

| Computer | File ending |
|---|---|
| Windows, Intel or AMD | `-win-x64.zip` |
| Windows on ARM | `-win-arm64.zip` |
| Mac with Apple silicon | `-darwin-arm64.tar.gz` |
| Mac with an Intel processor | `-darwin-x64.tar.gz` |
| Linux, Intel or AMD | `-linux-x64.tar.gz` |
| Linux on ARM (64-bit) | `-linux-arm64.tar.gz` |

**The packages are not signed.** You can check that a download is complete and matches the
release's `SHA256SUMS.txt`. That does not prove who built it.

<details>
<summary>How to check a download</summary>

Run the command for your system in the folder containing the download. Compare the result with
the line for your file in `SHA256SUMS.txt`, from the same release page. Upper or lower case does
not matter.

Windows (PowerShell):

```powershell
Get-FileHash .\cc-dashboard-*.zip -Algorithm SHA256 | Format-List Hash, Path
```

macOS:

```sh
shasum -a 256 cc-dashboard-*.tar.gz
```

Linux:

```sh
sha256sum cc-dashboard-*.tar.gz
```

</details>

Keep the unpacked folder where you want it to stay. The hooks remember its location.

### Windows

Unzip the download and open PowerShell inside the unpacked folder.

**First time only**, install the hooks:

```powershell
.\cc-dashboard.cmd hooks install
```

**Start the dashboard:**

```powershell
.\cc-dashboard.cmd --open
```

You can also double-click `cc-dashboard.cmd` to start it and open the page.
Windows may warn that the script came from the internet.

The Windows ARM64 package was built but has never been run.

### macOS and Linux

Open a terminal in the folder containing the download. Run these commands
to unpack it, install the hooks and start the dashboard:

```sh
tar -xzf cc-dashboard-*.tar.gz
cd cc-dashboard-*/
./cc-dashboard hooks install
./cc-dashboard --open
```

Next time, run just `./cc-dashboard --open` from the unpacked folder.

**macOS:** If your Mac refuses to run the downloaded package, clear the
download mark from inside the unpacked folder:

```sh
xattr -dr com.apple.quarantine .
```

The macOS packages have only been run on GitHub's test machines, never on
a Mac they were downloaded to.

**Linux:** The portable package needs a glibc-based system such as Debian,
Ubuntu or Fedora. On Alpine, use your own Node.js with one of the
[other installation methods](#other-ways-to-install).

**Testing:** Only Windows has been tried with real Claude Code sessions.
See [Platforms and known limits](#platforms-and-known-limits).

---

**Open the dashboard.** If your browser doesn't open, go to
[http://127.0.0.1:58431](http://127.0.0.1:58431) on the same computer.
The `--open` browser launch hasn't been verified.

**See your first session.** Do something in Claude Code. Sessions appear
at their next event, even if they were already open.

**Want the screen in the screenshot?** Open **Show**, choose a session
tree and select **Brain with dendrites**, **Jarvis** and **Wide**.
Choose **Portrait** for a vertical clip.

Keep the dashboard running while you work. Press Ctrl+C to stop it.
Events that happen while it's stopped are lost.

## What you get

- **Live session tree.** See which session started which subagent,
  workflow or child session, and what each one is doing.
- **Waiting and failures.** Spot work that needs your input or has failed.
  Turn on browser notifications to be told about a wait that lasts two seconds.
- **Token counts.** See usage for individual sessions and agents, plus
  totals for everything beneath them. A `~` marks an estimate.
- **History and replay.** Revisit a past run, or replay it on the Show tab
  in about 15 seconds.
- **Screenshots and clips.** Save a PNG or record a WebM video in Wide
  or Portrait. Show hides session names, prompts, paths and commands
  by default. Use the built-in export buttons to capture only the display.

## Privacy and safety

- **This computer only.** The server listens on `127.0.0.1`, refuses requests made under any other
  host name, and ignores hook posts that come from a web page. It sends nothing anywhere.
- **No password.** Anyone who can open `127.0.0.1` on this computer, including other user accounts on
  a shared machine, can read the page and could post made-up events to it.
- **The log and the page hold parts of your work:** commands, file paths, the first line of each
  prompt and error messages. **Secrets can still appear in the log.** A short secret typed directly
  into a command may escape the filter.
- **What the hooks send.** Claude Code posts the whole hook payload, including tool inputs, to port
  58431 on this computer. The dashboard cuts it down before keeping anything. While the dashboard is
  stopped, the payloads go nowhere, unless some other program is listening on that port.
- **Hooks never approve or reject an action.** A frozen dashboard can still delay each step by up to
  2 seconds, the hook's time limit. Claude Code treats an unreachable or failing HTTP hook as
  non-blocking, the server answers before it reads the event, and the `SessionStart` hook runs in the
  background and always exits successfully. With the dashboard stopped, sessions run as before.
- **Which files it opens for token counts.** The hook messages name each transcript file. The
  dashboard opens one only inside the Claude Code folder, or a folder you name in
  `CCDASH_TRANSCRIPT_ROOTS`, and never a network (`\\computer\share`) or device path. So a made-up
  post cannot make it contact another computer through such a path.
- **Look before you share a screenshot.** The page shows session names, commands and file paths.
  Use the [Show tab](#show--screenshots-and-clips) for pictures to post.

### What installation changes

`hooks install` changes one file: your user-level Claude Code settings, `~/.claude/settings.json`
(`%USERPROFILE%\.claude\settings.json` on Windows), or `settings.json` in the folder named by
`CLAUDE_CONFIG_DIR` if you have set that.

- **Preview first if you like.** `hooks show` prints exactly what would be added and changes nothing.
- **A backup is made first**, next to the file, named `settings.json.bak-ccdash-<date and time>`.
- The dashboard adds 16 hooks, one for each Claude Code event it listens for. Hooks you or other
  tools already have are left as they are.
- The file is written back as formatted JSON with your indentation and line endings, so a list you had
  written on one line may be spread over several.
- The file is replaced whole or not at all: a new copy is written beside it and then takes its place,
  so a full disk or a crash leaves the old file.
- **To undo it,** run `hooks remove`. It takes out only the dashboard's entries. If nothing else in
  the file changed since the install, it puts the earlier file back byte for byte. If you changed
  something, for example added a `model` setting, your change stays. If the install created the file
  and you added nothing to it, it is deleted.
- **Run `hooks install` again after moving or upgrading the dashboard or changing your Node.js
  installation** (a Homebrew upgrade, an `nvm` switch). The `SessionStart` entry holds both paths.
  Installing again replaces the old entry, as long as the old folder's name started with
  `cc-dashboard`.

<details>
<summary>The 16 events and what each entry looks like</summary>

`SessionStart` cannot be an HTTP hook, so its entry is a command that runs in the background:

```json
{ "hooks": [ {
  "type": "command",
  "command": "<full path of the Node.js program that ran the install>",
  "args": ["<full path of hook-forward.mjs>"],
  "async": true,
  "timeout": 5
} ] }
```

For `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`,
`PermissionDenied`, `Notification`, `SubagentStart`, `SubagentStop`, `Stop`, `StopFailure`,
`SessionEnd`, `TaskCreated`, `TaskCompleted` and `TeammateIdle`:

```json
{ "hooks": [ { "type": "http", "url": "http://127.0.0.1:58431/hook", "timeout": 2 } ] }
```

</details>

### What is stored

The dashboard writes one file of its own about your sessions, the event log `events.jsonl`. It holds:

- **For every event:** the time and kind of event, session and agent ids, agent type, prompt id,
  working folder, transcript file paths, model, effort, permission mode and session title; how a
  session started or ended; and the ids, types and status of background tasks.
- **For a tool call:** the tool's name, the call's id, how long it took, and a summary of at most
  100 characters: the command and its description, file path, search pattern or query, web address
  without user name or query part, skill name or a question's heading. Some tools, such as MCP tools,
  get no summary.
- **For a failed tool call:** up to 160 characters of its error text. This is output from the tool,
  kept because it is what tells you why a row failed.
- **For a call that starts an agent, workflow or session:** the type, description or title, ids,
  status, workflow name and transcript folder. Of a new session's prompt only a fingerprint (SHA-1)
  is kept.
- **For a prompt:** its first line, at most 120 characters, never the rest. From the notes the app
  writes into prompts about other sessions and background tasks, their ids and status.
- **For notifications, failures and teammate tasks:** the message or error (up to 160 characters),
  the task's subject (120) and the teammate and team names (60).
- **From the dashboard itself:** token counts, app ids and titles from the desktop app's files, and
  server starts.

Nothing else from a tool's result is kept, and nothing of Claude's replies.

**Redaction.** Before text is stored, the dashboard replaces these with `[redacted]`:

- values written as `name=value` or `name: value` where the name contains password, secret, token,
  api key, authorization, bearer or credential, also in JSON
- the value after a flag ending in such a word, such as `--token x`, `--api-key x` or PowerShell
  `-Password x`
- `ConvertTo-SecureString "…"`, the password in `curl -u name:password` and in
  `scheme://name:password@host`, and whatever follows `Bearer`
- keys with well-known shapes (`sk-…`, `ghp_…`, `xox…-`, `AKIA…`) and unbroken runs of 32 or more
  characters that mix letters and digits

**It is a filter, not a guarantee.** It misses, among others: short flags (`mysql -pSECRET`,
`sshpass -p SECRET`), a password given as a plain word (`net user name SECRET`),
`name:password@host` without `scheme://`, values under other names (`KEY=…`, `DB_PW=…`, a cookie),
a value after a flag that looks like a file path or a variable, and a secret mentioned in ordinary
words in a prompt. Ids, folder paths and model names are stored as they arrive.

**Where it is.** The server checks these locations in order and prints the one it uses at startup:

1. the folder named by `CCDASH_DATA`
2. `data/` next to `server.mjs`, if an `events.jsonl` is already there
3. `~/.cc-dashboard/data` (`%USERPROFILE%\.cc-dashboard\data` on Windows)

On macOS and Linux a new log is readable by your user only. On Windows the dashboard sets no
permissions of its own; the log gets those of the folder it is in. The log grows without limit. To
start fresh, stop the server and delete `events.jsonl`.

## Using the dashboard

### Live

- Every root session active in the last 12 hours, with everything it spawned beneath it.
- Each row has name, kind, status, current tool, model and effort, elapsed time, the node's own
  tokens, and the total for its whole subtree.
- **Needs input:** the row turns amber, its ancestors get a "waiting below" badge, a banner appears
  at the top, the tab title shows a count, and a notification fires if the wait lasts two seconds.
  Click **Enable notifications** on the page once, in the browser you keep it open in.
- **Click a row** for its recent events, token breakdown, and the path to its transcript.
- Uncheck **Show finished** to hide completed work. Failed items stay visible.

### History and token counts

- **History** lists runs. A run begins when a top-level session starts other work. It closes once
  that session and everything under it have been quiet for 90 seconds. Open a run to see its final
  tree.
- A `~` in front of a token figure means it is an estimate: the node is still running, or the figure
  is a root session's share of a past run (cut by time), or a transcript line could not be read.
- Token figures are input + output + cache writes + cache reads, so cache reads dominate. The drawer
  shows the four parts separately.

The dashboard only shows what happens while it is running.

### Show — screenshots and clips

A third tab made for screenshots and short clips to post. It draws one tree at a time.

- **Which tree:** pick a live root or a past run. **Replay** plays a run in about 15 seconds and holds
  the final frame, which is the one to screenshot.
- **Look:** three styles, **Neural Reactor**, **Brain with dendrites** and **Matrix globe**.
  **Jarvis** (the default) surrounds the animation with live statistics and charts. **Clean** shows
  only the animation and a headline.
- **Frame:** Wide, or Portrait for a vertical 9:16 clip.
- **Save image** downloads a PNG; **Record clip** downloads a WebM video. Both capture the display
  only. X and Instagram generally want MP4, so convert the clip before posting.
- **Show hides names, prompts, paths and commands by default.** Tool names, counts, token usage and
  elapsed time remain visible. **Show names** adds real names and is off again on every page load.
- **Avoid recording the whole browser window or screen.** The other tabs, their banner and desktop
  notifications show real session names. Use **Save image**, **Record clip** or full screen.

<details>
<summary>The Jarvis instruments</summary>

A scrolling event stream, a second feed of node snapshots, an agent roster with runtime bars, tool
call counts, tokens per minute, events per second, a spawn timeline, a status ring, a depth chart,
targeting rings and a callout card that pins itself to a failed or waiting agent.

Three slowly turning 3D charts sit among them: an **activity terrain** (events by agent over time),
a **tool matrix** of 3D bars (calls by tool and agent, Wide only) and an **agent space** cube
(runtime, tokens and depth of each agent, on logarithmic axes).

Every light is a real node, and what it does reflects its real state. Every log line, count and
chart comes from the real event log. Replay shows what the log recorded: when each node started and
ended, every tool call by name, and every rise in tokens. Agents appear under anonymous tags
(`CORE`, `A-01`…); decoration carries no numbers or words. A workflow is a grouping, not an agent,
so it is left out of the agent counts.

</details>

<details>
<summary>What the colours mean</summary>

The centrepiece and structure are ice blue, everything about tokens is copper, events and tools are
violet, time is silver. Status has its own colours and a glyph (working lime diamond, waiting yellow
bars, done green check, failed red cross, idle grey ring). Each agent keeps one colour of its own in
the roster, the logs, the 3D charts and at its node.

</details>

<details>
<summary>Power: Auto, Full and Lite</summary>

Panels are repainted only when their data changes. Lite halves the centrepiece's frame rate, lowers
the pixel density and stops the 3D charts turning; Auto measures the real drawing time and switches
by itself. The measured time and frame rate are shown beside the switch. Saved images and clips are
always made at full quality.

</details>

## Platforms and known limits

**Real Claude Code sessions have only been tried on Windows**, with the desktop app and Claude Code
2.1.355. Other versions of Claude Code are untested. Nobody has yet used the dashboard on macOS or
Linux with real sessions.

Also not tried:

- The Windows ARM64 package was built and never run.
- The macOS packages were never run on a Mac they were downloaded to.
- `npx` from a git repository was tried only on Windows, with a local repository.

Not yet verified in real use:

- Clicking a real desktop notification to jump to the node. The notification itself was seen to fire;
  the click-through was only tested against a stand-in.
- Agent teams. Teammate handling is written from the docs and has never seen a real teammate.
- A permission prompt raised from inside a subagent.
- A session that fails through an API error (`StopFailure`).
- A session started from a proposal card with the app's files unavailable. A unit test covers it with
  the real prompt wording, but it was not seen live.
- `--open` actually opening a browser.

Known limits:

- A session already running when the server starts appears at its next event, with its elapsed time
  counted from then.
- Events that happen while the server is stopped are lost; the tree picks up from the next one.
- Workflow agents are numbered, not named, because hooks do not carry their labels.
- A spawned session that never starts (for example in a folder you have not trusted) shows as
  "Failed: did not start" two minutes after the spawn.
- Token counts need the transcript to be inside the Claude Code folder or `CCDASH_TRANSCRIPT_ROOTS`.
  A Claude Code folder on a network path (`\\computer\share`) gets no token counts.

<details>
<summary>What was tested where</summary>

As of the first release (v0.1.0, 2026-12-24):

| | Windows | Linux | macOS |
|---|---|---|---|
| Automated tests (`node --test`) | Windows 11, Node 22 and 24; GitHub runner, Node 20, 22 and 24 | Debian 12 container, Node 20 and 22; GitHub runner, Node 20, 22 and 24 | GitHub runner only, Node 20, 22 and 24 |
| Portable package started, hooks installed and removed, events received | x64, on Windows 11 with no Node on the PATH | x64 and ARM64, in Debian 12 containers with no Node and on GitHub runners | Apple silicon and Intel, on GitHub runners only; never on a Mac it was downloaded to |
| `npx` from a git repository | tried with a local repository | not tried | not tried |
| With real Claude Code sessions | yes: desktop app, Claude Code 2.1.355 | **no** | **no** |
| Confirming child sessions from the app's files | yes | off | off |

The GitHub Actions workflow (`.github/workflows/test.yml`) runs the tests and tries the portable
package on Windows, Linux and macOS on every push to `main` and every pull request; all 14 of its
jobs passed for v0.1.0. The Windows x64 archive was also downloaded from the published release,
checked against `SHA256SUMS.txt` and run with no Node on the PATH.

</details>

<details>
<summary>What was checked on Windows with a real fan-out</summary>

A session, a child session, subagents two levels down and a workflow:

- every node appeared under the right parent, and statuses changed as work progressed
- a stopped agent showed as failed
- a permission prompt in a child session set it to "Needs input" for as long as the prompt was open,
  and the desktop notification fired
- each subagent's token total equalled an independent count of its transcript
- after restarting the server mid-run, the tree and the runs came back the same
- with the server stopped, tool calls took the same time as with it running

</details>

### What depends on undocumented behaviour

The docs describe the hook events and their fields. Everything below goes beyond them and could
change with a Claude Code or desktop app update.

| Used for | If it changes |
|---|---|
| Linking a child session to its parent | The child is attached to the oldest pending spawn and marked `inferred`, or shown as its own root |
| Confirming that link, and naming sessions that were already running | One warning in the server's console, then it carries on with the hook-based links. Set `CCDASH_NO_APPFILES=1` to turn this off |
| Token counts | The node shows no figure, or keeps its last one, marked as an estimate |
| Workflow runs | Workflow agents appear directly under their session instead of under a workflow row |
| Spotting an agent that was stopped | The agent stays on "Working" until its session ends |
| `model`, `effort` on each row | The column shows a dash |

The Windows location of the app's session records was seen on one installation. Where the app keeps
them on macOS or Linux is not documented and has not been seen, so the dashboard does not guess. If
you find the `claude-code-sessions` folder on your system, set `CCDASH_APP_SESSIONS` to its full path.
Without it, child sessions are still linked from the hooks alone.

How the links were worked out, with examples: [FINDINGS.md](FINDINGS.md).

<details>
<summary>What each one depends on</summary>

| Used for | Depends on |
|---|---|
| Linking a child session to its parent | The wording the desktop app puts in prompts: the wrapper around a spawned session's first prompt ("Background … Task: … Shared notes folder …"), the "Started session … (session_id: local_…)" result of the spawn tool, and the "you started … Its Claude Code session is …" note |
| Confirming that link, and naming sessions that were already running | Two files the app writes: `sessions/<pid>.json` in the Claude Code folder (`hostSessionId`) and, **on Windows**, `%LOCALAPPDATA%\Claude-Data\…\claude-code-sessions\…\local_<id>.json` (`cliSessionId`, `spawnedFrom.sessionId`, `title`) |
| Token counts | The transcript line format (`message.usage`, one count per `message.id`), which the docs call internal |
| Workflow runs | The `Workflow` tool's result (`runId`, `taskId`) and the `workflows/<runId>/` folder in agent transcript paths |
| Spotting an agent that was stopped | `<task-notification>` text in prompts, and an agent vanishing from `background_tasks` |
| `model`, `effort` on each row | Hook fields added in Claude Code 2.1.345 |

</details>

## Other ways to install

Both use your own Node.js, version 20 or newer, and the same code as the portable packages, with no
build step and no dependencies.

<details>
<summary>With <code>npx</code></summary>

The same on Windows, macOS and Linux (`npx` needs git installed for this):

```sh
npx github:kik2017/CC-SessionTracker hooks install
npx github:kik2017/CC-SessionTracker --open
```

`npx` keeps the program in npm's cache, which can be cleared at any time. So in this case
`hooks install` copies the one script a hook needs to run, `hook-forward.mjs`, into `~/.cc-dashboard/`.

</details>

<details>
<summary>From a clone</summary>

```sh
git clone https://github.com/kik2017/CC-SessionTracker.git cc-dashboard
cd cc-dashboard
node hooks.mjs install
node server.mjs
```

`node cli.mjs` is the same command the other two ways run, so `node cli.mjs --open` works too.

</details>

## Commands and settings

```text
cc-dashboard [start] [--open] [--port N]
cc-dashboard hooks show | install | remove [--port N]
cc-dashboard --help | --version
```

Here `cc-dashboard` stands for `.\cc-dashboard.cmd`, `./cc-dashboard`,
`npx github:kik2017/CC-SessionTracker` or `node cli.mjs`. **If you use `--port`, give the same number
to `hooks install`,** or the hooks will keep sending to 58431.

Settings are environment variables, all optional.

| Variable | Meaning |
|---|---|
| `CCDASH_PORT` | Port for the server and for `hooks install` (default 58431) |
| `CCDASH_DATA` | Folder for the event log |
| `CCDASH_SETTINGS` | Another settings file for `hooks show`, `install` and `remove`, for trying them on a copy |
| `CCDASH_TRANSCRIPT_ROOTS` | More folders whose transcripts may be read for token counts, separated by `;` on Windows and `:` elsewhere |
| `CCDASH_APP_SESSIONS` | The desktop app's `claude-code-sessions` folder |
| `CCDASH_NO_APPFILES` | `1`: do not read the desktop app's files |
| `CLAUDE_CONFIG_DIR` | Claude Code's own variable; the dashboard follows it |

## Troubleshooting

<details>
<summary>The page is empty</summary>

1. Do something in a session: sessions appear at their next event.
2. Check that the hooks are in the file Claude Code reads. `hooks show` prints its path; with
   `CLAUDE_CONFIG_DIR`, run it where that variable is set.
3. Check that the hooks' port is the one the server prints.
4. Check that your settings do not have `"disableAllHooks": true`.
5. Check that they have no `allowedHttpHookUrls` list without the dashboard's address.
6. Check that no organisation policy allows managed hooks only.

</details>

<details>
<summary>"cannot listen on 127.0.0.1:58431"</summary>

The dashboard is already running (just open the page), or another program has the port. Choose
another with `--port` and run `hooks install --port` with the same number.

</details>

<details>
<summary>Claude Code reports a <code>SessionStart</code> hook error</summary>

The folder or Node.js moved. Run `hooks install` again from where the program is now, or
`hooks remove` if you no longer want it.

</details>

<details>
<summary>Child sessions show as separate roots, or are marked <code>inferred</code></summary>

See [What depends on undocumented behaviour](#what-depends-on-undocumented-behaviour).

</details>

<details>
<summary>Rows show no token figure</summary>

The server prints a warning if a transcript is outside the folders it may read. If Claude Code uses
`CLAUDE_CONFIG_DIR`, start the dashboard with the same value. For transcripts kept elsewhere, name
their folder in `CCDASH_TRANSCRIPT_ROOTS`. A new session has no figure until its first reply is
written.

</details>

<details>
<summary>No desktop notification</summary>

Click **Enable notifications** on the page, and check that your system allows notifications from
that browser.

</details>

<details>
<summary><code>hooks install</code> or <code>hooks remove</code> says your settings file was not changed</summary>

The line above that says why. If the file is not valid JSON, fix it (Claude Code needs it to be valid
too). If it is read-only, or the disk is full, fix that. Then run the command again.

</details>

## Removing everything

1. `cc-dashboard hooks remove` (do this first: afterwards the program may be gone).
2. Stop the server with Ctrl+C.
3. If you want to keep your history, copy `events.jsonl` somewhere else now.
4. Delete the unpacked folder or the clone.
5. Delete `~/.cc-dashboard` (the log, and the script copied there for `npx`), and `data/` if your log
   was there. If you set `CCDASH_DATA`, delete the `events.jsonl` in that folder.
6. If you like, delete the backups: `settings.json.bak-ccdash-*` next to your Claude Code settings.

## For developers

[docs/development.md](docs/development.md) covers what each file does, testing, packaging and
releases. [SCHEMA.md](SCHEMA.md) describes the log format, the rules, the page's API, and the
contract between the Show tab and a style.

## Licence

[MIT](LICENSE). The portable packages also contain Node.js, under its own licence
(`runtime/LICENSE`). Claude and Claude Code are Anthropic's products and names; this project only
talks to Claude Code through its hooks and files.

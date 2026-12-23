# cc-dashboard: a live tree of your Claude Code sessions

cc-dashboard is a page on your own computer that shows your Claude Code sessions as a live tree:
which session started which subagent, workflow or child session. For each one you see what it is
doing, whether it is waiting for you, whether it failed and how many tokens it has used. It works by
adding hooks to Claude Code that send each event to a small server on your computer.

It is an unofficial fan project, not affiliated with or endorsed by Anthropic.

![The Live tab: a tree of sessions, subagents and a workflow, with one failed and one waiting for input](docs/live-tree.jpg)

The **Show** tab draws the same tree as a movie-style display, for screenshots and short clips:

![The Show tab in Wide: a glowing brain in the middle, surrounded by an event stream, agent roster, charts and three 3D charts](docs/show-wide.jpg)

<img src="docs/show-portrait.jpg" alt="The Show tab in Portrait, for vertical clips" width="420">

All names in these pictures are made up.

## Install and start

There are three ways to run it. All three use the same code, with no build step and no dependencies.
Whichever you pick, there are two steps:

1. **Add the hooks** once, so Claude Code reports to the dashboard ([what this changes](#the-hooks)).
2. **Start the dashboard** and open http://127.0.0.1:58431 in a browser on the same computer. It runs
   until you press Ctrl+C.

Sessions appear at their next event, including sessions that were already open.

### 1. Portable package (nothing else to install)

Download the archive for your computer from the
[latest release](https://github.com/kik2017/CC-SessionTracker/releases/latest). It holds the official Node.js
program, the dashboard and a launcher.

| Computer | File |
|---|---|
| Windows, Intel or AMD | `cc-dashboard-<version>-win-x64.zip` |
| Windows on ARM | `cc-dashboard-<version>-win-arm64.zip` |
| Linux, Intel or AMD | `cc-dashboard-<version>-linux-x64.tar.gz` |
| Linux on ARM (64-bit) | `cc-dashboard-<version>-linux-arm64.tar.gz` |
| Mac with Apple silicon | `cc-dashboard-<version>-darwin-arm64.tar.gz` |
| Mac with an Intel processor | `cc-dashboard-<version>-darwin-x64.tar.gz` |

Unpack it somewhere you will keep it, because the hooks record where it is.

**Windows** (in PowerShell, inside the unpacked folder):

```powershell
.\cc-dashboard.cmd hooks install
```

```powershell
.\cc-dashboard.cmd --open
```

Double-clicking `cc-dashboard.cmd` also starts it and opens the page. Windows may warn that the
script came from the internet before it runs.

**Linux and macOS** (in a terminal):

```sh
tar -xzf cc-dashboard-*.tar.gz
cd cc-dashboard-*/
./cc-dashboard hooks install
./cc-dashboard --open
```

On a Mac, if the system refuses to run it because it was downloaded, clear the download mark with
`xattr -dr com.apple.quarantine .` inside the folder. The macOS packages have only been run on
GitHub's test machines, not on a Mac they were downloaded to (see [Platforms](#platforms)).

The Linux packages need a glibc-based system (Debian, Ubuntu, Fedora and the like). On Alpine, use
your own Node.js with one of the two ways below.

### 2. With Node.js 20 or newer: `npx`

The same on Windows, macOS and Linux (`npx` needs git installed for this):

```sh
npx github:kik2017/CC-SessionTracker hooks install
npx github:kik2017/CC-SessionTracker --open
```

`npx` keeps the program in npm's cache, which can be cleared at any time. So in this case
`hooks install` copies the one script a hook needs to run, `hook-forward.mjs`, into `~/.cc-dashboard/`.

### 3. With Node.js 20 or newer: clone

```sh
git clone https://github.com/kik2017/CC-SessionTracker.git cc-dashboard
cd cc-dashboard
node hooks.mjs install
node server.mjs
```

`node cli.mjs` is the same command the other two ways run, so `node cli.mjs --open` works too.

### The command

```text
cc-dashboard [start] [--open] [--port N]
cc-dashboard hooks show | install | remove [--port N]
cc-dashboard --help | --version
```

Here `cc-dashboard` stands for `.\cc-dashboard.cmd`, `./cc-dashboard`, `npx github:kik2017/CC-SessionTracker` or
`node cli.mjs`. If you use `--port`, give the same number to `hooks install`, or the hooks will keep
sending to 58431.

## The hooks

`hooks install` changes one file: your user-level Claude Code settings, `~/.claude/settings.json`
(`%USERPROFILE%\.claude\settings.json` on Windows), or `settings.json` in the folder named by
`CLAUDE_CONFIG_DIR` if you have set that. `hooks show` prints exactly what would be added and changes
nothing.

It adds one entry to each of 16 events. For `SessionStart`, which cannot be an HTTP hook, a command
that runs in the background:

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

- **A backup is made first**, next to the file, named `settings.json.bak-ccdash-<date and time>`.
- Hooks you or other tools already have are left as they are.
- The file is written back as formatted JSON with your indentation and line endings, so a list you had
  written on one line may be spread over several.
- `hooks remove` takes out only the dashboard's entries. If nothing else in the file changed since the
  install, it puts the earlier file back byte for byte. If the install created the file, it is deleted.
- **If you move or upgrade the folder, or your Node.js moves** (a Homebrew upgrade, an `nvm` switch),
  run `hooks install` again. The `SessionStart` entry holds both paths. Installing again replaces the
  old entry, as long as the old folder's name started with `cc-dashboard`.

## Privacy and safety

- **This computer only.** The server listens on `127.0.0.1`, refuses requests made under any other
  host name, and ignores hook posts that come from a web page. It sends nothing anywhere.
- **No password.** Anyone who can open `127.0.0.1` on this computer, including other user accounts on
  a shared machine, can read the page and could post made-up events to it.
- **What the hooks send.** Claude Code posts the whole hook payload, including tool inputs, to port
  58431 on this computer. The dashboard cuts it down before keeping anything. While the dashboard is
  stopped, the payloads go nowhere, unless some other program is listening on that port.
- **Hooks cannot block a session.** No hook ever returns a decision. Claude Code treats an
  unreachable or failing HTTP hook as non-blocking, the server answers before it reads the event, and
  the `SessionStart` hook runs in the background and always exits successfully. With the dashboard
  stopped, sessions run as before. A dashboard that is running but frozen could delay each step by up
  to 2 seconds, the hook's time limit.
- **What the page shows** includes session names, commands and file paths. Look before you share a
  screenshot, or use the [Show tab](#the-show-tab).

### What is stored

Only the event log, `events.jsonl`. For each tool call it keeps the tool name and a summary of at
most 100 characters (the command, file path, pattern or description), with anything that looks like a
key or `token=…` value replaced by `[redacted]`. It keeps the first line of each prompt, never the
rest, and nothing from tool results. **The redaction is a filter, not a guarantee**: a short secret
typed straight into a command with no recognisable name would land in that summary.

The log is in the first of these that applies, and the server prints which when it starts:

1. the folder named by `CCDASH_DATA`
2. `data/` next to `server.mjs`, if an `events.jsonl` is already there
3. `~/.cc-dashboard/data` (`%USERPROFILE%\.cc-dashboard\data` on Windows)

On macOS and Linux a new log is readable by your user only. The log grows without limit. To start
fresh, stop the server and delete `events.jsonl`.

## What you see

- **Live**: every root session active in the last 12 hours, with everything it spawned beneath it.
  Each row has name, kind, status, current tool, model and effort, elapsed time, the node's own
  tokens, and the total for its whole subtree.
- **Needs input**: the row turns amber, its ancestors get a "waiting below" badge, a banner appears
  at the top, the tab title shows a count, and a notification fires if the wait lasts two seconds.
  Click **Enable notifications** on the page once, in the browser you keep it open in.
- **Click a row** for its recent events, token breakdown, and the path to its transcript.
- **Show finished** hides done nodes. Failed nodes always stay.
- **History**: each fan-out from a root session is a run. A run opens when the root spawns
  something and closes once the root and everything under it have been quiet for 90 seconds. Open a
  run to see its final tree.
- A `~` in front of a token figure means it is an estimate: the node is still running, or the figure
  is a root session's share of a past run (cut by time), or a transcript line could not be read.

Token figures are input + output + cache writes + cache reads, so cache reads dominate. The drawer
shows the four parts separately.

The dashboard only shows what happens while it is running.

## The Show tab

A third tab made for screenshots and short clips to post. It draws one tree at a time on a canvas,
in three styles you can switch between: **Neural Reactor**, **Brain with dendrites** and **Matrix
globe**. Every light is a real node and what it does reflects its real state.

- **HUD**: **Jarvis** (the default) wraps the centrepiece in a movie-style instrument cluster: a
  scrolling event stream, a second feed of node snapshots, an agent roster with runtime bars, tool
  call counts, tokens per minute, events per second, a spawn timeline, a status ring, a depth chart,
  targeting rings and a callout card that pins itself to a failed or waiting agent. Three slowly
  turning 3D charts sit among them: an **activity terrain** (events by agent over time), a **tool
  matrix** of 3D bars (calls by tool and agent, Wide only) and an **agent space** cube (runtime,
  tokens and depth of each agent, on logarithmic axes). **Clean** shows only the centrepiece and a
  headline.
- **Colour means something.** The centrepiece and structure are ice blue, everything about tokens is
  copper, events and tools are violet, time is silver. Status has its own colours and a glyph
  (working lime diamond, waiting yellow bars, done green check, failed red cross, idle grey ring).
  Each agent keeps one colour of its own in the roster, the logs, the 3D charts and at its node.
- **Power: Auto / Full / Lite.** Panels are repainted only when their data changes. Lite halves the
  centrepiece's frame rate, lowers the pixel density and stops the 3D charts turning; Auto measures
  the real drawing time and switches by itself. The measured time and frame rate are shown beside
  the switch. Saved images and clips are always made at full quality.
- **Nothing on it is invented.** Every log line, count and chart comes from the real event log. Agents
  appear under anonymous tags (`CORE`, `A-01`…); decoration carries no numbers or words. A workflow
  is a grouping, not an agent, so it is left out of the agent counts.
- **Which tree**: pick a live root or a past run. **Replay** plays a run in about 15 seconds and holds
  the final frame, which is the one to screenshot. Replay shows what the log recorded: when each node
  started and ended, every tool call by name, and every rise in tokens.
- **Frame**: Wide, or Portrait for a vertical 9:16 clip.
- **Save image** downloads a PNG; **Record clip** downloads a WebM video. Both capture the canvas
  only. X and Instagram generally want MP4, so convert the clip before posting.
- **Nothing private is drawn by default**: no session names, prompts, paths or commands, only
  counts, tokens, elapsed time and tool names such as `Bash`. "Show names" adds real names and is
  off again on every page load.
- **The rest of the page is not private.** The header above the canvas can show real session names
  on the other tabs, so do not screen-record the whole window. Use the two buttons, or full screen.

## Platforms

What has been tried, as of the first release (v0.1.0, 2026-12-24):

| | Windows | Linux | macOS |
|---|---|---|---|
| Automated tests (`node --test`) | Windows 11, Node 22 and 24; GitHub runner, Node 20, 22 and 24 | Debian 12 container, Node 20 and 22; GitHub runner, Node 20, 22 and 24 | GitHub runner only, Node 20, 22 and 24 |
| Portable package started, hooks installed and removed, events received | x64, on Windows 11 with no Node on the PATH | x64 and ARM64, in Debian 12 containers with no Node and on GitHub runners | Apple silicon and Intel, on GitHub runners only; never on a Mac it was downloaded to |
| `npx` from a git repository | tried with a local repository | not tried | not tried |
| With real Claude Code sessions | yes: desktop app, Claude Code 2.1.355 | **no** | **no** |
| Confirming child sessions from the app's files | yes | off | off |

The Windows ARM64 package was built and never run. The GitHub Actions workflow
(`.github/workflows/test.yml`) runs the tests and tries the portable package on Windows, Linux and
macOS on every push; all 14 of its jobs passed for v0.1.0. The Windows x64 archive was also
downloaded from the published release, checked against `SHA256SUMS.txt` and run with no Node on the
PATH. Nobody has yet used it on macOS or Linux with real Claude Code sessions.

Checked on Windows with a real fan-out (a session, a child session, subagents two levels down, a
workflow):

- every node appeared under the right parent, and statuses changed as work progressed
- a stopped agent showed as failed
- a permission prompt in a child session set it to "Needs input" for as long as the prompt was open,
  and the desktop notification fired
- each subagent's token total equalled an independent count of its transcript
- after restarting the server mid-run, the tree and the runs came back the same
- with the server stopped, tool calls took the same time as with it running

Not checked anywhere:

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

## What depends on undocumented behaviour

The docs describe the hook events and their fields. Everything below goes beyond them and could
change with a Claude Code or desktop app update. Each item says what happens if it does.

| Used for | Depends on | If it changes |
|---|---|---|
| Linking a child session to its parent | The wording the desktop app puts in prompts: the wrapper around a spawned session's first prompt ("Background … Task: … Shared notes folder …"), the "Started session … (session_id: local_…)" result of the spawn tool, and the "you started … Its Claude Code session is …" note | The child is attached to the oldest pending spawn and marked `inferred`, or shown as its own root |
| Confirming that link, and naming sessions that were already running | Two files the app writes: `sessions/<pid>.json` in the Claude Code folder (`hostSessionId`) and, **on Windows**, `%LOCALAPPDATA%\Claude-Data\…\claude-code-sessions\…\local_<id>.json` (`cliSessionId`, `spawnedFrom.sessionId`, `title`) | One warning in the server's console, then it carries on with the hook-based links. Set `CCDASH_NO_APPFILES=1` to turn this off |
| Token counts | The transcript line format (`message.usage`, one count per `message.id`), which the docs call internal | The node shows no figure, or keeps its last one, marked as an estimate |
| Workflow runs | The `Workflow` tool's result (`runId`, `taskId`) and the `workflows/<runId>/` folder in agent transcript paths | Workflow agents appear directly under their session instead of under a workflow row |
| Spotting an agent that was stopped | `<task-notification>` text in prompts, and an agent vanishing from `background_tasks` | The agent stays on "Working" until its session ends |
| `model`, `effort` on each row | Hook fields added in Claude Code 2.1.345 | The column shows a dash |

The Windows location of the app's session records was seen on one installation. Where the app keeps
them on macOS or Linux is not documented and has not been seen, so the dashboard does not guess. If
you find the `claude-code-sessions` folder on your system, set `CCDASH_APP_SESSIONS` to its full path.
Without it, child sessions are still linked from the hooks alone.

How the links were worked out, with examples: [FINDINGS.md](FINDINGS.md).

## Settings

All optional, as environment variables.

| Variable | Meaning |
|---|---|
| `CCDASH_PORT` | Port for the server and for `hooks install` (default 58431) |
| `CCDASH_DATA` | Folder for the event log |
| `CCDASH_SETTINGS` | Another settings file for `hooks show`, `install` and `remove`, for trying them on a copy |
| `CCDASH_APP_SESSIONS` | The desktop app's `claude-code-sessions` folder |
| `CCDASH_NO_APPFILES` | `1`: do not read the desktop app's files |
| `CLAUDE_CONFIG_DIR` | Claude Code's own variable; the dashboard follows it |

## Removing everything

1. `cc-dashboard hooks remove` (do this first: afterwards the program may be gone).
2. Stop the server with Ctrl+C.
3. Delete the unpacked folder or the clone.
4. Delete `~/.cc-dashboard` (the log, and the script copied there for `npx`), and `data/` if your log
   was there.
5. If you like, delete the backups: `settings.json.bak-ccdash-*` next to your Claude Code settings.

## Troubleshooting

**The page is empty.** Sessions appear at their next event, so do something in one. Then check that
the hooks are in the file Claude Code reads (`hooks show` prints its path; with `CLAUDE_CONFIG_DIR`,
run it where that variable is set), that their port is the one the server prints, and that your
settings do not have `"disableAllHooks": true`, an `allowedHttpHookUrls` list without the dashboard's
address, or an organisation policy that allows managed hooks only.

**"cannot listen on 127.0.0.1:58431".** The dashboard is already running (just open the page), or
another program has the port. Choose another with `--port` and run `hooks install --port` with the
same number.

**Claude Code reports a `SessionStart` hook error.** The folder or Node.js moved. Run `hooks install`
again from where the program is now, or `hooks remove` if you no longer want it.

**Child sessions show as separate roots, or are marked `inferred`.** See
[What depends on undocumented behaviour](#what-depends-on-undocumented-behaviour).

**No desktop notification.** Click **Enable notifications** on the page, and check that your system
allows notifications from that browser.

**`hooks install` says the file is not valid JSON.** Nothing was changed. Fix the file (Claude Code
needs it to be valid too) and run it again.

## For developers

| File | What it does |
|---|---|
| `cli.mjs` | The `cc-dashboard` command |
| `server.mjs` | HTTP server, the log, replay on start, the event stream to the page |
| `lib/normalize.mjs` | Turns a raw hook payload into one small log event; summaries and redaction |
| `lib/tree.mjs` | The rules: linking, status, runs, token roll-ups |
| `lib/sources.mjs` | Reads transcripts for token counts; reads the app's files to confirm links |
| `lib/paths.mjs` | Where the settings, the log and the port come from |
| `lib/hooks.mjs`, `hooks.mjs` | Installs and removes the hooks |
| `hook-forward.mjs` | The `SessionStart` hook: passes its payload to the server and always exits 0 |
| `public/index.html` | The page |
| `public/show.js`, `show-theme.js` | The Show tab: canvas, counters, controls, replay, image and clip export; its colours |
| `public/show-reactor.js`, `show-brain.js`, `show-globe.js` | One file per Show style; each only draws |
| `public/show-hud-frame.js`, `show-hud-logs.js`, `show-hud-charts.js`, `show-hud-solid.js` | Jarvis mode: frame and callout, the two log panels, the instruments, the three 3D charts |
| `scripts/package.mjs` | Builds the portable packages into `dist/` |
| `scripts/smoke.mjs` | Tries an unpacked package from start to finish |
| `test/` | `node --test` |
| `SCHEMA.md` | The log format, the rules, the page's API, and the contract between the Show tab and a style |

```sh
node --test
node scripts/package.mjs host
```

`scripts/package.mjs` with no words builds all six packages. It downloads a fixed Node.js release from
nodejs.org and checks each file against that release's `SHASUMS256.txt` (the list's signature is not
checked). Pushing a tag that matches the version in `package.json`, such as `v0.1.0`, builds the
packages and attaches them to a GitHub release.

## Licence

[MIT](LICENSE). The portable packages also contain Node.js, under its own licence
(`runtime/LICENSE`). Claude and Claude Code are Anthropic's products and names; this project only
talks to Claude Code through its hooks and files.

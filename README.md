# cc-dashboard

CC-SessionTracker turns your actual Claude Code and Codex sessions into a local mission control screen
you can work from and show off.

`CC-SessionTracker` is the repository name. The program and command are called `cc-dashboard`.

This is an unofficial fan project, not affiliated with or endorsed by Anthropic or OpenAI.

[Quick start](#quick-start) · [What each light means](docs/what-each-light-means.md) · [What works with what](#what-works-with-what) · [Privacy and safety](#privacy-and-safety) · [Platforms and known limits](#platforms-and-known-limits) · [Removing everything](#removing-everything)

## What's new in 0.3.0: every light has a reason

- **A waiting-on-you clock.** A line on Live says how long sessions have waited for you today. On the
  Show tab the centrepiece turns yellow under `WAITING FOR A HUMAN`, with a clock.
- **A receipt behind the clock.** Click it to see every wait, and every gap when the dashboard was
  not running.
- **Esc can be seen.** An optional `Interrupt` hook, for Claude Code 2.1.335 and later, stops an
  interrupted session staying on "Working".
- **A connection check.** `Setup` says when an event from each tool last really arrived.
- **Clips that say what they are.** MP4 where your browser can record it, and every saved image and
  clip says `LIVE`, `REPLAY`, `SAMPLE` or `DISCONNECTED`.
- **An honest Show tab.** Nothing moves without real data behind it, apart from one slow heartbeat that
  shows nothing is working. [What each light means](docs/what-each-light-means.md) lists each part.

Codex waits are not counted yet. Older versions are in [CHANGELOG.md](CHANGELOG.md).

![The Show tab in Wide on the sample run: a brain turned yellow behind a WAITING FOR A HUMAN clock, the time waited for under it, surrounded by an event stream, agent roster, charts and three 3D charts](docs/show-wide.jpg)

<details>
<summary>See the live session tree and the vertical layout for clips</summary>

![The Live tab on the sample run: a line saying how long sessions have waited, above a Claude Code session with its subagents, a workflow and a Codex thread it started, with one subagent failed and one waiting for input](docs/live-tree.jpg)

<img src="docs/show-portrait.jpg" alt="The Show tab in Portrait on the sample run, for vertical clips: a globe turned yellow behind the waiting clock, labelled SAMPLE" width="420">

</details>

These and the screenshots below show the built-in sample run. All names in them are made up.

## Quick start

Already using Claude Code or Codex? The portable download includes Node.js and
everything the dashboard needs. There's nothing else to install.

**Before you start:** connecting Claude Code backs up your settings and adds
hooks that send session events to the dashboard on this computer. The dashboard
keeps a local event log and has no password. Other users on the same computer
can read the page, post made-up events to it, and do what its Connect buttons do.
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

**Start the dashboard:**

```powershell
.\cc-dashboard.cmd --open
```

You can also double-click `cc-dashboard.cmd` to start it and open the page.
Windows may warn that the script came from the internet.

The Windows ARM64 package was built but has never been run.

### macOS and Linux

Open a terminal in the folder containing the download. Run these commands
to unpack it and start the dashboard:

```sh
tar -xzf cc-dashboard-*.tar.gz
cd cc-dashboard-*/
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

**Testing:** Only Windows has been tried with real sessions.
See [What works with what](#what-works-with-what).

---

**Open the dashboard.** If your browser doesn't open, go to
[http://127.0.0.1:58431](http://127.0.0.1:58431) on the same computer.
The `--open` browser launch hasn't been verified.

### The first run

The page opens a welcome screen with two buttons.

<img src="docs/welcome.jpg" alt="The welcome screen: See which AI session needs you, with the buttons Explore a sample run and Connect my tools" width="640">

- **`Explore a sample run`** shows a made-up run that comes with the program, so you can see every
  view before connecting anything. A `Sample data · Exit sample` badge stays on screen until you
  leave it, and `Take the tour` offers a five-step tour.
- **`Connect my tools`** shows which of Claude Code and Codex it found. Connect either one, or both.
  - **Claude Code:** `See exactly what changes` shows the file and the exact lines.
    `Back up and connect` backs the file up and adds the hooks.
  - **Codex:** `Start tracking Codex` turns on reading of Codex's own session files and changes
    nothing of Codex's. Approval alerts are a separate, optional step: `Enable approval alerts` adds
    hooks to `~/.codex/hooks.json`, and then you choose Trust in Codex (`/hooks` in the terminal,
    Settings > Hooks in the app).

You can come back to this from the `?` button, under `Setup`. The welcome screen does not appear by
itself once you have closed it, or if the event log already holds a session, for example after
upgrading from 0.1.

<details>
<summary>See a step of the tour</summary>

<img src="docs/tour.jpg" alt="Step 1 of 5 of the tour, Follow a session across tools: the name column of the live tree is lit, where Claude starts a Codex session" width="640">

</details>

### Or connect from the command line

The command line does the same. On Windows:

```powershell
.\cc-dashboard.cmd hooks install
```

```powershell
.\cc-dashboard.cmd hooks install --tool codex
```

On macOS and Linux:

```sh
./cc-dashboard hooks install
./cc-dashboard hooks install --tool codex
```

The first line connects Claude Code. The second adds Codex's approval alerts only: with just that, a
Codex session shows up when it asks for permission and little else. To follow Codex sessions, turn
tracking on in `Setup` or set `CCDASH_CODEX=1`.

---

**See your first session.** Do something in Claude Code or Codex. A Claude Code session appears at
its next event, even if it was already open. Codex sessions active in the last 12 hours appear a
few seconds after tracking is turned on, if they began in the last 30 days.

**Want the screen in the screenshot?** Open **Show**, choose a session
tree and select **Brain with dendrites**, **Jarvis** and **Wide**.
Choose **Portrait** for a vertical clip.

Keep the dashboard running while you work. Press Ctrl+C to stop it. Claude Code events that happen
while it's stopped are lost.

## What you get

- **Live session tree.** See which session started which subagent,
  workflow or child session, and what each one is doing.
- **Claude Code and Codex together.** Each row is marked with its tool. A Codex
  thread that Claude Code started is placed under its caller, marked `inferred`.
- **Waiting and failures.** Spot work that needs your input or has failed.
  Turn on browser notifications to be told about a wait that lasts two seconds.
  For Codex this needs its optional [approval alerts](#codex).
- **How long it waited for you.** A line on Live and a clock on Show add up your sessions' waits, with a
  receipt behind the figure. Claude Code waits only, for now.
- **Token counts.** See usage for individual sessions and agents, plus
  totals for everything beneath them. A `~` marks an estimate.
- **History and replay.** Revisit a past run, or replay it on the Show tab
  in about 15 seconds.
- **Screenshots and clips.** Save a PNG or record a clip in Wide or
  Portrait: MP4 where your browser can record it, otherwise WebM. Show hides
  session names, prompts, paths and commands by default. Use the built-in
  export buttons to capture only the display.

## What works with what

**Seen** means observed on a real Windows machine. **Docs** and **source** mean that we read it in
the tool's documentation or source code and have not seen it happen.

| Where it runs | What is shown | Waiting alerts | How we know |
|---|---|---|---|
| Claude Code: desktop app | tree, tools, tokens | yes | seen, Claude Code 2.1.355 |
| Claude Code: terminal | tree, tools, tokens | yes | docs: your user hooks run there |
| Claude Code: `claude -p` | tree, tools, tokens; nothing with `--bare` | if it asks | docs: your user hooks load, except with `--bare`. Seen: the start and failure of one run that could not log in, labelled `SDK` |
| Claude Code: VS Code and JetBrains | tree, tools, tokens | yes | docs: hooks run in IDE extensions; neither was tried |
| Claude Code: Agent SDK | tree, tools, tokens, if the program loads your user settings (the default) | if it asks | docs |
| Codex: desktop app | tree, tools, tokens | with approval alerts | session files seen; alerts from source |
| Codex: started by Claude Code's Codex plugin | tree under its caller, tools, tokens | with approval alerts | seen: the thread under its caller, its tools and tokens; alerts from source |
| Codex: terminal | tree, tools, tokens | with approval alerts | source |
| Codex: editor extension | tree, tools, tokens | with approval alerts | source |
| Codex: `codex exec` | tree, tools, tokens | with approval alerts | seen; alerts from source |

**Not visible:** cloud sessions of either tool, Codex cloud tasks and ChatGPT conversations.

"Session files seen" is about the files: the Codex reader was written from the structure of real ones
and is tested on made-up ones. A `codex exec` run has also been followed on a real machine, and
threads from the Codex plugin have appeared there; a desktop app thread has not been followed while it
runs. **Codex's approval alerts have not been tried inside Codex.**

### Codex

- **Read from its own files.** Once you turn tracking on, in `Setup` or with `CCDASH_CODEX=1`, the
  dashboard reads the session files Codex keeps in `~/.codex` (or `CODEX_HOME`). It only reads them.
- **What appears.** A thread active in the last 12 hours is shown with its whole history. One that was
  quiet for longer appears when it is picked up again, with its original start time and only its new
  turns; if Codex gave it no title, it is named by its first new prompt.
- **Long-running threads are found** without hooks: one that began up to 30 days ago appears within
  about a minute of becoming active. One that began earlier is found only if the dashboard already
  knows it or an approval alert hook names it.
- **Waiting for your permission needs the hooks.** Codex does not write approval requests to its
  files. Without approval alerts a Codex session never shows as waiting, and nothing is guessed from
  silence. Codex asks you to trust new or changed hooks once: `/hooks` in the terminal,
  Settings > Hooks in the app.
- **A top-level Codex session never shows as finished,** because Codex writes no end record. It shows
  as idle after each turn. Uncheck **Show idle** to hide it. It leaves the Live tab after 12 quiet
  hours.
- **`Last used`, not a current tool.** The files do not reliably say that a call is still running. A
  command shows while it runs when the dashboard can read it from the call; otherwise the row says
  `Shell` until the call ends and its name and summary appear.
- **Spawned threads are subagents.** Codex's own background threads, such as approval review, get no
  row; their tokens are added to the parent's figure.
- **Started by Claude Code.** A thread from the Codex plugin is placed under the Claude Code session
  or agent whose shell command ran the plugin's script, `codex-companion`. That call counts while it
  runs and for 30 seconds after, but no longer than 10 minutes after it began; the same folder is
  preferred, not required. Without one, a command whose one-line summary mentions `codex` in the 30
  seconds before is used. This is a guess and is marked `inferred`; with no such call the thread shows
  as its own tree. It can miss or pick wrongly:
  - A call that reaches the dashboard after its thread is not linked.
  - Any command that names the script counts, so a search for that name in another session at the
    same moment can take the thread.
  - Calls logged by 0.1 link only by the mention of `codex`, within 30 seconds.

## Privacy and safety

- **This computer only.** The server listens on `127.0.0.1`, refuses requests made under any other
  host name, and ignores hook posts that come from a web page. It sends nothing anywhere.
- **No password.** Anyone who can open `127.0.0.1` on this computer, including other user accounts on
  a shared machine, can read the page and could post made-up events to it.
- **The Connect buttons change files.** They go through a guarded address, `/api/setup`. A change is
  accepted only under the dashboard's own host name, from its own page, with a token made anew at
  every start. This stops a web page in your browser from changing anything. **It does not stop
  another program on this computer,** or another user account on a shared one, which can ask for the
  token and send the same request. It can only do what the buttons do: add or remove the dashboard's
  own hooks, or turn Codex tracking on or off. It cannot choose a file or a command. With tracking on,
  it can then read the page.
- **The log and the page hold parts of your work:** commands, file paths, the first line of each
  prompt, session titles and error messages. **Secrets can still appear in the log.** A short secret
  typed directly into a command may escape the filter.
- **What the hooks send.** Claude Code and Codex pass the whole hook payload, including tool inputs,
  to port 58431 on this computer. The dashboard cuts it down before keeping anything. While the
  dashboard is stopped, the payloads go nowhere, unless some other program is listening on that port.
- **Hooks never approve or reject an action.** A frozen dashboard can still delay each step of Claude
  Code by up to 2 seconds, the hook's time limit. Claude Code treats an unreachable or failing HTTP
  hook as non-blocking, the server answers before it reads the event, and the `SessionStart` hook runs
  in the background and always exits successfully. Codex's hooks are set to run in the background,
  print nothing, always exit successfully and give up after 2 seconds. With the dashboard stopped,
  sessions run as before.
- **Which files it opens.** For Claude Code, the hook messages name each transcript file. The
  dashboard opens one only inside the Claude Code folder, or a folder you name in
  `CCDASH_TRANSCRIPT_ROOTS`, and never a network (`\\computer\share`) or device path. So a made-up
  post cannot make it contact another computer through such a path. It also reads
  [two kinds of file](#what-depends-on-undocumented-behaviour) that Claude Code and its desktop app
  keep about sessions. For Codex, and only with tracking on, it reads the session files
  (`sessions/…/rollout-*.jsonl`) and `session_index.jsonl` in Codex's folder.
  Besides token counts, two things are read from Claude Code's transcripts: the version number at the
  end of up to 30 of them changed in the last 7 days, to decide about the
  [`Interrupt` hook](#what-installation-changes); and, while a session waits about a tool, whether that
  tool has begun. Of those lines only the version, or the call's id and time, is used.
- **Look before you share a screenshot.** The page shows session names, commands and file paths, and
  `Setup` shows full folder paths, which include your user name. Use the
  [Show tab](#show--screenshots-and-clips) for pictures to post.

### What installation changes

Connecting, from the page or with `hooks install`, changes your tool's own settings:

| What you do | File changed |
|---|---|
| Connect Claude Code (`hooks install`) | `~/.claude/settings.json` (`%USERPROFILE%\.claude\settings.json` on Windows), or `settings.json` in the folder named by `CLAUDE_CONFIG_DIR` |
| Enable Codex approval alerts (`hooks install --tool codex`) | `~/.codex/hooks.json` (`%USERPROFILE%\.codex\hooks.json` on Windows), or `hooks.json` in the folder named by `CODEX_HOME` |

Turning Codex tracking on changes neither: it is noted in the dashboard's own `config.json`.

- **Preview first if you like.** `hooks show` (add `--tool codex` for Codex) prints what would be
  added and changes nothing. So does `See exactly what changes` on the page.
- **A backup is made first** of a file that exists, next to it, with `.bak-ccdash-<date and time>`
  added to its name.
- **The `Interrupt` hook is optional.** It lets the dashboard see a turn stopped with Esc. It is added
  only when the oldest Claude Code used on this computer in the last 7 days is 2.1.335 or later, because
  an older one would warn at the start of every session. If no version can be read it is left out.
  `Setup` says whether `Esc detection` is on, and `hooks show` says whether an install will add it. After
  upgrading the dashboard, or Claude Code, choose `Turn on` in `Setup` or run `hooks install` again.
- The dashboard adds 16 hooks to Claude Code, one for each event it listens for (17 with `Interrupt`),
  and 3 to Codex.
  Hooks you or other tools already have are left as they are. Codex remembers which hooks you trust by
  their place in the file, so the dashboard does not move other tools' entries.
- The file is written back as formatted JSON with your indentation and line endings, so a list you had
  written on one line may be spread over several.
- The file is replaced whole or not at all: a new copy is written beside it and then takes its place,
  so a full disk or a crash leaves the old file.
- **To undo it,** run `hooks remove`, or `hooks remove --tool codex`; on the page, `Disconnect` or
  `Turn off approval alerts`. Only the dashboard's entries are taken out. If nothing else in the file
  changed since the install, the earlier file is put back byte for byte. If you changed something,
  for example added a `model` setting, your change stays. If the install created the file and you
  added nothing to it, it is deleted. If another tool added Codex hooks after ours, removing ours
  leaves an empty entry behind, so that theirs keeps its place.
- **Connect again after moving or upgrading the dashboard or changing your Node.js installation**
  (a Homebrew upgrade, an `nvm` switch): the hooks that run a command hold both paths. Installing again
  replaces the old entry, as long as the old folder's name started with `cc-dashboard`. Codex will ask
  you to trust the changed entry again.

<details>
<summary>The events and what each entry looks like</summary>

**Claude Code.** `SessionStart` cannot be an HTTP hook, so its entry is a command that runs in the
background:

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
`SessionEnd`, `TaskCreated`, `TaskCompleted` and `TeammateIdle`, and for `Interrupt` when it is added:

```json
{ "hooks": [ { "type": "http", "url": "http://127.0.0.1:58431/hook", "timeout": 2 } ] }
```

**Codex.** The same command entry for `PermissionRequest`, `SessionStart` and `Stop`. Codex takes one
command line, which on Windows is:

```json
{ "hooks": [ {
  "type": "command",
  "command": "cmd.exe /d /c call \"<full path of node.exe>\" \"<full path of hook-forward.mjs>\" --app codex",
  "async": true,
  "timeout": 5
} ] }
```

On macOS and Linux it is `'<node>' '<hook-forward.mjs>' --app codex`. Only `PermissionRequest` changes
what is shown; `Stop` also ends a wait, and `SessionStart` and `Stop` make the dashboard read that
session's file at once.

</details>

### What is stored

The dashboard writes three files of its own: `config.json`, which holds only whether Codex tracking is
on and whether you have closed the welcome screen; `alive`, which holds one number, the time the
dashboard last knew it was running, written every 30 seconds; and the event log `events.jsonl`. For
Claude Code the log holds:

- **For every event:** the time and kind of event, where the session runs, session and agent ids, agent type, prompt id,
  working folder, transcript file paths, model, effort, permission mode and session title; how a
  session started or ended; and the ids, types and status of background tasks.
- **For a tool call:** the tool's name, the call's id, how long it took, and a summary of at most
  100 characters: the command and its description, file path, search pattern or query, web address
  without user name or query part, skill name or a question's heading. Some tools, such as MCP tools,
  get no summary.
- **For a shell command that names the Codex plugin's script:** a yes/no flag, and nothing more of the
  command.
- **For a failed tool call:** up to 160 characters of its error text. This is output from the tool,
  kept because it is what tells you why a row failed.
- **For a call that starts an agent, workflow or session:** the type, description or title, ids,
  status, workflow name and transcript folder. Of a new session's prompt only a fingerprint (SHA-1)
  is kept.
- **For a prompt:** its first line, at most 120 characters, never the rest. From the notes the app
  writes into prompts about other sessions and background tasks, their ids and status.
- **For notifications, failures and teammate tasks:** the message or error (up to 160 characters),
  the task's subject (120) and the teammate and team names (60).
- **From the dashboard itself:** token counts, app ids and titles from the desktop app's files, server
  starts with the time it was last running before one, stretches when the computer slept, and the moment
  an approved tool began (the tool's name, the call's id and the time).

Nothing else from a tool's result is kept, and nothing of Claude's replies.

For Codex, with tracking on or approval alerts added, it holds:

- **For a thread:** its id and its parent's, working folder, where it runs, nickname, title (at most
  120 characters), each turn's start and end with model and effort, and token totals.
- **For a prompt:** its first line, at most 120 characters.
- **For a tool call:** the tool's name, the call's id, how long it took, and one line of at most 100
  characters: the first line of a shell command, or the paths a patch changed. MCP and other tools get
  no summary.
- **For a failure:** `exit code` and the number for a command, or up to 160 characters of the error
  of a failed turn.
- **From a hook:** also the permission mode.

Never command output, diffs, file contents, the script Codex writes to run its tools, or Codex's
messages or reasoning. Turning tracking off keeps what is already in the log.

**The receipt** behind the wait figures shows the same redacted one-line summaries the log already held.
Nothing more is kept for it. On the Show tab with **Show names** off, it shows no names or summaries,
only tags and the kind of each event with the tool's name, such as `Tool began to run · Bash`.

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

**Where they are.** All three are in one folder. The server checks these locations in order and prints the
one it uses at startup:

1. the folder named by `CCDASH_DATA`
2. `data/` next to `server.mjs`, if an `events.jsonl` is already there
3. `~/.cc-dashboard/data` (`%USERPROFILE%\.cc-dashboard\data` on Windows)

On macOS and Linux a new log and `alive` are readable by your user only. On Windows the dashboard sets no
permissions of its own; the log gets those of the folder it is in. The log grows without limit. To
start fresh, stop the server and delete `events.jsonl`.

## Using the dashboard

The `?` button in the header holds `Setup`, `Take the tour` and `What each light means`. The tour walks
through five steps on the sample run and only starts when you ask.

### Live

- Every root session active in the last 12 hours, with everything it spawned beneath it.
- **Which tool:** a copper circle marks Claude Code and an ice rounded square marks Codex.
- **How it was started:** a top session, and a Codex session shown under a Claude Code one, also says
  `Terminal`, `Desktop app`, `VS Code`, `JetBrains`, `SDK`, `exec` or `started from Claude`, where that
  is known. The tooltip and the drawer's `Runs in` name the tool as well.
- With both tools on screen, **All**, **Claude** and **Codex** filter the tree. A parent of a row you
  filtered for stays, dimmed.
- A `no approval alerts` note appears when Codex rows are on screen and alerts are not set up. Click
  it to set them up.
- Each row has name, kind, status, current tool (marked `Last used` for Codex), model and effort,
  elapsed time, the node's own tokens, and the total for its whole subtree.
- **Needs input:** the row turns amber and the rows above it get a `↓ 1 waiting` badge. A banner at
  the top names the session, and the one it is under if it was spawned. Its `View session` button
  opens that row and its drawer, which says where to answer. The tab title shows a count, and a
  notification fires if the wait lasts two seconds. Click **Enable notifications** on the page once,
  in the browser you keep it open in.
- A working row that has been silent for 10 minutes says `no activity for` and how long.
- **The wait line** above the tree reads, for example, `Waited for you today: 47 min`, then
  `3 waits · longest 21 min`. If the dashboard was stopped or the computer slept today it adds
  `dashboard off for 2 h 10 min today`, and on the day its record begins, `recording since 14:02`. Two
  sessions waiting at once are counted once, and figures round down.
- **The receipt.** Click the line for every wait behind the figure: who, from when to when, the events
  that began and ended it, and each stretch the dashboard was not running.
- **Click a row** for its recent events, token breakdown, and the path to its transcript.
- Uncheck **Show finished** to hide completed work, or **Show idle** to hide idle rows. Failed items
  stay visible.

<img src="docs/receipt.jpg" alt="The receipt open over the Live tab in the sample run: three waits with their times, who waited and what began and ended them, one of them still open, and the counted total" width="640">

### History and token counts

- **History** lists runs. A run begins when a top-level session starts other work. It closes once
  that session and everything under it have been quiet for 90 seconds. Open a run to see its final
  tree.
- A fan-out that happened before the dashboard read it, such as Codex history picked up when you turn
  tracking on, makes an odd run: it starts at the time of reading and is very short, though its rows
  show their real times.
- A `~` in front of a token figure means it is an estimate: the node is still running, or the figure
  is a root session's share of a past run (cut by time), or a transcript line could not be read.
- Token figures are input + output + cache writes + cache reads, so cache reads dominate. The drawer
  shows the four parts separately.

For Claude Code, the dashboard only shows what happens while it is running.

### Setup and the connection check

`Setup`, under the `?` button, shows what has really arrived from each tool: when the last Claude Code
event came and the date of the first, and for Codex when a session file was last read, when a hook event
last came and whether a permission request has ever been seen. The sample run never counts.

With Claude Code connected it also says whether Esc detection is on, with a `Turn on` button when your
Claude Code is new enough (see [What installation changes](#what-installation-changes)).

### Show — screenshots and clips

A third tab made for screenshots and short clips to post. It draws one tree at a time.
[What each light means](docs/what-each-light-means.md) says what drives each part of the picture and what
the tracker cannot know. The app shows the same page at `/lights`, linked from the `?` button and the
Show tab's gear menu.

- **The waiting clock:** while a session in the tree waits for you, the centrepiece turns yellow under
  `WAITING FOR A HUMAN` with a clock. The foot shows the total, such as
  `WAITED FOR A HUMAN 2M 40S · 3 WAITS`, and keeps it when the wait is over. Click either, or the
  `Waits` button, for the receipt. Codex waits are not counted.
- **Idle and disconnected look it:** with nothing working, nothing streams or spins: there is a slow
  heartbeat, and clocks go on counting. If the page loses the server, it dims and says `DISCONNECTED`.
- **Which tree:** pick a live root or a past run. **Replay** plays a run in about 15 seconds and holds
  the final frame, which is the one to screenshot.
- **Look:** three styles, **Neural Reactor**, **Brain with dendrites** and **Matrix globe**.
  **Jarvis** (the default) surrounds the animation with live statistics and charts. **Clean** shows
  only the animation and a headline.
- **Frame:** Wide, or Portrait for a vertical 9:16 clip.
- **Tools:** each node's core is a copper circle (Claude Code) or an ice rounded square (Codex), and
  the ring round it shows the status. In Jarvis, when both tools are present, a key at the top counts
  the nodes of each, and clicking the token counter adds a line with tokens per tool.
- **Pin a node:** click it to hold the view on it and filter the event panels to it. Click again or
  press Escape to release.
- **Waiting strip:** in Jarvis, on a live tree, a strip above the picture lists what is waiting for
  you and for how long, such as `Claude · session 1 · A-02 · 28s`, with the real name in place of the
  tag when **Show names** is ticked. If the dashboard stopped or the computer slept while one waited, it
  reads `since 20:41` in place of a length. Point at one to light its node; click it to go to it on the
  Live tab. The strip is not part of saved images or clips.
- **Replay marks:** failures, agent launches and counted waits are marked on the timeline. The left
  and right arrow keys jump between them.
- **Gear:** the power setting is behind the gear button.
- **Save image** downloads a PNG; **Record clip** downloads an MP4 video where the browser can record
  one, otherwise WebM, and the button says which. Both capture the display only. X and Instagram
  generally want MP4, so convert a WebM clip before posting. While a clip records, the picture keeps
  its size, and **Wide** and **Portrait** cannot be switched.
- **Every picture says where it comes from:** `LIVE`, `REPLAY`, `SAMPLE` or `DISCONNECTED` is drawn into
  each saved image and clip.
- **Show hides names, prompts, paths and commands by default.** Tool names, counts, token usage and
  elapsed time remain visible. **Show names** adds real names and is off again on every page load.
- **A small credit line** is drawn inside the picture, so it is in saved images, clips and full screen.
  The Live and History tabs and the welcome screen carry it at their foot.
- **Avoid recording the whole browser window or screen.** The other tabs, their banner and desktop
  notifications show real session names. Use **Save image**, **Record clip** or full screen.

<details>
<summary>The Jarvis instruments</summary>

A scrolling event stream, a second feed of node snapshots, an agent roster with runtime bars and the
time since each agent's last activity, tool
call counts, tokens per minute, events per second, a spawn timeline, a status ring, a depth chart,
targeting rings and a callout card that pins itself to a failed or waiting agent.

Three 3D charts, which turn only while something works, sit among them: an **activity terrain**
(events by agent over time), a **tool matrix** of 3D bars (calls by tool and agent, Wide only) and an
**agent space** cube (runtime, tokens and depth of each agent, on logarithmic axes).

Every light is a real node, and what it does reflects its real state. Every log line, count and
chart comes from the real event log. Replay shows what the log recorded: when each node started and
ended, every tool call by name, every rise in tokens and every counted wait. Agents appear under
anonymous tags (`CORE`, `A-01`…); decoration stands still and carries no figures about your work. A
workflow is a grouping, not an agent, so it is left out of the agent counts.

</details>

<details>
<summary>What the colours mean</summary>

The centrepiece and structure are ice blue (the centrepiece turns yellow while a session waits for you),
everything about tokens is copper, events and tools are violet, time is silver. Status has its own
colours and a glyph (working lime diamond, waiting yellow
bars, done green check, failed red cross, idle grey ring). On a node, the core shows which tool it
belongs to and the ring round it carries the status. Each agent keeps one colour of its own in the
roster, the logs and the 3D charts.

</details>

<details>
<summary>Power: Auto, Full and Lite</summary>

Panels are repainted only when their data changes. Lite halves the centrepiece's frame rate, lowers
the pixel density and stops the 3D charts turning; Auto measures the real drawing time and switches
by itself. The switch is behind the gear button, with the measured time and frame rate. Saved images and clips are
always made at full quality.

</details>

## Platforms and known limits

**Real sessions have only been tried on Windows.** Claude Code was tried in the desktop app, version
2.1.355. The Codex reader follows the session files written by codex-cli 0.179 and the Codex desktop
app. Other versions are untested. Nobody has yet used the dashboard on macOS or Linux with real
sessions, and the new parts for Codex, the welcome screen, the tour and everything new in 0.3 have not
been tried there.

Also not tried:

- The Windows ARM64 package was built and never run.
- The macOS packages were never run on a Mac they were downloaded to.
- `npx` from a git repository was tried only on Windows, with a local repository.
- Claude Code in an interactive terminal, in an editor extension or from the Agent SDK. Of
  `claude -p`, only a run that failed at login was seen.
- Codex in a terminal or an editor extension. A desktop app thread has not been followed while it
  runs.

Not yet verified in real use:

- Codex approval alerts: the hooks running inside Codex, Codex's trust step, and a real hook payload.
- The `Interrupt` hook against a real Claude Code, and the warning a real older Claude Code shows.
- Stopping the wait clock when an approved tool starts, on a live session. The reader of that
  `call-started` line was derived from the structure of real transcripts and tested on made-up files.
- Recording an MP4 clip in a named browser.
- The rest of what 0.3 adds (the clock, the receipt, recorded downtime, the connection check and the Show
  tab's new behaviour) has been built and tried on made-up data, not yet followed through real sessions.
- Connecting from the page against a real settings file. It was built and tested on made-up ones.
- Clicking a real desktop notification to jump to the node. The notification itself was seen to fire;
  the click-through was only tested against a stand-in.
- Agent teams. Teammate handling is written from the docs and has never seen a real teammate.
- A permission prompt raised from inside a subagent.
- A session that fails through an API error (`StopFailure`).
- A session started from a proposal card with the app's files unavailable. A unit test covers it with
  the real prompt wording, but it was not seen live.
- `--open` actually opening a browser.

Known limits:

- A Claude Code session already running when the server starts appears at its next event, with its
  elapsed time counted from then.
- Claude Code events that happen while the server is stopped are lost; the tree picks up from the
  next one.
- **Esc is seen only with the optional `Interrupt` hook,** which needs Claude Code 2.1.335 or later.
  Without it a session you interrupt stays "Working" until something else happens in it.
- **Claude Code does not say when you approve a prompt.** On 2.1.353 and later the clock stops when the
  session's transcript shows the tool starting. Otherwise, approve a long test run and the clock keeps
  counting until the command ends; it is then set back, and the corrected figure is what stays.
- **A wait whose end is never reported counts on:** after a killed terminal, until the dashboard next
  stops or the computer sleeps; after an Esc without the `Interrupt` hook, until that session's next
  event.
- **A command still running when something else ends the wait** (a restart, a sleep, an interrupt, a new
  prompt, the session's end) has its run time so far counted, unless its start was seen.
- A wait is never counted through a time the dashboard was not running. A real wait that spans a restart
  or a sleep is counted only up to that moment, so the figure can be too low.
- **Codex waits are not counted** in the clock, the figures or the receipt, because approval alerts have
  not yet been proven on a real Codex. The row still shows "Needs input".
- A clip is MP4 only where the browser can record one; otherwise it is WebM.
- A terminal Claude Code that is not logged in cannot run a turn, so there is nothing to show. Run
  `claude` and log in first.
- A top-level Codex session never shows as finished.
- Without approval alerts, added and trusted, Codex never shows as waiting.
- A Codex thread that began more than 30 days ago is [not found by tracking alone](#codex).
- A replay does not show the idle stretches between turns: a node shows as working from its start to its
  end, except while it waited.
- Workflow agents are numbered, not named, because hooks do not carry their labels.
- A spawned session that never starts (for example in a folder you have not trusted) shows as
  "Failed: did not start" two minutes after the spawn.
- Claude Code token counts need the transcript to be inside the Claude Code folder or
  `CCDASH_TRANSCRIPT_ROOTS`. A Claude Code folder on a network path (`\\computer\share`) gets no
  token counts.

<details>
<summary>What was tested where</summary>

As of the first release (v0.1.0, 2026-12-24). The parts added in 0.2 have automated tests, and so does
what 0.3 added to the server: waits, downtime, the two feeds, the tool-start reader and the `Interrupt`
rule. What 0.3 draws on the Live and Show tabs has none. All of these have run on Windows only so far.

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

The Claude Code docs describe its hook events and their fields, and Codex's session files are not
documented at all. Everything below could change with a Claude Code, desktop app or Codex update.

| Used for | If it changes |
|---|---|
| Linking a child session to its parent | The child is attached to the oldest pending spawn and marked `inferred`, or shown as its own root |
| Confirming that link, and naming sessions that were already running | One warning in the server's console, then it carries on with the hook-based links. Set `CCDASH_NO_APPFILES=1` to turn this off |
| Token counts | The node shows no figure, or keeps its last one, marked as an estimate |
| Workflow runs | Workflow agents appear directly under their session instead of under a workflow row |
| Spotting an agent that was stopped | The agent stays on "Working" until its session ends |
| `model`, `effort` on each row | The column shows a dash |
| Where a Claude Code session runs | The row says `Claude` with no surface |
| Everything about Codex sessions | Rows are missing or incomplete; lines that cannot be read are skipped |
| Placing a Codex plugin thread under its caller | It shows as its own tree |
| Deciding whether the `Interrupt` hook may be added | The hook is simply not added |
| Stopping the wait clock when an approved tool starts | The clock runs until the tool finishes and is then set back |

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
| Where a Claude Code session runs | `entrypoint` in `sessions/<pid>.json`. `CCDASH_NO_APPFILES=1` turns this off too |
| Everything about Codex sessions | The format of Codex's session files: [docs/codex-format.md](docs/codex-format.md) |
| Where a Codex session runs | `originator` in the session file |
| Placing a Codex plugin thread under its caller | A `Bash` or `PowerShell` command that names the plugin's script, `codex-companion`, around the time the thread began |
| Deciding whether the `Interrupt` hook may be added | The top-level `version` field of transcript lines |
| Stopping the wait clock when an approved tool starts | The `call-started` line that Claude Code 2.1.353 and later writes to the transcript (`toolUseId`, `timestamp`) |

</details>

## Other ways to install

Both use your own Node.js, version 20 or newer, and the same code as the portable packages, with no
build step and no dependencies.

<details>
<summary>With <code>npx</code></summary>

The same on Windows, macOS and Linux (`npx` needs git installed for this):

```sh
npx github:kik2017/CC-SessionTracker --open
```

Then connect from the page, or with `npx github:kik2017/CC-SessionTracker hooks install`.

`npx` keeps the program in npm's cache, which can be cleared at any time. So in this case
connecting copies the one script a hook needs to run, `hook-forward.mjs`, into `~/.cc-dashboard/`.

</details>

<details>
<summary>From a clone</summary>

```sh
git clone https://github.com/kik2017/CC-SessionTracker.git cc-dashboard
cd cc-dashboard
node cli.mjs --open
```

`node cli.mjs` is the same command the other two ways run. Connect from the page, or with
`node hooks.mjs install`.

</details>

## Commands and settings

```text
cc-dashboard [start] [--open] [--port N]
cc-dashboard hooks show | install | remove [--tool claude|codex] [--port N]
cc-dashboard --help | --version
```

Here `cc-dashboard` stands for `.\cc-dashboard.cmd`, `./cc-dashboard`,
`npx github:kik2017/CC-SessionTracker` or `node cli.mjs`. `--tool claude` is the default.
**If you use `--port`, give the same number to `hooks install`** (for both tools), or the hooks will
keep sending to 58431. Connecting from the page uses the server's own port.

Settings are environment variables, all optional. The page's Connect buttons use the values the server
was started with.

| Variable | Meaning |
|---|---|
| `CCDASH_PORT` | Port for the server and for `hooks install` (default 58431) |
| `CCDASH_DATA` | Folder for the event log, `config.json` and `alive` |
| `CCDASH_CODEX` | `1`: read Codex sessions. `0`: do not. Unset: as chosen in `Setup`, off until you turn it on |
| `CCDASH_SETTINGS` | Another Claude Code settings file for `hooks show`, `install` and `remove`, for trying them on a copy |
| `CCDASH_CODEX_HOOKS` | The same for Codex's `hooks.json` |
| `CCDASH_TRANSCRIPT_ROOTS` | More folders whose transcripts may be read for token counts, separated by `;` on Windows and `:` elsewhere |
| `CCDASH_APP_SESSIONS` | The desktop app's `claude-code-sessions` folder |
| `CCDASH_NO_APPFILES` | `1`: do not read the files Claude Code and its desktop app keep about sessions |
| `CLAUDE_CONFIG_DIR` | Claude Code's own variable; the dashboard follows it |
| `CODEX_HOME` | Codex's own variable; the dashboard follows it |

For example, in PowerShell, to read Codex sessions for this run whatever `Setup` says:

```powershell
$env:CCDASH_CODEX = '1'; .\cc-dashboard.cmd --open
```

## Troubleshooting

<details>
<summary>The page is empty</summary>

1. Do something in a session: sessions appear at their next event. `?` > `Setup` says whether an event
   has ever arrived, and when the last one did.
2. Check that the hooks are in the file Claude Code reads. `hooks show` prints its path; with
   `CLAUDE_CONFIG_DIR`, run it where that variable is set.
3. Check that the hooks' port is the one the server prints.
4. Check that your settings do not have `"disableAllHooks": true`.
5. Check that they have no `allowedHttpHookUrls` list without the dashboard's address.
6. Check that no organisation policy allows managed hooks only.
7. With a terminal Claude Code, check that it is logged in.

</details>

<details>
<summary>A session started in a terminal is labelled <code>Desktop app</code> or <code>SDK</code></summary>

The label is what Claude Code reports about itself. `claude -p` reports itself as the SDK. A `claude`
started from inside a desktop app session, by its shell tool for example, inherits the app's marker
and is labelled `Desktop app`, and the dashboard then says to answer it there.

</details>

<details>
<summary>No Codex sessions</summary>

1. Turn tracking on in `?` > `Setup`, and check that `CCDASH_CODEX` is not `0`.
2. If you use `CODEX_HOME`, start the dashboard with the same value.
3. Sessions quiet for more than 12 hours are not shown. Send a message.
4. Check that **Show idle** is ticked: a Codex session is idle between turns.
5. A thread that began before yesterday can take about a minute to appear. One that began more than
   30 days ago is not found by tracking alone: start a new one, or add approval alerts, and it appears
   when its next turn ends.

</details>

<details>
<summary>Codex never shows "Needs input"</summary>

1. Add approval alerts: `Setup`, or `hooks install --tool codex`.
2. Trust them in Codex: `/hooks` in the terminal, Settings > Hooks in the app. The dashboard cannot
   see whether you have; `Setup` says when a hook event last arrived, or that none has yet.
3. Codex ignores a `hooks.json` that has any top-level key other than `hooks` and `description`.
   Adding the alerts, from the page or with `hooks install --tool codex`, says so if yours does.
4. Check that the hooks' port is the one the server prints.

</details>

<details>
<summary>Approval alerts cannot be added: "a hook cannot run from …"</summary>

On Windows, the path to Node.js or to the dashboard holds a character, such as `%` or `$`, that would
change the command. Move the folder it names.

</details>

<details>
<summary>A row stays "Working" or never finishes</summary>

A Claude Code session interrupted with Esc stays "Working" until something else happens in it, unless
Esc detection is on: `?` > `Setup` says, and offers `Turn on` when your Claude Code is new enough. A
top-level Codex session is never shown as finished. See
[Platforms and known limits](#platforms-and-known-limits).

</details>

<details>
<summary>"cannot listen on 127.0.0.1:58431"</summary>

The dashboard is already running (just open the page), or another program has the port. Choose
another with `--port` and run `hooks install --port` with the same number, for each tool you connected.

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
<summary>Connecting, <code>hooks install</code> or <code>hooks remove</code> is refused</summary>

The message says why. Nothing is changed and no new backup is left behind. For a read-only file the
command line says:

```text
You are not allowed to change <full path of settings.json>: the file or its folder is read-only or protected. Change its permissions, then try again. (EPERM)
Your settings file was not changed.
```

The page shows the same sentence. The code in brackets is the system's own, for bug reports. A file
that another program holds, a folder that cannot be made and a full disk each get their own sentence.
If the file is not valid JSON, fix it (the tool that owns it needs it to be valid too). Then try
again.

</details>

## Removing everything

1. `cc-dashboard hooks remove`, and if you added Codex's approval alerts,
   `cc-dashboard hooks remove --tool codex` (do this first: afterwards the program may be gone).
2. Stop the server with Ctrl+C.
3. If you want to keep your history, copy `events.jsonl` somewhere else now.
4. Delete the unpacked folder or the clone.
5. Delete `~/.cc-dashboard` (the log, `config.json`, `alive`, and the script copied there for `npx`),
   and `data/` if your log was there. If you set `CCDASH_DATA`, delete `events.jsonl`, `config.json` and
   `alive` in that folder.
6. If you like, delete the backups: `settings.json.bak-ccdash-*` next to your Claude Code settings and
   `hooks.json.bak-ccdash-*` in Codex's folder.

Codex's session files were only read, so there is nothing to clean up in them.

## For developers

[docs/development.md](docs/development.md) covers what each file does, testing, packaging and
releases. [SCHEMA.md](SCHEMA.md) describes the log format, the rules, the page's API, and the
contract between the Show tab and a style. [docs/codex-format.md](docs/codex-format.md) describes what
is read from Codex's files. [CHANGELOG.md](CHANGELOG.md) lists what changed in each version.

## Licence

© 2026 @waitingonthecat. [MIT License](LICENSE).

The portable packages also contain Node.js, under its own licence (`runtime/LICENSE`). Claude and
Claude Code are Anthropic's products and names, and Codex is OpenAI's. This project only talks to them
through their hooks and files.

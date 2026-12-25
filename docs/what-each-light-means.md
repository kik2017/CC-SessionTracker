# What each light means

This page lists what the **Show** tab draws, what drives each part, and what the tracker cannot know.

Everything that moves or counts does so because of a real session event, a real figure or real elapsed
time, apart from the idle heartbeat described below. Still decoration, such as a frame or a grid, is allowed and claims nothing. The sample run is made
up, and says `SAMPLE` in every picture.

The tracker knows only what Claude Code and Codex tell it through hooks, what it reads from their
session files, and the time on this computer. A session it is not connected to is simply not there.

---

## The source label

It is the first words at the top of the picture, so it is in every saved image and recorded clip. No
setting removes it.

| Label | What it means |
|---|---|
| `LIVE` | A real tree, as it is now |
| `REPLAY` | A replay of a real run, with its average speed, such as `REPLAY ×40` |
| `REPLAY ENDED` | The held last frame of a replay |
| `SAMPLE` | The made-up sample run |
| `SAMPLE · REPLAY` | A replay of the sample run, followed by its speed or `ENDED` |
| `DISCONNECTED` | A real tree, but the page has lost the dashboard server |

The dot before it is still. It is green while something works, yellow while waiting, grey at idle, dim
when disconnected and silver in a replay.

## The four states of the centrepiece

The same four states apply to all three centrepieces. The first one that applies wins, in this order:
disconnected, waiting, working, idle.

| State | What you see | What drives it |
|---|---|---|
| **Working** | Ice blue, with steady motion, and a mark for each real event at its node | At least one node of this tree is working |
| **Waiting** | Yellow, with the clock. If nothing else is working, everything that travels or spins stops and only a slow, even pulse remains. If others still work, their motion goes on | A counted wait is open in this tree |
| **Idle** | Ice blue and still, apart from the slow heartbeat in a live view | Nothing in this tree is working, and no counted wait is open |
| **Disconnected** | The whole frame held still and dimmed, under `DISCONNECTED` | The page has lost the dashboard server |

With reduced motion turned on in your system, nothing travels, spins or rocks, and the glow is steady.

**What it cannot know:** `working` means a turn or a task was reported as started and nothing has
reported its end. A session that dies without saying so stays working, and the picture keeps moving. A
session whose events never arrive looks idle, or does not appear. `Setup` shows when the last real
event arrived.

## Neural Reactor

| Element | What drives it |
|---|---|
| Core glow and solid centre | The top session and its status |
| Links | Which node started which. Brightness follows the child's status |
| A link growing out, a shockwave ring | A new node |
| Copper droplets travelling to the core | Tokens used. More droplets for a larger amount |
| Flash at the core or behind a node, tool name over a node | A tool call started |
| Amber arc or red broken arc round the core | The top session is waiting, or has failed |
| Swelling core, turning orbit lines, beads and shells, slow rock of the tree, breathing glows | Only that something is working |
| Symbol columns at both edges | Only that something is working. They carry no data |
| Faint specks in the background | Nothing. They are still decoration |

## Brain with dendrites

| Element | What drives it |
|---|---|
| The brain and its glow | The top session and its status |
| Nerve branches and bulbs | Which node started which, and each node's status |
| A branch growing out, a ring as a bulb lights | A new node |
| A pulse running along a branch | One tool call of that node |
| Copper droplets up the branches | Tokens used |
| Flash inside the brain | A node appeared, a tool call or tokens, placed at the node concerned |
| Swelling brain, sliding layers, bobbing bulbs, breathing glows | Only that something is working |
| Short twigs on each branch | Nothing. They are still decoration |

## Matrix globe

| Element | What drives it |
|---|---|
| Core glows and white disc | The top session and its status |
| Nodes and links round the globe | Which node started which, and each node's status. Their place on the globe means only their place in the tree |
| A head of light drawing a link, a glow and ring | A new node |
| Copper droplets along links to the core, the core swelling a little | Tokens used |
| Flash at the core or behind a node, tool name beside a node | A tool call started |
| The globe and everything on it turning, breathing glows | Only that something is working |
| Code rain behind the globe | Only that something is working. It carries no data |
| Halo and rim of the globe | A still frame. Its colour follows the state, and it joins the heartbeat at idle |

A node you pin is turned to the front in any state, because you asked for it. When a replay ends, each
centrepiece shows one closing wave and then rests.

## Node marks and status rings

| Element | What it means |
|---|---|
| Copper circle in the middle of a node | A Claude Code node |
| Ice rounded square in the middle | A Codex node |
| Lime ring with a diamond | Working |
| Yellow ring with two bars | Waiting for you. The ring swells slowly while something in the tree is working or a counted wait is open |
| Green ring with a check | Done |
| Red ring with a cross | Failed |
| Grey ring | Idle |
| An extra thin ring (Neural Reactor) | A workflow, which is a grouping and not an agent |
| Names beside nodes | Shown only with **Show names** ticked. Otherwise nodes are `CORE`, `A-01` and so on |

A top-level Codex session never shows as done, because Codex writes no end record.

## The waiting clock

The words `WAITING FOR A HUMAN` and a clock such as `00:47` sit under the centrepiece while a counted
wait is open in the tree shown. The clock is how long something in that tree has been waiting without a
break: if a second node begins waiting before the first is answered, the clock goes on.

Click the clock, the waited figure at the foot, or the `Waits` button to open the **receipt**: every wait
behind the figure, who it was, when it began and ended, and any time the dashboard was not running. With
**Show names** off, the receipt shows tags, and for each event its kind and the tool's name, such as
`Permission request · Bash` or `Tool began to run · Bash`, not names or commands. The receipt is not part
of saved images or clips.

The receipt is read as things are now. Opened during a replay of a live tree, it can show more than the
foot of the picture, which stops at the moment the replay has reached.

## Headline and foot figures

| Figure | What it counts | What it cannot know |
|---|---|---|
| `AGENTS` | Agents in the tree. Workflows are not counted | Agents whose events never arrived |
| `WORKING` | Agents working at this moment | Whether a working agent is making progress |
| `TOKENS` | Each agent's own input, output, cache writes and cache reads, added up. Rounded down | Tokens not yet read from a transcript. A running agent's figure is what has been read so far |
| Tokens by tool (after a click on the counter) | The same sum, one for Claude and one for Codex | The same |
| `elapsed` (Clean) | Time since the top session started, or the run's own time in a replay | How much of it was work |
| `WAITED FOR A HUMAN 2M 40S · 3 WAITS` | Counted wait time and waits in this tree or run, up to this moment | The limits under "What the tracker cannot know about a wait" |
| `N waiting` (Clean) | Nodes marked waiting, shown only when no wait in the tree is counted, such as a Codex wait | How long |
| `N failed` (Clean) | Nodes that failed | Why. The Live tab shows the error |
| Pinned node line (Clean) | That node's tag, model, status, tokens and runtime | The same limits as above |

The Show figure is for the tree on screen. The line on the Live tab is for every session today, so the
two can differ.

## Around the picture

- **Waiting strip** (Jarvis, live tree): every node marked waiting, in any tree, with an age counted from
  when the node began waiting. For a wait that is still being counted, the age can include the run time of
  an approved command not yet reported. Where the dashboard stopped or the computer slept while a node
  waited, there is no age: it reads `since 20:41`, with the date when that was not today, because the
  tracker cannot say how long the wait has lasted. A new question from that node starts an age again from
  that question. The strip is not in saved images or clips.
- **Gear menu:** the drawing time and frame rate are measurements of your browser. They say nothing
  about your sessions.
- **Messages:** `LOADING`, `NO SESSIONS YET` and `COULD NOT LOAD THIS RUN` mean what they say.
- **Credit line, background and shading:** still, and claim nothing.

## Jarvis mode, panel by panel

Jarvis is the dense view. Some panels are in Wide only, one is in Portrait only. A panel with nothing
true to show draws its frame and name and stays empty.

For a session that has started nothing, the tracker has no run to read back, so the event stream, tool
counts and charts begin when you open the tab.

### Frame and top strip

| Element | What drives it |
|---|---|
| Circuit traces, targeting rings, brackets, panel boxes | Nothing. Still decoration |
| Ring from the centrepiece and a flash at the frame's edge | A burst of three or more new nodes, a new wait, a failure or the end of a replay, once |
| Brackets round a waiting node | That node is waiting. They breathe only while something else works |
| Source label and dot | See above |
| `UPTIME` (Portrait: the time after the label) | Time since the top session started. It keeps counting at idle |
| `AGENTS`, `WORKING`, `TOKENS` | As in the headline |
| Key with a circle and a square | Nodes of each tool, when both are present |
| `MODEL MIX` | Agents per model, as reported by the tools |

### Event stream

One row for each real event: a node started (`SPAWN`), a tool call (`TOOL`), a change of status
(`STATUS`) or tokens read (`TOKENS`). `N REC` counts the rows recorded for this tree. The small bar
compares the size of a token rise. The strip at the side shows the mix of rows over time.

It shows tool names only, never the command. A token row's time is when the dashboard read the figure,
not the moment the tokens were used.

### Node snapshots (Wide only)

A row for an agent when its status or tokens change or it starts a tool: its tokens and runtime at that
moment. While work goes on the rows appear one at a time, about every second and a half.

### Rate charts

| Chart | What it counts |
|---|---|
| `TOKENS / MIN` | Tokens read in the last 60 seconds, rounded down |
| `EVENTS / SEC` | Event stream rows in the last full second |

When nothing is working, both hold a still picture of the last 60 seconds of work, captioned
`LAST 60s OF WORK`. In a replay they cover the whole run in 60 slices.

### Spawn timeline (Wide only)

Agents over time, as a staircase. `+N` is several started within a second. `SPAN` is the time from the
first launch to now and keeps counting. Long quiet stretches are squeezed, so distance along it is not
even time. Marks show waits and failures in a replay.

### Tool calls (Portrait only)

Calls per tool seen for this tree. It cannot say whether a call succeeded or how long it took.

### Roster

Each agent with its tool mark, tag or name, model, runtime, time since it was last heard from, tokens,
status and current tool. Runtimes and "ago" keep counting at idle. Silence does not prove an agent is
stuck. When there are more agents than rows, the top session, the pinned one, waiting, failed and working
agents come first.

### Fleet

A ring of agents by status, with the total in the middle. The ticks round it are decoration.

### Tree depth (Wide only)

How many agents are at each depth of the tree. The figure is the deepest level.

### Activity terrain

One ridge per agent, at most ten: how many event stream rows it had in each slice of the time shown.
`N PEAK` is the tallest slice. Its view swings only while something works.

### Tool matrix (Wide only)

Bars for calls by tool and agent, at most six tools and eight agents. `N CALLS` is their sum.

### Agent space

One point per agent: runtime across, tokens up, depth back, on logarithmic scales. Points drift as
runtimes grow, because time is passing. The cube turns only while something works.

### Callout card

A card pinned to one agent: the one you pinned, else one that is waiting, else one that failed in the
last few seconds, else it goes round the working agents. With one working it stays on it. With none it
does not move by itself. It shows the tag, model, status, tool name and tokens.

## Replay

A replay plays a run in about 15 seconds from what the log recorded.

- It shows when each node started and ended, each tool call by name, each rise in tokens and each counted
  wait.
- Long quiet gaps are shortened, so the speed in the label is an average and the clock runs unevenly.
- It does not know when a tool call ended, so a tool name stays for a little over a second.
- It does not show idle stretches between turns: a node shows as working from its start to its recorded
  end, except during a wait. A node with no recorded end works until the replay's final moment.
- A wait cut short by the dashboard stopping leaves the node marked waiting until it is heard from again.
- It draws no heartbeat.

A replay cannot show what happened while the dashboard was not running.

## Disconnected

The page has lost the dashboard server. The picture is dimmed and nothing in it moves, not even the
heartbeat. Across the middle it says `DISCONNECTED`, `NO DATA SINCE` and a time, and
`The dashboard server is not answering.` The label reads `DISCONNECTED`; in the sample it stays `SAMPLE`.
The waiting clock is not drawn, and the waited figure stays as it was. It all resumes when the server
answers.

The time after `NO DATA SINCE` is when the tree was last updated. After a quiet spell it is earlier than
the moment the connection was lost, which the page's header shows as `last update`.

This says nothing about your sessions: they may be running as before. A server that stops answering
without closing the connection can take about 40 seconds to be noticed. A replay already on screen goes
on playing.

## What counts as a wait

A wait is one stretch during which one node, a session or an agent, is marked as needing you: a
permission prompt, a question, or a notice that it needs input. It ends at the event that takes the node
out of that state.

- Two nodes waiting at the same time are **counted once**.
- Figures are **rounded down**, never up.
- A wait is never counted through a time the dashboard was not running.

## Codex waits are not counted yet

A Codex session shows as waiting only through its optional **approval alerts**, because Codex does not
write approval requests to its files. Those alerts have not yet been proven on a real Codex. So Codex
waits are left out of the clock, the waited figures and the receipt, and **no setting turns them on**.

The node still shows its waiting ring, and the waiting strip lists it. If nothing else is working, the
centrepiece looks idle meanwhile.

## What the tracker cannot know about a wait

**Claude Code does not say when you approve a prompt.**

- On Claude Code 2.1.353 and later the tracker can see the approved tool begin in the session's
  transcript, and stops the clock then. This depends on a line Claude Code does not document, and some
  tools write none.
- Otherwise, say you approve a long test run. The clock keeps counting until the command ends, and is then
  set back to where the command began. The corrected figure is what stays: once the command has finished,
  the recorded figure, the receipt and the Live line do not include its run time.
- **A wait whose end is never reported** counts on. A killed terminal leaves it counting until the
  dashboard next stops or the computer sleeps. An Esc without the optional `Interrupt` hook leaves it
  counting until that session's next event. With the hook, an Esc that ends the turn ends the wait.
- **A command still running when something else ends the wait** (a restart, a sleep, an interrupt, a new
  prompt, the session's end) has its run time up to then counted, unless its start was seen.

The `Interrupt` hook and the reading of the tool's start have not yet been seen working with a real
Claude Code session.

## A figure can be too low

The dashboard only knows what happened while it ran. A wait that spans a restart or a sleep is counted
only up to that moment, and is not picked up again afterwards. So a figure can be too low for that reason,
and downtime never adds to it. The two cases above, an end that is never reported and a command still
running when something else ends the wait, are the ones that can make it too high.

## The idle heartbeat

In a live view with nothing working, the centrepiece's glow rises and falls slowly, about once in four
seconds. It is a resting animation: it shows that nothing is working, and **nothing else**. It is not a
sign that the dashboard is connected.

## Symbol columns and code rain

The symbol columns of the Neural Reactor and the code rain of the Matrix globe move only while something
is working. **They carry no data.** Their characters, speed and number mean nothing.

## Clocks and rates at idle

Uptime, runtimes, spans and "ago" keep counting at idle, because that time is really passing. Rates do
not: the rate charts hold their last 60 seconds of work.

# Changelog

## 0.3.0 (2026-12-26)

- "Every light has a reason": what counts on the Show tab comes from a real event, figure or clock.
- A waiting-on-you clock: a line on Live, and on the Show tab a yellow centrepiece, `WAITING FOR A HUMAN` and a clock.
- A receipt behind the clock: every wait, and every gap when the dashboard was not running.
- Waits are counted only while the dashboard runs, and it now records when it did not. Codex waits are not counted yet.
- A new page, `What each light means`, says what drives everything on the Show tab.
- An interrupted Claude Code session no longer has to stay on "Working": an optional `Interrupt` hook, offered for Claude Code 2.1.335 and later.
- `Setup` shows when an event from each tool last really arrived.
- Clips are recorded as MP4 where the browser can, otherwise as WebM.
- Every saved image and clip says `LIVE`, `REPLAY`, `SAMPLE` or `DISCONNECTED`.
- Show tab: at idle nothing streams or spins, only a slow heartbeat; a lost server looks disconnected.
- Fixed: a token total that arrived late was counted as one minute's use.
- Fixed: compact figures such as `2M` were rounded to the nearest; they now round down.
- Easier to read on a waiting, selected, collapsed row: `working below` contrast 4.45:1 to 5.42:1, `failed below` 3.88:1 to 4.93:1.

## 0.2.0 (2026-12-25)

- Follows OpenAI Codex as well as Claude Code, read from Codex's own session files once you turn it on.
- Optional Codex hooks, so a wait for your permission shows.
- A welcome screen with a Connect button, a five-step tour and a made-up sample run.
- Each row shows its tool, and a top session how it was started; filter by tool, and hide idle rows with `Show idle`.
- The `Needs input` banner names the waiting session, however deep it is, and `View session` opens it.
- Show tab: a strip of waiting sessions, pinning a node, tokens per tool, a gear menu and replay marks.
- A small credit line on the page and inside the Show tab's picture.
- A long-running Codex thread that began up to 30 days ago is found within about a minute of becoming active.
- A thread from Claude Code's Codex plugin is placed under the session whose command ran the plugin, even when that command runs for minutes or changes folder.

## 0.1.1 (2026-12-24)

- A transcript path in a hook event is opened only inside Claude Code's folder or the folders you name,
  and never on a network or device path.
- Redaction catches more: password and token flags, `curl -u`, passwords in URLs and escaped JSON, and
  a very long command can no longer stall the server.
- The settings file is written whole or not at all.
- Clearer README, with developer notes moved to `docs/development.md`.

## 0.1.0 (2026-12-24)

- First public version: a live tree of Claude Code sessions, subagents and workflows, with token counts,
  history, the Show tab and portable packages.

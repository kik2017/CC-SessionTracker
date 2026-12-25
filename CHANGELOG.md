# Changelog

## 0.3.0 (not released)

- Being built. This entry is rewritten before the release.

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

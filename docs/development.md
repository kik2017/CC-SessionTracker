# Development

For what the program does and how to run it, see the [README](../README.md). The log format, the
rules, the page's API and the contract between the Show tab and a style are in
[SCHEMA.md](../SCHEMA.md). How sessions are linked is in [FINDINGS.md](../FINDINGS.md), and what is
read from Codex's files is in [codex-format.md](codex-format.md). Versions are in
[CHANGELOG.md](../CHANGELOG.md).

There is no build step and there are no dependencies. Node.js 20 or newer is enough.

## Files

| File | What it does |
|---|---|
| `cli.mjs` | The `cc-dashboard` command |
| `server.mjs` | HTTP server, the log, replay on start, the event stream to the page, the sample run |
| `lib/normalize.mjs` | Turns a raw hook payload, from either tool, into one small log event; summaries and redaction |
| `lib/tree.mjs` | The rules: linking, status, runs, token roll-ups |
| `lib/sources.mjs` | Reads transcripts for token counts and for when an approved tool began; reads the app's files to confirm links and say where a session runs |
| `lib/stats.mjs` | The two wait feeds: the day's figure (`/api/stats`) and the receipt (`/api/waits`) |
| `lib/codex.mjs` | Reads Codex's session files and turns their records into log events |
| `lib/setup.mjs` | The `/api/setup` answers behind the welcome screen, and the guard on the ones that write |
| `lib/config.mjs` | The dashboard's own choices, in `config.json` in the data folder |
| `lib/paths.mjs` | Where the settings, the log and the port come from; which files may be read |
| `lib/hooks.mjs`, `hooks.mjs` | Installs and removes the hooks, in Claude Code's settings and Codex's `hooks.json` |
| `hook-forward.mjs` | The hooks that are commands (Claude Code's `SessionStart`, all of Codex's): passes the payload to the server and always exits 0 |
| `public/index.html` | The page |
| `public/onboarding.js`, `tour.js` | The welcome screen and `Setup`; the guided tour |
| `public/receipt.js` | The receipt: the list of waits behind a figure, opened from Live and Show |
| `public/lights.html` | The page at `/lights`: shows `docs/what-each-light-means.md` with a small renderer of its own |
| `docs/what-each-light-means.md` | What drives each element of the Show tab. It ships with the program |
| `public/show.js`, `show-theme.js` | The Show tab: canvas, counters, controls, replay, image and clip export; its colours and tool marks |
| `public/show-reactor.js`, `show-brain.js`, `show-globe.js` | One file per Show style; each only draws |
| `public/show-hud-frame.js`, `show-hud-logs.js`, `show-hud-charts.js`, `show-hud-solid.js` | Jarvis mode: frame and callout, the two log panels, the instruments, the three 3D charts |
| `sample/events.jsonl` | The made-up run behind `Explore a sample run` |
| `scripts/make-sample.mjs` | Writes the sample run |
| `scripts/package.mjs` | Builds the portable packages into `dist/` |
| `scripts/smoke.mjs` | Tries an unpacked package from start to finish |
| `scripts/test.mjs` | Runs the project's tests, for `npm test` |
| `test/` | The tests |
| `test/stats.test.mjs` | The tests of the wait feeds |
| `test/fixtures/log-0.3.jsonl` | A made-up 0.3 log, with waits and downtimes |

## The sample run

```sh
node scripts/make-sample.mjs
```

This rewrites `sample/events.jsonl`. The output is the same on every run, so a difference means the
script or the log format changed. Everything in it is invented; keep it that way, because the
screenshots are taken from it. `*.jsonl` is ignored by git except this file and the test fixtures.

The server replays the sample into a state of its own and never writes it to your log. Any
`/api/…` address of the page answers from it with `?sample=1`.

## Testing

```sh
npm test
```

It runs every `test/*.test.mjs` through `scripts/test.mjs`, which names the files itself, so it works
on Node 20 too and ignores test files in folders that are not the project's. The GitHub workflow
runs a bare `node --test`, which finds the same files in a clean checkout.

| Test file | What it covers |
|---|---|
| `tree.test.mjs` | Linking, status, runs and token roll-ups |
| `multi.test.mjs` | Both tools in one tree: Codex threads and hooks, where a session runs, the stored choices, the sample |
| `codex.test.mjs` | The Codex reader, on the made-up files in `test/fixtures/codex` |
| `setup.test.mjs` | The stored choices, Codex's `hooks.json`, the forwarder, and the API that can change files |
| `platform.test.mjs` | Where files live on each system, the settings file, and the programs as they are really started |
| `security.test.mjs` | Which files may be opened, redaction, stalls, and the settings file under bad input |
| `stats.test.mjs` | Waits and downtime: the union rule, the two feeds, the made-up 0.3 log and the sample's figures |
| `release-notes.test.mjs` | The form of the `CHANGELOG.md` entries and the release notes made from them |

The tests use throwaway folders, and ports the system hands out (`setup.test.mjs` takes 58455 if it
is free).

## A trial server

To try the program by hand without touching your own settings, log or Codex folder, point all of them
at a throwaway folder. In a PowerShell window you will close afterwards:

```powershell
$t = Join-Path $env:TEMP 'ccdash-trial'
$env:CCDASH_DATA = "$t\data"
$env:CLAUDE_CONFIG_DIR = "$t\claude"
$env:CODEX_HOME = "$t\codex"
$env:CCDASH_SETTINGS = "$t\claude\settings.json"
$env:CCDASH_CODEX_HOOKS = "$t\codex\hooks.json"
$env:CCDASH_NO_APPFILES = '1'
New-Item -ItemType Directory -Force $env:CLAUDE_CONFIG_DIR, $env:CODEX_HOME | Out-Null
node cli.mjs --port 58461
```

On macOS and Linux:

```sh
t=$(mktemp -d); mkdir "$t/claude" "$t/codex"
CCDASH_DATA="$t/data" CLAUDE_CONFIG_DIR="$t/claude" CODEX_HOME="$t/codex" \
CCDASH_SETTINGS="$t/claude/settings.json" CCDASH_CODEX_HOOKS="$t/codex/hooks.json" \
CCDASH_NO_APPFILES=1 node cli.mjs --port 58461
```

Pick a port your everyday dashboard is not using. The page's Connect buttons then write into the
throwaway folder. Screenshots for the documents come from the sample run only.

To see waits without connecting anything, copy the made-up 0.3 log into the trial data folder before
you start the server: create `$t\data` (`$t/data`) and copy `test/fixtures/log-0.3.jsonl` to
`events.jsonl` in it. Copy it, never point `CCDASH_DATA` at the fixtures, because the server appends
to its log. The times in the file are fixed in December 2026, so it is not part of today's figure: find
its run under History, and replay it on the Show tab, where `Waits` opens its receipt.
`/api/waits?run=<run id>`, with an id from `/api/runs`, gives the same list.

Anything that arrives in a hook payload can come from anyone who can reach the port. Text is
redacted and bounded before a pattern runs on it (`lib/normalize.mjs`), and a path is checked with
`isAllowedPath` before the file system sees it (`lib/paths.mjs`). `test/security.test.mjs` covers both.
Text from Codex's files goes through the same redaction. The guard on `/api/setup` writes (Host,
Origin, a token made at each start, JSON, size) keeps web pages out, not other programs on the
computer; `test/setup.test.mjs` covers it.

## Packaging

```sh
node scripts/package.mjs host
```

`scripts/package.mjs` with no words builds all six packages. It downloads a fixed Node.js release from
nodejs.org and checks each file against that release's `SHASUMS256.txt` (the list's signature is not
checked). The packages themselves are not signed.

To try a package, unpack it outside the project and run `node scripts/smoke.mjs <unpacked folder>`.

## Releases

Pushing a tag that matches the version in `package.json`, such as `v0.2.0`, builds the packages and
attaches them, with `SHA256SUMS.txt`, to a GitHub release.

The release's notes are that version's entry in `CHANGELOG.md`, written out by
`scripts/release-notes.mjs`, so add the entry before you tag: with no entry the release stops before
anything is published. What was checked on real machines is not in the changelog. Add it to the
release page by hand afterwards.

The GitHub Actions in `.github/workflows/` are pinned to major version tags (such as
`actions/checkout@v7`), not to commit ids.

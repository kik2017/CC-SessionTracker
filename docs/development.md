# Development

For what the program does and how to run it, see the [README](../README.md). The log format, the
rules, the page's API and the contract between the Show tab and a style are in
[SCHEMA.md](../SCHEMA.md). How sessions are linked is in [FINDINGS.md](../FINDINGS.md).

There is no build step and there are no dependencies. Node.js 20 or newer is enough.

## Files

| File | What it does |
|---|---|
| `cli.mjs` | The `cc-dashboard` command |
| `server.mjs` | HTTP server, the log, replay on start, the event stream to the page |
| `lib/normalize.mjs` | Turns a raw hook payload into one small log event; summaries and redaction |
| `lib/tree.mjs` | The rules: linking, status, runs, token roll-ups |
| `lib/sources.mjs` | Reads transcripts for token counts; reads the app's files to confirm links |
| `lib/paths.mjs` | Where the settings, the log and the port come from; which files may be read |
| `lib/hooks.mjs`, `hooks.mjs` | Installs and removes the hooks |
| `hook-forward.mjs` | The `SessionStart` hook: passes its payload to the server and always exits 0 |
| `public/index.html` | The page |
| `public/show.js`, `show-theme.js` | The Show tab: canvas, counters, controls, replay, image and clip export; its colours |
| `public/show-reactor.js`, `show-brain.js`, `show-globe.js` | One file per Show style; each only draws |
| `public/show-hud-frame.js`, `show-hud-logs.js`, `show-hud-charts.js`, `show-hud-solid.js` | Jarvis mode: frame and callout, the two log panels, the instruments, the three 3D charts |
| `scripts/package.mjs` | Builds the portable packages into `dist/` |
| `scripts/smoke.mjs` | Tries an unpacked package from start to finish |
| `test/` | `node --test` |

## Testing

```sh
node --test
```

The tests use throwaway folders and ports the system hands out. When you try `hooks install` or
`hooks remove` by hand, point `CCDASH_SETTINGS` at a copy so your own settings are not touched.

Anything that arrives in a hook payload can come from anyone who can reach the port. Text is
redacted and bounded before a pattern runs on it (`lib/normalize.mjs`), and a path is checked with
`isAllowedPath` before the file system sees it (`lib/paths.mjs`). `test/security.test.mjs` covers both.

## Packaging

```sh
node scripts/package.mjs host
```

`scripts/package.mjs` with no words builds all six packages. It downloads a fixed Node.js release from
nodejs.org and checks each file against that release's `SHASUMS256.txt` (the list's signature is not
checked). The packages themselves are not signed.

To try a package, unpack it outside the project and run `node scripts/smoke.mjs <unpacked folder>`.

## Releases

Pushing a tag that matches the version in `package.json`, such as `v0.1.1`, builds the packages and
attaches them, with `SHA256SUMS.txt`, to a GitHub release.

The GitHub Actions in `.github/workflows/` are pinned to major version tags (such as
`actions/checkout@v7`), not to commit ids.

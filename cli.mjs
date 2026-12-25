#!/usr/bin/env node
// The `cc-dashboard` command: start the server, or manage the hooks.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { hooksInstalled, runHooks } from './lib/hooks.mjs';
import { readPort } from './lib/paths.mjs';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

const USAGE = `cc-dashboard ${version}: a live tree of your Claude Code and Codex sessions, on this computer only

usage: cc-dashboard [start] [--open] [--port N]
       cc-dashboard hooks show | install | remove [--tool claude|codex] [--port N]
       cc-dashboard --help | --version

  start          run the dashboard until you press Ctrl+C (the default)
  --open         open the page in your browser
  --port N       listen on another port (default 58431); give the hooks the same one
  hooks show     print what would be added to your Claude Code settings
  hooks install  back up the settings file, then add the hooks
  hooks remove   back up the settings file, then take the dashboard's hooks out again
  --tool codex   do the same with Codex's hooks.json, for alerts when Codex needs your permission.
                 Codex sessions themselves are read from its files; turn that on in the page's Setup`;

function openBrowser(url) {
  const [command, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(command, args, { stdio: 'ignore', detached: true });
  child.on('error', () => console.log(`Could not open a browser. Open ${url} yourself.`));
  child.unref();
}

function fail(message) {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(1);
}

async function main(argv) {
  if (Number(process.versions.node.split('.')[0]) < 20) fail(`cc-dashboard needs Node 20 or newer, this is ${process.version}.`);
  if (argv[0] === 'hooks') {
    process.exitCode = runHooks(argv.slice(1));
    return;
  }
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        open: { type: 'boolean' }, port: { type: 'string' },
        help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (err) { fail(err.message); }
  const { values, positionals } = parsed;
  if (values.help) return console.log(USAGE);
  if (values.version) return console.log(version);
  if (positionals.length > 1 || (positionals[0] ?? 'start') !== 'start') fail(`Unknown command: ${positionals.join(' ')}`);
  if (values.port !== undefined) {
    if (String(readPort(values.port)) !== values.port) fail(`--port needs a number from 1 to 65535, not "${values.port}".`);
    process.env.CCDASH_PORT = values.port;
  }
  const { ready } = await import('./server.mjs');
  const url = await ready;
  if (!hooksInstalled()) console.log('Claude Code is not connected yet. Connect it in the page, or run: cc-dashboard hooks install (see README.md)');
  if (values.open) openBrowser(url);
}

await main(process.argv.slice(2));

// Tries an unpacked portable package the way a stranger would use it.
//
//   node scripts/smoke.mjs path/to/cc-dashboard-0.1.0-<platform>
//
// The package runs with a throwaway home folder and settings file, a PATH without Node, and a port the
// system hands out, so nothing of yours is read, changed or contacted.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';

const windows = process.platform === 'win32';
const folder = path.resolve(process.argv[2] ?? '');
const launcher = path.join(folder, windows ? 'cc-dashboard.cmd' : 'cc-dashboard');
assert.ok(fs.existsSync(launcher), `no launcher at ${launcher}`);

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cc smoke '));
const settings = path.join(home, 'settings.json');
const system32 = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|claude_config_dir|ccdash_.*)$/i.test(k))),
  PATH: windows ? system32 : '/usr/bin:/bin',
  HOME: home, USERPROFILE: home, CCDASH_SETTINGS: settings, CCDASH_NO_APPFILES: '1',
};
const slashes = p => (windows ? p.replace(/\\/g, '/').toLowerCase() : p);

// A .cmd file is run by cmd.exe, with the whole line quoted once more.
function command(args) {
  if (!windows) return [launcher, args, { env }];
  return [path.join(system32, 'cmd.exe'), ['/d', '/s', '/c', `""${launcher}" ${args.join(' ')}"`], { env, windowsVerbatimArguments: true }];
}
function run(...args) {
  const [file, argv, options] = command(args);
  const result = spawnSync(file, argv, { ...options, encoding: 'utf8', timeout: 30_000 });
  assert.equal(result.status, 0, `${args.join(' ')}: ${result.stdout}${result.stderr}`);
  return result.stdout;
}
const step = text => console.log(`ok  ${text}`);

const found = windows
  ? spawnSync(path.join(system32, 'where.exe'), ['node'], { env, encoding: 'utf8' })
  : spawnSync('/bin/sh', ['-c', 'command -v node'], { env, encoding: 'utf8' });
console.log(`node on the PATH given to the package: ${found.status === 0 ? found.stdout.trim() : 'none'}`);

const probe = createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
probe.close();

let server;
try {
  step(`--version says ${run('--version').trim()}`);
  run('hooks', 'install', '--port', String(port));
  const start = JSON.parse(fs.readFileSync(settings, 'utf8')).hooks.SessionStart[0].hooks[0];
  assert.equal(slashes(start.command), slashes(fs.realpathSync(path.join(folder, 'runtime', windows ? 'node.exe' : 'node'))));
  step(`hooks install writes the package's own Node into the settings file`);

  const [file, argv, options] = command(['start', '--port', String(port)]);
  server = spawn(file, argv, options);
  let output = '';
  await new Promise((resolve, reject) => {
    const limit = setTimeout(() => reject(new Error(`no start: ${output}`)), 30_000);
    const seen = d => {
      output += d;
      if (output.includes('data folder:')) { clearTimeout(limit); resolve(); }
    };
    server.stdout.on('data', seen);
    server.stderr.on('data', seen);
    server.on('exit', () => reject(new Error(`stopped: ${output}`)));
  });
  assert.ok(output.includes(path.join(home, '.cc-dashboard', 'data')), output);
  step(`start listens on 127.0.0.1:${port} and keeps its log in the home folder`);

  const url = `http://127.0.0.1:${port}`;
  const page = await fetch(`${url}/`);
  assert.ok(page.status === 200 && (await page.text()).includes('<script'), 'the page is served');
  step('the page is served');

  // exactly as Claude Code runs a hook with "args": the program directly, no shell
  const hook = spawnSync(start.command, start.args, {
    env, encoding: 'utf8', timeout: 20_000,
    input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 'smoke-1', source: 'startup' }),
  });
  assert.deepEqual([hook.status, hook.stdout, hook.stderr], [0, '', '']);
  await fetch(`${url}/hook`, { method: 'POST', body: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'smoke-1', prompt: 'smoke test' }) });
  await new Promise(resolve => setTimeout(resolve, 300));
  const state = await (await fetch(`${url}/api/state`)).json();
  assert.deepEqual(state.nodes.map(n => [n.id, n.name, n.status]), [['s:smoke-1', 'smoke test', 'working']]);
  step('the SessionStart hook command and an HTTP hook both reach the tree');

  run('hooks', 'remove');
  assert.ok(!fs.existsSync(settings), 'the settings file made by install is gone again');
  step('hooks remove leaves no settings file behind, as before');
} finally {
  if (server && server.exitCode === null) {
    // on Windows the launcher's cmd.exe has Node as a child, which must be stopped too
    if (windows) spawnSync(path.join(system32, 'taskkill.exe'), ['/T', '/F', '/PID', String(server.pid)]);
    else server.kill();
    await once(server, 'close');
  }
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log('the package works');

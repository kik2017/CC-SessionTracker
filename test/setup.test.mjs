// Setup: the stored choices, Codex's hooks file, the forwarder for Codex, and the API that can change files.
// Everything runs on throwaway folders. Port 58455 is used when it is free, else one the system hands out.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer, request } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig, saveConfig } from '../lib/config.mjs';
import {
  CODEX_EVENTS, HTTP_EVENTS, claudeVersion, codexCommand, hooksInstalled, hooksStatus, installHooks, interruptStatus, previewHooks, removeHooks,
} from '../lib/hooks.mjs';
import { setupRoutes } from '../lib/setup.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const forwarder = path.join(root, 'hook-forward.mjs');
const windows = process.platform === 'win32';
const temps = [];
const temp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc setup ')); // the space is on purpose
  temps.push(dir);
  return dir;
};
after(() => temps.forEach(dir => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));

// A home of its own, with every folder and file the program could touch pointed into it.
function sandbox() {
  const home = temp();
  const env = {
    ...process.env, HOME: home, USERPROFILE: home,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CODEX_HOME: path.join(home, '.codex'), CCDASH_DATA: path.join(home, 'data'),
    CCDASH_SETTINGS: path.join(home, 'settings.json'), CCDASH_CODEX_HOOKS: path.join(home, 'hooks.json'),
  };
  delete env.CCDASH_PORT;
  return { home, env, settings: env.CCDASH_SETTINGS, file: env.CCDASH_CODEX_HOOKS };
}
const run = (env, ...args) => spawnSync(process.execPath, [path.join(root, 'hooks.mjs'), ...args], { env, encoding: 'utf8', timeout: 20_000 });
function hooks(env, ...args) {
  const result = run(env, ...args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, value) => fs.writeFileSync(file, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`);
const backups = file => fs.readdirSync(path.dirname(file)).filter(n => n.startsWith(`${path.basename(file)}.bak-ccdash-`));
const ours = file => Object.entries(read(file).hooks ?? {})
  .flatMap(([event, groups]) => groups.flatMap(g => g.hooks).filter(h => h.command.includes('--app codex')).map(() => event));
const say = { type: 'command', command: 'say done' };

async function listen(handler) {
  const server = createServer(handler);
  for (const port of [58455, 0]) {
    server.listen(port, '127.0.0.1');
    try { await once(server, 'listening'); break; } catch (err) { if (err.code !== 'EADDRINUSE' || !port) throw err; }
  }
  return { server, port: server.address().port, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}

// ---- config.json ----

test('the choices are stored and read back, and unknown keys are dropped', () => {
  const dir = path.join(temp(), 'not there yet');
  assert.deepEqual(loadConfig(dir), { codex: false, onboarded: false });
  saveConfig(dir, { codex: true, onboarded: false, other: 'x' });
  assert.deepEqual(read(path.join(dir, 'config.json')), { codex: true, onboarded: false });
  assert.deepEqual(loadConfig(dir), { codex: true, onboarded: false });
  saveConfig(dir, { codex: false, onboarded: true });
  assert.deepEqual(loadConfig(dir), { codex: false, onboarded: true });
  assert.deepEqual(fs.readdirSync(dir), ['config.json'], 'nothing half-written is left beside it');
  if (!windows) assert.equal(fs.statSync(path.join(dir, 'config.json')).mode & 0o777, 0o600);
});

test('a broken config file gives the defaults', () => {
  const dir = temp();
  for (const text of ['', '{ "codex": tr', '[]', 'null', '7', '{"codex":"yes","onboarded":1}']) {
    write(path.join(dir, 'config.json'), text);
    assert.deepEqual(loadConfig(dir), { codex: false, onboarded: false }, text);
  }
});

// ---- Codex's hooks file ----

test('codex: install creates the file with one background entry per event, and says that Codex asks for trust', () => {
  const { env, file, settings } = sandbox();
  const shown = hooks(env, 'show', '--tool', 'codex');
  assert.ok(!fs.existsSync(file), 'show changes nothing');
  assert.match(shown, /trust/);
  assert.match(hooks(env, 'install', '--tool', 'codex'), /trust them once: type \/hooks/);
  assert.deepEqual(Object.keys(read(file)), ['hooks'], 'Codex refuses a file with other keys at the top');
  assert.deepEqual(Object.keys(read(file).hooks), CODEX_EVENTS);
  for (const groups of Object.values(read(file).hooks)) {
    assert.deepEqual(groups, [{ hooks: [{ type: 'command', command: codexCommand(58431, forwarder), async: true, timeout: 5 }] }]);
  }
  assert.ok(!fs.existsSync(settings), 'the Claude Code settings are not touched');
  hooks(env, 'remove', '--tool=codex');
  assert.ok(!fs.existsSync(file), 'a file the installer made is taken away again');
});

test('codex: installing twice changes nothing, and remove gives the file back byte for byte', () => {
  const { env, file } = sandbox();
  const original = JSON.stringify({ description: 'mine', hooks: { Stop: [{ hooks: [say] }], PreToolUse: [{ matcher: 'Bash', hooks: [say] }] } }, null, 4);
  write(file, original);
  assert.match(hooks(env, 'install', '--tool', 'codex'), /Backup of the previous file: /);
  assert.deepEqual(backups(file).map(n => fs.readFileSync(path.join(path.dirname(file), n), 'utf8')), [original]);
  const installed = read(file);
  assert.deepEqual(installed.hooks.Stop[0], { hooks: [say] });
  assert.deepEqual(installed.hooks.PreToolUse, [{ matcher: 'Bash', hooks: [say] }]);
  assert.equal(installed.description, 'mine');
  assert.match(hooks(env, 'install', '--tool', 'codex'), /Nothing changed/);
  assert.deepEqual(ours(file).sort(), [...CODEX_EVENTS].sort());
  assert.equal(backups(file).length, 1);
  hooks(env, 'remove', '--tool', 'codex');
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.match(hooks(env, 'remove', '--tool', 'codex'), /Nothing changed/);
});

test('codex: other hooks keep their place in the file, which is how Codex remembers that they are trusted', () => {
  const { env, file } = sandbox();
  hooks(env, 'install', '--tool', 'codex');
  const added = read(file);
  added.hooks.Stop.push({ hooks: [say] });
  write(file, added);
  hooks(env, 'install', '--tool', 'codex', '--port', '58455'); // ours changes, where it stands
  assert.match(read(file).hooks.Stop[0].hooks[0].command, /--port 58455$/);
  assert.deepEqual(read(file).hooks.Stop[1], { hooks: [say] });
  hooks(env, 'remove', '--tool', 'codex');
  assert.deepEqual(read(file), { hooks: { Stop: [{ hooks: [] }, { hooks: [say] }] } });
});

test('codex: an install from an older folder is replaced, and another tool with the same script name is not', () => {
  const { env, file } = sandbox();
  const old = { type: 'command', command: "'/usr/bin/node' '/home/you/cc-dashboard-0.2.0-linux-x64/app/hook-forward.mjs' --app codex" };
  const plain = { type: 'command', command: 'node C:\\tools\\cc-dashboard\\hook-forward.mjs --app codex' };
  const theirs = { type: 'command', command: 'node "/opt/othertool/hook-forward.mjs"' };
  write(file, { hooks: { Stop: [{ hooks: [old] }, { hooks: [theirs] }], ...(windows ? { SessionStart: [{ hooks: [plain] }] } : {}) } });
  hooks(env, 'install', '--tool', 'codex');
  assert.deepEqual(read(file).hooks.Stop.map(g => g.hooks), [[{ type: 'command', command: codexCommand(58431, forwarder), async: true, timeout: 5 }], [theirs]]);
  assert.deepEqual(ours(file).sort(), [...CODEX_EVENTS].sort());
  hooks(env, 'remove', '--tool', 'codex');
  assert.deepEqual(read(file).hooks, { Stop: [{ hooks: [] }, { hooks: [theirs] }] });
});

test('codex: a file that is not what Codex expects is refused and left alone', () => {
  const { home, env, file } = sandbox();
  for (const [text, reason] of [['{ "hooks": ', /not valid JSON/], ['[]', /JSON object/], ['{"hooks":[]}', /not an object/], ['{"hooks":{"Stop":{}}}', /not a list/]]) {
    write(file, text);
    for (const mode of ['install', 'remove']) {
      const result = run(env, mode, '--tool', 'codex');
      assert.equal(result.status, 1, text);
      assert.match(result.stderr, reason);
      assert.match(result.stderr, /Your hooks file was not changed/);
      assert.equal(fs.readFileSync(file, 'utf8'), text);
    }
    assert.deepEqual(hooksStatus('codex', { env }), { hooks: 'missing', missing: CODEX_EVENTS });
  }
  assert.deepEqual(fs.readdirSync(home), ['hooks.json'], 'no backup, no half-written file');
});

test('codex: a key that makes Codex ignore the whole file is pointed out', () => {
  const { env, file } = sandbox();
  write(file, { $schema: 'x', hooks: {} });
  assert.match(hooks(env, 'install', '--tool', 'codex'), /also has: \$schema/);
});

test('codex: CODEX_HOME says where the file is', () => {
  const { env } = sandbox();
  delete env.CCDASH_CODEX_HOOKS;
  hooks(env, 'install', '--tool', 'codex');
  assert.deepEqual(ours(path.join(env.CODEX_HOME, 'hooks.json')), CODEX_EVENTS);
});

test('codex: quoting of the command line on each system', () => {
  assert.equal(codexCommand(58431, "/home/o'neil/x/hook-forward.mjs", '/usr/bin/node', 'linux'),
    "'/usr/bin/node' '/home/o'\\''neil/x/hook-forward.mjs' --app codex");
  assert.equal(codexCommand(50123, 'D:/a b/hook-forward.mjs', 'C:\\Program Files\\nodejs\\node.exe', 'win32'),
    'cmd.exe /d /c call "C:\\Program Files\\nodejs\\node.exe" "D:\\a b\\hook-forward.mjs" --app codex --port 50123');
  assert.throws(() => codexCommand(58431, 'D:/100%/hook-forward.mjs', 'C:\\node.exe', 'win32'), /special character/);
  assert.throws(() => codexCommand(58431, 'D:/R&D/hook-forward.mjs', 'C:\\node.exe', 'win32'), /special character/);
  assert.match(codexCommand(58431, 'D:/R & D/hook-forward.mjs', 'C:\\node.exe', 'win32'), /R & D/);
});

test('the Claude Code installer is the default and leaves Codex alone', () => {
  const [plain, named] = [sandbox(), sandbox()];
  const same = (text, box) => text.replaceAll(box.home, '').replace(/\d{8}T\d{6}/g, '');
  for (const mode of ['show', 'install', 'install', 'remove']) {
    assert.equal(same(hooks(plain.env, mode), plain), same(hooks(named.env, mode, '--tool', 'claude'), named));
    assert.equal(fs.existsSync(plain.settings), fs.existsSync(named.settings));
    if (fs.existsSync(plain.settings)) assert.deepEqual(read(plain.settings), read(named.settings));
  }
  assert.ok(!fs.existsSync(plain.file) && !fs.existsSync(named.file));
});

test('a wrong --tool or --port changes nothing', () => {
  const { home, env } = sandbox();
  for (const args of [['--tool', 'other'], ['--tool'], ['--tool', 'codex', '--port', 'x'], ['--tool', 'codex', '--tool', 'claude'], ['codex']]) {
    const result = run(env, 'install', ...args);
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, /usage:/);
  }
  assert.deepEqual(fs.readdirSync(home), []);
});

test('the status says which events really reach a dashboard on this port', () => {
  const { env, file, settings } = sandbox();
  const status = (tool, port) => hooksStatus(tool, { env, port });
  assert.deepEqual(status('claude', 58455), { hooks: 'missing', missing: ['SessionStart', ...HTTP_EVENTS] });
  for (const [tool, where] of [['claude', settings], ['codex', file]]) {
    installHooks(tool, { env, port: 58455 });
    assert.deepEqual(status(tool, 58455), { hooks: 'installed', missing: [] });
    assert.equal(status(tool, 58431).hooks, 'missing', 'those report to another port');
    const edited = read(where);
    delete edited.hooks.Stop;
    write(where, edited);
    assert.deepEqual(status(tool, 58455), { hooks: 'partial', missing: ['Stop'] });
    assert.deepEqual(installHooks(tool, { env, port: 58455 }).added, ['Stop']);
    removeHooks(tool, { env, port: 58455 });
    assert.equal(status(tool, 58455).hooks, 'missing');
  }
  const gone = codexCommand(58431, path.join(temp(), 'cc-dashboard', 'hook-forward.mjs'));
  write(file, { hooks: { Stop: [{ hooks: [{ type: 'command', command: gone }] }] } });
  assert.equal(status('codex', 58431).hooks, 'missing', 'the script it runs is no longer there');
});

test('the preview is what show prints, with the file and where its backup goes', () => {
  const { env, file } = sandbox();
  const before = previewHooks('codex', { env });
  assert.deepEqual([before.file, before.exists, before.backup], [file, false, null]);
  assert.equal(hooks(env, 'show', '--tool', 'codex').trimEnd(), before.text);
  write(file, {});
  const now = previewHooks('codex', { env });
  assert.equal(now.exists, true);
  assert.ok(now.backup.startsWith(`${file}.bak-ccdash-`));
  assert.ok(!fs.existsSync(now.backup));
});

// ---- when a file cannot be changed ----

// An error as node:fs gives it, and a way to make one of its functions fail with it.
const fsError = (code, syscall, file) => Object.assign(new Error(`${code}: made to fail, ${syscall} '${file}'`), { code, syscall, path: file });
const contents = dir => Object.fromEntries(fs.readdirSync(dir).sort().map(n => [n, fs.readFileSync(path.join(dir, n), 'utf8')]));
const notRoot = { skip: process.getuid?.() === 0 && 'root may write anything' };

// Every state a change can start from: [what is in the folder, what to do]
function* changes(tool) {
  for (const [name, action, prepare] of [
    ['install', installHooks, () => {}],
    ['install over an older backup', installHooks, box => { installHooks(tool, box); removeHooks(tool, box); }],
    ['remove', removeHooks, box => installHooks(tool, box)],
    ['remove from a file the installer made', removeHooks, box => { fs.rmSync(box.where); installHooks(tool, box); }],
  ]) {
    const box = sandbox();
    box.where = tool === 'codex' ? box.file : box.settings;
    write(box.where, { hooks: { Stop: [{ hooks: [say] }] } });
    prepare(box);
    yield { name, box, change: () => action(tool, { env: box.env }) };
  }
}

for (const tool of ['claude', 'codex']) {
  test(`${tool}: a read-only file is refused in plain words, and no backup is left`, notRoot, () => {
    for (const { name, box, change } of changes(tool)) {
      const before = contents(box.home);
      fs.chmodSync(box.where, 0o444);
      assert.throws(change, err => err.message.includes(`not allowed to change ${box.where}`) && /read-only or protected.*\((EPERM|EACCES)\)$/.test(err.message), name);
      const result = run(box.env, name.split(' ')[0], '--tool', tool);
      fs.chmodSync(box.where, 0o644);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /^You are not allowed to change .*\nYour (settings|hooks) file was not changed\.\n$/);
      assert.deepEqual(contents(box.home), before, name);
    }
  });

  test(`${tool}: a change that fails half way leaves no new backup, and keeps the older ones`, t => {
    t.mock.method(Atomics, 'wait', () => 'timed-out'); // no need to wait for a lock that will not go away
    for (const { name, box, change } of changes(tool)) {
      const before = contents(box.home);
      const deletes = name.endsWith('made');
      const cases = [
        [deletes ? 'unlinkSync' : 'renameSync', 'EBUSY', 'rename', /^Another program is using .*\(EBUSY\)$/],
        [deletes ? 'unlinkSync' : 'renameSync', 'EPERM', 'rename', windows ? /^Another program is using .*\(EPERM\)$/ : /^You are not allowed to change .*\(EPERM\)$/],
        [deletes ? 'copyFileSync' : 'fsyncSync', 'ENOSPC', 'write', /^The disk is full, .*\(ENOSPC\)$/],
        [deletes ? 'unlinkSync' : 'renameSync', 'EIO', 'rename', /^EIO: made to fail/],
      ];
      for (const [fn, code, syscall, message] of cases) {
        const broken = t.mock.method(fs, fn, () => { throw fsError(code, syscall, box.where); });
        assert.throws(change, err => message.test(err.message) && err.message.includes(box.where) && err.code === code, `${name}: ${code}`);
        assert.ok(broken.mock.callCount() > 0, `${name}: ${fn} was reached`);
        broken.mock.restore();
        assert.deepEqual(contents(box.home), before, `${name}: ${code}`);
      }
      assert.equal(change().changed, true, 'and it works once nothing is in the way');
    }
  });

  test(`${tool}: a folder that cannot be made is named`, () => {
    const box = sandbox();
    const inTheWay = path.join(box.home, 'a file');
    write(inTheWay, 'x');
    const file = path.join(inTheWay, 'below', 'x.json');
    const env = { ...box.env, [tool === 'codex' ? 'CCDASH_CODEX_HOOKS' : 'CCDASH_SETTINGS']: file };
    assert.throws(() => installHooks(tool, { env }), err => err.message.includes(file) && /the folder .* does not exist and could not be made.*\((ENOENT|ENOTDIR|EEXIST)\)$/.test(err.message));
  });
}

test('the choices: a file that cannot be written says so in plain words', notRoot, () => {
  const dir = temp();
  const file = path.join(dir, 'config.json');
  saveConfig(dir, { codex: true });
  fs.chmodSync(file, 0o444);
  assert.throws(() => saveConfig(dir, {}), err => err.message.includes(`not allowed to change ${file}`));
  fs.chmodSync(file, 0o644);
  assert.deepEqual(loadConfig(dir), { codex: true, onboarded: false });
});

// ---- the forwarder ----

async function forward(command, args, options, input) {
  const child = spawn(command, args, { ...options, windowsHide: true });
  let output = '';
  child.stdout.on('data', d => { output += d; });
  child.stderr.on('data', d => { output += d; });
  child.stdin.on('error', () => {});
  if (input !== undefined) child.stdin.end(input);
  const start = performance.now();
  const [code] = await once(child, 'close');
  return { code, output, ms: performance.now() - start };
}

test('--app codex marks the payload, and nothing goes wrong when nobody listens', async t => {
  const got = [];
  const { port, close } = await listen((req, res) => {
    let body = '';
    req.on('data', d => { body += d; }).on('end', () => { got.push([req.method, req.url, body]); res.end(); });
  });
  t.after(close);
  const args = [forwarder, '--app', 'codex', '--port', String(port)];
  const payload = { hook_event_name: 'PermissionRequest', session_id: 'é', _app: 'claude' };
  const quiet = async (input, limit) => {
    const { code, output, ms } = await forward(process.execPath, args, {}, input);
    assert.deepEqual({ code, output }, { code: 0, output: '' });
    assert.ok(ms < limit, `took ${ms.toFixed(0)} ms`);
  };
  await quiet(JSON.stringify(payload), 5000);
  assert.deepEqual([got[0][0], got[0][1]], ['POST', '/hook']);
  assert.deepEqual(JSON.parse(got[0][2]), { ...payload, _app: 'codex' });
  await quiet('not json', 5000);
  await quiet('', 5000);
  assert.equal(got.length, 1, 'what is not JSON is not sent');
  await close();
  await quiet(JSON.stringify(payload), 5000);
});

test('the forwarder gives up on a dashboard that never answers, and on a payload that never ends', async t => {
  const { port, close } = await listen(() => {});
  t.after(close);
  for (const input of ['{}', undefined]) {
    const { code, output, ms } = await forward(process.execPath, [forwarder, '--app', 'codex', '--port', String(port)], {}, input);
    assert.deepEqual({ code, output }, { code: 0, output: '' });
    assert.ok(ms < 4000, `took ${ms.toFixed(0)} ms`); // 2 s, and room for a busy computer
  }
});

// The shells Codex hands a hook's command line to, and how (codex-rs/hooks/src/engine/command_runner.rs).
const shells = windows ? {
  PowerShell: command => ['powershell.exe', ['-NoProfile', '-Command', `${command}\nif ($?) { exit 0 }\nif ($LASTEXITCODE) { exit $LASTEXITCODE }\nexit 1`], {}],
  cmd: command => ['cmd.exe', ['/C', `"${command}"`], { windowsVerbatimArguments: true }],
} : { sh: command => ['/bin/sh', ['-c', command], {}] };
for (const [name, start] of Object.entries(shells)) {
  test(`the command line written for Codex works in ${name}`, async t => {
    const got = [];
    const { port, close } = await listen((req, res) => { req.on('data', d => got.push(JSON.parse(d))).on('end', () => res.end()); });
    t.after(close);
    const copy = path.join(temp(), 'hook-forward.mjs'); // in a folder with a space
    fs.copyFileSync(forwarder, copy);
    for (const script of [forwarder, copy]) {
      const [program, args, options] = start(codexCommand(port, script));
      const { code, output } = await forward(program, args, options, '{"hook_event_name":"Stop"}');
      assert.deepEqual({ code, output }, { code: 0, output: '' });
      assert.deepEqual(got.pop(), { hook_event_name: 'Stop', _app: 'codex' });
    }
  });
}

// ---- the first-run API ----

const TOKEN = 'ab'.repeat(32);

async function api(t, nodes = []) {
  const box = sandbox();
  const ctx = {
    version: '9.9.9', token: TOKEN, env: box.env, dataDir: box.env.CCDASH_DATA,
    config: { codex: false, onboarded: false },
    setConfig(patch) { ctx.config = saveConfig(ctx.dataDir, { ...ctx.config, ...patch }); },
    codex: { enabled: () => ctx.config.codex },
    state: { nodes: new Map(nodes.map(n => [n.id, n])) },
  };
  const { port, close } = await listen(async (req, res) => {
    if (!await setupRoutes(req, res, ctx)) res.writeHead(418).end('not mine');
  });
  ctx.port = port;
  t.after(close);
  // node:http rather than fetch, which will not send a Host or Origin of our choosing
  const call = (method, url, headers = {}, body) => new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: url, method, headers, agent: false }, res => {
      let text = '';
      res.on('data', d => { text += d; }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, text, body: text.startsWith('{') ? JSON.parse(text) : null }));
    });
    req.on('error', reject);
    req.end(body);
  });
  const good = { Origin: `http://127.0.0.1:${port}`, 'X-CCDash-Token': TOKEN, 'Content-Type': 'application/json' };
  const post = (url, body, change = {}) => call('POST', url, Object.fromEntries(Object.entries({ ...good, ...change }).filter(([, v]) => v !== undefined)),
    typeof body === 'string' ? body : JSON.stringify(body));
  return { ...box, ctx, port, call, post };
}

test('GET /api/setup describes both tools', async t => {
  const { env, ctx, call } = await api(t);
  const fresh = (await call('GET', '/api/setup')).body;
  assert.deepEqual([fresh.version, fresh.firstRun, fresh.token, fresh.onboarded, fresh.sample], ['9.9.9', true, TOKEN, false, true]);
  assert.deepEqual(fresh.codex, {
    found: false, folder: env.CODEX_HOME, hooks: 'missing', missing: CODEX_EVENTS, reading: false, sessions: 0, lastEventAt: null, surfaces: [],
    heard: { hook: null, files: null, ask: null },
  });
  assert.deepEqual([fresh.claude.heard, fresh.claude.version, fresh.claude.interrupt], [{ hook: null }, null, 'unknown']);
  assert.ok(!('reading' in fresh.claude));

  fs.mkdirSync(env.CODEX_HOME);
  ctx.config = { codex: true, onboarded: false };
  for (const n of [
    { id: 's:1', kind: 'session', lastEventAt: 10 }, // from before there was an app or a surface
    { id: 's:2', kind: 'session', app: 'claude', surface: 'desktop', lastEventAt: 30 },
    { id: 'a:1', kind: 'subagent', app: 'claude', surface: 'desktop', lastEventAt: 40 },
    { id: 'p:1', kind: 'session', app: 'claude', surface: '', lastEventAt: 90 },
    { id: 's:3', kind: 'session', app: 'codex', surface: 'cli', lastEventAt: 20 },
  ]) ctx.state.nodes.set(n.id, n);
  const now = (await call('GET', '/api/setup')).body;
  assert.equal(now.firstRun, false);
  assert.deepEqual([now.claude.sessions, now.claude.lastEventAt, now.claude.surfaces], [2, 40, ['desktop']]);
  assert.deepEqual([now.codex.found, now.codex.reading, now.codex.sessions, now.codex.lastEventAt, now.codex.surfaces], [true, true, 1, 20, ['cli']]);
});

test('no answer can be read by another origin, and a wrong Host gets nothing', async t => {
  const { port, call, post } = await api(t);
  const foreign = { Origin: 'http://evil.test' };
  const answers = [
    await call('GET', '/api/setup', foreign), await call('GET', '/api/setup/preview?tool=codex', foreign),
    await call('OPTIONS', '/api/setup/hooks', { ...foreign, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-ccdash-token' }),
    await post('/api/setup/hooks', { tool: 'codex', action: 'install' }, foreign),
  ];
  for (const { headers } of answers) assert.deepEqual(Object.keys(headers).filter(h => h.startsWith('access-control')), []);
  assert.deepEqual(answers.map(a => a.status), [200, 200, 405, 403]);
  for (const host of ['evil.test', `evil.test:${port}`, '127.0.0.1', `127.0.0.1:${port}.evil.test`]) {
    const { status, text } = await call('GET', '/api/setup', { Host: host });
    assert.equal(status, 403, host);
    assert.ok(!text.includes(TOKEN));
  }
});

test('the preview is read-only and takes a tool from the list only', async t => {
  const { home, file, call } = await api(t);
  const { status, body } = await call('GET', '/api/setup/preview?tool=codex');
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(body), ['file', 'exists', 'backup', 'text']);
  assert.equal(body.file, file);
  for (const query of ['', '?tool=', '?tool=other', '?tool=constructor', '?tool=..%2Fx']) {
    assert.equal((await call('GET', `/api/setup/preview${query}`)).status, 400, query);
  }
  assert.deepEqual(fs.readdirSync(home), []);
  write(file, '{ "hooks');
  assert.equal((await call('GET', '/api/setup/preview?tool=codex')).status, 409);
});

test('a write is refused unless it comes from the page itself', async t => {
  const { home, port, call, post, ctx } = await api(t);
  const install = { tool: 'codex', action: 'install' };
  const config = { codex: true };
  const refused = {
    'another host': { Host: `evil.test:${port}` },
    'a host without the port': { Host: '127.0.0.1' },
    'no origin': { Origin: undefined },
    'a foreign origin': { Origin: 'http://evil.test' },
    'a null origin': { Origin: 'null' },
    'another local port': { Origin: 'http://127.0.0.1:3000' },
    'https': { Origin: `https://127.0.0.1:${port}` },
    'an origin that only starts right': { Origin: `http://127.0.0.1:${port}.evil.test` },
    'no token': { 'X-CCDash-Token': undefined },
    'an empty token': { 'X-CCDash-Token': '' },
    'a wrong token': { 'X-CCDash-Token': 'cd'.repeat(32) },
    'a token of another length': { 'X-CCDash-Token': `${TOKEN}0` },
    'no content type': { 'Content-Type': undefined },
    'a form': { 'Content-Type': 'application/x-www-form-urlencoded' },
    'plain text': { 'Content-Type': 'text/plain' },
    'a type that only starts right': { 'Content-Type': 'application/jsonp' },
  };
  for (const [url, body] of [['/api/setup/hooks', install], ['/api/setup/config', config]]) {
    for (const [name, change] of Object.entries(refused)) assert.equal((await post(url, body, change)).status, 403, `${url}: ${name}`);
    const long = JSON.stringify({ ...body, pad: 'x'.repeat(4096) });
    assert.equal((await post(url, long)).status, 403, 'too long, and says so');
    assert.equal((await post(url, long, { 'Transfer-Encoding': 'chunked' })).status, 403, 'too long, without saying so');
    for (const method of ['GET', 'PUT', 'DELETE']) assert.equal((await call(method, url)).status, 405, method);
    for (const text of ['', 'x', 'null', '[]', '"x"']) assert.equal((await post(url, text)).status, 400, `body: ${text}`);
  }
  for (const body of [
    { action: 'install' }, { ...install, tool: 'other' }, { ...install, tool: 'constructor' }, { ...install, tool: ['codex'] },
    { tool: 'codex' }, { ...install, action: 'show' }, { ...install, action: 'constructor' }, { ...install, action: ['install'] },
  ]) assert.equal((await post('/api/setup/hooks', body)).status, 400, JSON.stringify(body));
  for (const body of [{}, { codex: 'yes' }, { codex: true, onboarded: 1 }, { other: true }]) {
    assert.equal((await post('/api/setup/config', body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual(fs.readdirSync(home), [], 'nothing was written');
  assert.deepEqual(ctx.config, { codex: false, onboarded: false });

  // a server without a token accepts nothing
  ctx.token = '';
  assert.equal((await post('/api/setup/hooks', install, { 'X-CCDash-Token': '' })).status, 403);
});

test('the page can connect and disconnect each tool, and only in the files the installer knows', async t => {
  const { home, port, env, settings, file, post, call } = await api(t);
  write(settings, { model: 'x' });
  const elsewhere = path.join(home, 'elsewhere.json');
  for (const [tool, where, events] of [['claude', settings, ['SessionStart', ...HTTP_EVENTS]], ['codex', file, CODEX_EVENTS]]) {
    const { status, body } = await post('/api/setup/hooks', { tool, action: 'install', file: elsewhere, command: 'calc', port: 1 }, { Origin: `http://localhost:${port}`, 'Content-Type': 'application/json; charset=utf-8' });
    assert.equal(status, 200);
    assert.deepEqual([body.ok, body.file, body.added], [true, where, events]);
    assert.equal(body.backup === null, tool === 'codex', 'a backup of the file that was there');
    assert.equal(/trust/.test(body.note), tool === 'codex');
    assert.deepEqual(hooksStatus(tool, { env, port }).hooks, 'installed', 'aimed at the port this dashboard is on');
    assert.equal((await call('GET', '/api/setup')).body[tool].hooks, 'installed');
    assert.deepEqual((await post('/api/setup/hooks', { tool, action: 'install' })).body.added, []);
    const removed = (await post('/api/setup/hooks', { tool, action: 'remove' })).body;
    assert.deepEqual([removed.ok, removed.file, removed.added], [true, where, []]);
  }
  assert.ok(!fs.existsSync(elsewhere));
  assert.deepEqual(read(settings), { model: 'x' });

  write(file, '{ "hooks');
  const broken = await post('/api/setup/hooks', { tool: 'codex', action: 'install' });
  assert.equal(broken.status, 409);
  assert.match(broken.body.error, /not valid JSON/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ "hooks');
});

test('the page is told in plain words that a file is read-only, and nothing is left behind', notRoot, async t => {
  const { home, settings, file, post } = await api(t);
  for (const [tool, where] of [['claude', settings], ['codex', file]]) {
    write(where, { hooks: {} });
    const before = contents(home);
    fs.chmodSync(where, 0o444);
    const { status, body } = await post('/api/setup/hooks', { tool, action: 'install' });
    fs.chmodSync(where, 0o644);
    assert.equal(status, 409);
    assert.deepEqual(Object.keys(body), ['ok', 'error']);
    assert.ok(body.error.startsWith(`You are not allowed to change ${where}`), body.error);
    assert.deepEqual(contents(home), before);
  }
});

test('the page can store its choices', async t => {
  const { ctx, post, call } = await api(t);
  assert.deepEqual((await post('/api/setup/config', { codex: true })).body, { ok: true, config: { codex: true, onboarded: false } });
  assert.deepEqual((await post('/api/setup/config', { onboarded: true, other: 1 })).body, { ok: true, config: { codex: true, onboarded: true } });
  assert.deepEqual(loadConfig(ctx.dataDir), { codex: true, onboarded: true });
  const { body } = await call('GET', '/api/setup');
  assert.deepEqual([body.onboarded, body.firstRun, body.codex.reading], [true, false, true]);
});

test('other paths are left to the server', async t => {
  const { call } = await api(t);
  assert.equal((await call('GET', '/api/setups')).status, 418);
  assert.equal((await call('GET', '/api/state')).status, 418);
  assert.equal((await call('GET', '/api/setup/other')).status, 404);
});

// ---- which Claude Code is in use ----

const DAY = 24 * 60 * 60 * 1000;

// A made-up session file of Claude Code, `days` old.
function transcript(env, lines, { project = 'C--made-up-project', name = 'made-up-session', days = 0 } = {}) {
  const file = path.join(env.CLAUDE_CONFIG_DIR, 'projects', project, `${name}.jsonl`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  write(file, `${lines.map(l => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n')}\n`);
  const when = new Date(Date.now() - days * DAY);
  fs.utimesSync(file, when, when);
  return file;
}
const used = (env, version, options) => transcript(env, [{ type: 'user', version }], options);
const version = (env, options) => claudeVersion(env, { fresh: true, ...options });

test('the version is the lowest one in recent use, compared part by part as numbers', () => {
  const { env } = sandbox();
  assert.equal(version(env), null, 'no folder at all');
  fs.mkdirSync(path.join(env.CLAUDE_CONFIG_DIR, 'projects', 'empty'), { recursive: true });
  assert.equal(version(env), null, 'no files');
  used(env, '2.2.0', { name: 'a' });
  used(env, '2.1.1000', { name: 'b', project: 'another-project' });
  assert.equal(version(env), '2.1.1000');
  used(env, '2.1.335', { name: 'c' });
  assert.equal(version(env), '2.1.335');
  used(env, '2.1.10', { name: 'd' });
  used(env, '2.1.9', { name: 'e' });
  assert.equal(version(env), '2.1.9');
  transcript(env, [{ version: '1.0.0' }, { version: '3.0.0' }], { name: 'e' });
  assert.equal(version(env), '2.1.10', 'the last line of a file speaks for it');
});

test('only a top-level version of a recent session file counts', () => {
  const { env } = sandbox();
  const projects = path.join(env.CLAUDE_CONFIG_DIR, 'projects');
  transcript(env, [
    { type: 'user', version: '2.1.400' },
    { message: { version: '1.0.0' } },
    { toolUseResult: '{"version":"1.0.1"}' },
    { version: '2.1' }, { version: '2.1.0-beta.1' }, { version: 'v2.0.0' }, { version: 1 },
    [{ version: '1.0.2' }], '"version"', 'null', 'not JSON "version":"1.0.3"',
    '{"type":"assistant","version":"1.0.4"', // half written
  ]);
  assert.equal(version(env), '2.1.400');

  used(env, '1.0.0', { name: 'last-week', days: 8 });
  assert.equal(version(env), '2.1.400', 'older than 7 days');
  used(env, '2.1.399', { name: 'this-week', days: 6 });
  assert.equal(version(env), '2.1.399');

  // agents' transcripts lie deeper, and other files are not session files
  used(env, '1.1.0', { project: path.join('C--made-up-project', 'sid', 'subagents'), name: 'agent-a1' });
  write(path.join(projects, 'loose.jsonl'), '{"version":"1.2.0"}\n');
  write(path.join(projects, 'C--made-up-project', 'notes.json'), '{"version":"1.3.0"}\n');
  fs.mkdirSync(path.join(projects, 'C--made-up-project', 'folder.jsonl'));
  assert.equal(version(env), '2.1.399');
});

test('only the last 256 KB of a file are read, and a line cut by that is passed over', () => {
  const { env } = sandbox();
  const big = 'x'.repeat(300 * 1024);
  transcript(env, [{ version: '1.0.0' }, { pad: big }]);
  assert.equal(version(env), null, 'the huge last line has no version, and what is before it is out of reach');
  transcript(env, [{ pad: big, version: '1.0.1' }]);
  assert.equal(version(env), null, 'the line that was cut is not read');
  transcript(env, [{ pad: big }, { version: '2.1.340' }, { pad: 'x'.repeat(200 * 1024), version: '2.1.338' }]);
  assert.equal(version(env), '2.1.338', 'a long line that fits is read whole');
  transcript(env, [{ pad: big }, { version: '2.1.341' }]);
  assert.equal(version(env), '2.1.341');
});

test('only the 30 newest files are read', () => {
  const { env } = sandbox();
  for (let i = 0; i < 29; i++) used(env, '2.1.400', { name: `new-${i}`, days: 1 });
  used(env, '2.1.300', { name: 'thirtieth', days: 2 });
  used(env, '1.0.0', { name: 'thirty-first', days: 3 });
  assert.equal(version(env), '2.1.300');
});

test('no more than 5,000 files are looked at', t => {
  const { env } = sandbox();
  const entry = (name, folder) => ({ name, isDirectory: () => folder, isSymbolicLink: () => false });
  const projects = path.join(env.CLAUDE_CONFIG_DIR, 'projects');
  const list = t.mock.method(fs, 'readdirSync', dir => (dir === projects
    ? ['p1', 'p2', 'p3'].map(n => entry(n, true))
    : Array.from({ length: 3000 }, (_, i) => entry(`s${i}.jsonl`, false))));
  const stat = t.mock.method(fs, 'statSync', () => ({ isFile: () => false }));
  assert.equal(version(env), null);
  assert.equal(stat.mock.callCount(), 5000);
  assert.equal(list.mock.callCount(), 3, 'the third folder is listed, and no file of it is looked at');
});

test('a folder or file that cannot be read says nothing, and nothing is thrown', t => {
  const { env } = sandbox();
  const locked = path.dirname(used(env, '1.0.0', { project: 'locked' }));
  used(env, '2.1.400', { project: 'open' });
  const list = fs.readdirSync;
  const open = fs.openSync;
  const denied = () => { throw Object.assign(new Error('made to fail'), { code: 'EACCES' }); };
  const folders = t.mock.method(fs, 'readdirSync', (dir, ...rest) => (dir === locked ? denied() : list(dir, ...rest)));
  assert.equal(version(env), '2.1.400');
  folders.mock.restore();
  const files = t.mock.method(fs, 'openSync', (file, ...rest) => (String(file).startsWith(locked) ? denied() : open(file, ...rest)));
  assert.equal(version(env), '2.1.400');
  files.mock.restore();
  const blocked = sandbox();
  fs.mkdirSync(blocked.env.CLAUDE_CONFIG_DIR);
  write(path.join(blocked.env.CLAUDE_CONFIG_DIR, 'projects'), 'a file where the folder should be');
  assert.equal(version(blocked.env), null);
  assert.equal(claudeVersion({ CLAUDE_CONFIG_DIR: 7 }), null);
});

test('the version is kept for a minute', () => {
  const { env } = sandbox();
  const now = Date.now();
  used(env, '2.1.400', { name: 'a' });
  assert.equal(claudeVersion(env, { now }), '2.1.400');
  used(env, '2.1.300', { name: 'b' });
  assert.equal(claudeVersion(env, { now: now + 59_000 }), '2.1.400');
  assert.equal(claudeVersion(env, { now: now + 61_000 }), '2.1.300');
  used(env, '2.1.200', { name: 'c' });
  assert.equal(claudeVersion(env, { now: now + 62_000, fresh: true }), '2.1.200');
});

// ---- the Interrupt hook ----

const INTERRUPT = 'The Interrupt hook, which lets the dashboard see a turn stopped with Esc,';
const USED = v => `the oldest Claude Code used here in the last 7 days is ${v}`;
const SENTENCE = {
  adds: v => `${INTERRUPT} will be added: ${USED(v)}, and the hook needs 2.1.335 or later.`,
  old: (v, tense, done = 'left out') => `${INTERRUPT} ${tense} ${done}: ${USED(v)}, older than the 2.1.335 the hook needs.`,
  unknown: (tense, done = 'left out') => `${INTERRUPT} ${tense} ${done}: no Claude Code version could be read from the sessions of the last 7 days, and the hook needs 2.1.335 or later.`,
};
const CASES = [
  { name: 'eligible', found: '2.1.335', adds: true, before: 'off', after: 'on', show: SENTENCE.adds('2.1.335'), note: null },
  { name: 'old', found: '2.1.334', adds: false, before: 'old', after: 'old', show: SENTENCE.old('2.1.334', 'will be'), note: SENTENCE.old('2.1.334', 'was') },
  { name: 'unknown', found: null, adds: false, before: 'unknown', after: 'unknown', show: SENTENCE.unknown('will be'), note: SENTENCE.unknown('was') },
];
const EVERY = ['SessionStart', ...HTTP_EVENTS];
const interrupts = file => (read(file).hooks?.Interrupt ?? []).flatMap(g => g.hooks);
const ourInterrupt = (port = 58431) => ({ type: 'http', url: `http://127.0.0.1:${port}/hook`, timeout: 2 });

for (const { name, found, adds, before, after: installed, show, note } of CASES) {
  test(`Interrupt, ${name}: show, install, status and remove`, () => {
    const { env, settings } = sandbox();
    if (found) used(env, found);
    const original = JSON.stringify({ model: 'x' }, null, 4);
    write(settings, original);

    const shown = hooks(env, 'show').trimEnd();
    assert.ok(shown.includes(`\n\n${show}\n\n`), shown);
    assert.ok(shown.includes(`Added to each of these ${HTTP_EVENTS.length + adds} events`));
    assert.equal(/TeammateIdle, Interrupt/.test(shown), adds);
    assert.equal(previewHooks('claude', { env }).text, shown, 'the preview says the same');
    assert.deepEqual(interruptStatus({ env }), { version: found, interrupt: before });

    const out = hooks(env, 'install');
    assert.equal(out.includes(`${INTERRUPT}`), !adds, out);
    if (note) assert.ok(out.includes(`\n${note}\n`), out);
    assert.deepEqual(interrupts(settings), adds ? [ourInterrupt()] : []);
    assert.deepEqual(read(settings).hooks.Interrupt, adds ? [{ hooks: [ourInterrupt()] }] : undefined, 'no matcher');
    assert.deepEqual(hooksStatus('claude', { env }), { hooks: 'installed', missing: [] });
    assert.deepEqual(interruptStatus({ env }), { version: found, interrupt: installed });

    const written = fs.readFileSync(settings, 'utf8');
    assert.match(hooks(env, 'install'), /Nothing changed/);
    assert.equal(fs.readFileSync(settings, 'utf8'), written);
    const again = installHooks('claude', { env });
    assert.deepEqual([again.changed, again.added, again.notes], [false, [], note ? [note] : []]);

    hooks(env, 'remove');
    assert.equal(fs.readFileSync(settings, 'utf8'), original);
    assert.deepEqual(installHooks('claude', { env }).added, adds ? [...EVERY, 'Interrupt'] : EVERY);
  });
}

test('Interrupt: a version that has since dropped takes ours out again', () => {
  const { env, settings } = sandbox();
  used(env, '2.1.355', { name: 'a' });
  installHooks('claude', { env });
  used(env, '2.1.200', { name: 'b' });
  claudeVersion(env, { fresh: true });
  assert.deepEqual(interruptStatus({ env }), { version: '2.1.200', interrupt: 'on' }, 'it is in the file until the next install');
  assert.ok(previewHooks('claude', { env }).text.includes(SENTENCE.old('2.1.200', 'will be', 'taken out')));
  const result = installHooks('claude', { env });
  assert.deepEqual([result.changed, result.added, result.notes], [true, [], [SENTENCE.old('2.1.200', 'was', 'taken out')]]);
  assert.ok(!('Interrupt' in read(settings).hooks));
  assert.deepEqual(hooksStatus('claude', { env }), { hooks: 'installed', missing: [] });
});

test('Interrupt: remove takes ours out when the version is old by then', () => {
  const { env, settings } = sandbox();
  used(env, '2.1.355');
  installHooks('claude', { env });
  fs.rmSync(path.join(env.CLAUDE_CONFIG_DIR, 'projects'), { recursive: true });
  claudeVersion(env, { fresh: true });
  removeHooks('claude', { env });
  assert.ok(!fs.existsSync(settings));
});

test('someone else\'s Interrupt hook is never touched', () => {
  const theirs = { matcher: '', hooks: [{ type: 'http', url: 'http://127.0.0.1:40000/hook' }, say] };
  for (const [found, adds] of [['2.1.355', true], ['2.1.100', false], [null, false]]) {
    const { env, settings } = sandbox();
    if (found) used(env, found);
    const original = `${JSON.stringify({ hooks: { Interrupt: [theirs] } }, null, 2)}\n`;
    write(settings, original);
    assert.notEqual(interruptStatus({ env }).interrupt, 'on');
    assert.equal(previewHooks('claude', { env }).text.includes('taken out'), false);
    installHooks('claude', { env });
    assert.deepEqual(read(settings).hooks.Interrupt, [theirs, ...(adds ? [{ hooks: [ourInterrupt()] }] : [])], found);
    assert.equal(installHooks('claude', { env }).changed, false);
    removeHooks('claude', { env });
    assert.equal(fs.readFileSync(settings, 'utf8'), original);
  }
});

test('installing over a file that 0.2 wrote adds only Interrupt, and that file was never partial', () => {
  const { env, settings } = sandbox();
  used(env, '2.1.355');
  const http = { hooks: [{ type: 'http', url: 'http://127.0.0.1:58431/hook', timeout: 2 }] };
  const start = { hooks: [{ type: 'command', command: process.execPath.replaceAll('\\', '/'), args: [forwarder.replaceAll('\\', '/')], async: true, timeout: 5 }] };
  const old = { model: 'x', hooks: Object.fromEntries([['SessionStart', [start]], ...HTTP_EVENTS.map(e => [e, [http]])]) };
  write(settings, old);
  assert.deepEqual(hooksStatus('claude', { env }), { hooks: 'installed', missing: [] });
  assert.deepEqual(interruptStatus({ env }), { version: '2.1.355', interrupt: 'off' });
  const result = installHooks('claude', { env });
  assert.deepEqual([result.changed, result.added, result.notes], [true, ['Interrupt'], []]);
  assert.deepEqual(read(settings), { ...old, hooks: { ...old.hooks, Interrupt: [http] } });
  removeHooks('claude', { env });
  assert.deepEqual(read(settings), { model: 'x' });
});

test('Interrupt is no part of being connected', () => {
  const { env, settings } = sandbox();
  used(env, '2.1.355');
  installHooks('claude', { env });
  assert.equal(hooksInstalled(env), true);
  assert.deepEqual(interruptStatus({ env, port: 58456 }), { version: '2.1.355', interrupt: 'off' }, 'ours, but for another port');

  write(settings, { hooks: { Interrupt: [{ hooks: [ourInterrupt()] }] } });
  assert.deepEqual(hooksStatus('claude', { env }), { hooks: 'missing', missing: EVERY });
  assert.equal(hooksInstalled(env), false);
  assert.equal(interruptStatus({ env }).interrupt, 'on');

  write(settings, '{ "hooks');
  assert.deepEqual(interruptStatus({ env }), { version: '2.1.355', interrupt: 'off' });
  assert.deepEqual(hooksStatus('claude', { env }), { hooks: 'missing', missing: EVERY });
});

// ---- Interrupt and the connection check, over the API ----

for (const { name, found, adds, before, after: installed, show, note } of CASES) {
  test(`the API, ${name}: status, preview, connect and disconnect`, async t => {
    const { env, settings, post, call } = await api(t);
    if (found) used(env, found);
    const status = async () => (await call('GET', '/api/setup')).body.claude;
    const first = await status();
    assert.deepEqual([first.version, first.interrupt], [found, before]);
    assert.ok((await call('GET', '/api/setup/preview?tool=claude')).body.text.includes(show));

    const { body } = await post('/api/setup/hooks', { tool: 'claude', action: 'install' });
    assert.deepEqual([body.ok, body.added, body.note], [true, adds ? [...EVERY, 'Interrupt'] : EVERY, note ?? '']);
    const now = await status();
    assert.deepEqual([now.hooks, now.missing, now.interrupt], ['installed', [], installed]);
    const again = (await post('/api/setup/hooks', { tool: 'claude', action: 'install' })).body;
    assert.deepEqual([again.added, again.backup, again.note], [[], null, note ?? '']);

    assert.equal((await post('/api/setup/hooks', { tool: 'claude', action: 'remove' })).body.ok, true);
    assert.ok(!fs.existsSync(settings));
    assert.equal((await status()).interrupt, before);
  });
}

test('where a version is found, a write is still refused, and a request cannot ask for the hook', async t => {
  const eligible = await api(t);
  used(eligible.env, '2.1.355');
  const install = { tool: 'claude', action: 'install' };
  for (const change of [{ Origin: 'http://evil.test' }, { Origin: undefined }, { 'X-CCDash-Token': 'cd'.repeat(32) }, { 'Content-Type': 'text/plain' }, { Host: 'evil.test' }]) {
    assert.equal((await eligible.post('/api/setup/hooks', install, change)).status, 403, JSON.stringify(change));
  }
  assert.ok(!fs.existsSync(eligible.settings));

  const old = await api(t);
  used(old.env, '2.1.100');
  const { body } = await old.post('/api/setup/hooks', { ...install, interrupt: true, version: '9.9.9', env: {} });
  assert.deepEqual(body.added, EVERY);
  assert.deepEqual(interrupts(old.settings), []);
});

test('what the reducer has heard is passed through as it is', async t => {
  const { ctx, call } = await api(t);
  const tools = async () => (await call('GET', '/api/setup')).body;
  const none = await tools();
  assert.deepEqual([none.claude.heard, none.codex.heard], [{ hook: null }, { hook: null, files: null, ask: null }], 'no state.heard at all');

  const seen = n => ({ first: n, last: n + 5, count: n + 1 });
  ctx.state.heard = { claude: { hook: seen(10) }, codex: { hook: seen(20), files: null, ask: seen(30) } };
  const some = await tools();
  assert.deepEqual([some.claude.heard, some.codex.heard], [{ hook: seen(10) }, { hook: seen(20), files: null, ask: seen(30) }]);
  assert.deepEqual([some.claude.lastEventAt, some.claude.sessions], [null, 0], 'the rest is as it was');
  assert.ok(!('version' in some.codex) && !('interrupt' in some.codex));
});

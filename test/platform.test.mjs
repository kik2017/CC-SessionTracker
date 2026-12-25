// What differs between systems: where files live, the hooks in the settings file, and the programs as
// they are really started. Every program here runs with a throwaway home folder and settings file, and on
// ports the system hands out, so nothing of yours is read, changed or contacted.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { HTTP_EVENTS, forwarderPath } from '../lib/hooks.mjs';
import { claudeDir, dataDir, readPort, settingsFile } from '../lib/paths.mjs';
import { appSessionDirs } from '../lib/sources.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const slashes = p => p.replace(/\\/g, '/');
const temps = [];
const temp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc dash ')); // the space is on purpose
  temps.push(dir);
  return dir;
};
after(() => temps.forEach(dir => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));

function sandbox(extra = {}) {
  const home = temp();
  const env = { ...process.env, HOME: home, USERPROFILE: home, CCDASH_SETTINGS: path.join(home, 'settings.json'), ...extra };
  for (const key of ['CLAUDE_CONFIG_DIR', 'CCDASH_PORT', 'CCDASH_DATA']) if (!(key in extra)) delete env[key];
  return { home, env, file: env.CCDASH_SETTINGS };
}
const node = (env, ...args) => spawnSync(process.execPath, args, { env, encoding: 'utf8', timeout: 20_000 });
function hooks(env, ...args) {
  const result = node(env, path.join(root, 'hooks.mjs'), ...args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const backups = file => fs.readdirSync(path.dirname(file)).filter(n => n.includes('.bak-ccdash-'));
const commands = settings => Object.values(settings.hooks ?? {}).flat().flatMap(g => g.hooks ?? []);

// ---- paths ----

test('Claude Code settings follow CLAUDE_CONFIG_DIR, and CCDASH_SETTINGS overrides both', () => {
  const home = path.resolve('home');
  assert.equal(claudeDir({}, home), path.join(home, '.claude'));
  assert.equal(settingsFile({}, home), path.join(home, '.claude', 'settings.json'));
  assert.equal(settingsFile({ CLAUDE_CONFIG_DIR: path.resolve('cfg') }, home), path.resolve('cfg', 'settings.json'));
  assert.equal(settingsFile({ CLAUDE_CONFIG_DIR: 'cfg', CCDASH_SETTINGS: 'copy.json' }, home), path.resolve('copy.json'));
});

test('the data folder is CCDASH_DATA, else a log beside the code, else the home folder', () => {
  const [app, home] = [temp(), temp()];
  const fallback = path.join(home, '.cc-dashboard', 'data');
  assert.equal(dataDir(app, {}, home), fallback);
  fs.mkdirSync(path.join(app, 'data'));
  assert.equal(dataDir(app, {}, home), fallback, 'an empty data folder is not a log');
  fs.writeFileSync(path.join(app, 'data', 'events.jsonl'), '');
  assert.equal(dataDir(app, {}, home), path.join(app, 'data'));
  assert.equal(dataDir(app, { CCDASH_DATA: home }, home), home);
});

test('a port that is not a port number gives the default', () => {
  assert.deepEqual(['50123', undefined, 'x', '0', '70000'].map(readPort), [50123, 58431, 58431, 58431, 58431]);
});

test('the app records are looked for on Windows only, unless a folder is named', async () => {
  const local = temp();
  fs.mkdirSync(path.join(local, 'Claude-Data', 'profile'), { recursive: true });
  assert.deepEqual(await appSessionDirs({ LOCALAPPDATA: local }, 'win32', local),
    [path.join(local, 'Claude-Data', 'profile', 'claude-code-sessions')]);
  assert.deepEqual(await appSessionDirs({ LOCALAPPDATA: local }, 'darwin', local), []);
  assert.deepEqual(await appSessionDirs({}, 'linux', local), []);
  assert.deepEqual(await appSessionDirs({ CCDASH_APP_SESSIONS: 'there' }, 'linux', local), ['there']);
});

test('npx runs from a cache, so the hook gets a copy of the forwarder that stays', () => {
  const home = path.resolve('home');
  assert.equal(forwarderPath(path.resolve('somewhere'), home), slashes(path.resolve('somewhere', 'hook-forward.mjs')));
  assert.equal(forwarderPath(path.join(home, '.npm', '_npx', 'ab12', 'node_modules', 'cc-dashboard'), home),
    slashes(path.join(home, '.cc-dashboard', 'hook-forward.mjs')));
});

// ---- hooks in the settings file ----

const theirs = { type: 'command', command: 'say', args: ['/opt/othertool/hook-forward.mjs'] };
const originals = {
  'two spaces and a final newline': `${JSON.stringify({ model: 'x', env: { A: '1' } }, null, 2)}\n`,
  'four spaces, CRLF, no final newline': JSON.stringify({ permissions: { allow: ['Read'] } }, null, 4).replace(/\n/g, '\r\n'),
  'a byte-order mark': `\uFEFF{\n\t"model": "x"\n}\n`,
  'written by hand, arrays on one line': '{\n  "permissions": { "allow": ["Read", "Glob"] },\n  "hooks": {}\n}\n',
  'other tools hooks on the same events': `${JSON.stringify({
    hooks: { Stop: [{ matcher: '', hooks: [theirs] }], PreToolUse: [{ hooks: [{ type: 'http', url: 'http://127.0.0.1:40000/hook' }] }] },
    model: 'x',
  }, null, 2)}\n`,
};

for (const [name, original] of Object.entries(originals)) {
  test(`install then remove gives the file back byte for byte: ${name}`, () => {
    const { env, file } = sandbox();
    fs.writeFileSync(file, original);
    hooks(env, 'install');
    const installed = read(file);
    assert.equal(commands(installed).filter(h => h.url === 'http://127.0.0.1:58431/hook').length, HTTP_EVENTS.length);
    const [start] = commands({ hooks: { SessionStart: installed.hooks.SessionStart } });
    assert.deepEqual(start.args, [slashes(path.join(root, 'hook-forward.mjs'))]);
    assert.equal(start.command, slashes(process.execPath));
    assert.equal(start.async, true);
    hooks(env, 'remove');
    assert.deepEqual(fs.readFileSync(file), Buffer.from(original));
  });
}

test('installing twice changes nothing and keeps one backup of the clean file', () => {
  const { env, file } = sandbox();
  fs.writeFileSync(file, originals['two spaces and a final newline']);
  hooks(env, 'install');
  const installed = fs.readFileSync(file, 'utf8');
  assert.match(hooks(env, 'install'), /Nothing changed/);
  assert.equal(fs.readFileSync(file, 'utf8'), installed);
  assert.equal(backups(file).length, 1);
  hooks(env, 'remove');
  assert.equal(backups(file).length, 2, 'a second backup in the same second does not replace the first');
  assert.match(hooks(env, 'remove'), /Nothing changed/);
});

test('remove keeps what was changed after install, in the file own style', () => {
  const { env, file } = sandbox();
  fs.writeFileSync(file, originals['four spaces, CRLF, no final newline']);
  hooks(env, 'install');
  const edited = { ...read(file), model: 'added later' };
  fs.writeFileSync(file, JSON.stringify(edited, null, 4).replace(/\n/g, '\r\n'));
  hooks(env, 'remove');
  const expected = { permissions: { allow: ['Read'] }, model: 'added later' };
  assert.equal(fs.readFileSync(file, 'utf8'), JSON.stringify(expected, null, 4).replace(/\n/g, '\r\n'));
});

test('with no settings file, install creates one and remove deletes it again', () => {
  const home = temp();
  const file = path.join(home, 'new folder', 'settings.json');
  const { env } = sandbox({ CCDASH_SETTINGS: file });
  hooks(env, 'show');
  assert.ok(!fs.existsSync(file), 'show changes nothing');
  hooks(env, 'install');
  assert.ok(read(file).hooks.SessionStart);
  hooks(env, 'remove');
  assert.ok(!fs.existsSync(file));
});

test('CLAUDE_CONFIG_DIR moves the file that is changed', () => {
  const config = temp();
  const { env } = sandbox({ CLAUDE_CONFIG_DIR: config });
  delete env.CCDASH_SETTINGS;
  hooks(env, 'install');
  assert.ok(read(path.join(config, 'settings.json')).hooks.Stop);
});

test('another port is written into both kinds of hook, and remove finds it without being told', () => {
  const { env, file } = sandbox();
  fs.writeFileSync(file, originals['other tools hooks on the same events']);
  hooks(env, 'install', '--port', '50123');
  const installed = read(file);
  assert.deepEqual(installed.hooks.SessionStart[0].hooks[0].args.slice(1), ['--port', '50123']);
  assert.equal(installed.hooks.Stop[1].hooks[0].url, 'http://127.0.0.1:50123/hook');
  hooks(env, 'remove');
  assert.equal(fs.readFileSync(file, 'utf8'), originals['other tools hooks on the same events']);
});

test('an install from an older folder is replaced, not added to', () => {
  const { env, file } = sandbox();
  const old = { type: 'command', command: '/usr/bin/node', args: ['/home/you/cc-dashboard-0.0.9-linux-x64/app/hook-forward.mjs'] };
  fs.writeFileSync(file, JSON.stringify({ hooks: { SessionStart: [{ hooks: [old] }, { hooks: [theirs] }] } }, null, 2));
  hooks(env, 'install');
  const started = read(file).hooks.SessionStart.flatMap(g => g.hooks).map(h => h.args[0]);
  assert.deepEqual(started, [theirs.args[0], slashes(path.join(root, 'hook-forward.mjs'))]);
});

test('a settings file that cannot be read as JSON is left alone', () => {
  const { env, file } = sandbox();
  fs.writeFileSync(file, '{ "model": ');
  const result = node(env, path.join(root, 'hooks.mjs'), 'install');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Your settings file was not changed/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ "model": ');
  assert.equal(backups(file).length, 0);
});

test('the version of Claude Code is read where Claude Code keeps its sessions', () => {
  const config = temp();
  const { home, env } = sandbox();
  const session = (folder, version) => {
    fs.mkdirSync(path.join(folder, 'projects', 'made-up'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'projects', 'made-up', 's.jsonl'), `${JSON.stringify({ version })}\r\n`);
  };
  session(path.join(home, '.claude'), '2.1.101');
  session(config, '2.1.102');
  assert.match(hooks(env, 'show'), /used here in the last 7 days is 2\.1\.101,/);
  assert.match(hooks({ ...env, CLAUDE_CONFIG_DIR: config }, 'show'), /used here in the last 7 days is 2\.1\.102,/);
});

// ---- the programs as they are started ----

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  return port;
}

function forward(env, args, input) {
  const child = spawn(process.execPath, [path.join(root, 'hook-forward.mjs'), ...args], { env });
  let output = '';
  child.stdout.on('data', d => { output += d; });
  child.stderr.on('data', d => { output += d; });
  child.stdin.end(input);
  return once(child, 'close').then(([code]) => ({ code, output }));
}

test('the forwarder posts to the port it was given, and is silent when nothing listens', async () => {
  const { env } = sandbox();
  let got;
  const listener = createServer((req, res) => {
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', () => { got = { url: req.url, body }; res.end(); });
  }).listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = String(listener.address().port);
  assert.deepEqual(await forward(env, ['--port', port], '{"a":1}'), { code: 0, output: '' });
  assert.deepEqual(got, { url: '/hook', body: '{"a":1}' });
  listener.close();
  await once(listener, 'close');
  assert.deepEqual(await forward(env, ['--port', port], '{}'), { code: 0, output: '' });
  assert.deepEqual(await forward(env, ['--port', '999999'], '{}'), { code: 0, output: '' });
});

test('the command line answers --version and --help, and refuses what it does not know', () => {
  const { env } = sandbox();
  const cli = (...args) => node(env, path.join(root, 'cli.mjs'), ...args);
  assert.equal(cli('--version').stdout.trim(), read(path.join(root, 'package.json')).version);
  assert.match(cli('--help').stdout, /hooks install/);
  assert.equal(cli('stop').status, 1);
  assert.equal(cli('--port', 'abc').status, 1);
  assert.equal(cli('hooks', 'wipe').status, 1);
});

test('the server starts, serves the page, takes a hook and answers with the tree', async t => {
  const port = await freePort();
  const data = path.join(temp(), 'data');
  const { env } = sandbox({ CCDASH_DATA: data, CCDASH_PORT: String(port), CCDASH_NO_APPFILES: '1' });
  const server = spawn(process.execPath, [path.join(root, 'cli.mjs'), 'start'], { env });
  t.after(async () => {
    if (server.exitCode === null) { server.kill(); await once(server, 'close'); }
  });
  let output = '';
  await new Promise((resolve, reject) => {
    const limit = setTimeout(() => reject(new Error(`no start: ${output}`)), 15_000);
    const seen = d => {
      output += d;
      if (output.includes('data folder:')) { clearTimeout(limit); resolve(); }
    };
    server.stdout.on('data', seen);
    server.stderr.on('data', seen);
  });
  assert.ok(output.includes(data), 'it says which folder it uses');
  const url = `http://127.0.0.1:${port}`;
  assert.equal((await fetch(`${url}/`)).status, 200);
  const post = await fetch(`${url}/hook`, {
    method: 'POST',
    body: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'hello' }),
  });
  assert.equal(post.status, 200);
  await new Promise(resolve => setTimeout(resolve, 100));
  const state = await (await fetch(`${url}/api/state`)).json();
  assert.deepEqual(state.nodes.map(n => [n.id, n.name]), [['s:s1', 'hello']]);
  assert.match(fs.readFileSync(path.join(data, 'events.jsonl'), 'utf8'), /UserPromptSubmit/);
});

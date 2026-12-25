// What a hostile or unlucky input must not do: make the server touch a file it should not, keep a secret,
// stall, or damage the settings file. Everything runs in throwaway folders.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer, request } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalize, redact } from '../lib/normalize.mjs';
import { isAllowedPath, transcriptRoots } from '../lib/paths.mjs';
import { createTokenScanner, transcriptPath } from '../lib/sources.mjs';
import { apply, createState } from '../lib/tree.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const temps = [];
const temp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc sec '));
  temps.push(dir);
  return dir;
};
after(() => temps.forEach(dir => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));

// ---- which files may be read ----

test('only local absolute paths inside an allowed folder may be read (Windows rules)', () => {
  const roots = ['C:\\Users\\you\\.claude'];
  const ok = file => isAllowedPath(file, roots, path.win32);
  assert.ok(ok('C:\\Users\\you\\.claude\\projects\\p\\s.jsonl'));
  assert.ok(ok('c:/users/YOU/.claude/projects/p/s.jsonl'), 'Windows does not tell upper from lower case');
  for (const bad of [
    '\\\\host\\share\\x.jsonl', '//host/share/x.jsonl', '\\/host/share/x.jsonl',
    '\\\\?\\C:\\Users\\you\\.claude\\s.jsonl', '\\\\.\\pipe\\x', '\\\\?\\UNC\\host\\share\\x.jsonl',
    'C:\\Users\\you\\.claude\\..\\secret.jsonl', 'C:\\Users\\you\\.claude-other\\s.jsonl', 'C:\\Users\\you\\.claude',
    'D:\\s.jsonl', 'projects\\s.jsonl', 'C:s.jsonl', '', 'C:\\Users\\you\\.claude\\a\0.jsonl',
    'C:\\Users\\you\\.claude\\COM1', 'C:\\Users\\you\\.claude\\nul.jsonl', undefined, 7,
  ]) assert.equal(ok(bad), false, String(bad));
});

test('only local absolute paths inside an allowed folder may be read (macOS and Linux rules)', () => {
  const ok = file => isAllowedPath(file, ['/home/you/.claude'], path.posix);
  assert.ok(ok('/home/you/.claude/projects/p/s.jsonl'));
  for (const bad of ['//host/share/x', '/home/you/.claude/../.ssh/id', '/home/you/other', '.claude/s.jsonl', 'C:\\demo\\s.jsonl']) {
    assert.equal(ok(bad), false, bad);
  }
});

test('the allowed folders are Claude Code\'s own and those named, never a network one', () => {
  const [home, extra] = [path.resolve('home'), path.resolve('elsewhere')];
  assert.deepEqual(transcriptRoots({}, home), [path.join(home, '.claude')]);
  assert.deepEqual(transcriptRoots({ CCDASH_TRANSCRIPT_ROOTS: ['', extra, '\\\\host\\share', '//host/share'].join(path.delimiter) }, home),
    [path.join(home, '.claude'), extra]);
});

const usage = JSON.stringify({ type: 'assistant', message: { id: 'm1', usage: { input_tokens: 3, output_tokens: 4 } } }) + '\n';
const write = file => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, usage); return file; };

// One session with the given transcript path, scanned. Gives the emitted token events.
async function scanned(env, tpath, sid = 'abc') {
  const state = createState();
  apply(state, normalize({ hook_event_name: 'UserPromptSubmit', session_id: sid, transcript_path: tpath, prompt: 'x' }, 1000));
  const emitted = [];
  const scanner = createTokenScanner(state, e => emitted.push(e), env);
  scanner.scan(`s:${sid}`);
  await scanner.idle();
  return emitted;
}

test('tokens are counted for a transcript inside the Claude folder, and not for one outside it', async t => {
  t.mock.method(console, 'warn', () => {});
  const [claude, outside] = [temp(), temp()];
  const env = { CLAUDE_CONFIG_DIR: claude };
  const inside = write(path.join(claude, 'projects', 'p', 'abc.jsonl'));
  const beyond = write(path.join(outside, 'abc.jsonl'));
  assert.equal((await scanned(env, inside))[0].tokens.out, 4);
  assert.deepEqual(await scanned(env, beyond), []);
  assert.deepEqual(await scanned(env, `${claude}${path.sep}..${path.sep}${path.basename(outside)}${path.sep}abc.jsonl`), []);
  assert.equal((await scanned({ ...env, CCDASH_TRANSCRIPT_ROOTS: outside }, beyond))[0].tokens.out, 4);
  // a device path names a real local file here, so only the rule keeps it from being read
  if (process.platform === 'win32') assert.deepEqual(await scanned(env, `\\\\?\\${inside}`), []);
});

test('a session id, an agent id or a workflow folder cannot lead outside either', async t => {
  t.mock.method(console, 'warn', () => {});
  const [claude, outside] = [temp(), temp()];
  const env = { CLAUDE_CONFIG_DIR: claude };
  write(path.join(outside, 'subagents', 'agent-helper.jsonl'));
  write(path.join(outside, 'agent-a1.jsonl'));
  const tpath = path.join(claude, 'projects', 'x.jsonl');
  // the helpers folder is <transcript's folder>/<session id>/subagents
  assert.deepEqual(await scanned(env, tpath, path.relative(path.dirname(tpath), outside)), []);

  const state = createState();
  const hook = (ev, more) => apply(state, normalize({ hook_event_name: ev, session_id: 'abc', ...more }, 1000));
  hook('PostToolUse', { tool_name: 'Workflow', tool_use_id: 't', tool_input: {}, tool_response: { runId: 'wf1', transcriptDir: outside } });
  hook('SubagentStart', { agent_id: 'a1', agent_type: 'workflow-subagent' });
  const roots = transcriptRoots(env);
  const emitted = [];
  const scanner = createTokenScanner(state, e => emitted.push(e), env);
  scanner.scan('a:a1');
  await scanner.idle();
  assert.deepEqual(emitted, []);
  assert.equal(await transcriptPath(state, state.nodes.get('a:a1'), roots), path.join(outside, 'agent-a1.jsonl'), 'named, not read');
});

test('a log with made-up paths loads, and a network path in a hook does not upset the server', async t => {
  const data = temp();
  const demo = [
    { hook_event_name: 'UserPromptSubmit', session_id: 'd1', prompt: 'demo', cwd: 'C:\\demo', transcript_path: 'C:\\demo\\d1.jsonl' },
    { hook_event_name: 'SubagentStart', session_id: 'd1', agent_id: 'a1', agent_type: 'Explore', transcript_path: 'C:\\demo\\d1.jsonl' },
  ].map((p, i) => JSON.stringify(normalize(p, Date.now() - 2000 + i)));
  fs.writeFileSync(path.join(data, 'events.jsonl'), `${demo.join('\n')}\n`);
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  const env = { ...process.env, CCDASH_DATA: data, CCDASH_PORT: String(port), CCDASH_NO_APPFILES: '1', CLAUDE_CONFIG_DIR: temp() };
  const server = spawn(process.execPath, [path.join(root, 'server.mjs')], { env });
  t.after(async () => { if (server.exitCode === null) { server.kill(); await once(server, 'close'); } });
  let output = '';
  server.stderr.on('data', d => { output += d; });
  await new Promise((resolve, reject) => {
    const limit = setTimeout(() => reject(new Error(`no start: ${output}`)), 15_000);
    server.stdout.on('data', d => { if (String(d).includes('data folder:')) { clearTimeout(limit); resolve(); } });
  });
  const url = `http://127.0.0.1:${port}`;
  const post = body => fetch(`${url}/hook`, { method: 'POST', body: JSON.stringify(body) });
  await post({ hook_event_name: 'UserPromptSubmit', session_id: 'u1', prompt: 'hi', transcript_path: '\\\\nohost.invalid\\share\\u1.jsonl' });
  await new Promise(resolve => setTimeout(resolve, 100));
  for (const id of ['s:d1', 'a:a1', 's:u1']) {
    const response = await fetch(`${url}/api/node?id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(3000) });
    assert.equal(response.status, 200, id);
  }
  const state = await (await fetch(`${url}/api/state`)).json();
  assert.deepEqual(state.nodes.map(n => n.id).sort(), ['a:a1', 's:d1', 's:u1']);
  assert.doesNotMatch(output, /survived|failed|Error/);
});

test('only the named scripts are served, and no query makes the server stumble or read a file', async t => {
  const data = temp();
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  const env = {
    ...process.env, CCDASH_DATA: data, CCDASH_PORT: String(port), CCDASH_NO_APPFILES: '1', CCDASH_CODEX: '0',
    CLAUDE_CONFIG_DIR: temp(), CODEX_HOME: temp(), CCDASH_SETTINGS: path.join(temp(), 'settings.json'),
  };
  const server = spawn(process.execPath, [path.join(root, 'server.mjs')], { env });
  t.after(async () => { if (server.exitCode === null) { server.kill(); await once(server, 'close'); } });
  let output = '';
  server.stderr.on('data', d => { output += d; });
  await new Promise((resolve, reject) => {
    const limit = setTimeout(() => reject(new Error(`no start: ${output}`)), 15_000);
    server.stdout.on('data', d => { if (String(d).includes('data folder:')) { clearTimeout(limit); resolve(); } });
  });
  // written straight to the socket's path: fetch would tidy the dots away
  const ask = (target, method = 'GET') => new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: target, method }, res => {
      let body = '';
      res.on('data', d => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body }));
    }).on('error', reject).end();
  });
  for (const name of ['show.js', 'onboarding.js', 'tour.js']) {
    const got = await ask(`/${name}?v=1`);
    const there = fs.existsSync(path.join(root, 'public', name));
    assert.deepEqual([got.status, got.type.split(';')[0]], there ? [200, 'text/javascript'] : [404, 'application/json'], name);
  }
  for (const target of [
    '/tour.js/', '/tour.js/../../server.mjs', '/../server.mjs', '/tour/../../server.js', '/tour-x.js', '/onboarding.mjs', '/Tour.js',
    '/tour%2ejs', '/show-..%2f..%2fserver.js', '/sample/events.jsonl', '/sample.js', '/config.json', '/lib/setup.mjs',
  ]) assert.equal((await ask(target)).status, 404, target);

  for (const query of ['sample=1&sample=1', 'sample=1&id=../../x', 'sample=1&id=__proto__', 'sample=1&id=constructor', 'sample=1&id=r:', 'sample=1&id=%', 'sample=1&id=%00', '&&=&sample=1']) {
    for (const point of ['node', 'run', 'run/events']) assert.equal((await ask(`/api/${point}?${query}`)).status, 404, `${point} ${query}`);
  }
  for (const query of ['sample=', 'sample=true', 'sample=11', 'SAMPLE=1', 'sample%3D1']) {
    assert.deepEqual(JSON.parse((await ask(`/api/state?${query}`)).body).nodes, [], `${query} is not the sample`);
  }
  assert.equal((await ask('/api/state?sample=1', 'POST')).status, 405);
  assert.equal((await ask('/api/state?sample=1', 'DELETE')).status, 405);
  assert.ok(!fs.readFileSync(path.join(data, 'events.jsonl'), 'utf8').includes('sample'));
  assert.equal(output, '');
});

// ---- secrets ----

const SECRETS = [
  ['tool --token abc123', 'tool --token [redacted]'],
  ['tool --password hunter2 --verbose', 'tool --password [redacted] --verbose'],
  ['tool --api-key x', 'tool --api-key [redacted]'],
  ['tool --client-secret "two words" run', 'tool --client-secret [redacted] run'],
  ['tool --password=hunter2', 'tool --password=[redacted]'],
  ['tool --password = hunter2', 'tool --password = [redacted]'],
  ['Connect-Thing -Password x', 'Connect-Thing -Password [redacted]'],
  ['Connect-Thing -AccessToken abc -Force', 'Connect-Thing -AccessToken [redacted] -Force'],
  ["$p = ConvertTo-SecureString 'P@ss w0rd' -AsPlainText -Force", '$p = ConvertTo-SecureString [redacted] -AsPlainText -Force'],
  ['openssl enc -pass pass:hunter2', 'openssl enc -pass [redacted]'],
  ['curl -u admin:S3cret https://x.test', 'curl -u admin:[redacted] https://x.test'],
  ['curl -sS --user "admin:two words" x.test', 'curl -sS --user "admin:[redacted]" x.test'],
  ['curl.exe -uadmin:S3cret x.test', 'curl.exe -uadmin:[redacted] x.test'],
  ['psql postgres://admin:S3cret@db/x', 'psql postgres://admin:[redacted]@db/x'],
  ['git push https://user:pass@host/r.git', 'git push https://user:[redacted]@host/r.git'],
  ['redis-cli -u redis://:p@ss@cache:6379', 'redis-cli -u redis://:[redacted]@cache:6379'],
  ['git clone https://x-access-token:abc@github.com/o/r', 'git clone https://x-access-token:[redacted]@github.com/o/r'],
  ['curl -d "{\\"password\\":\\"x\\"}" x.test', 'curl -d "{\\"password\\":[redacted]}" x.test'],
  ['{\\"api_key\\": \\"two words\\", \\"n\\": 1}', '{\\"api_key\\": [redacted], \\"n\\": 1}'],
  ['{"password":"hunter2"}', '{"password":[redacted]}'],
];

test('the common ways of passing a secret are redacted', () => {
  for (const [command, expected] of SECRETS) assert.equal(redact(command), expected, command);
});

const ORDINARY = [
  'git push -u origin main', 'docker run -u 1000:1000 alpine id', 'docker run -u node:node app', 'sort -u names.txt',
  'python -u train.py --epochs 3', 'diff -u old.txt new.txt',
  'docker login --username me --password-stdin registry.example.com', 'gh auth login --with-token < token.txt',
  'vault login -token-file ./token.txt', 'llm --max-tokens 4000 summarise', 'run --token-limit 100', 'psql --no-password mydb',
  'curl -u $USER:$TOKEN https://x.test', 'curl -u "$USER:$TOKEN" https://x.test', 'curl -u admin https://x.test',
  'tool --token $GITHUB_TOKEN', 'tool --token "$TOKEN" now', 'tool --api-key %API_KEY%', 'tool --token <token>',
  'app --secret /run/secrets/db', 'app --token ~/.config/token', 'app --token ./token.txt', 'app --password-file C:\\s\\pw.txt',
  'docker build --secret id=npmrc,src=.npmrc .', 'Connect-Thing -AccessToken $token', 'Get-Thing -Credential $cred',
  'tool --bypass all', 'tool --compass north', 'git log --oneline -n 5', 'npm install --save-dev typescript',
  'grep -rn "password" src/', 'ls -la /etc/passwd', 'cat src/auth/password-reset.ts', 'echo "token count 12"',
  'git clone git@github.com:org/repo.git', 'git clone https://github.com/org/repo.git', 'git clone ssh://git@host/repo',
  'curl http://localhost:58431/api/state', 'curl https://x.test:8080/a@b', 'npm view left-pad@1.3.0',
  'kubectl get secrets -n prod', 'kubectl describe secret my-secret', 'aws secretsmanager get-secret-value --secret-id prod/db',
  'gh secret set DEPLOY_KEY', 'git commit -m "fix token refresh"', 'Select-String -Pattern "token" notes.txt',
  'cargo test --lib token', 'rg --type js secret', 'node cli.mjs --port 58444', 'helm upgrade api --set image.tag=1.2',
  'C:\\Users\\you\\project\\src\\auth\\tokenizer.ts', '/home/you/project/src/secret_store/index.js',
];

test('ordinary commands and paths are left alone', () => {
  for (const command of ORDINARY) assert.equal(redact(command), command);
});

test('a secret in a failed command\'s error text is redacted before it is stored', () => {
  const e = normalize({
    hook_event_name: 'PostToolUseFailure', session_id: 's', tool_name: 'Bash', tool_use_id: 't',
    tool_input: { command: 'deploy --token abc123' }, error: 'could not connect to postgres://admin:S3cret@db/x',
  }, 1);
  assert.equal(e.tool.summary, 'deploy --token [redacted]');
  assert.equal(e.tool.error, 'could not connect to postgres://admin:[redacted]@db/x');
});

test('a Codex hook is held to the same rule as a Claude one', () => {
  const summary = (tool_name, tool_input) => normalize({ _app: 'codex', hook_event_name: 'PermissionRequest', session_id: 's', tool_name, tool_input }, 1).tool.summary;
  for (const [command, expected] of SECRETS) assert.equal(summary('shell', { command }), expected.slice(0, 100), command);
  assert.equal(summary('shell', { command: ['curl', '-u', 'admin:S3cret', 'x.test'] }), 'curl -u admin:[redacted] x.test');
  assert.equal(summary('mcp__vault__read', { command: 'tool --token abc' }), '');
  assert.ok(summary('exec', { cmd: 'x y '.repeat(500) }).length <= 100);
});

test('a key cut in half by the length limit is not kept', () => {
  const padding = `token=${'x'.repeat(3980)} `; // redacted to almost nothing, so the cut end comes into view
  assert.equal(redact(`${padding}ghp_${'a1'.repeat(30)}`), 'token=[redacted]');
});

test('no input makes redaction slow', () => {
  const units = ['a', 'a.', '-', 'token', 'password ', 'A1', 'a://a:a', 'curl -u ', ' --a-', 'a-pass-', 'token\\"'];
  const hooks = [
    ...units.map(u => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: u.repeat(Math.ceil(100_000 / u.length)) } })),
    ...['The session "', '<task-id>a</task-id>'].map(u => ({ hook_event_name: 'UserPromptSubmit', prompt: u.repeat(Math.ceil(400_000 / u.length)) })),
    ...units.map(u => ({ _app: 'codex', hook_event_name: 'PermissionRequest', tool_name: 'shell', tool_input: { command: u.repeat(Math.ceil(100_000 / u.length)) } })),
    ...['*** Update File: a\n', '*** ', '\n*** Add File: '].map(u => ({ _app: 'codex', hook_event_name: 'PermissionRequest', tool_name: 'apply_patch', tool_input: { input: u.repeat(50_000) } })),
    { _app: 'codex', hook_event_name: 'Stop', transcript_path: '/rollout-'.repeat(50_000) },
    { hook_event_name: 'PostToolUse', tool_name: 'mcp__a__start_session', tool_input: {}, tool_response: 'Started session "'.repeat(25_000) },
  ];
  for (const payload of hooks) {
    const start = performance.now();
    normalize({ session_id: 's', ...payload }, 1);
    const ms = performance.now() - start;
    assert.ok(ms < 1000, `${JSON.stringify(payload).slice(0, 80)}: ${ms.toFixed(0)} ms`);
  }
});

test('nothing but a version number is taken from a session file', () => {
  const [claude, dir] = [temp(), temp()];
  const folder = path.join(claude, 'projects', 'made-up');
  fs.mkdirSync(folder, { recursive: true });
  const lines = [
    { version: '2.1.400', message: { content: 'made-up words, token=abc123' } },
    { version: '2.1.1\nmade-up words' }, { version: '1.0.0 made-up words' }, { version: ['1.0.1'] },
  ];
  fs.writeFileSync(path.join(folder, 's.jsonl'), lines.map(l => JSON.stringify(l)).join('\n'));
  const env = { ...process.env, CCDASH_SETTINGS: path.join(dir, 'settings.json'), CLAUDE_CONFIG_DIR: claude };
  delete env.CCDASH_PORT;
  for (const mode of ['show', 'install']) {
    const result = spawnSync(process.execPath, [path.join(root, 'hooks.mjs'), mode], { env, encoding: 'utf8', timeout: 20_000 });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /made-up words|abc123/);
  }
  assert.doesNotMatch(fs.readFileSync(env.CCDASH_SETTINGS, 'utf8'), /made-up words|abc123|2\.1\.400/);
  assert.deepEqual(fs.readdirSync(dir), ['settings.json'], 'nothing is kept');
});

// ---- the settings file is replaced whole or not at all ----

const ORIGINAL = `${JSON.stringify({ model: 'x', permissions: { allow: ['Read'] } }, null, 2)}\n`;

// Runs hooks.mjs with something in node:fs made to fail, the way a full disk or a locked file would.
function hooksWith(breakage, mode, file) {
  let args = [path.join(root, 'hooks.mjs'), mode];
  if (breakage) {
    const preload = path.join(temp(), 'break.mjs');
    fs.writeFileSync(preload, `import fs from 'node:fs';\n${breakage}\n`);
    args = ['--import', pathToFileURL(preload).href, ...args];
  }
  // install reads Claude Code's session files to learn its version: never the real ones
  const env = { ...process.env, CCDASH_SETTINGS: file, CLAUDE_CONFIG_DIR: temp() };
  delete env.CCDASH_PORT;
  return spawnSync(process.execPath, args, { env, encoding: 'utf8', timeout: 20_000 });
}

const fail = code => `Object.assign(new Error('${code}: made to fail'), { code: '${code}' })`;
const HALF_WRITE = `const real = fs.writeFileSync;
fs.writeFileSync = (to, data, ...rest) => {
  if (typeof to !== 'number') return real(to, data, ...rest);
  real(to, data.slice(0, 20), ...rest);
  throw ${fail('ENOSPC')};
};`;
const NO_RENAME = `fs.renameSync = () => { throw ${fail('EPERM')}; };`;

for (const [name, breakage] of [['the disk fills during the write', HALF_WRITE], ['the file cannot be replaced', NO_RENAME]]) {
  for (const mode of ['install', 'remove']) {
    test(`${mode}: when ${name}, the settings file is as it was, and the message says so`, () => {
      const dir = temp();
      const file = path.join(dir, 'settings.json');
      fs.writeFileSync(file, ORIGINAL);
      if (mode === 'remove') assert.equal(hooksWith('', 'install', file).status, 0);
      const before = fs.readFileSync(file);
      const result = hooksWith(breakage, mode, file);
      assert.equal(result.status, 1, result.stdout);
      assert.match(result.stderr, /Your settings file was not changed/);
      assert.deepEqual(fs.readFileSync(file), before);
      assert.deepEqual(fs.readdirSync(dir).filter(n => n.includes('.tmp')), [], 'no half-written file is left');
    });
  }
}

test('a read-only settings file is refused', { skip: process.getuid?.() === 0 && 'root may write anything' }, () => {
  const file = path.join(temp(), 'settings.json');
  fs.writeFileSync(file, ORIGINAL);
  fs.chmodSync(file, 0o444);
  const result = hooksWith('', 'install', file);
  fs.chmodSync(file, 0o644);
  assert.equal(result.status, 1, result.stdout);
  assert.equal(fs.readFileSync(file, 'utf8'), ORIGINAL);
});

test('a settings file that is a link stays a link, and keeps its permissions', { skip: process.platform === 'win32' && 'links need extra rights on Windows' }, () => {
  const dir = temp();
  const target = path.join(dir, 'real.json');
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(target, ORIGINAL);
  fs.chmodSync(target, 0o640);
  fs.symlinkSync(target, file);
  assert.equal(hooksWith('', 'install', file).status, 0);
  assert.ok(fs.lstatSync(file).isSymbolicLink());
  assert.match(fs.readFileSync(target, 'utf8'), /hook-forward/);
  assert.equal(fs.statSync(target).mode & 0o777, 0o640);
  assert.equal(hooksWith('', 'remove', file).status, 0);
  assert.ok(fs.lstatSync(file).isSymbolicLink());
  assert.equal(fs.readFileSync(target, 'utf8'), ORIGINAL);
});

// The first-run API and its guarded write (SCHEMA.md 7.6, 9.4, 9.5). The only files it can change are the two hook
// files the installer knows, and config.json through the server's setConfig.
import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { TOOL_NAMES, codexDir, hooksStatus, installHooks, interruptStatus, previewHooks, removeHooks } from './hooks.mjs';
import { claudeDir } from './paths.mjs';

const MAX_BODY = 4 * 1024;
const ACTIONS = { install: installHooks, remove: removeHooks };
const FOLDERS = { claude: claudeDir, codex: codexDir };
// What the reducer has heard from each tool (state.heard), for the connection check.
const HEARD = { claude: ['hook'], codex: ['hook', 'files', 'ask'] };

// No header here ever lets another origin read an answer: GET /api/setup holds the token.
function send(res, status, value) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
  }).end(JSON.stringify(value));
  return true;
}

// Sessions the dashboard has seen. A placeholder (p:) is one it has only heard of.
const isSession = n => n.kind === 'session' && !n.id.startsWith('p:');

function toolStatus(app, { state, codex, port, env = process.env }) {
  const folder = FOLDERS[app](env);
  const nodes = [...state.nodes.values()].filter(n => (n.app ?? 'claude') === app && !n.id.startsWith('p:'));
  const { hooks, missing } = hooksStatus(app, { env, port });
  return {
    found: existsSync(folder), folder, hooks, missing,
    ...(app === 'codex' ? { reading: !!codex?.enabled() } : {}),
    sessions: nodes.filter(isSession).length,
    lastEventAt: nodes.reduce((latest, n) => Math.max(latest, n.lastEventAt ?? 0), 0) || null,
    surfaces: [...new Set(nodes.map(n => n.surface).filter(Boolean))],
    heard: Object.fromEntries(HEARD[app].map(key => [key, state.heard?.[app]?.[key] ?? null])),
    ...(app === 'claude' ? interruptStatus({ env, port }) : {}),
  };
}

function setupState(ctx) {
  const { version, token, config, state } = ctx;
  const onboarded = !!config?.onboarded;
  return {
    version, firstRun: !onboarded && ![...state.nodes.values()].some(isSession), token, onboarded, sample: true,
    claude: toolStatus('claude', ctx), codex: toolStatus('codex', ctx),
  };
}

// Compares digests, so neither the time taken nor an error tells anything about the token, its length included.
const digest = text => createHash('sha256').update(text).digest();
const sameToken = (given, token) => typeof given === 'string' && typeof token === 'string' && token !== ''
  && timingSafeEqual(digest(given), digest(token));

// Whether a write really comes from the dashboard's own page. Every one of these must hold.
function mayWrite({ headers }, { port, token }) {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  return hosts.includes(headers.host)
    && hosts.some(host => headers.origin === `http://${host}`)
    && sameToken(headers['x-ccdash-token'], token)
    && /^application\/json\s*(;|$)/i.test(headers['content-type'] ?? '')
    && !(Number(headers['content-length']) >= MAX_BODY);
}

// The body as text, or null when it is too long. The rest of a long one is read and thrown away.
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size < MAX_BODY) chunks.push(chunk);
      else resolve(null);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
    req.on('close', () => reject(new Error('the request was cut off'))); // no effect once it has ended
  });
}

function writeHooks(res, { tool, action }, { port, env }) {
  if (!TOOL_NAMES.includes(tool)) return send(res, 400, { ok: false, error: 'unknown tool' });
  if (typeof action !== 'string' || !Object.hasOwn(ACTIONS, action)) return send(res, 400, { ok: false, error: 'unknown action' });
  try {
    const { file, backup, added = [], notes } = ACTIONS[action](tool, { env, port });
    return send(res, 200, { ok: true, file, backup, added, note: notes.join(' ') });
  } catch (err) { // the file is as it was
    return send(res, 409, { ok: false, error: err.message });
  }
}

async function writeConfig(res, body, ctx) {
  const patch = {};
  for (const key of ['codex', 'onboarded']) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== 'boolean') return send(res, 400, { ok: false, error: `${key} must be true or false` });
    patch[key] = body[key];
  }
  if (!Object.keys(patch).length) return send(res, 400, { ok: false, error: 'nothing to change' });
  const before = { ...ctx.config };
  try { await ctx.setConfig(patch); } catch (err) { return send(res, 500, { ok: false, error: err.message }); }
  const { codex = false, onboarded = false } = { ...before, ...patch };
  return send(res, 200, { ok: true, config: { codex, onboarded } });
}

const WRITES = {
  '/api/setup/hooks': (res, body, ctx) => writeHooks(res, body, ctx),
  '/api/setup/config': writeConfig,
};

/** Answers every /api/setup path. Resolves true when the request was one of them. */
export async function setupRoutes(req, res, ctx) {
  const [path, query] = req.url.split('?');
  if (path !== '/api/setup' && !path.startsWith('/api/setup/')) return false;

  if (Object.hasOwn(WRITES, path)) {
    if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' });
    if (!mayWrite(req, ctx)) {
      req.resume();
      return send(res, 403, { error: 'forbidden' });
    }
    let text;
    try { text = await readBody(req); } catch { return true; } // nobody is left to answer
    if (text === null) return send(res, 403, { error: 'forbidden' });
    let body = null;
    try { body = JSON.parse(text); } catch { /* answered below */ }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { ok: false, error: 'the body is not a JSON object' });
    return WRITES[path](res, body, ctx);
  }

  // the server has checked the Host of every request already; this costs nothing and guards the token
  if (![`127.0.0.1:${ctx.port}`, `localhost:${ctx.port}`].includes(req.headers.host)) return send(res, 403, { error: 'forbidden' });
  if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
  if (path === '/api/setup') return send(res, 200, setupState(ctx));
  if (path === '/api/setup/preview') {
    const tool = new URLSearchParams(query).get('tool');
    if (!TOOL_NAMES.includes(tool)) return send(res, 400, { error: 'unknown tool' });
    try { return send(res, 200, previewHooks(tool, { env: ctx.env, port: ctx.port })); } catch (err) {
      return send(res, 409, { error: err.message });
    }
  }
  return send(res, 404, {});
}

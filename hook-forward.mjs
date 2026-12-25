// Passes a hook's payload on to the dashboard, for the hooks that must be a command: Claude Code's
// SessionStart, and every Codex hook (--app codex).
// It never prints and always exits 0: a hook must not disturb the session.
import { request } from 'node:http';

process.on('uncaughtException', () => process.exit(0));

const LIMIT = 2000; // ms, for everything together
// --port is written into the hook when the dashboard was installed on another port
const flag = process.argv.indexOf('--port');
const port = Number(flag > 0 ? process.argv[flag + 1] : process.env.CCDASH_PORT) || 58431;
const app = process.argv.indexOf('--app');
const codex = app > 0 && process.argv[app + 1] === 'codex';
const chunks = [];
const giveUp = setTimeout(() => process.exit(0), LIMIT); // in case stdin is never closed

process.stdin.on('error', () => process.exit(0));
process.stdin.on('data', chunk => chunks.push(chunk));
process.stdin.on('end', () => {
  clearTimeout(giveUp);
  let body = Buffer.concat(chunks);
  if (codex) body = Buffer.from(JSON.stringify({ ...JSON.parse(body), _app: 'codex' })); // not JSON: exits above
  // node:http and a natural exit: process.exit() right after fetch can crash Node on Windows
  const req = request({
    host: '127.0.0.1', port, path: '/hook', method: 'POST', agent: false,
    headers: { 'Content-Type': 'application/json', 'Content-Length': body.length },
  });
  const left = LIMIT - 100 - process.uptime() * 1000;
  const abort = setTimeout(() => req.destroy(), Math.max(50, Math.min(1000, left)));
  req.on('response', res => res.resume());
  req.on('error', () => {});
  req.on('close', () => clearTimeout(abort));
  req.end(body);
});

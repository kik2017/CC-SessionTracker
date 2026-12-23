// SessionStart cannot be an HTTP hook, so this command hook passes its payload on.
// It never prints and always exits 0: a hook must not disturb the session.
import { request } from 'node:http';

process.on('uncaughtException', () => process.exit(0));

// --port is written into the hook when the dashboard was installed on another port
const flag = process.argv.indexOf('--port');
const port = Number(flag > 0 ? process.argv[flag + 1] : process.env.CCDASH_PORT) || 58431;
const chunks = [];
const giveUp = setTimeout(() => process.exit(0), 2000); // in case stdin is never closed

process.stdin.on('error', () => process.exit(0));
process.stdin.on('data', chunk => chunks.push(chunk));
process.stdin.on('end', () => {
  clearTimeout(giveUp);
  const body = Buffer.concat(chunks);
  // node:http and a natural exit: process.exit() right after fetch can crash Node on Windows
  const req = request({
    host: '127.0.0.1', port, path: '/hook', method: 'POST', agent: false,
    headers: { 'Content-Type': 'application/json', 'Content-Length': body.length },
  });
  const abort = setTimeout(() => req.destroy(), 1000);
  req.on('response', res => res.resume());
  req.on('error', () => {});
  req.on('close', () => clearTimeout(abort));
  req.end(body);
});

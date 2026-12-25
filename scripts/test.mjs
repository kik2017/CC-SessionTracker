#!/usr/bin/env node
// Runs the project's own tests: every test/*.test.mjs, and nothing else.
// A bare `node --test` also picks up *.test.js files in folders that are not ours (rendered media,
// git worktrees), and a quoted pattern is only understood from Node 21 on, so the files are named
// here. Extra arguments go to node, for example: npm test -- --test-name-pattern=codex
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const tests = fs.readdirSync(path.join(root, 'test')).filter(n => n.endsWith('.test.mjs')).sort().map(n => path.join('test', n));
const run = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...tests], { cwd: root, stdio: 'inherit' });
process.exit(run.status ?? 1);

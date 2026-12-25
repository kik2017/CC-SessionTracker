// The notes for a GitHub release come from CHANGELOG.md. Nothing here touches the network.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { entries, releaseNotes, repoUrl } from '../scripts/release-notes.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const REPO = 'https://example.test/someone/thing';
const LOG = [
  '# Changelog', '',
  '## 1.2.0 (2030-01-02)', '',
  '- A first thing.',
  '- A long thing that goes on',
  '  over a second line.', '',
  '## 1.1.0 (2030-01-01)', '',
  '- The very first version.', '',
].join('\r\n');

test('release notes: a version\'s items, with wrapped lines joined', () => {
  assert.deepEqual(entries(LOG).map(e => e.version), ['1.2.0', '1.1.0']);
  const notes = releaseNotes(LOG, '1.2.0', REPO);
  assert.match(notes, /^## What changed\n\n- A first thing\.\n- A long thing that goes on over a second line\.\n\n## Download and run\n/);
  assert.ok(!notes.includes('The very first version'), 'only the asked version');
  assert.ok(!notes.includes('\r'));
  assert.ok(notes.endsWith(`**Full Changelog**: ${REPO}/compare/v1.1.0...v1.2.0\n`));
});

test('release notes: the oldest version has no compare link', () => {
  const notes = releaseNotes(LOG, '1.1.0', REPO);
  assert.match(notes, /- The very first version\./);
  assert.ok(!notes.includes('Full Changelog'));
});

test('release notes: a version with no entry, or an empty one, is an error', () => {
  assert.throws(() => releaseNotes(LOG, '9.9.9', REPO), /no entry for 9\.9\.9/);
  assert.throws(() => releaseNotes('## 2.0.0 (2030-02-01)\n\n## 1.0.0\n\n- x\n', '2.0.0', REPO), /is empty/);
});

test('release notes: the version in package.json has an entry in CHANGELOG.md', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.match(repoUrl(pkg), /^https:\/\/github\.com\/[^/]+\/[^/]+$/);
  const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'release-notes.mjs'), 'v' + pkg.version], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^## What changed\n\n- /);
  const missing = spawnSync(process.execPath, [path.join(root, 'scripts', 'release-notes.mjs'), '0.0.0-none'], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no entry for 0\.0\.0-none/);
  assert.equal(missing.stdout, '');
});

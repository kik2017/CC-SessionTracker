#!/usr/bin/env node
// Writes the notes for a GitHub release from that version's entry in CHANGELOG.md.
//   node scripts/release-notes.mjs 0.2.0 > notes.md
// It stops with an error when the changelog has no entry for the version, so a release cannot be
// published with empty notes. What was checked on real machines is not known here: add that to the
// release page by hand afterwards.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// The versions in a changelog, newest first, each with its lines. A wrapped line is joined to the
// item it continues, because GitHub shows a line break in a release note as a line break.
export function entries(changelog) {
  const found = [];
  for (const line of String(changelog).split(/\r?\n/)) {
    const head = /^##\s+v?(\d+\.\d+\.\d+\S*)/.exec(line);
    if (head) { found.push({ version: head[1], lines: [] }); continue; }
    const entry = found[found.length - 1];
    if (!entry || !line.trim()) continue;
    if (/^\s/.test(line) && entry.lines.length) entry.lines[entry.lines.length - 1] += ' ' + line.trim();
    else entry.lines.push(line.trimEnd());
  }
  return found;
}

export function releaseNotes(changelog, version, repo) {
  const all = entries(changelog);
  const at = all.findIndex(e => e.version === version);
  if (at < 0) throw new Error(`CHANGELOG.md has no entry for ${version}. Add "## ${version} (date)" with what changed.`);
  if (!all[at].lines.length) throw new Error(`The entry for ${version} in CHANGELOG.md is empty.`);
  const before = all[at + 1];
  const out = [
    '## What changed',
    '',
    ...all[at].lines,
    '',
    '## Download and run',
    '',
    'Each archive below carries the official Node.js runtime, the dashboard and a launcher, so there is ' +
      `nothing else to install. Choose the file for your computer and follow the [quick start](${repo}#quick-start).`,
    '',
    '`SHA256SUMS.txt` lists the checksum of every archive. The packages are not signed. This is an ' +
      'unofficial fan project, not affiliated with or endorsed by Anthropic or OpenAI.',
  ];
  if (before) out.push('', `**Full Changelog**: ${repo}/compare/v${before.version}...v${version}`);
  return out.join('\n') + '\n';
}

export function repoUrl(pkg) {
  const url = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || '';
  return url.replace(/^git\+/, '').replace(/\.git$/, '');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const version = (process.argv[2] || pkg.version).replace(/^v/, '');
  try {
    process.stdout.write(releaseNotes(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'), version, repoUrl(pkg)));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

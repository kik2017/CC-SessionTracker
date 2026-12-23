// Builds the portable packages: the official Node.js program, the app and a launcher, one archive per platform.
//
//   node scripts/package.mjs                          all six, into dist/
//   node scripts/package.mjs host                     the one for this computer
//   node scripts/package.mjs linux-x64 darwin-arm64   some of them
//
// Node is downloaded from nodejs.org and checked against that release's SHASUMS256.txt. No dependencies:
// the little zip and tar reading and writing needed is below.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync, gunzipSync, gzipSync, inflateRawSync } from 'node:zlib';

const NODE_VERSION = '24.24.0'; // the Node.js LTS release put into the packages
const BASE = `https://nodejs.org/dist/v${NODE_VERSION}`;
const TARGETS = ['win-x64', 'win-arm64', 'linux-x64', 'linux-arm64', 'darwin-x64', 'darwin-arm64'];
const TEXT = /\.(mjs|js|json|md|html|css|svg|txt)$|(^|\/)LICENSE$/;

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = path.join(root, 'dist');
const cache = path.join(dist, 'cache', `v${NODE_VERSION}`);
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const sha256 = data => createHash('sha256').update(data).digest('hex');

// ---- Node.js ----

async function fetchFile(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

let sums;
async function nodeArchive(name) {
  sums ??= (await fetchFile(`${BASE}/SHASUMS256.txt`)).toString('utf8');
  const expected = sums.split('\n').map(l => l.trim().split(/\s+/)).find(([, file]) => file === name)?.[0];
  if (!expected) throw new Error(`${name} is not listed in SHASUMS256.txt`);
  const kept = path.join(cache, name);
  if (fs.existsSync(kept)) {
    const data = fs.readFileSync(kept);
    if (sha256(data) === expected) return data;
  }
  console.log(`downloading ${BASE}/${name}`);
  const data = await fetchFile(`${BASE}/${name}`);
  if (sha256(data) !== expected) throw new Error(`${name}: checksum does not match SHASUMS256.txt`);
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(kept, data);
  return data;
}

function fromZip(zip, wanted) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const found = new Map();
  for (let at = zip.readUInt32LE(end + 16), i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const [method, size] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20)];
    const [nameLength, extra, comment] = [28, 30, 32].map(o => zip.readUInt16LE(at + o));
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    if (wanted.includes(name)) {
      const local = zip.readUInt32LE(at + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const body = zip.subarray(start, start + size);
      found.set(name, method === 0 ? body : inflateRawSync(body));
    }
    at += 46 + nameLength + extra + comment;
  }
  return found;
}

function fromTarGz(archive, wanted) {
  const tar = gunzipSync(archive);
  const found = new Map();
  const field = (at, from, length) => tar.toString('utf8', at + from, at + from + length).split('\0')[0];
  for (let at = 0; at + 512 <= tar.length && tar[at];) {
    const size = parseInt(field(at, 124, 12), 8) || 0;
    const prefix = field(at, 345, 155);
    const name = (prefix ? `${prefix}/` : '') + field(at, 0, 100);
    if (wanted.includes(name)) found.set(name, tar.subarray(at + 512, at + 512 + size));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return found;
}

// The Node program and its licence, out of the official archive.
async function runtime(target) {
  const windows = target.startsWith('win');
  const folder = `node-v${NODE_VERSION}-${target}`;
  const archive = await nodeArchive(`${folder}.${windows ? 'zip' : 'tar.gz'}`);
  const program = `${folder}/${windows ? 'node.exe' : 'bin/node'}`;
  const licence = `${folder}/LICENSE`;
  const found = (windows ? fromZip : fromTarGz)(archive, [program, licence]);
  if (found.size !== 2) throw new Error(`${folder}: the Node program or licence is not where it was expected`);
  return [
    { name: `runtime/${windows ? 'node.exe' : 'node'}`, data: found.get(program), mode: 0o755 },
    { name: 'runtime/LICENSE', data: found.get(licence), mode: 0o644 },
  ];
}

// ---- the app and its launcher ----

function files(relative) {
  const full = path.join(root, relative);
  if (!fs.statSync(full).isDirectory()) return [relative];
  return fs.readdirSync(full).sort().flatMap(n => files(`${relative.replace(/\/$/, '')}/${n}`));
}

function file(source, name = source, mode = 0o644) {
  let data = fs.readFileSync(path.join(root, source));
  if (TEXT.test(source)) data = Buffer.from(data.toString('utf8').replace(/\r\n/g, '\n'));
  return { name, data, mode };
}

function launcher(target) {
  if (target.startsWith('win')) {
    const lines = [
      '@echo off',
      'rem Started with no words, as by a double click: run the dashboard and open the page.',
      'if "%~1"=="" goto double',
      '"%~dp0runtime\\node.exe" "%~dp0app\\cli.mjs" %*',
      'exit /b %errorlevel%',
      ':double',
      '"%~dp0runtime\\node.exe" "%~dp0app\\cli.mjs" start --open',
      'if errorlevel 1 pause',
    ];
    return { name: 'cc-dashboard.cmd', data: Buffer.from(`${lines.join('\r\n')}\r\n`), mode: 0o755 };
  }
  const lines = [
    '#!/bin/sh',
    '# Runs the dashboard with the Node.js in this folder, also when started through a symbolic link.',
    'self=$0',
    'while [ -h "$self" ]; do',
    '  here=$(CDPATH= cd -P -- "$(dirname -- "$self")" && pwd)',
    '  self=$(readlink "$self")',
    '  case $self in /*) ;; *) self=$here/$self ;; esac',
    'done',
    'here=$(CDPATH= cd -P -- "$(dirname -- "$self")" && pwd)',
    'exec "$here/runtime/node" "$here/app/cli.mjs" "$@"',
  ];
  return { name: 'cc-dashboard', data: Buffer.from(`${lines.join('\n')}\n`), mode: 0o755 };
}

// ---- archives ----

const CRC = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// A fixed-size record from [value, bytes] pairs, little endian.
function record(...fields) {
  const out = Buffer.alloc(fields.reduce((n, [, bytes]) => n + bytes, 0));
  let at = 0;
  for (const [value, bytes] of fields) {
    out.writeUIntLE(value >>> 0, at, bytes);
    at += bytes;
  }
  return out;
}

function zip(entries, when) {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1);
  const date = ((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const packed = deflateRawSync(entry.data, { level: 9 });
    // needed version, flags (UTF-8 names), method (deflate), time, date, checksum, sizes, name length
    const shared = [[20, 2], [0x0800, 2], [8, 2], [time, 2], [date, 2], [crc32(entry.data), 4], [packed.length, 4], [entry.data.length, 4], [name.length, 2], [0, 2]];
    parts.push(record([0x04034b50, 4], ...shared), name, packed);
    directory.push(record([0x02014b50, 4], [0x0314, 2], ...shared, [0, 2], [0, 2], [0, 2], [(0o100000 | entry.mode) * 0x10000, 4], [offset, 4]), name);
    offset += 30 + name.length + packed.length;
  }
  const size = directory.reduce((n, b) => n + b.length, 0);
  const end = record([0x06054b50, 4], [0, 2], [0, 2], [entries.length, 2], [entries.length, 2], [size, 4], [offset, 4], [0, 2]);
  return Buffer.concat([...parts, ...directory, end]);
}

function tarGz(entries, when) {
  const blocks = [];
  for (const entry of entries) {
    const header = Buffer.alloc(512);
    const put = (text, at, length) => header.write(text, at, length, 'utf8');
    const octal = (n, at, length) => put(`${n.toString(8).padStart(length - 1, '0')}\0`, at, length);
    if (Buffer.byteLength(entry.name) > 100) throw new Error(`name too long for the archive: ${entry.name}`);
    put(entry.name, 0, 100);
    octal(entry.mode, 100, 8);
    octal(0, 108, 8);
    octal(0, 116, 8);
    octal(entry.data.length, 124, 12);
    octal(Math.floor(when.getTime() / 1000), 136, 12);
    put('        0', 148, 9); // the checksum is taken with its own field blank; "0" is the type, a file
    put('ustar\x0000', 257, 8);
    const checksum = header.reduce((n, byte) => n + byte, 0);
    put(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8);
    blocks.push(header, entry.data, Buffer.alloc((512 - (entry.data.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]), { level: 9 });
}

// ---- build ----

const host = `${process.platform === 'win32' ? 'win' : process.platform}-${process.arch}`;
const asked = process.argv.slice(2).map(t => (t === 'host' ? host : t));
const unknown = asked.filter(t => !TARGETS.includes(t));
if (unknown.length) {
  console.error(`unknown target: ${unknown.join(', ')}. Choose from: ${TARGETS.join(', ')}, host`);
  process.exit(1);
}

const app = [...pkg.files.flatMap(files), 'package.json'].map(f => file(f, `app/${f}`));
const documents = [file('README.md'), file('LICENSE')];
const checksums = [];
fs.mkdirSync(dist, { recursive: true });
for (const target of asked.length ? asked : TARGETS) {
  const folder = `${pkg.name}-${pkg.version}-${target}`;
  const entries = [launcher(target), ...documents, ...await runtime(target), ...app]
    .map(e => ({ ...e, name: `${folder}/${e.name}` }));
  const windows = target.startsWith('win');
  const name = `${folder}.${windows ? 'zip' : 'tar.gz'}`;
  const archive = (windows ? zip : tarGz)(entries, new Date());
  fs.writeFileSync(path.join(dist, name), archive);
  checksums.push(`${sha256(archive)}  ${name}`);
  console.log(`dist/${name}  ${(archive.length / 1e6).toFixed(1)} MB`);
}
fs.writeFileSync(path.join(dist, 'SHA256SUMS.txt'), `${checksums.join('\n')}\n`);

// The three 3D charts of Jarvis mode (SCHEMA.md section 5, "3D panels"), on the same 2D canvas as the
// rest. Every height, position and figure comes from `hud`; grids, frames and ticks are decoration
// and carry no number. The only words drawn are tags, tool names and the fixed labels.
// A camera drifts only while something is working (SCHEMA.md 9.12; IDLE_DRIFT below).
// Colours come from show-theme.js (SCHEMA.md section 6).
'use strict';
(() => {

const MONO = 'Consolas, ui-monospace, monospace';
const SANS = 'system-ui, "Segoe UI", sans-serif';
const T = window.ShowTheme;
const DEG = Math.PI / 180;
const NONE = [];
// The cameras' pace while no node is working, against 1 while something is: 0 holds the three-quarter view.
const IDLE_DRIFT = 0;

/* ---------- helpers, the same as the other instruments use ---------- */

const px = (hud, n) => Math.max(9, n * hud.u);
// No label is set smaller than this: 10px on a Wide canvas 1600px wide. One is dropped instead.
const smallest = hud => px(hud, 12);
// 16 units where there is room, less where `room` asks for it, never under the smallest
const labelSize = (hud, room) => Math.max(smallest(hud), Math.min(px(hud, 16), room));
const mono = (size, weight = 400) => `${weight} ${size}px ${MONO}`;
const sans = size => `700 ${size}px ${SANS}`;
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
// What the tree is doing (9.7); worked out from the totals until the host says.
const stateOf = hud => hud.state ?? (hud.totals.waiting ? 'waiting' : hud.totals.working ? 'working' : 'idle');
// Something is working: in a wait too, as long as another node still is.
const moving = hud => { const state = stateOf(hud); return !hud.finale && (state === 'working' || (state === 'waiting' && hud.totals.working > 0)); };
const pace = hud => (moving(hud) ? 1 : IDLE_DRIFT);
// how far to move towards a new value this frame: about 300 ms to settle. Offline, not at all.
const rate = hud => (stateOf(hud) === 'offline' ? 0 : hud.reducedMotion ? 1 : 1 - Math.exp(-hud.dt / 0.09));
const ease = (from, to, k) => (from === undefined || Math.abs(to - from) < 0.002 ? to : from + (to - from) * k);
// short enough to be over before the host stops repainting a panel whose data has just changed
const flash = (hud, at, seconds = 0.35) => clamp(1 - (hud.time - at) / seconds);
// Lite power and reduced motion fix the camera for good
const still = hud => hud.power === 'lite' || !!hud.reducedMotion;
// whether the camera is moving; when it is not, only new data needs a repaint
const drifting = hud => !still(hud) && stateOf(hud) !== 'offline' && pace(hud) > 0;
const stampBase = hud => `${stateOf(hud)}|${moving(hud)}|${hud.power}|${hud.frame}|${hud.mode}|${!!hud.reducedMotion}`;
const plural = (n, word) => (n === 1 ? word : word + 'S');
const played = hud => clamp(hud.progress ?? 1);

// Rounded down, always: a figure may be too low but never too high.
function compact(n) {
  if (n < 1000) return String(Math.floor(n));
  const [unit, size] = n < 1e6 ? ['k', 1e3] : n < 1e9 ? ['M', 1e6] : ['B', 1e9];
  return (Math.floor(n * 10 / size) / 10).toFixed(1) + unit;
}

function clockText(seconds) {
  const s = Math.max(0, Math.floor(seconds)), two = v => String(v).padStart(2, '0');
  const tail = `${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
  return s < 3600 ? tail : `${Math.floor(s / 3600)}:${tail}`;
}

const widths = new Map();
function measure(ctx, font, text, spacing = 0) {
  const key = `${font}|${spacing}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    if (widths.size > 600) widths.clear();
    ctx.font = font;
    ctx.letterSpacing = spacing + 'px';
    w = ctx.measureText(text).width;
    ctx.letterSpacing = '0px';
    widths.set(key, w);
  }
  return w;
}

function write(ctx, text, x, y, font, color, align = 'left', alpha = 1) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.globalAlpha = alpha;
  ctx.fillText(text, x, y);
  ctx.globalAlpha = 1;
}

// The panel's label at the left and one figure with its word at the right. The word goes before the
// figure does; a box too narrow for the label keeps only its picture. Returns where the plot may start.
function header(ctx, hud, r, label, figure, word) {
  let size = px(hud, 22), spacing = 2 * Math.min(1, hud.u);
  let labelW = measure(ctx, mono(size, 600), label, spacing);
  if (labelW > r.w) {
    size = Math.max(smallest(hud), size * r.w / labelW);
    spacing = 0;
    labelW = measure(ctx, mono(size, 600), label, spacing);
  }
  if (labelW > r.w) return r.y;
  const baseline = r.y + size * 0.9;
  ctx.textBaseline = 'alphabetic';
  ctx.letterSpacing = spacing + 'px';
  write(ctx, label, r.x, baseline, mono(size, 600), T.text2);
  ctx.letterSpacing = '0px';
  if (!figure) return r.y + size * 1.3;

  const room = r.w - labelW - size * 0.6;
  let big = Math.max(size, Math.min(34 * hud.u, r.h * 0.36));
  const small = Math.max(smallest(hud), size * 0.72);
  if (measure(ctx, sans(big), figure) + (word ? measure(ctx, mono(small), word) + small * 0.35 : 0) > room) big = size;
  let x = r.x + r.w;
  const y = r.y + big * 0.8;
  if (word && measure(ctx, sans(big), figure) + measure(ctx, mono(small), word) + small * 0.35 <= room) {
    write(ctx, word, x, y, mono(small), T.text2, 'right');
    x -= measure(ctx, mono(small), word) + small * 0.35;
  }
  if (measure(ctx, sans(big), figure) > room) return r.y + size * 1.3;
  write(ctx, figure, x, y, sans(big), T.text, 'right');
  return r.y + Math.max(size * 1.3, big * 0.95);
}

/* ---------- colour ---------- */

const mixes = new Map();
const channel = (hex, i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);

// `t` of the way from one colour to another: a shaded face that is still opaque.
function mix(from, to, t) {
  const key = from + to + t;
  let css = mixes.get(key);
  if (!css) mixes.set(key, css = `rgb(${[0, 1, 2].map(i => Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * t)).join(',')})`);
  return css;
}
// A block's front and side. CORE's pale ice turns grey when mixed into the panel, so its faces deepen
// towards the theme's deep ice instead.
const faces = color => (color === T.core
  ? [mix(T.iceDeep, color, 0.5), T.iceDeep]
  : [mix(T.panel, color, 0.65), mix(T.panel, color, 0.38)]);

/* ---------- the 3D kit ---------- */

// Model axes: x to the right, y up, z away. The model turns about the vertical axis (`yaw`; negative
// shows its left side), is seen from `tilt` above, in perspective from `far` units off its middle.
function view(tilt, far) {
  return { ct: Math.cos(tilt), st: Math.sin(tilt), far, far0: far, c: 1, s: 0, k: 1, ox: 0, oy: 0, fx: 0, fy: 0, X: 1, Z: 1, key: '' };
}
function turn(v, yaw) { v.c = Math.cos(yaw); v.s = Math.sin(yaw); }

// The camera's angle. It drifts from the three-quarter view `rest`, so nothing jumps when work begins, and
// is back there when it stops. Offline it stays where it is. `drift(t)` is the angle t seconds in; `memory`
// is the panel's own.
function camera(memory, hud, rest, drift) {
  if (still(hud)) return rest;
  if (stateOf(hud) === 'offline') return memory.yaw ?? rest;
  if (!pace(hud)) {
    memory.t = 0;
    memory.at = undefined;
    return (memory.yaw = rest);
  }
  memory.t = (memory.t ?? 0) + Math.max(0, hud.time - (memory.at ?? hud.time)) * pace(hud);
  memory.at = hud.time;
  return (memory.yaw = drift(memory.t));
}

function project(v, x, y, z, out) {
  const x1 = x * v.c + z * v.s, z1 = z * v.c - x * v.s;
  const y2 = y * v.ct + z1 * v.st, z2 = z1 * v.ct - y * v.st;
  const p = v.far / (v.far + z2);
  out.x = v.ox + x1 * p * v.k;
  out.y = v.oy - y2 * p * v.k;
  out.z = z2;
  out.p = p;
  return out;
}

const point = () => ({ x: 0, y: 0, z: 0, p: 1 });
const A = point(), B = point(), C = point(), D = point();

// The box a model covers on screen at scale 1, over every one of `yaws`: floor half-sizes (X, Z),
// heights y0 to y1. The eye backs off as the floor grows, so the perspective stays much the same.
const span = { x0: 0, x1: 0, y0: 0, y1: 0 };
function extent(v, shape, X, yaws) {
  const Z = shape.z ?? X;
  v.X = X; v.Z = Z;
  v.far = v.far0 * Math.max(1, Math.sqrt(Math.hypot(X, Z) / shape.ref));
  v.k = 1; v.ox = 0; v.oy = 0;
  span.x0 = span.y0 = Infinity;
  span.x1 = span.y1 = -Infinity;
  for (const yaw of yaws) {
    turn(v, yaw);
    for (let i = 0; i < 8; i++) {
      project(v, i & 1 ? X : -X, i & 2 ? shape.y1 : shape.y0, i & 4 ? Z : -Z, A);
      span.x0 = Math.min(span.x0, A.x); span.x1 = Math.max(span.x1, A.x);
      span.y0 = Math.min(span.y0, A.y); span.y1 = Math.max(span.y1, A.y);
    }
  }
  return (span.x1 - span.x0) / (span.y1 - span.y0);
}

// Fits a model into w x h less the margins. Heights are fixed; the floor's half-width is solved for,
// within shape.lo to shape.hi, so that a wide panel gets a wide floor rather than empty sides. Done
// once per size, so the plot never breathes as it turns.
function fit(v, key, w, h, shape, yaws, left, right, top, bottom) {
  if (v.key === key) return;
  v.key = key;
  const wide = Math.max(1, w - left - right), high = Math.max(1, h - top - bottom);
  let lo = shape.lo, hi = shape.hi;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (extent(v, shape, mid, yaws) < wide / high) lo = mid; else hi = mid;
  }
  extent(v, shape, lo, yaws);
  v.k = Math.max(1, Math.min(wide / (span.x1 - span.x0), high / (span.y1 - span.y0)));
  v.fx = left + wide / 2 - v.k * (span.x0 + span.x1) / 2;
  v.fy = top + high / 2 - v.k * (span.y0 + span.y1) / 2;
}

const swings = (rest, swing) => [-1, -0.5, 0, 0.5, 1].map(t => rest + swing * t);
const stroke = hud => Math.max(1, 1.5 * hud.u);

function segment(ctx, v, x1, y1, z1, x2, y2, z2, color, alpha, width = 1) {
  project(v, x1, y1, z1, C);
  project(v, x2, y2, z2, D);
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(C.x, C.y);
  ctx.lineTo(D.x, D.y);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function quad(ctx, v, x1, y1, z1, x2, y2, z2, x3, y3, z3, x4, y4, z4) {
  ctx.beginPath();
  project(v, x1, y1, z1, A); ctx.moveTo(A.x, A.y);
  project(v, x2, y2, z2, A); ctx.lineTo(A.x, A.y);
  project(v, x3, y3, z3, A); ctx.lineTo(A.x, A.y);
  project(v, x4, y4, z4, A); ctx.lineTo(A.x, A.y);
  ctx.closePath();
}

/* ---------- labels ---------- */

// boxes already written on in this panel, four numbers each
const taken = [];
function claim(r, x, y, w, h) {
  if (x < r.x - 0.5 || y < r.y - 0.5 || x + w > r.x + r.w + 0.5 || y + h > r.y + r.h + 0.5) return false;
  for (let i = 0; i < taken.length; i += 4) {
    if (x < taken[i] + taken[i + 2] && x + w > taken[i] && y < taken[i + 1] + taken[i + 3] && y + h > taken[i + 1]) return false;
  }
  // the next label keeps a character's width off the sides of this one
  taken.push(x - h * 0.7, y, w + h * 1.4, h);
  return true;
}

// Names for points along an edge of a model, set as one column at the panel's edge (`side` -1 left,
// 1 right) in the points' own order, each as near its point as their height allows, with a leader in
// `lead(i)`. `ends` holds the projected points, the topmost first. `text` writes the name of point i at
// (x, y). Where there is not room for all, `rank()` gives the points in order of importance and the
// last of them go unnamed; without it the first points matter most.
const ends = [];
function column(ctx, r, top, n, side, size, wide, lead, text, rank) {
  if (!n) return;
  const line = size * 0.95, high = r.y + r.h - top;
  const count = Math.min(n, Math.max(1, Math.floor(high / line)));
  const shown = count < n && rank ? rank().slice(0, count).sort((a, b) => a - b) : Array.from({ length: count }, (_, i) => i);
  const first = ends[shown[0]].y, last = ends[shown[count - 1]].y;
  const gap = count > 1 ? Math.max(line, (last - first) / (count - 1)) : 0;
  const start = clamp((first + last) / 2 - gap * (count - 1) / 2, top + line / 2, Math.max(top + line / 2, r.y + r.h - line / 2 - gap * (count - 1)));
  const x = side < 0 ? r.x + wide : r.x + r.w - wide;
  ctx.textBaseline = 'middle';
  for (let i = 0; i < count; i++) {
    const at = shown[i], end = ends[at], y = start + gap * i;
    ctx.strokeStyle = lead(at);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x - side * 3, y);
    ctx.lineTo(x - side * size * 0.6, y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    text(at, x, y);
  }
}

// an agent's tag ending at x: the tag, then its colour in the shape of its tool's mark; a failed one has its
// cross first
const tagRoom = (size, tagW, failed) => tagW + size * 0.9 + (failed ? size : 0);
function agentTag(ctx, tag, app, failed, x, y, size, tagW) {
  const swatch = size * 0.62;
  T.mark(ctx, app, x - swatch / 2, y, swatch, T.agentColor(tag));
  write(ctx, tag, x - size * 0.9, y, mono(size), T.text, 'right');
  if (failed) T.glyph(ctx, 'failed', x - tagW - size * 1.4, y, size * 0.7);
}
const agentOf = (hud, tag) => (hud.agents ?? NONE).find(a => a.tag === tag);
const hasFailed = (hud, tag) => agentOf(hud, tag)?.status === 'failed';
// an agent whose tag is kept longest: the focus one, and any that is working, waiting or has failed
const busy = (hud, a) => !!a && (a === hud.focus || a.status === 'working' || a.status === 'waiting' || a.status === 'failed');
// indices 0 .. n-1, the busy agents first and then by how much each has done
const byImportance = (n, isBusy, done) => Array.from({ length: n }, (_, i) => i)
  .sort((a, b) => isBusy(b) - isBusy(a) || done(b) - done(a));

/* ---------- activity terrain: one ridge of records per agent, across the shown span ---------- */

function terrain() {
  const SLICES = 32, ROWS = 10, Z = 1, H = 1.2;
  // every ridge stands on the same low footing, so a quiet row is a sheet; counts rise above it
  const FOOT = 0.14, TICK = 0.26;
  const REST = -20 * DEG, SWING = 12 * DEG, DRIFT = swings(REST, SWING), HELD = [REST];
  const SHAPE = { y0: 0, y1: H, z: Z, lo: 1, hi: 8, ref: 2.3 };
  const v = view(28 * DEG, 5);
  let byTag = new Map(), rows = [], peak = 0, scale = 0;
  let list = null, last = null, fullAt = -Infinity, from = -1, countedAxis = -1, fresh = true, eye = {};

  // Where the newest record now falls, coarsely: in live the axis shifts as the run grows.
  function axis(hud) {
    const history = hud.history, newest = history?.[history.length - 1];
    return newest && typeof hud.along === 'function' ? Math.round(hud.along(newest.clock) * 128) : -1;
  }

  function rowFor(tag) {
    let row = byTag.get(tag);
    if (!row) byTag.set(tag, row = { tag, cells: new Int32Array(SLICES), shown: new Float32Array(SLICES), total: 0, z: undefined, agent: null });
    return row;
  }

  // Only what was appended is counted; once a second everything is, since the live axis moves as the
  // run grows and old records drop off the front of the history. True when the counts changed.
  function count(hud) {
    const history = hud.history ?? NONE, along = hud.along;
    const now = axis(hud), moved = now !== countedAxis && history[history.length - 1] === last;
    countedAxis = now;
    let start = 0;
    if (!moved && history === list && last && hud.time - fullAt < 1 && hud.time >= fullAt) {
      let i = history.length - 1;
      while (i >= 0 && history[i] !== last) i--;
      if (i >= 0) {
        start = i + 1;
        if (start === history.length) return false;
      }
    }
    if (!start) {
      for (const row of byTag.values()) { row.cells.fill(0); row.total = 0; }
      fullAt = hud.time;
    }
    list = history;
    last = history[history.length - 1] ?? null;
    if (typeof along !== 'function') return true;
    // what happened before the shown span has no slice of it
    const since = (hud.span?.start ?? -Infinity) - 1000;
    for (let i = start; i < history.length; i++) {
      const record = history[i];
      if (record.clock < since) continue;
      const t = along(record.clock);
      if (!(t >= 0)) continue;
      const row = rowFor(record.tag);
      row.cells[Math.min(SLICES - 1, Math.floor(t * SLICES))]++;
      row.total++;
    }
    return true;
  }

  // every agent has a row; past ten, the ten with the most records, still in the agents' order
  function pick(agents) {
    const all = [];
    for (const a of agents) {
      if (a.kind === 'workflow') continue;
      const row = rowFor(a.tag);
      row.agent = a;
      all.push(row);
    }
    if (all.length > ROWS) {
      const most = new Set([...all].sort((a, b) => b.total - a.total).slice(0, ROWS));
      rows = all.filter(row => most.has(row));
    } else rows = all;
    peak = 0;
    for (const row of rows) for (const c of row.cells) peak = Math.max(peak, c);
  }

  // the first row is the farthest; few rows keep to the middle rather than spread to the edges
  const depthOf = (i, n) => Z - (i + 0.5 + (Math.max(n, 4) - n) / 2) * 2 * Z / Math.max(n, 4);

  return {
    reset() { byTag = new Map(); rows = []; scale = 0; list = last = null; fullAt = -Infinity; from = -1; countedAxis = -1; fresh = true; eye = {}; },
    stamp(hud) {
      if (drifting(hud)) return hud.time;
      const history = hud.history ?? NONE;
      let tags = '';
      for (const a of hud.agents ?? NONE) tags += `${a.tag}${a.status},`;
      return `${stampBase(hud)}|${history.length}|${history[history.length - 1]?.seq}|${axis(hud)}|${Math.round(played(hud) * 300)}|${hud.focus?.tag}|${tags}`;
    },
    draw(ctx, hud, r) {
      const agents = hud.agents ?? NONE;
      if (count(hud) || from !== agents.length) { from = agents.length; pick(agents); }
      const top = header(ctx, hud, r, 'ACTIVITY TERRAIN', peak ? compact(peak) : '', 'PEAK') + 2;
      const high = r.y + r.h - top;
      if (high < 30) return;

      const k = fresh ? 1 : rate(hud), n = rows.length, held = still(hud);
      fresh = false;
      const size = labelSize(hud, Math.min(high * 0.12, high / (Math.max(n, 1) * 0.95)));
      const tagW = measure(ctx, mono(size), 'CORE');
      const room = tagRoom(size, tagW, rows.some(row => row.agent?.status === 'failed'));
      fit(v, `${r.w}|${high}|${size}|${room}|${held}`, r.w, high, SHAPE, held ? HELD : DRIFT, room + size * 0.9, 3, 2, 3);
      const X = v.X;
      v.ox = r.x + v.fx;
      v.oy = top + v.fy;

      turn(v, camera(eye, hud, REST, t => REST + SWING * Math.sin(t * Math.PI * 2 / 24)));

      // the floor, quiet: its outline and a few lines along the rows
      for (let i = 0; i <= 4; i++) segment(ctx, v, -X, 0, -Z + Z * i / 2, X, 0, -Z + Z * i / 2, T.grid, 1);
      for (const x of [-X, X]) segment(ctx, v, x, 0, -Z, x, 0, Z, T.grid, 1);

      // the replay gate: a line across the floor where the replay has reached, a tick up at each end
      const replay = hud.mode === 'replay', cursor = -X + 2 * X * played(hud), thin = Math.max(1, hud.u);
      if (replay) {
        segment(ctx, v, cursor, 0, -Z, cursor, 0, Z, T.silver, 0.8, thin);
        segment(ctx, v, cursor, 0, Z, cursor, TICK, Z, T.silver, 0.8, thin);
      }

      scale = ease(scale || undefined, Math.max(1, peak), k);
      for (let i = 0; i < n; i++) {
        const row = rows[i], z = row.z = ease(row.z, depthOf(i, n), k), color = T.agentColor(row.tag);
        for (let s = 0; s < SLICES; s++) row.shown[s] = ease(row.shown[s], row.cells[s], k);
        // a single record beside a tall peak still lifts the line by a pixel or two
        const least = 1.6 / v.k;
        const height = s => FOOT + (row.shown[s] > 0.01 ? Math.max(least, (H - FOOT) * Math.min(1, row.shown[s] / scale)) : 0);
        const crest = () => {
          project(v, -X, height(0), z, A);
          ctx.moveTo(A.x, A.y);
          for (let s = 0; s < SLICES; s++) {
            project(v, -X + 2 * X * (s + 0.5) / SLICES, height(s), z, A);
            ctx.lineTo(A.x, A.y);
          }
          project(v, X, height(SLICES - 1), z, A);
          ctx.lineTo(A.x, A.y);
        };

        // Glass, thinning from this row's highest point down to its foot. The foot slopes on screen,
        // so the gradient runs square to it rather than straight down.
        let tallest = FOOT;
        for (let s = 0; s < SLICES; s++) tallest = Math.max(tallest, height(s));
        project(v, -X, 0, z, A);
        project(v, X, 0, z, B);
        const length = Math.hypot(B.x - A.x, B.y - A.y) || 1, nx = (B.y - A.y) / length, ny = (A.x - B.x) / length;
        project(v, 0, tallest, z, C);
        project(v, 0, 0, z, D);
        const rise = Math.max(1, (C.x - D.x) * nx + (C.y - D.y) * ny);
        const glass = ctx.createLinearGradient(A.x, A.y, A.x + nx * rise, A.y + ny * rise);
        glass.addColorStop(0, T.alpha(color, 0.2));
        glass.addColorStop(1, T.alpha(color, 0.48));
        ctx.beginPath();
        crest();
        project(v, X, 0, z, A); ctx.lineTo(A.x, A.y);
        project(v, -X, 0, z, A); ctx.lineTo(A.x, A.y);
        ctx.closePath();
        ctx.fillStyle = glass;
        ctx.fill();

        ctx.beginPath();
        crest();
        ctx.strokeStyle = color;
        ctx.lineWidth = stroke(hud);
        ctx.lineJoin = 'round';
        ctx.stroke();
      }

      if (replay) segment(ctx, v, cursor, 0, -Z, cursor, TICK, -Z, T.silver, 1, thin);

      for (let i = 0; i < n; i++) project(v, -X, 0, rows[i].z, ends[i] ??= point());
      column(ctx, r, top, n, -1, size, room, i => T.alpha(T.agentColor(rows[i].tag), 0.45), (i, x, y) => {
        const row = rows[i];
        agentTag(ctx, row.tag, row.agent?.app, row.agent?.status === 'failed', x, y, size, tagW);
      }, () => byImportance(n, i => busy(hud, rows[i].agent), i => rows[i].total));
    },
  };
}

/* ---------- tool matrix: calls of each tool by each agent, as a field of bars ---------- */

function bars3d() {
  const TOOLS = 6, DEEP = 8, Z = 1, H = 1.7;
  const REST = -28 * DEG, SWING = 12 * DEG, DRIFT = swings(REST, SWING), HELD = [REST];
  const SHAPE = { y0: 0, y1: H, z: Z, lo: 1.4, hi: 6, ref: 2.6 };
  const v = view(30 * DEG, 5.2);
  let columns = [], rows = [], cells = [], most = 0, calls = 0, scale = 0;
  let matrix = null, primed = false, eye = {};
  let toolState = new Map(), tagState = new Map(), cellState = new Map(), fresh = true;
  // the matrix is a new object exactly when a call is added, so a number per object tells them apart
  const ids = new WeakMap();
  let made = 0;

  const remember = (map, key, make) => map.get(key) ?? (map.set(key, make()), map.get(key));

  function read(m) {
    matrix = m;
    columns = []; rows = []; cells = []; most = 0; calls = 0;
    const tools = m?.tools ?? NONE, tags = m?.agents ?? NONE, counts = m?.counts ?? NONE;
    const own = tags.map((tag, i) => (counts[i] ?? NONE).reduce((a, b) => a + (b || 0), 0));
    for (const n of own) calls += n;
    for (let j = 0; j < Math.min(TOOLS, tools.length); j++) {
      const state = remember(toolState, tools[j], () => ({ name: tools[j], x: undefined, row: 0, total: 0 }));
      state.total = 0;
      for (let i = 0; i < tags.length; i++) state.total += counts[i]?.[j] || 0;
      columns.push(state);
    }
    const busiest = new Set(tags.map((tag, i) => i).sort((a, b) => own[b] - own[a]).slice(0, DEEP));
    for (let i = 0; i < tags.length; i++) {
      if (!busiest.has(i)) continue;
      const row = remember(tagState, tags[i], () => ({ tag: tags[i], z: undefined, total: 0 }));
      row.total = own[i];
      rows.push(row);
      for (let j = 0; j < columns.length; j++) {
        const n = counts[i]?.[j] || 0;
        const cell = remember(cellState, tags[i] + '\n' + columns[j].name, () => ({ shown: 0, count: primed ? 0 : n, at: -Infinity }));
        cell.next = n;
        cell.row = row;
        cell.tool = columns[j];
        cells.push(cell);
        most = Math.max(most, n);
      }
    }
  }

  // the most used tool stands farthest from the eye, on the right, so it hides the least
  const slots = () => Math.max(columns.length, 4);
  const across = j => v.X - (j + 0.5 + (slots() - columns.length) / 2) * 2 * v.X / slots();
  const depthOf = i => Z - (i + 0.5 + (Math.max(rows.length, 4) - rows.length) / 2) * 2 * Z / Math.max(rows.length, 4);

  return {
    reset() {
      matrix = null; columns = []; rows = []; cells = []; most = calls = scale = 0; primed = false; fresh = true; eye = {};
      toolState = new Map(); tagState = new Map(); cellState = new Map();
    },
    stamp(hud) {
      if (drifting(hud)) return hud.time;
      const m = hud.toolMatrix;
      if (m && !ids.has(m)) ids.set(m, ++made);
      let states = '';
      for (const a of hud.agents ?? NONE) states += `${a.tag}${a.status},`;
      return `${stampBase(hud)}|${m ? ids.get(m) : 0}|${hud.focus?.tag}|${states}`;
    },
    draw(ctx, hud, r) {
      const m = hud.toolMatrix ?? null;
      if (m !== matrix) read(m);
      const top = header(ctx, hud, r, 'TOOL MATRIX', calls ? compact(calls) : '', plural(calls, 'CALL')) + 2;
      const high = r.y + r.h - top;
      if (high < 30) return;

      const k = fresh ? 1 : rate(hud), held = still(hud);
      fresh = false;
      const size = labelSize(hud, Math.min(high * 0.11, high / (Math.max(rows.length, columns.length, 1) * 0.95)));
      const tagW = measure(ctx, mono(size), 'CORE');
      // each tool's name and total, shortened to fit its column
      const nameRoom = Math.min(size * 8.5, r.w * 0.28);
      let widest = 0;
      for (const tool of columns) {
        const figure = ' ' + compact(tool.total);
        let name = tool.name;
        const long = () => measure(ctx, mono(size), name) + measure(ctx, mono(size, 600), figure);
        while (name.length > 3 && long() > nameRoom) name = name.replace(/.…?$/, '…');
        tool.text = name;
        tool.figure = figure;
        widest = Math.max(widest, long());
      }
      // the columns' room in whole characters, so a total growing by a digit seldom resizes the plot
      const names = Math.ceil(widest / (size * 0.6)) * size * 0.6;
      const room = tagRoom(size, tagW, rows.some(row => hasFailed(hud, row.tag)));
      fit(v, `${r.w}|${high}|${size}|${names}|${room}|${held}`, r.w, high, SHAPE, held ? HELD : DRIFT, room + size * 0.9, names + size * 0.8, 2, 3);
      const X = v.X;
      v.ox = r.x + v.fx;
      v.oy = top + v.fy;
      turn(v, camera(eye, hud, REST, t => REST + SWING * Math.sin(t * Math.PI * 2 / 24)));

      // the floor, a tile per place
      const nx = columns.length ? slots() : TOOLS, nz = Math.max(rows.length, 4);
      for (let i = 0; i <= nx; i++) segment(ctx, v, -X + 2 * X * i / nx, 0, -Z, -X + 2 * X * i / nx, 0, Z, T.grid, 1);
      for (let i = 0; i <= nz; i++) segment(ctx, v, -X, 0, -Z + 2 * Z * i / nz, X, 0, -Z + 2 * Z * i / nz, T.grid, 1);

      for (let j = 0; j < columns.length; j++) columns[j].x = ease(columns[j].x, across(j), k);
      for (let i = 0; i < rows.length; i++) rows[i].z = ease(rows[i].z, depthOf(i), k);
      scale = ease(scale || undefined, Math.max(1, most), k);

      // back to front: farthest row first, and within it from the right, away from the eye
      cells.sort((a, b) => b.row.z - a.row.z || b.tool.x - a.tool.x);
      const bx = Math.min(X / slots() * 0.7, 0.3), bz = Math.min(Z / Math.max(rows.length, 4), 0.28) * 0.74;
      for (const cell of cells) {
        if (cell.count !== cell.next) { if (primed && cell.next > cell.count) cell.at = hud.time; cell.count = cell.next; }
        cell.shown = ease(cell.shown, cell.count, k);
        const x = cell.tool.x, z = cell.row.z;
        const tall = cell.shown > 0.01 ? Math.max(2 / v.k, H * Math.min(1, cell.shown / scale)) : 0;
        if (!tall) continue;
        const color = T.agentColor(cell.row.tag), lit = flash(hud, cell.at);
        const x0 = x - bx, x1 = x + bx, z0 = z - bz, z1 = z + bz;
        // solid blocks in the row's colour: the top whole, the front and side in shade
        const [front, side] = faces(color);
        const face = fill => {
          ctx.fillStyle = fill;
          ctx.fill();
          if (!lit) return;
          ctx.fillStyle = T.alpha(T.text, 0.5 * lit);
          ctx.fill();
        };
        quad(ctx, v, x0, 0, z0, x0, 0, z1, x0, tall, z1, x0, tall, z0);
        face(side);
        quad(ctx, v, x0, 0, z0, x1, 0, z0, x1, tall, z0, x0, tall, z0);
        face(front);
        quad(ctx, v, x0, tall, z0, x1, tall, z0, x1, tall, z1, x0, tall, z1);
        face(color);
      }
      primed = true;

      // tool names with their totals off the front edge, the most used at the top; tags off the side
      for (let j = 0; j < columns.length; j++) project(v, columns[j].x, 0, -Z, ends[j] ??= point());
      column(ctx, r, top, columns.length, 1, size, widest, () => T.borderHi, (j, x, y) => {
        const tool = columns[j];
        write(ctx, tool.text, x, y, mono(size), T.iris);
        write(ctx, tool.figure, x + measure(ctx, mono(size), tool.text), y, mono(size, 600), T.text);
      });
      for (let i = 0; i < rows.length; i++) project(v, -X, 0, rows[i].z, ends[i] ??= point());
      column(ctx, r, top, rows.length, -1, size, room, i => T.alpha(T.agentColor(rows[i].tag), 0.45),
        (i, x, y) => agentTag(ctx, rows[i].tag, agentOf(hud, rows[i].tag)?.app, hasFailed(hud, rows[i].tag), x, y, size, tagW),
        () => byImportance(rows.length, i => busy(hud, agentOf(hud, rows[i].tag)), i => rows[i].total));
    },
  };
}

/* ---------- agent space: runtime, tokens and depth of every agent, in a turning cube ---------- */

function cube() {
  const Y = 1, REST = -35 * DEG, TURN = 48;   // seconds for one turn
  const TURNS = Array.from({ length: 36 }, (_, i) => i * 10 * DEG), HELD = [REST];
  const SHAPE = { y0: -Y, y1: Y, lo: 1.1, hi: 2.8, ref: 1.8 };
  const v = view(14 * DEG, 5);
  // corners: bit 0 is x, bit 1 is z, bit 2 is y; corner 0 is where the three axes start
  const corners = Array.from({ length: 8 }, point);
  const EDGES = [[0, 1], [0, 2], [0, 4], [1, 3], [1, 5], [2, 3], [2, 6], [4, 5], [4, 6], [3, 7], [5, 7], [6, 7]];
  const members = [], order = [], spots = [], levels = [], writes = [];
  const bounds = { x: 0, y: 0, w: 0, h: 0 }, label = { x: 0, y: 0, slot: 0 };
  let places = new WeakMap(), axes = [{}, {}, {}], fresh = true, eye = {};

  function edge(ctx, hud, i) {
    const [a, b] = EDGES[i], axis = i < 3, z = (corners[a].z + corners[b].z) / 2;
    ctx.strokeStyle = axis ? T.borderHi : T.cubeFrame;
    ctx.globalAlpha = z > 0 ? 0.75 : 1;
    ctx.lineWidth = axis ? stroke(hud) : 1;
    ctx.beginPath();
    ctx.moveTo(corners[a].x, corners[a].y);
    ctx.lineTo(corners[b].x, corners[b].y);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // A free place for a label beside the point (x, y): first on the preferred side on its own line,
  // then across, then lines further off. `memory` keeps the last one, so a label does not hop about
  // while its old place stays free. False when there is none.
  const LINES = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5];
  function spotAt(memory, slot, x, y, wide, size, gap, left, lift) {
    const lines = LINES[slot >> 1], out = gap + Math.abs(lines) * size * 0.3;
    const atLeft = slot & 1 ? !left : left;
    label.x = clamp(atLeft ? x - out - wide : x + out, bounds.x, Math.max(bounds.x, bounds.x + bounds.w - wide));
    label.y = y + (lift + lines) * size * 0.98;
    label.slot = slot;
    if (!claim(bounds, label.x, label.y - size * 0.46, wide, size * 0.92)) return false;
    memory.slot = slot;
    return true;
  }
  function place(memory, x, y, wide, size, gap, left, lift = 0, slots = LINES.length * 2) {
    const old = memory.slot;
    if (old > 1 && old < slots && spotAt(memory, old, x, y, wide, size, gap, left, lift)) return true;
    for (let slot = 0; slot < slots; slot++) if (spotAt(memory, slot, x, y, wide, size, gap, left, lift)) return true;
    return false;
  }

  // the panel's colour laid thinly behind a label, so the box's lines do not strike it through
  function backing(ctx, wide, size) {
    const x = Math.max(bounds.x, label.x - 2);
    ctx.fillStyle = T.alpha(T.panel, 0.72);
    ctx.fillRect(x, label.y - size * 0.46, Math.min(bounds.x + bounds.w, label.x + wide + 2) - x, size * 0.92);
  }

  // an axis's name and largest value, written outwards from its far end
  function axisName(ctx, size, memory, end, name, value, color, lift) {
    const figure = value === '' ? '' : ' ' + value;
    const wide = measure(ctx, mono(size), name) + measure(ctx, mono(size, 600), figure);
    // no more than three lines from its axis, or it would name another: it is left out instead
    if (!place(memory, end.x, end.y, wide, size, size * 0.2, end.x < v.ox, lift, 14)) return;
    const x = label.x, y = label.y;
    writes.push(() => {
      label.x = x; label.y = y;
      backing(ctx, wide, size);
      write(ctx, name, x, y, mono(size), T.text2);
      write(ctx, figure, x + measure(ctx, mono(size), name), y, mono(size, 600), color);
    });
  }

  // the outline of the slice of the box at one depth
  function layer(ctx, z) {
    quad(ctx, v, -v.X, -Y, z, v.X, -Y, z, v.X, Y, z, -v.X, Y, z);
    ctx.fillStyle = T.alpha(T.grid, 0.22);
    ctx.fill();
    ctx.strokeStyle = T.grid;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  return {
    reset() { places = new WeakMap(); axes = [{}, {}, {}]; members.length = 0; fresh = true; eye = {}; },
    stamp(hud) {
      if (drifting(hud)) return hud.time;
      let agents = '';
      for (const a of hud.agents ?? NONE) {
        if (a.kind !== 'workflow') agents += `${a.tag},${a.status},${a.tokens},${Math.floor(a.elapsed || 0)},${a.depth};`;
      }
      return `${stampBase(hud)}|${hud.focus?.tag}|${agents}`;
    },
    draw(ctx, hud, r) {
      let longest = 0, richest = 0, deepest = 0;
      members.length = 0;
      levels.length = 0;
      for (const a of hud.agents ?? NONE) {
        if (a.kind === 'workflow') continue;
        members.push(a);
        longest = Math.max(longest, a.elapsed || 0);
        richest = Math.max(richest, a.tokens || 0);
        deepest = Math.max(deepest, a.depth || 0);
        levels[a.depth || 0] = true;
      }
      const n = members.length;
      const top = header(ctx, hud, r, 'AGENT SPACE', n ? String(n) : '', plural(n, 'AGENT')) + 2;
      const high = r.y + r.h - top;
      if (high < 30) return;

      const k = fresh ? 1 : rate(hud), held = still(hud);
      fresh = false;
      const size = labelSize(hud, high * 0.1);
      // the floor aims at four fifths of the width; the axis names reach the rest
      fit(v, `${r.w}|${high}|${size}|${held}`, r.w, high, SHAPE, held ? HELD : TURNS, r.w * 0.1, r.w * 0.1, size * 0.8, size * 0.9);
      const X = v.X, Z = v.Z;
      v.ox = r.x + v.fx;
      v.oy = top + v.fy;
      turn(v, camera(eye, hud, REST, t => REST + t * Math.PI * 2 / TURN));
      for (let i = 0; i < 8; i++) project(v, i & 1 ? X : -X, i & 4 ? Y : -Y, i & 2 ? Z : -Z, corners[i]);

      // floor grid, then the edges behind the middle
      for (let i = 1; i < 4; i++) {
        segment(ctx, v, -X + X * i / 2, -Y, -Z, -X + X * i / 2, -Y, Z, T.grid, 1);
        segment(ctx, v, -X, -Y, -Z + Z * i / 2, X, -Y, -Z + Z * i / 2, T.grid, 1);
      }
      for (let i = 0; i < EDGES.length; i++) if (corners[EDGES[i][0]].z + corners[EDGES[i][1]].z >= 0) edge(ctx, hud, i);
      const tick = 0.09;
      for (let i = 1; i < 4; i++) {
        const t = i / 2 - 1;
        segment(ctx, v, X * t, -Y, -Z, X * t, -Y + tick, -Z, T.borderHi, 1);
        segment(ctx, v, -X, Y * t, -Z, -X + tick, Y * t, -Z, T.borderHi, 1);
        segment(ctx, v, -X, -Y, Z * t, -X + tick, -Y, Z * t, T.borderHi, 1);
      }
      // a layer at each depth that has agents, farthest first
      for (let i = 0; i < levels.length; i++) {
        const d = v.c >= 0 ? levels.length - 1 - i : i;
        if (levels[d]) layer(ctx, -Z + 2 * Z * (deepest ? d / deepest : 0));
      }

      // Where each agent stands, eased, then painted farthest first. Runtime and tokens are on a
      // logarithmic scale: the root outweighs its agents many times over.
      const far = v2 => (v2 > 0 ? Math.log1p(v2) : 0);
      order.length = 0;
      for (let i = 0; i < n; i++) {
        const a = members[i];
        let at = places.get(a);
        if (!at) places.set(a, at = { x: undefined, y: undefined, z: undefined, slot: 0 });
        at.x = ease(at.x, -X + 2 * X * (longest > 0 ? far(a.elapsed) / far(longest) : 0), k);
        at.y = ease(at.y, -Y + 2 * Y * (richest > 0 ? far(a.tokens) / far(richest) : 0), k);
        at.z = ease(at.z, -Z + 2 * Z * (deepest ? (a.depth || 0) / deepest : 0), k);
        const spot = spots[i] ??= { head: point(), foot: point(), agent: null, memory: null };
        project(v, at.x, at.y, at.z, spot.head);
        project(v, at.x, -Y, at.z, spot.foot);
        spot.agent = a;
        spot.memory = at;
        order.push(spot);
      }
      order.sort((a, b) => b.head.z - a.head.z);

      const dot = clamp(high * 0.06, 4, 9 * Math.max(1, hud.u));
      const diamond = (x, y, rx, ry) => {
        ctx.beginPath();
        ctx.moveTo(x - rx, y);
        ctx.lineTo(x, y - ry);
        ctx.lineTo(x + rx, y);
        ctx.lineTo(x, y + ry);
        ctx.closePath();
      };
      for (const spot of order) {
        const { head, foot, agent } = spot, color = T.agentColor(agent.tag);
        const half = dot * head.p * 0.72;
        // the drop line and where it meets the floor, quietly in the agent's colour
        ctx.strokeStyle = T.alpha(color, 0.45);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(head.x, head.y);
        ctx.lineTo(foot.x, foot.y);
        ctx.stroke();
        diamond(foot.x, foot.y, half * 1.1, half * 0.45);
        ctx.fillStyle = T.alpha(color, 0.25);
        ctx.fill();
        ctx.stroke();

        // the node itself, as in the centrepiece: its tool in the core, its state on the rim
        T.node(ctx, agent, head.x, head.y, half * 0.85, { still: true });
        spot.half = half * 1.38;   // out to the rim
        spot.mark = Math.max(5.5, half * 0.8);
        if (agent === hud.focus) {
          ctx.strokeStyle = T.text;
          ctx.lineWidth = 1;
          ctx.strokeRect(head.x - spot.half * 1.35, head.y - spot.half * 1.35, spot.half * 2.7, spot.half * 2.7);
        }
      }
      for (let i = 0; i < EDGES.length; i++) if (corners[EDGES[i][0]].z + corners[EDGES[i][1]].z < 0) edge(ctx, hud, i);

      // Labels stay off the points, the header and each other. The axis names take their natural
      // places unless that would cost a tag; then the tags go first (the focus agent's, the busy
      // agents', the quiet ones by tokens) and an axis name with no room left is the thing left out.
      bounds.x = r.x; bounds.y = top; bounds.w = r.w; bounds.h = high;
      ctx.textBaseline = 'middle';

      const names = () => {
        axisName(ctx, size, axes[0], corners[1], 'RUNTIME · LOG', n ? clockText(longest) : '', T.silver, 0.75);
        axisName(ctx, size, axes[1], corners[4], 'TOKENS · LOG', n ? compact(richest) : '', T.copper, -0.75);
        axisName(ctx, size, axes[2], corners[2], 'DEPTH', n ? String(deepest) : '', T.ice, 0.75);
      };
      // false when there is no room for it
      const tag = spot => {
        const { head, agent } = spot, focused = agent === hud.focus;
        const font = mono(size, focused ? 600 : 400), wide = measure(ctx, font, agent.tag);
        if (!place(spot.memory, head.x, head.y, wide, size, spot.half + spot.mark * (focused ? 1.2 : 1) + 2, false)) return false;
        const x = label.x, y = label.y, led = LINES[label.slot >> 1] !== 0;
        writes.push(() => {
          if (led) {
            ctx.strokeStyle = T.alpha(T.agentColor(agent.tag), 0.6);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(head.x, head.y);
            ctx.lineTo(x > head.x ? x - 2 : x + wide + 2, y);
            ctx.stroke();
          }
          label.x = x; label.y = y;
          backing(ctx, wide, size);
          write(ctx, agent.tag, x, y, font, T.text);
        });
        return true;
      };
      const ranked = [...order].sort((a, b) => (b.agent === hud.focus) - (a.agent === hud.focus)
        || busy(hud, b.agent) - busy(hud, a.agent) || (b.agent.tokens || 0) - (a.agent.tokens || 0));
      // past eight agents only the busy ones are tagged, and no more than eight
      const wanted = ranked.slice(0, 8).filter(spot => n <= 8 || busy(hud, spot.agent));
      const arrange = namesFirst => {
        writes.length = 0;
        taken.length = 0;
        for (const { head, agent, half, mark } of order) {
          const side = half * (agent === hud.focus ? 2.7 : 2) + 2;
          taken.push(head.x - side / 2, head.y - side / 2, side, side);
          taken.push(head.x + half * 0.87 - mark / 2, head.y - half / 2 - mark / 2, mark, mark);
        }
        if (namesFirst) names();
        let all = true;
        for (const spot of wanted) all = tag(spot) && all;
        if (!namesFirst) names();
        return all;
      };
      if (!arrange(true)) arrange(false);
      for (const draw of writes) draw();
    },
  };
}

for (const [name, make] of Object.entries({ terrain, bars3d, cube })) {
  const panel = make();
  Show.panel?.(name, {
    fps: 15,
    reset: panel.reset,
    stamp: panel.stamp,
    draw(ctx, hud, r) { if (r.w >= 40 && r.h >= 28) panel.draw(ctx, hud, r); },
  });
}
})();

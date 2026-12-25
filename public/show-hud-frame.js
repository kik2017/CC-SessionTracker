// Jarvis mode's frame (SCHEMA.md sections 5 and 6): the panel boxes, the decoration around the stage and
// the canvas edge, the top strip, the callout on the focused agent and the reactions to what happens.
// Only the centrepiece glows: this file uses hairlines, flat fills and text, and its full-size layer
// stands still except while it reacts. Decoration never carries a number or a word.
// Nothing here moves by itself (SCHEMA.md 9.12): a reaction marks a real moment, uptime is a real clock,
// and the two marks that could move while nothing works are still unless the constants below say so.
'use strict';
(() => {

const T = window.ShowTheme;
const TAU = Math.PI * 2;
const SANS = 'system-ui, "Segoe UI", sans-serif';
const MONO = 'Consolas, ui-monospace, monospace';
// every rectangle that gets a box; 'top' is a plain deck and the stage has only corner ticks
const BOXED = ['logMain', 'logSnap', 'toolMix', 'roster', 'fleet', 'depth', 'throughput', 'timeline', 'activity', 'terrain', 'bars3d', 'cube'];
// live telemetry: the two panels with a header band and a rail down the left edge
const LIVE = { logMain: T.iris, roster: T.ice };
const MIX = [T.ice, T.steel, T.silver, T.borderHi, T.text3];   // model mix
const REACTION = 0.5;   // seconds a reaction lasts: the host's settle window is a little longer
// While no node is working:
const IDLE_DOT_BREATH = 0;      // how far the dot before the source label fades and returns, 0 to 1: 0 is steady
const IDLE_BRACKET_BREATH = 0;  // how much the waiting brackets breathe, against 1 while something works: 0 is still

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const easeOut = p => 1 - (1 - p) ** 3;
const size = (u, n) => Math.max(9, n * u);   // type never goes under 9px
const tint = (hex, a) => T.alpha(hex, Math.round(a * 100) / 100);   // rounded, so the colour cache stays small

// Rounded down, always: a figure may be too low but never too high.
function compact(n) {
  if (n < 1000) return String(Math.floor(n));
  const [name, one] = n < 1e6 ? ['K', 1e3] : n < 1e9 ? ['M', 1e6] : ['B', 1e9];
  const v = Math.floor(n * 10 / one) / 10;
  return (v < 100 ? v.toFixed(1).replace(/\.0$/, '') : String(Math.floor(v))) + name;
}
function duration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const pad = n => String(n).padStart(2, '0');
  if (s < 60) return s + 's';
  if (s < 3600) return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${pad(Math.floor(s / 60) % 60)}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor(s / 3600) % 24}h`;
}
function fitted(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  while (text.length > 1 && ctx.measureText(text + '…').width > max) text = text.slice(0, -1);
  return text + '…';
}
// What the tree is doing (9.7); worked out from the totals until the host says.
const stateOf = hud => hud.state ?? (hud.totals.waiting ? 'waiting' : hud.totals.working ? 'working' : 'idle');
// Ambient motion is allowed only while at least one node is working, in a wait too; never once a replay has
// ended.
const moving = hud => { const state = stateOf(hud); return !hud.finale && (state === 'working' || (state === 'waiting' && hud.totals.working > 0)); };

function line(ctx, points, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
}
function circle(ctx, x, y, r, color, width, from = 0, to = TAU) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), from, to);
  ctx.stroke();
}
function clipTo(ctx, r) {
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
  ctx.beginPath();
}

/* ---------- decoration, under the panels: all of it still ---------- */

// the targeting display's main radius; its brackets reach a little further and must stay on the stage,
// above the centre as well as at its sides
const radius = hud => Math.min(hud.rects.stage.w * 0.5, (hud.stageCentre.y - hud.rects.stage.y) * 0.98) / 1.09;

/* ---- circuit traces: thin lines with 45 degree bends and end dots, in from the sides of the stage ---- */

function random(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function traces(ctx, hud) {
  const { u, rects: { stage }, stageCentre: c } = hud;
  const next = random(11), between = (a, b) => (a + next() * (b - a)) * u;
  const portrait = hud.frame === 'portrait';
  const clear = radius(hud) * (portrait ? 1.2 : 1.32);   // stop short of the targeting display
  for (const dir of [1, -1]) {
    const edge = dir > 0 ? stage.x : stage.x + stage.w;
    for (const part of [0.05, 0.13, 0.22, 0.31, 0.69, 0.78, 0.87, 0.95]) {
      if (portrait && part > 0.6) continue;   // the two gauges are there
      const y = stage.y + stage.h * part, bend = between(12, 34), down = y < c.y ? 1 : -1;
      const y2 = y + bend * down, dy = y2 - c.y;
      const limit = Math.abs(dy) < clear ? Math.sqrt(clear * clear - dy * dy) : stage.w * 0.16;
      const stop = c.x - dir * limit;
      const x1 = edge + dir * between(16, 70), x2 = x1 + dir * bend;
      if ((stop - x2) * dir < 8 * u) continue;
      if (portrait && hud.credit && y < hud.credit.y + hud.credit.h + 2) continue;   // the credit stands there
      const x3 = dir > 0 ? Math.min(stop, x2 + between(40, 170)) : Math.max(stop, x2 - between(40, 170));
      const path = [[edge, y], [x1, y], [x2, y2], [x3, y2]];
      line(ctx, path, T.border, Math.max(0.75, 1.2 * u));
      for (const [x, at] of [path[0], path[3]]) {
        ctx.fillStyle = T.borderHi;
        ctx.beginPath();
        ctx.arc(x, at, Math.max(1.2, 2.2 * u), 0, TAU);
        ctx.fill();
      }
    }
  }
}

/* ---- the targeting display around the centrepiece: its inside stays clear ---- */

const OUTER = 0.6, INNER = 2.4;   // ring angles

function target(ctx, hud, stage) {
  const { u } = hud;
  const { x, y } = hud.stageCentre;
  const R = radius(hud), thin = Math.max(0.75, u);
  const radial = (a, from, to) => {
    ctx.moveTo(x + Math.cos(a) * from, y + Math.sin(a) * from);
    ctx.lineTo(x + Math.cos(a) * to, y + Math.sin(a) * to);
  };
  const stroke = (color, width) => { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); };
  ctx.save();
  clipTo(ctx, stage);

  // outer ring: a fine circle with dense graduations
  circle(ctx, x, y, R, T.border, Math.max(1, 2 * u));   // the principal ring
  ctx.beginPath();
  for (let i = 0; i < 180; i++) radial(OUTER + i * TAU / 180, R - 3 * u, R - (i % 5 ? 8 : 14) * u);
  stroke(T.border, thin);
  ctx.beginPath();
  for (let i = 0; i < 12; i++) radial(OUTER + i * TAU / 12, R - 3 * u, R - 19 * u);
  stroke(T.borderHi, Math.max(1, 2 * u));

  // the two rings nearest the centrepiece are ice, as the four markers are
  circle(ctx, x, y, R * 0.89, T.border, thin);
  for (const [from, to] of [[0.2, 0.95], [1.55, 1.75], [2.5, 3.0], [3.55, 4.35], [5.05, 5.2], [5.4, 5.95]]) {
    circle(ctx, x, y, R * 0.89, T.alpha(T.iceDeep, 0.75), Math.max(2, 5 * u), INNER + from, INNER + to);
    circle(ctx, x, y, R * 0.89 - 7 * u, T.borderHi, thin, INNER + from, INNER + to);
  }
  ctx.setLineDash([R * 0.064, R * 0.023]);
  circle(ctx, x, y, R * 0.815, T.alpha(T.ice, 0.45), Math.max(1, 2 * u), OUTER * 1.6, OUTER * 1.6 + TAU);
  ctx.setLineDash([]);

  // four cardinal brackets
  const marker = T.alpha(T.ice, 0.65);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2, c = Math.cos(a), s = Math.sin(a), out = R * 1.04;
    circle(ctx, x, y, out, marker, Math.max(2, 4 * u), a - 0.15, a + 0.15);
    ctx.beginPath();
    for (const end of [a - 0.15, a + 0.15]) radial(end, out, out - 18 * u);
    stroke(marker, Math.max(1, 1.8 * u));
    ctx.fillStyle = marker;
    ctx.beginPath();
    ctx.moveTo(x + c * (R * 1.015 - 4 * u), y + s * (R * 1.015 - 4 * u));
    ctx.lineTo(x + c * R * 1.085 - s * 9 * u, y + s * R * 1.085 + c * 9 * u);
    ctx.lineTo(x + c * R * 1.085 + s * 9 * u, y + s * R * 1.085 - c * 9 * u);
    ctx.fill();
  }

  // segmented arc assemblies to the left and right
  for (const mid of [0, Math.PI]) {
    for (const [r, width, dash, color] of [[1.15, 3, [26, 9], T.borderHi], [1.24, 1.5, [8, 5], T.border], [1.32, 6, [3, 9], T.border]]) {
      ctx.setLineDash(dash.map(d => d * u));
      circle(ctx, x, y, R * r, color, Math.max(1, width * u), mid - 0.55, mid + 0.55);
      ctx.setLineDash([]);
    }
    ctx.beginPath();
    for (let i = 0; i <= 24; i++) radial(mid - 0.6 + i * 0.05, R * 1.18, R * (i % 4 ? 1.2 : 1.215));
    stroke(T.border, thin);
  }
  ctx.restore();
}

// four broken corner brackets at the canvas edge
function corners(ctx, hud, whole, color) {
  const { u } = hud;
  const arm = Math.min(110 * u, Math.min(whole.w, whole.h) * 0.14);
  const at = Math.max(1.5, 2.5 * u), inset = at + 3.5 * u;
  for (const [cx, cy, dx, dy] of [[0, 0, 1, 1], [whole.w, 0, -1, 1], [0, whole.h, 1, -1], [whole.w, whole.h, -1, -1]]) {
    const p = (a, b) => [cx + dx * a, cy + dy * b];
    const thick = Math.max(1.5, 2 * u);
    line(ctx, [p(at, arm * 0.66), p(at, at), p(arm * 0.66, at)], color || T.borderHi, thick);
    line(ctx, [p(arm * 0.76, at), p(arm, at)], color || T.borderHi, thick);
    line(ctx, [p(at, arm * 0.76), p(at, arm)], color || T.borderHi, thick);
    line(ctx, [p(inset, arm * 0.4), p(inset, inset), p(arm * 0.4, inset)], color || T.border, 1);
  }
}

/* ---- the panel boxes ---- */

// a flat fill with a 1px edge; `cut` chamfers one top corner: 1 the right one, -1 the left one
function box(ctx, x0, y0, x1, y1, fill, cut = 0, chamfer = 0) {
  const l = Math.round(x0) + 0.5, t = Math.round(y0) + 0.5, r = Math.round(x1) - 0.5, b = Math.round(y1) - 0.5;
  ctx.beginPath();
  ctx.moveTo(cut < 0 ? l + chamfer : l, t);
  ctx.lineTo(cut > 0 ? r - chamfer : r, t);
  if (cut > 0) ctx.lineTo(r, t + chamfer);
  ctx.lineTo(r, b);
  ctx.lineTo(l, b);
  if (cut < 0) ctx.lineTo(l, t + chamfer);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function edge(ctx) {
  ctx.strokeStyle = T.border;
  ctx.lineWidth = 1;
  ctx.stroke();
}

// Each box reaches a few pixels outside its rectangle, into the gutter, so that the panel's own text
// never touches the edge.
function boxes(ctx, hud) {
  const { u, rects } = hud;
  const out = Math.max(3, Math.round(4 * u));
  const top = rects.top;
  if (top) {   // the command deck: no outline
    ctx.fillStyle = T.raised;
    ctx.fillRect(top.x - out, top.y - out, top.w + out * 2, top.h + out * 2);
  }
  for (const name of BOXED) {
    const r = rects[name];
    if (!r) continue;
    // the two gauges on the portrait stage turn a chamfered corner to the centrepiece
    const gauge = hud.frame === 'portrait' && (name === 'fleet' || name === 'toolMix');
    const side = !gauge ? 0 : name === 'fleet' ? 1 : -1;
    const wide = gauge ? Math.round(8 * u) : out;
    const x0 = r.x - (side < 0 ? wide : out), x1 = r.x + r.w + (side > 0 ? wide : out);
    const y0 = r.y - wide, y1 = r.y + r.h + out;
    box(ctx, x0, y0, x1, y1, gauge ? T.raised : T.panel, side, Math.round(18 * u));
    if (LIVE[name]) {
      const band = Math.round(Math.max(9, 22 * u) * 1.5);
      ctx.fillStyle = T.raised;
      ctx.fillRect(Math.round(x0), Math.round(y0), Math.round(x1) - Math.round(x0), Math.round(r.y + band) - Math.round(y0));
      ctx.fillStyle = LIVE[name];
      ctx.fillRect(Math.round(x0), Math.round(y0), Math.max(2, Math.round(Math.min(3 * u, Math.max(4, 4 * u)))), Math.round(y1) - Math.round(y0));
    }
    edge(ctx);   // the box's path is still current
  }
  const stage = rects.stage, s = 22 * u;
  const ticks = [[stage.x, stage.y, 1, 1], [stage.x + stage.w, stage.y, -1, 1]];
  // in portrait the gauges have the lower corners
  if (hud.frame !== 'portrait') ticks.push([stage.x, stage.y + stage.h, 1, -1], [stage.x + stage.w, stage.y + stage.h, -1, -1]);
  for (const [cx, cy, dx, dy] of ticks) {
    line(ctx, [[cx, cy + dy * s], [cx, cy], [cx + dx * s, cy]], T.borderHi, Math.max(1, 1.5 * u));
  }
}

/* ---- reactions: a ring from the centrepiece, and for trouble the edges light up ---- */

const MOMENTS = [['spawnBurst', T.status.working, false], ['finale', T.status.done, false],
  ['waiting', T.status.waiting, true], ['failure', T.status.failed, true]];   // the last one wins the corners

function reactions(ctx, hud, whole) {
  const { u, moments, time } = hud;
  const stage = hud.rects.stage, { x, y } = hud.stageCentre;
  const R = Math.min(stage.w, stage.h) * 0.5;
  let alarm = '';
  for (const [name, color, edges] of MOMENTS) {
    const p = (time - moments[name]) / REACTION;
    if (!(p >= 0 && p < 1)) continue;
    const fade = 1 - p;
    ctx.save();
    clipTo(ctx, stage);
    circle(ctx, x, y, R * (hud.reducedMotion ? 0.75 : easeOut(p)), tint(color, 0.75 * fade), Math.max(2, 4 * u));
    if (edges) {
      ctx.strokeStyle = tint(color, 0.6 * fade);
      ctx.lineWidth = Math.max(2, 3 * u);
      ctx.strokeRect(stage.x + 2 * u, stage.y + 2 * u, stage.w - 4 * u, stage.h - 4 * u);
      alarm = tint(color, fade);
    }
    ctx.restore();
  }
  if (alarm) corners(ctx, hud, whole, alarm);
}

// everything the still picture depends on
function layout(hud) {
  let key = `${hud.u} ${hud.stageCentre.x} ${hud.stageCentre.y}`;
  for (const name in hud.rects) {
    const r = hud.rects[name];
    if (r) key += ` ${name} ${r.x} ${r.y} ${r.w} ${r.h}`;
  }
  return key;
}

const frame = {
  fps: 30,
  stamp(hud) {
    const m = hud.moments;
    return `${stateOf(hud)} ${hud.frame} ${hud.mode} ${hud.power} ${hud.finale} ${hud.reducedMotion} ${layout(hud)} ${m.spawnBurst} ${m.failure} ${m.waiting} ${m.finale}`;
  },
  draw(ctx, hud, whole) {
    const stage = hud.rects.stage;
    traces(ctx, hud);
    target(ctx, hud, stage);
    boxes(ctx, hud);
    corners(ctx, hud, whole);
    reactions(ctx, hud, whole);
  },
};

/* ---------- the top strip ---------- */

// pieces of differently styled text as one line, shrunk to fit; `align` is 0 left, 0.5 centre
function words(ctx, pieces, x, y, max, align) {
  const set = (p, k) => {
    ctx.font = `${p.weight || 400} ${p.size * k}px ${p.family || MONO}`;
    ctx.letterSpacing = `${(p.space || 0) * k}px`;
  };
  // a piece is text, or an app's mark
  const wide = (p, k) => (p.mark ? p.size * 0.72 * k : ctx.measureText(p.text).width);
  const measure = k => pieces.reduce((sum, p) => { set(p, k); return sum + wide(p, k) + (p.gap || 0) * k; }, 0);
  let k = 1, width = measure(1);
  if (width > max) { k = max / width; width = measure(k); }
  let at = x - width * align;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  for (const p of pieces) {
    set(p, k);
    at += (p.gap || 0) * k;
    p.x = at;
    ctx.globalAlpha = p.alpha ?? 1;
    if (p.mark) T.mark(ctx, p.mark, at + p.size * 0.36 * k, y - p.size * 0.32 * k, p.size * 0.72 * k);
    else {
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, at, y);
    }
    ctx.globalAlpha = 1;
    at += wide(p, k);
  }
  ctx.letterSpacing = '0px';
  return at;   // where the line ends; each piece's `x` says where it began
}

// Where the picture comes from (9.9): the host's words when it gives them.
function sourceWords(hud) {
  if (typeof hud.source === 'string' && hud.source) return hud.source;
  if (stateOf(hud) === 'offline') return 'DISCONNECTED';
  if (hud.mode === 'live') return 'LIVE';
  if (hud.finale) return 'REPLAY ENDED';
  return 'REPLAY' + (hud.rate >= 0.1 ? ` ×${hud.rate >= 9.95 ? Math.round(hud.rate) : hud.rate.toFixed(1).replace(/\.0$/, '')}` : '');
}
// The dot says what a live tree is doing, in the status colours; grey when the server is lost.
function dotColor(hud) {
  if (hud.mode !== 'live') return T.silver;
  const state = stateOf(hud);
  return state === 'offline' ? T.text3 : T.status[state] ?? T.status.idle;
}
const dotBreathes = hud => IDLE_DOT_BREATH > 0 && !moving(hud) && stateOf(hud) !== 'offline' && !hud.reducedMotion;
const dotAlpha = hud => (dotBreathes(hud) ? 1 - IDLE_DOT_BREATH * (0.5 - 0.5 * Math.cos(hud.time * TAU / 3)) : 1);

// The source label, first on the top line, and after it what there is room for: the portrait header is one
// line, so uptime goes there. The label is drawn on its own and never shrunk, and is at least 14px on a
// canvas 1080px wide. `canvas` is the canvas's width.
function mark(ctx, hud, x, y, max, canvas, oneLine) {
  const { u } = hud;
  const live = hud.mode === 'live';
  const big = size(u, 22), label = Math.max(big, 14 * canvas / 1080);
  const end = words(ctx, [
    { text: '●', size: label, color: dotColor(hud), alpha: dotAlpha(hud) },
    // unspaced on the portrait line, so that the longest label still leaves room for the uptime
    { text: sourceWords(hud), size: label, weight: 600, space: oneLine ? 0 : 2 * u, gap: 9 * u, color: live ? T.text : T.silver },
  ], x, y, max, 0);
  const rest = oneLine ? { text: '· ' + duration(hud.uptime), size: big, gap: 12 * u, color: T.silver }
    : { text: '· AI CODING SESSION', size: big, weight: 600, space: 2 * u, gap: 10 * u, color: live ? T.text : T.silver };
  // left out rather than set in type too small to read
  ctx.font = `${rest.weight || 400} ${rest.size}px ${MONO}`;
  ctx.letterSpacing = `${rest.space || 0}px`;
  const need = ctx.measureText(rest.text).width + rest.gap;
  ctx.letterSpacing = '0px';
  const room = x + max - end;
  if (room >= need * 0.7) words(ctx, [rest], end, y, room, 0);
}

function uptime(ctx, hud, x, y, max) {
  const { u } = hud;
  words(ctx, [
    { text: 'UPTIME', size: size(u, 17), weight: 600, space: 2 * u, color: T.text2 },
    { text: duration(hud.uptime), size: size(u, 22), gap: 12 * u, color: T.silver },
  ], x, y, max, 0);
}

// models as one thin proportional strip with their names underneath
function modelMix(ctx, hud, x, y, width, rows, type, counts) {
  const { u, models } = hud;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `600 ${size(u, 14)}px ${MONO}`;
  ctx.letterSpacing = `${2 * u}px`;
  ctx.fillStyle = T.text2;
  // never down into its bar, where small canvases hold the type at 9px
  ctx.fillText('MODEL MIX', x + width, y + Math.min(rows[0], rows[1] - 2));
  ctx.letterSpacing = '0px';
  const top = y + rows[1], height = Math.max(2, 4 * u);
  ctx.fillStyle = T.border;
  ctx.fillRect(x, top, width, height);
  const total = models.reduce((sum, m) => sum + m.count, 0);
  if (!total) return;
  let at = x;
  models.forEach((m, i) => {
    const part = width * m.count / total;
    ctx.fillStyle = MIX[i % MIX.length];
    ctx.fillRect(at, top, Math.max(1, part - Math.max(1, 3 * u)), height);
    at += part;
  });
  const font = size(u, type), swatch = font * 0.24, after = 10 * u;       // a bar: a square would say Codex
  ctx.font = `400 ${font}px ${MONO}`;
  ctx.textAlign = 'left';
  const entries = models.map((m, i) => ({ text: counts ? `${m.name} ${m.count}` : m.name, color: MIX[i % MIX.length] }));
  const wide = e => swatch + 6 * u + ctx.measureText(e.text).width + after;
  let shown = 0, used = 0;
  // the gap after the last name is not needed
  while (shown < entries.length && used + wide(entries[shown]) - after <= width) used += wide(entries[shown++]);
  if (shown < entries.length) {
    while (shown && used + ctx.measureText('+9').width > width) used -= wide(entries[--shown]);
  }
  const rest = entries.length - shown;
  let left = x + width - used - (rest ? ctx.measureText('+9').width : -after);
  for (let i = 0; i < shown; i++) {
    const e = entries[i];
    ctx.fillStyle = e.color;
    ctx.fillRect(left, y + rows[2] - font * 0.72, swatch, font * 0.78);
    ctx.fillStyle = T.text2;
    ctx.fillText(e.text, left + swatch + 6 * u, y + rows[2]);
    left += wide(e);
  }
  if (rest) {
    ctx.fillStyle = T.text2;
    ctx.fillText('+' + rest, left, y + rows[2]);
  }
}

// Draws the three totals. The token counter's place goes to the host, which makes a button of it; once it is
// pressed, `under` is the baseline of the line below: tokens by app, which add up to the counter.
function headline(ctx, hud, x, y, max, big, under, type) {
  const { u, totals } = hud;
  const small = size(u, 22);
  const number = (text, color, gap) => ({ text, size: big, weight: 700, family: SANS, color, gap });
  const word = text => ({ text, size: small, weight: 600, space: 2 * u, gap: 10 * u, color: T.text2 });
  const counter = number(totals.tokens ? compact(totals.tokens) : '—', T.copper, 34 * u);
  const end = words(ctx, [
    number(String(totals.agents), T.text, 0), word(totals.agents === 1 ? 'AGENT' : 'AGENTS'),
    number(String(totals.working), totals.working ? T.status.working : T.text3, 34 * u), word('WORKING'),
    counter, word('TOKENS'),
  ], x, y, max, 0.5);
  top.tokensAt = { x: counter.x, y: y - big * 0.82, w: end - counter.x, h: big };
  if (!totals.apps) return;
  const font = size(u, type);
  const apps = () => totals.apps.flatMap(({ app, tokens }, i) => [
    { mark: app, size: font, gap: i ? 22 * u : 0 },
    { text: app.toUpperCase(), size: font, weight: 600, space: u, gap: 7 * u, color: T.text2 },
    { text: tokens ? compact(tokens) : '—', size: font * 1.1, weight: 600, gap: 7 * u, color: T.copper },
  ]);
  // under the counter where there is room for it there, else under the whole line
  const mid = (counter.x + end) / 2;
  words(ctx, apps(), Math.min(mid, x + max / 2 - Math.min(150 * u, max / 2)), under, max, 0.5);
}

// Which shape is which tool, and how many nodes of each: only where a run has both.
function toolKey(ctx, hud, x, y, max, font) {
  if (!hud.apps) return;
  words(ctx, hud.apps.flatMap(({ app, nodes }, i) => [
    { mark: app, size: font * 1.4, gap: i ? font * 1.5 : 0 },
    { text: app === 'codex' ? 'Codex' : 'Claude', size: font, weight: 600, gap: font * 0.5, color: T.text2 },
    { text: String(nodes), size: font, weight: 700, gap: font * 0.5, color: T.text },
  ]), x, y, max, 0);
}

const top = {
  tokensAt: null,   // where the token counter stands, for the host
  stamp(hud) {
    const t = hud.totals;
    return `${stateOf(hud)} ${hud.source} ${hud.frame} ${hud.mode} ${hud.power} ${hud.finale} ${hud.rate} ${hud.agents.length > 0} ` +
      `${t.agents} ${t.working} ${compact(t.tokens)} ${hud.apps?.map(a => a.app + a.nodes).join()} ${t.apps?.map(a => a.app + compact(a.tokens)).join()} ${hud.models.map(m => m.name + m.count).join()}`;
  },
  tick: hud => duration(hud.uptime) + (dotBreathes(hud) ? ` ${Math.floor(hud.time * 10)}` : ''),
  draw(ctx, hud, r) {
    const { u } = hud;
    if (!hud.agents.length) { top.tokensAt = null; return; }
    const pad = 10 * u, split = !!hud.totals.apps;
    const canvas = r.w + 2 * r.x;   // the strip runs the full width, a gutter in from each edge
    if (hud.frame === 'wide' && r.w / r.h >= 11) {   // everything on one row
      const side = Math.min(460 * u, r.w * 0.26);
      mark(ctx, hud, r.x + pad, r.y + r.h * (hud.apps ? 0.31 : 0.4), side, canvas);
      uptime(ctx, hud, r.x + pad, r.y + r.h * (hud.apps ? 0.59 : 0.72), side);
      toolKey(ctx, hud, r.x + pad, r.y + r.h * 0.9, side, Math.max(11, 20 * u));
      modelMix(ctx, hud, r.x + r.w - pad - side, r.y, side, [r.h * 0.26, r.h * 0.37, r.h * 0.72], 16, true);
      headline(ctx, hud, r.x + r.w / 2, r.y + r.h * (split ? 0.63 : 0.7), r.w - 2 * side - 60 * u, Math.max(18, 68 * u), r.y + r.h * 0.92, 18);
    } else {   // narrow or portrait: the headline gets its own row
      const mix = r.w * 0.42;
      mark(ctx, hud, r.x + pad, r.y + r.h * (hud.apps ? 0.19 : 0.22), r.w - mix - 3 * pad, canvas, true);
      toolKey(ctx, hud, r.x + pad, r.y + r.h * 0.385, r.w - mix - 3 * pad, Math.max(10, 17 * u));
      modelMix(ctx, hud, r.x + r.w - mix - pad, r.y, mix, [r.h * 0.13, r.h * 0.18, r.h * 0.36], 13, false);
      headline(ctx, hud, r.x + r.w / 2, r.y + r.h * (split ? 0.79 : hud.apps ? 0.9 : 0.88), r.w - 2 * pad, Math.max(18, (split ? (hud.apps ? 46 : 54) : hud.apps ? 56 : 62) * u), r.y + r.h * 0.97, 17);
    }
  },
};

/* ---------- the callout, over everything ---------- */

let placed = null;   // where the card was put for the current focus: it stays there

// amber double brackets around an agent that is waiting for the viewer; they breathe in Full power while
// something else is still working
function waitingBrackets(ctx, hud, at, rim) {
  const { u } = hud;
  // offline the host's clock has stopped, so the breath stands wherever it was
  const deep = hud.reducedMotion || hud.power === 'lite' || hud.finale ? 0   // a replay's end is at rest
    : moving(hud) || stateOf(hud) === 'offline' ? 1 : IDLE_BRACKET_BREATH;
  const breath = 0.5 + 0.5 * deep * Math.sin(hud.time * 2.2);
  for (const [half, alpha] of [[Math.max(17 * u, rim + 1) + 3 * u * breath, 1], [Math.max(28 * u, rim + 1 + 9 * u) + 5 * u * breath, 0.55]]) {
    const h = Math.max(7, half), lip = h * 0.45;
    for (const side of [-1, 1]) {
      line(ctx, [[at.x + side * (h - lip), at.y - h], [at.x + side * h, at.y - h], [at.x + side * h, at.y + h], [at.x + side * (h - lip), at.y + h]],
        tint(T.status.waiting, alpha * (0.65 + 0.35 * breath)), Math.max(1.2, 2.2 * u));
    }
  }
}

// how close point p comes to the straight line from a to b
function nearSegment(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1));
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}

// how far point p is from a rectangle
const apart = (p, x, y, width, height) => Math.hypot(p.x - clamp(p.x, x, x + width), p.y - clamp(p.y, y, y + height));
const CLEAR = 12;   // px between the card and the outer rim of the node it describes

// what a card there would hide: a finished node matters less than a busy one
const covered = (hud, agent, x, y, width, height) => hud.agents.reduce((sum, a) => (
  a !== agent && a.at && apart(a.at, x, y, width, height) < a.rim * 0.8 ? sum + (a.status === 'done' || a.status === 'idle' ? 0.6 : 1) : sum), 0);

// The card goes against a side of the stage, clear of its own node, where it hides as few others as possible
// and not the core, and among those spots nearest the node it describes.
function place(hud, agent, width, height, pad) {
  const { u, rects: { stage }, stageCentre, agents } = hud, at = agent.at;
  const top = stage.y + pad, clear = agent.rim + CLEAR + 5;   // a little over, so that it need not move again at once
  const foot = Math.max(top, Math.min(stage.y + stage.h * 0.97, hud.credit ? hud.credit.y - 6 : Infinity) - height);
  const heights = at ? [at.y - height - clear, at.y + clear, at.y - height / 2, ...Array.from({ length: 13 }, (_, k) => top + (foot - top) * k / 12)] : [top];
  const sides = !at || at.x >= stageCentre.x ? [true, false] : [false, true];
  let best = null;
  for (const right of sides) {
    const x = right ? stage.x + stage.w - width - pad : stage.x + pad;
    for (const wanted of heights) {
      const y = clamp(wanted, top, foot);
      // the middle of the targeting display, with the centrepiece in it, is worth four nodes
      const middle = apart(stageCentre, x, y, width, height) < Math.min(stage.w, stage.h) * 0.2;
      const hidden = covered(hud, agent, x, y, width, height) + (middle ? 4 : 0);
      const reach = at ? Math.hypot(x + width / 2 - at.x, y + height / 2 - at.y) : 0;
      // a leader that would run across the core is worse than hiding one finished node
      const across = at && nearSegment(stageCentre, at, { x: right ? x : x + width, y: y + pad }) < Math.min(stage.w, stage.h) * 0.12;
      const over = at && apart(at, x, y, width, height) < clear;
      const score = (over ? 1e6 : 0) + hidden * 10000 + (across ? 8000 : 0) + reach;
      if (!best || score < best.score) best = { score, right, x: Math.round(x), y: Math.round(y) };
    }
  }
  return best;
}

// a leader line, left out where it would run across another node
function leader(ctx, hud, points, color, agent) {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, 1.4 * hud.u);
  ctx.beginPath();
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i], dx = bx - ax, dy = by - ay, long = dx * dx + dy * dy;
    if (long < 0.01) continue;
    const gaps = [];
    for (const { at, rim } of hud.agents.filter(a => a !== agent && a.at)) {
      const mid = ((at.x - ax) * dx + (at.y - ay) * dy) / long, off = Math.hypot(ax + dx * mid - at.x, ay + dy * mid - at.y);
      const half = rim + 2;
      if (off < half) gaps.push([mid - Math.sqrt((half * half - off * off) / long), mid + Math.sqrt((half * half - off * off) / long)]);
    }
    let from = 0;
    for (const [open, shut] of [...gaps.sort((p, q) => p[0] - q[0]), [1, 1]]) {
      if (open > from) { ctx.moveTo(ax + dx * from, ay + dy * from); ctx.lineTo(ax + dx * Math.min(1, open), ay + dy * Math.min(1, open)); }
      from = Math.max(from, shut);
      if (from >= 1) break;
    }
  }
  ctx.stroke();
}

// In portrait the card has its own place: between the two gauges, under the centrepiece. The space runs
// from the foot of the style's safe box, which no node passes, to the chart strip; the type is made
// small enough for that. A name, when shown, goes beside the tag, so no line has to be dropped.
function dock(hud) {
  const { u, rects: { stage, fleet, toolMix }, stageCentre } = hud;
  const gauge = Math.round(8 * u), margin = Math.max(6, 8 * u);   // the gauges' boxes reach past their rects
  const left = fleet.x + fleet.w + gauge + margin, right = toolMix.x - gauge - margin;
  const safeFoot = stage.y + (stageCentre.y - stage.y) / 0.505;   // the host puts the centre at 50.5% of the box
  const top = safeFoot + 2, bottom = fleet.y + fleet.h + Math.max(3, Math.round(4 * u));   // level with the gauges' boxes
  const sizes = k => {
    const pad = 9 * u * k, titleSize = size(u * k, 28), font = size(u * k, 24), row = font * 1.2;
    return { pad, titleSize, font, row, height: Math.ceil(pad * 1.6 + titleSize + 3 * row) };
  };
  const width = Math.round(Math.min(270 * u, right - left));
  let k = Math.min(1, width / (270 * u)), s = sizes(k);
  while (s.height > bottom - top && k > 0.3) s = sizes(k -= 0.02);
  return { ...s, width, x: Math.round(stageCentre.x - width / 2), y: Math.floor(bottom - s.height) };
}

// up from the docked card to the node: straight, or with one 45 degree bend
// a line from a node starts outside its rim, on whichever stretch leaves it
function outside(points, off) {
  const [x, y] = points[0];
  while (points.length > 2 && Math.hypot(points[1][0] - x, points[1][1] - y) <= off) points.splice(1, 1);
  const [bx, by] = points[1], length = Math.hypot(bx - x, by - y) || 1, k = Math.min(off, length) / length;
  points[0] = [x + (bx - x) * k, y + (by - y) * k];
  return points;
}

function riser(ctx, hud, agent, card, color) {
  const { at } = agent, { u, stageCentre: c, rects: { stage } } = hud;
  const { x, y, width } = card;
  let from = clamp(at.x, x + 14 * u, x + width - 14 * u);
  // a node above the core: leave from the side of the card, not through the middle of the centrepiece
  if (at.y < c.y && Math.abs(at.x - c.x) < stage.w * 0.08) from = at.x >= c.x ? x + width - 14 * u : x + 14 * u;
  const bendY = at.y + Math.abs(at.x - from);
  const points = bendY < y - 6 * u ? [[at.x, at.y], [from, bendY], [from, y]] : [[at.x, at.y], [from, y]];
  outside(points, agent.rim + 3);
  leader(ctx, hud, points, color, agent);
  ctx.fillStyle = color;
  ctx.fillRect(from - 2.5 * u, y - 2.5 * u, 5 * u, 5 * u);
}

function callout(ctx, hud) {
  const agent = hud.focus;
  if (!agent) { placed = null; return; }
  const { u } = hud;
  const stage = hud.rects.stage, at = agent.at;
  const state = T.status[agent.status] ?? T.status.idle;
  const identity = agent.color || T.agentColor(agent.tag);
  const docked = hud.frame === 'portrait';
  let pad = 12 * u, titleSize = size(u, 28), font = size(u, 24), row = font * 1.26, width, height, x, y, right;

  if (docked) {
    ({ pad, titleSize, font, row, width, height, x, y } = dock(hud));
    if (at) riser(ctx, hud, agent, { x, y, width }, identity);
  } else {
    width = Math.round(clamp(270 * u, 132, Math.max(132, stage.w * 0.36)));
    height = Math.round(pad * 1.6 + titleSize + (3 + (agent.name ? 1 : 0)) * row);
    const key = `${hud.style} ${agent.tag} ${hud.agents.length} ${stage.x} ${stage.y} ${stage.w} ${stage.h} ${height} ${!!at}`;
    // It stays where it is until its own node drifts too close, or a busy one goes under it that need not;
    // then it slides to the next free spot, or steps there if sliding would take it across its node.
    const near = (px, py) => at && apart(at, px, py, width, height) < agent.rim + CLEAR + 0.5;
    if (placed?.key !== key) {
      placed = { key, at: hud.time, ...place(hud, agent, width, height, pad) };
      placed.now = { x: placed.x, y: placed.y };
    } else if (near(placed.x, placed.y)) Object.assign(placed, { at: hud.time }, place(hud, agent, width, height, pad));
    else if (at && Math.abs(hud.time - placed.at) > 1.5) {
      placed.at = hud.time;
      const hides = covered(hud, agent, placed.x, placed.y, width, height);
      if (hides >= 1) {
        const other = place(hud, agent, width, height, pad);
        if (covered(hud, agent, other.x, other.y, width, height) < hides) Object.assign(placed, other);
      }
    }
    const k = stateOf(hud) === 'offline' ? 0 : hud.reducedMotion ? 1 : 1 - Math.exp(-hud.dt / 0.08);
    for (const axis of ['x', 'y']) placed.now[axis] = Math.abs(placed[axis] - placed.now[axis]) < 1 ? placed[axis] : placed.now[axis] + (placed[axis] - placed.now[axis]) * k;
    if (near(placed.now.x, placed.now.y)) placed.now = { x: placed.x, y: placed.y };
    ({ right } = placed);
    ({ x, y } = placed.now);
  }

  if (at && !docked) {
    const side = right ? x : x + width, level = y + pad + titleSize * 0.5, off = agent.rim + 3;
    let points;
    if (at.x > x + 8 * u && at.x < x + width - 8 * u && (at.y < y || at.y > y + height)) {   // over or under it: straight
      points = [[at.x, at.y], [at.x, at.y < y ? y : y + height]];
    } else {   // an elbow: at 45 degrees to the card's title line, then flat into its edge
      const dx = side - at.x, dy = level - at.y, slant = Math.min(Math.abs(dx) * 0.8, Math.abs(dy));
      points = [[at.x, at.y], [at.x + Math.sign(dx) * slant, level], [side, level]];
    }
    outside(points, off);
    leader(ctx, hud, points, identity, agent);
    const [ex, ey] = points.at(-1);
    ctx.fillStyle = identity;
    ctx.fillRect(ex - 2.5 * u, ey - 2.5 * u, 5 * u, 5 * u);
  }

  ctx.fillStyle = T.raised;
  ctx.fillRect(x, y, width, height);
  // waiting: a second edge around the card; docked there is no room for one, so its own edge turns
  const waiting = agent.status === 'waiting';
  ctx.strokeStyle = docked && waiting ? T.status.waiting : T.borderHi;
  ctx.lineWidth = docked && waiting ? 2 : 1;
  ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
  if (waiting && !docked) {
    ctx.strokeStyle = T.status.waiting;
    ctx.strokeRect(x - 3.5, y - 3.5, width + 7, height + 7);
  }

  const left = x + pad, max = width - pad * 2;
  let base = y + pad * 0.7 + titleSize * 0.85;
  const swatch = titleSize * 0.2;       // the agent's colour as a bar, as in the roster: the shapes belong to the tools
  ctx.fillStyle = identity;
  ctx.fillRect(left, base - titleSize * 0.74, swatch, titleSize * 0.8);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `700 ${titleSize}px ${MONO}`;
  ctx.fillStyle = T.text;
  const tagX = left + swatch + 9 * u;
  ctx.fillText(agent.tag, tagX, base);
  const nameX = tagX + ctx.measureText(agent.tag).width + 10 * u;

  ctx.font = `400 ${font}px ${MONO}`;
  const write = (text, color, from = left) => {
    ctx.fillStyle = color;
    ctx.fillText(fitted(ctx, text, max - (from - left)), from, base);
  };
  base += row;
  if (docked && agent.name) {
    const line = base;
    base -= row;
    write(agent.name, T.text2, nameX);
    base = line;
  }
  const dot = left + font * 0.28, mid = base - font * 0.33;
  if (agent.kind === 'workflow') {      // it only groups agents: a hollow diamond, as in the roster
    const d = font * 0.3;
    ctx.beginPath();
    ctx.moveTo(dot, mid - d); ctx.lineTo(dot + d, mid); ctx.lineTo(dot, mid + d); ctx.lineTo(dot - d, mid);
    ctx.closePath();
    ctx.strokeStyle = identity;
    ctx.lineWidth = Math.max(1, 1.4 * u);
    ctx.stroke();
  } else T.mark(ctx, agent.app, dot, mid, font * 0.56);   // the tool, before its model
  write(agent.kind === 'workflow' ? 'workflow' : agent.model || '—', T.text2, left + font * 0.56 + 8 * u);
  base += row;
  const mark = font * 0.56, after = left + mark + 8 * u;
  T.glyph(ctx, agent.status, left + mark / 2, base - font * 0.33, mark, state);
  const word = agent.status.toUpperCase();
  write(word, state, after);
  if (agent.tool) write(' · ' + agent.tool, T.iris, after + ctx.measureText(word).width);
  base += row;
  write(agent.tokens ? compact(agent.tokens) + ' TOKENS' : '— TOKENS', agent.tokens ? T.copper : T.text3);
  if (agent.name && !docked) {
    base += row;
    write(agent.name, T.text2);
  }
}

const overlay = {
  direct: true,   // the callout follows a moving node, so it is drawn every frame
  draw(ctx, hud) {
    for (const agent of hud.agents) if (agent.status === 'waiting' && agent.at) waitingBrackets(ctx, hud, agent.at, agent.rim);
    callout(ctx, hud);
  },
  reset() { placed = null; },
};

window.Show?.panel?.('frame', frame);
window.Show?.panel?.('top', top);
window.Show?.panel?.('overlay', overlay);

})();

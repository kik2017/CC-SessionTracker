// The instruments of Jarvis mode (SCHEMA.md sections 5 and 6). Every figure drawn here comes from
// `hud`; the rest (grids, ticks, rings) is decoration and carries no number. Nothing moves without data
// (9.12); clocks are data and count on. What holds still while nothing works is set by the constants below.
'use strict';
(() => {

const T = window.ShowTheme;
const MONO = 'Consolas, ui-monospace, monospace';
const SANS = 'system-ui, "Segoe UI", sans-serif';
const STATUSES = ['working', 'waiting', 'idle', 'done', 'failed'];
// While no node is working:
const RATES_HOLD_AT_IDLE = true;    // the two rate charts hold the last 60s of work; false lets them scroll on
const ROSTER_IDLE_TURN_SECONDS = 0; // above 0, agents there is no row for take turns this often; 0: rows stay
// Seconds. Easing and flashes are over inside the 0.6 s the host keeps repainting after a stamp change.
const SETTLE = 0.4, FLASH = 0.45;

/* ---------- shared helpers ---------- */

const px = (hud, n) => Math.max(9, n * hud.u);
const mono = (size, weight = 400) => `${weight} ${size}px ${MONO}`;
const sans = size => `700 ${size}px ${SANS}`;
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const flash = (hud, at, seconds = FLASH) => clamp(1 - (hud.time - at) / seconds);
const clip = (text, chars) => (text.length <= chars ? text : text.slice(0, Math.max(0, chars - 1)) + '…');
// shortens in the middle, keeping the end that tells long names apart: Subag…back
function clipMiddle(text, chars) {
  if (text.length <= chars) return text;
  const tail = Math.min(4, Math.floor((chars - 1) / 2));
  return text.slice(0, Math.max(0, chars - 1 - tail)) + '…' + text.slice(text.length - tail);
}
const plural = (n, word) => (n === 1 ? word : word + 'S');
const statusColor = status => T.status[status] ?? T.status.idle;
// how far along the shown span `now` is
const played = hud => clamp(hud.progress ?? (hud.span.end > hud.span.start ? (hud.now - hud.span.start) / (hud.span.end - hud.span.start) : 1));

/* ---------- what may move ---------- */

// What the tree is doing (9.7); worked out from the totals until the host says.
const stateOf = hud => hud.state ?? (hud.totals.waiting ? 'waiting' : hud.totals.working ? 'working' : 'idle');
// Something is working: in a wait too, as long as another node still is.
const moving = hud => { const state = stateOf(hud); return !hud.finale && (state === 'working' || (state === 'waiting' && hud.totals.working > 0)); };

// Eases towards `to` and is exactly there SETTLE seconds after `to` last changed. It goes by the
// clock, not by the step, so it behaves the same at any repaint rate. `s` is an empty object at first.
function tween(s, to, hud) {
  let v = to;
  if (s.to !== undefined && !hud.reducedMotion) {
    const left = 1 - clamp((hud.time - s.since) / SETTLE);
    v = s.to - (s.to - s.from) * left * left;
  }
  if (s.to !== to) {
    s.from = v;
    s.to = to;
    s.since = hud.time;
  }
  return v;
}

/* Stamps and ticks: what each panel shows, as something cheap to compare. A stamp holds data, whose
   change may ease or flash; a tick holds what only the passing of time changes, for one repaint. */
const common = hud => `${stateOf(hud)}|${moving(hud)}|${hud.frame}|${hud.mode}|${hud.power}|${hud.finale}|${hud.reducedMotion}`;
const hash = values => values.reduce((h, v) => (Math.imul(h, 31) + Math.round(v * 1000)) | 0, values.length);
const step = v => Math.round(v * 300);   // a position along an axis, as finely as it can be seen

// Rounded down, always: a figure may be too low but never too high.
function compact(n) {
  if (n < 1000) return String(Math.floor(n));
  const [unit, size] = n < 1e6 ? ['k', 1e3] : n < 1e9 ? ['M', 1e6] : ['B', 1e9];
  return (Math.floor(n * 10 / size) / 10).toFixed(1) + unit;
}

// events a second of a long run can be far below one
const down = (v, digits) => (Math.floor(v * 10 ** digits + 1e-9) / 10 ** digits).toFixed(digits);
const perSecond = v => (Number.isInteger(v) || v >= 10 ? String(Math.floor(v)) : down(v, v < 0.01 ? 3 : v < 1 ? 2 : 1));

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
const charWidth = (ctx, size) => measure(ctx, mono(size), '0');

function write(ctx, text, x, y, font, color, align = 'left', alpha = 1, max) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.globalAlpha = alpha;
  ctx.fillText(text, x, y, max);
  ctx.globalAlpha = 1;
}

function box(ctx, x, y, w, h, color, alpha = 1) {
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  ctx.fillRect(x, y, w, h);
  ctx.globalAlpha = 1;
}

function hairline(ctx, x1, y1, x2, y2, color, alpha = 1, width = 1) {
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// a gradient in one colour, from one opacity to another
function fade(ctx, x0, y0, x1, y1, color, from, to) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  g.addColorStop(0, T.alpha(color, from));
  g.addColorStop(1, T.alpha(color, to));
  return g;
}

// The panel's label at the left and its figures at the right, each a [figure, word] pair. Words go
// before figures do; a box too narrow for the label keeps only its picture. `band`: the heading
// stands on the frame file's header band, clear of its rail. `whole`: with the words or not at all.
function header(ctx, hud, r, label, figures = [], { color = T.text, heading = T.text2, units = 34, band = false, whole = false } = {}) {
  let size = px(hud, 22), spacing = 2 * Math.min(1, hud.u);
  const height = band ? Math.round(size * 1.5) : 0;
  const inset = band ? Math.max(6, 10 * hud.u) : 0;
  const x0 = r.x + inset, width = r.w - inset - inset * 0.6;
  let labelW = measure(ctx, mono(size, 600), label, spacing);
  if (labelW > width) {
    size = Math.max(9, size * width / labelW);
    spacing = 0;
    labelW = measure(ctx, mono(size, 600), label, spacing);
  }
  if (labelW > width) return { baseline: r.y, size, bottom: r.y + height };
  const baseline = r.y + (band ? height / 2 + size * 0.34 : size * 0.9);
  ctx.textBaseline = 'alphabetic';
  ctx.letterSpacing = spacing + 'px';
  write(ctx, label, x0, baseline, mono(size, 600), heading);
  ctx.letterSpacing = '0px';

  const room = width - labelW - size * 0.6;
  let big = band ? size * 1.15 : Math.max(size, Math.min(units * hud.u, r.h * 0.36));
  const small = Math.max(9, size * 0.72);
  let count = figures.length, words = true;
  const length = () => {
    let sum = 0;
    for (let i = 0; i < count; i++) {
      sum += measure(ctx, sans(big), figures[i][0]) + (i ? small * 1.8 : 0);
      if (words && figures[i][1]) sum += measure(ctx, mono(small), figures[i][1]) + small * 0.35;
    }
    return sum;
  };
  if (length() > room) { big = size; if (count > 1) count = 1; }
  if (length() > room) words = false;
  if (whole && !words) count = 0;   // a peak without its word would read as the value now
  if (!count || length() > room) return { baseline, size, bottom: r.y + (height || size * 1.3) };

  let x = x0 + width;
  const y = band ? baseline : r.y + big * 0.8;
  for (let i = count - 1; i >= 0; i--) {
    const [figure, word] = figures[i];
    if (words && word) {
      write(ctx, word, x, y, mono(small), T.text2, 'right');
      x -= measure(ctx, mono(small), word) + small * 0.35;
    }
    write(ctx, figure, x, y, sans(big), i ? T.text2 : color, 'right');
    x -= measure(ctx, sans(big), figure) + small * 1.8;
    if (i && words) write(ctx, '·', x + small * 0.9, y, mono(small), T.text3, 'center');
  }
  return { baseline, size, bottom: r.y + (height || Math.max(size * 1.3, big * 0.95)) };
}

// the small line under a label, when the figure beside it leaves room
function note(ctx, hud, r, head, text, color = T.text2) {
  const size = px(hud, 15);
  if (head.bottom - head.baseline < size * 1.15 || measure(ctx, mono(size), text) > r.w * 0.6) return;
  write(ctx, text, r.x, head.baseline + size * 1.15, mono(size), color);
}

/* ---------- the two series ---------- */

// 'rolling' is the last minute; 'span' is the whole replayed run, filled in as far as it has played
function readSeries(hud, data) {
  const n = data.length, whole = hud.seriesMode === 'span';
  const progress = whole ? played(hud) : 1;
  const filled = whole ? clamp(Math.ceil(progress * n - 1e-6), 1, n) : n;
  let peak = 0, peakAt = filled - 1;
  for (let i = 0; i < filled; i++) if (data[i] >= peak) { peak = data[i]; peakAt = i; }
  return { n, whole, progress, filled, peak, peakAt, now: data[filled - 1] };
}
const seriesStamp = (hud, data) => `${hash(data)}|${data.length}|${hud.seriesMode === 'span' ? step(played(hud)) : ''}`;

// Live with nothing working, a rate chart holds still (a replay's series only move as it plays).
const resting = hud => RATES_HOLD_AT_IDLE && hud.mode === 'live' && !moving(hud);
// a held chart changes only with the record
const heldStamp = hud => `held|${hud.history?.length}|${hud.history?.[hud.history.length - 1]?.seq}`;

// The two series as they stood when work was last recorded: the host's sums, over the 60 seconds that end
// at the newest record of work (a change of status alone is not work).
function lastMinute(hud) {
  const events = new Array(60).fill(0), tokens = new Array(60).fill(0);
  const history = hud.history ?? [];
  let end = null;
  for (let i = history.length - 1; i >= 0 && end === null; i--) if (history[i].type !== 'STATUS') end = history[i].clock;
  if (end === null) return { events, tokens };
  for (let i = history.length - 1; i >= 0; i--) {
    const record = history[i], ago = Math.floor((end - record.clock) / 1000);
    if (ago >= 120) break;
    if (ago < 0) continue;
    if (ago < 60) events[59 - ago]++;
    // a second's figure is the tokens of the minute up to it
    if (record.type === 'TOKENS') for (let s = Math.max(0, 59 - ago); s <= Math.min(59, 118 - ago); s++) tokens[s] += record.amount;
  }
  return { events, tokens };
}

// The header of a hero instrument: a big value in its colour and a rule under it fading to the right.
// Returns the top of the chart.
function hero(ctx, hud, r, label, figures, color, caption, whole) {
  const head = header(ctx, hud, r, label, figures, { color, heading: T.text, units: 56, whole });
  if (caption) note(ctx, hud, r, head, caption);
  const y = Math.round(head.bottom), thick = Math.max(1, 2 * hud.u);
  box(ctx, r.x, y, r.w, thick, fade(ctx, r.x, y, r.x + r.w, y, color, 1, 0));
  return y + thick + 3;
}

function grid(ctx, r, bottom, high) {
  const lines = high > 40 ? 4 : 2;
  for (let i = 0; i <= lines; i++) hairline(ctx, r.x, bottom - high * i / lines, r.x + r.w, bottom - high * i / lines, i ? T.grid : T.border);
  for (let i = 0; i <= 30; i++) hairline(ctx, r.x + r.w * i / 30, bottom, r.x + r.w * i / 30, bottom - (i % 5 ? 2 : 5), T.border);
}

function playhead(ctx, hud, x, top, bottom, color = T.silver) {
  hairline(ctx, x, top, x, bottom, color, 0.95, Math.max(1, 1.5 * hud.u));
  box(ctx, x - 2, top, 4, 3, color);
}

function throughput() {
  let scale = {};
  return {
    reset() { scale = {}; },
    stamp: hud => (resting(hud) ? heldStamp(hud) : seriesStamp(hud, hud.series.tokensPerMin)),
    draw(ctx, hud, r) {
      const rest = resting(hud);
      const data = rest ? lastMinute(hud).tokens : hud.series.tokensPerMin, s = readSeries(hud, data);
      // a run with no token flow on record has nothing to state
      const known = s.peak > 0 || (hud.mode === 'live' && !rest);
      // the sample itself, never a figure on the way to it; held, the peak of the picture, and said so
      const figures = !known ? [] : rest ? [[compact(s.peak), 'PEAK']] : [[compact(s.now)]];
      const top = hero(ctx, hud, r, 'TOKENS / MIN', figures, T.copper,
        !s.peak ? '' : rest ? 'LAST 60s OF WORK' : `PEAK ${compact(s.peak)} · ${s.whole ? 'WHOLE RUN' : 'LAST 60s'}`, rest);

      const bottom = r.y + r.h - 1, high = bottom - top;
      if (high < 8) return;
      grid(ctx, r, bottom, high);
      const full = tween(scale, Math.max(1, s.peak) * 1.1, hud);
      const yAt = v => bottom - clamp(v / full) * high;
      const n = s.n, right = r.x + r.w;
      const headX = r.x + s.progress * r.w;
      // one sample a second: the line moves a step when a sample arrives, and rests in between
      const xAt = s.whole ? i => Math.min(headX, r.x + r.w * (i + 0.5) / n) : i => r.x + r.w * i / (n - 1);

      if (known) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(r.x, top - 2, r.w, high + 3);
        ctx.clip();
        ctx.beginPath();
        if (s.whole) ctx.moveTo(r.x, yAt(data[0]));
        for (let i = 0; i < s.filled; i++) ctx.lineTo(xAt(i), yAt(data[i]));
        if (s.whole) ctx.lineTo(headX, yAt(s.now));
        ctx.strokeStyle = T.copper;
        ctx.lineWidth = Math.max(1, 2 * hud.u);
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.lineTo(s.whole ? headX : xAt(s.filled - 1), bottom);
        ctx.lineTo(s.whole ? r.x : xAt(0), bottom);
        ctx.fillStyle = fade(ctx, 0, top, 0, bottom, T.copper, 0.4, 0.02);
        ctx.fill();
        if (s.peak) {
          const x = xAt(s.peakAt), y = yAt(s.peak);
          hairline(ctx, x, y - 7 * hud.u, x, y + 4 * hud.u, T.text, 0.95, Math.max(1, 2 * hud.u));
        }
        ctx.restore();
      }
      if (s.whole) return playhead(ctx, hud, headX, top, bottom);
      if (!known || rest) return;   // the dot marks now
      const dot = Math.max(3, 6 * hud.u);
      box(ctx, right - dot, yAt(s.now) - dot / 2, dot, dot, T.text);
    },
  };
}

function activity() {
  let scale = {}, newest = {}, last;
  return {
    reset() { scale = {}; newest = {}; last = undefined; },
    stamp: hud => (resting(hud) ? heldStamp(hud) : seriesStamp(hud, hud.series.eventsPerSec)),
    draw(ctx, hud, r) {
      const rest = resting(hud);
      const data = rest ? lastMinute(hud).events : hud.series.eventsPerSec, s = readSeries(hud, data);
      // a bar that has just arrived grows from the floor
      const key = hash(data);
      if (rest) newest = {};
      else if (last !== undefined && key !== last && !s.whole) newest = { from: 0, to: s.now, since: hud.time };
      last = rest ? undefined : key;
      const head = rest ? s.now : tween(newest, s.now, hud);
      const figures = !rest ? [[perSecond(s.now)]] : s.peak ? [[perSecond(s.peak), 'PEAK']] : [];
      const top = hero(ctx, hud, r, 'EVENTS / SEC', figures, T.iris,
        !s.peak ? '' : rest ? 'LAST 60s OF WORK' : `PEAK ${perSecond(s.peak)} · ${s.whole ? 'WHOLE RUN' : 'LAST 60s'}`, rest);

      const bottom = r.y + r.h - 3, high = bottom - top;
      if (high < 8) return;
      grid(ctx, r, bottom, high);
      const full = tween(scale, s.whole ? s.peak || 1 : Math.max(4, s.peak), hud);
      const slot = r.w / s.n, wide = clamp(slot * 0.6, 1, Math.max(1, 7 * hud.u));
      const bars = ctx.createLinearGradient(0, top, 0, bottom);
      bars.addColorStop(0, T.irisHi);
      bars.addColorStop(1, T.irisDeep);
      for (let i = 0; i < s.n; i++) {
        const x = r.x + slot * i + (slot - wide) / 2, age = i < s.filled ? (i + 1) / s.filled : 0;
        const v = i >= s.filled ? 0 : i === s.filled - 1 ? head : data[i];
        box(ctx, x, bottom + 1, wide, 2, age ? T.borderHi : T.grid);
        if (v <= 0) continue;
        const h = Math.max(2, clamp(v / full) * high);
        const alpha = s.whole ? 1 : 0.6 + 0.4 * age;
        box(ctx, x, bottom - h, wide, h, bars, alpha);
        box(ctx, x, bottom - h, wide, Math.min(h, 2), T.irisHi, alpha);
      }
      if (s.whole) playhead(ctx, hud, r.x + s.progress * r.w, top, bottom);
    },
  };
}

/* ---------- spawn timeline: a staircase of agents on the gap-compressed axis ---------- */

function timeline() {
  let total, scale = {}, flashAt = -Infinity;
  const steps = [];   // [x, agents] of the spawns already played
  return {
    reset() { total = undefined; scale = {}; flashAt = -Infinity; },
    stamp: hud => `${hud.spawns.map(s => `${s.count}:${s.total}`).join()}|${step(played(hud))}|${hud.agents.length}|${hud.marks?.length}`,
    // the clock; and in live the earlier spawns drift as the axis grows under them
    tick: hud => `${Math.floor((hud.now - hud.span.start) / 1000)}|${hud.spawns.map(s => step(s.t)).join()}`,
    draw(ctx, hud, r) {
      const spawns = hud.spawns, progress = played(hud);
      const left = r.x + 2, wide = r.w - 4;
      // to colour a tick: the agents below the root, in the order they were spawned
      const children = hud.agents.filter(a => a.kind !== 'workflow' && a.tag !== 'CORE');
      let running = 0, most = 1, count = 0;
      for (const s of spawns) {
        running = s.total ?? running + s.count;
        most = Math.max(most, running);
        if (s.t > progress + 1e-6) continue;
        const stair = steps[count] ??= { x: 0, agents: 0, count: 0, color: '' };
        stair.x = left + clamp(s.t) * wide;
        stair.agents = running;
        stair.count = s.count;
        // `running` counts the root, so this moment's first agent is this far down the list
        stair.color = T.agentColor(children[running - 1 - s.count]?.tag);
        count++;
      }
      const agents = count ? steps[count - 1].agents : 0;
      if (total !== undefined && agents > total) flashAt = hud.time;
      total = agents;

      // the time the axis covers so far; `progress` is on the squeezed axis, so it cannot give a duration
      const head = header(ctx, hud, r, 'SPAWN TIMELINE', [[clockText((hud.now - hud.span.start) / 1000), 'SPAN']], { color: T.silver, units: 46 });
      if (agents) note(ctx, hud, r, head, `${agents} ${plural(agents, 'AGENT')}`);

      const axis = r.y + r.h - 6, top = head.bottom + 4, high = axis - top;
      if (high < 8) return;
      const nowX = left + progress * wide;
      hairline(ctx, left, axis, left + wide, axis, T.border, 1, 2);
      hairline(ctx, left, axis, nowX, axis, T.silver, 0.8, 2);
      const ticks = wide > 500 ? 100 : wide > 250 ? 50 : 20;
      for (let i = 0; i <= ticks; i++) hairline(ctx, left + wide * i / ticks, axis + 1, left + wide * i / ticks, axis + (i % 10 ? 3 : 6), T.border);
      for (let i = 1; i <= 3; i++) hairline(ctx, left, axis - high * i / 4, left + wide, axis - high * i / 4, T.grid);

      const size = px(hud, 17), headroom = high > size * 2.5 ? size * 1.2 : 2;
      const full = tween(scale, most, hud);
      const yAt = n => axis - 1 - clamp(n / full) * (high - headroom);
      // before the first spawn there is only the root
      const base = count ? Math.max(0, steps[0].agents - steps[0].count) : 1;
      ctx.beginPath();
      ctx.moveTo(left, axis - 1);
      ctx.lineTo(left, yAt(base));
      for (let i = 0; i < count; i++) {
        ctx.lineTo(steps[i].x, yAt(i ? steps[i - 1].agents : base));
        ctx.lineTo(steps[i].x, yAt(steps[i].agents));
      }
      ctx.lineTo(nowX, yAt(agents || base));
      ctx.strokeStyle = T.silver;
      ctx.lineWidth = Math.max(1, 2 * hud.u);
      ctx.stroke();
      ctx.lineTo(nowX, axis - 1);
      ctx.fillStyle = fade(ctx, 0, top, 0, axis, T.silver, 0.22, 0.02);
      ctx.fill();

      const mark = Math.max(3, 8 * hud.u), stem = Math.max(2, 5 * hud.u), fresh = flash(hud, flashAt);
      // the band at the foot of the plot that every spawn's tick fills, however low its step is
      const band = Math.min(high * 0.4, Math.max(8, 22 * hud.u));
      const cw = charWidth(ctx, size);
      let taken = -Infinity;
      ctx.textBaseline = 'alphabetic';
      for (let i = 0; i < count; i++) {
        const s = steps[i], y = yAt(s.agents), lit = i === count - 1 ? fresh : 0;
        const tickX = clamp(s.x - stem / 2, r.x, r.x + r.w - stem);
        box(ctx, tickX, axis - 1 - band, stem, band, s.color);
        box(ctx, s.x - mark / 2, y - mark / 2, mark, mark, s.color);
        if (lit) box(ctx, s.x - mark, y - mark, mark * 2, mark * 2, s.color, 0.4 * lit);
        if (s.count < 2 || headroom < 3) continue;
        const text = '+' + s.count, half = cw * text.length / 2, mid = clamp(s.x, r.x + half, r.x + r.w - half);
        if (mid - half < taken + 3) continue;
        taken = mid + half;
        write(ctx, text, mid, y - mark * 0.9, mono(size, 600), T.text, 'center');
      }
      // a replay knows its whole run: where it waited and where something failed, faint until it gets there.
      // The launches are the ticks and steps above.
      const sign = Math.max(8, 15 * hud.u);
      for (const m of hud.marks ?? []) {
        if (m.type === 'launch') continue;
        const x = left + clamp(m.t) * wide, past = m.t <= progress + 1e-6;
        const y = Math.max(top + sign * 0.7, axis - high * 0.5), color = statusColor(m.type);
        hairline(ctx, x, y + sign * 0.8, x, axis, color, past ? 0.8 : 0.35, Math.max(1, 1.5 * hud.u));
        ctx.globalAlpha = past ? 1 : 0.5;
        const at = clamp(x, r.x + sign * 0.7, r.x + r.w - sign * 0.7);
        ctx.fillStyle = T.panel;
        ctx.fillRect(at - sign * 0.75, y - sign * 0.75, sign * 1.5, sign * 1.5);
        T.glyph(ctx, m.type, at, y, sign);
        ctx.globalAlpha = 1;
      }
      playhead(ctx, hud, nowX, top, axis + 6, T.text);
    },
  };
}

/* ---------- tool calls: ranked segmented bars ---------- */

function toolMix() {
  const rows = new Map();   // name -> { count, blocks, at }
  let primed = false;
  return {
    reset() { rows.clear(); primed = false; },
    stamp: hud => hud.tools.map(t => `${t.name}:${t.count}`).join(),
    draw(ctx, hud, r) {
      const tools = hud.tools;
      let total = 0;
      for (const t of tools) total += t.count;
      const head = header(ctx, hud, r, 'TOOL CALLS', total ? [[compact(total)]] : [], { units: 44 });
      // the border around the panel is the frame file's, so with no calls there is nothing more to draw
      const top = head.bottom + 2, high = r.y + r.h - top;
      if (high < 10) return;

      // a long list tightens to fit the height, a short one spreads out to fill it; in the small
      // portrait box fewer rows stay readable
      const least = hud.frame === 'portrait' ? Math.max(11, 18 * hud.u) : Math.max(10, 14 * hud.u);
      const fit = Math.min(tools.length, Math.floor(high / least));
      if (!fit) { primed = true; return; }
      const pitch = Math.min(high / fit, 52 * hud.u);
      const size = clamp(pitch / 1.3, 9, px(hud, 20)), cw = charWidth(ctx, size);
      let chars = 0;
      for (let i = 0; i < fit; i++) chars = Math.max(chars, tools[i].name.length);
      const most = tools[0].count, pad = Math.max(2, 5 * hud.u);
      const digits = String(most).length * cw;
      const nameChars = Math.min(chars, Math.max(4, Math.floor(r.w * 0.45 / cw)));
      const barX = r.x + pad + nameChars * cw + cw * 0.8, barW = r.x + r.w - pad - digits - cw * 0.8 - barX;
      const pace = Math.max(4, 11 * hud.u), blocks = Math.floor(barW / pace);

      ctx.textBaseline = 'middle';
      for (let i = 0; i < fit; i++) {
        const t = tools[i], y = top + pitch * (i + 0.5);
        let row = rows.get(t.name);
        if (!row) {
          rows.set(t.name, row = { count: t.count, blocks: {}, at: primed ? hud.time : -Infinity });
          if (primed) row.blocks = { from: 0, to: 0, since: hud.time };   // a new tool's bar grows from nothing
        }
        if (t.count > row.count) row.at = hud.time;
        row.count = t.count;
        // one block a call until the longest bar is full, then in proportion
        const value = tween(row.blocks, most <= blocks ? t.count : Math.max(1, Math.round(t.count / most * blocks)), hud);
        const lit = flash(hud, row.at);
        if (lit) box(ctx, r.x, y - pitch / 2, r.w, pitch, T.iris, 0.18 * lit);
        write(ctx, clipMiddle(t.name, nameChars), r.x + pad, y, mono(size), T.text2);
        write(ctx, String(t.count), r.x + r.w - pad, y, mono(size, 600), T.text, 'right');
        if (blocks < 3) continue;
        const on = Math.min(blocks, Math.round(value)), barH = Math.max(3, Math.min(pitch * 0.62, pitch - 2));
        for (let b = 0; b < blocks; b++) {
          const filled = b < on, last = b === on - 1;
          box(ctx, barX + b * pace, y - barH / 2, pace - Math.max(1.5, 2.5 * hud.u), barH,
            filled ? (last && lit ? T.irisHi : T.iris) : T.grid, filled && !last ? 0.85 : 1);
        }
      }
      primed = true;
    },
  };
}

/* ---------- roster: a table of agents, and every agent's runtime as a bar ---------- */

// how long ago something was last heard: '4s ago', or without the word
function agoText(seconds, word) {
  const s = Math.floor(seconds);
  const text = s < 60 ? s + 's' : s < 3600 ? Math.floor(s / 60) + 'm' : s < 86400 ? Math.floor(s / 3600) + 'h' : Math.floor(s / 86400) + 'd';
  return word ? text + ' ago' : text;
}

// the mark of its tool for an agent, a hollow diamond for a workflow, which only groups them
function swatch(ctx, a, x, y, size) {
  const color = T.agentColor(a.tag);
  if (a.kind !== 'workflow') return T.mark(ctx, a.app, x, y, size);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, size * 0.18);
  ctx.beginPath();
  ctx.moveTo(x, y - size * 0.7);
  ctx.lineTo(x + size * 0.7, y);
  ctx.lineTo(x, y + size * 0.7);
  ctx.lineTo(x - size * 0.7, y);
  ctx.closePath();
  ctx.stroke();
}

function roster() {
  let seen = new WeakMap(), primed = false, chosen = new Uint8Array(64), listed = new WeakSet();
  // which turn the spare rows are on: the first, unless turns are switched on and nothing works
  const turnOf = hud => (ROSTER_IDLE_TURN_SECONDS > 0 && !moving(hud) ? Math.floor(hud.time / ROSTER_IDLE_TURN_SECONDS) : 0);

  // CORE, a pinned one, the waiting and the failed come first, then those at work, then the rest. Among equals
  // a row already listed keeps its place, so the table changes only when an agent's state does.
  function choose(agents, slots, pinned, turn) {
    if (chosen.length < agents.length) chosen = new Uint8Array(agents.length * 2);
    chosen.fill(0);
    const rank = i => {
      const a = agents[i];
      return i === 0 ? 0 : a === pinned ? 1 : a.status === 'waiting' ? 2 : a.status === 'failed' ? 3 : a.status === 'working' ? 4 : 5;
    };
    const order = agents.map((a, i) => i)
      .sort((i, j) => rank(i) - rank(j) || listed.has(agents[j]) - listed.has(agents[i]) || i - j);
    const kept = Math.max(0, Math.min(slots, order.filter(i => rank(i) < 4).length));
    const others = order.slice(kept), free = Math.max(0, slots - kept);
    if (turn) others.sort((i, j) => i - j);
    for (const i of order.slice(0, kept)) chosen[i] = 1;
    for (let k = 0; k < Math.min(free, others.length); k++) chosen[others[(turn * free + k) % others.length]] = 1;
    listed = new WeakSet(agents.filter((a, i) => chosen[i]));
  }

  // when each cell of an agent's row last changed
  function memory(a, time) {
    let m = seen.get(a);
    if (!m) {
      const at = primed ? time : -Infinity;
      seen.set(a, m = { changed: a.changedAt, status: a.status, tool: a.tool, tokens: a.tokens, statusAt: at, toolAt: at, tokensAt: at });
    } else if (m.changed !== a.changedAt) {
      m.changed = a.changedAt;
      for (const key of ['status', 'tool', 'tokens']) {
        if (m[key] !== a[key]) m[key + 'At'] = time;
        m[key] = a[key];
      }
    }
    return m;
  }

  // one row for each chosen agent; columns go model first, then time, tokens and status
  function table(ctx, hud, x0, y0, wide, size, rowH) {
    const agents = hud.agents, cw = charWidth(ctx, size);
    const names = agents.some(a => a.name);
    let longest = 0, tagW = 4;
    for (const a of agents) { longest = Math.max(longest, a.elapsed); tagW = Math.max(tagW, a.tag.length); }
    const dotW = cw * 2.25;   // its own colour as a bar, then its tool's mark
    let spare = Math.floor((wide - dotW) / cw) - tagW;
    const give = need => { if (spare < need + 1) return 0; spare -= need + 1; return need; };
    let stateW = give(8);   // a glyph and a word or a tool name
    const tokensW = stateW ? give(6) : 0;
    const timeW = tokensW ? give(longest >= 3600 ? 7 : 5) : 0;
    let modelW = timeW ? give(6) : 0;
    if (modelW && spare > 1) { stateW++; spare--; }   // room for WORKING in full
    // the time since it was last heard, beside its runtime
    const quietW = modelW ? give(7) || give(3) : 0;
    if (stateW) { const more = Math.min(4, spare); stateW += more; spare -= more; }
    if (modelW) { const more = Math.min(names ? 30 : 5, spare); modelW += more; spare -= more; }
    const fields = [modelW, timeW, quietW, tokensW, stateW].filter(Boolean).length;
    const gap = cw * (1 + (fields ? Math.min(3, spare / fields) : 0));

    // positions within a row, left to right
    let x = dotW + tagW * cw + gap;
    const xModel = x; if (modelW) x += modelW * cw + gap;
    const xTime = x + timeW * cw; if (timeW) x += timeW * cw + gap;
    const xQuiet = x + quietW * cw; if (quietW) x += quietW * cw + gap;
    const xTokens = x + tokensW * cw; if (tokensW) x += tokensW * cw + gap;
    const xState = x, xWord = x + cw * 1.7, wordW = stateW - 2;

    ctx.textBaseline = 'middle';
    const font = mono(size), bold = mono(size, 600);
    for (let i = 0, row = 0; i < agents.length; i++) {
      const a = agents[i], m = memory(a, hud.time);
      if (!chosen[i]) continue;
      const y = y0 + rowH * (row++ + 0.5);
      const tint = statusColor(a.status), flow = a.kind === 'workflow';
      const alert = a.status === 'waiting' || a.status === 'failed';
      const ground = (color, alpha = 1) => box(ctx, x0, y - rowH / 2 + 0.5, wide, rowH - 1, color, alpha);
      // the agent the callout points at is the highlighted row
      if (a.status === 'waiting') ground(T.rowWaiting);
      else if (a.status === 'failed') ground(T.status.failed, 0.14);
      else if (a === hud.focus) ground(T.rowHi);
      else if (row % 2) ground(T.grid, 0.4);
      const cell = (at, width, left, color) => {
        const lit = flash(hud, at);
        if (lit) box(ctx, x0 + left - 2, y - rowH / 2 + 1, width * cw + 4, rowH - 2, color, 0.34 * lit);
      };
      if (stateW) {
        cell(m.statusAt, 1, xState, tint);
        cell(m.toolAt, wordW, xWord, T.iris);
      }
      if (tokensW) cell(m.tokensAt, tokensW, xTokens - tokensW * cw, T.copper);

      box(ctx, x0 + cw * 0.2, y - size * 0.42, Math.max(2, cw * 0.36), size * 0.84, T.agentColor(a.tag));
      swatch(ctx, a, x0 + cw * 1.4, y, cw * 1.02);
      const dim = a.status === 'done' ? 0.8 : 1;
      write(ctx, a.tag, x0 + dotW, y, flow ? font : bold, flow ? T.text2 : T.text);
      if (modelW) {
        // too narrow for the version: the family name alone still says something
        const model = !flow ? a.model : modelW >= 8 ? 'workflow' : 'flow';
        const text = names ? a.name || '' : model.length > modelW ? model.split('-')[0] : model;
        write(ctx, clip(text, modelW), x0 + xModel, y, font, T.text2, 'left', dim, modelW * cw);
      }
      if (timeW) write(ctx, clockText(a.elapsed), x0 + xTime, y, font, T.silver, 'right', dim);
      // a minute of silence from one that should be busy is worth reading; before that it is only texture
      if (quietW && a.quiet != null) {
        write(ctx, agoText(a.quiet, quietW > 4), x0 + xQuiet, y, font, a.quiet >= 60 && a.status !== 'idle' ? T.text : T.text3, 'right');
      }
      if (tokensW) write(ctx, a.tokens ? compact(a.tokens) : '—', x0 + xTokens, y, font, a.tokens ? T.copper : T.text3, 'right');
      if (!stateW) {
        // no room for the column: the glyph alone, against the right edge
        T.glyph(ctx, a.status, x0 + wide - cw * 0.6, y, size * 0.62);
        continue;
      }
      T.glyph(ctx, a.status, x0 + xState + cw * 0.5, y, size * 0.65);
      if (a.tool && !alert) write(ctx, clip(a.tool, wordW), x0 + xWord, y, font, T.iris);
      else {
        const word = a.status.length <= wordW ? a.status : a.status.slice(0, 4);
        write(ctx, word.toUpperCase(), x0 + xWord, y, font, tint);
      }
    }
  }

  // every agent at once: how long it has run, against the longest of them
  function bars(ctx, hud, x0, y0, wide, high) {
    const agents = hud.agents, n = agents.length;
    let longest = 1;
    for (const a of agents) longest = Math.max(longest, a.elapsed);
    // as few columns as leave room for the tags; failing that, thin bars alone
    const most = Math.max(1, Math.floor(wide / 90));
    let columns = 1;
    while (columns < most && high / Math.ceil(n / columns) < 10.5) columns++;
    const perColumn = Math.ceil(n / columns), pitch = Math.min(high / perColumn, 34 * hud.u + 4);
    if (pitch < 2.5) return;
    const tagged = pitch >= 10;
    const size = clamp(pitch * 0.75, 9, px(hud, 16)), cw = charWidth(ctx, size);
    const gutter = cw * 2, each = (wide - gutter * (columns - 1)) / columns;
    const tagW = tagged ? cw * 7.2 : 0, timed = tagged && each >= cw * 22, timeW = timed ? cw * 8 : 0;
    const length = each - tagW - timeW, thick = clamp(pitch * 0.5, 1.5, 14 * hud.u + 2);
    ctx.textBaseline = 'middle';
    for (let i = 0; i < n; i++) {
      const a = agents[i], x = x0 + Math.floor(i / perColumn) * (each + gutter), y = y0 + pitch * (i % perColumn + 0.5);
      const color = T.agentColor(a.tag), flow = a.kind === 'workflow';
      const run = Math.max(2, length * clamp(a.elapsed / longest));
      if (tagged) {
        T.glyph(ctx, a.status, x + cw * 0.5, y, Math.min(cw * 0.95, pitch * 0.6));
        swatch(ctx, a, x + cw * 1.95, y, Math.min(cw * 0.95, pitch * 0.55));
        write(ctx, a.tag, x + cw * 2.7, y, mono(size), flow ? T.text2 : T.text);
      }
      box(ctx, x + tagW, y - 0.5, length, 1, T.grid);
      if (flow) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.strokeRect(x + tagW + 0.5, y - thick / 2 + 0.5, run - 1, thick - 1);
      } else {
        box(ctx, x + tagW, y - thick / 2, run, thick, color);
      }
      if (timed) write(ctx, clockText(a.elapsed), x + each, y, mono(size), T.silver, 'right');
    }
  }

  return {
    reset() { seen = new WeakMap(); primed = false; listed = new WeakSet(); },
    stamp: hud => hud.agents.map(a => `${a.tag},${a.status},${a.tool},${a.tokens},${a.model},${a.name},${a.kind},${a.app}`).join(';')
      + `|${hud.focus?.tag ?? ''}|${hud.pinned?.tag ?? ''}`,
    // the runtimes and the silences, to the second, and the turn
    tick: hud => `${turnOf(hud)}|${hud.agents.map(a => `${Math.floor(a.elapsed)} ${a.quiet == null ? '' : agoText(a.quiet)}`).join()}`,
    draw(ctx, hud, r) {
      const agents = hud.agents, n = agents.length, u = hud.u;
      let flows = 0;
      for (const a of agents) if (a.kind === 'workflow') flows++;
      const workflows = hud.totals.workflows ?? flows, members = hud.totals.agents;
      const figures = n ? [[String(members), plural(members, 'AGENT')]] : [];
      if (workflows) figures.push([String(workflows), plural(workflows, 'WORKFLOW')]);
      const short = r.h < 200 * u;
      const head = header(ctx, hud, r, 'AGENTS', figures, { heading: T.text, band: true });

      const inset = Math.max(6, 10 * u), left = r.x + inset, inner = r.w - inset;
      const top = head.bottom + Math.max(3, 5 * u), high = r.y + r.h - top;
      const size = px(hud, short ? 16 : 18), rowH = size * 1.25;
      if (!n || high < rowH) return;
      // wide and short: the bars go beside the table, otherwise under it
      const beside = inner / u >= 550 && inner >= 300;
      const tableW = beside ? inner * 0.6 : inner;
      let tableH = high;
      if (!beside) {
        const need = Math.ceil(n / Math.max(1, Math.floor(inner / Math.max(100, 200 * u)))) * Math.max(10.5, 17 * u);
        tableH = Math.max(high - need - 8 * u, high * 0.55);
      }
      const slots = Math.min(n, Math.floor(tableH / rowH));
      choose(agents, slots, hud.pinned, turnOf(hud));
      table(ctx, hud, left, top, tableW, size, rowH);
      primed = true;

      if (beside) {
        const x = left + tableW + 14 * u;
        hairline(ctx, x - 7 * u, top, x - 7 * u, r.y + r.h, T.border);
        bars(ctx, hud, x, top, r.x + r.w - x, high);
      } else {
        const y = top + slots * rowH + 8 * u;
        if (r.y + r.h - y < 6) return;
        hairline(ctx, left, y - 4 * u, r.x + r.w, y - 4 * u, T.border);
        bars(ctx, hud, left, y, inner, r.y + r.h - y);
      }
    },
  };
}

/* ---------- fleet: agents by status ---------- */

function fleet() {
  let shown = STATUSES.map(() => ({}));
  return {
    reset() { shown = STATUSES.map(() => ({})); },
    stamp: hud => `${hud.totals.agents}|${STATUSES.map(s => hud.totals[s]).join()}`,
    draw(ctx, hud, r) {
      const totals = hud.totals;
      const head = header(ctx, hud, r, 'FLEET');
      const top = head.bottom + 3, high = r.y + r.h - top;
      let sum = 0, digits = 1, lines = 0;
      const parts = STATUSES.map((status, i) => {
        const count = totals[status] ?? 0, part = tween(shown[i], count, hud);
        sum += part;
        digits = Math.max(digits, String(count).length);
        if (count) lines++;
        return part;
      });
      if (high < 16) return;

      // the counts beside the ring: with their words, else bare, else not at all
      // no bigger than lets the words stand beside a ring of fair size
      const fits = (r.w - Math.min(high, 56) - 6) / (digits * 0.55 + 5.4);
      const size = clamp(Math.min(high / Math.max(4, lines * 1.3), fits), 9, px(hud, 19)), cw = charWidth(ctx, size);
      const full = cw * (digits + 8) + size, bare = cw * digits + size;
      const listW = high < lines * 9 ? 0 : r.w - full >= Math.min(high, 56) + 6 ? full : r.w - bare >= 40 ? bare : 0;
      const across = r.w - listW - (listW ? 8 : 0);
      const radius = Math.min(high, across) / 2 - 1;
      if (radius < 8) return;
      const cx = r.x + (listW ? radius + 1 : r.w / 2), cy = top + high / 2;
      const ticks = radius >= 22 ? Math.max(3, radius * 0.1) : 0;
      const thick = Math.max(3, radius * 0.24), mid = radius - ticks - thick / 2;

      for (let i = 0; i < 60 && ticks; i++) {
        const a = i / 60 * Math.PI * 2, inner = radius - (i % 5 ? ticks * 0.6 : ticks);
        hairline(ctx, cx + Math.cos(a) * inner, cy + Math.sin(a) * inner, cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, T.border);
      }
      const arc = (from, to, color, width) => {
        ctx.beginPath();
        ctx.arc(cx, cy, mid, from, to);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
      };
      arc(0, Math.PI * 2, T.grid, thick);
      let angle = -Math.PI / 2;
      for (let i = 0; i < STATUSES.length && sum > 0; i++) {
        const sweep = parts[i] / sum * Math.PI * 2;
        const gap = parts[i] < sum - 0.01 ? Math.min(0.06, sweep * 0.3) : 0;
        if (sweep > 0.001) arc(angle + gap / 2, angle + sweep - gap / 2, T.status[STATUSES[i]], thick);
        angle += sweep;
      }

      const inside = (mid - thick / 2) * 1.6, total = String(totals.agents);
      if (inside >= 9) {
        let big = Math.min(70 * hud.u, inside * 0.8);
        big = Math.max(9, Math.min(big, big * inside / measure(ctx, sans(big), total)));
        ctx.textBaseline = 'middle';
        write(ctx, total, cx, cy + big * 0.05, sans(big), T.text, 'center');
      }

      if (!listW) return;
      const rowH = Math.min(size * 1.45, high / Math.max(1, lines)), listY = cy - rowH * lines / 2;
      const listX = r.x + r.w - listW;
      ctx.textBaseline = 'middle';
      for (let i = 0, row = 0; i < STATUSES.length; i++) {
        const count = totals[STATUSES[i]];
        if (!count) continue;
        const y = listY + rowH * (row++ + 0.5);
        T.glyph(ctx, STATUSES[i], listX + size * 0.3, y, size * 0.65);
        write(ctx, String(count), listX + size + cw * digits, y, mono(size, 600), T.text, 'right');
        if (listW === full) write(ctx, STATUSES[i].toUpperCase(), listX + size + cw * (digits + 1), y, mono(size), T.status[STATUSES[i]]);
      }
    },
  };
}

/* ---------- tree depth: a stepped histogram ---------- */

function depth() {
  let shown = [], scale = {};
  return {
    reset() { shown = []; scale = {}; },
    stamp: hud => hud.depths.join(),
    draw(ctx, hud, r) {
      const counts = hud.depths, n = counts.length;
      const head = header(ctx, hud, r, 'TREE DEPTH', n ? [[String(n - 1)]] : [], { color: T.ice, units: 40 });
      // at least four places, so a shallow tree does not turn into one huge block
      const column = r.w / Math.max(4, n || 0);
      const size = clamp(Math.min(column * 0.5, r.h * 0.17), 9, px(hud, 30)), under = clamp(size * 0.7, 9, px(hud, 18));
      const text = r.w >= 90 && r.h >= 64;
      const bottom = r.y + r.h - (text ? under * 1.25 : 2), top = head.bottom + (text ? size * 1.2 : 3);
      if (bottom - top < 6 || !n) return;
      let most = 1;
      for (const c of counts) most = Math.max(most, c);
      const full = tween(scale, most, hud);

      const high = bottom - top, cw = charWidth(ctx, size);
      const every = Math.max(1, Math.ceil(cw * (String(most).length + 0.5) / column));
      hairline(ctx, r.x, bottom + 0.5, r.x + r.w, bottom + 0.5, T.border);
      for (let i = 0; i < 4; i++) hairline(ctx, r.x, top + high * i / 4, r.x + r.w, top + high * i / 4, T.grid);
      ctx.textBaseline = 'alphabetic';
      let previous = bottom;
      for (let i = 0; i < n; i++) {
        const value = tween(shown[i] ??= {}, counts[i], hud);
        const x = r.x + column * i, y = bottom - Math.max(1, clamp(value / full) * high);
        box(ctx, x, y, column, bottom - y, T.ice, 0.18);
        for (let s = bottom - 4; s > y + 3; s -= Math.max(4, 7 * hud.u)) box(ctx, x + 2, s, column - 4, 1, T.ice, 0.3);
        hairline(ctx, x, previous, x, y, T.ice, 0.9);
        hairline(ctx, x, y, x + column, y, T.ice, 1, Math.max(1.5, 3 * hud.u));
        previous = y;
        if (!text || i % every) continue;
        write(ctx, String(counts[i]), x + column / 2, y - size * 0.28, mono(size, 600), T.text, 'center');
        write(ctx, String(i), x + column / 2, r.y + r.h - 1, mono(under), T.text2, 'center');
      }
      hairline(ctx, r.x + column * n, previous, r.x + column * n, bottom, T.ice, 0.9);
    },
  };
}

for (const [name, make] of Object.entries({ throughput, activity, timeline, toolMix, roster, fleet, depth })) {
  const panel = make();
  Show.panel?.(name, {
    fps: name === 'roster' ? 10 : 15,
    stamp: hud => `${panel.stamp(hud)}|${common(hud)}`,
    tick: panel.tick,
    reset: panel.reset,
    draw(ctx, hud, r) { if (r.w >= 40 && r.h >= 28) panel.draw(ctx, hud, r); },
  });
}

})();

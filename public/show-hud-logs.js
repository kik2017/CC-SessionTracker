// Jarvis mode's two log panels: EVENT STREAM (logMain) and NODE SNAPSHOTS (logSnap), SCHEMA.md
// sections 5 and 6. Every row is one hud.log record, or one agent of hud.agents as it was when something
// about it changed. Nothing here moves without one or the other (9.12).
'use strict';
(() => {

const T = window.ShowTheme;
const MONO = 'Consolas, ui-monospace, monospace';
// Seconds. Every animation is over inside the 0.6 s the host keeps repainting after a stamp change.
const SLIDE = 0.25, LEAD = 0.1, LIGHT = 0.4, FLASH = 0.45;
const FLOOD = 0.25;   // rows arriving closer together than this do not slide, or none would ever rest
const SAMPLE_EVERY = 1.6, FILL_EVERY = 0.5;   // the faster pace while the panel is not yet full
const SAMPLE_ROWS = 14;
const BACKLOG_COUNT = 20, BACKLOG_AGE = 10000;   // records this many, or this old (ms), are history
const GAP_CAP = 5000;   // ms: longer quiet stretches are squeezed in the density strip
// false: with no node working, the snapshot lines still owed are written at once, so the panel is still.
// true: they arrive one by one, at the same pace as while work goes on.
const SNAPSHOTS_PACED_AT_IDLE = false;

const number = new Intl.NumberFormat('en-US');
const two = n => String(n).padStart(2, '0');
const unit = v => Math.min(1, Math.max(0, v));
const clip = (text, max) => (text.length > max ? text.slice(0, Math.max(0, max - 1)) + '…' : text);
const statusColor = status => T.status[status] ?? T.status.idle;

// What the tree is doing (9.7); worked out from the totals until the host says.
const stateOf = hud => hud.state ?? (hud.totals.waiting ? 'waiting' : hud.totals.working ? 'working' : 'idle');
// Something is working: in a wait too, as long as another node still is.
const moving = hud => { const state = stateOf(hud); return !hud.finale && (state === 'working' || (state === 'waiting' && hud.totals.working > 0)); };
const paced = hud => SNAPSHOTS_PACED_AT_IDLE || moving(hud);

function clockText(ms) {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}
function elapsedText(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

const charWidths = new Map();   // by font size: measured once, the font is monospace
function charWidth(ctx, px) {
  let width = charWidths.get(px);
  if (!width) charWidths.set(px, width = ctx.measureText('0000000000').width / 10);
  return width;
}

function fill(ctx, color, alpha, x, y, w, h) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}
function write(ctx, text, x, y, color, alpha) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}
// the small bar in an agent's own colour that goes before its tag
function accent(ctx, g, tag, x, y, alpha, big) {
  const h = g.px * (big ? 1.05 : 0.8);
  fill(ctx, T.agentColor(tag), alpha, x, y - h / 2, Math.max(2, g.ch * (big ? 0.55 : 0.42)), h);
}
function glyph(ctx, g, status, x, y, alpha, big) {
  ctx.globalAlpha = alpha;
  T.glyph(ctx, status, x, y, g.px * (big ? 0.8 : 0.62));
}
// Sets semibold type at up to g.big, shrunk as far as the row size to fit `chars` into `room`.
// Returns the width of one character in it; the caller puts the row font back.
function bigFont(ctx, g, chars, room) {
  const aspect = g.ch / g.px;
  const size = Math.max(g.px, Math.min(g.big, room / (chars * aspect)));
  ctx.font = `600 ${size}px ${MONO}`;
  return size * aspect;
}

// Draws the heading and returns the geometry of the rows under it. Leaves the row font set. A `live`
// panel stands on the frame file's header band and rail; the other one is quiet. `reserve` is the
// width kept free at the right of the rows.
function panelHead(ctx, hud, rect, { label, note, noteColor, live, maxRows, reserve }) {
  const { u } = hud;
  const px = Math.max(9, 18 * u), title = Math.max(9, 22 * u);
  // a quiet heading needs no band around it, and the short panel under it keeps the height
  const band = Math.round(title * (live ? 1.5 : 1.35)), inset = live ? Math.max(6, 10 * u) : 0;
  const mid = rect.y + band / 2;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `600 ${title}px ${MONO}`;
  ctx.letterSpacing = `${2 * u}px`;
  write(ctx, label, rect.x + inset, mid, live ? T.text : T.text2, 1);
  ctx.letterSpacing = '0px';
  ctx.textAlign = 'right';
  ctx.font = `${px}px ${MONO}`;
  write(ctx, note, rect.x + rect.w - (live ? inset * 0.6 : 0), mid, noteColor, 1);
  ctx.textAlign = 'left';

  const ch = charWidth(ctx, px);
  const top = rect.y + band + Math.max(4, 6 * u);
  const area = rect.y + rect.h - top;
  // besides the rows: one line for the cursor, and the extra height of the larger newest row
  const rows = Math.max(0, Math.min(maxRows, Math.floor(area / (px * 1.32) - 1.3)));
  return {
    px, ch, top, rows, rowH: area / (rows + 1.3), big: Math.max(px, 24 * u),
    left: rect.x + inset, right: rect.x + rect.w - reserve,
    groundX: rect.x + (live ? Math.max(4, 4 * u) : 0),   // row tints stop short of the rail
  };
}

// A column of rows scrolling upwards. It remembers when each new item arrived.
function feed() {
  let arrivals = new WeakMap(), slideAt = -Infinity, lastArrival = -Infinity;
  return {
    reset() {
      arrivals = new WeakMap();
      slideAt = lastArrival = -Infinity;
    },
    add(now, items) {
      if (!items.length) return;
      if (items.length <= 8 && now - lastArrival >= FLOOD) slideAt = now;
      for (const item of items) arrivals.set(item, now);
      lastArrival = now;
    },
    // Newest just above the cursor line. look: isBig(item, back), ground(item, age, back, x, y, w, h)
    // and paint(item, y, alpha, big, back). back counts rows from the newest.
    draw(ctx, hud, rect, g, items, look) {
      if (!g.rows) return;
      const now = hud.time;
      // the first repaint after an arrival starts part of the way: there may only be two or three
      const slid = hud.reducedMotion ? 1 : unit((now - slideAt + LEAD) / SLIDE);
      const offset = g.rowH * 1.15 * (1 - slid) ** 2;
      const bottom = rect.y + rect.h - g.rowH;   // where the cursor line starts

      ctx.save();
      ctx.beginPath();
      ctx.rect(rect.x, g.top, g.right - rect.x, rect.y + rect.h - g.top);
      ctx.clip();
      let rest = bottom;   // the top of the row, once it has stopped sliding
      for (let i = items.length - 1, back = 0; i >= 0; i--, back++) {
        const item = items[i];
        const big = look.isBig(item, back);
        const height = big ? g.rowH * 1.3 : g.rowH;
        rest -= height;
        const y = rest + offset;
        // no half rows at rest; a row may be cut only while it slides out
        if (offset < 0.5 ? rest < g.top - 0.5 : y + height < g.top + 1) break;
        const age = now - (arrivals.get(item) ?? -Infinity);
        const alpha = 0.8 + 0.2 * unit((rest - g.top) / Math.max(1, bottom - g.top - g.rowH));
        look.ground(item, age, back, g.groundX, y + 0.5, g.right - g.groundX, height - 1);
        look.paint(item, y + height / 2, big ? 1 : alpha, big, back);
      }
      // a still cursor: a blinking one would keep the panel repainting for ever
      if (offset < 0.5) fill(ctx, T.text3, 0.8, g.left, bottom + (g.rowH - g.px) / 2, g.ch, g.px);
      ctx.restore();
    },
  };
}

/* ---------- EVENT STREAM ---------- */

const stream = feed();
let lastSeq = null, lastPin = null;   // null until the first frame after a reset: what is there then just appears
const clocks = new WeakMap();
let density = { log: null, slots: 0, bars: [] };

function typeColor(record) {
  if (record.type === 'SPAWN') return T.ice;
  if (record.type === 'TOOL') return T.iris;
  if (record.type === 'TOKENS') return T.copper;
  return statusColor(record.status);
}

// The newest STATUS record of each agent that is still waiting.
function openWaits(hud) {
  const waiting = new Set(hud.agents.filter(a => a.status === 'waiting').map(a => a.tag));
  const open = new Set();
  for (let i = hud.log.length - 1; i >= 0 && waiting.size; i--) {
    const record = hud.log[i];
    if (record.type !== 'STATUS' || !waiting.delete(record.tag)) continue;
    if (record.status === 'waiting') open.add(record);
  }
  return open;
}

// Records per slice of time, oldest slice first, each with the colour most of its records have.
function densityBars(log, slots) {
  const at = [0];
  for (let i = 1; i < log.length; i++) at.push(at[i - 1] + Math.min(GAP_CAP, Math.max(0, log[i].clock - log[i - 1].clock)));
  const span = at[at.length - 1];
  const bins = Array.from({ length: slots }, () => new Map());
  log.forEach((record, i) => {
    const bin = bins[span ? Math.min(slots - 1, Math.floor(at[i] / span * slots)) : slots - 1];
    const color = typeColor(record);
    bin.set(color, (bin.get(color) ?? 0) + 1);
  });
  const bars = bins.map(bin => {
    let count = 0, color = null, best = 0;
    for (const [c, n] of bin) {
      count += n;
      if (n > best) [color, best] = [c, n];
    }
    return { count, color };
  });
  // full width is a busy slice, not the busiest: one burst must not flatten all the others
  const busy = bars.map(bar => bar.count).filter(Boolean).sort((a, b) => a - b);
  const full = busy[Math.floor(busy.length * 0.9)] || 1;
  for (const bar of bars) bar.share = Math.min(1, bar.count / full);
  return bars;
}

// The strip of horizontal bars beside the rows: how busy the run in hud.log was, newest at the bottom.
function drawDensity(ctx, hud, rect, g, width) {
  const x = rect.x + rect.w - width, height = rect.y + rect.h - g.top;
  const fit = Math.floor(height / Math.max(3, (hud.frame === 'portrait' ? 7 : 6) * hud.u));
  const slots = Math.max(1, Math.min(fit, Math.max(24, hud.log.length)));
  if (density.log !== hud.log || density.slots !== slots) {
    density = { log: hud.log, slots, bars: hud.log.length ? densityBars(hud.log, slots) : [] };
  }
  const pitch = height / slots, thick = Math.max(1, pitch - Math.max(1, 2 * hud.u));
  fill(ctx, T.grid, 1, x - Math.max(3, 5 * hud.u), g.top, 1, height);
  for (let i = 0; i < slots; i++) {
    const bar = density.bars[i], y = g.top + i * pitch;
    if (!bar?.count) {
      fill(ctx, T.grid, 1, x + width - 3, y, 3, thick);
      continue;
    }
    const long = Math.max(4, width * bar.share);
    fill(ctx, bar.color, 0.4 + 0.35 * i / slots, x + width - long, y, long, thick);
    fill(ctx, bar.color, 1, x + width - long, y, Math.max(1.5, 2 * hud.u), thick);
  }
}

const newestSeq = log => (log.length ? log[log.length - 1].seq : -1);
const common = hud => `${stateOf(hud)}|${moving(hud)}|${hud.frame}|${hud.mode}|${hud.power}|${hud.finale}|${hud.reducedMotion}|${hud.focus?.tag ?? ''}|${hud.pinned?.tag ?? ''}`;

Show.panel('logMain', {
  fps: 10,
  stamp: hud => `${newestSeq(hud.log)}|${hud.log.length}|${hud.totals.waiting}|${common(hud)}`,
  reset() {
    stream.reset();
    lastSeq = null;
    density = { log: null, slots: 0, bars: [] };
  },
  draw(ctx, hud, rect) {
    const { log, time } = hud;
    const newest = newestSeq(log), pinned = hud.pinned ?? null;
    if (pinned !== lastPin) {   // another log altogether: it is simply there
      lastPin = pinned;
      stream.reset();
      lastSeq = null;
    }
    if (lastSeq !== null && newest > lastSeq) {
      let from = log.length;
      while (from > 0 && log[from - 1].seq > lastSeq) from--;
      let fresh = log.slice(from);
      // history that lands all at once simply appears; only what happens now is animated
      if (fresh.length > BACKLOG_COUNT) fresh = [];
      else if (hud.mode === 'live') fresh = fresh.filter(r => hud.now - r.clock < BACKLOG_AGE);
      stream.add(time, fresh);
    } else if (lastSeq !== null && newest < lastSeq) stream.reset();
    lastSeq = newest;

    ctx.save();
    // the density strip: narrow beside the rows in Wide, all the spare width in Portrait
    const charGuess = Math.max(9, 18 * hud.u) * 0.55;
    const strip = hud.frame === 'portrait' ? Math.max(44 * hud.u, rect.w - 48 * charGuess) : Math.max(24, 54 * hud.u);
    const g = panelHead(ctx, hud, rect, {
      label: 'EVENT STREAM', noteColor: T.iris,
      note: pinned ? `ONLY ${pinned.tag}` : newest < 0 ? '' : `${number.format(newest)} REC`,
      live: true, maxRows: 30, reserve: strip + Math.max(6, 10 * hud.u),
    });
    const { ch, left, right } = g;
    const open = openWaits(hud);
    let most = 1;   // the largest token figure on screen sets the scale of the little bars
    for (let i = Math.max(0, log.length - g.rows); i < log.length; i++) most = Math.max(most, log[i].amount || 0);
    const failed = r => r.type === 'STATUS' && r.status === 'failed';
    const TAG = 9, TYPE = 16, VALUE = 23;   // columns, in characters from the left

    stream.draw(ctx, hud, rect, g, log, {
      isBig: (record, back) => back === 0 || open.has(record) || failed(record),
      ground(record, age, back, x, y, w, h) {
        if (open.has(record)) fill(ctx, T.rowWaiting, 1, x, y, w, h);
        else if (failed(record)) fill(ctx, T.status.failed, 0.13 + 0.25 * unit(1 - age / FLASH), x, y, w, h);
        else if (!back) fill(ctx, T.rowHi, 1, x, y, w, h);
        const fresh = unit(1 - age / LIGHT);
        if (fresh) fill(ctx, typeColor(record), 0.16 * fresh, x, y, w, h);
      },
      paint(record, y, alpha, big, back) {
        const color = typeColor(record);
        let clock = clocks.get(record);
        if (!clock) clocks.set(record, clock = clockText(record.clock));
        write(ctx, clock, left, y, T.text3, alpha);
        const tagColor = big || back < 6 ? T.text : T.text2;
        const value = String(record.text);
        // what stands before the value: a status glyph, or the new child's own colour
        const status = record.type === 'STATUS', spawn = record.type === 'SPAWN';
        const lead = status ? 1.6 : spawn ? 1 : 0;
        const before = (x, one) => {
          if (status) glyph(ctx, g, record.status, x + one * 0.55, y, alpha, big);
          else if (spawn) accent(ctx, g, value, x, y, alpha, big);
        };
        const tokenBar = (from, to) => {
          const room = to - from - ch;
          if (!(record.amount > 0) || room <= 2 * ch) return;
          fill(ctx, color, alpha * 0.18, from, y - 1, room, 2);
          fill(ctx, color, alpha, from, y - g.px * 0.2, Math.max(2, room * record.amount / most), g.px * 0.4);
        };

        if (big) {
          // larger type after the time: tag, type, value
          const start = left + TAG * ch;
          const head = `${record.tag} ${record.type.padEnd(6)} `;
          const one = bigFont(ctx, g, 1 + head.length + lead + value.length, right - start);
          const x = start + one, valueX = x + (head.length + lead) * one;
          accent(ctx, g, record.tag, start, y, alpha, true);
          write(ctx, record.tag, x, y, tagColor, alpha);
          write(ctx, record.type, x + (record.tag.length + 1) * one, y, color, alpha);
          before(x + head.length * one, one);
          const text = clip(value, Math.floor((right - valueX) / one + 0.01));
          write(ctx, text, valueX, y, color, alpha);
          ctx.font = `${g.px}px ${MONO}`;
          tokenBar(valueX + (text.length + 1) * one, right);
          return;
        }
        accent(ctx, g, record.tag, left + TAG * ch, y, alpha, false);
        write(ctx, record.tag, left + (TAG + 1) * ch, y, tagColor, alpha);
        write(ctx, record.type, left + TYPE * ch, y, color, alpha);
        before(left + VALUE * ch, ch);
        const x = left + (VALUE + lead) * ch;
        const text = clip(value, Math.floor((right - x) / ch));
        write(ctx, text, x, y, color, alpha);
        // where there is room, the record's number at the right
        const serial = '#' + record.seq;
        const serialX = right - serial.length * ch;
        const end = x + (text.length + 1) * ch;
        const numbered = end <= serialX;
        if (numbered) write(ctx, serial, serialX, y, T.text3, alpha);
        tokenBar(end, numbered ? serialX : right);
      },
    });
    drawDensity(ctx, hud, rect, g, strip);
    ctx.restore();
  },
});

/* ---------- NODE SNAPSHOTS ---------- */

const samples = feed();   // never told of arrivals: a new line simply appears, in one repaint
let lines = [], sampledAt = -Infinity, sampledIndex = -1, sampleCount = 0;
let sampled = new WeakMap();   // each agent as it was in its newest line
let snapPin = null;            // the one agent the panel is about while it is pinned

const isActive = a => a.status === 'working' || a.status === 'waiting';
const remember = a => sampled.set(a, { changed: a.changedAt, status: a.status, tool: a.tool, tokens: a.tokens });
function snapshot(agent) {
  remember(agent);
  return {
    agent,
    tag: agent.tag,
    name: agent.name,
    status: agent.status,
    elapsed: elapsedText(agent.elapsed),
    tokens: agent.tokens ? number.format(agent.tokens) : '—',   // 0 means no figure yet
    tool: agent.tool,
  };
}

// There is something new to write about an agent: another status, a tool it has started, or more tokens.
// (A tool that only ends is no news: a replay has no record of that moment.)
function changed(a) {
  const was = sampled.get(a);
  return !was || (was.changed !== a.changedAt && (!!a.tool || a.status !== was.status || a.tokens !== was.tokens));
}
// The agents still to be written about. With none left the panel comes to rest.
const pending = hud => hud.agents.filter(a => (!hud.pinned || a === hud.pinned) && changed(a));

function isDue(hud) {
  if (!hud.agents.length) return false;
  if (!lines.length) return true;
  if (!pending(hud).length) return false;
  if (!paced(hud)) return true;   // nothing works: what is left is written at once, and then it is still
  const pace = lines.length < SAMPLE_ROWS ? FILL_EVERY : SAMPLE_EVERY;
  return hud.time - sampledAt >= pace || hud.time < sampledAt;
}

function sample(hud) {
  const { agents } = hud;
  sampledAt = hud.time;
  sampleCount++;
  if (!lines.length) {
    // a new tree: the panel starts with one line for every agent, the busy ones at the bottom
    const all = [...agents.filter(a => !isActive(a)), ...agents.filter(isActive)].filter(a => !hud.pinned || a === hud.pinned);
    all.forEach(remember);
    lines = all.slice(-20).map(snapshot);
    return;
  }
  const pool = pending(hud);
  if (!paced(hud)) {
    lines = [...lines, ...pool.map(snapshot)].slice(-20);
    return;
  }
  // otherwise one line about the next of them, in turn
  const agent = pool.find(a => agents.indexOf(a) > sampledIndex) ?? pool[0];
  sampledIndex = agents.indexOf(agent);
  lines = [...lines.slice(-19), snapshot(agent)];
}

Show.panel('logSnap', {
  fps: 10,
  stamp: hud => `${hud.agents.map(a => a.status).join()}|${hud.agents.some(a => a.name)}|${common(hud)}`,
  // the sampler's turn; a line about to be written counts as written, so one turn is one change
  tick: hud => sampleCount + isDue(hud),
  reset() {
    lines = [];
    sampledAt = -Infinity;
    sampledIndex = -1;
    sampled = new WeakMap();
  },
  draw(ctx, hud, rect) {
    if (snapPin !== (hud.pinned ?? null)) {   // pinned: only its own lines, from now on; let go: everyone's again
      snapPin = hud.pinned ?? null;
      lines = lines.filter(line => line.agent === snapPin);
      sampledAt = -Infinity;
    }
    if (isDue(hud)) sample(hud);

    const { working, waiting } = hud.totals;
    // an agent that only waits for the viewer is not called active
    const busy = working ? `${working + waiting} ACTIVE` : waiting ? `${waiting} WAITING` : '';
    ctx.save();
    const g = panelHead(ctx, hud, rect, {
      label: 'NODE SNAPSHOTS', noteColor: T.text2,
      note: hud.pinned ? `ONLY ${hud.pinned.tag}` : busy || (hud.agents.length ? `${hud.agents.length} NODES` : ''),
      live: false, maxRows: SAMPLE_ROWS, reserve: 0,
    });
    const { ch, right } = g;
    const left = rect.x + ch * 1.2;
    // Column edges in ordinary characters, wide enough for the larger type to line up too.
    const elapsedEnd = left + 14.25 * ch, tokensEnd = left + 28.4 * ch, atDoing = left + 33 * ch;
    const namedTokensEnd = left + 19.6 * ch, atName = left + 25.8 * ch;
    const waitingNow = line => line.status === 'waiting' && line.agent.status === 'waiting';

    samples.draw(ctx, hud, rect, g, lines, {
      isBig: (line, back) => back === 0 || waitingNow(line) || line.status === 'failed',
      ground(line, _age, back, x, y, w, h) {
        if (waitingNow(line)) fill(ctx, T.rowWaiting, 1, x, y, w, h);
        else if (line.status === 'failed') fill(ctx, T.status.failed, 0.14, x, y, w, h);
        else if (!back) fill(ctx, T.rowHi, 1, x, y, w, h);
      },
      paint(line, y, alpha, big, back) {
        const recent = big || back < 6;
        // a sampled name goes away again as soon as "Show names" is switched off
        const named = !!(line.name && line.agent.name);
        const tokensX = named ? namedTokensEnd : tokensEnd;
        accent(ctx, g, line.tag, rect.x, y, alpha, big);
        const cell = (text, x, room, shade) => {
          const one = big ? bigFont(ctx, g, text.length, room) : ch;
          write(ctx, clip(text, Math.floor(room / one + 0.01)), x, y, shade, alpha);
          if (big) ctx.font = `${g.px}px ${MONO}`;
        };
        cell(line.tag, left, 5.4 * ch, recent ? T.text : T.text2);
        ctx.textAlign = 'right';
        cell(line.tokens, tokensX, 13.4 * ch, line.tokens === '—' ? T.text3 : T.copper);
        if (!named) write(ctx, line.elapsed, elapsedEnd, y, recent ? T.silver : T.text3, alpha);
        ctx.textAlign = 'left';
        write(ctx, 'TOK', tokensX + 0.6 * ch, y, T.text3, alpha);
        // with a name, it takes the place of the elapsed time and the tool
        if (named) {
          glyph(ctx, g, line.status, atName - ch * 1.2, y, alpha, big);
          cell(line.name, atName, right - atName, T.text);
        } else if (line.tool && line.status !== 'waiting' && line.status !== 'failed') {
          cell(line.tool, atDoing, right - atDoing, T.iris);
        } else {
          glyph(ctx, g, line.status, atDoing + ch * 0.5, y, alpha, big);
          cell(line.status.toUpperCase(), atDoing + ch * 1.6, right - atDoing - ch * 1.6, statusColor(line.status));
        }
      },
    });
    ctx.restore();
  },
});

})();

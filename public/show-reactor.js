// Show tab style "Neural Reactor": a white-hot core, one ring per generation, light that travels
// when something really happens. Contract: SCHEMA.md sections 4, 6, 9.7 and 9.12.
// The reactor is ice, and turns to the waiting colour while somebody is waited for. It moves only while
// something works; at idle a live view keeps one slow heartbeat, a resting animation. Each node's end
// shows its tool in the core and its state on the rim (ShowTheme.node). With a node pinned, its line back
// to the core is lit and the rest stands back.
'use strict';
(() => {

const T = window.ShowTheme;
const TAU = Math.PI * 2;
// ring radius per depth, as a fraction of the two half-axes below (both in safe-box heights)
const RINGS = [0, 0.76, 1.04, 1.15, 1.2];
const RX = 0.22, RY = 0.33;
const GROW = 0.35;            // seconds for the impulse, and then for the blossom
const MAX_DROPS = 100;
const RAIN = '0101010011{}[]()<>/\\|+-×÷=≠∑∂√≈';
// How much of its working pace each ambient motion keeps while nothing is working, in a live view:
// 0 holds it still.
const IDLE_ROCK = 0;       // the whole tree rocking
const IDLE_ORBIT = 0;      // the orbit lines, their beads and the shells
const IDLE_BREATH = 0;     // the core's size swelling and the glow of working nodes
const IDLE_RAIN = 0;       // the symbol columns
const RAIN_MOVES = true;   // false: the symbol columns never move, working or not
const HEART_PERIOD = 4;    // the resting glow at idle: seconds a beat
const HEART_DEPTH = 0.2;   // and how far it rises and falls; 0 is a steady glow
const PACE = { rock: IDLE_ROCK, orbit: IDLE_ORBIT, breath: IDLE_BREATH, rain: IDLE_RAIN };
const MONO = 'ui-monospace, "Cascadia Mono", Consolas, monospace';

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const ease = p => p * p * (3 - 2 * p);
const easeOut = p => 1 - (1 - p) ** 3;
const approach = (from, to, step) => (from === undefined ? to : from + clamp(to - from, -step, step));
const mix = (a, b, t) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) +
  parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
// what each ice becomes while somebody is waited for, and the colour part of the way there
const WARM = { [T.ice]: T.status.waiting, [T.iceHot]: mix(T.status.waiting, T.iceHot, 0.5), [T.iceDeep]: mix(T.status.waiting, T.bg, 0.45) };
const tint = (ice, warm) => (warm ? mix(ice, WARM[ice], warm) : ice);

// What the scene says is going on (SCHEMA.md 9.7 and 9.12), eased so that nothing snaps.
// Every ambient motion reads one of `clocks`, which run while something works and hold their places
// otherwise. `warm` is how far the centrepiece has turned to the waiting colour; `glow` is what its glow
// is multiplied by: the slow pulse of a wait with nothing working, or the heartbeat of a live view at idle.
function mood() {
  let state = null, busy = false, go = 0, warm = 0, beat = 0, heart = 0;
  const clocks = { rock: 0, orbit: 0, breath: 0, rain: 0 };
  return scene => {
    const { totals, time, dt, reducedMotion: still, finale } = scene;
    const told = scene.state ?? (totals.waiting ? 'waiting' : totals.working ? 'working' : 'idle');
    const first = state === null;
    if (told !== 'offline' || first) {   // offline changes nothing: what was there is held
      state = told !== 'offline' ? told : totals.waiting ? 'waiting' : 'idle';
      busy = state === 'working' || (state === 'waiting' && totals.working > 0);
    }
    const stalled = state === 'waiting' && !busy;
    const step = first ? 1 : dt / 0.5;
    go = approach(go, busy && !finale && !still ? 1 : 0, step);
    warm = approach(warm, state === 'waiting' ? 1 : 0, step);
    beat = approach(beat, stalled && !finale && !still ? 1 : 0, step);
    heart = approach(heart, state === 'idle' && scene.mode !== 'replay' && !still ? 1 : 0, step);
    for (const name in PACE) clocks[name] += dt * (go + heart * PACE[name]);
    const glow = 1 + 0.28 * beat * Math.sin(time * TAU / 2.8) + HEART_DEPTH * heart * Math.sin(time * TAU / HEART_PERIOD);
    return { state, stalled, clocks, glow, warm: Math.round(warm * 12) / 12, atRest: state === 'idle' || !!finale };
  };
}
// light travels to or from a node only if something there can be going on
const travels = (node, scene, m) => !scene.reducedMotion && !m.stalled && node.status !== 'waiting';
const overshoot = p => 1 + 2.6 * (p - 1) ** 3 + 1.6 * (p - 1) ** 2;
// Wide only: a branch pointing nearly straight up or down leans to one side as a whole, so that its
// generations do not bunch against the headline. Depends only on fixed places, so nothing moves.
function lean(node) {
  let first = node;
  while (first.depth > 1) first = first.parent;
  const a = first.s.a, upright = clamp((Math.abs(Math.sin(a)) - 0.93) / 0.07);
  return upright * Math.max(0, node.s.r - RINGS[1]) * Math.sin(a) * (Math.cos(a) >= 0 ? 1 : -1);
}
// leaves a distance alone up to most of the limit, then eases it in so it never passes it
function fold(v, limit) {
  const knee = limit * 0.78, past = Math.abs(v) - knee;
  return past <= 0 ? v : Math.sign(v) * (knee + (limit - knee) * (1 - Math.exp(-past / (limit - knee))));
}

function random(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- cached images ---------- */

const sprites = new Map();
function sprite(color) {
  let image = sprites.get(color);
  if (image) return image;
  image = document.createElement('canvas');
  image.width = image.height = 128;
  const g = image.getContext('2d');
  const fill = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, a] of [[0, 1], [0.14, 0.7], [0.3, 0.3], [0.55, 0.09], [1, 0]]) fill.addColorStop(at, T.alpha(color, a));
  g.fillStyle = fill;
  g.fillRect(0, 0, 128, 128);
  sprites.set(color, image);
  return image;
}
function glow(ctx, color, x, y, radius, alpha) {
  if (alpha <= 0.004 || radius <= 0) return;
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(sprite(color), x - radius, y - radius, radius * 2, radius * 2);
  ctx.globalAlpha = 1;
}
function ring(ctx, x, y, r, color, width, alpha = 1, from = 0, to = TAU) {
  ctx.globalAlpha = clamp(alpha);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), from, to);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// the core's bright ball, drawn once in each colour
const pearls = [];
function pearlSprite(amber) {
  const at = amber ? 1 : 0;
  if (pearls[at]) return pearls[at];
  const image = pearls[at] = document.createElement('canvas');
  image.width = image.height = 192;
  const g = image.getContext('2d');
  const fill = g.createRadialGradient(77, 75, 0, 96, 96, 96);
  fill.addColorStop(0, tint(T.iceHot, at));
  fill.addColorStop(0.55, tint(T.iceHot, at));
  fill.addColorStop(1, T.alpha(tint(T.ice, at), 0.88));
  g.fillStyle = fill;
  g.beginPath();
  g.arc(96, 96, 96, 0, TAU);
  g.fill();
  return image;
}

/* The host paints the background; these are only the specks and symbols over it. */
// dust that never moves, on a clear layer
function dust(w, h, scale, lite) {
  const image = document.createElement('canvas');
  image.width = Math.max(1, Math.round(w * scale));
  image.height = Math.max(1, Math.round(h * scale));
  const g = image.getContext('2d');
  g.scale(scale, scale);
  g.fillStyle = T.text2;
  const next = random(7);
  const stars = Math.round(w * h / 4200);
  for (let i = 0; i < stars; i++) {
    const x = next() * w, y = next() * h, size = next();
    if (lite && i % 2) continue;
    const centre = Math.hypot((x - w / 2) / (h * 0.3), (y - h / 2) / (h * 0.42));
    g.globalAlpha = (0.05 + 0.3 * size ** 4) * clamp(centre, 0.25, 1);
    g.fillRect(x, y, 0.6 + size * 0.9, 0.6 + size * 0.9);
  }
  return image;
}

// Six slow columns of symbols at each outer edge. Made up here, the same set every time.
function makeRain() {
  const next = random(41);
  return Array.from({ length: 12 }, (_, i) => ({
    side: i < 6 ? 0 : 1,
    lane: i % 6,
    jitter: next() * 0.006,
    speed: 7 + next() * 11,
    alpha: 0.03 + next() * 0.03,
    offset: next() * 600,
    glyphs: Array.from({ length: 40 }, () => RAIN[Math.floor(next() * RAIN.length)]),
  }));
}

/* ---------- layout ---------- */

const ringOf = depth => RINGS[Math.min(depth, RINGS.length - 1)];
// position on the flat (unrocked) picture, in safe-box heights from the centre
const flat = (a, r) => [Math.cos(a) * r * RX, Math.sin(a) * r * RY];

// The free spot nearest the wanted angle on this generation's ring; positions are never revised.
function claim(node, wanted, reach, taken, gap) {
  const base = ringOf(node.depth);
  const step = gap / (base * (RX + RY) / 2);
  let best = null;
  // a full territory widens before nodes are allowed to pile up
  for (const [wide, penalty] of [[1, 0], [1.8, 0.008], [3, 0.016]]) {
    for (const lift of [0, 0.11, -0.1, 0.2, -0.17]) {
      const r = Math.min(1.2, base + lift);   // further out would leave the safe box
      for (let i = 0; i < 25; i++) {
        const turn = (i % 2 ? (i + 1) / 2 : -i / 2) * step;
        if (Math.abs(turn) > reach * wide + 1e-6 && i > 2) continue;
        const [x, y] = flat(wanted + turn, r);
        let room = Infinity;
        for (const [ox, oy] of taken) room = Math.min(room, Math.hypot(x - ox, y - oy));
        // a crowded ring: fall back to the roomiest spot, preferring ones near the wanted angle
        const score = Math.min(room, gap) - Math.abs(turn) * 0.004 - Math.abs(lift) * 0.01 - penalty;
        if (!best || score > best.score) best = { a: wanted + turn, r, x, y, score };
        if (room >= gap) return best;
      }
    }
  }
  return best;
}

function seat(node, spot, half) {
  const s = node.s;
  s.a = spot.a;
  s.r = spot.r;
  s.half = half;
  s.z = (((node.index * 0.618 + node.depth * 0.377 + (node.parent?.index ?? 0) * 0.219) % 1) * 2 - 1);
  s.phase = (s.z + 1) * 9.3;
}

function layout(nodes) {
  const fresh = nodes.filter(n => n.parent && n.s.a === undefined);
  if (!fresh.length) return;
  const taken = nodes.filter(n => n.parent && n.s.a !== undefined).map(n => flat(n.s.a, n.s.r));
  const gap = nodes.length > 26 ? 0.043 : 0.058;
  const put = (node, wanted, reach, half) => {
    const spot = claim(node, wanted, reach, taken, gap);
    seat(node, spot, half);
    taken.push([spot.x, spot.y]);
  };

  // first generation: spread around the core
  const first = fresh.filter(n => n.depth === 1);
  if (first.length > 1 && !nodes.some(n => n.depth === 1 && n.s.a !== undefined)) {
    // all at once: room in proportion to what each one carries
    const weigh = n => 1 + n.children.reduce((sum, c) => sum + weigh(c) * 0.45, 0);
    const weights = first.map(weigh);
    const total = weights.reduce((a, b) => a + b, 0);
    const k = first.length;
    let at = (k === 2 ? -0.6 : -Math.PI / 2) - weights[0] / total * Math.PI;
    if (k % 4 === 0) at += Math.PI / k;
    first.forEach((node, i) => {
      const span = weights[i] / total * TAU;
      put(node, at + span / 2, span / 2, clamp(span / 2, 0.3, 0.95));
      at += span;
    });
  } else {
    for (const node of first) {
      const used = nodes.filter(n => n.depth === 1 && n.s.a !== undefined).map(n => ((n.s.a % TAU) + TAU) % TAU).sort((a, b) => a - b);
      let wanted = -0.96, half = 0.95;
      if (used.length) {
        let widest = 0;
        used.forEach((a, i) => {
          const span = (i + 1 < used.length ? used[i + 1] : used[0] + TAU) - a;
          if (span > widest + 1e-6) { widest = span; wanted = a + span / 2; }
        });
        half = clamp(widest / 4, 0.3, 0.9);
      }
      put(node, wanted, Math.PI, half);
    }
  }
  // descendants: beside their siblings, inside their parent's territory
  for (const node of fresh) {
    if (node.depth < 2) continue;
    const { a, half } = node.parent.s;
    put(node, a, half, clamp(half * 0.6, 0.22, 0.6));
  }
}

// Where the stage's edge has folded nodes onto each other they are moved apart, up and down only, until their
// rims are clear. Who goes up is settled by their places in the layout, so the slow rock never swaps a pair.
function part(nodes, high, low) {
  if (nodes.length > 80) return;   // a crowd overlaps whatever is done
  for (let turn = 0; turn < 4; turn++) {
    let moved = false;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i].s, b = nodes[j].s, dx = b.x - a.x;
        const need = ((nodes[i].rim || 0) + (nodes[j].rim || 0)) * 0.74;   // rim to rim, and a little air
        if (Math.abs(dx) >= need) continue;
        const [upper, lower] = a.rank <= b.rank ? [a, b] : [b, a];
        const short = Math.sqrt(need * need - dx * dx) - (lower.y - upper.y);
        // far enough apart the other way round is apart too
        if (short < 0.1 || upper.y - lower.y >= need) continue;
        upper.y = Math.max(high, upper.y - short / 2);
        lower.y = Math.min(low, lower.y + short / 2);
        moved = true;
      }
    }
    if (!moved) return;
  }
}

/* ---------- links ---------- */

function curve(node) {
  const a = node.parent.s, b = node.s;
  const dx = b.x - a.x, dy = b.y - a.y;
  const bend = node.depth === 1 ? (node.index % 2 ? 0.15 : -0.15) : (b.a >= a.a ? 0.14 : -0.14);
  return [a.x, a.y, a.x + dx * 0.5 - dy * bend, a.y + dy * 0.5 + dx * bend, b.x, b.y];
}
function point([x0, y0, x1, y1, x2, y2], t) {
  const u = 1 - t;
  return [u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2];
}
// the path of a tapering band along the first `upTo` of the curve; the caller fills it
const STEPS = 18, side = new Float32Array((STEPS + 1) * 2);
function band(ctx, c, upTo, wide, thin) {
  ctx.beginPath();
  for (let i = 0; i <= STEPS; i++) {
    const t = upTo * i / STEPS, v = 1 - t;
    const x = v * v * c[0] + 2 * v * t * c[2] + t * t * c[4];
    const y = v * v * c[1] + 2 * v * t * c[3] + t * t * c[5];
    const tx = v * (c[2] - c[0]) + t * (c[4] - c[2]);
    const ty = v * (c[3] - c[1]) + t * (c[5] - c[3]);
    const half = (wide + (thin - wide) * t) / 2 / (Math.hypot(tx, ty) || 1);
    if (i) ctx.lineTo(x - ty * half, y + tx * half);
    else ctx.moveTo(x - ty * half, y + tx * half);
    side[i * 2] = x + ty * half;
    side[i * 2 + 1] = y - tx * half;
  }
  for (let i = STEPS; i >= 0; i--) ctx.lineTo(side[i * 2], side[i * 2 + 1]);
}

/* ---------- the style ---------- */

function create() {
  const rain = makeRain();
  let back = null, backKey = '';
  let strips = [], stripKey = '';
  const linkFades = new Map();
  let drops = [], pulseAt = null, read = mood(), coreLevel;

  // each column's forty symbols are drawn once into a strip, which then only slides
  function rainStrips(size, step, scale) {
    const key = `${size}@${scale}`;
    if (key === stripKey) return strips;
    stripKey = key;
    strips = rain.map(column => {
      const image = document.createElement('canvas');
      image.width = Math.ceil(size * 1.6 * scale);
      image.height = Math.ceil(40 * step * scale);
      const g = image.getContext('2d');
      g.scale(scale, image.height / (40 * step));
      g.font = `${size}px ${MONO}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = T.text2;
      column.glyphs.forEach((glyph, i) => {
        g.globalAlpha = column.alpha * (0.65 + 0.35 * Math.sin(i * 0.7));
        g.fillText(glyph, size * 0.8, (i + 0.5) * step);
      });
      return image;
    });
    return strips;
  }

  function drawRain(ctx, w, h, H, time, scale, lite) {
    const size = clamp(H * 0.0155, 8, 15);
    const step = size * 1.75, tall = step * 40;
    const lane = Math.max(w * 0.0165, size * 1.45);
    const images = rainStrips(size, step, scale);
    for (let i = 0; i < rain.length; i++) {
      const column = rain[i];
      if (lite && i % 2) continue;
      // the columns stay in the outer tenth of the canvas, so a narrow one gets fewer
      const inset = column.jitter * w + column.lane * lane + size * 0.5;
      if (inset > w * 0.105) continue;
      const x = column.side ? w - inset : inset;
      for (let y = (time * column.speed + column.offset) % tall - tall - step / 2; y < h; y += tall) {
        ctx.drawImage(images[i], x - size * 0.8, y, size * 1.6, tall);
      }
    }
  }

  function onEvent(event, time, travel) {
    const node = event.node, s = node.s;
    if (event.type === 'spawn') {
      const after = node.parent?.s.spawnAt;
      s.spawnAt = after === undefined ? time : Math.max(time, after + GROW);
    } else if (event.type === 'status') {
      // a node that appears and finishes in the same breath still blossoms first
      s.statusAt = s.spawnAt === undefined ? time : Math.max(time, s.spawnAt + GROW * 2);
    } else if (event.type === 'tool') {
      s.toolAt = time;
      s.toolName = String(event.tool || '').toUpperCase();
    } else if (event.type === 'tokens') {
      if (!travel) { s.fedAt = time; return; }   // a brief glow where it stands instead
      const count = clamp(Math.floor(Math.log2(1 + event.amount / 1500)), 1, 9);
      for (let i = 0; i < count && drops.length < MAX_DROPS; i++) {
        drops.push({ node, u: -i * 0.22, angle: (node.index + i) * 2.399963 });
      }
    }
  }

  function drawLink(ctx, node, scene, u, boost, m) {
    const { time } = scene, reduced = !travels(node, scene, m);
    const s = node.s;
    const age = s.spawnAt === undefined ? Infinity : time - s.spawnAt;
    if (age < 0) return;
    const grown = reduced ? 1 : ease(clamp(age / GROW));
    const c = curve(node);
    const status = node.status;
    // links are ice; the status only sets how brightly. A working node's link stays ice through a wait.
    const warm = status === 'working' && !m.stalled ? 0 : m.warm;
    s.str = approach(s.str, { working: 1, waiting: 0.74, failed: 0.56, done: 0.56, idle: 0.36 }[status] ?? 0, scene.dt * 1.2);
    s.work = approach(s.work, status === 'working' ? 1 : 0, scene.dt * 2);
    const own = s.str + (status === 'done' ? boost * 0.4 : 0);
    const lit = node.lit || 0, back = 1 - 0.72 * (node.dim || 0);
    const strength = (own + (1 - own) * lit) * back;
    const deep = node.depth > 1 ? 0.88 : 1;
    const wide = 5 * u * deep * (1 + 0.5 * lit), thin = 2.2 * u * deep * (1 + 0.7 * lit);
    const fadeIn = reduced ? clamp(age / GROW) : 1;

    ctx.globalAlpha = 0.34 * fadeIn * back;
    ctx.fillStyle = tint(T.iceDeep, warm);
    band(ctx, c, grown, wide, thin);
    ctx.fill();
    if (strength > 0) {
      // one gradient from 0 to 1, laid along each link's own chord as it is filled
      const colour = tint(T.ice, warm);
      let linkFade = linkFades.get(colour);
      if (!linkFade) {
        linkFade = ctx.createLinearGradient(0, 0, 1, 0);
        linkFade.addColorStop(0, T.alpha(colour, 0.16));
        linkFade.addColorStop(0.55, T.alpha(colour, 0.62));
        linkFade.addColorStop(1, colour);
        linkFades.set(colour, linkFade);
      }
      const dx = c[4] - c[0], dy = c[5] - c[1];
      const lay = () => {
        ctx.save();
        ctx.transform(dx, dy, -dy, dx, c[0], c[1]);
        ctx.fillStyle = linkFade;
        ctx.fill();
        ctx.restore();
      };
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = strength * fadeIn;
      band(ctx, c, grown, wide * 0.6, thin);
      lay();
      const halo = Math.max(s.work, (status === 'done' && boost > 0) || lit > 0 ? 1 : 0);
      if (halo > 0) {
        ctx.globalAlpha *= (0.3 + 0.25 * lit) * halo;
        band(ctx, c, grown, wide * 2.2, thin * 3);
        lay();
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.globalAlpha = 1;

    if (!reduced && grown < 1) {   // the impulse that draws the link
      const [x, y] = point(c, grown);
      ctx.globalCompositeOperation = 'lighter';
      glow(ctx, T.ice, x, y, 34 * u, 0.9);
      glow(ctx, T.iceHot, x, y, 13 * u, 1);
      for (let i = 1; i < 5; i++) {
        const [tx, ty] = point(c, Math.max(0, grown - i * 0.055));
        glow(ctx, T.ice, tx, ty, (16 - i * 2.4) * u, 0.55 - i * 0.1);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  // droplets of light travelling inward, link by link, to the core: tokens, so copper
  function drawDrops(ctx, scene, cx, cy, u, H, m) {
    const alive = [];
    // a wait with nothing working stops them where they are and takes them away; at idle they hurry home
    const rush = m.state === 'idle' ? 2.5 : 1, left = m.stalled ? 1 - m.warm : 1;
    if (!left) drops = [];
    for (const drop of drops) {
      if (!m.stalled) drop.u += scene.dt * rush / (drop.node.parent ? 0.7 : 1.3);
      let x, y, fade = 1;
      if (drop.u >= 1) {
        if (!drop.node.parent?.parent) continue;
        drop.node = drop.node.parent;
        drop.u -= 1;
      }
      alive.push(drop);
      if (drop.u < 0) continue;
      if (drop.node.parent) {
        [x, y] = point(curve(drop.node), 1 - ease(drop.u));
      } else {   // the root's own tokens spiral into the core
        const r = H * (0.12 - 0.095 * ease(drop.u));
        const a = drop.angle + drop.u * 2.2;
        x = cx + Math.cos(a) * r;
        y = cy + Math.sin(a) * r;
        fade = Math.sin(Math.PI * drop.u);
      }
      glow(ctx, T.copper, x, y, 12 * u, 0.95 * fade * left);
      glow(ctx, T.iceHot, x, y, 3.6 * u, 0.8 * fade * left);
    }
    drops = alive;
  }

  function drawNode(ctx, node, scene, u, H, boost, m) {
    const { time } = scene, reduced = !travels(node, scene, m);
    const s = node.s;
    const age = s.spawnAt === undefined ? Infinity : time - s.spawnAt - (reduced ? 0 : GROW);
    if (age < 0) return;
    const grow = reduced || age >= GROW ? 1 : Math.max(0, overshoot(age / GROW));
    const base = (node.depth === 1 ? 0.0135 : node.depth === 2 ? 0.0108 : 0.0093) * clamp(1.12 - scene.nodes.length / 130, 0.72, 1);
    const least = T.least(scene, node) * grow;
    const r = Math.max(base * H * s.k * grow, least);
    const { x, y } = s;
    const light = s.light * (1 - 0.68 * (node.dim || 0));
    const changed = s.statusAt === undefined ? Infinity : time - s.statusAt;
    // until the change is due to be shown, a node that just appeared still looks busy
    const status = changed < 0 ? 'working' : node.status;
    const hue = T.status[status] || T.status.idle;
    let size = r;

    ctx.globalCompositeOperation = 'lighter';
    if (s.fedAt !== undefined && time - s.fedAt < 0.5) glow(ctx, T.copper, x, y, r * 6, 0.45);
    if (reduced && age < 0.6) glow(ctx, T.iceHot, x, y, r * 6, 0.6 * (1 - age / 0.6));

    // a node that has just stopped working lets its glow go rather than dropping it
    if (status === 'idle' && s.work > 0) glow(ctx, T.status.working, x, y, r * 5, 0.5 * s.work * light);
    if (status === 'working') {
      const breath = scene.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(m.clocks.breath * 1.7 + s.phase);
      glow(ctx, hue, x, y, r * (4.6 + breath), (0.4 + 0.24 * breath) * light);
    } else if (status === 'waiting') {
      size = r * 1.15;
      glow(ctx, hue, x, y, r * 4.8, 0.5 * light);
    } else if (status === 'done') {
      const settle = reduced ? 1 : ease(clamp(changed / 0.9));
      size = r * (1 - 0.14 * settle + boost * 0.08);
      glow(ctx, hue, x, y, r * (4.8 - 2.6 * settle + boost * 1.6), (0.6 - 0.32 * settle + boost * 0.3) * light);
    } else if (status === 'failed') {
      const flash = changed < 0.12 || (changed > 0.22 && changed < 0.36);
      size = r * 1.15;
      glow(ctx, hue, x, y, r * (flash ? 8.5 : 4.2), flash ? 1 : 0.45 * light);
    }
    if (node.hot) glow(ctx, hue, x, y, r * 6.5, 0.75 * node.hot);

    // light goes behind the node, so its core keeps its colour
    const ignite = s.toolAt === undefined ? 1 : (time - s.toolAt) / 0.45;
    if (ignite < 1) glow(ctx, T.iceHot, x, y, r * 6.5, 1 - ignite);
    if (!reduced && s.spawnAt !== undefined && age < 0.75) {   // one shockwave
      const p = easeOut(age / 0.75);
      ring(ctx, x, y, r + p * r * 6, T.ice, (2.4 - 1.8 * p) * u, 0.85 * (1 - age / 0.75));
      glow(ctx, T.iceHot, x, y, r * 5, 0.9 * (1 - clamp(age / 0.3)));
    }
    ctx.globalCompositeOperation = 'source-over';
    size = Math.max(size, least);
    const still = scene.reducedMotion || m.atRest;
    node.rim = T.node(ctx, { app: node.app, status }, x, y, size, { time, still, alpha: status === 'idle' ? 0.85 * light : light });
    if (node.kind === 'workflow') ring(ctx, x, y, size * 2.45, T.ice, u, 0.45 * grow);
  }

  // Jarvis only: more intersecting orbits with a bead on each, and two segmented shells
  function drawShells(ctx, cx, cy, u, r, power, clock, lite, warm) {
    // radii in r, starting tilt, turn speed, bead speed
    const orbits = [[2.3, 0.62, 2.25, -0.41, 1.9], [3.9, 1.75, 0.95, 0.29, -1.3], [4.6, 1.3, -1.9, -0.13, 0.9], [2.75, 2.45, 0.35, 0.36, -2.2], [4.4, 0.55, -0.5, 0.1, 1.5]];
    orbits.forEach(([rx, ry, tilt, speed, run], i) => {
      if (lite && i % 2) return;
      const turn = tilt + clock * speed, color = tint(i % 2 ? T.iceDeep : T.ice, warm);
      ctx.globalAlpha = (i < 2 ? 0.55 : 0.34) * power;
      ctx.strokeStyle = color;
      ctx.lineWidth = (i % 3 === 0 ? 1.8 : 0.9) * u;
      ctx.beginPath();
      ctx.ellipse(cx, cy, r * rx, r * ry, turn, 0, TAU);
      ctx.stroke();
      const a = i * 1.7 + clock * run, x = r * rx * Math.cos(a), y = r * ry * Math.sin(a);
      glow(ctx, tint(T.iceHot, warm), cx + x * Math.cos(turn) - y * Math.sin(turn), cy + x * Math.sin(turn) + y * Math.cos(turn), 6 * u, 0.9 * power);
    });
    for (const [radius, width, parts, speed, color, alpha] of [[1.45, 3.2, 3, 0.7, T.ice, 0.8], [1.95, 1.4, 14, -0.45, T.iceHot, 0.45]]) {
      if (lite && parts > 3) continue;
      const from = clock * speed;
      ctx.globalAlpha = alpha * power;
      ctx.strokeStyle = tint(color, warm);
      ctx.lineWidth = width * u;
      for (let i = 0; i < parts; i++) {
        ctx.beginPath();
        ctx.arc(cx, cy, r * radius, from + i * TAU / parts, from + (i + 0.62) * TAU / parts);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  function drawCore(ctx, root, scene, cx, cy, u, H, boost, m) {
    const { time, reducedMotion: reduced, zoom = 1, power: mode } = scene;
    const { warm, glow: swell } = m, ice = tint(T.ice, warm), hot = tint(T.iceHot, warm);
    // Jarvis magnifies the whole style; its core is also built up, to about twice the Clean one on screen
    const dense = zoom > 1, K = dense ? 2 / zoom : 1;
    const s = root?.s ?? {};
    const status = root ? root.status : 'idle';
    const power = coreLevel = approach(coreLevel, { working: 1, waiting: 0.82, idle: 0.72, done: 0.82, failed: 0.72 }[status] ?? 0.7, scene.dt * 0.6);
    const clock = reduced ? 0 : m.clocks.orbit;
    const r = H * 0.03 * (reduced ? 1 : 1 + 0.035 * Math.sin(m.clocks.breath * 1.3));

    ctx.globalCompositeOperation = 'lighter';
    glow(ctx, ice, cx, cy, r * 11 * Math.min(K, 1.2), (0.42 * power + boost * 0.18) * swell);
    // the glows stay short of solid, so the orbit lines read through the middle
    glow(ctx, ice, cx, cy, r * 4.9 * K, 0.55 * power * swell);
    glow(ctx, hot, cx, cy, r * 2.4 * (dense ? 1.25 : 1), Math.min(0.75, 0.75 * power * swell));
    if (s.fedAt !== undefined && time - s.fedAt < 0.5) glow(ctx, T.copper, cx, cy, r * 4, 0.35);

    // three thin tilted filaments, the near half brighter than the far half
    const filaments = [[2.94, 1.01, 0.4, 0.23, T.ice], [3.5, 1.33, -0.95, -0.17, T.iceHot], [4.13, 0.9, 1.65, 0.12, T.iceDeep]];
    for (const [rx, ry, tilt, speed, color] of filaments) {
      const turn = tilt + clock * speed;
      for (const [from, to, alpha] of [[0, Math.PI, 0.8], [Math.PI, TAU, 0.28]]) {
        ctx.globalAlpha = alpha * power;
        ctx.strokeStyle = tint(color, warm);
        ctx.lineWidth = 1.45 * u;
        ctx.beginPath();
        ctx.ellipse(cx, cy, r * rx * K, r * ry * K, turn, from, to);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    if (dense) drawShells(ctx, cx, cy, u, r * K, power, clock, mode === 'lite', warm);
    ctx.globalCompositeOperation = 'source-over';

    const solid = r * 0.66;   // the nucleus; rings and marks are still measured from r
    for (const [amber, share] of [[false, warm < 1 ? 1 : 0], [true, warm]]) {
      if (!share) continue;
      ctx.globalAlpha = (0.35 + 0.65 * power) * share;
      ctx.drawImage(pearlSprite(amber), cx - solid, cy - solid, solid * 2, solid * 2);
    }
    ctx.globalAlpha = 1;

    ctx.globalCompositeOperation = 'lighter';
    const ignite = s.toolAt === undefined ? 1 : (time - s.toolAt) / 0.45;
    if (ignite < 1) glow(ctx, hot, cx, cy, r * 5, 0.75 * (1 - ignite));
    ctx.globalCompositeOperation = 'source-over';

    // the root's own state: a node's end on the rim of the core
    if (!root) return;
    const hue = T.status[status] || T.status.idle;
    if (status === 'waiting') {
      ring(ctx, cx, cy, r * 1.6, hue, 2.6 * u, reduced || m.atRest ? 1 : 0.7 + 0.3 * Math.sin(time * TAU / 2.8), -Math.PI / 2 + 0.45, Math.PI * 1.5 - 0.45);
    } else if (status === 'failed') {
      ring(ctx, cx, cy, r * 1.6, hue, 2.6 * u, 1, -0.35, 2.35);
      ring(ctx, cx, cy, r * 1.6, hue, 2.6 * u, 1, 2.95, 5.45);
    }
    T.node(ctx, root, cx, cy + r * 1.6, Math.max(r * 0.42, T.least(scene, root)), { time, still: reduced || m.atRest });
  }

  // tool names that appear for a moment, and real names when the viewer asked for them
  function drawText(ctx, scene, u, H, m) {
    const { w, time, safe, nodes, zoom = 1 } = scene;
    // most frames have nothing to write
    if (!nodes.some(n => n.label || time - n.s.toolAt < 1.5)) return;
    const size = clamp(H * 0.0138, 8, 18);
    let top = safe.y + H * 0.125, bottom = safe.y + H * 0.895;
    // magnified about the core, only part of the canvas is on screen
    const cx = safe.x + safe.w / 2, cy = safe.y + H * 0.505;
    const left = zoom > 1 ? cx - cx / zoom : 0, right = zoom > 1 ? cx + (w - cx) / zoom : w;
    if (zoom > 1) {
      top = Math.max(top, cy - H * 0.47 / zoom);
      bottom = Math.min(bottom, cy + H * 0.47 / zoom);
    }
    const boxes = [];
    // while somebody is waited for, the host writes the words and the clock just below the core
    const clockAt = m.state === 'waiting' && { left: cx - H * 0.17, right: cx + H * 0.17, top: cy + H * 0.015 / zoom, bottom: cy + H * 0.21 };
    const covers = box => clockAt && box.right > clockAt.left && box.left < clockAt.right
      && box.y + size * 0.6 > clockAt.top && box.y - size * 0.6 < clockAt.bottom;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const write = (text, x, y, color, alpha) => {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = T.alpha(T.bg, 0.85);
      ctx.lineWidth = 3.5 * u;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
      ctx.globalAlpha = 1;
    };
    const place = (text, x, y) => {
      const width = ctx.measureText(text).width;
      const at = clamp(x, left + width / 2 + 4, right - width / 2 - 4);
      return { x: at, y: clamp(y, top, bottom), left: at - width / 2, right: at + width / 2 };
    };

    ctx.font = `600 ${size * 0.92}px ${MONO}`;
    ctx.letterSpacing = `${size * 0.14}px`;
    for (const node of nodes) {
      const s = node.s;
      const age = s.toolAt === undefined ? Infinity : time - s.toolAt;
      if (age >= 1.5 || s.x === undefined) continue;
      const lift = node.parent ? H * 0.026 : H * 0.135;
      const box = place(s.toolName, s.x, s.y - lift);
      if (covers(box)) continue;
      write(s.toolName, box.x, box.y, T.irisHi, clamp((1.5 - age) / 0.3));
      boxes.push(box);
    }

    ctx.letterSpacing = '0px';
    ctx.font = `500 ${size}px system-ui, "Segoe UI", sans-serif`;
    const order = { waiting: 0, failed: 1, working: 2, done: 3, idle: 4 };
    const named = nodes.filter(n => n.label && n.s.x !== undefined
      && !(n.s.spawnAt !== undefined && time < n.s.spawnAt + GROW))
      .sort((a, b) => (a.parent ? 1 : 0) - (b.parent ? 1 : 0) || order[a.status] - order[b.status] || a.depth - b.depth);
    const limit = Math.min(H * 0.21, safe.w * 0.4);
    for (const node of named) {
      let text = node.label;
      if (ctx.measureText(text).width > limit) {
        while (text.length > 1 && ctx.measureText(text + '…').width > limit) text = text.slice(0, -1);
        text += '…';
      }
      let box = place(text, node.s.x, node.s.y + H * (node.parent ? 0.03 : 0.135));
      // out of the clock's way: the root's name goes above the core, another's above its node or nowhere
      if (covers(box)) box = place(text, node.s.x, node.s.y - (node.parent ? H * 0.03 : H * 0.135 + size * 1.4));
      if (covers(box)) continue;
      // no overlapping labels: the more urgent one stays
      if (boxes.some(b => Math.abs(b.y - box.y) < size * 1.25 && box.left < b.right + 4 && box.right > b.left - 4)) continue;
      boxes.push(box);
      write(text, box.x, box.y, T.text, node.parent ? 0.82 : 0.95);
    }
  }

  return {
    reset() {
      drops = [];
      pulseAt = null;
      read = mood();
      coreLevel = undefined;
    },

    frame(ctx, scene) {
      const { w, h, safe, time, nodes, root, events, reducedMotion: reduced } = scene;
      const lite = scene.power === 'lite';
      const H = safe.h, u = H / 700;
      const cx = safe.x + safe.w / 2, cy = safe.y + H * 0.505;
      const m = read(scene);

      const scale = Math.min(3, ctx.getTransform().a || 1);
      const key = `${w}x${h}@${scale}/${lite}`;
      if (key !== backKey) { backKey = key; back = dust(w, h, scale, lite); }
      ctx.drawImage(back, 0, 0, w, h);
      drawRain(ctx, w, h, H, RAIN_MOVES && !reduced ? m.clocks.rain : 0, scale, lite);

      layout(nodes);
      // A wide canvas has room beside the safe box: the same places are stretched, never reassigned.
      // 0 in portrait, 1 once the canvas is well over twice as wide as the safe box.
      const room = clamp((w / safe.w - 1) / 1.3);
      const sx = 1 + 1.2 * room, sy = 1 + 0.38 * room;
      const zoom = scene.zoom ?? 1;   // magnified: what would leave the stage is pulled in
      const limitX = zoom > 1 ? Math.min(Math.max(safe.w * 0.48, w * 0.29), w * 0.46 / zoom) : Math.max(safe.w * 0.48, w * 0.29);
      // vertically: the full stretch near the core, less further out, never past the headline
      const reach = H * 0.435, top = Math.min(H * (0.44 - 0.055 * room), H * 0.47 / zoom);
      const knee = Math.min(H * 0.235, top * 0.92 / sy);
      const tall = v => {
        const d = Math.abs(v);
        return Math.sign(v) * (d <= knee ? d * sy : knee * sy + (d - knee) * (top - knee * sy) / (reach - knee));
      };
      // every node, rings and all, stays 16 units inside what is on screen once the style is magnified
      const spare = 16 + H * 0.038;   // and the widest a node's rings get
      const across = Math.max(1, w / 2 / zoom - spare);
      const up = Math.max(1, cy / zoom - spare), down = Math.max(1, (h - cy) / zoom - spare);
      // a slow shallow rock gives depth while something works: size and brightness differ by about a fifth
      const yaw = reduced ? 0 : Math.sin(m.clocks.rock * 0.17) * 0.22;
      for (const node of nodes) {
        const s = node.s;
        if (!node.parent) { s.x = cx; s.y = cy; s.k = 1; s.a ??= -Math.PI / 2; continue; }
        const [x, y] = flat(room ? s.a - room * lean(node) : s.a, s.r);
        s.rank = y;
        const z = s.z * 0.11;
        const rx = x * Math.cos(yaw) * sx + z * Math.sin(yaw);
        const depth = z * Math.cos(yaw) - x * Math.sin(yaw);
        const near = 1 + depth * 0.45;
        const dx = rx * H * near, dy = y * H * near;
        s.x = cx + fold(room ? fold(dx, limitX) : dx, across);
        const tallness = room ? tall(dy) : dy;
        s.y = cy + fold(tallness, tallness < 0 ? up : down);
        s.k = clamp(1 + depth * 1.3, 0.8, 1.2);
        s.light = clamp(0.9 + depth * 1.1, 0.74, 1);
      }
      part(nodes.filter(n => n.parent && n.s.x !== undefined), cy - up, cy + down);
      for (const node of nodes) node.at = { x: node.s.x, y: node.s.y };   // for the host's callout
      for (const event of events) onEvent(event, time, travels(event.node, scene, m));

      // the end of a replay: one pulse from the core, finished branches glow
      if (scene.finale) pulseAt ??= time + 0.4;
      else pulseAt = null;
      const since = pulseAt === null ? -1 : time - pulseAt;
      const boost = since < 0 ? 0 : reduced ? Math.max(0.6, 1 - since) : ease(clamp(since / 0.8));

      const ordered = nodes.filter(n => n.parent).sort((a, b) => a.s.k - b.s.k);
      for (const node of ordered) drawLink(ctx, node, scene, u, node.status === 'done' ? boost : 0, m);
      ctx.globalCompositeOperation = 'lighter';
      drawDrops(ctx, scene, cx, cy, u, H, m);
      ctx.globalCompositeOperation = 'source-over';
      drawCore(ctx, root, scene, cx, cy, u, H, boost, m);
      for (const node of ordered) drawNode(ctx, node, scene, u, H, boost, m);

      if (!reduced && since >= 0 && since < 1.6) {
        const p = easeOut(since / 1.6);
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = tint(T.ice, m.warm);
        for (const [width, alpha] of [[9, 0.14], [2.2, 0.7]]) {
          ctx.globalAlpha = alpha * (1 - since / 1.6);
          ctx.lineWidth = width * u;
          ctx.beginPath();
          ctx.ellipse(cx, cy, H * (0.035 + 0.245 * p) * sx, H * Math.min(0.43, (0.035 + 0.365 * p) * sy), 0, 0, TAU);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = 'source-over';
      }
      drawText(ctx, scene, u, H, m);
    },
  };
}

window.Show?.register({ id: 'reactor', name: 'Neural Reactor', create });

})();

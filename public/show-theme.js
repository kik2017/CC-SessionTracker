// The Show tab's colours: "Copper & Ice" (SCHEMA.md section 6). Loaded before every other Show file;
// they all read their colours from here, so a colour is changed in one place.
'use strict';
window.ShowTheme = (() => {

// one colour per agent, by spawn order; CORE has its own
// (none is a green, a yellow or a red: those hues belong to status)
const agentRamp = Object.freeze(['#71A1FF', '#F495CC', '#E0B482', '#C598FF', '#4FC3D9', '#8F9BC2', '#8E8CFF']);
const status = Object.freeze({ working: '#C5F862', waiting: '#FFE047', idle: '#98A4B9', done: '#46D9AC', failed: '#FF5975' });

const rgbaCache = new Map();
// '#RRGGBB' and an opacity from 0 to 1, as a CSS colour
function alpha(hex, a) {
  const key = hex + a;
  let css = rgbaCache.get(key);
  if (!css) {
    if (rgbaCache.size > 2000) rgbaCache.clear();
    const n = parseInt(hex.slice(1, 7), 16);
    css = `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
    rgbaCache.set(key, css);
  }
  return css;
}

// the colour that follows an agent through every panel: 'CORE', 'A-01', 'A-02' …
function agentColor(tag) {
  if (tag === 'CORE') return theme.core;
  const n = /^A-(\d+)$/.exec(tag || '');
  return n ? agentRamp[(Number(n[1]) - 1 + agentRamp.length * 1000) % agentRamp.length] : theme.silver;
}

// The second cue for a status, so it never rests on colour alone. Centred on (x, y), `size` across.
// working: filled diamond · waiting: pause bars · idle: hollow circle · done: check · failed: cross
function glyph(ctx, name, x, y, size, color = status[name] ?? status.idle) {
  const r = size / 2;
  ctx.save();
  ctx.fillStyle = ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, size * 0.18);
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  if (name === 'working') {
    ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y);
    ctx.closePath();
    ctx.fill();
  } else if (name === 'waiting') {
    const w = size * 0.28;
    ctx.fillRect(x - r * 0.75, y - r, w, size);
    ctx.fillRect(x + r * 0.75 - w, y - r, w, size);
  } else if (name === 'done') {
    ctx.moveTo(x - r, y + r * 0.05); ctx.lineTo(x - r * 0.3, y + r * 0.7); ctx.lineTo(x + r, y - r * 0.7);
    ctx.stroke();
  } else if (name === 'failed') {
    ctx.moveTo(x - r * 0.8, y - r * 0.8); ctx.lineTo(x + r * 0.8, y + r * 0.8);
    ctx.moveTo(x + r * 0.8, y - r * 0.8); ctx.lineTo(x - r * 0.8, y + r * 0.8);
    ctx.stroke();
  } else {
    ctx.arc(x, y, r * 0.8, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

// Which tool a node belongs to, by shape and colour together: a copper circle for Claude, an ice rounded
// square for Codex. Centred on (x, y), `size` across. Anything unknown is Claude.
const app = Object.freeze({ claude: '#FF9C71', codex: '#70DEFF' });
function mark(ctx, name, x, y, size, color = app[name] ?? app.claude) {
  ctx.fillStyle = color;
  ctx.beginPath();
  if (name === 'codex') {
    const side = size * 0.92;   // the same weight to the eye as the circle
    ctx.roundRect(x - side / 2, y - side / 2, side, side, side * 0.2);
  } else ctx.arc(x, y, size / 2, 0, Math.PI * 2);
  ctx.fill();
}

// A whole node: who it is in the core, how it is doing on the rim, with the status glyph at two o'clock.
// `r` is the core's radius; nothing reaches further than REACH r from the centre, and that is what it returns.
// The core and the dark gap round it are always solid: `alpha` is for the rim and the glyph only. The rim
// differs by form as well as colour, so it reads in greyscale: whole when working or done, heavy and slowly
// pulsing when waiting, in three pieces when failed, dashed when idle.
const RIM = 1.54, REACH = 2.3, TWO = -Math.PI / 6, TAU = Math.PI * 2;
let held = null, calm = false;
function node(ctx, { app: name, status: state }, x, y, r, { time = 0, still = false, alpha: a = 1 } = {}) {
  if (held) held.push([ctx.getTransform(), name, state, x, y, r, time, still || calm, a]);
  else paintNode(ctx, name, state, x, y, r, time, still || calm, a);
  return r * REACH;
}
// The host holds a frame's nodes back until everything that would run across them is painted. `quiet`: nothing
// in this frame's tree works, so no waiting rim pulses either (SCHEMA.md 9.12: idle looks idle).
const hold = (quiet = false) => { held = []; calm = quiet; };
function release(ctx) {
  const nodes = held;
  held = null;
  if (!nodes?.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  for (const [place, ...rest] of nodes) {
    ctx.setTransform(place);
    paintNode(ctx, ...rest);
  }
  ctx.restore();
}
// The least radius of a node's core in this scene; a waiting or picked out one stands above the others.
const least = (scene, n) => (scene.least || 0) * (1 + 0.27 * Math.max(n.status === 'waiting' ? 1 : 0, n.hot || 0));

function paintNode(ctx, name, state, x, y, r, time, still, a) {
  const hue = status[state] ?? status.idle, R = r * RIM, thin = Math.max(1.2, r * 0.2);
  const arc = (radius, from, to) => { ctx.beginPath(); ctx.arc(x, y, radius, from, to); ctx.stroke(); };
  const pulse = still ? 1 : 0.5 + 0.5 * Math.sin(time * TAU / 2.8);
  ctx.save();
  ctx.lineCap = 'butt';
  ctx.globalAlpha = 1;
  ctx.fillStyle = theme.bg;
  ctx.beginPath();
  ctx.arc(x, y, R, 0, TAU);
  ctx.fill();
  mark(ctx, name, x, y, r * 2);

  ctx.globalAlpha = a;
  ctx.strokeStyle = hue;
  ctx.lineWidth = thin;
  if (state === 'waiting') {     // it swells outward: the gap to the core stays
    const wide = thin * (1.2 + 0.5 * pulse);
    ctx.globalAlpha = a * (0.6 + 0.4 * pulse);
    ctx.lineWidth = wide;
    arc(R + (wide - thin) / 2, 0, TAU);
    ctx.globalAlpha = a * (0.75 - 0.55 * pulse);
    ctx.lineWidth = thin * 0.6;
    arc(r * (1.92 + 0.18 * pulse), 0, TAU);
    ctx.globalAlpha = a;
  } else if (state === 'failed') {
    ctx.lineWidth = thin * 1.35;
    for (let i = 0; i < 3; i++) arc(R + thin * 0.17, TWO + 0.62 + i * TAU / 3, TWO + 0.62 + i * TAU / 3 + 1.55);
  } else if (state === 'idle') {
    ctx.globalAlpha = 0.8 * a;
    ctx.setLineDash([R * 0.34, R * 0.29]);
    arc(R, 0, TAU);
    ctx.setLineDash([]);
    ctx.globalAlpha = a;
  } else arc(R, 0, TAU);

  // the glyph stands on the outside of the rim, far enough out for its dark notch to leave the square its corner
  const gx = x + Math.cos(TWO) * r * 1.72, gy = y + Math.sin(TWO) * r * 1.72, size = Math.max(5, r * 0.8);
  ctx.globalAlpha = 1;
  ctx.fillStyle = theme.bg;
  ctx.beginPath();
  ctx.arc(gx, gy, Math.min(size, r) * 0.7, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = a;
  if (state === 'failed') {      // red is dark once the colour is gone: its cross is cut out of a solid badge
    ctx.fillStyle = hue;
    ctx.beginPath();
    ctx.arc(gx, gy, size * 0.68, 0, TAU);
    ctx.fill();
    glyph(ctx, state, gx, gy, size * 0.86, theme.bg);
  } else glyph(ctx, state, gx, gy, size, hue);
  ctx.restore();
}

const theme = {
  // surfaces
  bg: '#080B14', bgCentre: '#17243C', bgEdge: '#070910',
  panel: '#101423', raised: '#1A2134', rowHi: '#202940', rowWaiting: '#342E17',
  border: '#303B52', borderHi: '#52647E', grid: '#202A3C', cubeFrame: '#39465F',
  // text
  text: '#F3F5FA', text2: '#AEBBD0', text3: '#72809A',
  // hue roles
  ice: '#70DEFF', iceHot: '#F5FEFF', iceDeep: '#376DA0',   // architecture: the centrepiece, structure, depth
  copper: '#FF9C71',                                        // energy: everything about tokens
  iris: '#B299FF', irisHi: '#C8B5FF', irisDeep: '#8061DA',  // activity: events, tools
  silver: '#CCD7EB',                                        // time: timeline, uptime, durations, playhead
  steel: '#647B9B',                                         // the second colour of a two-colour legend
  // status, and identity
  status, core: '#B8DEFF', agentRamp,
  app,                                                      // which tool: only ever with its shape, see mark()
  agentColor, alpha, glyph, mark, node, hold, release, least,
};
return Object.freeze(theme);

})();

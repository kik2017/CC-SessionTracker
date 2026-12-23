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
  agentColor, alpha, glyph,
};
return Object.freeze(theme);

})();

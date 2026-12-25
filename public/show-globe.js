// Show style "Matrix globe": the tree on spherical shells around a glowing core, inside a wireframe
// globe, over code rain. The contract is SCHEMA.md sections 4, 6, 9.7 and 9.12.
// Globe, grid and core are ice, and turn to the waiting colour while somebody is waited for. The globe
// turns and the rain falls only while something works; at idle a live view keeps one slow heartbeat, a
// resting animation. A link carries its agent's colour, faintly; the node's end shows its tool in the core
// and its state on the rim. With a node pinned, the globe turns it to the front and holds it there, its
// line back to the core is lit and the rest stands back.
(() => {
  const T = window.ShowTheme;
  const TAU = Math.PI * 2;
  const GOLD = 2.399963;                 // golden angle: successive indexes never line up
  const CAM = 5;                         // camera distance, in globe radii
  const TILT = 0.42, ROLL = -0.13;       // how the turning axis leans
  const TURN = TAU / 50;                 // one turn in 50 s
  const STILL = 0.55;                    // the angle held under reduced motion
  const IMPULSE = 0.35;                  // seconds for a spawn to travel from parent to child
  const MAX_DROPS = 100;
  const RAIN = 0.54;                     // opacity of the whole rain layer: atmosphere, not subject
  const GLYPHS = [...'01[]{}<>/\\|+-=×÷≠≈∑∫',
    ...Array.from({ length: 56 }, (_, i) => String.fromCharCode(0xFF66 + i))];  // half-width katakana
  const MONO = 'Consolas, "Cascadia Mono", ui-monospace, monospace';
  // How much of its working pace each ambient motion keeps while nothing is working, in a live view:
  // 0 holds it still.
  const IDLE_TURN = 0;       // the globe turning, with every node and link on it
  const IDLE_BREATH = 0;     // the glow of the core and of working nodes swelling
  const IDLE_RAIN = 0;       // the code rain
  const RAIN_MOVES = true;   // false: the rain never moves, working or not
  const HEART_PERIOD = 4;    // the resting glow at idle: seconds a beat
  const HEART_DEPTH = 0.15;  // and how far it rises and falls; 0 is a steady glow
  const PACE = { turn: IDLE_TURN, breath: IDLE_BREATH, rain: IDLE_RAIN };

  const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
  const ease = t => 1 - (1 - clamp(t)) ** 3;
  // Shells are spheroids: depth 1 lies on the globe, deeper ones swell past it. `stretch` is how far
  // the frame lets them swell sideways (x) and up and down (y), in globe radii.
  function swell(depth, stretch) {
    if (!depth) return [0, 0, 0];
    const f = 1 - 0.45 ** (depth - 1);
    const across = 1 + (stretch.x - 1) * f;
    return [across, 1 + (stretch.y - 1) * f, across];
  }
  // How lit something is by its depth: the far side is clearly dimmer, never lost.
  const visibility = z => 0.46 + 0.54 * clamp(z * 0.5 + 0.5) ** 1.8;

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
    const clocks = { turn: 0, breath: 0, rain: 0 };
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

  const RGB = {};
  function rgba(hex, a) {
    RGB[hex] ||= [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join();
    return `rgba(${RGB[hex]},${clamp(a)})`;
  }

  function offscreen(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  // Soft round glows are drawn once per colour and then only stamped.
  const sprites = {};
  function glow(ctx, hex, x, y, radius, alpha) {
    if (alpha <= 0.01 || radius <= 0) return;
    let s = sprites[hex];
    if (!s) {
      s = sprites[hex] = offscreen(128, 128);
      const g = s.getContext('2d');
      const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      for (const [stop, a] of [[0, 1], [0.16, 0.6], [0.42, 0.15], [1, 0]]) grad.addColorStop(stop, rgba(hex, a));
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
    }
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = clamp(alpha);
    ctx.drawImage(s, x - radius, y - radius, radius * 2, radius * 2);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  function circle(ctx, x, y, r, fill, stroke, width) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
  }

  // ---- code rain ----------------------------------------------------------------------------------
  // A grid of columns redrawn into its own canvas, at most 18 times a second while it falls. It is one
  // fixed set of symbols and streams, made up here: where each stream is depends on the rain's clock alone,
  // so it stands still when that does. It is hushed behind the globe and behind the host's headline and
  // footer cell by cell, so nothing is painted over the host's background.
  function makeRain() {
    const layer = offscreen(1, 1), g = layer.getContext('2d');
    let key = '', atlas, px, cw, ch, rows, cols, painted = 0;

    function random(seed) {
      return () => {
        seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }
    function build(w, h, size, dpr, streams, hush) {
      cw = size;
      ch = size * 1.15;
      px = Math.ceil(ch * dpr);
      atlas = offscreen(px * GLYPHS.length, px * 2);
      const a = atlas.getContext('2d');
      a.font = `${Math.round(size * 0.92 * dpr)}px "MS Gothic", ${MONO}`;
      a.textAlign = 'center';
      a.textBaseline = 'middle';
      [T.iceDeep, T.ice].forEach((colour, row) => {
        a.fillStyle = colour;
        GLYPHS.forEach((ch_, i) => a.fillText(ch_, i * px + px / 2, row * px + px / 2));
      });
      layer.width = Math.ceil(w * dpr);
      layer.height = Math.ceil(h * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      rows = Math.ceil(h / ch) + 1;
      const across = Math.ceil(w / cw);
      const shade = Array.from({ length: across }, (_, x) =>
        Float32Array.from({ length: rows }, (_, row) => hush((x + 0.5) * cw, (row + 0.5) * ch)));
      const next = random(97);
      cols = Array.from({ length: across * streams }, (_, i) => {       // streams to a column
        const len = 10 + next() * 22 | 0;
        return {
          x: i % across, shade: shade[i % across], len,
          speed: 5 + next() * 11,
          dim: 0.45 + next() ** 2 * 0.55,                               // some columns far, a few near
          start: next() * (rows + len),
          glyphs: Array.from({ length: rows }, () => next() * GLYPHS.length | 0),
        };
      });
    }
    function paint(w, h, clock) {
      g.clearRect(0, 0, w, h);
      for (const col of cols) {
        const head = Math.floor((col.start + col.speed * clock) % (rows + col.len));
        for (let k = 0; k < col.len; k++) {
          const row = head - k;
          if (row < 0 || row >= rows) continue;
          g.globalAlpha = col.shade[row] * col.dim * (k === 0 ? 1 : 0.85 * (1 - k / col.len));
          g.drawImage(atlas, col.glyphs[row] * px, k === 0 ? px : 0, px, px,
            col.x * cw + (cw - ch) / 2, row * ch, ch, ch);
        }
      }
    }
    return (ctx, w, h, size, clock, streams, place, hush) => {
      const dpr = ctx.getTransform().a || 1;
      const next = `${w}|${h}|${size}|${dpr}|${streams}|${place}`;
      const at = Math.floor(clock * 18) / 18;
      if (next !== key) {
        key = next;
        build(w, h, size, dpr, streams, hush);
        paint(w, h, painted = at);
      } else if (at !== painted) paint(w, h, painted = at);
      ctx.globalAlpha = RAIN;
      ctx.drawImage(layer, 0, 0, layer.width / dpr, layer.height / dpr);
      ctx.globalAlpha = 1;
    };
  }

  // ---- geometry -----------------------------------------------------------------------------------
  const unit = v => { const l = Math.hypot(...v) || 1; return v.map(c => c / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const between = (a, b) => Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1));
  const clearance = (d, taken) => taken.reduce((m, t) => Math.min(m, between(d, t)), Math.PI);
  const onSphere = (y, azimuth) => {
    const q = Math.sqrt(1 - y * y);
    return [q * Math.sin(azimuth), y, q * Math.cos(azimuth)];
  };

  // A node's direction from the core, chosen once: near its parent, in room its depth has not used.
  function direction(node, parentDir, taken) {
    let best = null, bestScore = -Infinity;
    const consider = (d, score) => { if (score > bestScore) { best = d; bestScore = score; } };
    if (node.depth <= 1) {
      const wanted = onSphere(((node.index * 0.618 + 0.55) % 1 - 0.5) * 0.9, 0.15 - STILL + node.index * GOLD);
      for (let n = 0; n < 90; n++) {
        const d = onSphere(0.74 * (1 - (2 * n + 1) / 90), n * GOLD);
        consider(d, Math.min(clearance(d, taken), 1.1) - 0.12 * between(d, wanted));
      }
      return best;
    }
    const u = unit(cross(parentDir, [0, 1, 0])), v = cross(parentDir, u);
    for (let n = 0; n < 36; n++) {
      const off = 0.36 + 0.13 * Math.floor(n / 6), turn = (node.index + n) * GOLD;
      const d = unit([0, 1, 2].map(i =>
        parentDir[i] * Math.cos(off) + (u[i] * Math.cos(turn) + v[i] * Math.sin(turn)) * Math.sin(off)));
      if (Math.abs(d[1]) > 0.9) continue;
      const room = clearance(d, taken);
      if (room > 0.3) return d;
      consider(d, room - 0.08 * off);
    }
    return best || parentDir;
  }

  // The link from parent to child, in model space: a spoke from the core, a gentle arc further out.
  // Directions are blended first and swelled after, so an arc is never wider than its shells.
  function arc(from, fromScale, to, toScale) {
    const spoke = !fromScale[0];
    const mid = spoke ? null : unit(from.map((c, i) => c + to[i])).map(c => c * 1.07);
    return Array.from({ length: 17 }, (_, n) => {
      const t = n / 16;
      if (spoke) return to.map((c, i) => c * toScale[i] * t);
      return from.map((c, i) => ((1 - t) ** 2 * c + 2 * t * (1 - t) * mid[i] + t * t * to[i]) *
        (fromScale[i] + (toScale[i] - fromScale[i]) * t));
    });
  }

  function projector(cx, cy, R, spin) {
    const ca = Math.cos(spin), sa = Math.sin(spin), ct = Math.cos(TILT), st = Math.sin(TILT);
    const cr = Math.cos(ROLL), sr = Math.sin(ROLL);
    return ([x, y, z]) => {
      const x1 = x * ca + z * sa, z1 = z * ca - x * sa;
      const y2 = y * ct - z1 * st, z2 = y * st + z1 * ct;
      const s = CAM / (CAM - z2);
      return { x: cx + (x1 * cr - y2 * sr) * R * s, y: cy - (x1 * sr + y2 * cr) * R * s, z: z2, s };
    };
  }

  const WIRE = (() => {
    const lines = [];
    for (let lat = -60; lat <= 60; lat += 20) {
      const y = Math.sin(lat * Math.PI / 180);
      lines.push(Array.from({ length: 61 }, (_, i) => onSphere(y, i / 60 * TAU)));
    }
    for (let m = 0; m < 12; m++) {
      lines.push(Array.from({ length: 31 }, (_, i) => onSphere(Math.sin((i / 30 - 0.5) * Math.PI), m / 12 * TAU)));
    }
    return lines;
  })();

  // Wireframe segments sorted into depth bands; bands 0-3 are the far side, 4-7 the near side.
  // Everything is projected into the same arrays each frame.
  const points = WIRE.reduce((n, line) => n + line.length, 0), segments = points - WIRE.length;
  const wireX = new Float32Array(points), wireY = new Float32Array(points), wireZ = new Float32Array(points);
  const bands = Array.from({ length: 8 }, () => new Uint16Array(segments)), used = new Uint16Array(8);
  function wireBands(project) {
    used.fill(0);
    let n = 0;
    for (const line of WIRE) {
      for (let i = 0; i < line.length; i++, n++) {
        const q = project(line[i]);
        wireX[n] = q.x;
        wireY[n] = q.y;
        wireZ[n] = q.z;
        if (!i) continue;
        const b = clamp(Math.floor((wireZ[n - 1] + wireZ[n] + 2) * 2), 0, 7);
        bands[b][used[b]++] = n;
      }
    }
  }
  const WIRE_HUE = [T.iceDeep, T.iceDeep, T.iceDeep, T.iceDeep, T.ice, T.ice, T.ice, T.ice];
  const WIRE_ALPHA = [0.18, 0.24, 0.32, 0.42, 0.26, 0.33, 0.42, 0.52];
  // Each segment is stroked on its own: one path of a thousand loose segments costs far more to draw.
  function drawWire(ctx, from, to, width, warm) {
    ctx.lineWidth = width;
    ctx.lineCap = 'butt';
    for (let i = from; i < to; i++) {
      ctx.strokeStyle = tint(WIRE_HUE[i], warm);
      ctx.globalAlpha = WIRE_ALPHA[i];
      for (let k = 0; k < used[i]; k++) {
        const n = bands[i][k];
        ctx.beginPath();
        ctx.moveTo(wireX[n - 1], wireY[n - 1]);
        ctx.lineTo(wireX[n], wireY[n]);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---- the style ----------------------------------------------------------------------------------
  // Where the globe has to stand for a node to be in front, a little to one side: straight ahead its line
  // to the core would be a dot. The nearer side wins.
  const ASIDE = 0.7;
  function facing(dir, spin) {
    const ahead = -Math.atan2(dir[0], dir[2]);
    const turn = to => Math.atan2(Math.sin(to - spin), Math.cos(to - spin));
    const left = turn(ahead - ASIDE), right = turn(ahead + ASIDE);
    return Math.abs(left) < Math.abs(right) ? left : right;
  }

  const sizeAt = depth => Math.max(4.4, 9 - 1.3 * depth);
  const reach = (node, p, u) => (node.rim ? node.rim * 0.7 : u * sizeAt(node.depth) * p.s * 1.6);   // out to a node's ring

  // Takes the first `r` pixels around `end` off the front of a line.
  function shorten(line, end, r) {
    const away = p => Math.hypot(p.x - end.x, p.y - end.y);
    while (line.length > 1 && away(line[1]) <= r) line.shift();
    if (line.length < 2) { line.length = 0; return; }
    const from = away(line[0]), to = away(line[1]);
    if (from >= r) return;
    const f = (r - from) / (to - from), [p, q] = line;
    line[0] = { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f };
  }

  // The host may magnify the style about its core, which puts the edges of the frame off screen.
  // This projection keeps a node, rings and all, 16 units inside what is left: a point nearing an edge
  // is eased in, and its link bends with it. The wire globe is not touched.
  function onScreen(project, scene, cx, cy, u) {
    const { w, h, safe, zoom = 1 } = scene;
    const coreY = safe.y + safe.h * 0.505;
    const left = cx / zoom - 16, right = (w - cx) / zoom - 16;
    // below, the safe box ends where the host's own card and gauges begin
    const foot = Math.min(h, safe.y + safe.h);
    const up = cy - (coreY - coreY / zoom) - 16 - (scene.headroom || 0), down = coreY + (foot - coreY) / zoom - 16 - cy;
    const ease = (d, room) => {
      const limit = Math.max(1, room), knee = limit * 0.82, past = Math.abs(d) - knee;
      return past <= 0 ? d : Math.sign(d) * (knee + (limit - knee) * (1 - Math.exp(-past / (limit - knee))));
    };
    return v => {
      const q = project(v);
      const size = Math.max(u * 7.7 * 1.2 * Math.max(1, q.s), (scene.least || 0) * 1.27) * 2.3;    // the largest a node and its rings can be
      q.x = cx + ease(q.x - cx, (q.x < cx ? left : right) - size);
      q.y = cy + ease(q.y - cy, (q.y < cy ? up : down) - size);
      return q;
    };
  }

  function create() {
    const rain = makeRain();
    const halos = [];
    let spin, drops, coreBump, pulseAt, settledFor, read, turned, coreLit, coreSwell;
    function reset() {
      read = mood();
      turned = 0;
      coreLit = coreSwell = undefined;
      spin = 0.25;
      drops = [];
      coreBump = 0;
      pulseAt = null;
      settledFor = 0;
    }
    reset();

    // Per-node state lives under one key, so switching between styles cannot mix them up.
    function prepare(nodes, stretch) {
      const taken = [], shape = `${stretch.x.toFixed(3)} ${stretch.y.toFixed(3)}`;
      for (const n of nodes) if (n.s.globe) (taken[n.depth] ||= []).push(n.s.globe.dir);
      for (const node of nodes) {
        const above = node.parent?.s.globe;
        if (!node.s.globe) {
          const dir = node.depth ? direction(node, above.dir, taken[node.depth] ||= []) : [0, 0, 1];
          if (node.depth) taken[node.depth].push(dir);
          node.s.globe = {
            dir, shape: '', at: null, path: null,
            phase: (node.index * GOLD + node.depth) % TAU, spawnAt: -99, statusAt: -99, toolAt: -99, tool: '', label: 0, side: 0,
          };
        }
        // Directions never change; only a resized or switched frame reshapes the shells.
        const s = node.s.globe;
        if (s.shape === shape) continue;
        const scale = swell(node.depth, stretch);
        s.shape = shape;
        s.at = s.dir.map((c, i) => c * scale[i]);
        s.path = above ? arc(above.dir, swell(node.depth - 1, stretch), s.dir, scale) : null;
      }
    }

    function readEvents(scene, m) {
      for (const e of scene.events) {
        const node = e.node, s = node.s.globe;
        if (!s) continue;
        const at = e.at ?? scene.time;
        if (e.type === 'spawn') {
          const above = node.parent?.s.globe;
          s.spawnAt = above ? Math.max(at, above.spawnAt + IMPULSE) : at;
        } else if (e.type === 'status') {
          s.statusAt = at;
        } else if (e.type === 'tool') {
          s.toolAt = at;
          s.tool = String(e.tool || node.tool || '').toUpperCase();
        } else if (e.type === 'tokens' && e.amount > 0) {
          const chain = [];
          for (let n = node; n?.parent; n = n.parent) chain.push(n);
          if (!chain.length) { coreBump = Math.min(1, coreBump + 0.4); continue; }
          if (!travels(node, scene, m)) { s.fedAt = at; continue; }   // a brief glow where it stands instead
          const count = clamp(Math.round(e.amount / 1500), 1, 12);
          for (let i = 0; i < count && drops.length < MAX_DROPS; i++) {
            const speed = 1.3 + (i % 5) * 0.1;
            drops.push({ chain, speed, gone: -i * 0.09 * speed });    // links travelled; negative: not yet off
          }
        }
      }
    }

    // The closing pulse plays once when the replay reaches its held final frame. A host that does not
    // say when that is leaves it to be read from the tree: nothing working or waiting any more.
    function replayEnding(scene) {
      let over = scene.finale === true;
      if (scene.finale === undefined) {
        const quiet = scene.mode === 'replay' && scene.nodes.length > 1 &&
          scene.nodes.every(n => n.status !== 'working' && n.status !== 'waiting');
        settledFor = quiet ? settledFor + scene.dt : 0;
        over = settledFor > 0.1;
      }
      if (!over) pulseAt = null;
      else if (pulseAt === null) pulseAt = scene.time;
    }

    function drawLink(ctx, node, scene, project, u, m) {
      const s = node.s.globe;
      const age = scene.time - s.spawnAt, travel = travels(node, scene, m);
      const grown = travel ? ease(age / IMPULSE) : 1;
      if (grown <= 0) return;
      const pts = s.path.map(project);
      const status = node.status, alert = status === 'waiting' || status === 'failed';
      const lit = node.lit || 0, plain = { working: 0.85, waiting: 0.76, failed: 0.66, done: 0.64, idle: 0.5 }[status] ?? 0.5;
      s.str = approach(s.str, plain, scene.dt * 0.8);
      const strength = (s.str + (1 - s.str) * lit) * (1 - 0.7 * (node.dim || 0));
      const a = pts[0], b = pts[16];
      const va = visibility(a.z), vb = visibility(b.z);
      const vis = (va + vb) / 2;
      const last = grown * 16, whole = Math.floor(last);
      const line = pts.slice(0, whole + 1);
      let head = pts[whole];
      if (whole < 16) {
        const f = last - whole, p = pts[whole], q = pts[whole + 1];
        head = { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f };
        line.push(head);
      }
      // it stops at the rim of the node at either end: across the core it would hide which tool that is
      if (node.depth > 1) shorten(line, a, reach(node.parent, a, u));
      line.reverse();
      shorten(line, b, reach(node, b, u));
      ctx.beginPath();
      line.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.strokeStyle = node.color || T.silver;
      const shown = alert || lit ? Math.max(vis, 0.55 + 0.45 * lit) : vis;
      ctx.lineCap = 'round';
      ctx.lineWidth = u * (0.8 + 1.8 * shown) * (a.s + b.s) / 2 * (1 + 0.5 * lit);
      if (lit) {            // a soft edge of light along the way home
        const width = ctx.lineWidth;
        ctx.globalAlpha = 0.22 * lit;
        ctx.lineWidth = width * 4;
        ctx.stroke();
        ctx.lineWidth = width;
      }
      ctx.globalAlpha = strength * shown;
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (travel && age >= 0 && age < IMPULSE) {
        glow(ctx, T.ice, head.x, head.y, 22 * u, 0.9);
        circle(ctx, head.x, head.y, 2.8 * u, T.iceHot);
      }
    }

    function drawNode(ctx, node, p, scene, u, pulse, m) {
      const s = node.s.globe, still = scene.reducedMotion, travel = travels(node, scene, m);
      const born = scene.time - s.spawnAt - (travel ? IMPULSE : 0);
      if (born < 0) return;
      const status = node.status, alert = status === 'waiting' || status === 'failed';
      const hue = T.status[status] || T.status.idle;
      const back = 1 - 0.68 * (node.dim || 0);
      const vis = (alert || node.lit ? 1 : visibility(p.z)) * back;
      const least = T.least(scene, node), r = Math.max(u * sizeAt(node.depth) * (alert ? Math.max(p.s, 1) : p.s), least);
      const changed = scene.time - s.statusAt;
      const tool = scene.time - s.toolAt;
      ctx.lineCap = 'round';

      if (born < 0.7) {
        glow(ctx, T.ice, p.x, p.y, r * 7, (1 - born / 0.7) * vis);
        if (travel) circle(ctx, p.x, p.y, r + ease(born / 0.7) * r * 5, null,
          rgba(T.ice, (1 - born / 0.7) * vis), 1.6 * u);
      }
      if (pulse > 0) glow(ctx, hue, p.x, p.y, r * 6, pulse * Math.max(vis, 0.5));

      let size = r;
      const fed = scene.time - s.fedAt;
      if (fed >= 0 && fed < 0.5) glow(ctx, T.copper, p.x, p.y, r * 6, 0.45 * vis);
      // a node that has just stopped working lets its glow go rather than dropping it
      s.work = approach(s.work, status === 'working' ? 1 : 0, scene.dt * 2);
      if (status === 'idle' && s.work > 0) glow(ctx, T.status.working, p.x, p.y, r * 4.9, 0.6 * s.work * vis);
      if (status === 'working') {
        const breath = still ? 0.5 : 0.5 + 0.5 * Math.sin(m.clocks.breath * TAU / 2.6 + s.phase);
        glow(ctx, hue, p.x, p.y, r * (4.2 + 1.4 * breath), (0.45 + 0.3 * breath) * vis);
      } else if (status === 'done') {
        const t = still ? 1 : ease(changed / 0.6);       // the halo draws in to a solid bead
        size = r * 0.85;
        if (t < 1) circle(ctx, p.x, p.y, r * (3.2 - 2.4 * t), null, rgba(hue, (1 - t) * vis), 1.5 * u);
        glow(ctx, hue, p.x, p.y, r * (5 - 2.4 * t), 0.4 * vis);
      } else if (status === 'waiting') {
        size = r * 1.2;
        glow(ctx, hue, p.x, p.y, r * 6, 0.55 * back);
      } else if (status === 'failed') {
        const flash = changed >= 0 && (changed < 0.16 || (changed > 0.3 && changed < 0.46));
        size = r * 1.2;
        glow(ctx, hue, p.x, p.y, r * (flash ? 11 : 4.5), flash ? 1 : 0.4 * back);
      } else {
        size = r * 0.9;
      }
      if (node.hot) glow(ctx, hue, p.x, p.y, r * 6.5, 0.75 * node.hot);
      // a tool call lights the space behind the node, so its core keeps its colour
      if (tool >= 0 && tool < 0.45 && !alert) glow(ctx, T.iceHot, p.x, p.y, r * 6.5, (1 - tool / 0.45) * vis);
      node.rim = T.node(ctx, node, p.x, p.y, Math.max(size, least), { time: scene.time, still: still || m.atRest, alpha: node.dim ? vis : 0.35 + 0.65 * vis });
    }

    // The core is ice, or the waiting colour for anyone waited for; the root's status sets how brightly it burns.
    function drawCore(ctx, scene, x, y, u, pulse, m) {
      const root = scene.root, still = scene.reducedMotion, status = root.status, { warm } = m;
      // it breathes with a working root; at idle the breath is held where it was, unless IDLE_BREATH moves it
      coreSwell = approach(coreSwell, !still && (status === 'working' || m.state === 'idle') ? 1 : 0, scene.dt * 2);
      const breath = 0.5 + 0.5 * coreSwell * Math.sin(m.clocks.breath * TAU / 3.4);
      const lit = coreLit = approach(coreLit, { working: 1, waiting: 0.9, done: 0.85, failed: 0.8, idle: 0.72 }[status] ?? 0.75, scene.dt * 0.6);
      const r = 13 * u, ice = tint(T.ice, warm), hot = tint(T.iceHot, warm);
      glow(ctx, ice, x, y, r * (6 + 1.2 * breath + coreBump + 2 * pulse), (0.55 + 0.2 * breath) * lit * m.glow);
      glow(ctx, hot, x, y, r * (2.6 + coreBump), (0.7 + 0.3 * coreBump) * lit * m.glow);
      circle(ctx, x, y, r * 1.55, null, rgba(ice, 0.5 * lit), 1.2 * u);
      ctx.globalAlpha = lit;
      circle(ctx, x, y, r, hot);
      ctx.globalAlpha = 1;
      const tool = scene.time - root.s.globe.toolAt;
      if (tool >= 0 && tool < 0.45) glow(ctx, hot, x, y, r * 5, 1 - tool / 0.45);
    }

    // The root's own state: a node's end on the core's inner ring, above everything else.
    function drawRootEnd(ctx, scene, root, x, y, u, m) {
      const status = root.status, r = 13 * u;
      if (status === 'waiting' || status === 'failed') {
        ctx.strokeStyle = T.status[status];
        ctx.globalAlpha = status === 'waiting' && !scene.reducedMotion && !m.atRest ? 0.7 + 0.3 * Math.sin(scene.time * TAU / 2.8) : 1;
        ctx.lineWidth = 2.6 * u;
        ctx.lineCap = 'round';
        const parts = status === 'failed' ? 3 : 1;
        for (let i = 0; i < parts; i++) {
          ctx.beginPath();
          if (parts > 1) ctx.arc(x, y, r * 2.1, i * TAU / 3 - 1.25, i * TAU / 3 + 0.35);
          else ctx.arc(x, y, r * 2.1, -0.3 * Math.PI, 1.3 * Math.PI);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      T.node(ctx, root, x, y + r * 1.55, Math.max(r * 0.55, T.least(scene, root)), { time: scene.time, still: scene.reducedMotion || m.atRest });
    }

    function drawDrops(ctx, scene, project, u, m) {
      // a wait with nothing working stops them where they are and takes them away; at idle they hurry home
      const rush = m.state === 'idle' ? 2.5 : 1, left = m.stalled ? 1 - m.warm : 1;
      if (!left) drops = [];
      drops = drops.filter(d => {
        if (!m.stalled) d.gone += scene.dt * d.speed * rush;
        const gone = d.gone;
        if (gone < 0) return true;
        const hop = Math.floor(gone);
        if (hop >= d.chain.length) { coreBump = Math.min(1, coreBump + 0.12); return false; }
        const node = d.chain[hop], path = node.s.globe.path;
        const at = (1 - (gone - hop)) * 16, i = Math.min(15, Math.floor(at)), f = at - i;
        const p = project(path[i].map((c, k) => c + (path[i + 1][k] - c) * f));
        const vis = visibility(p.z);
        glow(ctx, T.copper, p.x, p.y, 10 * u * p.s, 0.9 * vis * left);  // tokens, so copper
        circle(ctx, p.x, p.y, 1.5 * u * p.s, rgba(T.iceHot, vis * left));
        return true;
      });
    }

    // Names and tool calls, near side only. Higher ranks claim room first; the rest fade out.
    function drawLabels(ctx, scene, points, u, m) {
      const { safe, zoom = 1 } = scene;
      // most frames have nothing to write
      if (!scene.nodes.some(n => n.label || (n.s.globe.tool && scene.time - n.s.globe.toolAt < 1.6))) {
        for (const n of scene.nodes) n.s.globe.label = 0;
        return;
      }
      const top = safe.y + safe.h * 0.12, bottom = safe.y + safe.h * 0.9;
      const crowded = scene.nodes.length > 14;
      const list = scene.nodes.map((node, i) => {
        const s = node.s.globe, p = points[i];
        const tool = scene.time - s.toolAt;
        const alert = node.status === 'waiting' || node.status === 'failed';
        const near = !node.depth || p.z > 0.15;
        const toolOn = tool >= 0 && tool < 1.6 && near && s.tool;
        const born = scene.time - s.spawnAt > IMPULSE;
        const rank = !born ? 9 : alert ? 0 : toolOn ? 1 : !node.depth ? 2
          : !near ? 9 : node.depth === 1 ? 3 : crowded ? 9 : 4;
        return { node, s, p, rank, toolOn, tool, alert };
      }).sort((a, b) => a.rank - b.rank || (b.s.label > 0.5) - (a.s.label > 0.5));

      // Near-side nodes and the core are obstacles too: a label never covers one.
      const boxes = scene.nodes.flatMap((node, i) => {
        const marker = node.status === 'waiting' || node.status === 'failed';    // drawn large, at any depth
        const p = points[i], r = (!node.depth ? 30 : marker ? 24 : 12) * u;
        return !node.depth || marker || p.z > 0 ? [{ x: p.x - r, y: p.y - r, w: r * 2, h: r * 2 }] : [];
      });
      // While somebody is waited for, the host writes the words and the clock just below the core.
      const H = safe.h, coreX = safe.x + safe.w / 2, coreY = safe.y + H * 0.505;
      const clockAt = m.state === 'waiting' &&
        { x: coreX - H * 0.17, y: coreY + H * 0.015 / zoom, w: H * 0.34, h: H * (0.21 - 0.015 / zoom) };
      const hits = (c, o) => c.x < o.x + o.w && c.x + c.w > o.x && c.y < o.y + o.h && c.y + c.h > o.y;
      if (clockAt) boxes.push(clockAt);
      for (const { node, s, p, rank, toolOn, tool, alert } of list) {
        const raw = toolOn ? s.tool : node.label || '';
        const text = raw.length > 22 ? raw.slice(0, 21) + '…' : raw;
        if (!text) { s.label = 0; continue; }      // the host blanks labels unless names are on
        const size = (toolOn ? 11 : 10) * u;
        ctx.font = `${toolOn || alert ? 700 : 500} ${size}px ${MONO}`;
        const width = ctx.measureText(text).width + 8 * u, height = size + 6 * u;
        const off = p.x - safe.x - safe.w / 2;
        if (!s.side || Math.abs(off) > 24 * u) s.side = off < 0 ? -1 : 1;
        const gap = (alert ? 24 : 15) * u;
        const right = [p.x + gap, p.y - height / 2], left = [p.x - gap - width, p.y - height / 2];
        const below = [p.x - width / 2, p.y + (node.depth ? gap : 32 * u)], above = [p.x - width / 2, p.y - gap - height];
        const spots = (!node.depth ? [below, above] : s.side > 0 ? [right, left, below, above] : [left, right, below, above])
          .map(([x, y]) => ({ x: clamp(x, 2, scene.w - width - 2), y, w: width, h: height }));
        const clear = c => !boxes.some(o => hits(c, o));
        const open = rank < 9 ? spots.find(c => c.y > top && c.y + c.h < bottom && clear(c)) : null;
        const free = !!open || (alert && spots[0].y > top && spots[0].y + height < bottom);
        const { x, y } = open || spots[0];
        if (clockAt && hits({ x, y, w: width, h: height }, clockAt)) { s.label = 0; continue; }
        if (free) boxes.push({ x, y, w: width, h: height });
        s.label = clamp(s.label + (free ? 1 : -1) * scene.dt * 4);
        if (toolOn || (scene.dt === 0 && !s.label)) s.label = free ? 1 : 0;   // a still frame cannot fade one in, so it shows at once
        let alpha = s.label * (alert || !node.depth ? 1 : visibility(p.z));
        if (toolOn) alpha *= clamp(1 - (tool - 1.2) / 0.4);
        if (alpha <= 0.02) continue;
        ctx.fillStyle = rgba(T.bg, 0.72 * alpha);
        ctx.fillRect(x, y, width, height);
        ctx.fillStyle = rgba(toolOn ? T.irisHi : alert ? T.status[node.status] : T.text, alpha);
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x + 4 * u, y + height / 2);
      }
    }

    // how much of the rain is left at a point: little behind the globe, the headline and the footer
    function hush(cx, cy, reach, safe, h) {
      const mixed = (a, b, t) => a + (b - a) * t;
      const top = safe.y + safe.h * 0.17, bottom = safe.y + safe.h * 0.87;
      const band = t => t < 0 || t >= 1 ? 1 : 1 - (t < 0.55 ? mixed(0.85, 0.6, t / 0.55) : mixed(0.6, 0, (t - 0.55) / 0.45));
      return (x, y) => {
        const d = Math.hypot(x - cx, y - cy) / (reach * 1.3);
        const globe = d >= 1 ? 1 : 1 - (d < 0.65 ? mixed(0.93, 0.74, d / 0.65) : mixed(0.74, 0, (d - 0.65) / 0.35));
        return globe * band(y / top) * band((h - y) / (h - bottom));
      };
    }

    // the glow of the air round the globe and its bright rim: one picture of them in each colour
    function haloImage(rim, u, scale, amber) {
      const half = Math.ceil(rim * 1.14) + 2, key = `${rim.toFixed(2)}|${scale}`;
      let halo = halos[amber];
      if (!halo || halo.key !== key) {
        halo = halos[amber] = offscreen(Math.ceil(half * 2 * scale), Math.ceil(half * 2 * scale));
        halo.key = key;
        const g = halo.getContext('2d'), ice = tint(T.ice, amber), deep = tint(T.iceDeep, amber);
        g.scale(halo.width / (half * 2), halo.height / (half * 2));
        const air = g.createRadialGradient(half, half, rim * 0.6, half, half, rim * 1.14);
        air.addColorStop(0, T.alpha(deep, 0));
        air.addColorStop(0.77, T.alpha(deep, 0.3));
        air.addColorStop(1, T.alpha(deep, 0));
        circle(g, half, half, rim * 1.14, air);
        circle(g, half, half, rim, null, T.alpha(ice, 0.16), 7 * u);        // the luminous rim
        circle(g, half, half, rim, null, T.alpha(ice, 0.72), 1.4 * u);
      }
      return halo;
    }
    function drawHalo(ctx, cx, cy, rim, u, m) {
      const scale = ctx.getTransform().a || 1, half = Math.ceil(rim * 1.14) + 2;
      for (const [amber, share] of [[0, 1 - m.warm], [1, m.warm]]) {
        if (!share) continue;
        const halo = haloImage(rim, u, scale, amber);
        ctx.globalAlpha = share * Math.min(1, m.glow);
        ctx.drawImage(halo, cx - half, cy - half, half * 2, half * 2);
        if (m.glow !== 1) {   // brighter than the picture itself: what is over is added on top
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = share * Math.max(0, m.glow - 1);
          ctx.drawImage(halo, cx - half, cy - half, half * 2, half * 2);
          ctx.globalCompositeOperation = 'source-over';
        }
      }
      ctx.globalAlpha = 1;
    }

    function frame(ctx, scene) {
      const { safe, nodes, root, reducedMotion: still } = scene;
      const cx = safe.x + safe.w / 2, cy = safe.y + safe.h / 2;
      // The globe is sized by the frame alone, so nothing moves or zooms when nodes arrive.
      const rimScale = CAM / Math.sqrt(CAM * CAM - 1);
      const R = Math.min(scene.w * 0.45, scene.h * 0.343) / rimScale, rim = R * rimScale;
      const u = clamp(R / 180, 0.6, 2.7);
      const clear = Math.min(cy - (safe.y + safe.h * 0.14), safe.y + safe.h * 0.88 - cy);  // between HUD bands
      const stretch = { x: clamp(scene.w * 0.48 / R, 1.02, 1.25), y: clamp(clear / (R * 0.95), 1.08, 1.5) };

      const m = read(scene);
      prepare(nodes, stretch);
      readEvents(scene, m);
      replayEnding(scene);
      coreBump = coreBump < 0.01 ? 0 : coreBump * Math.exp(-scene.dt * 3);
      const pinned = scene.pinned?.s.globe;
      if (still) spin = STILL;
      else if (pinned) spin += (scene.pinned.depth ? facing(pinned.dir, spin) : 0) * (1 - Math.exp(-scene.dt * 3));
      else spin += (m.clocks.turn - turned) * TURN;
      turned = m.clocks.turn;

      rain(ctx, scene.w, scene.h, Math.round(15 * clamp(u, 0.75, 1.4)), RAIN_MOVES ? m.clocks.rain : 0,
        scene.power === 'lite' ? 1 : 2, `${cx}|${cy}|${R}|${safe.y}|${safe.h}`, hush(cx, cy, R * 1.05, safe, scene.h));
      const project = projector(cx, cy, R, spin);
      drawHalo(ctx, cx, cy, rim, u, m);

      wireBands(project);
      drawWire(ctx, 0, 4, 0.8 * u, m.warm);

      const pulseAge = pulseAt === null ? -1 : (scene.time - pulseAt) / 1.6;
      const front = ease(pulseAge) * Math.max(stretch.x, stretch.y) * 1.08;
      const place = onScreen(project, scene, cx, cy, u);
      const points = nodes.map(n => place(n.s.globe.at));
      // Where each node is on screen this frame, for the host's callout; the core's centre for the root.
      nodes.forEach((n, i) => { n.at = n === root ? { x: cx, y: cy } : { x: points[i].x, y: points[i].y }; });
      const pulseOn = node => pulseAge < 0 || pulseAge >= 1 ? 0
        : still ? (1 - pulseAge) * 0.7 : clamp(1 - Math.abs(Math.hypot(...node.s.globe.at) - front) / 0.3);

      // Everything with a place in space, far to near, with the core and near wireframe in between.
      const items = [], alerts = [];
      nodes.forEach((node, i) => {
        if (node === root) return;
        const p = points[i];
        const mid = project(node.s.globe.path[8]);
        items.push({ z: mid.z, draw: () => drawLink(ctx, node, scene, place, u, m) });
        if (node.status === 'waiting' || node.status === 'failed') alerts.push({ node, p });
        else items.push({ z: p.z + 0.001, draw: () => drawNode(ctx, node, p, scene, u, pulseOn(node), m) });
      });
      items.sort((a, b) => a.z - b.z);
      let i = 0;
      while (i < items.length && items[i].z < 0) items[i++].draw();
      if (root) drawCore(ctx, scene, cx, cy, u, pulseAge >= 0 && pulseAge < 1 ? 1 - pulseAge : 0, m);
      drawWire(ctx, 4, 8, 0.9 * u, m.warm);
      while (i < items.length) items[i++].draw();
      drawDrops(ctx, scene, place, u, m);

      if (!still && pulseAge >= 0 && pulseAge < 1 && front > 0) {
        circle(ctx, cx, cy, front * R, null, rgba(tint(T.ice, m.warm), 0.55 * (1 - pulseAge)), (1.5 + 3 * (1 - pulseAge)) * u);
      }

      // Waiting and failed go on top, at full strength, wherever they are on the globe.
      for (const { node, p } of alerts) drawNode(ctx, node, p, scene, u, pulseOn(node), m);
      if (root) drawRootEnd(ctx, scene, root, cx, cy, u, m);
      drawLabels(ctx, scene, points, u, m);
    }

    return { frame, reset };
  }

  Show.register({ id: 'globe', name: 'Matrix globe', create });
})();

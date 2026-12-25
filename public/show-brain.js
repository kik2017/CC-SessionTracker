// Show style "Brain with dendrites": the root is a brain made of light, every other node is a nerve
// branch that grows out of it and ends in a synapse bulb. Contract: SCHEMA.md sections 4, 6, 9.7 and 9.12.
// The brain is ice, and turns to the waiting colour while somebody is waited for. It moves only while
// something works; at idle a live view keeps one slow heartbeat, a resting animation. Light travels a
// branch only for something its node really did. A branch carries its agent's colour, faintly; the bulb
// shows the tool in its core and the state on its rim. With a node pinned, its branches home are lit and
// the rest stands back.
(() => {
  const T = window.ShowTheme;
  // Everything is laid out in design units on a 900 x 1600 sheet that is scaled onto scene.safe.
  const BX = 450, BY = 600;                                 // brain centre
  const REF = 392;                                          // half width the brain geometry is built at
  const MIN_Y = 250, MAX_Y = 1395;                          // keeps bulbs and labels out of the HUD bands
  // Two layouts, picked by the canvas shape: inside the 9:16 box, or fanned out to both sides of it.
  // bs: brain half width, reach: how far a bulb may sit from the centre line, stretch: sideways fan.
  const LAYOUT = {
    tall: { bs: 348, reach: 370, stretch: 1, bulk: 1.15 },
    wide: { bs: 392, reach: 790, stretch: 1.9, bulk: 1.4 },
  };
  const GROW = 0.4, SEG = 22, TAU = Math.PI * 2;
  const PULSE = 0.9;                                        // seconds for a tool call's pulse to run home
  // How much of its working pace each ambient motion keeps while nothing is working, in a live view:
  // 0 holds it still.
  const IDLE_ROCK = 0;       // the bulbs and branches bobbing and rocking
  const IDLE_SWAY = 0;       // the two layers of the brain sliding against each other
  const IDLE_BREATH = 0;     // the brain swelling and the glow of working bulbs
  const HEART_PERIOD = 4;    // the resting glow at idle: seconds a beat
  const HEART_DEPTH = 0.2;   // and how far it rises and falls; 0 is a steady glow
  const PACE = { rock: IDLE_ROCK, sway: IDLE_SWAY, breath: IDLE_BREATH };

  // Side view facing left, in units of the half width.
  const OUTLINE = [[-.98,.08],[-.99,-.12],[-.92,-.32],[-.79,-.49],[-.60,-.63],[-.35,-.72],[-.05,-.75],[.25,-.72],
    [.53,-.63],[.75,-.48],[.91,-.27],[.99,-.05],[.96,.15],[.85,.28],[.71,.32],[.75,.42],[.67,.55],[.50,.63],
    [.33,.61],[.24,.54],[.25,.68],[.29,.86],[.14,.88],[.08,.69],[0,.52],[-.16,.48],[-.39,.49],[-.56,.41],
    [-.62,.28],[-.73,.24],[-.90,.21]];
  const FOLDS = [
    [[-.62,.27],[-.42,.14],[-.14,.09],[.13,0],[.35,-.15]],
    [[.02,-.72],[-.06,-.54],[.07,-.38],[-.04,-.20],[.02,.01]],
    [[-.25,-.70],[-.33,-.51],[-.20,-.35],[-.30,-.17],[-.39,.02]],
    [[-.86,-.25],[-.70,-.40],[-.53,-.35],[-.40,-.50],[-.46,-.64]],
    [[-.90,-.02],[-.72,-.14],[-.56,-.07],[-.46,-.19],[-.55,-.28]],
    [[.25,-.70],[.20,-.53],[.37,-.41],[.29,-.24],[.40,-.10]],
    [[.40,-.54],[.55,-.39],[.51,-.23],[.67,-.25],[.85,-.19]],
    [[-.50,.34],[-.27,.27],[.01,.30],[.21,.17],[.46,.12],[.55,-.05],[.71,-.02]],
    [[.60,.13],[.74,.06],[.92,.07]],
    [[.24,.43],[.43,.33],[.69,.33]],
    [[.29,.50],[.49,.44],[.71,.43]],
    [[.36,.56],[.51,.53],[.64,.51]],
  ];

  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const hash = (str) => [...str].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
  const random = (seed) => () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const mix = (a, b, t) => {
    const x = rgb(a), y = rgb(b);
    return '#' + x.map((v, i) => Math.round(lerp(v, y[i], t)).toString(16).padStart(2, '0')).join('');
  };

  const approach = (from, to, step) => (from === undefined ? to : from + clamp(to - from, -step, step));
  // what each ice becomes while somebody is waited for, and the colour part of the way there
  const WARM = { [T.ice]: T.status.waiting, [T.iceHot]: mix(T.status.waiting, T.iceHot, 0.5), [T.iceDeep]: mix(T.status.waiting, T.bg, 0.45) };
  const tint = (ice, warm) => (warm ? mix(ice, WARM[ice], warm) : ice);

  // What the scene says is going on (SCHEMA.md 9.7 and 9.12), eased so that nothing snaps.
  // Every ambient motion reads one of `clocks`, which run while something works and hold their places
  // otherwise. `warm` is how far the centrepiece has turned to the waiting colour; `glow` is what its glow
  // is multiplied by: the slow pulse of a wait with nothing working, or the heartbeat of a live view at idle.
  function mood() {
    let state = null, busy = false, go = 0, warm = 0, beat = 0, heart = 0;
    const clocks = { rock: 0, sway: 0, breath: 0 };
    return (scene) => {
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

  // A smooth curve through the control points, resampled roughly every `step`.
  function spline(pts, step, closed) {
    const out = [], n = pts.length, get = (i) => pts[closed ? (i + n) % n : clamp(i, 0, n - 1)];
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const [a, b, c, d] = [get(i - 1), get(i), get(i + 1), get(i + 2)];
      const count = Math.max(1, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / step));
      for (let j = 0; j < count; j++) {
        const t = j / count;
        out.push([0, 1].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t
          + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t)));
      }
    }
    if (!closed) out.push(pts[n - 1]);
    return out;
  }

  // The brain, relative to its centre.
  const scaled = (pts) => pts.map(([x, y]) => [x * REF, y * REF]);
  const edge = spline(scaled(OUTLINE), 6, true);
  const folds = FOLDS.map((f) => spline(scaled(f), 9, false));
  const inside = (x, y) => edge.reduce((odd, [ax, ay], i) => {
    const [bx, by] = edge[(i + 1) % edge.length];
    return (ay > y) !== (by > y) && x < ax + (bx - ax) * (y - ay) / (by - ay) ? !odd : odd;
  }, false);
  const dots = (() => {
    const r = random(7), out = [];
    const add = (x, y, layer, size, a, j) => out.push({ x: x + (r() - .5) * j, y: y + (r() - .5) * j, layer, size: size * (.7 + r() * .6), a: a * (.65 + r() * .5) });
    folds.forEach((f) => f.forEach(([x, y]) => add(x, y, 1, 2.5, .55, 4)));
    for (let y = -REF; y < REF; y += 21) {
      for (let x = -REF; x < REF; x += 21) {
        const px = x + (r() - .5) * 14, py = y + (r() - .5) * 14;
        if (inside(px, py) && !folds.some((f) => f.some(([fx, fy]) => Math.hypot(fx - px, fy - py) < 9))) add(px, py, 0, 2.5, .27, 0);
      }
    }
    return out;
  })();

  // Where a ray from the brain centre leaves a silhouette of size q.
  function rim(angle, q) {
    const dx = Math.cos(angle), dy = Math.sin(angle);
    let best = 0;
    for (const [x, y] of edge) if (x * dx + y * dy > best && Math.abs(x * dy - y * dx) < 14) best = x * dx + y * dy;
    const d = (best || REF * .6) * q * .86;          // just inside, so the fibre emerges from the cloud
    return [BX + dx * d, BY + dy * d];
  }

  // ---- layout: decided once per node, never revisited ----

  function crosses(a, b, c, d) {
    const side = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
  }

  function place(depth, ps, placed, r, L) {
    const first = depth === 1, q = L.bs / REF, sx = L.stretch, minX = BX - L.reach, maxX = BX + L.reach;
    const onBrain = (x, y) => inside((x - BX) / q / 1.2, (y - BY) / q / 1.2);
    let best = null;
    for (let i = 0; i < 220; i++) {
      let from, len, lean, cost = 0;
      if (first) {
        lean = lerp(-.2, Math.PI + .2, r());            // flanks and underside only
        from = rim(lean, q);
        len = 90 + r() * 360;
        cost = Math.abs(len - 170 - 170 * Math.max(0, Math.sin(lean))) * .12 + (sx > 1 ? 0 : Math.abs(lean - Math.PI / 2) * 6);
      } else {
        from = [ps.x, ps.y];
        lean = ps.lean + (r() - .5) * (i < 150 ? 3 : TAU); // boxed in: try every way
        len = (100 + r() * 170) * Math.max(.6, 1 - (depth - 2) * .14);
        cost = Math.abs(len - 170) * .15 + Math.abs(lean - ps.lean) * 14 - Math.sin(lean) * 22;
      }
      const x = from[0] + Math.cos(lean) * len * sx, y = from[1] + Math.sin(lean) * len;
      if (x < minX || x > maxX || y < MIN_Y || y > MAX_Y || onBrain(x, y)) continue;
      cost += Math.max(0, BY - y) * .35;                // the space above the brain is a last resort
      if (sx > 1) cost -= Math.abs(x - BX) * .06;       // wide: reach for the lower corners
      const mid = [(from[0] + x) / 2, (from[1] + y) / 2];
      if (!first) {
        if (onBrain(mid[0], mid[1])) cost += 90;
        // stay inside the wedge (seen from the brain) that the parent owns
        const off = Math.abs(Math.atan2(y - BY, x - BX) - Math.atan2(ps.y - BY, ps.x - BX));
        cost += Math.min(80, Math.max(0, Math.min(off, TAU - off) - (depth === 2 ? .4 : .25)) * 130);
      }
      let room = 240, gap = 70;
      for (const o of placed) {
        room = Math.min(room, Math.hypot((x - o.x) * (sx > 1 ? .5 : .7), y - o.y)); // wider apart sideways, for the labels
        if (o !== ps) for (const t of [.35, .65, .85]) {
          gap = Math.min(gap, Math.hypot(lerp(from[0], x, t) - o.x, lerp(from[1], y, t) - o.y));
        }
        for (let k = 0; k <= SEG; k += 2) {
          const c = o.curve[k];
          gap = Math.min(gap, Math.hypot(x - c.x, y - c.y), Math.hypot(mid[0] - c.x, mid[1] - c.y) + 20);
          if (k >= 4 && crosses(from, [x, y], [o.curve[k - 2].x, o.curve[k - 2].y], [c.x, c.y])) cost += 60;
        }
      }
      const score = room + gap * .9 - cost - Math.max(0, 70 - room) * 4; // never sit on a neighbour
      if (!best || score > best.score) best = { score, from, x, y, lean };
    }
    if (!best) {                                        // no legal spot left: tuck in near the parent
      const x = clamp((ps ? ps.x : BX) + (r() - .5) * 300, minX, maxX);
      const y = clamp((ps ? ps.y : BY + 320) + r() * 160, MIN_Y, MAX_Y);
      best = { from: ps ? [ps.x, ps.y] : rim(Math.PI / 2, q), x, y, lean: Math.PI / 2 };
    }
    const g = { x: best.x, y: best.y, lean: best.lean, angle: Math.atan2(best.y - best.from[1], best.x - best.from[0]) };
    shape(g, best.from, ps ? ps.angle : Math.atan2(Math.sin(best.lean), Math.cos(best.lean) * sx), depth, r);
    return g;
  }

  // The nerve fibre: a bent Bezier with a little wobble, a taper and a few side twigs.
  function shape(st, from, outAngle, depth, r) {
    const len = Math.hypot(st.x - from[0], st.y - from[1]);
    const bend = (r() - .5) * len * .45, nx = -(st.y - from[1]) / len, ny = (st.x - from[0]) / len;
    const p1 = [from[0] + Math.cos(outAngle) * len * .4 + nx * bend, from[1] + Math.sin(outAngle) * len * .4 + ny * bend];
    const p2 = [lerp(from[0], st.x, .68) - nx * bend * .35, lerp(from[1], st.y, .68) - ny * bend * .35];
    const w0 = Math.max(2.4, 6.4 - depth * 1.4), phase = r() * TAU;
    st.curve = [];
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG, u = 1 - t, wob = (Math.sin(t * 11 + phase) * 4 + Math.sin(t * 23 + phase * 2) * 2) * Math.sin(Math.PI * t);
      st.curve.push({
        x: u * u * u * from[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * st.x + nx * wob,
        y: u * u * u * from[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * st.y + ny * wob,
        t, w: lerp(w0, w0 * .32, Math.sqrt(t)) * (depth === 1 ? Math.min(1, .12 + t * 3.5) : 1), // thin where it leaves the brain
      });
    }
    st.curve.forEach((q, i) => {
      const a = st.curve[Math.max(0, i - 1)], b = st.curve[Math.min(SEG, i + 1)], l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      q.nx = -(b.y - a.y) / l;
      q.ny = (b.x - a.x) / l;
    });
    st.twigs = [0, 1, 2].map((k) => {
      const i = 4 + k * 5 + Math.floor(r() * 3), q = st.curve[i], side = r() < .5 ? -1 : 1, l = 14 + r() * 24;
      const dx = q.nx * side + q.ny * .8, dy = q.ny * side - q.nx * .8; // leaning toward the tip
      return { i, ex: dx * l * .75, ey: dy * l * .75, cx: dx * l * .2 + q.nx * side * l * .35, cy: dy * l * .2 + q.ny * side * l * .35 };
    });
  }

  function create() {
    let flashes = [], drops = [], pulses = [], gen = 0, endAt = null, busyAt = 0;
    let read = mood(), lifeNow, rocked = 0;
    const sprites = new Map(), layers = new Map();
    const outline = new Float32Array((SEG + 2) * 4);    // one branch at a time: x, y, half width x and y

    function glowSprite(color) {
      let c = sprites.get(color);
      if (c) return c;
      c = document.createElement('canvas');
      c.width = c.height = 128;
      const g = c.getContext('2d'), grad = g.createRadialGradient(64, 64, 0, 64, 64, 64), [cr, cg, cb] = rgb(color);
      [[0, 1], [.18, .62], [.45, .16], [1, 0]].forEach(([at, a]) => grad.addColorStop(at, `rgba(${cr},${cg},${cb},${a})`));
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
      sprites.set(color, c);
      return c;
    }

    function brainLayers(res, amber) {
      const key = `${res.toFixed(2)} ${amber}`;
      const ice = tint(T.ice, amber), iceHot = tint(T.iceHot, amber), iceDeep = tint(T.iceDeep, amber);
      let pair = layers.get(key);
      if (pair) return pair;
      if (layers.size > 8) layers.clear();
      pair = [0, 1].map((layer) => {
        const c = document.createElement('canvas');
        c.width = c.height = Math.ceil(REF * 2.4 * res);
        const g = c.getContext('2d');
        g.scale(res, res);
        g.translate(REF * 1.2, REF * 1.2);
        const trace = (pts, close) => {
          g.beginPath();
          pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
          if (close) g.closePath();
        };
        if (layer === 1) {
          const fill = g.createRadialGradient(-REF * .2, -REF * .3, 0, 0, 0, REF * 1.1);
          fill.addColorStop(0, T.alpha(ice, .17));
          fill.addColorStop(1, T.alpha(iceDeep, .06));
          g.fillStyle = fill;
          trace(edge, true);
          g.fill();
          const lit = g.createLinearGradient(0, -REF * .75, 0, REF * .85);   // lit from above
          lit.addColorStop(0, iceHot);
          lit.addColorStop(.35, ice);
          lit.addColorStop(1, iceDeep);
          g.strokeStyle = lit;
          g.lineCap = g.lineJoin = 'round';
          for (const [width, alpha] of [[13, .07], [2.6, .34]]) {
            g.lineWidth = width;
            g.globalAlpha = alpha;
            folds.forEach((f) => { trace(f); g.stroke(); });
          }
          trace(edge, true);
          for (const [width, alpha] of [[20, .1], [4.5, 1]]) {
            g.lineWidth = width;
            g.globalAlpha = alpha;
            g.stroke();
          }
        }
        g.globalCompositeOperation = 'lighter';
        for (const d of dots) {
          if (d.layer !== layer) continue;
          g.globalAlpha = Math.min(1, d.a);
          const s = d.size * 3.4;
          const depth = Math.round(clamp(d.y / REF + .35) * 6) / 6;          // a few shades, few sprites
          g.drawImage(glowSprite(layer ? mix(ice, iceHot, .35) : mix(ice, iceDeep, depth)), d.x - s, d.y - s, s * 2, s * 2);
        }
        return c;
      });
      layers.set(key, pair);
      return pair;
    }

    function frame(ctx, scene) {
      const { safe, time, reducedMotion: still } = scene;
      const lite = scene.power === 'lite';
      const k = safe.w / 900, res = k * (ctx.getTransform().a || 1);
      const glow = (x, y, radius, color, alpha) => {
        if (alpha <= 0.004 || radius <= 0) return;
        ctx.globalAlpha = Math.min(1, alpha);
        ctx.drawImage(glowSprite(color), x - radius, y - radius, radius * 2, radius * 2);
      };
      const circle = (x, y, radius, from = 0, to = TAU) => { ctx.beginPath(); ctx.arc(x, y, radius, from, to); };
      // a node's end: its tool in the core, its state on the rim
      const endpoint = (node, x, y, radius, alpha) => {
        ctx.globalCompositeOperation = 'source-over';
        const r = Math.max(radius, T.least(scene, node) / k);
        node.rim = T.node(ctx, node, x, y, r, { time, still: still || m.atRest, alpha }) * k;
      };

      if (!(k > 0)) return;
      const m = read(scene), { warm } = m;
      const rush = m.state === 'idle' ? 2 : 1;            // at idle, what is still on its way hurries home
      const faded = m.stalled ? 1 - warm : 1;             // a wait with nothing working takes it away
      // a flash in the brain is ice; only when nothing at all is working does it take the waiting colour
      const flashHue = (colour) => (m.stalled ? tint(colour, warm) : colour);
      ctx.save();
      ctx.translate(safe.x, safe.y);
      ctx.scale(k, k);

      const nodes = scene.nodes || [], root = scene.root, placed = { tall: [], wide: [] };
      const bulbRadius = (node) => Math.max(11, 20 - node.depth * 3) * L.bulk;
      // Wide may spill sideways out of the safe box, to about 55% of the canvas.
      const half = .275 * scene.w / k, shapeName = half > 560 ? 'wide' : 'tall', L = LAYOUT[shapeName];
      const fx = shapeName === 'wide' ? Math.min(1.05, half / 845) : 1, q = L.bs / REF;
      // The host may magnify the style about its core, which puts the edges of the frame off screen.
      // Every node, rings and all, stays 16 units inside what is left: the outer part of the layout is
      // drawn in toward the brain, dendrites with it.
      const mag = scene.zoom ?? 1, coreX = safe.x + safe.w / 2, coreY = safe.y + safe.h * .505;
      const bulb = Math.max(17 * L.bulk * 1.12 * .86, (scene.least || 0) * 1.27 / k) * 2.3 + 2;       // the largest a bulb and its rings can be
      const xRoom = (Math.min(coreX / mag, (scene.w - coreX) / mag) - 16) / k - bulb - 15; // 15: the rock
      const upRoom = BY - ((coreY - coreY / mag + 16 - safe.y) / k + bulb + 6);             // 6: the bob
      const downRoom = (coreY + (scene.h - coreY) / mag - 16 - safe.y) / k - bulb - 6 - BY;
      const squeeze = (v, centre, room, most) => {
        const d = v - centre, knee = room * .45;
        if (most <= room || Math.abs(d) <= knee) return v;
        return centre + Math.sign(d) * (knee + (Math.abs(d) - knee) * (room - knee) / (most - knee));
      };
      const fitX = (x) => squeeze(x, BX, xRoom, L.reach * fx);
      const fitY = (y) => y > BY ? squeeze(y, BY, downRoom, MAX_Y - BY) : squeeze(y, BY, upRoom, BY - MIN_Y);
      const view = [shapeName, fx.toFixed(3), Math.round(xRoom), Math.round(upRoom), Math.round(downRoom)].join();
      for (const node of nodes) {
        let st = node.s.brain;
        if (!st || st.gen !== gen) {
          // seeded by the place in the tree, not the id: ids change on every replay
          const path = node.depth ? `${node.parent.s.brain.path}.${node.index}` : '0';
          const r = random(hash(path));
          st = node.s.brain = { gen, path, phase: r() * TAU, z: node.depth ? r() * 2 - 1 : 0, growAt: -1e9, statusAt: -1e9, status: node.status, toolAt: -1e9, flashAt: -1e9, rock: 1, x: BX, y: BY, geo: {} };
          if (node.depth) {
            for (const name in LAYOUT) st.geo[name] = place(node.depth, node.parent.s.brain.geo[name], placed[name], random(hash(path + name)), LAYOUT[name]);
          }
        }
        if (!node.depth) continue;
        for (const name in placed) placed[name].push(st.geo[name]);
        if (st.view !== view) {
          const g = st.geo[shapeName], sideways = (x) => BX + (x - BX) * fx;
          Object.assign(st, { view, x: fitX(sideways(g.x)), y: fitY(g.y), angle: g.angle, twigs: g.twigs, curve: g.curve.map((c) => ({ ...c, x: fitX(sideways(c.x)), y: fitY(c.y), w: c.w * L.bulk })) });
        }
      }

      // events
      const onBrain = (x, y, color, strength, radius) => {
        flashes.push({ x, y, color, strength, radius, at: time });
        if (flashes.length > 14) flashes.shift();
      };
      // where a node's branch leaves the brain, as onBrain takes it; the root is the middle
      const joins = (node) => {
        let n = node;
        while (n.depth > 1) n = n.parent;
        if (!n.depth) return [0, 0];
        const from = n.s.brain.curve[0];
        return [(from.x - BX) / q, (from.y - BY) / q];
      };
      for (const e of scene.events || []) {
        const node = e.node, st = node && node.s.brain;
        if (!st) continue;
        const travel = travels(node, scene, m);
        if (e.type === 'spawn') {
          busyAt = time;
          if (node.depth) st.growAt = travel ? Math.max(time, (node.parent.s.brain.growAt || 0) + GROW) : time - GROW;
          // a branch from the brain flashes where it leaves it; a deeper one only lights its own bulb
          if (node.depth < 2) onBrain(...joins(node), T.iceHot, .7, 130);
        } else if (e.type === 'tool') {
          st.toolAt = time;
          st.tool = e.tool;
          if (!node.depth) onBrain(0, 0, T.iceHot, .9, 145);
          else if (travel && pulses.length < 40) pulses.push({ node, age: 0 });
        } else if (e.type === 'tokens') {
          if (!node.depth) { onBrain(0, 0, T.ice, .8, 115); continue; }
          if (!travel) {
            st.flashAt = time;
            if (still) onBrain(...joins(node), T.ice, .55, 80);
            continue;
          }
          const count = clamp(Math.round(Math.sqrt(e.amount) / 45), 1, 7);
          for (let i = 0; i < count && drops.length < 100; i++) drops.push({ node, age: -i * .09 });
        }
      }

      const rock = still ? 0 : Math.sin(m.clocks.rock * .21), bob = still ? 0 : Math.sin(m.clocks.rock * .16);
      const advanced = m.clocks.rock - rocked;
      rocked = m.clocks.rock;
      for (const node of nodes) {
        const st = node.s.brain;
        if (node.status !== st.status) { st.status = node.status; st.statusAt = time; busyAt = time; }
        st.work = approach(st.work, st.status === 'working' ? 1 : 0, scene.dt * 2);
        // a waiting bulb settles to its place; like everything that drifts, only while the rest is moving
        st.rock += ((st.status === 'waiting' ? 0 : 1) - st.rock) * Math.min(1, advanced * 3);
        st.ox = rock * st.z * 15 * st.rock;
        st.oy = bob * st.z * 6 * st.rock;
        st.size = 1 + st.z * .12;
        st.g = node.depth ? clamp((time - st.growAt) / GROW) : 1;
        st.shown = node.depth ? time >= st.growAt : true;
      }

      // Replay ending: one pulse through the whole brain. The host says when; an older host does not.
      if (scene.finale !== undefined) {
        if (!scene.finale) endAt = null;
        else if (endAt === null) endAt = time;
      } else {
        const settled = scene.mode === 'replay' && nodes.length > 1 && nodes.every((n) => !n.depth || n.status === 'done' || n.status === 'failed');
        if (!settled) endAt = null;
        else if (endAt === null && time - busyAt > .8) endAt = time;
      }
      const wave = endAt === null || still ? -1 : (time - endAt) * 700;
      const afterglow = endAt === null ? 0 : clamp((time - endAt) / 1.2);

      const along = (node, t) => {                       // position at t (0 start, 1 tip) of a branch
        const st = node.s.brain, ps = node.parent.s.brain, f = clamp(t) * SEG, i = Math.min(SEG - 1, Math.floor(f));
        const a = st.curve[i], b = st.curve[i + 1];
        return [lerp(a.x, b.x, f - i) + lerp(ps.ox, st.ox, t), lerp(a.y, b.y, f - i) + lerp(ps.oy, st.oy, t)];
      };

      // Where each node is on the canvas, for the HUD's callout: the bulb, the growing tip while its
      // branch is still on the way, and the middle of the brain for the root.
      for (const node of nodes) {
        const st = node.s.brain;
        const [x, y] = !node.depth ? [BX, BY] : st.g < 1 ? along(node, st.g) : [st.x + st.ox, st.y + st.oy];
        node.at = { x: safe.x + x * k, y: safe.y + y * k };
      }

      // background glow
      const rs = root && root.s.brain;
      // An idle orchestrator whose agents are working still looks like a working brain: its own
      // turn has ended, but the work it started is going on.
      const busyBelow = nodes.some((n) => n.depth && n.status === 'working');
      const rootStatus = !root ? 'idle' : root.status === 'idle' && busyBelow ? 'working' : root.status;
      // how lively the brain is: the hue never changes, only the light in it
      const life = lifeNow = approach(lifeNow, { working: 1, waiting: .55, idle: .35, done: .65, failed: .45 }[rootStatus] ?? .35, scene.dt * 1.2);
      ctx.globalCompositeOperation = 'lighter';
      // the wide glow is faint, so it swells by more than the brain in front of it
      glow(BX, BY, 500, tint(T.ice, warm), (.06 + life * .09) * (1 + 2.2 * (m.glow - 1)));

      // branches
      ctx.lineCap = ctx.lineJoin = 'round';
      for (const node of nodes) {
        const st = node.s.brain;
        if (!node.depth || !st.shown) continue;
        const ps = node.parent.s.brain, s = st.status;
        const own = node.color || T.silver;
        const flash = Math.max(0, 1 - (time - st.flashAt) / .5);
        const passing = wave < 0 ? 0 : Math.max(0, 1 - Math.abs(wave - Math.hypot(st.x - BX, st.y - BY)) / 130);
        const lit = s === 'done' ? afterglow * .25 + passing * .5 : 0;
        const pinned = node.lit || 0, back = 1 - .7 * (node.dim || 0);
        st.str = approach(st.str, { working: .6, waiting: .5, done: .42, failed: .34, idle: .32 }[s] ?? .32, scene.dt * .6);
        const alpha = lerp(st.str, .95, pinned) * (1 + st.z * .12);
        const upto = st.g * SEG, last = Math.floor(upto);
        let n = 0;
        for (; n <= last; n++) {
          const q = st.curve[n];
          outline[n * 4] = q.x + lerp(ps.ox, st.ox, q.t);
          outline[n * 4 + 1] = q.y + lerp(ps.oy, st.oy, q.t);
          outline[n * 4 + 2] = q.nx * q.w * st.size;
          outline[n * 4 + 3] = q.ny * q.w * st.size;
        }
        if (last < SEG) {
          const [x, y] = along(node, st.g);
          outline.set([x, y, 0, 0], n++ * 4);
        }
        ctx.globalAlpha = (.07 + flash * .3 + lit * .35 + pinned * .22) * back;
        ctx.strokeStyle = own;
        ctx.lineWidth = 13;
        ctx.beginPath();
        ctx.moveTo(outline[0], outline[1]);
        for (let i = 1; i < n; i++) ctx.lineTo(outline[i * 4], outline[i * 4 + 1]);
        ctx.stroke();
        ctx.globalAlpha = Math.min(1, alpha + flash * .4 + lit * .4) * back;
        ctx.fillStyle = flash ? mix(own, T.copper, flash * .8) : lit || pinned ? mix(own, T.iceHot, clamp(lit + pinned * .45)) : own;
        ctx.beginPath();
        ctx.moveTo(outline[0] + outline[2], outline[1] + outline[3]);
        for (let i = 1; i < n; i++) ctx.lineTo(outline[i * 4] + outline[i * 4 + 2], outline[i * 4 + 1] + outline[i * 4 + 3]);
        for (let i = n - 1; i >= 0; i--) ctx.lineTo(outline[i * 4] - outline[i * 4 + 2], outline[i * 4 + 1] - outline[i * 4 + 3]);
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = ctx.fillStyle;
        ctx.beginPath();
        for (let w = 0; w < st.twigs.length; w += lite ? 2 : 1) {
          const tw = st.twigs[w];
          if (tw.i > upto) continue;
          const x = outline[tw.i * 4], y = outline[tw.i * 4 + 1];
          ctx.moveTo(x, y);
          ctx.quadraticCurveTo(x + tw.cx, y + tw.cy, x + tw.ex, y + tw.ey);
        }
        ctx.stroke();
      }

      // the brain
      const breath = still ? 0 : Math.sin(m.clocks.breath * 1.25);
      const calm = rootStatus === 'waiting' ? breath * (1 - warm) : breath;   // a waiting root holds its breath
      const zoom = q * (1 + calm * .012), size = REF * 2.4 * zoom;
      const slide = still ? 0 : Math.sin(m.clocks.sway * .21), lift = still ? 0 : Math.sin(m.clocks.sway * .16);
      const body = (.62 + life * .3 + calm * .08) * (1 + .5 * (m.glow - 1));
      for (const [amber, share] of [[0, 1 - warm], [1, warm]]) {
        if (!share) continue;
        brainLayers(res * q, amber).forEach((img, layer) => {
          ctx.globalAlpha = Math.min(1, body) * share;
          const sway = (layer ? 1 : -1) * (rs ? rs.rock : 1);
          ctx.drawImage(img, BX - size / 2 + slide * sway * 7, BY - size / 2 + lift * sway * 3, size, size);
        });
      }
      flashes = flashes.filter((f) => time - f.at < .7);
      for (const f of flashes) {
        const age = (time - f.at) / .7, a = f.strength * (1 - age) * (still ? .7 : Math.min(1, age * 7));
        const color = flashHue(f.color);
        glow(BX + f.x * q, BY + f.y * q, f.radius * 1.2, color, a * .35);
        for (let i = 0; i < dots.length; i += lite ? 4 : 2) {
          const d = dots[i], dist = Math.hypot(d.x - f.x, d.y - f.y);
          if (dist < f.radius) glow(BX + d.x * zoom, BY + d.y * zoom, d.size * 4, color, a * (1 - dist / f.radius) * 1.4);
        }
      }
      if (endAt !== null) {
        const age = time - endAt;
        const whole = still ? Math.max(0, 1 - age / .8) : 0;
        for (let i = 0; i < dots.length; i += lite ? 2 : 1) {
          const d = dots[i], near = still ? whole : Math.max(0, 1 - Math.abs(wave - Math.hypot(d.x, d.y) * q) / 100);
          if (near) glow(BX + d.x * q, BY + d.y * q, d.size * 4.5, tint(T.iceHot, warm), near * .9);
        }
      }

      // one pulse home for each tool call of a node
      pulses = pulses.filter((pulse) => {
        if (!faded) return false;
        if (!m.stalled) pulse.age += scene.dt * rush;
        const t = 1 - pulse.age / PULSE, st = pulse.node.s.brain;
        if (t <= 0) return false;
        const a = Math.sin(Math.PI * t) * faded;
        const [x, y] = along(pulse.node, t);
        glow(x, y, 17 * st.size, T.ice, a * .95);
        glow(x, y, 6, T.iceHot, a);
        return true;
      });

      // token droplets travelling up the branches into the brain
      drops = drops.filter((drop) => {
        if (!faded) return false;
        if (!m.stalled) drop.age += scene.dt * rush;
        if (drop.age < 0) return true;
        const p = drop.age / .5, levels = drop.node.depth;
        if (p >= levels + .4) {
          onBrain(...joins(drop.node), T.ice, .55, 80);
          return false;
        }
        for (const [lag, radius, a] of [[.16, 8, .2], [.08, 11, .4], [0, 16, .85]]) {
          const gone = Math.max(0, p - lag);            // branches travelled so far
          let n = drop.node;
          for (let i = 0; i < Math.floor(gone) && n.depth > 1; i++) n = n.parent;
          let x, y;
          if (gone < levels) [x, y] = along(n, 1 - (gone % 1));
          else {                                          // a little way in, where its branch joins
            const f = (gone - levels) * .5, from = along(n, 0);
            x = lerp(from[0], BX, f);
            y = lerp(from[1], BY, f);
          }
          glow(x, y, radius * 1.1, T.copper, a * faded);   // tokens, so copper
          if (!lag) glow(x, y, 4.5, T.iceHot, .8 * faded);
        }
        return true;
      });

      // synapse bulbs
      for (const node of nodes) {
        const st = node.s.brain;
        if (!node.depth || st.g < 1) continue;
        const x = st.x + st.ox, y = st.y + st.oy, s = st.status, since = time - st.statusAt;
        const back = 1 - .68 * (node.dim || 0), r = bulbRadius(node) * st.size, bright = (1 + st.z * .12) * back;
        const hue = T.status[s] || T.status.idle;
        let disc = r * .76;
        ctx.globalCompositeOperation = 'lighter';
        const born = time - st.growAt - GROW;
        if (born < .8) {                                // one soft shockwave as the bulb lights
          glow(x, y, r * 5, T.iceHot, (1 - born / .8) * .7);
          if (travels(node, scene, m)) {
            ctx.globalAlpha = (1 - born / .8) * .5;
            ctx.strokeStyle = T.ice;
            ctx.lineWidth = 2;
            circle(x, y, r + born * 110);
            ctx.stroke();
          }
        }
        // a bulb that has just stopped working lets its glow go rather than dropping it
        if (s === 'idle' && st.work > 0) glow(x, y, r * 3.6, T.status.working, .45 * st.work * bright);
        if (s === 'working') {
          const b = still ? 0 : Math.sin(m.clocks.breath * 1.7 + st.phase);
          glow(x, y, r * (3.6 + b * .5), hue, (.45 + b * .16) * bright);
        } else if (s === 'waiting') {
          disc = r * .86;
          glow(x, y, r * 3.6, hue, .36 * back);
        } else if (s === 'done') {
          const c = still ? 1 : clamp(since / .7);
          disc = lerp(r * .8, r * .68, c);
          glow(x, y, lerp(r * 3.6, r * 2, c * c), hue, (lerp(.85, .3, c) + afterglow * .22) * back);
        } else if (s === 'failed') {
          const flash = since < .12 || (since > .22 && since < .36);
          disc = r * .86;
          glow(x, y, r * (flash ? 7 : 3), hue, flash ? 1 : .3 * back);
        }
        if (node.hot) glow(x, y, r * 5, hue, .7 * node.hot);
        const tool = time - st.toolAt;                  // behind the node, so its core keeps its colour
        if (tool < .35) glow(x, y, r * 4.5, T.iceHot, 1 - tool / .35);
        endpoint(node, x, y, disc, s === 'idle' ? .85 * Math.min(1, bright) : .97 * back);
      }

      // the root's own state: a node's end in the middle of the brain, which itself stays ice
      ctx.globalCompositeOperation = 'source-over';
      const ringX = L.bs * 1.1, ringY = L.bs * .9, ringMid = BY + L.bs * .04;
      const arc = (from, to) => { ctx.beginPath(); ctx.ellipse(BX, ringMid, ringX, ringY, 0, from, to); ctx.stroke(); };
      const own = root && root.status;                  // its real state, whatever its agents are doing
      const rootDisc = 17 * L.bulk;
      if (root) {
        ctx.globalCompositeOperation = 'lighter';
        glow(BX, BY, rootDisc * 3.4, tint(T.iceHot, warm), .5 * life * m.glow);
        endpoint(root, BX, BY, rootDisc, .97);
      }
      if (own === 'waiting') {
        ctx.globalAlpha = still || m.atRest ? .9 : .65 + .3 * Math.sin(time * TAU / 2.8);
        ctx.strokeStyle = ctx.fillStyle = T.status.waiting;
        ctx.lineWidth = 4;
        arc(-.4 * Math.PI, 1.4 * Math.PI);
        for (const side of [-1, 1]) ctx.fillRect(BX + side * 11 - 6, ringMid - ringY - 18, 12, 36);
      } else if (own === 'failed') {
        ctx.globalAlpha = .8;
        ctx.strokeStyle = T.status.failed;
        ctx.lineWidth = 4;
        for (let i = 0; i < 5; i++) arc(i * TAU / 5, i * TAU / 5 + .8);
      }

      // labels: the busiest nodes choose first; one that would overlap another is left out
      const taken = [], fs = Math.max((nodes.length > 24 ? 19 : 22) * L.bulk, 9 / k);
      // While somebody is waited for, the host writes the words and the clock just below the core, which
      // is its own: the point the style is magnified about.
      const tall = safe.h / k, coreAt = tall * .505;
      const clockAt = m.state === 'waiting'
        && { left: BX - tall * .17, right: BX + tall * .17, top: coreAt + tall * .015 / mag, bottom: coreAt + tall * .21 };
      const text = (str, x, y, px, color, alpha, spacing = 0) => {
        if (!str) return true;                          // names are off: draw nothing
        ctx.font = `600 ${px}px system-ui, "Segoe UI", sans-serif`;
        ctx.letterSpacing = `${spacing}px`;
        const half = ctx.measureText(str).width / 2;
        const bound = L.reach * fx + 55, cx = clamp(x, BX - bound + half, BX + bound - half);
        if (clockAt && cx + half > clockAt.left && cx - half < clockAt.right && y + px * .6 > clockAt.top && y - px * .6 < clockAt.bottom) return false;
        if (taken.some((t) => Math.abs(t.x - cx) < t.half + half + 6 && Math.abs(t.y - y) < px)) return false;
        taken.push({ x: cx, y, half });
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = T.bg;
        ctx.lineWidth = px * .28;
        ctx.strokeText(str, cx, y);
        ctx.fillStyle = color;
        ctx.fillText(str, cx, y);
        return true;
      };
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const short = (s) => (s.length > 20 ? s.slice(0, 19) + '…' : s);
      if (root) {
        const y = rootStatus === 'waiting' || rootStatus === 'failed' ? ringMid - ringY - 40 : BY - L.bs * .75 - 34;
        text(short(root.label), BX, y, fs * 1.1, T.text, .85, 3);
        const age = time - rs.toolAt;
        if (age < 1.6) text(rs.tool.toUpperCase(), BX, root.label ? y - fs * 1.4 : y, fs * .85, T.irisHi, clamp((1.6 - age) / .4), 2);
      }
      if (root) taken.push({ x: BX, y: BY, half: rootDisc * 1.6 });
      for (const node of nodes) if (node.depth && node.s.brain.g >= 1) taken.push({ x: node.s.brain.x, y: node.s.brain.y, half: 14 });
      const rank = { waiting: 0, failed: 1, working: 2, idle: 3, done: 4 };
      const order = nodes.filter((n) => n.depth && n.s.brain.g >= 1).sort((a, b) => rank[a.status] - rank[b.status]);
      for (const node of order) {                       // tool labels first: they are brief
        const st = node.s.brain, age = time - st.toolAt;
        if (age < 1.6) text(st.tool.toUpperCase(), st.x + st.ox, st.y + st.oy - bulbRadius(node) - 22, fs * .82, T.irisHi, clamp((1.6 - age) / .4), 2);
      }
      for (const node of order) {
        const st = node.s.brain, x = st.x + st.ox, y = st.y + st.oy, s = st.status;
        const color = s === 'waiting' || s === 'failed' ? mix(T.status[s], T.text, .25) : T.text;
        const alpha = s === 'done' || s === 'idle' ? .55 : .9;
        const appear = clamp((time - st.growAt - GROW) / .3), drop = bulbRadius(node) + 20;
        const side = Math.sin(st.angle) < -.1 ? -1 : 1;  // keep the label off the incoming fibre
        if (!text(short(node.label), x, y + side * drop, fs, color, alpha * appear)) text(short(node.label), x, y - side * drop, fs, color, alpha * appear);
      }

      ctx.restore();
    }

    return { frame, reset() { gen++; flashes = []; drops = []; pulses = []; endAt = null; read = mood(); lifeNow = undefined; rocked = 0; } };
  }

  Show.register({ id: 'brain', name: 'Brain with dendrites', create });
})();

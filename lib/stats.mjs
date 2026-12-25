// The two feeds behind the wait clock (SCHEMA.md 9.3): the day's figure, and the receipt behind a figure.
// Both are worked out from what the reducer keeps (state.waits, state.openWaits, state.downs), never from
// the log, and nothing here changes the state.

/** Whether Codex waits are counted. A decision made with each release, not a setting. */
export const CODEX_WAITS = false;

const ITEMS = 500; // a receipt lists no more than the latest of these

// ---- spans: { from, to } ----

/** The stretches that the spans cover together, in order; spans that overlap or touch become one. */
export function merge(spans) {
  const out = [];
  for (const { from, to } of [...spans].sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && from <= last.to) last.to = Math.max(last.to, to);
    else out.push({ from, to });
  }
  return out;
}

/** The summed length of spans; of merged spans, the length of their union. */
export const length = spans => spans.reduce((sum, s) => sum + (s.to - s.from), 0);

/** For spans ordered by their start: how much each one adds to what those before it already cover. */
export function counted(spans) {
  let reach = -Infinity; // up to where the earlier spans reach, from the current start on
  return spans.map(({ from, to }) => {
    const added = Math.max(0, to - Math.max(from, reach));
    reach = Math.max(reach, to);
    return added;
  });
}

// ---- one scope ----

// The server's local midnight. The sample is a day of its own, from its first event.
const dayStart = (state, now, sample) => (sample && state.firstTs !== null ? state.firstTs : new Date(now).setHours(0, 0, 0, 0));

// The waits and the unrecorded stretches of [from, to], both cut to it. `ids` limits the waits to those nodes;
// a downtime is everyone's.
function read(state, { from, to, ids }, now, codexWaits) {
  const waits = []; // { wait, from, to }: from and to are the part inside the scope
  const take = (wait, end) => {
    if ((wait.app === 'codex' && !codexWaits) || (ids && !ids.has(wait.id))) return;
    const a = Math.max(wait.from, from);
    const b = Math.min(end, to);
    // one that only touches an edge has no part in the scope; one that just began has, without a length yet
    if (b > a || (b === a && wait.from >= from)) waits.push({ wait, from: a, to: b });
  };
  for (const wait of state.waits) take(wait, wait.to);
  for (const [id, stay] of state.openWaits) take({ id, ...stay, to: null, end: null, cut: false }, now);
  waits.sort((a, b) => a.wait.from - b.wait.from);

  const downs = [];
  const unrecorded = (start, end, why) => {
    const a = Math.max(start, from);
    const b = Math.min(end, to);
    if (b > a) downs.push({ from: a, to: b, why });
  };
  unrecorded(from, state.firstTs ?? to, 'before');
  for (const down of state.downs) unrecorded(down.from, down.to, down.why);
  return { waits, downs };
}

// The figures of a scope. Only a scope that reaches "now" can have a wait that is still running up its figure.
function figures({ waits, downs }, to, now) {
  const covered = merge(waits);
  const off = merge(downs);
  const open = to >= now && waits.some(w => w.wait.to === null);
  return {
    wait: {
      ms: length(covered),
      count: waits.length,
      longestMs: waits.reduce((most, w) => Math.max(most, w.to - w.from), 0),
      open,
      openSince: open ? covered.at(-1).from : null,
    },
    // beforeMs: the part from before the log's first event, when the dashboard had not yet run
    down: { ms: length(off), count: off.length, beforeMs: length(downs.filter(d => d.why === 'before')) },
  };
}

// ---- the feeds ----

export function periodStats(state, { now = Date.now(), sample = false, codexWaits = CODEX_WAITS } = {}) {
  const span = { from: dayStart(state, now, sample), to: now };
  return { now, sample, today: { ...span, ...figures(read(state, span, now, codexWaits), now, now) } };
}

// Which time and which nodes a receipt is about, and where its names come from. Null for an unknown id.
function scopeOf(state, scope, id, now, sample) {
  const live = nodeId => state.nodes.get(nodeId);
  if (scope === 'today') return { from: dayStart(state, now, sample), to: now, ids: null, nodeOf: live };
  if (scope === 'run') {
    const run = state.runs.get(id);
    if (!run) return null;
    return {
      from: run.startedAt, to: run.endedAt ?? now,
      ids: new Set(run.final ? run.final.keys() : [run.root, ...run.members]),
      nodeOf: nodeId => run.final?.get(nodeId) ?? state.nodes.get(nodeId), // a closed run: as it ended
    };
  }
  const top = scope === 'root' ? state.nodes.get(id) : undefined;
  if (!top) return null;
  const children = new Map();
  for (const n of state.nodes.values()) {
    if (!children.has(n.parent)) children.set(n.parent, []);
    children.get(n.parent).push(n.id);
  }
  const ids = [top.id];
  for (let i = 0; i < ids.length; i++) ids.push(...(children.get(ids[i]) ?? []));
  return { from: top.startedAt, to: now, ids: new Set(ids), nodeOf: live };
}

function waitItem(state, nodeOf, { wait, from, to }, added) {
  const node = nodeOf(wait.id) ?? state.gone.get(wait.id);
  let root = node;
  while (nodeOf(root?.parent)) root = nodeOf(root.parent);
  const open = wait.to === null;
  return {
    type: 'wait', node: wait.id, name: node?.name ?? '', ...(root !== node && { root: root.name }),
    app: wait.app, kind: node?.kind ?? 'session',
    from, to: open ? null : to, ms: to - from, counted: added, open, cut: wait.cut,
    start: wait.start, end: wait.end,
  };
}

export function waitList(state, { scope = 'today', id, now = Date.now(), sample = false, codexWaits = CODEX_WAITS } = {}) {
  const of = scopeOf(state, scope, id, now, sample);
  if (!of) return null;
  const { from, to, nodeOf } = of;
  const found = read(state, of, now, codexWaits);
  const added = counted(found.waits);
  const list = [
    ...found.waits.map((w, i) => ({ from: w.from, item: () => waitItem(state, nodeOf, w, added[i]) })),
    ...found.downs.map(d => ({ from: d.from, item: () => ({ type: 'down', from: d.from, to: d.to, ms: d.to - d.from, why: d.why }) })),
  ].sort((a, b) => a.from - b.from);
  return {
    now, sample, scope, from, to,
    ...figures(found, to, now),
    items: list.slice(-ITEMS).map(entry => entry.item()), // the figures above are of everything, listed or not
    truncated: list.length > ITEMS,
  };
}

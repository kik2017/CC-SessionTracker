// The two feeds behind the wait clock (SCHEMA.md 9.3). PLACEHOLDER: fixed made-up figures in the final
// shape, so the page and the Show tab can be built before the real ones exist.

/** Whether Codex waits are counted when CCDASH_CODEX_WAITS does not say. */
export const CODEX_WAITS = false;

const made = now => {
  const a = now - 3_600_000;
  const waits = [
    { node: 's:00000000-0000-4000-8000-000000000001', name: 'Example task', app: 'claude', kind: 'session', from: a, to: a + 60_000, counted: 60_000, tool: 'Bash' },
    { node: 'a:a0000000000000001', name: 'Example subagent', root: 'Example task', app: 'claude', kind: 'subagent', from: a + 40_000, to: a + 100_000, counted: 40_000, tool: 'Edit' },
    { node: 's:00000000-0000-4000-8000-000000000001', name: 'Example task', app: 'claude', kind: 'session', from: now - 75_000, to: null, counted: 75_000, tool: 'Bash' },
  ];
  return waits.map(w => ({
    type: 'wait', ...w, ms: (w.to ?? now) - w.from, open: w.to === null, cut: false,
    start: { ev: 'PermissionRequest', tool: w.tool, text: `${w.tool}: example` },
    end: w.to === null ? null : { ev: 'PostToolUse', tool: w.tool, text: `${w.tool}: example` },
    tool: undefined,
  }));
};
const sums = (items, now) => {
  const waits = items.filter(i => i.type === 'wait');
  const open = waits.find(w => w.open);
  return {
    ms: waits.reduce((t, w) => t + w.counted, 0), count: waits.length,
    longestMs: Math.max(0, ...waits.map(w => w.ms)), open: !!open, openSince: open?.from ?? null,
  };
};

export function periodStats(state, { now = Date.now(), sample = false } = {}) {
  const from = new Date(now).setHours(0, 0, 0, 0);
  return { now, sample, placeholder: true, today: { from, to: now, wait: sums(made(now), now), down: { ms: 0, count: 0 } } };
}

export function waitList(state, { scope = 'today', now = Date.now(), sample = false } = {}) {
  const items = made(now);
  const down = { type: 'down', from: now - 1_800_000, to: now - 1_200_000, ms: 600_000, why: 'stopped' };
  const all = [...items.slice(0, 2), down, items[2]];
  return {
    now, sample, placeholder: true, scope, from: scope === 'today' ? new Date(now).setHours(0, 0, 0, 0) : now - 3_700_000, to: now,
    wait: sums(items, now), down: { ms: down.ms, count: 1 }, items: all, truncated: false,
  };
}

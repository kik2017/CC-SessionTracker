// The stats feed (SCHEMA.md 9.3). PLACEHOLDER: fixed made-up figures in the final shape, so the page parts
// can be built before the real one exists.
export function periodStats(state, { now = Date.now(), sample = false } = {}) {
  const period = (from, k) => ({
    from, to: now, sessions: 3 * k, agents: 11 * k, apps: { claude: 2 * k, codex: k },
    tokens: { total: 1_840_000 * k, estimated: true }, tools: 212 * k,
    wait: { ms: 2_820_000 * k, count: 3 * k, longestMs: 1_260_000, open: true },
    down: { ms: k > 1 ? 7_800_000 : 0, count: k > 1 ? 2 : 0 },
  });
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  return { now, sample, placeholder: true, today: period(midnight, 1), week: period(midnight - 6 * 86_400_000, 4) };
}

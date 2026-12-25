// Reads Codex session files (SCHEMA.md 7.3). Placeholder: the real reader replaces this file.
export function createCodexSource({ state, emit, env = process.env, now = Date.now, log = console } = {}) {
  let on = false;
  return {
    start() {}, stop() {}, async scanNow(sid) {},
    enabled: () => on, setEnabled(value) { on = !!value; },
    status: () => ({ home: '', found: false, enabled: on, threads: 0, lastEventAt: null }),
  };
}

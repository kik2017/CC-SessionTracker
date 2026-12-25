// The first run and Setup (SCHEMA.md section 8, "First run"): one surface with five screens, in front
// of the ordinary page. It shows what /api/setup says and writes only when a button that says so is
// clicked. Text is always set as text, never as HTML.
'use strict';
(() => {

const page = window.CCDash?.page;
if (!page) return;

const TOOLS = {
  claude: { name: 'Claude Code', surfaces: ['cli', 'desktop', 'vscode', 'jetbrains'], install: 'https://code.claude.com/docs/en/setup' },
  codex: { name: 'Codex', surfaces: ['cli', 'desktop', 'vscode', 'exec'], install: 'https://developers.openai.com/codex/quickstart' },
};
const POLL_MS = 2000;

let info = null;          // the last good reply of /api/setup
let screen = 'welcome';   // welcome | found | claude | codex | ready
let cameFrom = '';        // the screen "Back" returns to
let busy = '';            // the action under way, '' when none
let notice = null;        // { bad, text }: what the last action did, shown on the current screen
let lastSaved = null;     // the server's answer to the last Connect, for the Ready screen
let previews = {};        // tool -> { file, exists, backup, text } | { error: why, or '' }
let before = {};          // tool -> its lastEventAt just before it was connected here
let alertSeen = false;    // a Codex session has been seen waiting, so its approval alerts do arrive
let timer = 0, built = '';

/* ---------- small helpers ---------- */

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key.startsWith('on')) node[key] = value;
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(9).filter(c => c !== null && c !== undefined && c !== false));
  return node;
}
// `key` names a control, so that focus finds it again when the screen is rebuilt
const button = (label, onclick, props = {}) => el('button', { type: 'button', 'data-key': label, onclick, ...props }, label);
const mark = tool => el('span', { class: 'mark ' + tool, 'aria-hidden': 'true' });
const tick = () => el('span', { class: 'ob-tick', 'aria-hidden': 'true' }, '✓');
const present = tool => info[tool].found || info[tool].hooks !== 'missing' || !!info[tool].reading;
const isOn = tool => (tool === 'claude' ? info.claude.hooks !== 'missing' : !!info.codex.reading);
const alertsOn = () => info.codex.hooks !== 'missing' && !info.codex.missing?.includes('PermissionRequest');
const heard = tool => info[tool].lastEventAt != null && info[tool].lastEventAt !== before[tool];
function ago(ts) {
  const minutes = Math.floor((Date.now() - ts) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  return minutes < 2880 ? `${Math.floor(minutes / 60)} h ago` : `${Math.floor(minutes / 1440)} days ago`;
}

/* ---------- talking to the server ---------- */

async function refresh() {
  const reply = await page.loadSetup();
  if (reply) info = reply;
  alertSeen ||= !CCDash.sample && page.nodes.some(n => n.app === 'codex' && n.status === 'waiting');
  return reply;
}

async function post(path, body, again = true) {
  let reply;
  try {
    reply = await fetch(CCDash.api(path), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CCDash-Token': info.token },
      body: JSON.stringify(body),
    });
  } catch { return { ok: false, silent: true }; }
  // The token is new each time the server starts. A refused request changed nothing, so it is safe to
  // ask once more with the token of the server that is running now.
  if (reply.status === 403 && again) {
    const old = info.token;
    if (await refresh() && info.token !== old) return post(path, body, false);
  }
  const data = await reply.json().catch(() => ({}));
  if (reply.ok && data.ok !== false) return { ...data, ok: true };
  return { ok: false, refused: reply.status === 403, reason: String(data.error || data.note || '') };
}

const standing = () => JSON.stringify(['claude', 'codex'].map(t => [info[t].hooks, info[t].missing, !!info[t].reading, info[t].interrupt]));

// Runs one write. Says what happened, and claims "nothing was changed" only when that is known.
async function act(name, path, body, done) {
  if (busy) return;
  busy = name;
  notice = null;
  sync();
  const was = standing();
  const reply = await post(path, body);
  const reached = await refresh();
  busy = '';
  previews = {};
  if (reply.ok) done(reply);
  else {
    const same = reached && standing() === was;
    const what = reply.silent ? 'The dashboard did not answer.'
      : reply.refused ? 'The dashboard refused the request. Reload this page and try again.'
      : `That did not work${reply.reason ? ': ' + reply.reason.replace(/\.?$/, '.') : '.'}`;
    notice = { bad: true, text: `${what} ${same ? 'Nothing was changed.'
      : reached ? 'Your settings did change; this page shows how they are now.'
      : 'We could not check whether anything was changed. See that the dashboard is still running, then try again.'}` };
  }
  sync();
}

function connectClaude() {
  const last = info.claude.lastEventAt;
  act('connect', '/api/setup/hooks', { tool: 'claude', action: 'install' }, reply => {
    before.claude = last;
    lastSaved = reply;
    go('ready');
    notice = warning(reply);
  });
}
// The installer's "Note: …" says that something in the file still stops the hooks from running.
function warning(reply) {
  const at = String(reply.note ?? '').indexOf('Note:');
  return at < 0 ? null : { bad: true, text: reply.note.slice(at) };
}
const disconnectClaude = () => act('disconnect', '/api/setup/hooks', { tool: 'claude', action: 'remove' }, reply => {
  lastSaved = null;
  notice = { text: ['Claude Code is disconnected.', reply.note, reply.backup && `Backup saved: ${reply.backup}`].filter(Boolean).join(' ') };
});
function trackCodex(on) {
  const last = info.codex.lastEventAt;
  act(on ? 'track' : 'untrack', '/api/setup/config', { codex: on }, () => {
    if (on) before.codex = last;
    // the server can be told by its environment to keep Codex on or off, whatever is chosen here
    if (!!info.codex.reading !== on) notice = { bad: true, text: `Tracking is still ${on ? 'off' : 'on'}. The CCDASH_CODEX setting this dashboard was started with decides it.` };
    else notice = { text: on ? '' : 'Codex is no longer tracked.' };
  });
}
const codexAlerts = on => act(on ? 'alerts' : 'noalerts', '/api/setup/hooks', { tool: 'codex', action: on ? 'install' : 'remove' }, reply => {
  notice = { text: [on ? '' : 'Approval alerts are off.', on ? '' : reply.note, reply.backup && `Backup saved: ${reply.backup}`].filter(Boolean).join(' ') };
  notice = warning(reply) ?? notice;
});

// Both Esc buttons install again: the installer adds its hook when every Claude Code in recent use is new
// enough for it, and takes it out when one is not (SCHEMA.md 9.5). Its note says which happened.
const setEsc = on => act(on ? 'escon' : 'escoff', '/api/setup/hooks', { tool: 'claude', action: 'install' }, reply => {
  const done = (info.claude.interrupt === 'on') === on;
  notice = {
    bad: !done || !!warning(reply),
    text: [reply.note || (done ? '' : `Esc detection is still ${on ? 'off' : 'on'}.`), reply.backup && `Backup saved: ${reply.backup}`].filter(Boolean).join(' '),
  };
});

/* ---------- pieces of a screen ---------- */

const heading = text => el('h2', { id: 'obTitle', tabindex: '-1' }, text);
const actions = (...buttons) => el('div', { class: 'ob-actions' }, buttons);
// While a write is under way its button says so and does nothing; it stays focusable, so focus is not lost.
const doing = (name, label, working, onclick, props = {}) =>
  button(busy === name ? working : label, busy ? undefined : onclick, { ...props, 'data-key': name, 'aria-disabled': busy ? 'true' : undefined });
const noticeLine = () => (notice?.text ? el('p', { class: notice.bad ? 'ob-notice bad' : 'ob-notice' }, notice.text) : null);
const state = (on, text) => el('span', { class: on ? 'ob-state on' : 'ob-state' }, on ? tick() : el('span', { class: 'ob-ring', 'aria-hidden': 'true' }), ' ', text);

function changes(tool) {
  const p = previews[tool];
  let body;
  if (!p) body = el('p', {}, 'Loading…');
  else if (p.error !== undefined) body = el('p', {}, `We could not work it out${p.error ? ': ' + p.error.replace(/\.?$/, '.') : '.'} Close this and open it again to retry.`);
  else {
    body = [
      el('dl', {},
        el('dt', {}, 'File'), el('dd', {}, p.file),
        el('dt', {}, 'Backup'), el('dd', {}, !p.exists ? 'Not needed: this file does not exist yet, so we create it.' : typeof p.backup === 'string' && p.backup ? p.backup : 'Saved beside the file before it is changed.')),
      el('pre', { tabindex: '0', 'aria-label': 'The exact text' }, p.text),
    ];
  }
  return el('details', {
    'data-key': 'changes-' + tool,
    ontoggle: e => { if (e.target.open && (!previews[tool] || previews[tool].error !== undefined)) loadPreview(tool); },
  }, el('summary', { 'data-key': 'see-' + tool }, 'See exactly what changes'), body);
}
async function loadPreview(tool) {
  try {
    const reply = await fetch(CCDash.api('/api/setup/preview?tool=' + tool), { cache: 'no-store' });
    const data = await reply.json();
    previews[tool] = reply.ok ? data : { error: String(data.error ?? '') };
  } catch { previews[tool] = { error: '' }; }
  sync();
}

function dayOf(ts) {
  const date = new Date(ts), year = date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year });
}

// The connection check (SCHEMA.md 9.4): what has really arrived. A server that does not say gets no line.
function received(tool) {
  const s = info[tool], heard = s.heard;
  if (!heard) return [];
  const line = text => el('p', {}, text);
  if (tool === 'claude') {
    // before it is connected nothing can arrive, so there is nothing to wait for
    if (!heard.hook) return isOn(tool) ? [line('No event received yet. Start a session or send a message in Claude Code.')] : [];
    return [line(`Events received: last one ${ago(heard.hook.last)} · first on ${dayOf(heard.hook.first)}`)];
  }
  // once a hook event has been heard it is told, whatever the settings file says now
  const alerts = alertsOn() || !!heard.hook;
  return [
    (s.reading || heard.files) && line(heard.files ? `Session files: last read ${ago(heard.files.last)}` : 'Session files: nothing read yet'),
    alerts && line(heard.hook ? `Approval alerts: last hook event ${ago(heard.hook.last)}`
      : 'Approval alerts: no hook event received yet. Choose Trust in Codex, then start a session.'),
    alerts && line(heard.ask ? `Last permission request seen ${ago(heard.ask.last)}` : 'No permission request seen yet.'),
  ].filter(Boolean);
}

// the first Claude Code that sends a hook for Esc; versions are compared part by part, as numbers
const ESC_SINCE = [2, 1, 335];
function tooOld(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false;   // no version, no warning
  const parts = version.split('.').map(Number);
  const at = ESC_SINCE.findIndex((part, i) => parts[i] !== part);
  return at >= 0 && parts[at] < ESC_SINCE[at];
}

// Whether pressing Esc in Claude Code is noticed (SCHEMA.md 9.5). Only said once Claude Code is connected.
function escLines() {
  const { interrupt, version, hooks } = info.claude;
  if (hooks === 'missing') return [];
  // a hook installed for a newer version stays in the file when an older one is used again
  const outlived = interrupt === 'on' && tooOld(version);
  const text = outlived ? `Esc detection: on. An older Claude Code (${version}) was used here recently, and it shows a warning at the start of each session because of this setting.` : {
    on: 'Esc detection: on',
    off: 'Esc detection: off',
    old: `Esc detection needs Claude Code 2.1.335 or later.${version ? ` This computer has ${version}.` : ''}`,
    unknown: 'Esc detection is off: the Claude Code version could not be read yet. It is read from recent sessions.',
  }[interrupt];
  if (!text) return [];
  const control = (name, label, working, on) =>
    doing(name, label, working, () => setEsc(on), { 'aria-label': `${busy === name ? working.replace('…', '') : label} Esc detection` });
  return [
    el('p', { class: 'ob-esc' }, el('span', {}, text),
      interrupt === 'off' && control('escon', 'Turn on', 'Turning on…', true),
      outlived && control('escoff', 'Turn off', 'Turning off…', false)),
    el('p', { class: 'ob-small' }, 'Without it, a session you interrupt with Esc stays on “Working” until its next event.'),
  ];
}

function card(tool) {
  const s = info[tool], t = TOOLS[tool], on = isOn(tool);
  if (!present(tool)) {
    return el('section', { class: 'ob-card', 'aria-label': t.name },
      el('div', { class: 'ob-cardhead' }, mark(tool), el('h3', {}, t.name), state(false, 'Not found')),
      el('p', {}, `We didn't find ${t.name} on this computer.`),
      installLink(tool));
  }
  const partial = tool === 'claude' && s.hooks === 'partial';
  const seen = new Set(s.surfaces);
  const names = [...new Set([...t.surfaces, ...seen])].filter(x => !['plugin', 'sdk'].includes(x) || seen.has(x));
  const line = !on ? null
    : s.lastEventAt != null ? `Last activity ${ago(s.lastEventAt)}`
    : 'Waiting for first activity';
  return el('section', { class: 'ob-card', 'aria-label': t.name },
    el('div', { class: 'ob-cardhead' }, mark(tool), el('h3', {}, t.name),
      state(on && !partial, !on ? 'Not connected' : partial ? 'Partly connected' : 'Connected')),
    el('p', { class: 'ob-path' }, s.folder),
    el('ul', { class: 'ob-surfaces', 'aria-label': 'Where it runs' }, names.map(x => {
      const label = page.surfaces[x] ?? x;
      return el('li', { class: seen.has(x) ? 'seen' : undefined }, label, seen.has(x) && el('span', { class: 'ob-sr' }, ', activity seen'));
    })),
    partial && el('p', {}, `This version listens for more. Not set up yet: ${s.missing.join(', ')}.`),
    // the connection check says more than the one line, and takes its place
    s.heard ? received(tool) : line && el('p', {}, line),
    tool === 'codex' && on && !(s.heard && alertsOn()) && el('p', {}, `Approval alerts ${alertsOn() ? 'added' : 'off'}`),
    tool === 'claude' && escLines(),
    button(!on ? `Connect ${t.name}` : partial ? 'Finish connecting' : `Manage ${t.name}`, () => go(tool, 'found')));
}
const installLink = tool => el('a', { href: TOOLS[tool].install, target: '_blank', rel: 'noopener noreferrer', 'data-key': 'install-' + tool }, `Install ${TOOLS[tool].name}`);

/* ---------- the five screens ---------- */

// A small tree of our two marks. Decoration only.
function art() {
  const box = el('div', { class: 'ob-art', 'aria-hidden': 'true' });
  // a constant, holding no data
  box.innerHTML = `<svg viewBox="0 0 420 146" fill="none">
    <g class="lines"><path d="M210 30V62H92v34M210 62h118v34M210 62v34M92 96"/></g>
    <g class="flow"><path d="M210 30V62H92v34"/><path d="M210 30V62h118v34"/><path d="M210 30v66"/></g>
    <circle class="c" cx="210" cy="26" r="13"/><circle class="c" cx="92" cy="104" r="9"/><rect class="x" x="201" y="95" width="18" height="18" rx="3"/><circle class="c" cx="328" cy="104" r="9"/>
    <circle class="wait" cx="328" cy="104" r="15"/>
    <g class="says"><text x="92" y="139">Claude</text><text x="210" y="139">Codex</text><text x="328" y="139">Needs input</text></g></svg>`;
  return box;
}

const SCREENS = {
  welcome: () => [
    art(),
    heading('See which AI session needs you'),
    el('p', { class: 'ob-lead ob-centre' }, 'Follow Claude Code and Codex sessions on this computer. Spot agents waiting for input, even several levels deep.'),
    el('p', { class: 'ob-small ob-centre' }, 'Your session data stays on this computer.'),
    el('div', { class: 'ob-even' },
      el('div', {}, button('Explore a sample run', exploreSample, { class: 'big', 'aria-describedby': 'obSample' }),
        el('p', { id: 'obSample', class: 'ob-small' }, 'Try it without changing anything.')),
      el('div', {}, button('Connect my tools', () => go('found', 'welcome'), { class: 'big', 'aria-describedby': 'obConnect' }),
        el('p', { id: 'obConnect', class: 'ob-small' }, 'Review the settings change before applying it.'))),
  ],

  found: () => {
    const there = ['claude', 'codex'].filter(present), missing = ['claude', 'codex'].filter(t => !present(t));
    if (!there.length) {
      return [
        heading('We didn\'t find Claude Code or Codex on this computer.'),
        el('p', { class: 'ob-lead' }, 'You can look around with a sample run first, or install one of them and check again.'),
        actions(button('Explore a sample run', exploreSample, { class: 'primary' }), doing('check', 'Check again', 'Checking…', checkAgain)),
        noticeLine(),
        el('p', { class: 'ob-links' }, installLink('claude'), installLink('codex')),
      ];
    }
    return [
      heading('What we found'),
      el('p', { class: 'ob-lead' }, there.length > 1 ? 'Connect either one, or both.' : 'Connect it to see its sessions here.'),
      el('div', { class: there.length > 1 ? 'ob-cards two' : 'ob-cards' }, there.map(card)),
      missing.length ? el('details', { 'data-key': 'others' }, el('summary', { 'data-key': 'others-summary' }, 'Other supported tools'), missing.map(card)) : null,
      noticeLine(),
      actions(button('Open dashboard', openDashboard)),
    ];
  },

  claude: () => {
    const { hooks, missing } = info.claude, on = hooks === 'installed';
    return [
      heading(on ? 'Claude Code is connected' : 'Connect Claude Code'),
      el('p', { class: 'ob-lead' }, on ? 'Claude Code tells this dashboard what\'s happening through a small setting.'
        : 'We\'ll add a small setting so Claude Code can tell this dashboard what\'s happening. We\'ll save a backup first.'),
      hooks === 'partial' && el('p', {}, `Part of it is there already. Still missing: ${missing.join(', ')}.`),
      on && el('p', {}, state(info.claude.lastEventAt != null, info.claude.lastEventAt != null ? `Last activity ${ago(info.claude.lastEventAt)}` : 'Waiting for first activity')),
      !on && changes('claude'),
      hooks !== 'missing' && el('p', { class: 'ob-small' }, 'Disconnect takes out only what this dashboard added. We\'ll save a backup first.'),
      noticeLine(),
      actions(
        on ? button('Done', back, { class: 'primary' }) : doing('connect', 'Back up and connect', 'Connecting…', connectClaude, { class: 'primary' }),
        hooks !== 'missing' && doing('disconnect', 'Disconnect', 'Disconnecting…', disconnectClaude),
        !on && button('Cancel', back)),
    ];
  },

  codex: () => {
    const on = !!info.codex.reading, alerts = alertsOn();
    return [
      heading(on ? 'Codex is connected' : 'Connect Codex'),
      el('section', { class: 'ob-part' },
        on ? el('p', {}, state(true, 'Activity tracking on')) : el('p', { class: 'ob-lead' }, 'We\'ll read Codex\'s own session files on this computer. Nothing is changed.'),
        on ? doing('untrack', 'Stop tracking', 'Stopping…', () => trackCodex(false))
          : actions(doing('track', 'Start tracking Codex', 'Starting…', () => trackCodex(true), { class: 'primary' }), button('Cancel', back))),
      (on || alerts) && el('section', { class: 'ob-part' },
        alerts ? [
          el('h3', {}, 'Approval alerts'),
          el('p', {}, state(alertSeen, alertSeen ? 'First alert received' : 'Settings saved · Waiting for first alert')),
          !alertSeen && el('p', { class: 'ob-do' }, el('strong', {}, 'Choose Trust in Codex'), el('br'), 'In the terminal: ', el('code', {}, '/hooks'), '. In the app: Settings > Hooks. Codex asks this once.'),
          doing('noalerts', 'Turn off approval alerts', 'Turning off…', () => codexAlerts(false)),
        ] : [
          el('h3', {}, 'Want approval alerts too?'),
          el('p', {}, 'Codex already shares activity through local files. Enable alerts to see when it needs your permission.'),
          el('p', { class: 'ob-small' }, 'This adds a small setting to Codex. If its file exists, we\'ll save a backup first.'),
          changes('codex'),
          doing('alerts', 'Enable approval alerts', 'Enabling…', () => codexAlerts(true)),
        ]),
      el('details', { 'data-key': 'tracked' }, el('summary', { 'data-key': 'tracked-summary' }, 'What\'s tracked'),
        el('ul', {},
          el('li', {}, 'Sessions, their agents, tool calls and token use, from Codex in the terminal, the app and VS Code on this computer.'),
          el('li', {}, 'A tool call appears when it starts, its result when it finishes. The row says “Last used” because Codex\'s files do not say what is running at this moment.'),
          el('li', {}, 'Waiting for your permission shows only with approval alerts on.'),
          el('li', {}, 'Cloud tasks are not visible.'))),
      noticeLine(),
      on && actions(button('Continue', () => go('ready'), { class: 'primary' })),
    ];
  },

  ready: () => {
    const on = ['claude', 'codex'].filter(isOn), other = ['claude', 'codex'].find(t => !isOn(t) && present(t));
    const names = on.map(t => TOOLS[t].name).join(' or ');
    const all = on.length && on.every(heard);
    return [
      heading(all ? 'You\'re all set' : 'Ready for your first session'),
      el('p', { class: 'ob-lead' }, all ? 'New sessions will show up on the Live tab by themselves.'
        : `Start a session or send a message in ${names || 'Claude Code'}. We'll confirm when we hear from it.`),
      el('ul', { class: 'ob-lines' },
        on.map(t => el('li', {}, mark(t), el('span', { class: 'ob-who' }, TOOLS[t].name),
          heard(t) ? el('span', { class: 'ob-ok' }, 'First activity received ', tick()) : 'Settings saved · Waiting for first activity')),
        info.codex.hooks !== 'missing' && el('li', {}, mark('codex'), el('span', { class: 'ob-who' }, 'Codex alerts'),
          alertSeen ? el('span', { class: 'ob-ok' }, 'First alert received ', tick()) : 'Choose Trust in Codex · Waiting for first alert')),
      noticeLine(),
      lastSaved?.backup && el('p', { class: 'ob-small ob-saved' }, `Backup saved: ${lastSaved.backup}`),
      actions(button('Open dashboard', openDashboard, { class: 'primary' }), other && button(`Connect ${TOOLS[other].name} too`, () => go(other, 'ready'))),
    ];
  },

  // /api/setup did not answer
  lost: () => [
    heading('Setup can\'t load right now'),
    el('p', { class: 'ob-lead' }, 'The dashboard did not answer. Nothing was changed.'),
    actions(doing('check', 'Try again', 'Trying…', checkAgain, { class: 'primary' }), button('Close', () => dialog.close())),
  ],
};

/* ---------- the surface ---------- */

const CSS = `
#onboarding { width: min(680px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); padding: 0; overflow: auto; color: var(--text); background: var(--panel); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 24px 80px #000a; font-size: 14px; line-height: 1.5; }
#onboarding::backdrop { background: rgb(10 11 14 / .78); }
#onboarding .ob-top { position: sticky; top: 0; z-index: 1; display: flex; justify-content: space-between; min-height: 46px; padding: 10px 12px 0; background: var(--panel); }
#onboarding .ob-top button { height: 32px; border-color: transparent; background: none; color: var(--muted); }
#onboarding .ob-top button:hover { background: var(--sel); color: var(--text); }
#onboarding .ob-body { padding: 4px 36px 32px; }
#onboarding h2 { margin: 0 0 8px; font-size: 24px; line-height: 1.25; font-weight: 650; text-wrap: balance; outline: none; }
#onboarding h3 { margin: 0; font-size: 15px; font-weight: 650; }
#onboarding p { margin: 0 0 12px; overflow-wrap: anywhere; }
#onboarding .ob-lead.ob-centre { margin-bottom: 8px; }
#onboarding .ob-lead { margin-bottom: 20px; font-size: 15px; color: var(--muted); max-width: 60ch; text-wrap: pretty; }
#onboarding .ob-art ~ h2 { text-align: center; }
#onboarding .ob-centre { max-width: none; text-align: center; }
#onboarding .ob-small, #onboarding .ob-path { font-size: 12.5px; color: var(--muted); }
#onboarding .ob-path { font-family: Consolas, ui-monospace, monospace; }
#onboarding :focus-visible:not(h2) { outline: 2px solid var(--blue); outline-offset: 2px; }
#onboarding .ob-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 20px; }
#onboarding .ob-body button { padding: 7px 14px; border-radius: 7px; background: var(--hover); }
#onboarding .ob-body button:hover { background: var(--sel); }
#onboarding .ob-body button.primary { background: var(--ice); border-color: var(--ice); color: #10131a; font-weight: 600; }
#onboarding .ob-body button.primary:hover { background: var(--text); border-color: var(--text); }
#onboarding .ob-body button[aria-disabled] { opacity: .65; cursor: default; }
#onboarding .ob-even { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 24px; text-align: center; }
#onboarding .ob-even p { margin: 7px 0 0; }
#onboarding .ob-body button.big { width: 100%; padding: 16px; font-size: 15px; font-weight: 600; border-color: #57606d; }
#onboarding .ob-body button.big:hover { border-color: var(--text); }
#onboarding .ob-art { margin: 6px 0 20px; }
#onboarding .ob-art svg { display: block; width: min(420px, 100%); height: auto; margin: 0 auto; }
#onboarding .ob-art path { stroke-linejoin: round; }
#onboarding .ob-art text { fill: var(--muted); font-size: 13.5px; text-anchor: middle; }
#onboarding .ob-art .lines path { stroke: var(--guide); stroke-width: 1.5; }
#onboarding .ob-art .flow path { stroke: var(--text); stroke-width: 2; stroke-linecap: round; stroke-dasharray: 10 260; stroke-dashoffset: 10; animation: ob-flow 4.2s linear infinite; }
#onboarding .ob-art .flow path:nth-child(2) { animation-delay: 1.4s; }
#onboarding .ob-art .flow path:nth-child(3) { animation-delay: 2.8s; }
#onboarding .ob-art .c { fill: var(--copper); }
#onboarding .ob-art .x { fill: var(--ice); }
#onboarding .ob-art .wait { stroke: var(--amber); stroke-width: 2; }
@keyframes ob-flow { 45%, 100% { stroke-dashoffset: -240; } }
#onboarding .ob-cards { display: grid; gap: 12px; }
#onboarding .ob-cards.two { grid-template-columns: 1fr 1fr; }
#onboarding .ob-card { display: flex; flex-direction: column; align-items: flex-start; padding: 16px; background: var(--bg); border: 1px solid var(--line); border-radius: 9px; }
#onboarding .ob-card p { margin-bottom: 8px; }
#onboarding .ob-card > button { margin-top: auto; }
#onboarding .ob-esc { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; }
#onboarding .ob-card .ob-esc button { padding: 2px 10px; }
#onboarding .ob-cardhead { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 9px; width: 100%; margin-bottom: 8px; }
#onboarding .ob-cardhead .ob-state { margin-left: auto; font-size: 12.5px; }
#onboarding .ob-state { color: var(--muted); }
#onboarding .ob-state.on, #onboarding .ob-ok { color: var(--text); }
#onboarding .ob-tick { color: var(--ob-done); font-weight: 700; }
#onboarding .ob-ring { display: inline-block; width: 9px; height: 9px; border: 1.5px solid currentColor; border-radius: 50%; }
#onboarding .ob-surfaces { display: flex; flex-wrap: wrap; gap: 5px; margin: 0 0 12px; padding: 0; list-style: none; }
#onboarding .ob-surfaces li { padding: 0 8px; border: 1px solid var(--line); border-radius: 9px; font-size: 12px; color: var(--muted); }
#onboarding .ob-surfaces li.seen { color: var(--text); border-color: #6b7480; }
#onboarding details { margin: 14px 0; }
#onboarding details .ob-card { margin-top: 10px; }
#onboarding summary { width: fit-content; cursor: pointer; border-radius: 3px; }
#onboarding details ul { margin: 8px 0 0; padding-left: 20px; }
#onboarding dl { grid-template-columns: 60px minmax(0, 1fr); font-size: 12.5px; }
#onboarding dd { overflow-wrap: anywhere; }
#onboarding pre { max-height: 230px; margin: 10px 0 0; padding: 12px; overflow: auto; background: var(--bg); border: 1px solid var(--line); border-radius: 7px; font: 12px/1.5 Consolas, ui-monospace, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
#onboarding .ob-part { padding: 14px 0 18px; border-bottom: 1px solid var(--line); }
#onboarding .ob-part h3 { margin-bottom: 6px; }
#onboarding .ob-part .ob-actions { margin-top: 0; }
#onboarding .ob-do { padding: 10px 14px; background: var(--bg); border-radius: 7px; }
#onboarding code { padding: 0 5px; background: var(--hover); border-radius: 4px; font: 13px Consolas, ui-monospace, monospace; }
#onboarding .ob-notice { margin: 16px 0 0; padding: 10px 14px; background: var(--bg); border: 1px solid var(--line); border-radius: 7px; }
#onboarding .ob-notice.bad { border-color: var(--red); }
#onboarding .ob-links { display: flex; flex-wrap: wrap; gap: 6px 20px; margin: 22px 0 0; }
#onboarding a { color: var(--blue); text-underline-offset: 3px; }
#onboarding .ob-lines { margin: 0 0 16px; padding: 0; list-style: none; border-top: 1px solid var(--line); }
#onboarding .ob-lines li { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px; padding: 11px 0; border-bottom: 1px solid var(--line); color: var(--muted); }
#onboarding .ob-who { min-width: 104px; color: var(--text); font-weight: 600; }
#onboarding .ob-saved { margin-top: 12px; }
#onboarding .credit { margin: 0 36px; padding: 12px 0 16px; border-top: 1px solid var(--line); }
#onboarding .credit a { color: inherit; }
/* at the top: below the last line it made every screen one pixel too tall, and so gave it a scrollbar */
.ob-sr { position: absolute; top: 0; left: 0; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (max-width: 600px) {
  #onboarding { width: 100vw; max-width: 100vw; height: 100dvh; max-height: 100dvh; border: 0; border-radius: 0; }
  #onboarding .ob-body { padding: 4px 20px 28px; }
  #onboarding .credit { margin: 0 20px; }
  #onboarding .ob-even, #onboarding .ob-cards.two { grid-template-columns: 1fr; }
}
`;

const body = el('div', { class: 'ob-body' });
const credit = document.getElementById('credit').cloneNode(true);   // the page's own line, once more
credit.removeAttribute('id');
credit.hidden = false;
const spoken = el('p', { class: 'ob-sr', role: 'status' });
const backButton = button('‹ Back', () => back());
const dialog = el('dialog', { id: 'onboarding', 'aria-labelledby': 'obTitle' },
  el('div', { class: 'ob-top' }, el('span', {}, backButton), button('✕ Close', () => dialog.close())),
  body, credit, spoken);

function build() {
  const root = el('div', {}, SCREENS[info ? screen : 'lost']());
  return [root, root.innerHTML];
}

// Rebuilds the screen when anything on it changed, keeping focus, scroll and what was unfolded.
function sync(fresh) {
  if (!dialog.open) return;
  const [root, html] = build();
  if (!fresh && html === built) return;
  built = html;
  const key = body.contains(document.activeElement) ? document.activeElement.dataset.key : undefined;
  const unfolded = fresh ? [] : [...body.querySelectorAll('details[open]')].map(d => d.dataset.key);
  const lostFocus = body.contains(document.activeElement);
  const scroll = dialog.scrollTop;
  body.replaceChildren(root);
  for (const d of body.querySelectorAll('details')) if (unfolded.includes(d.dataset.key)) d.open = true;
  backButton.hidden = !cameFrom || !info;
  if (fresh) dialog.scrollTop = 0; else dialog.scrollTop = scroll;
  const target = key && [...body.querySelectorAll('[data-key]')].find(e => e.dataset.key === key);
  if (!fresh && target) target.focus({ preventScroll: true });
  else if (fresh || lostFocus) body.querySelector('h2').focus({ preventScroll: true });
  // one line for a screen reader; the heading is read by itself when it takes focus
  const say = notice?.text || [...body.querySelectorAll('.ob-lines li')].map(li => li.textContent.replace('✓', '')).join('. ');
  if (spoken.textContent !== say) spoken.textContent = say;
}

function go(next, from = '') {
  screen = next;
  cameFrom = from;
  notice = null;
  sync(true);
}
function back() { go(cameFrom || 'found', cameFrom === 'found' || !cameFrom ? 'welcome' : ''); }

async function checkAgain() {
  busy = 'check';
  notice = null;
  sync();
  const [reply] = await Promise.all([refresh(), new Promise(done => setTimeout(done, 400))]);   // long enough to be seen
  busy = '';
  if (reply && !['claude', 'codex'].some(present)) notice = { text: 'Still nothing found. Checked just now.' };
  if (!reply) info = null;
  sync();
}

function exploreSample() {
  dialog.close();
  page.enterSample();
  document.getElementById('tourInvite')?.focus();
}
function openDashboard() {
  dialog.close();
  CCDash.setSample(false);
  page.setView('live');
}

function show(first, from = '') {
  screen = first;
  cameFrom = from;
  notice = null;
  busy = '';
  previews = {};
  if (!dialog.open) dialog.showModal();
  sync(true);
  clearInterval(timer);
  timer = setInterval(async () => { if (info && !busy && !document.hidden) { await refresh(); if (!busy) sync(); } }, POLL_MS);
}

dialog.addEventListener('keydown', e => {
  if (e.key === 'Escape') e.stopPropagation();   // closes this surface (the browser does that), not the drawer behind it
  if (e.key !== 'Tab') return;
  const stops = [...dialog.querySelectorAll('button, a[href], summary, pre[tabindex]')].filter(x => x.getClientRects().length);
  const edge = e.shiftKey ? stops[0] : stops.at(-1);
  const at = document.activeElement;
  if (at === edge || !dialog.contains(at) || (e.shiftKey && at.tagName === 'H2')) {
    if (at.tagName === 'H2' && stops.indexOf(edge) !== 0) return;
    e.preventDefault();
    (e.shiftKey ? stops.at(-1) : stops[0]).focus();
  }
});
dialog.addEventListener('close', async () => {
  clearInterval(timer);
  if (!info || info.onboarded) return;
  info.onboarded = true;
  const reply = await post('/api/setup/config', { onboarded: true });
  if (!reply.ok) console.warn('Setup: could not note that the welcome was seen; it will show again next time.');
});

document.head.append(el('style', {}, CSS));
if (window.ShowTheme) dialog.style.setProperty('--ob-done', ShowTheme.status.done);
document.body.append(dialog);

/** Opens Setup on one of its screens: 'found' (the default), 'claude' or 'codex'. */
CCDash.openSetup = async (first = 'found') => {
  info = null;
  // a server that does not answer must not leave the click without any effect
  await Promise.race([refresh(), new Promise(done => setTimeout(done, 1500))]);
  show(first, first === 'found' ? 'welcome' : 'found');
};

refresh().then(reply => { if (reply?.firstRun && !dialog.open) show('welcome'); });

})();

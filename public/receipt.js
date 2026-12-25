// The receipt (SCHEMA.md 9.11): the waits behind a figure, with the downtimes among them, in one dialog
// over the page. The wait timer on Live opens it, and so does the Show tab. Text is always set as text,
// never as HTML. With `names: false` no name and no summary reaches the dialog at all.
'use strict';
(() => {

const REFRESH_MS = 5000;
const EMPTY = 'No waits to show.', FAILED = 'Could not load the waits.';
const APPS = { claude: 'Claude Code', codex: 'OpenAI Codex' };
// what an event is called when its text may not be shown, or when it has none
const KINDS = {
  PermissionRequest: 'Permission request', Notification: 'Notification', PreToolUse: 'Tool started', PostToolUse: 'Tool finished',
  PostToolUseFailure: 'Tool failed', PermissionDenied: 'Permission denied', UserPromptSubmit: 'Prompt sent', TurnStart: 'Turn started',
  Stop: 'Turn ended', StopFailure: 'Turn failed', Interrupt: 'Interrupted', SessionStart: 'Session started', SessionEnd: 'Session ended',
  SubagentStart: 'Agent started', SubagentStop: 'Agent finished',
  ToolStart: 'Tool began to run', Down: 'Not recorded',   // a cut wait's "Down" has words of its own below
};
const DOWNS = { stopped: 'Dashboard not running', asleep: 'Computer asleep', before: 'Before the dashboard\'s first record' };
const CUTS = { stopped: 'the dashboard stopped', asleep: 'the computer slept' };

let shown = null;      // { which, names, label } while the dialog is open
let opener = null;     // what gets the focus back
let asked = 0;         // counts the questions, so that only the newest answer is shown
let timer = 0;
let waiting = false;   // the last answer had a wait still open

const el = (tag, className, ...content) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...content.filter(Boolean));
  return node;
};

/* ---------- words ---------- */

// Whole seconds, rounded down. A row's counted part is rounded down by itself and the foot adds those up, so
// that the rows a reader adds give exactly the foot, and no figure is above what was counted.
const seconds = ms => Math.max(0, Math.floor(ms / 1000));
// a length in the receipt (9.11): seconds are shown below an hour
function written(s) {
  if (s < 60) return `${s} s`;
  return s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor(s / 60) % 60} min`;
}

const time = ts => new Date(ts).toLocaleTimeString('en-GB');
const day = ts => new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const isToday = ts => new Date(ts).toDateString() === new Date().toDateString();

// Local times with seconds; the date as well when a time is not today's. `to` is null while still open.
function between(from, to) {
  const open = to === null || to === undefined;
  const dated = !isToday(from) || (!open && !isToday(to));
  const first = dated ? `${day(from)} ${time(from)}` : time(from);
  const last = open ? 'still waiting' : dated && day(to) !== day(from) ? `${day(to)} ${time(to)}` : time(to);
  return `${first} → ${last}`;
}

// an MCP tool's name holds the name of a server someone set up, which can say what the work is
const toolName = tool => (tool.startsWith('mcp__') ? 'MCP' : tool);

function eventText(event, names) {
  if (names && event.text) return event.text;
  const kind = Object.hasOwn(KINDS, event.ev) ? KINDS[event.ev] : 'Event';
  return event.tool ? `${kind} · ${toolName(event.tool)}` : kind;
}

function labelFor(item) {
  if (shown.names) return item.name || 'Unnamed';
  let text = '';
  try { text = shown.label?.(item.node) ?? ''; } catch (err) { console.error('receipt label:', err); }
  return String(text) || (item.kind === 'session' ? 'Session' : 'Agent');
}

/* ---------- rows ---------- */

const lengthOf = (item, now) => item.ms ?? (item.to ?? now) - item.from;
const countedOf = (item, now) => item.counted ?? lengthOf(item, now);

function waitRow(item, now) {
  const app = item.app === 'codex' ? 'codex' : 'claude';
  const mark = el('span', `mark ${app}`);
  mark.title = APPS[app];
  mark.setAttribute('role', 'img');
  mark.setAttribute('aria-label', APPS[app]);
  const open = item.open || item.to === null;
  const ms = lengthOf(item, now);

  const line = (word, text) => el('div', 'rc-event', el('span', 'rc-word', `${word}: `), text);
  let ended = null;
  if (item.cut) {
    const why = CUTS[item.end?.why];
    ended = line('Ended', `${why ? why + ' · ' : ''}not counted after this`);
  } else if (!open && item.end) ended = line('Ended', eventText(item.end, shown.names));

  // the difference of the two written figures, so that length less overlap is the counted part
  const twice = seconds(ms) - seconds(countedOf(item, now));
  const overlap = twice > 0 ? el('div', 'rc-overlap', `${written(twice)} of this overlaps an earlier wait and is counted once`) : null;

  return el('li', open ? 'rc-wait open' : 'rc-wait',
    el('div', 'rc-line', el('span', 'rc-times', between(item.from, open ? null : item.to)), el('span', 'rc-length', written(seconds(ms)))),
    el('div', 'rc-node', mark, el('span', 'rc-name', labelFor(item)),
      shown.names && item.root ? el('span', 'rc-root', `· in ${item.root}`) : null),
    item.start ? line('Began', eventText(item.start, shown.names)) : null,
    ended,
    overlap);
}

function downRow(item, now) {
  return el('li', 'rc-down',
    el('div', 'rc-line', el('strong', '', DOWNS[item.why] ?? 'Not recorded'), el('span', 'rc-length', written(seconds(lengthOf(item, now))))),
    el('div', 'rc-times', between(item.from, item.to)));
}

/* ---------- the dialog ---------- */

const CSS = `
#receipt { width: min(640px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); padding: 0; color: var(--text); background: var(--panel); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 24px 80px #000a; overflow: hidden; font-variant-numeric: tabular-nums; }
#receipt[open] { display: flex; flex-direction: column; }
#receipt::backdrop { background: rgb(10 11 14 / .78); }
#receipt .rc-head { display: flex; gap: 12px; align-items: flex-start; padding: 14px 16px 12px; border-bottom: 1px solid var(--line); }
#receipt .rc-head > div { flex: 1; min-width: 0; }
#receipt h2 { margin: 0; font-size: 17px; line-height: 1.3; }
#receipt .rc-figure { margin: 2px 0 0; color: var(--muted); }
#receipt .rc-close { flex: none; }
#receipt .rc-list { flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; overflow-wrap: anywhere; }
#receipt .rc-list:focus-visible { outline-offset: -3px; }
#receipt ol { margin: 0; padding: 0; list-style: none; }
#receipt li { padding: 10px 16px; border-bottom: 1px solid var(--line); }
#receipt li:last-child { border-bottom: 0; }
#receipt .rc-line { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 2px 12px; }
#receipt .rc-times { color: var(--muted); }
#receipt .rc-length { margin-left: auto; font-weight: 650; }
#receipt .rc-node { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 7px; margin: 3px 0; }
#receipt .rc-node .mark { align-self: center; }
#receipt .rc-name { font-weight: 600; min-width: 0; }
#receipt .rc-root, #receipt .rc-word, #receipt .rc-overlap { color: var(--muted); }
#receipt .rc-event, #receipt .rc-overlap { font-size: 12px; }
#receipt .rc-overlap { margin-top: 3px; font-style: italic; }
#receipt li.open { background: #3a3120; box-shadow: inset 3px 0 var(--amber); --muted: #b9bec6; }
#receipt li.open .rc-times { color: var(--amber); font-weight: 600; }
/* a stretch nobody recorded is not a wait: set apart, in a dashed frame */
#receipt li.rc-down { margin: 8px 12px; padding: 8px 12px; background: var(--bg); border: 1px dashed var(--guide); border-radius: 7px; color: var(--muted); }
#receipt li.rc-down strong { font-weight: 600; }
#receipt .rc-none { margin: 0; padding: 18px 16px; color: var(--muted); }
#receipt .rc-foot { padding: 10px 16px 12px; border-top: 1px solid var(--line); text-align: right; font-weight: 650; }
#receipt .rc-foot small { display: block; font-size: 12px; font-weight: 400; color: var(--muted); }
@media (max-width: 600px) {
  #receipt { width: 100vw; max-width: 100vw; height: 100dvh; max-height: 100dvh; border: 0; border-radius: 0; }
  #receipt .rc-head { padding: 12px 12px 10px; }
  #receipt li { padding: 9px 12px; }
  #receipt li.rc-down { margin: 8px; }
}
`;

const title = el('h2');
title.id = 'receiptTitle';
const figure = el('p', 'rc-figure');
const closeButton = el('button', 'rc-close', el('span', '', '✕'), ' Close');
closeButton.type = 'button';
closeButton.firstChild.setAttribute('aria-hidden', 'true');
closeButton.onclick = () => close();
const list = el('div', 'rc-list');
list.tabIndex = 0;   // so that the keyboard can scroll it
list.setAttribute('role', 'region');
list.setAttribute('aria-label', 'Waits and downtimes');
const foot = el('div', 'rc-foot');
const dialog = el('dialog', '', el('div', 'rc-head', el('div', '', title, figure), closeButton), list, foot);
dialog.id = 'receipt';
dialog.setAttribute('aria-labelledby', title.id);
const style = el('style', '', CSS);
document.head.append(style);
document.body.append(dialog);

const scopeWords = data => (data?.sample || CCDash.sample ? 'in this sample'
  : shown.which.run !== undefined ? 'in this run' : shown.which.root !== undefined ? 'in this session' : 'today');

let drawn = '';   // what the list and the foot were last drawn from

// `data` is the feed's answer, null while loading or with a `problem`
function render(data, problem = '') {
  title.textContent = `Waited for you ${scopeWords(data)}`;
  const items = Array.isArray(data?.items) ? data.items.filter(i => i && typeof i.from === 'number') : [];
  const waits = items.filter(i => i.type === 'wait');
  const count = data?.wait?.count ?? waits.length;
  const now = data?.now ?? Date.now();
  // the rows' counted parts added up; only a list that was cut short has to take the feed's own total
  const counted = data?.truncated && data.wait?.ms !== undefined ? seconds(data.wait.ms)
    : waits.reduce((sum, w) => sum + seconds(countedOf(w, now)), 0);
  figure.textContent = !data || !count ? ''
    : [written(counted), data.wait?.longestMs !== undefined ? CCDash.waitCount(count, written(seconds(data.wait.longestMs))) : ''].filter(Boolean).join(' · ');
  figure.hidden = !figure.textContent;

  const message = problem || (data ? (waits.length ? '' : EMPTY) : 'Loading…');
  const rows = items.map(item => (item.type === 'wait' ? waitRow(item, now) : item.type === 'down' ? downRow(item, now) : null)).filter(Boolean);
  const note = data?.truncated ? 'Only the latest 500 entries are listed; the figure is for all of them.' : '';
  const body = el('div', '', message ? el('p', 'rc-none', message) : null, rows.length ? el('ol', '', ...rows) : null);
  const total = waits.length ? `Counted: ${written(counted)}` : '';

  const key = body.innerHTML + '\n' + total + note;
  if (key === drawn) return;   // nothing changed: the reader's place stays as it is
  drawn = key;
  const scroll = list.scrollTop;
  list.replaceChildren(...body.childNodes);
  list.scrollTop = scroll;
  foot.replaceChildren(total, note ? el('small', '', note) : '');
  foot.hidden = !total;
}

function address({ which }) {
  const query = which.run !== undefined ? 'run=' + encodeURIComponent(which.run)
    : which.root !== undefined ? 'root=' + encodeURIComponent(which.root)
    : 'scope=today';
  return CCDash.api('/api/waits?' + query);
}

async function read() {
  clearTimeout(timer);
  const mine = ++asked;
  let data = null, problem = '';
  try {
    const reply = await fetch(address(shown), { cache: 'no-store' });
    if (reply.status === 404) problem = EMPTY;
    else if (!reply.ok) problem = FAILED;
    else data = await reply.json();
  } catch { problem = FAILED; }
  if (mine !== asked || !shown) return;
  // after a failure, keep asking only if a wait was open when the server was last heard
  if (data) waiting = !!data.wait?.open || !!data.items?.some(i => i?.type === 'wait' && i.open);
  else if (problem === EMPTY) waiting = false;
  render(data, problem);
  if (waiting) timer = setTimeout(read, REFRESH_MS);
}

function open(which, { names = true, label = null } = {}) {
  if (!which) return;
  if (!dialog.open) opener = document.activeElement;
  shown = { which, names: names !== false, label };
  waiting = false;
  drawn = '';
  list.replaceChildren();
  render(null);
  // inside a full screen view only what is in that view can be seen
  const home = document.fullscreenElement ?? document.body;
  if (dialog.parentNode !== home) home.append(dialog);
  if (!dialog.open) dialog.showModal();
  list.scrollTop = 0;
  closeButton.focus();
  read();
}

// Forgets the answer at once, so that nothing of it is left in the page.
function close() {
  if (!shown) return;
  shown = null;
  asked++;
  clearTimeout(timer);
  drawn = '';
  if (dialog.open) dialog.close();
  list.replaceChildren();
  foot.replaceChildren();
  figure.textContent = '';
  if (opener?.isConnected && opener !== document.body) opener.focus();
  opener = null;
}

dialog.addEventListener('keydown', e => {
  // the keys pressed here are this dialog's: not the drawer's Escape, nor the Show tab's arrows
  e.stopPropagation();
  if (e.key === 'Escape') { e.preventDefault(); return close(); }
  if (e.key !== 'Tab') return;
  const stops = [closeButton, list];
  const at = stops.indexOf(document.activeElement);
  e.preventDefault();
  stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
});
// closed by the browser itself, a back gesture for one
dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
// (the event arrives late: by then the dialog may have been opened again)
dialog.addEventListener('close', () => { if (!dialog.open) close(); });
// real and made-up data never stand in the same list
window.CCDash?.onSample(close);

window.Receipt = { open, close };

})();

// The guided tour (SCHEMA.md section 8, "Tour"): five steps over the sample run. It starts only when
// asked, never moves on by itself, and leaves the page in the mode (sample or real) it was found in.
'use strict';
(() => {

const page = window.CCDash?.page;
if (!page) return;
const $ = (sel, root = document) => root.querySelector(sel);

// two sessions of the sample run: Claude's own, and the Codex one it started
const FROM = 'Plumwick offline mode', TO = 'Look for races in the offline queue';
const rowNamed = name => [...document.querySelectorAll('#liveTree .row')].find(row => $('.name', row).textContent === name);
const marked = (app, word) => make('span', { className: 'marked' }, make('span', { className: `mark ${app}` }), word);

// `target` is what the light falls on (`area`: only that part of it; `beside`: where the card goes). `enter` puts the page in the state the step talks about.
const STEPS = [
  {
    title: 'Follow a session across tools', target: '#liveTree',
    text: () => ['Copper circles are ', marked('claude', 'Claude'), '. Ice squares are ', marked('codex', 'Codex'), '. Follow the branch from “', FROM, '” to “', TO, '” to see Claude start Codex.'],
    enter() { page.setView('live'); page.closeDrawer(); $('#expand').click(); scrollTo(0, 0); },
    // the Name column with its tree lines
    area(tree) {
      const name = $('#liveTree .c-name')?.getBoundingClientRect();
      return { left: tree.left, top: tree.top, bottom: tree.bottom, right: name ? name.right : tree.right };
    },
    // to the right of the column, and below the two rows it names
    beside(box, w, h) {
      const x = box.right + GAP, rows = [FROM, TO].map(rowNamed).filter(Boolean).map(row => row.getBoundingClientRect().bottom);
      if (x + w + EDGE > innerWidth) return null;
      const y = Math.max(box.top + 12, ...rows) + GAP;
      return { x, y: y + h + EDGE <= innerHeight ? y : Math.max(EDGE, innerHeight - h - EDGE) };
    },
  },
  {
    title: 'Find who needs you', target: '#banner',
    text: 'Yellow means someone is waiting for your input. Select the alert to find them.',
    enter() { page.setView('live'); page.closeDrawer(); scrollTo(0, 0); },
    // the alert is the one part of the page that works during the tour: using it goes on, and so does Next
    open: () => $('#banner button'),
    leave() { if (page.waiting.length) page.goTo(page.waiting[0]); },
  },
  {
    title: 'See what a session is doing', target: '#drawer',
    text: 'Select any session to inspect its activity, model and token usage.',
    enter() {
      page.setView('live');
      const id = page.waiting[0] ?? page.nodes[0]?.id;
      if (id) page.goTo(id);
    },
  },
  {
    title: 'Review past sessions', target: '#history',
    text: 'Find previous runs and replay how they unfolded.',
    enter() { page.setView('history'); scrollTo(0, 0); },
  },
  {
    title: 'Watch the run in Show', target: '#show',
    text: 'Watch a run come alive, change its style or record a clip.',
    enter() { page.setView('show'); scrollTo(0, 0); },
  },
].filter(step => step.target !== '#show' || window.Show);

const GAP = 14, EDGE = 10, PAD = 4;
let tour = null;   // { at, wasSample, wasView, wasFilter, focus, raf } while it runs

/* ---------- the card and the light ---------- */

const CSS = `
#tourShade { position: fixed; inset: 0; z-index: 40; background: rgb(6 8 12 / .72); }
#tourRing { position: fixed; z-index: 41; border: 2px solid var(--ice); border-radius: 8px; pointer-events: none; }
.tour-moving #tourShade { transition: clip-path .28s ease-out; }
.tour-moving #tourRing { transition: left .28s ease-out, top .28s ease-out, width .28s ease-out, height .28s ease-out; }
#tourCard { position: fixed; z-index: 42; width: min(360px, calc(100vw - 20px)); padding: 18px 20px 16px; background: var(--panel); border: 1px solid #57606d; border-radius: 11px; box-shadow: 0 16px 50px #000b; font-size: 14px; line-height: 1.5; outline: none; }
#tourCard h2 { margin: 0 0 4px; font-size: 17px; }
#tourCard p { margin: 0; }
#tourCard .marked { white-space: nowrap; }
#tourCard .mark { margin-right: 5px; vertical-align: -1px; }
#tourCard .steps { display: flex; align-items: center; gap: 5px; margin-bottom: 10px; color: var(--muted); font-size: 12.5px; }
#tourCard .steps i { width: 16px; height: 3px; border-radius: 2px; background: var(--line); }
#tourCard .steps i.on { background: var(--ice); }
#tourCard .steps span { margin-left: 5px; }
#tourCard .go { display: flex; gap: 8px; margin-top: 16px; }
#tourCard button { padding: 6px 14px; border-radius: 7px; background: var(--hover); }
#tourCard button:hover:not(:disabled) { background: var(--sel); }
#tourCard .skip { margin-right: auto; padding-left: 0; padding-right: 8px; border-color: transparent; background: none; color: var(--muted); }
#tourCard .skip:hover:not(:disabled) { background: none; color: var(--text); text-decoration: underline; }
#tourCard .next { background: var(--ice); border-color: var(--ice); color: #10131a; font-weight: 600; }
#tourCard .next:hover:not(:disabled) { background: var(--text); border-color: var(--text); }
#tourCard :focus-visible { outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .tour-moving #tourShade, .tour-moving #tourRing { transition: none; } }
`;
const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const shade = make('div', { id: 'tourShade' }), ring = make('div', { id: 'tourRing' });
const dots = STEPS.map(() => make('i'));
const count = make('span'), title = make('h2', { id: 'tourTitle' }), text = make('p', { id: 'tourText' });
const skip = make('button', { type: 'button', className: 'skip', textContent: 'Skip', onclick: () => end(false) });
const back = make('button', { type: 'button', className: 'back', textContent: 'Back', onclick: () => to(tour.at - 1) });
const next = make('button', { type: 'button', className: 'next', textContent: 'Next', onclick: forward });
const steps = make('div', { className: 'steps' }, ...dots, count);
// read out as it changes; the buttons stay outside, so that they are not read out each time
const words = make('div', {}, steps, title, text);
words.setAttribute('aria-live', 'polite');
words.setAttribute('aria-atomic', 'true');
const card = make('div', { id: 'tourCard', tabIndex: -1 }, words, make('div', { className: 'go' }, skip, back, next));
card.setAttribute('role', 'dialog');
card.setAttribute('aria-labelledby', 'tourTitle');
card.setAttribute('aria-describedby', 'tourText');
document.head.append(make('style', { textContent: CSS }));

/* Where the target is now, cut to what can be seen of it. Null while it is not on the page. */
function lit() {
  const target = $(STEPS[tour.at].target);
  if (!target?.getClientRects().length) return null;
  const all = target.getBoundingClientRect(), r = STEPS[tour.at].area?.(all) ?? all, bar = $('#top');
  const ceiling = bar.contains(target) ? 0 : bar.getBoundingClientRect().bottom;
  const left = Math.max(PAD, r.left - PAD), right = Math.min(innerWidth - PAD, r.right + PAD);
  const top = Math.max(ceiling + 2, r.top - PAD, PAD), bottom = Math.min(innerHeight - PAD, r.bottom + PAD);
  return right - left > 20 && bottom - top > 10 ? { left, top, right, bottom } : null;
}

/* Beside the target where there is room, else over its lower right corner. */
function place(box) {
  const w = card.offsetWidth, h = card.offsetHeight;
  if (!box) return { x: (innerWidth - w) / 2, y: (innerHeight - h) / 2 };
  const own = STEPS[tour.at].beside?.(box, w, h);
  if (own) return own;
  const x = Math.min(Math.max(EDGE, box.left + 12), innerWidth - w - EDGE);
  const y = Math.min(Math.max(EDGE, box.top + 12), innerHeight - h - EDGE);
  if (box.bottom + GAP + h + EDGE <= innerHeight) return { x, y: box.bottom + GAP };
  if (box.left - GAP - w >= EDGE) return { x: box.left - GAP - w, y };
  if (box.right + GAP + w + EDGE <= innerWidth) return { x: box.right + GAP, y };
  if (box.top - GAP - h >= EDGE) return { x, y: box.top - GAP - h };
  return { x: Math.max(EDGE, box.right - w - 18), y: Math.max(EDGE, box.bottom - h - 18) };
}

// Every frame: rows arrive, the window is resized, the banner grows, and the light must follow.
let drawn = '';
function follow() {
  if (!tour) return;
  tour.raf = requestAnimationFrame(follow);
  const box = lit(), at = place(box);
  const key = JSON.stringify([box, at]);
  if (key === drawn) return;
  drawn = key;
  ring.hidden = !box;
  if (box) {
    const { left: l, top: t, right: r, bottom: b } = box;
    // the shade, with the target cut out of it (what is cut out can also be clicked)
    shade.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${l}px ${t}px, ${l}px ${b}px, ${r}px ${b}px, ${r}px ${t}px, ${l}px ${t}px)`;
    Object.assign(ring.style, { left: l + 'px', top: t + 'px', width: r - l + 'px', height: b - t + 'px' });
  } else shade.style.clipPath = '';
  Object.assign(card.style, { left: Math.round(at.x) + 'px', top: Math.round(at.y) + 'px' });
}

/* ---------- the steps ---------- */

// The page behind is out of reach during the tour, except the alert in the step that asks for it.
function reach(open) {
  for (const el of document.querySelectorAll('#top > *, main, #drawer')) el.inert = !(open && el.id === 'banner');
}

let moving = 0;
function to(at) {
  if (!tour || at < 0 || at >= STEPS.length) return;
  tour.at = at;
  const step = STEPS[at], last = at === STEPS.length - 1;
  document.body.classList.add('tour-moving');
  clearTimeout(moving);
  moving = setTimeout(() => document.body.classList.remove('tour-moving'), 320);
  reach(false);
  step.enter();
  reach(!!step.open);
  dots.forEach((dot, i) => { dot.className = i <= at ? 'on' : ''; });
  count.textContent = `${at + 1} of ${STEPS.length}`;
  title.textContent = step.title;
  text.replaceChildren(...[typeof step.text === 'function' ? step.text() : step.text].flat());
  back.hidden = at === 0;
  next.textContent = last ? 'Done' : 'Next';
  (step.open?.() ?? next).focus({ preventScroll: true });
}
function forward() {
  if (tour.at === STEPS.length - 1) return end(true);
  STEPS[tour.at].leave?.();
  to(tour.at + 1);
}

async function start() {
  if (tour) return;
  const run = tour = { at: 0, wasSample: CCDash.sample, wasView: page.view, wasFilter: page.filter, focus: document.activeElement, raf: 0 };
  drawn = '';
  document.body.append(shade, ring, card);
  page.filter = 'all';
  CCDash.setSample(true);
  // the sample is a request away; a tour of nothing would make no sense
  title.textContent = 'Getting the sample run';
  text.textContent = 'One moment.';
  count.textContent = '';
  page.setView('live');
  reach(false);
  next.disabled = back.hidden = true;
  card.focus();
  follow();
  const until = Date.now() + 5000;
  while (tour === run && !page.nodes.length && Date.now() < until) await new Promise(done => setTimeout(done, 50));
  if (tour !== run) return;
  if (!page.nodes.length) {
    title.textContent = 'The sample run did not load';
    text.textContent = 'The dashboard did not answer. Skip this for now and try again from the ? menu.';
    return;
  }
  next.disabled = false;
  to(0);
}

function end(finished) {
  if (!tour) return;
  const { wasSample, wasView, wasFilter, focus, raf } = tour;
  tour = null;
  cancelAnimationFrame(raf);
  clearTimeout(moving);
  document.body.classList.remove('tour-moving');
  for (const el of [shade, ring, card]) el.remove();
  for (const el of document.querySelectorAll('#top > *, main, #drawer')) el.inert = false;
  page.closeDrawer();
  CCDash.setSample(wasSample);
  page.filter = wasFilter;
  // seen to its end it stays on the Show tab; left early, it goes back to where it was started
  if (!finished) page.setView(wasView === 'snapshot' ? 'history' : wasView);
  (finished && !$('#tabShow').hidden ? $('#tabShow') : focus?.isConnected && focus !== document.body ? focus : $('#helpButton')).focus();
}

$('#banner').addEventListener('click', e => {
  // the alert's own click has already gone to the session
  if (tour && STEPS[tour.at].open && e.target.closest('button')) to(tour.at + 1);
});
// before the page's own keys: Escape here means the tour, not the drawer behind it
addEventListener('keydown', e => {
  if (!tour) return;
  if (e.key === 'Escape') {
    e.stopImmediatePropagation();
    end(tour.at === STEPS.length - 1);
  } else if (e.key === 'Tab') {
    const stops = [STEPS[tour.at].open?.(), skip, back, next].filter(b => b && !b.disabled && !b.hidden);
    const at = stops.indexOf(document.activeElement);
    e.preventDefault();
    stops[(at + (e.shiftKey ? -1 : 1) + stops.length * 2) % stops.length].focus();
  }
}, true);

CCDash.startTour = start;

})();

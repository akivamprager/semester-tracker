import { buildCalendar } from '../calendar.js';
import { recKey, sessionKey } from '../recordings.js';
import { DAY_LABELS, mergeTasks } from '../schedule.js';
import * as store from '../sync.js';
import { buildWidget, widgetFile } from '../widget.js';
import { render } from '../app.js';
import { calendarEnabled } from './settings.js';
import morphdom from '../vendor/morphdom.js';

export const LS_SEMESTER = 'tracker.semester';

// ?tab=tasks etc. — used by the app-icon shortcuts (manifest.webmanifest).
export const TABS = ['today', 'todo', 'schedule', 'tasks', 'courses', 'settings'];
const startTab = new URLSearchParams(location.search).get('tab');

export const state = {
  tab: TABS.includes(startTab) ? startTab : 'today',
  index: null,
  sem: null,
  progress: store.loadLocal(),
  sync: { status: 'idle', msg: '' },
  editing: null, // task id whose edit form is open ('new' for a new task)
  sheetKey: null, // unit whose "all sessions" sheet is open
  panel: null, // 'inbox' when the notification center is open
  expanded: new Set(), // to-do items whose sessions drop-down is open
  taskQuery: '', // tasks search box
  horizon: 'short', // timetable range: 'short' = today + tomorrow, 'week' = 7 days
  owedCount: 0,
};

// ?now=2026-11-20T12:00 overrides the current time (for testing).
const nowParam = new URLSearchParams(location.search).get('now');
export const now = () => (nowParam ? new Date(nowParam) : new Date());

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function dayDiff(d) {
  const today = new Date(now()); today.setHours(0, 0, 0, 0);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  return Math.round((+day - +today) / 86400000);
}

export function fmt(d, withTime = true) {
  const rel = { 0: 'היום', '-1': 'אתמול', 1: 'מחר' }[dayDiff(d)];
  const hm = withTime ? ' ' + d.toTimeString().slice(0, 5) : '';
  return `${rel ? rel + ', ' : ''}יום ${DAY_LABELS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}${hm}`;
}

export function relDays(d) {
  const n = dayDiff(d);
  if (n === 0) return 'היום';
  if (n === 1) return 'מחר';
  if (n > 1) return `בעוד ${n} ימים`;
  return n === -1 ? 'אתמול' : `לפני ${-n} ימים`;
}

// Group codes like "2-01" must stay left-to-right inside Hebrew text.
export const grp = (code) => `<bdi dir="ltr">${esc(code)}</bdi>`;

// Course header: emoji + name + course-number badge, colored by the course.
export const courseTitle = (c) =>
  `<span class="course-name">${c.emoji} <bdi>${esc(c.short)}</bdi> <span class="code-badge">${esc(c.code)}</span></span>`;
export const courseStyle = (c) => `style="--c:${esc(c.color)}"`;

// Session length in academic hours (45 min + break): 45′ → שעה, 1:45 → שעתיים, 2:45 → 3 שעות.
export function durLabel(o) {
  if (!o) return '';
  const h = Math.max(1, Math.round((o.end - o.start) / 60000 / 55));
  return h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : `${h} שעות`;
}
export const durTag = (o) => (o ? ` <span class="dur">⏱ ${durLabel(o)}</span>` : '');

export const roomText = (o) => (o?.room ? ` · 📍 <bdi>${esc(o.room)}</bdi>` : '');

export const statusOf = (key) => state.progress[key]?.s || null;

export function put(key, entry) {
  state.progress[key] = { ...entry, t: Date.now() };
  store.saveLocal(state.progress);
  render();
  scheduleSync();
}

export const setStatus = (key, s) => put(key, { s });

// ---------- tasks ----------
// Built-in tasks come from the semester file; the user can add tasks or override
// built-in ones. Both are stored in the synced progress map:
//   <sem>/taskdata/<id> = { s:'set', d:{course,title,due,note,kind,deleted} }
//   <sem>/task/<id>     = { s:'done' | null }
export const taskDataKey = (id) => `${state.sem.id}/taskdata/${id}`;
export const taskDoneKey = (id) => `${state.sem.id}/task/${id}`;

export const allTasks = (courses) => mergeTasks(state.sem, courses, state.progress, now());

export const byDue = (a, b) => (a.dueDate || Infinity) - (b.dueDate || Infinity);
// Real deadlines (homework, quizzes) before ungraded practice, whose date is only a personal goal.
export const byUrgency = (a, b) => Number(a.kind === 'practice') - Number(b.kind === 'practice') || byDue(a, b);
// Graded work or an exam due today, tomorrow or the day after ("בעוד 2 ימים") — shown bolder.
export const dueSoon = (t) => t.kind !== 'practice' && !t.done && t.dueDate
  && t.dueDate >= now() && dayDiff(t.dueDate) <= 2;

// ---------- sync ----------
let syncTimer = null;
let syncing = false;
let syncAgain = false;

export function scheduleSync(delay = 1500) {
  if (!store.getToken()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(runSync, delay);
}

export async function runSync() {
  if (!store.getToken()) { state.sync = { status: 'off', msg: '' }; renderChip(); return; }
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  // check-offs are already saved on the device; "מסנכרן…" only if the cloud takes a moment
  const busy = setTimeout(() => { state.sync = { status: 'busy', msg: '' }; renderChip(); }, 700);
  try {
    state.progress = await store.sync();
    state.sync = { status: 'ok', msg: '' };
  } catch (e) {
    state.sync = { status: 'err', msg: e.message };
  }
  clearTimeout(busy);
  if (!state.editing) render(); else renderChip();
  if (state.sync.status === 'ok') {
    // calendar + Mac widget: one upload in the background, after the chip already shows ✓
    const widget = buildWidget(state.sem, state.progress, now(), state.index);
    await store.publish({
      calendar: calendarEnabled() ? buildCalendar(state.sem, state.progress) : null,
      widget: { data: widget, content: widgetFile(widget, now()) },
    }).catch((e) => {
      if (!calendarEnabled()) return; // only the widget: not worth an error, the next sync retries
      state.sync = { status: 'err', msg: e.message };
      renderChip();
    });
  }
  syncing = false;
  if (syncAgain) { syncAgain = false; runSync(); }
}

export function renderChip() {
  const chip = document.getElementById('sync-chip');
  const { status } = state.sync;
  chip.className = 'chip ' + ({ ok: 'ok', err: 'err' }[status] || '');
  chip.textContent = !store.getToken()
    ? 'ללא סנכרון'
    : { busy: 'מסנכרן…', ok: 'מסונכרן ✓', err: 'שגיאת סנכרון ⟳' }[status] || 'סנכרן ⟳';
}

// ---------- timetable: which sessions can I go to ----------
export const hm = (d) => d.toTimeString().slice(0, 5);
export const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };

// Wide windows (e.g. the app on a Mac) show to-do and tasks side by side.
const wideQuery = matchMedia('(min-width: 1000px)');
wideQuery.addEventListener('change', () => { if (!state.editing) render(); });
export const isWide = () => wideQuery.matches;
// In two-column mode the tasks tab is merged into the to-do tab.
export const shownTab = () => (isWide() && state.tab === 'tasks' ? 'todo' : state.tab);

// ---------- "all sessions" sheet ----------
// Every session (all comparable groups) that teaches the same unit, in a bottom sheet.
export function findUnit(courses, key) {
  for (const course of courses) {
    for (const type of course.types) {
      const unit = type.units.find((u) => u.key === key);
      if (unit) return { course, type, unit };
    }
  }
  return null;
}

// ---------- Panopto recordings (matched by the GitHub job, see recordings.js) ----------
export const recordingsOf = (code) => state.progress[recKey(state.sem, code)]?.d || null;
export const recIds = (recs, group, o) => (recs && o ? recs[sessionKey(group, o)] || null : null);

export function agoLabel(iso) {
  const min = Math.round((+now() - +new Date(iso)) / 60000);
  if (min < 1) return 'עכשיו';
  if (min < 60) return `לפני ${min} דק׳`;
  const h = Math.round(min / 60);
  if (h < 24) return h === 1 ? 'לפני שעה' : h === 2 ? 'לפני שעתיים' : `לפני ${h} שעות`;
  const d = Math.round(h / 24);
  return d === 1 ? 'אתמול' : `לפני ${d} ימים`;
}

// Escaped text with clickable http(s) links (course emails).
export function linkify(text) {
  return esc(text).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g,
    (u) => `<a href="${u}" target="_blank" rel="noopener">${u.length > 50 ? u.slice(0, 47) + '…' : u}</a>`);
}

// ---------- Moodle .ics import ----------
// Entry points: the Settings button, dropping a file on the window, opening an .ics with
// the installed app (file_handlers, Mac/Chrome) and Android's share menu (share_target).
// Bottom message; with { action: { label, run } } it gets a button (e.g. undo).
let toastTimer;
/** @param {string} msg @param {{ action?: { label: string, run: () => void }, ms?: number }} [opts] */
export function toast(msg, { action, ms = 4000 } = {}) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = msg;
  el.classList.toggle('has-action', !!action);
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = action.label;
    btn.addEventListener('click', () => {
      el.classList.remove('show');
      clearTimeout(toastTimer);
      action.run();
    }, { once: true });
    el.append(btn);
  }
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// Updates `el` to show `html`, changing only what differs (morphdom) instead of rebuilding it:
// scroll position, the field being typed in, open/closed <details> and running animations stay.
// Course cards are matched by course, so when they reorder they move (releaseCardOrder animates it).
export function setHTML(el, html) {
  const next = /** @type {HTMLElement} */ (el.cloneNode(false));
  next.innerHTML = html;
  morphdom(el, next, {
    childrenOnly: true,
    getNodeKey: (n) => n.nodeType === 1 && (n.id || (n.classList.contains('card') && n.dataset.course ? `card:${n.dataset.course}` : undefined)),
    onBeforeElUpdated(from, to) {
      if (from.isEqualNode(to)) return false;
      if (from === document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(from.tagName)) return false;
      if (from instanceof HTMLDetailsElement) to.toggleAttribute('open', from.open); // as the user left it
      return true;
    },
  });
}

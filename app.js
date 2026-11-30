import { PREFS_KEY, badgePrefs } from './badge.js';
import { icsTaskChanges, parseIcs } from './ics.js';
import { READINESS_KEY, backlog } from './insights.js';
import { MAINT_SNOOZE_KEY } from './maintenance.js';
import { PRAYER_LABELS, PRAYER_PREFS_KEY, prayerPrefs } from './prayer.js';
import { DAY_LABELS, HOME_PREFS_KEY, computeUnits, homeDays, mergeTasks } from './schedule.js';
import * as store from './sync.js';
import { LS_SEMESTER, TABS, allTasks, byUrgency, esc, fmt, hm, isWide, now, put, renderChip, runSync, scheduleSync, setStatus, shownTab, state, statusOf, taskDataKey, taskDoneKey, setHTML, toast } from './views/common.js';
import { viewCourses } from './views/courses.js';
import { inboxEntries, inboxHtml, openInbox, updateInboxBadge } from './views/inbox.js';
import { GCAL_SCRIPT_KEY, badgePreview, fillSettingsCards, prayerCard, loadPushConfig, pushOff, pushOn, pushTest, readinessCard, renderPushCard, rerenderSettings, setCalendar, updateAppBadge, viewSettings } from './views/settings.js';
import { applyTaskFilter, resetExamCache, viewTasks } from './views/tasks.js';
import { openSessions, viewSchedule } from './views/timetable.js';
import { renderBrandRing, viewToday } from './views/today.js';
import { closeSheet, openSheet, sheetOpen, requestDownload, sheetHtml, viewTodo } from './views/todo.js';

export function render() {
  if (!state.sem) return;
  const courses = computeUnits(state.sem, now());
  resetExamCache();
  renderBrandRing(courses);
  const wide = isWide();
  document.body.classList.toggle('wide', wide);
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('active', b.dataset.tab === shownTab()));
  document.querySelector('.icon-btn[data-tab-link=settings]')?.classList.toggle('active', state.tab === 'settings');
  const todo = viewTodo(courses, { withSoon: !wide }); // always computed so the badges stay current
  const t0 = now();
  const soon = new Date(t0); soon.setDate(soon.getDate() + 3);
  const urgent = allTasks(courses).filter((t) => t.kind === 'hw' && !t.done && t.dueDate && t.dueDate <= soon).length;
  document.getElementById('task-count').textContent = String(urgent || '');
  updateAppBadge(courses);
  const main = document.getElementById('main');
  const searchFocused = document.activeElement?.id === 'task-search';
  if (shownTab() === 'todo' && wide) {
    setHTML(main, `<div class="columns">
      <div class="col"><h2 class="col-title">שיעורים להשלים</h2>${todo}</div>
      <div class="col"><h2 class="col-title">משימות ${urgent ? `<span class="badge">${urgent}</span>` : ''}</h2>${viewTasks(courses)}</div>
    </div>`);
  } else if (state.tab === 'today') setHTML(main, viewToday(courses));
  else if (state.tab === 'todo') setHTML(main, todo);
  else if (state.tab === 'schedule') setHTML(main, viewSchedule(courses));
  else if (state.tab === 'tasks') setHTML(main, viewTasks(courses));
  else if (state.tab === 'courses') setHTML(main, viewCourses(courses));
  else if (!document.getElementById('sem-select')) { main.innerHTML = viewSettings(); fillSettingsCards(); }
  applyTaskFilter();
  updateInboxBadge();
  if (state.panel === 'inbox' && sheetOpen()) {
    setHTML(document.querySelector('#sheet .sheet-inner'), inboxHtml(inboxEntries()));
  }
  if (state.sheetKey && sheetOpen()) {
    setHTML(document.querySelector('#sheet .sheet-inner'), sheetHtml(courses, state.sheetKey));
  }
  if (searchFocused) {
    const input = /** @type {HTMLInputElement} */ (document.getElementById('task-search'));
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
  }
  renderChip();
}

// ---------- events ----------
function switchTab(tab) {
  const main = document.getElementById('main');
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    if (main.style.viewTransitionName) main.style.viewTransitionName = 'page-new';
    state.tab = tab;
    state.editing = null;
    main.innerHTML = '';
    render();
    window.scrollTo(0, 0);
  };
  // Like swiping between tabs in a native app: the whole page is pushed sideways and the next one
  // follows it in (style.css). The old and new page are separate snapshots, each sliding from where
  // it is on screen — so a scrolled-down page doesn't jump or stretch on the way out.
  const from = TABS.indexOf(shownTab());
  if (tab === state.tab || !document.startViewTransition || document.hidden
    || matchMedia('(prefers-reduced-motion: reduce)').matches) return go();
  const root = document.documentElement;
  root.dataset.nav = TABS.indexOf(tab) > from ? 'forward' : 'back';
  main.style.viewTransitionName = 'page-old';
  const vt = document.startViewTransition(go);
  // If the page isn't drawing frames (backgrounded mid-tap), skip the animation — the tab still switches.
  const stuck = setTimeout(() => { vt.skipTransition(); go(); }, 800);
  vt.ready.catch(() => {}); // a skipped animation isn't an error
  vt.finished.finally(() => { clearTimeout(stuck); delete root.dataset.nav; main.style.viewTransitionName = ''; });
}

document.querySelector('nav').addEventListener('click', (e) => {
  const tab = /** @type {HTMLInputElement} */ (e.target).closest('button')?.dataset.tab;
  if (tab) switchTab(tab);
});

document.body.addEventListener('click', async (e) => {
  const target = /** @type {HTMLInputElement} */ (e.target);
  const tabLink = target.closest('[data-tab-link]');
  if (tabLink) { switchTab(tabLink.dataset.tabLink); return; }
  const dl = target.closest('[data-dl]');
  // click: 1080p · ⌥-click: 540p (smaller file) · ⌥⇧-click: diagnose only (report, no video)
  if (dl) { requestDownload(dl, { low: e.altKey && !e.shiftKey, diagnose: e.altKey && e.shiftKey }); return; }
  const el = /** @type {HTMLInputElement} */ (target.closest('[data-action]'));
  if (!el) return;
  const { action, id } = el.dataset;
  if (action === 'mark') {
    if (el.dataset.s === 'done') markDone([el.dataset.key], el.dataset.label || 'סומן כבוצע');
    else setStatus(el.dataset.key, el.dataset.s || null);
  }
  if (action === 'mark-all') {
    const c = computeUnits(state.sem, now()).find((x) => x.code === el.dataset.course);
    const keys = c.types.flatMap((ty) => ty.units).filter((u) => u.available && !statusOf(u.key)).map((u) => u.key);
    markDone(keys, `${keys.length} שיעורים ב${c.short} סומנו כבוצעו`);
  }
  if (action === 'toggle-task') setStatus(taskDoneKey(id), el.checked ? 'done' : null);
  if (action === 'new-task' || action === 'edit-task') {
    state.editing = action === 'new-task' ? 'new' : id;
    if (state.tab !== 'tasks') { state.tab = 'tasks'; window.scrollTo(0, 0); }
    render();
    document.querySelector('.task-form input[name=title]')?.focus();
  }
  if (action === 'cancel-edit') { state.editing = null; render(); if (reloadPending) reloadWhenSafe(); }
  if (action === 'delete-task') {
    if (!confirm('למחוק את המטלה?')) return;
    state.editing = null;
    put(taskDataKey(id), { s: 'set', d: { deleted: true } });
  }
  if (action === 'sync') runSync();
  if (action === 'cal-on' || action === 'cal-off') {
    el.disabled = true;
    try { await setCalendar(action === 'cal-on'); } catch (err) { toast('שגיאה: ' + err.message); }
    rerenderSettings();
  }
  if (action === 'gcal-script') {
    put(GCAL_SCRIPT_KEY, { s: 'set', d: { enabled: el.dataset.on === '1' } });
    rerenderSettings();
  }
  if (action === 'cal-copy') { await navigator.clipboard.writeText(el.dataset.url); toast('📋 הכתובת הועתקה'); }
  if (action === 'share-day') shareText('אפשרויות', shareDayText(new Date(Number(el.dataset.day))));
  if (action === 'share-tasks') shareText('מטלות', shareTasksText());
  if (action === 'share-guide') {
    const url = new URL('guide.html', location.href).href;
    try {
      if (navigator.share) await navigator.share({ title: 'הסמסטרון', text: 'אפליקציה למעקב אחרי הרצאות, תרגולים והגשות:', url });
      else { await navigator.clipboard.writeText(url); toast('📋 הקישור למדריך הועתק'); }
    } catch (err) { if (err.name !== 'AbortError') toast('לא הצלחתי לשתף'); }
  }
  if (action === 'maint-snooze') {
    const until = new Date(+now() + 7 * 864e5).toISOString();
    put(MAINT_SNOOZE_KEY, { s: 'set', d: { ...(state.progress[MAINT_SNOOZE_KEY]?.d || {}), [el.dataset.id]: until } });
    toast('🔕 נזכיר שוב בעוד שבוע');
  }
  if (action === 'dismiss-welcome') { localStorage.setItem('tracker.welcomed', '1'); render(); }
  if (action === 'horizon') { state.horizon = el.dataset.h; render(); }
  if (action === 'unit-info') openSheet(el.dataset.key);
  if (action === 'toggle-sessions') {
    const k = el.dataset.key;
    if (state.expanded.has(k)) state.expanded.delete(k); else state.expanded.add(k);
    render();
  }
  if (action === 'sheet-close') closeSheet();
  if (action === 'inbox') openInbox();
  if (action === 'inbox-tasks') { closeSheet(); switchTab('tasks'); }
  if (action === 'inbox-clear') {
    const t = Date.now();
    for (const m of inboxEntries()) state.progress[m.key] = { s: 'set', d: { ...state.progress[m.key].d, read: true, hidden: true }, t };
    store.saveLocal(state.progress);
    render();
    scheduleSync();
  }
  if (action === 'sheet-done') {
    closeSheet(); // the sheet is in the top layer — close it so the undo toast is visible
    markDone([el.dataset.key], el.dataset.label || 'סומן כבוצע');
  }
  if (action === 'sheet-undo') setStatus(el.dataset.key, null);
  if (action === 'theme') {
    window.trackerTheme?.set(el.dataset.theme);
    document.querySelectorAll('.theme-pick button').forEach((b) => {
      const on = b.dataset.theme === el.dataset.theme;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
    });
  }
  if (action === 'push-on' || action === 'push-off' || action === 'push-test') {
    el.disabled = true;
    try {
      await { 'push-on': pushOn, 'push-off': pushOff, 'push-test': pushTest }[action]();
    } catch (err) {
      alert('שגיאה: ' + err.message);
    }
    renderPushCard();
  }
  if (action === 'connect') {
    const token = /** @type {HTMLInputElement} */ (document.getElementById('token')).value.trim();
    if (!token) return;
    store.setToken(token);
    rerenderSettings();
    await runSync();
    rerenderSettings();
  }
  if (action === 'disconnect') {
    if (!confirm('לנתק את הסנכרון במכשיר הזה? ההתקדמות נשארת שמורה במכשיר ובענן.')) return;
    store.setToken('');
    state.sync = { status: 'off', msg: '' };
    rerenderSettings();
  }
  if (action === 'export') {
    const blob = new Blob([JSON.stringify(state.progress, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tracker-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  }
  if (action === 'import') document.getElementById('import-file').click();
  if (action === 'import-ics') document.getElementById('ics-file').click();
});

document.body.addEventListener('submit', (e) => {
  const form = /** @type {HTMLFormElement} */ (/** @type {Element} */ (e.target).closest('.task-form'));
  if (!form) return;
  e.preventDefault();
  const f = new FormData(form);
  const text = (name) => String(f.get(name) ?? '').trim();
  const date = f.get('date');
  const time = f.get('time');
  const d = {
    course: f.get('course'),
    title: text('title'),
    kind: f.get('kind'),
    note: text('note'),
    due: date ? (time ? `${date}T${time}` : date) : '',
    url: /^https:\/\//.test(text('url')) ? text('url') : '',
  };
  const id = form.dataset.id === 'new' ? 'u' + Date.now().toString(36) : form.dataset.id;
  state.editing = null;
  put(taskDataKey(id), { s: 'set', d });
  if (reloadPending) reloadWhenSafe();
});

document.body.addEventListener('input', (e) => {
  const target = /** @type {HTMLInputElement} */ (e.target);
  if (target.id !== 'task-search') return;
  state.taskQuery = target.value;
  applyTaskFilter();
});

document.body.addEventListener('change', async (e) => {
  const target = /** @type {HTMLInputElement} */ (e.target);
  if (target.dataset.actionChange === 'readiness') {
    state.progress[READINESS_KEY] = { s: 'set', d: { enabled: target.checked }, t: Date.now() };
    store.saveLocal(state.progress);
    document.getElementById('readiness-card').outerHTML = readinessCard();
    scheduleSync();
    return;
  }
  if (target.classList.contains('home-pref')) {
    const day = Number(target.dataset.day);
    const days = homeDays(state.progress).filter((x) => x !== day);
    if (target.checked) days.push(day);
    state.progress[HOME_PREFS_KEY] = { s: 'set', d: { days: days.sort() }, t: Date.now() };
    store.saveLocal(state.progress);
    document.getElementById('prayer-card').outerHTML = prayerCard(); // home days change the minyan
    scheduleSync();
    return;
  }
  if (target.classList.contains('prayer-pref')) {
    const prefs = { ...prayerPrefs(state.progress) };
    if (target.dataset.pref === 'enabled') prefs.enabled = target.checked;
    else {
      const day = Number(target.dataset.day);
      prefs.skipDays = target.checked ? [...new Set([...prefs.skipDays, day])] : prefs.skipDays.filter((x) => x !== day);
    }
    delete prefs.homeDays; // derived from the home-days setting, not stored here
    state.progress[PRAYER_PREFS_KEY] = { s: 'set', d: prefs, t: Date.now() };
    store.saveLocal(state.progress);
    document.getElementById('prayer-card').outerHTML = prayerCard();
    scheduleSync();
    return;
  }
  if (target.classList.contains('badge-pref')) {
    const prefs = { ...badgePrefs(state.progress) };
    const name = target.dataset.pref;
    prefs[name] = target.type === 'checkbox' ? target.checked : Number(target.value);
    state.progress[PREFS_KEY] = { s: 'set', d: prefs, t: Date.now() };
    store.saveLocal(state.progress);
    const courses = computeUnits(state.sem, now());
    updateAppBadge(courses);
    document.getElementById('badge-preview').innerHTML = badgePreview(courses);
    scheduleSync();
    return;
  }
  if (target.id === 'sem-select') {
    localStorage.setItem(LS_SEMESTER, target.value);
    await loadSemester();
    rerenderSettings();
  }
  if (target.id === 'ics-file' && target.files[0]) {
    await importIcsFile(target.files[0]);
    target.value = '';
  }
  if (target.id === 'import-file' && target.files[0]) {
    try {
      const data = JSON.parse(await target.files[0].text());
      state.progress = store.merge(state.progress, data);
      store.saveLocal(state.progress);
      alert('הגיבוי יובא בהצלחה');
      render();
      scheduleSync(0);
    } catch (err) {
      alert('קובץ לא תקין: ' + err.message);
    }
  }
});

// After ✓ the course cards keep their places for a moment, so you see what you marked; then
// they slide into their new order.
const ORDER_HOLD_MS = 1500;
let orderHold = null;
let holdTimer;
export function heldOrder(a, b) {
  if (!orderHold) return 0;
  const i = orderHold.codes.indexOf(a), j = orderHold.codes.indexOf(b);
  return i < 0 || j < 0 ? 0 : i - j;
}
function holdCardOrder() {
  const codes = [...document.querySelectorAll('.card.course[data-course]')].map((el) => el.dataset.course);
  if (!codes.length) return;
  orderHold = { codes };
  clearTimeout(holdTimer);
  holdTimer = setTimeout(releaseCardOrder, ORDER_HOLD_MS);
}
function releaseCardOrder() {
  if (!orderHold) return;
  if (state.editing || document.activeElement?.id === 'task-search') { holdTimer = setTimeout(releaseCardOrder, 500); return; }
  const cards = () => new Map([...document.querySelectorAll('.card.course[data-course]')].map((el) => [el.dataset.course, el]));
  const before = new Map([...cards()].map(([k, el]) => [k, el.getBoundingClientRect().top]));
  orderHold = null;
  render();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const [k, el] of cards()) {
    const dy = (before.get(k) ?? el.getBoundingClientRect().top) - el.getBoundingClientRect().top;
    if (Math.abs(dy) > 1) el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 450, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
}

// Mark lesson units done, with a few seconds to undo (restores the previous entries).
function markDone(keys, label) {
  holdCardOrder();
  const before = keys.map((k) => [k, state.progress[k]]);
  const owedBefore = backlog(state.sem, computeUnits(state.sem, now()), state.progress);
  const t = Date.now();
  for (const k of keys) state.progress[k] = { s: 'done', t };
  store.saveLocal(state.progress);
  render();
  scheduleSync();
  const courses = computeUnits(state.sem, now());
  const owedAfter = backlog(state.sem, courses, state.progress);
  const cleared = courses.filter((c) => owedBefore.byCourse[c.code]?.count && !owedAfter.byCourse[c.code]?.count);
  if (cleared.length) {
    const msg = owedAfter.total.count ? `🎉 ${cleared.map((c) => `${c.emoji} ${c.short}`).join(', ')} מעודכן!` : '🎉 הכל מעודכן!';
    label = `${label} · ${msg}`;
    celebrate(!owedAfter.total.count);
  }
  navigator.vibrate?.(12);
  toast(`✓ ${label}`, {
    ms: 6000,
    action: {
      label: '↶ בטל',
      run: () => {
        const t2 = Date.now();
        // Undo = a newer entry with the old status, so other devices pick it up too.
        for (const [k, prev] of before) state.progress[k] = { s: prev?.s ?? null, t: t2 };
        store.saveLocal(state.progress);
        holdCardOrder();
        render();
        scheduleSync();
      },
    },
  });
}

// A short burst of confetti (skipped for "reduce motion").
function celebrate(big) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div');
  box.className = 'confetti';
  box.setAttribute('aria-hidden', 'true');
  const colors = ['#1f5fd1', '#fac775', '#16a34a', '#e11d48', '#8b5cf6', '#0d9488'];
  for (let i = 0; i < (big ? 70 : 36); i++) {
    const p = document.createElement('i');
    p.style.setProperty('--x', `${(Math.random() - 0.5) * 2}`);
    p.style.setProperty('--r', `${Math.random() * 720 - 360}deg`);
    p.style.setProperty('--d', `${0.9 + Math.random() * 0.8}s`);
    p.style.background = colors[i % colors.length];
    p.style.left = `${40 + Math.random() * 20}%`;
    box.appendChild(p);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 1900);
}

// ---------- swipe a row sideways to mark it done (touch screens) ----------
const SWIPE_DONE = 90; // px
export let swipe = null;
document.addEventListener('pointerdown', (e) => {
  const target = /** @type {HTMLInputElement} */ (e.target);
  if (e.pointerType !== 'touch') return;
  const el = target.closest('[data-swipe-key]');
  if (!el || target.closest('button, a, input, select, summary, textarea')) return;
  swipe = { el, x: e.clientX, y: e.clientY, dx: 0, active: false };
}, { passive: true });
document.addEventListener('pointermove', (e) => {
  if (!swipe || e.pointerType !== 'touch') return;
  const dx = e.clientX - swipe.x;
  const dy = e.clientY - swipe.y;
  if (!swipe.active) {
    if (Math.abs(dy) > 12) { swipe = null; return; } // scrolling
    if (Math.abs(dx) < 12) return;
    swipe.active = true;
    swipe.el.classList.add('swiping');
  }
  swipe.dx = dx;
  swipe.el.style.setProperty('--dx', `${dx}px`);
  const ready = Math.abs(dx) > SWIPE_DONE;
  if (ready && !swipe.ready) navigator.vibrate?.(8);
  swipe.ready = ready;
  swipe.el.classList.toggle('swipe-ready', ready);
}, { passive: true });
function endSwipe() {
  if (!swipe) return;
  const { el, dx, active } = swipe;
  swipe = null;
  if (!active) return;
  el.classList.remove('swiping', 'swipe-ready');
  if (Math.abs(dx) > SWIPE_DONE) {
    el.style.setProperty('--dx', `${Math.sign(dx) * 110}%`);
    el.classList.add('swiped');
    setTimeout(() => markDone([el.dataset.swipeKey], el.dataset.swipeLabel || ''), 180);
  } else {
    el.style.removeProperty('--dx');
  }
}
document.addEventListener('pointerup', endSwipe);
document.addEventListener('pointercancel', endSwipe);

async function importIcsFile(file) {
  try {
    const events = parseIcs(await file.text());
    if (!events.length) { toast('הקובץ לא נראה כמו ייצוא לוח שנה מהמודל.'); return; }
    const courses = computeUnits(state.sem, now());
    const all = mergeTasks(state.sem, courses, state.progress, now(), { includeHidden: true });
    const changes = icsTaskChanges(state.sem, events, all, { now: now() });
    const t = Date.now();
    let added = 0;
    let removed = 0;
    for (const { id, d } of changes) {
      const key = taskDataKey(id);
      if (d.title) added++;
      if (d.deleted) removed++;
      state.progress[key] = { s: 'set', d: { ...(state.progress[key]?.d || {}), ...d }, t };
    }
    store.saveLocal(state.progress);
    toast(changes.length
      ? `📥 נוספו ${added}, עודכנו ${changes.length - added - removed}${removed ? `, הוסרו ${removed} (נמחקו במודל)` : ''}.`
      : `📥 אין שום דבר חדש (${events.length} אירועים בקובץ).`);
    render();
    scheduleSync(0);
  } catch (err) {
    toast('לא הצלחתי לקרוא את הקובץ: ' + err.message);
  }
}

const isIcs = (f) => f && (/\.ics$/i.test(f.name) || f.type === 'text/calendar');
let dragDepth = 0;
document.addEventListener('dragenter', (e) => {
  if (![...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file')) return;
  dragDepth++;
  document.body.classList.add('dragging');
});
document.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); }
});
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  const file = [...(e.dataTransfer?.files || [])].find(isIcs);
  if (file) importIcsFile(file);
  else if (e.dataTransfer?.files?.length) toast('אפשר לגרור לכאן רק קובץ .ics מהמודל.');
});

// Opened via the OS ("Open with" / double-click) — needs file_handlers in the manifest.
async function handleLaunchedFiles() {
  if (!('launchQueue' in window)) return;
  window.launchQueue.setConsumer(async ({ files }) => {
    for (const handle of files || []) {
      const file = await handle.getFile();
      if (isIcs(file)) await importIcsFile(file);
    }
  });
}

// Shared from another Android app: sw.js stores the file and redirects to ?shared=ics.
async function handleSharedFile() {
  if (new URLSearchParams(location.search).get('shared') !== 'ics' || !('caches' in window)) return;
  history.replaceState(null, '', location.pathname);
  const res = await caches.match('shared-ics');
  if (!res) return;
  await caches.open('tracker-share').then((c) => c.delete('shared-ics'));
  await importIcsFile(new File([await res.blob()], 'shared.ics', { type: 'text/calendar' }));
}

// ---------- keyboard shortcuts ----------
export const SHORTCUTS_HELP = '1–6 מעבר בין לשוניות · N מטלה חדשה · / חיפוש מטלות · S סנכרון · Esc ביטול';
document.addEventListener('keydown', (e) => {
  const target = /** @type {HTMLInputElement} */ (e.target);
  if ((e.key === 'Enter' || e.key === ' ') && target.matches?.('.slot.tappable')) {
    e.preventDefault();
    openSheet(target.dataset.key);
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const typing = target.closest?.('input, textarea, select, [contenteditable]');
  if (e.key === 'Escape') {
    if (typing && target.id === 'task-search') { state.taskQuery = ''; target.value = ''; applyTaskFilter(); target.blur(); return; }
    if (state.editing) { state.editing = null; render(); }
    return;
  }
  if (typing) return;
  const key = e.key.toLowerCase();
  const tabByKey = { 1: 'today', 2: 'todo', 3: 'schedule', 4: 'tasks', 5: 'courses', 6: 'settings' };
  if (tabByKey[key]) { e.preventDefault(); switchTab(tabByKey[key]); return; }
  if (key === 'n' || key === 'מ') {
    e.preventDefault();
    if (shownTab() !== 'todo' || !isWide()) state.tab = 'tasks';
    state.editing = 'new';
    render();
    document.querySelector('.task-form input[name=title]')?.focus();
  } else if (key === '/' || key === '.') {
    e.preventDefault();
    if (!document.getElementById('task-search')) switchTab('tasks');
    document.getElementById('task-search')?.focus();
  } else if (key === 's' || key === 'ד') {
    e.preventDefault();
    if (store.getToken()) { runSync(); toast('מסנכרן…'); } else toast('הסנכרון לא מחובר (הגדרות).');
  } else if (key === '?') {
    toast(SHORTCUTS_HELP);
  }
});

// ---------- sharing (Web Share, falls back to the clipboard) ----------
async function shareText(title, text) {
  try {
    if (navigator.share) { await navigator.share({ title, text }); return; }
  } catch (err) {
    if (err.name === 'AbortError') return;
  }
  await navigator.clipboard.writeText(text);
  toast('📋 הועתק — אפשר להדביק בוואטסאפ או בכל מקום');
}

function shareDayText(dayStart) {
  const courses = computeUnits(state.sem, now());
  const end = new Date(dayStart); end.setDate(end.getDate() + 1);
  const from = new Date(Math.max(+dayStart, +now()));
  const list = openSessions(courses, end).filter((x) => x.start >= dayStart || x.occ?.end > from);
  const d = new Date(dayStart);
  const lines = list.map((x) => x.prayer
    ? `🙏 ${PRAYER_LABELS[x.prayer.prayer]} ${hm(x.start)} · ${x.prayer.minyan.place}`
    : x.exam
    ? `📝 ${x.exam.title} (${x.course.short})${x.exam.due.includes('T') ? ' ' + hm(x.start) : ''}`
    : `${hm(x.occ.start)}–${hm(x.occ.end)} ${x.course.emoji} ${x.course.short} ${x.type.label} ${x.unit.n}`
      + ` · ${x.group.lecturer || 'קב׳ ' + x.group.code}${x.occ.room ? ' · ' + x.occ.room : ''}${x.mine ? ' (שלי)' : ''}`);
  return `אפשרויות ליום ${DAY_LABELS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}:\n${lines.join('\n')}`;
}

function shareTasksText() {
  const courses = computeUnits(state.sem, now());
  const week = new Date(now()); week.setDate(week.getDate() + 7);
  const list = allTasks(courses)
    .filter((t) => !t.done && t.dueDate && t.dueDate >= now() && t.dueDate <= week)
    .sort(byUrgency);
  const short = (code) => courses.find((c) => c.code === code)?.short || '';
  return `מטלות ובחינות לשבוע הקרוב:\n${list.map((t) =>
    `• ${t.kind === 'exam' ? '📝 ' : ''}${t.title} (${short(t.course)}) — ${fmt(t.dueDate, t.due.includes('T'))}`).join('\n')}`;
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (!state.editing) render();
  runSync();
});
window.addEventListener('online', () => runSync());
// Newly finished lessons appear without reload (but don't wipe an open form).
setInterval(() => { if (!state.editing) render(); }, 60 * 1000);

// ---------- title bar (Window Controls Overlay) ----------
// With display_override "window-controls-overlay", Chrome lets the app draw in the title
// bar; the tabs move up there next to the window buttons.
function placeNav() {
  const wco = navigator.windowControlsOverlay;
  const inTitleBar = !!wco?.visible;
  document.body.classList.toggle('wco', inTitleBar);
  const nav = document.querySelector('nav');
  const header = document.querySelector('header');
  if (inTitleBar && nav.parentElement !== header) header.insertBefore(nav, header.querySelector('.header-actions'));
  if (!inTitleBar && nav.parentElement === header) header.after(nav);
}
navigator.windowControlsOverlay?.addEventListener('geometrychange', placeNav);
placeNav();

// ---------- boot ----------
async function loadSemester() {
  const id = localStorage.getItem(LS_SEMESTER) || state.index.default;
  const entry = state.index.semesters.find((s) => s.id === id) || state.index.semesters[0];
  const text = await (await fetch(`semesters/${entry.file}`, { cache: 'no-cache' })).text();
  state.semText = text;
  state.sem = JSON.parse(text);
  document.getElementById('title').textContent = state.sem.name;
}

// ---------- staying up to date without ⌘R ----------
// Data (semester file) is refreshed in place; new app code arrives as a new service worker,
// after which the page reloads at a safe moment, keeping the tab and scroll position.
let swReg = null;
let reloadPending = false;
const RESTORE_KEY = 'tracker.restore';

export const busy = () => !!state.editing || !!document.activeElement?.closest?.('input, textarea, select');

async function refreshData() {
  try {
    // ?fresh: straight from the network (the service worker otherwise answers from its copy)
    const index = await (await fetch('semesters/index.json?fresh=1', { cache: 'no-cache' })).json();
    const id = localStorage.getItem(LS_SEMESTER) || index.default;
    const entry = index.semesters.find((x) => x.id === id) || index.semesters[0];
    const text = await (await fetch(`semesters/${entry.file}?fresh=1`, { cache: 'no-cache' })).text();
    state.index = index;
    if (text !== state.semText) {
      state.semText = text;
      state.sem = JSON.parse(text);
      document.getElementById('title').textContent = state.sem.name;
      if (!busy()) render();
    }
  } catch { /* offline: keep what we have */ }
}

function checkForUpdates() {
  if (!navigator.onLine) return;
  swReg?.update().catch(() => {});
  refreshData();
}

function reloadNow() {
  sessionStorage.setItem(RESTORE_KEY, JSON.stringify({ tab: state.tab, horizon: state.horizon, y: scrollY }));
  location.reload();
}

// Called when a new version has taken over. Reload right away if nobody is looking,
// otherwise after a short notice — but never while typing or editing a task.
function reloadWhenSafe() {
  reloadPending = true;
  if (busy()) return; // retried on the next check / when editing ends
  if (document.visibilityState === 'hidden') { reloadNow(); return; }
  toast('🔄 מתעדכן לגרסה חדשה…', { ms: 1500 });
  setTimeout(() => (busy() ? null : reloadNow()), 1200);
}

function restoreAfterReload() {
  const saved = sessionStorage.getItem(RESTORE_KEY);
  if (!saved) return;
  sessionStorage.removeItem(RESTORE_KEY);
  try {
    const { tab, horizon, y } = JSON.parse(saved);
    if (TABS.includes(tab)) state.tab = tab;
    if (horizon) state.horizon = horizon;
    render();
    requestAnimationFrame(() => scrollTo(0, y || 0));
  } catch { /* ignore */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && reloadPending && !state.editing) reloadNow();
  if (document.visibilityState === 'visible') checkForUpdates();
});
window.addEventListener('focus', checkForUpdates);
window.addEventListener('online', checkForUpdates);
setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  if (reloadPending) reloadWhenSafe();
  else checkForUpdates();
}, 5 * 60 * 1000);

async function boot() {
  state.index = await (await fetch('semesters/index.json', { cache: 'no-cache' })).json();
  await loadPushConfig();
  await loadSemester(); // the saved copy (instant); refreshData below brings any newer one
  render();
  restoreAfterReload();
  refreshData();
  navigator.storage?.persist?.();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // When a new version takes over, reload (at a safe moment) so all files match.
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloadPending) reloadWhenSafe();
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then((reg) => { swReg = reg; })
      .catch(() => {});
  }
  runSync();
  handleLaunchedFiles();
  handleSharedFile();
  if (new URLSearchParams(location.search).get('inbox')) openInbox();
}

boot().catch((e) => {
  document.getElementById('main').innerHTML = `<div class="empty">שגיאה בטעינה: ${esc(e.message)}</div>`;
});

import { backlog, courseProgress, hoursLabel } from '../insights.js';
import { viewerUrl } from '../recordings.js';
import { computeUnits, homeSession, sessionsBetween, ymd } from '../schedule.js';
import { heldOrder, render } from '../app.js';
import { allTasks, byUrgency, courseStyle, courseTitle, durLabel, durTag, esc, findUnit, fmt, grp, hm, now, recIds, recordingsOf, roomText, state, statusOf, toast } from './common.js';
import { taskRow } from './tasks.js';
import { scheduleStrip } from './timetable.js';

export function viewTodo(courses, { withSoon = true } = {}) {
  let total = 0;
  const t0 = now();
  const week = new Date(t0); week.setDate(week.getDate() + 7);
  const soon = allTasks(courses)
    .filter((t) => !t.done && t.dueDate && t.dueDate <= week && (t.kind !== 'exam' || t.dueDate >= t0))
    .sort(byUrgency);
  const soonCard = withSoon && soon.length ? `<section class="card soon">
      <h2>מטלות ובחינות קרובות <button class="link" data-tab-link="tasks">לכל המשימות</button></h2>
      ${soon.map((t) => taskRow(t, courses)).join('')}
    </section>` : '';
  // Sessions running right now (any group) whose material isn't marked done yet — these can
  // be checked off while sitting in class, before they count as "held".
  const liveByCourse = new Map();
  const runningKeys = new Set(); // any unit being taught right now (also ones already held elsewhere)
  for (const x of sessionsBetween(courses, t0, new Date(+t0 + 1))) {
    if (x.occ.start > t0 || statusOf(x.unit.key)) continue;
    runningKeys.add(x.unit.key);
    if (x.unit.available) continue;
    const list = liveByCourse.get(x.course.code) || [];
    const same = list.findIndex((y) => y.unit.key === x.unit.key);
    if (same < 0) list.push(x);
    else if (x.mine) list[same] = x; // prefer the user's own group when several run at once
    liveByCourse.set(x.course.code, list);
  }

  const bl = backlog(state.sem, courses, state.progress);
  const cards = courses.map((c) => {
    const live = liveByCourse.get(c.code) || [];
    const liveKeys = new Set(live.map((x) => x.unit.key));
    const owed = c.types
      .flatMap((t) => t.units.map((u) => ({ ...u, label: t.label, mine: t.mine, options: t.options })))
      .filter((u) => u.available && !statusOf(u.key))
      .sort((a, b) => a.first.end - b.first.end);
    total += owed.length;
    const upcoming = c.types
      .map((t) => ({ t, u: t.units.find((u) => !u.available && !liveKeys.has(u.key)) }))
      .filter((x) => x.u);
    const next = upcoming
      .map(({ t, u }) => `${t.label} ${u.n}${u.topic ? ` (${esc(u.topic)})` : ''}: ${fmt(u.first.start)} (${durLabel(u.first)}) · ${u.first.group.lecturer ? esc(u.first.group.lecturer) : 'קב׳ ' + grp(u.first.group.code)}${roomText(u.first)}`);
    if (!owed.length && !next.length && !live.length) return null;
    // Courses with something to catch up on (or in class right now) first, longest-waiting
    // first; then the rest by their next session.
    const sortKey = owed.length || live.length
      ? [0, Math.min(...owed.map((u) => +u.first.end), ...live.map((x) => +x.occ.start))]
      : [1, Math.min(...upcoming.map(({ u }) => u.first.start))];
    const liveRows = live.map((x) => `<div class="unit live">
        <div class="name">${x.type.label} ${x.unit.n}${durTag(x.occ)} <span class="pill live"><span class="live-dot" aria-hidden="true"></span>מתקיים עכשיו</span>${x.unit.topic ? ` · <span class="topic">${esc(x.unit.topic)}</span>` : ''}</div>
        <div class="meta">${hm(x.occ.start)}–${hm(x.occ.end)} · ${x.group.lecturer ? esc(x.group.lecturer) + ' · ' : ''}קב׳ ${grp(x.group.code)}${roomText(x.occ)}${x.mine ? ` · הקבוצה שלך${homeSession(state.sem, state.progress, x.course.code, x.type.type, x.unit) ? ' · 🏠 בבית' : ''}` : ''}</div>
        <div class="actions">
          <button class="attend" data-action="mark" data-key="${x.unit.key}" data-s="done" data-label="${esc(`${c.short} · ${x.type.label} ${x.unit.n}`)}">✓ סיימתי</button>
        </div>
        ${sessionsDropdown(courses, x.unit.key)}
      </div>`).join('');
    const rows = owed.map((u) => {
      const firstIsMine = u.first.group === u.mine;
      // Held in another group but not yet in yours: still listed (you can watch it early), grayed out.
      const pending = !firstIsMine && !u.first.missed && u.own && u.own.end > t0 && !runningKeys.has(u.key);
      let where;
      if (u.first.missed) where = `במקום ${fmt(u.first.start)} (בוטל)${u.first.note ? `: ${esc(u.first.note)}` : ''}`;
      else if (firstIsMine) where = `התקיים בקבוצה שלך: ${fmt(u.first.start)}`;
      else {
        where = `התקיים לראשונה: ${fmt(u.first.start)} · ${esc(u.first.group.lecturer)} (קב׳ ${grp(u.first.group.code)})<br>`;
        where += u.own
          ? `בקבוצה שלך: ${fmt(u.own.start)}${u.own.end > t0 ? ` (עוד לא)${roomText(u.own)}` : ''}`
          : u.ownMissed
            ? `בקבוצה שלך: בוטל (${fmt(u.ownMissed.start, false)})${u.ownMissed.note ? ` — ${esc(u.ownMissed.note)}` : ''}`
            : 'אין מפגש מקביל בקבוצה שלך (בגלל חג/ביטול)';
      }
      return `<div class="unit${pending ? ' pending' : ''}" data-swipe-key="${u.key}" data-swipe-label="${esc(`${c.short} · ${u.label} ${u.n}`)}">
        <div class="name">${u.label} ${u.n}${durTag(u.own || u.first)}${runningKeys.has(u.key) ? ' <span class="pill live"><span class="live-dot" aria-hidden="true"></span>מתקיים עכשיו</span>' : ''}${u.topic ? ` · <span class="topic">${esc(u.topic)}</span>` : ''}</div>
        <div class="meta">${where}</div>
        <div class="actions">
          <button class="attend" data-action="mark" data-key="${u.key}" data-s="done" data-label="${esc(`${c.short} · ${u.label} ${u.n}`)}">✓ סיימתי</button>
          ${watchButton(c, u)}
        </div>
        ${sessionsDropdown(courses, u.key)}
      </div>`;
    }).join('');
    const pr = courseProgress(c, state.progress);
    const mins = bl.byCourse[c.code]?.minutes || 0;
    return { code: c.code, sortKey, html: `<section class="card course" data-course="${c.code}" ${courseStyle(c)}>
      <h2>${courseTitle(c)} <small>${owed.length ? `${owed.length} להשלים · ${hoursLabel(mins)}` : live.length ? '<span class="live-dot" aria-hidden="true"></span>עכשיו' : 'מעודכן ✓'}</small></h2>
      ${progressBar(pr)}
      ${liveRows}${rows}
      ${next.length ? `<div class="upcoming">הבא: ${next.join('<br>הבא: ')}</div>` : ''}
      ${owed.length > 1 ? `<button class="link" data-action="mark-all" data-course="${c.code}">סמן הכל כבוצע</button>` : ''}
    </section>` };
  })
    .filter(Boolean)
    .sort((a, b) => heldOrder(a.code, b.code) || a.sortKey[0] - b.sortKey[0] || a.sortKey[1] - b.sortKey[1])
    .map((card) => card.html)
    .join('');
  document.getElementById('todo-count').textContent = String(total || '');
  state.owedCount = total;
  const banner = total
    ? `<div class="backlog-total">⏳ סה״כ ${total} שיעורים · ${hoursLabel(bl.total.minutes)} <small>(≈${hoursLabel(bl.total.minutes / 1.5)} במהירות 1.5×)</small></div>`
    : '<div class="empty">אין שיעורים שמחכים לך 🎉</div>';
  const isNew = !localStorage.getItem('tracker.welcomed')
    && !Object.keys(state.progress).some((k) => k.startsWith(state.sem.id + '/'));
  const welcome = isNew ? `<section class="card welcome">
      <h2>👋 חדש כאן?</h2>
      <p class="help">כאן מופיעים הרצאות ותרגולים שכבר התקיימו ועוד לא השלמת. מדריך קצר מסביר הכל בדקה.</p>
      <div class="row">
        <a class="btn primary" href="guide.html">למדריך</a>
        <button class="btn" data-action="dismiss-welcome">הבנתי</button>
      </div>
    </section>` : '';
  return welcome + scheduleStrip(courses) + soonCard + banner + cards;
}

function progressBar({ held, done, pct }) {
  if (!held) return '';
  return `<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${held}" aria-valuenow="${done}"
      aria-label="${done} מתוך ${held} שיעורים שהתקיימו" title="${done}/${held} שיעורים שהתקיימו"><span style="width:${Math.round(pct * 100)}%"></span></div>`;
}

// One-tap downloads for offline viewing (personal use). Panopto's own download link is off for
// these courses (403), so the page asks our Chrome extension (extension/) to fetch the streams
// with your Panopto login. ⬇ shows only where the extension is installed (desktop Chrome).
// Which recordings you downloaded is remembered on this device.
const DL_KEY = 'tracker.downloaded';
const downloaded = (() => { try { return new Set(JSON.parse(localStorage.getItem(DL_KEY) || '[]')); } catch { return new Set(); } })();
function noteDownloaded(id) {
  downloaded.add(id);
  try { localStorage.setItem(DL_KEY, JSON.stringify([...downloaded].slice(-300))); } catch { /* private mode */ }
}
const hasDownloader = () => document.documentElement.dataset.semestronDl === '1';
const dlBusy = new Set();
// info: { c, type: 'lecture'|'recitation', label, n, start, part }
const dlLink = (id, info, cls = 'dl') => {
  if (!hasDownloader()) return '';
  const has = downloaded.has(id), busy = dlBusy.has(id);
  const { c, type, label, n, start, part } = info;
  const course = c.short.replace(/[\\/]/g, '-'); // "C/C++" → one folder, not two
  const name = `${course} - ${label} ${n} - ${ymd(start)}${part ? ` חלק ${part}` : ''}`;
  const screens = (state.sem.panopto?.screens?.[c.code] || []).includes(type);
  return `<button type="button" class="${cls}${has ? ' done' : ''}" data-dl="${esc(id)}" data-dl-name="${esc(name)}"
    data-dl-folder="${esc(`הקלטות/${course}`)}" data-dl-screens="${screens ? 1 : ''}" ${busy ? 'disabled' : ''}
    title="${has ? 'כבר הורד — להוריד שוב' : 'הורדה לצפייה בלי אינטרנט'} (1080p · עם ⌥: 540p, קובץ קטן יותר)">${busy ? '⏳ מוריד…'
      : `<span class="dl-hi">${has ? '✓ הורד' : '⬇ הורדה'}</span><span class="dl-lo">⬇ 540p</span>`}</button>`;
};

// While ⌥ is held, the ⬇ buttons say "540p" — that's what a click will download.
const altHeld = (on) => document.body.classList.toggle('alt-held', on);
window.addEventListener('keydown', (e) => { if (e.key === 'Alt') altHeld(!e.shiftKey); else if (e.key === 'Shift') altHeld(false); });
window.addEventListener('keyup', (e) => { if (e.key === 'Alt') altHeld(false); else if (e.key === 'Shift' && e.altKey) altHeld(true); });
window.addEventListener('blur', () => altHeld(false));

let dlSeq = 0;
export function requestDownload(btn, { diagnose = false, low = false } = {}) {
  const id = btn.dataset.dl;
  if (dlBusy.has(id)) return;
  dlBusy.add(id);
  render();
  const reqId = ++dlSeq;
  const done = (res) => {
    window.removeEventListener('message', onMsg);
    clearTimeout(timer);
    dlBusy.delete(id);
    if (res?.ok && res.diagnosed) {
      toast(`🔍 נשמר דוח: הורדות/${res.file}`, { ms: 6000 });
    } else if (res?.ok) {
      noteDownloaded(id);
      toast(`✓ ההורדה התחילה${low ? ' (540p)' : ''}${res.files > 1 ? ` (${res.files} קבצים)` : ''} → הורדות/${res.folder}`, { ms: 5000 });
    } else if (res?.error === 'login') {
      toast('צריך להתחבר ל-Panopto בכרום פעם אחת, ואז ללחוץ שוב', {
        ms: 8000, action: { label: 'להתחברות', run: () => window.open(`https://${state.sem.panopto.host}/Panopto/Pages/Home.aspx`, '_blank', 'noopener') },
      });
    } else if (res?.error === 'extension-reloaded' || res?.error === 'timeout') {
      // the extension was reloaded/updated: this page's link to it is stale until a reload
      toast(res.error === 'timeout' ? 'אין תשובה מהתוסף — צריך לרענן את הדף ולנסות שוב' : 'התוסף עודכן — צריך לרענן את הדף ולנסות שוב', {
        ms: 8000, action: { label: '↻ רענן', run: () => location.reload() },
      });
    } else {
      toast(`ההורדה נכשלה: ${res?.error || 'אין תשובה מהתוסף'}`, { ms: 7000 });
    }
    render();
  };
  const onMsg = (e) => { if (e.source === window && e.data?.type === 'semestron-dl-result' && e.data.reqId === reqId) done(e.data.res); };
  const timer = setTimeout(() => done({ ok: false, error: 'timeout' }), 60000);
  window.addEventListener('message', onMsg);
  window.postMessage({ type: 'semestron-dl', reqId, payload: { id, name: btn.dataset.dlName, folder: btn.dataset.dlFolder, screens: !!btn.dataset.dlScreens, diagnose, low } }, location.origin);
}

// The recording to watch for a unit: own group's, else the group that taught it first, else any.
export function watchButton(c, u) {
  // a recording named for a cancelled session (e.g. last semester's lecture instead)
  const given = u.ownMissed?.url || (u.first?.missed && u.first.url);
  if (given && /^https:\/\//.test(given)) {
    return `<a class="watch" href="${esc(given)}" target="_blank" rel="noopener">▶ צפה בהקלטה</a>`;
  }
  const recs = recordingsOf(c.code);
  if (!recs || !state.sem.panopto) return '';
  const i = u.n - 1;
  const order = [...u.options].sort((a, b) => Number(b.group === u.mine) - Number(a.group === u.mine)
    || Number(b.group === u.first.group) - Number(a.group === u.first.group));
  for (const { group, occ } of order) {
    const ids = recIds(recs, group, occ[i]);
    if (ids) {
      const who = group === u.mine ? 'הקבוצה שלך' : group.lecturer || `קב׳ ${grp(group.code)}`;
      return `<a class="watch" href="${esc(viewerUrl(state.sem, ids[0][0]))}" target="_blank" rel="noopener" title="${esc(who)}">▶ צפה בהקלטה</a>${ids.map(([id], k) => dlLink(id, { c, type: u.key.split('/')[2], label: u.label, n: u.n, start: occ[i].start, part: ids.length > 1 ? k + 1 : 0 })).join('')}`;
    }
  }
  return '';
}

// All sessions (every comparable group) of one unit → { count, html } of timetable-style rows.
function sessionRows(courses, key) {
  const found = findUnit(courses, key);
  if (!found) return { count: 0, html: '' };
  const { course: c, type, unit } = found;
  const t0 = now();
  const i = unit.n - 1;
  const recs = state.sem.panopto ? recordingsOf(c.code) : null;
  const sessions = type.options
    .map(({ group, occ }) => ({ group, o: occ[i] }))
    .filter((x) => x.o && !x.o.missed)
    .sort((a, b) => +a.o.start - +b.o.start || Number(b.group === type.mine) - Number(a.group === type.mine));
  const html = sessions.map(({ group, o }) => {
    const mine = group === type.mine;
    const live = o.start <= t0 && t0 < o.end;
    const past = o.end <= t0;
    const ids = recIds(recs, group, o);
    const pills = [
      mine ? '<span class="pill mine">הקבוצה שלך</span>' : '',
      live ? '<span class="pill live"><span class="live-dot" aria-hidden="true"></span>עכשיו</span>' : '',
      // with Panopto data: a link per recording; without it (e.g. a friend's copy): the old hint
      ids ? ids.map(([id], k) => `<a class="pill rec" href="${esc(viewerUrl(state.sem, id))}" target="_blank" rel="noopener">▶ הקלטה${ids.length > 1 ? ' ' + (k + 1) : ''}</a>${dlLink(id, { c, type: type.type, label: type.label, n: unit.n, start: o.start, part: ids.length > 1 ? k + 1 : 0 }, 'pill rec dl')}`).join('')
        : past ? `<span class="pill">${recs ? 'התקיים · אין הקלטה עדיין' : 'התקיים · יש הקלטה'}</span>` : '',
    ].join('');
    return `<div class="slot ${mine ? 'mine' : ''} ${live ? 'live' : ''} ${past ? 'past' : ''}" ${courseStyle(c)}>
      <div class="slot-time">${hm(o.start)}<small>–${hm(o.end)}</small></div>
      <div class="slot-body">
        <div class="name">${fmt(o.start, false)}${durTag(o)}</div>
        <div class="meta">${group.lecturer ? esc(group.lecturer) + ' · ' : ''}קב׳ ${grp(group.code)}${roomText(o)}</div>
        ${pills ? `<div class="pills">${pills}</div>` : ''}
      </div>
    </div>`;
  }).join('');
  // started: at least one group has begun (or finished) teaching it — only then can it be "done"
  return { count: sessions.length, html, started: sessions.some(({ o }) => o.start <= t0) };
}

// Bottom-of-item toggle that expands the unit's sessions inline.
function sessionsDropdown(courses, key) {
  const open = state.expanded.has(key);
  const { count, html } = open ? sessionRows(courses, key) : { count: 0, html: '' };
  const id = `sess-${key.replace(/[^\w-]/g, '-')}`;
  return `<button class="sessions-toggle ${open ? 'open' : ''}" data-action="toggle-sessions" data-key="${key}"
      aria-expanded="${open}" aria-controls="${id}">📅 ${open ? `${count} מועדים בכל הקבוצות` : 'מועדים בכל הקבוצות'}<span class="caret" aria-hidden="true"></span></button>
    ${open ? `<div class="sessions-inline" id="${id}">${html}</div>` : ''}`;
}

export function sheetHtml(courses, key) {
  const found = findUnit(courses, key);
  if (!found) return '';
  const { course: c, type, unit } = found;
  const done = !!statusOf(key);
  const { count, html: rows, started } = sessionRows(courses, key);
  return `<div class="sheet-head" ${courseStyle(c)}>
      <div>
        <div class="sheet-title">${c.emoji} <bdi>${esc(c.short)}</bdi> · ${type.label} ${unit.n}</div>
        ${unit.topic ? `<div class="topic">${esc(unit.topic)}</div>` : ''}
        <div class="meta">${count} מועדים בכל הקבוצות${done ? ' · ✓ סימנת כבוצע' : ''}</div>
      </div>
      <button class="icon-btn sheet-close" data-action="sheet-close" aria-label="סגור">✕</button>
    </div>
    <div class="sheet-list">${rows || '<div class="empty">אין מועדים</div>'}</div>
    ${done
      ? `<div class="sheet-actions"><button class="link" data-action="sheet-undo" data-key="${key}">בטל סימון</button></div>`
      : started
        ? `<div class="sheet-actions"><button class="mini-done" data-action="sheet-done" data-key="${key}" data-label="${esc(`${c.short} · ${type.label} ${unit.n}`)}">✓ סיימתי</button></div>`
        : ''}`;
}

/** @returns {HTMLDialogElement} */
export function sheetEl() {
  let d = /** @type {HTMLDialogElement} */ (document.getElementById('sheet'));
  if (!d) {
    d = document.createElement('dialog');
    d.id = 'sheet';
    d.setAttribute('aria-label', 'כל המועדים');
    // Tap on the dimmed backdrop (outside the content) closes it.
    d.addEventListener('click', (e) => { if (e.target === d) closeSheet(); });
    d.addEventListener('close', () => { state.sheetKey = null; state.panel = null; });
    document.body.append(d);
  }
  return d;
}

export function openSheet(key) {
  state.sheetKey = key;
  state.panel = null;
  const d = sheetEl();
  d.innerHTML = `<div class="sheet-inner">${sheetHtml(computeUnits(state.sem, now()), key)}</div>`;
  if (!d.open) d.showModal();
  d.querySelector('.sheet-close')?.focus();
}

export const sheetOpen = () => !!/** @type {HTMLDialogElement} */ (document.getElementById('sheet'))?.open;

export function closeSheet() {
  const d = /** @type {HTMLDialogElement} */ (document.getElementById('sheet'));
  if (d?.open) d.close();
  state.sheetKey = null;
}

import { backlog, courseProgress, hoursLabel } from '../insights.js';
import { activeNotices, maintenanceNotices } from '../maintenance.js';
import { DAY_LABELS, dayNote } from '../schedule.js';
import { allTasks, byUrgency, courseStyle, dueSoon, durTag, esc, fmt, now, roomText, startOfDay, state, statusOf } from './common.js';
import { taskRow } from './tasks.js';
import { gapItems, openSessions, slotRow } from './timetable.js';
import { watchButton } from './todo.js';

// ---------- today: one screen for the day ----------
function owedRow(c, t, u) {
  const v = { ...u, label: t.label, mine: t.mine, options: t.options };
  const label = `${c.short} · ${t.label} ${u.n}`;
  const pending = u.own && u.own.start > now(); // held elsewhere, not yet in your group
  return `<div class="unit${pending ? ' pending' : ''}" data-swipe-key="${u.key}" data-swipe-label="${esc(label)}">
    <div class="name"><span class="course-tag colored" ${courseStyle(c)}>${c.emoji} <bdi>${esc(c.short)}</bdi></span> ${t.label} ${u.n}${durTag(u.own || u.first)}${u.topic ? ` · <span class="topic">${esc(u.topic)}</span>` : ''}</div>
    <div class="meta">התקיים: ${fmt(u.first.start)}${pending ? ` · בקבוצה שלך: ${fmt(u.own.start)} (עוד לא)` : ''}</div>
    <div class="actions">
      <button class="attend" data-action="mark" data-key="${u.key}" data-s="done" data-label="${esc(label)}">✓ סיימתי</button>
      ${watchButton(c, v)}
    </div>
  </div>`;
}

export function viewToday(courses) {
  const t0 = now();
  const tomorrow = startOfDay(t0); tomorrow.setDate(tomorrow.getDate() + 1);
  const dayAfter = new Date(tomorrow); dayAfter.setDate(dayAfter.getDate() + 1);
  const week = new Date(t0); week.setDate(week.getDate() + 7);
  const d = startOfDay(t0);
  const title = `היום · יום ${DAY_LABELS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}`;

  // my day: own classes, prayers, commitments, exams and gaps from now on
  const day = [...openSessions(courses, tomorrow), ...gapItems(courses, t0, tomorrow)]
    .filter((x) => x.gap || x.prayer || x.personal || x.exam || x.mine)
    .sort((a, b) => a.start - b.start || (b.gap ? 1 : 0) - (a.gap ? 1 : 0));
  const next = day.length ? '' : (() => {
    const n = openSessions(courses, week).filter((x) => x.mine && x.start >= tomorrow)[0];
    return n ? `<div class="meta">הבא: ${n.course.emoji} <bdi>${esc(n.course.short)}</bdi> ${n.type.label} · ${fmt(n.start)}${roomText(n.occ)}</div>` : '';
  })();

  // to hand in: overdue, today and tomorrow, graded work due the day after too (the bold ones);
  // exams within a week (with readiness)
  // Ungraded practice from before the last week isn't shown one by one (it piles up): one line.
  const weekAgo = new Date(t0); weekAgo.setDate(weekAgo.getDate() - 7);
  const due = allTasks(courses).filter((t) => !t.done && t.dueDate
    && ((t.kind !== 'exam' && (t.dueDate < dayAfter || dueSoon(t))) || (t.kind === 'exam' && t.dueDate >= t0 && t.dueDate < week)))
    .sort(byUrgency);
  const oldPractice = due.filter((t) => t.kind === 'practice' && t.dueDate < weekAgo);
  const tasks = due.filter((t) => !oldPractice.includes(t));

  // to catch up: the oldest few
  const bl = backlog(state.sem, courses, state.progress);
  const owed = courses.flatMap((c) => c.types.flatMap((t) => t.units
    .filter((u) => u.available && !statusOf(u.key)).map((u) => ({ c, t, u }))))
    .sort((a, b) => a.u.first.end - b.u.first.end);

  // a note for today, or tomorrow's in advance (election day, quiz day…)
  const notes = [[dayNote(state.sem, t0), ''], [dayNote(state.sem, tomorrow), 'מחר: ']]
    .filter(([n]) => n)
    .map(([n, when]) => `<section class="card day-note">
      <h2>${esc(when + n.title)}</h2>
      <ul>${n.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
    </section>`).join('');

  return `${maintenanceCard()}${notes}<section class="card today-head">
      <h2>${title}</h2>
      ${day.length ? `<div class="slots">${day.map(slotRow).join('')}</div>` : `<div class="empty small">אין יותר שיעורים היום</div>${next}`}
    </section>
    ${tasks.length || oldPractice.length ? `<section class="card">
      <h2>להגשה ולבחינה <button class="link" data-tab-link="tasks">לכל המשימות</button></h2>
      ${tasks.map((t) => taskRow(t, courses)).join('')}
      ${oldPractice.length ? `<button class="link more-line" data-tab-link="tasks">ועוד ${oldPractice.length === 1 ? 'תרגול עצמי ישן אחד' : `${oldPractice.length} תרגולים עצמיים ישנים`} (לא נבדקים) ›</button>` : ''}
    </section>` : ''}
    <section class="card">
      <h2>להשלים ${owed.length ? `<small>${owed.length} שיעורים · ${hoursLabel(bl.total.minutes)}</small>` : ''}</h2>
      ${owed.length ? owed.slice(0, 3).map(({ c, t, u }) => owedRow(c, t, u)).join('')
        + (owed.length > 3 ? `<button class="link" data-tab-link="todo">לכל ${owed.length} השיעורים ›</button>` : '')
        : '<div class="empty small">הכל מעודכן 🎉</div>'}
    </section>`;
}

// ---------- maintenance: things that go stale unless I do something (maintenance.js) ----------
function maintenanceCard() {
  const list = activeNotices(maintenanceNotices(state.sem, state.index, state.progress, now()), state.progress, now());
  if (!list.length) return '';
  return `<section class="card maint">
    <h2>🔧 צריך לתחזק</h2>
    ${list.map((n) => `<details class="maint-item">
      <summary>${n.icon} ${esc(n.title)}</summary>
      <p class="help">${n.fix}</p>
      <button class="link" data-action="maint-snooze" data-id="${esc(n.id)}">הזכר לי בעוד שבוע</button>
    </details>`).join('')}
  </section>`;
}

// ---------- header icon: the ring shows how much of what was taught you've done ----------
let ringPct = null;
export function renderBrandRing(courses) {
  let held = 0;
  let done = 0;
  for (const c of courses) { const p = courseProgress(c, state.progress); held += p.held; done += p.done; }
  const pct = held ? done / held : 0;
  if (pct === ringPct) return;
  ringPct = pct;
  const el = document.querySelector('.brand-icon');
  if (!el) return;
  const C = 2 * Math.PI * 33;
  el.outerHTML = `<svg class="brand-icon" viewBox="0 0 100 100" role="img" aria-label="התקדמות: ${Math.round(pct * 100)}% מהשיעורים שהתקיימו">
    <title>${done}/${held} שיעורים שהתקיימו (${Math.round(pct * 100)}%)</title>
    <rect width="100" height="100" rx="22" fill="#1f5fd1"/>
    <circle cx="50" cy="50" r="33" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="6"/>
    ${pct > 0 ? `<circle cx="50" cy="50" r="33" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"
      stroke-dasharray="${(pct * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 50 50)"/>` : ''}
    <path d="M38 52 L38 60 Q50 67 62 60 L62 52 Z" fill="#b5d4f4"/>
    <path d="M50 36 L72 46 L50 56 L28 46 Z" fill="#fff"/>
    <path d="M50 46 L66 50 L66 60" fill="none" stroke="#fac775" stroke-width="2.5" stroke-linecap="round"/>
    <circle cx="66" cy="62" r="3.5" fill="#fac775"/>
  </svg>`;
}

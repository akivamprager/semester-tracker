import { readiness, readinessOn } from '../insights.js';
import { taskUrl } from '../schedule.js';
import { allTasks, byDue, byUrgency, courseStyle, dueSoon, esc, fmt, now, relDays, state, taskDoneKey } from './common.js';

// ---------- views ----------
export function taskRow(t, courses) {
  const course = courses.find((c) => c.code === t.course);
  if (state.editing === t.id) return taskForm(t, courses);
  const isExam = t.kind === 'exam';
  const overdue = t.kind === 'hw' && !t.done && t.dueDate && t.dueDate < now();
  const when = t.dueDate
    ? `${fmt(t.dueDate, t.due.includes('T'))} · ${relDays(t.dueDate)}`
    : 'אין מועד עדיין';
  const search = `${t.title} ${course?.short || ''} ${course?.code || ''} ${t.note || ''}`.toLowerCase();
  const swipe = !isExam && !t.done ? ` data-swipe-key="${esc(taskDoneKey(t.id))}" data-swipe-label="${esc(t.title)}"` : '';
  return `<div class="task ${t.done ? 'is-done' : ''} ${overdue ? 'overdue' : ''} ${dueSoon(t) ? 'due-soon' : ''}" data-search="${esc(search)}"${swipe}>
    ${isExam
      ? '<span class="task-icon">📝</span>'
      : `<input type="checkbox" class="task-check" data-action="toggle-task" data-id="${esc(t.id)}" ${t.done ? 'checked' : ''}>`}
    <div class="task-body">
      <div class="name">${esc(t.title)} ${course ? `<span class="course-tag colored" ${courseStyle(course)}>${course.emoji} <bdi>${esc(course.short)}</bdi></span>` : ''}${t.kind === 'practice' ? ' <span class="course-tag">לא נבדק</span>' : ''}</div>
      <div class="meta when">${t.kind === 'practice' && t.dueDate ? 'יעד: ' : ''}${when}${t.estimated && t.kind !== 'practice' ? ' · <span class="est">משוער</span>' : ''}</div>
      ${t.note ? `<div class="meta">${esc(t.note)}</div>` : ''}
      ${isExam && !t.done ? readinessLine(t, courses) : ''}
    </div>
    <div class="task-side">
      ${taskLink(t, course)}
      <button class="link" data-action="edit-task" data-id="${esc(t.id)}">✎</button>
    </div>
  </div>`;
}

// ---------- readiness: before a quiz/exam, how much of its material has been watched ----------
let examCache = null; // exam tasks of this render
export const resetExamCache = () => { examCache = null; };
function readinessLine(t, courses) {
  if (!readinessOn(state.progress) || !t.dueDate || t.dueDate < now()) return '';
  examCache ||= allTasks(courses).filter((x) => x.kind === 'exam');
  const r = readiness(courses, state.progress, t, examCache);
  if (!r) return '';
  const missing = r.owed.map(({ u, label }) => `${label} ${u.n}`).join(', ');
  const ready = !r.owed.length && !r.upcoming;
  return `<div class="meta readiness ${ready ? 'ready' : r.owed.length ? 'behind' : ''}">📚 ${ready
    ? `כל החומר נצפה (${r.total} שיעורים) ✓`
    : `חומר: ${r.done}/${r.total} שיעורים נצפו${r.owed.length ? ` · להשלים: ${esc(missing)}` : ''}${r.upcoming ? ` · עוד ${r.upcoming} יתקיימו לפני` : ''}`}</div>`;
}

// Moodle: the event in Moodle's calendar (→ "עבור לפעילות"), a link pasted in the task form,
// else the course's Moodle page.
function taskLink(t, course) {
  const url = taskUrl(t, course);
  if (!url) return '';
  const label = url === t.url && !url.includes('/calendar/view.php') ? 'מטלה ↗' : 'מודל ↗';
  return `<a class="link task-link" href="${esc(url)}" target="_blank" rel="noopener">${label}</a>`;
}

function taskForm(t, courses) {
  const [date, time] = (t.due || '').split('T');
  const opts = courses
    .map((c) => `<option value="${c.code}" ${c.code === t.course ? 'selected' : ''}>${c.emoji} ${esc(c.short)}</option>`)
    .join('') + (t.course && !courses.some((c) => c.code === t.course)
    ? `<option value="${esc(t.course)}" selected>${esc(t.course)} (לא מהסמסטר הזה)</option>` : '');
  return `<form class="task-form" data-id="${esc(t.id)}">
    <label>קורס</label><select name="course">${opts}</select>
    <label>כותרת</label><input type="text" name="title" value="${esc(t.title)}" required>
    <div class="row">
      <div style="flex:1"><label>תאריך</label><input type="date" name="date" value="${esc(date || '')}"></div>
      <div style="flex:1"><label>שעה</label><input type="time" name="time" value="${esc(time || '')}"></div>
    </div>
    <label>סוג</label>
    <select name="kind">
      <option value="hw" ${t.kind === 'hw' ? 'selected' : ''}>מטלה / תרגיל להגשה</option>
      <option value="practice" ${t.kind === 'practice' ? 'selected' : ''}>תרגול עצמי (לא נבדק)</option>
      <option value="exam" ${t.kind === 'exam' ? 'selected' : ''}>בחינה / בוחן</option>
    </select>
    <label>הערה</label><input type="text" name="note" value="${esc(t.note || '')}">
    <label>קישור (למשל דף המטלה במודל)</label><input type="url" name="url" value="${esc(t.url || '')}" placeholder="https://moodle.huji.ac.il/…" dir="ltr" pattern="https://.*">
    <div class="row">
      <button class="btn primary" type="submit">שמור</button>
      <button class="btn" type="button" data-action="cancel-edit">ביטול</button>
      ${t.id !== 'new' ? `<button class="btn danger" type="button" data-action="delete-task" data-id="${esc(t.id)}">מחק</button>` : ''}
    </div>
  </form>`;
}

export function viewTasks(courses) {
  const tasks = allTasks(courses).sort(byDue);
  const t0 = now();
  const week = new Date(t0); week.setDate(week.getDate() + 7);
  const open = tasks.filter((t) => !t.done && !(t.kind === 'exam' && t.dueDate && t.dueDate < t0));
  // Ungraded practice is never "late": once published it stays with this week's work until done.
  const isPractice = (t) => t.kind === 'practice';
  /** @type {[string, any[]][]} */
  const groups = [
    ['באיחור', open.filter((t) => !isPractice(t) && t.dueDate && t.dueDate < t0)],
    ['השבוע הקרוב', open.filter((t) => t.dueDate && t.dueDate <= week && (isPractice(t) || t.dueDate >= t0)).sort(byUrgency)],
    ['בהמשך', open.filter((t) => t.dueDate && t.dueDate > week)],
    ['ללא מועד', open.filter((t) => !t.dueDate)],
  ];
  const done = tasks.filter((t) => t.done).reverse();
  const row = (t) => taskRow(t, courses);
  return `
    <div class="tasks-toolbar">
      <input type="search" id="task-search" placeholder="חיפוש מטלות…" value="${esc(state.taskQuery)}" autocomplete="off">
      ${state.editing === 'new' ? '' : '<button class="btn primary" data-action="new-task">+ מטלה חדשה</button>'}
    </div>
    ${state.editing === 'new'
      ? `<section class="card">${taskForm({ id: 'new', course: courses[0]?.code, title: '', kind: 'hw' }, courses)}</section>`
      : ''}
    ${groups.filter(([, list]) => list.length).map(([title, list]) => `
      <section class="card task-group">
        <h2>${title} <span class="h2-side"><small>${list.length}</small>${title === 'השבוע הקרוב'
          ? '<button class="link share-btn" data-action="share-tasks" title="שתף">↗ שתף</button>' : ''}</span></h2>
        ${list.map(row).join('')}
      </section>`).join('')}
    ${done.length ? `<section class="card task-group"><details><summary>הושלמו (${done.length})</summary>${done.map(row).join('')}</details></section>` : ''}
    <p class="help">מועדי ההגשה של תרגילי הבית מתפרסמים במודל — הוסף אותם כאן (או ערוך עם ✎). מועדים "משוערים" חושבו לפי נהלי הקורס.</p>`;
}

export function applyTaskFilter() {
  const q = state.taskQuery.trim().toLowerCase();
  document.querySelectorAll('.task[data-search]').forEach((el) => {
    el.hidden = !!q && !el.dataset.search.includes(q);
  });
  document.querySelectorAll('.task-group').forEach((g) => {
    g.hidden = !!q && !g.querySelector('.task:not([hidden])');
  });
}

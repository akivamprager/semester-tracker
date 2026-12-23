import { httpsOnly } from '../schedule.js';
import { allTasks, byDue, courseStyle, courseTitle, esc, fmt, statusOf } from './common.js';

export function viewCourses(courses) {
  const tasks = allTasks(courses);
  // exams of courses outside this semester (added by hand, e.g. a second sitting of an earlier one)
  const others = tasks.filter((t) => t.kind === 'exam' && !courses.some((c) => c.code === t.course)).sort(byDue);
  const otherCard = others.length ? `<section class="card">
      <h2>📝 בחינות של קורסים אחרים</h2>
      ${others.map((t) => `<div class="meta"><b>${esc(t.title)}</b>: ${t.dueDate ? fmt(t.dueDate, t.due.includes('T')) : 'טרם נקבע'}${t.note ? `<br>${esc(t.note)}` : ''}</div>`).join('')}
    </section>` : '';
  return courses.map((c) => {
    const units = c.types.flatMap((t) => t.units.map((u) => ({ ...u, label: t.label })));
    const avail = units.filter((u) => u.available).length;
    const done = units.filter((u) => statusOf(u.key));
    const pct = avail ? Math.round((done.length / avail) * 100) : 0;
    const exams = tasks.filter((t) => t.course === c.code && t.kind === 'exam').sort(byDue);
    const syllabus = c.types.filter((t) => t.units.some((u) => u.topic));
    return `<section class="card course" ${courseStyle(c)}>
      <h2>${courseTitle(c)} <small>${done.length} / ${avail} שהתקיימו · ${units.length} בסמסטר</small></h2>
      <div class="progress"><div style="width:${Math.min(pct, 100)}%"></div></div>
      ${exams.length ? `<div class="meta">${exams.map((t) => `📝 ${esc(t.title)}: ${t.dueDate ? fmt(t.dueDate, t.due.includes('T')) : 'טרם נקבע'}`).join('<br>')}</div>` : ''}
      ${c.info.length ? `<details><summary>נהלים ומידע</summary><ul class="info">${c.info.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></details>` : ''}
      ${syllabus.map((t) => `<details><summary>נושאי ${t.label === 'הרצאה' ? 'ההרצאות' : 'התרגולים'}</summary>
        <ol class="syllabus">${t.units
          // a course with topics for only a few lessons (e.g. a ⭐ review mark) lists just those, by number
          .filter((u) => u.topic || t.units.filter((x) => x.topic).length * 2 >= t.units.length)
          .map((u) => `<li value="${u.n}" class="${statusOf(u.key) ? 'done' : u.available ? 'owed' : ''}">${esc(u.topic || '—')}${statusOf(u.key) ? ' ✓' : ''}</li>`).join('')}</ol>
      </details>`).join('')}
      ${done.length ? `<details><summary>סימנתי (${done.length})</summary>
        ${done.sort((a, b) => b.first.end - a.first.end).map((u) => `<div class="done-row">
          <span>✓ ${u.label} ${u.n}${u.topic ? ' · ' + esc(u.topic) : ''}</span>
          <button class="link" data-action="mark" data-key="${u.key}" data-s="">בטל</button>
        </div>`).join('')}</details>` : ''}
      <div class="row course-links">
        ${httpsOnly(c.moodle) ? `<a class="link" href="${esc(c.moodle)}" target="_blank" rel="noopener">מודל ↗</a>` : ''}
        ${c.url ? `<a class="link" href="${esc(c.url)}" target="_blank" rel="noopener">שנתון ↗</a>` : ''}
      </div>
    </section>`;
  }).join('') + otherCard;
}

import { PRAYER_LABELS, planDay, prayerKey, prayerPrefs } from '../prayer.js';
import { DAY_LABELS, atHome, gapsOn, homeSession, inPersonRule, personalBetween, personalOn, sessionsBetween } from '../schedule.js';
import { allTasks, courseStyle, dayDiff, durLabel, durTag, esc, fmt, grp, hm, now, roomText, startOfDay, state, statusOf } from './common.js';

// Upcoming sessions (any group) whose material isn't marked done yet, plus exams.
export function openSessions(courses, to) {
  const t0 = now();
  const sessions = sessionsBetween(courses, t0, to)
    .filter((x) => !statusOf(x.unit.key))
    .map((x) => ({ ...x, start: x.occ.start }));
  const exams = allTasks(courses)
    .filter((t) => t.kind === 'exam' && t.dueDate && t.dueDate >= t0 && t.dueDate < to)
    .map((t) => ({ exam: t, course: courses.find((c) => c.code === t.course), start: t.dueDate }));
  const prayers = [];
  const prefs = prayerPrefs(state.progress);
  if (prefs.enabled) {
    for (let d = startOfDay(t0); d < to; d.setDate(d.getDate() + 1)) {
      // Today's prayers stay (dimmed after their time) until marked, so they can still be checked off.
      prayers.push(...planDay(state.sem, courses, new Date(d), prefs)
        .map((p) => ({ prayer: p, start: p.start, key: prayerKey(state.sem, p) }))
        .filter((x) => !statusOf(x.key) && (x.prayer.end > t0 || dayDiff(x.start) === 0)));
    }
  }
  const personal = personalBetween(state.sem, startOfDay(t0), to)
    .filter((x) => x.end > t0)
    .map((x) => ({ personal: x, start: x.start }));
  return [...sessions, ...exams, ...prayers, ...personal].sort((a, b) => a.start - b.start);
}

function personalRow({ personal: x }) {
  const t0 = now();
  const live = x.start <= t0 && t0 < x.end;
  return `<div class="slot personal ${live ? 'live' : ''}" style="--c:#64748b">
    <div class="slot-time">${hm(x.start)}<small>–${hm(x.end)}</small></div>
    <div class="slot-body">
      <div class="name">${esc(x.item.emoji || '📌')} ${esc(x.item.title)}${live ? ' <span class="pill live"><span class="live-dot" aria-hidden="true"></span>עכשיו</span>' : ''}</div>
      ${x.item.place ? `<div class="meta">📍 ${esc(x.item.place)}</div>` : ''}
    </div>
  </div>`;
}

function horizonEnd() {
  const end = startOfDay(now());
  end.setDate(end.getDate() + (state.horizon === 'week' ? 7 : 2));
  return end;
}

function prayerRow({ prayer: p, key }) {
  const t0 = now();
  const live = p.start <= t0 && t0 < p.end;
  const past = p.end <= t0;
  const today = dayDiff(p.start) === 0;
  const m = p.minyan;
  const clash = (o) => (o.overlap ? `חופף ${Math.round(o.overlap)} דק׳` : 'פנוי');
  const alts = p.alternatives
    .map((a) => `${a.minyan.sunsetOffset != null ? '≈' : ''}${hm(a.start)} ${esc(a.minyan.place)} (${clash(a)})`).join(' · ');
  return `<div class="slot prayer ${live ? 'live' : ''} ${past ? 'past' : ''}" style="--c:#64748b">
    <div class="slot-time">${m.sunsetOffset != null ? '≈' : ''}${hm(p.start)}</div>
    <div class="slot-body">
      <div class="name">🙏 ${PRAYER_LABELS[p.prayer]}${m.kind ? ` <span class="dur">${esc(m.kind)}</span>` : ''}</div>
      <div class="meta">📍 ${esc(m.place)}${m.note ? ` · ${esc(m.note)}` : ''}</div>
      <div class="pills"><span class="pill mine">${p.overlap ? `הכי פחות מתנגש (${Math.round(p.overlap)} דק׳)` : 'מתאים למערכת שלך'}</span>${live ? '<span class="pill live"><span class="live-dot" aria-hidden="true"></span>עכשיו</span>' : ''}</div>
      ${alts && !past ? `<div class="meta alts">חלופות: ${alts}</div>` : ''}
      ${today ? `<button class="mini-done" data-action="mark" data-key="${key}" data-s="done" data-label="🙏 ${PRAYER_LABELS[p.prayer]}">✓ סיימתי</button>` : ''}
    </div>
  </div>`;
}

export function slotRow(x) {
  if (x.gap) return gapRow(x);
  if (x.prayer) return prayerRow(x);
  if (x.personal) return personalRow(x);
  const c = x.course;
  if (x.exam) {
    // an exam of a course outside this semester (e.g. a second sitting of an earlier one) has no `c`
    return `<div class="slot exam" ${c ? courseStyle(c) : 'style="--c:#64748b"'}>
      <div class="slot-time">${x.exam.due.includes('T') ? hm(x.start) : 'כל היום'}</div>
      <div class="slot-body"><div class="name">📝 ${esc(x.exam.title)}${c ? ` <span class="course-tag colored" ${courseStyle(c)}>${c.emoji} <bdi>${esc(c.short)}</bdi></span>` : ''}</div></div>
    </div>`;
  }
  const t0 = now();
  const live = x.occ.start <= t0 && t0 < x.occ.end;
  const own = x.unit.own;
  const tags = [
    x.mine ? '<span class="pill mine">הקבוצה שלך</span>' : '',
    x.mine && homeSession(state.sem, state.progress, c.code, x.type.type, x.unit) ? '<span class="pill">🏠 בבית — הקלטה</span>' : '',
    x.mine && inPersonRule(state.sem, c.code, x.type.type, x.unit.n)
      ? `<span class="pill must">❗ ${esc(inPersonRule(state.sem, c.code, x.type.type, x.unit.n).label)} — חובת נוכחות</span>` : '',
    live ? '<span class="pill live"><span class="live-dot" aria-hidden="true"></span>עכשיו</span>' : '',
    !x.mine && own && own.start > x.occ.start ? `<span class="pill">בקבוצה שלך: ${fmt(own.start)}</span>` : '',
  ].join('');
  return `<div class="slot tappable ${x.mine ? 'mine' : ''} ${live ? 'live' : ''}" ${courseStyle(c)}
    data-action="unit-info" data-key="${x.unit.key}" role="button" tabindex="0" aria-haspopup="dialog">
    <div class="slot-time">${hm(x.occ.start)}<small>–${hm(x.occ.end)}</small></div>
    <div class="slot-body">
      <div class="name">${c.emoji} <bdi>${esc(c.short)}</bdi> · ${x.type.label} ${x.unit.n}${durTag(x.occ)}${x.unit.topic ? ` <span class="topic">${esc(x.unit.topic)}</span>` : ''}</div>
      <div class="meta">${x.group.lecturer ? esc(x.group.lecturer) + ' · ' : ''}קב׳ ${grp(x.group.code)}${roomText(x.occ)}</div>
      ${tags ? `<div class="pills">${tags}</div>` : ''}
      ${live ? `<button class="mini-done" data-action="mark" data-key="${x.unit.key}" data-s="done" data-label="${esc(`${c.short} · ${x.type.label} ${x.unit.n}`)}">✓ סיימתי</button>` : ''}
    </div>
  </div>`;
}

// "שעה ורבע", "45 דק׳", "שעתיים" …
function minutesLabel(min) {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  const hours = h === 0 ? '' : h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : `${h} שעות`;
  if (!m) return hours;
  if (!h) return `${m} דק׳`;
  const part = { 15: 'ורבע', 30: 'וחצי', 45: 'ושלושה רבעים' }[m] || `ו-${m} דק׳`;
  return `${hours} ${part}`;
}

// Gaps of the user's own day, as timetable items, with a catch-up suggestion that fits.
export function gapItems(courses, from, to) {
  const t0 = now();
  const owed = courses
    .flatMap((c) => c.types.flatMap((t) => t.units
      .filter((u) => u.available && !statusOf(u.key))
      .map((u) => ({ c, t, u, len: ((u.own || u.first).end - (u.own || u.first).start) / 60e3 }))))
    .sort((a, b) => a.u.first.end - b.u.first.end);
  const items = [];
  for (let d = startOfDay(from); d < to; d.setDate(d.getDate() + 1)) {
    if (atHome(state.progress, d)) continue; // nothing to bridge on a day at home
    for (const g of gapsOn(courses, new Date(d), 30, personalOn(state.sem, d))) {
      if (g.end <= t0) continue;
      const min = (g.end - g.start) / 60e3;
      const fit = owed.find((x) => x.len <= min);
      items.push({ gap: g, start: g.start, min, suggest: fit });
    }
  }
  return items;
}

function gapRow({ gap, min, suggest }) {
  const t0 = now();
  const live = gap.start <= t0 && t0 < gap.end;
  return `<div class="slot gap ${live ? 'live' : ''}">
    <div class="slot-time">${hm(gap.start)}<small>–${hm(gap.end)}</small></div>
    <div class="slot-body">
      <div class="name">☕ חלון של ${minutesLabel(min)}${live ? ' <span class="pill live"><span class="live-dot" aria-hidden="true"></span>עכשיו</span>' : ''}</div>
      ${suggest ? `<div class="meta">אפשר להשלים: ${suggest.c.emoji} <bdi>${esc(suggest.c.short)}</bdi> ${suggest.t.label} ${suggest.u.n} (${durLabel(suggest.u.own || suggest.u.first)})</div>` : ''}
    </div>
  </div>`;
}

export function viewSchedule(courses) {
  const list = [...openSessions(courses, horizonEnd()), ...gapItems(courses, now(), horizonEnd())]
    .sort((a, b) => a.start - b.start || (b.gap ? 1 : 0) - (a.gap ? 1 : 0));
  const days = new Map();
  for (const x of list) {
    const k = startOfDay(x.start).getTime();
    if (!days.has(k)) days.set(k, []);
    days.get(k).push(x);
  }
  const dayTitle = (d) => {
    const rel = { 0: 'היום', 1: 'מחר' }[dayDiff(d)];
    return `${rel ? rel + ' · ' : ''}יום ${DAY_LABELS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}`;
  };
  const toggle = `<div class="segmented">
      <button class="${state.horizon === 'short' ? 'active' : ''}" data-action="horizon" data-h="short">היום ומחר</button>
      <button class="${state.horizon === 'week' ? 'active' : ''}" data-action="horizon" data-h="week">7 ימים</button>
    </div>`;
  const body = days.size
    ? '<div class="sched-days">' + [...days.entries()].map(([k, items]) => `<section class="card day">
        <h2>${dayTitle(new Date(k))} <span class="h2-side"><small>${items.filter((x) => x.occ).length} מפגשים</small>
          <button class="link share-btn" data-action="share-day" data-day="${k}" title="שתף">↗ שתף</button></span></h2>
        ${items.map(slotRow).join('')}
      </section>`).join('') + '</div>'
    : '<div class="empty">אין מפגשים פתוחים בטווח הזה 🎉</div>';
  return `${toggle}
    <p class="help">כל ההרצאות והתרגולים בכל הקבוצות, לחומר שעוד לא סימנת כבוצע — כדי לבחור לאן ללכת השבוע.</p>
    ${body}`;
}

// One line on the to-do page: how many options today / tomorrow.
export function scheduleStrip(courses) {
  const end = startOfDay(now()); end.setDate(end.getDate() + 2);
  const list = openSessions(courses, end).filter((x) => x.occ);
  const today = list.filter((x) => dayDiff(x.start) === 0);
  const tomorrow = list.filter((x) => dayDiff(x.start) === 1);
  if (!list.length) return '';
  const nextOne = list[0];
  const live = nextOne.occ.start <= now();
  return `<button class="strip" data-tab-link="schedule">
    <span>📅 היום: <b>${today.length}</b> אפשרויות · מחר: <b>${tomorrow.length}</b></span>
    <span class="strip-next">${live ? 'עכשיו' : 'הבא'}: ${nextOne.course.emoji} ${esc(nextOne.course.short)} ${nextOne.type.label} ${nextOne.unit.n} ${hm(nextOne.occ.start)}${nextOne.mine ? ' (שלך)' : ''} <span class="chev" aria-hidden="true"></span></span>
  </button>`;
}

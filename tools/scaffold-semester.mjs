// Builds the skeleton of a new semester file from the Shnaton (HUJI course catalogue) — the part
// that is pure data: every group's weekly slots, rooms and lecturers, the semester's first and last
// teaching day, the days with no classes at all (holidays) and sessions the catalogue skips for one
// group (cancellations). What needs judgment — short names, Moodle links, rules, exams, topics,
// icsRules — is left for afterwards (ask Claude, with the course pages / emails).
//
//   node tools/scaffold-semester.mjs 2027B 67109=1-01,2-01 83335=1-01,2-03 80430
//
// <year><A|B>, then each course: code=own groups (lecture and recitation group codes, from the
// personal timetable; can be added later in myGroups). Writes semesters/<id>.json (never
// overwrites — use --stdout to print instead) and prints what to check.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { SHNATON_API } from '../shnaton.js';

const DAY = 864e5;
const TYPES = { 1: 'lecture', 2: 'recitation' };
const COLORS = ['#8b5cf6', '#0d9488', '#d97706', '#16a34a', '#dc2626', '#2563eb', '#db2777'];
const EMOJI = ['📘', '📗', '📙', '📕', '📓', '📔', '📒'];

const hhmm = (ms) => {
  const m = Math.round(ms / 60000);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
const ymd = (t) => new Date(t).toISOString().slice(0, 10);
const day = (s) => Date.parse(`${s}T00:00:00Z`);

// 2027 → "תשפ״ז" (Hebrew year of the academic year that ends in that civil year)
export function hebrewYear(civil) {
  let n = (civil + 3760) % 1000;
  const parts = [[400, 'ת'], [300, 'ש'], [200, 'ר'], [100, 'ק'], [90, 'צ'], [80, 'פ'], [70, 'ע'], [60, 'ס'], [50, 'נ'],
    [40, 'מ'], [30, 'ל'], [20, 'כ'], [10, 'י'], [9, 'ט'], [8, 'ח'], [7, 'ז'], [6, 'ו'], [5, 'ה'], [4, 'ד'], [3, 'ג'], [2, 'ב'], [1, 'א']];
  let out = '';
  for (const [v, l] of parts) while (n >= v) { out += l; n -= v; }
  out = out.replace('יה', 'טו').replace('יו', 'טז');
  return out.length > 1 ? `${out.slice(0, -1)}״${out.slice(-1)}` : `${out}׳`;
}

// "B220" → "B220 הנדסה"; a room with a Hebrew name ("ספרייה 44", "ברנדמן ב 103") stays as it is
const room = (r) => {
  const name = r?.name?.he || '';
  const building = r?.building?.name?.he || '';
  return building && name && !/[\u0590-\u05FF]/.test(name) ? `${name} ${building}` : name;
};
// academic titles only, as in the semester files: "פרופ׳ …", "ד״ר …" (no "מר" / "גב׳")
const TITLES = { 'פרופ': 'פרופ׳', 'ד"ר': 'ד״ר', 'ד״ר': 'ד״ר' };
const teacher = (t) => [TITLES[t.title?.he] || '', t.name?.he || `${t.hebrewFirstName || ''} ${t.hebrewLastName || ''}`.trim()]
  .filter(Boolean).join(' ');

/**
 * Pure: the semester skeleton from the API's answers.
 * @param {{ id: string, year: number, period: number }} sem
 * @param {{ code: string, groups: string[], course: any, apiGroups: any[] }[]} courses
 */
export function buildSemester(sem, courses) {
  const warnings = [];
  const sessions = []; // every weekly slot with its actual dates, for the holiday / cancellation pass
  const out = {
    id: sem.id,
    name: `סמסטר ${sem.period === 1 ? 'א׳' : 'ב׳'} ${hebrewYear(sem.year)}`,
    start: '', end: '',
    shnatonYear: sem.year,
    noClass: [], cancellations: [], extras: [], missed: [], dayNotes: [], roomChanges: [],
    tasks: [], generatedTasks: [], icsRules: [],
    courses: [],
  };
  courses.forEach(({ code, groups: mine, course, apiGroups }, i) => {
    if (!course) { warnings.push(`${code}: לא נמצא בשנתון ${sem.year}`); return; }
    const groups = (apiGroups || []).filter((g) => g.period === sem.period || g.period === 3);
    if (!groups.length) { warnings.push(`${code}: אין קבוצות בסמסטר הזה בשנתון`); return; }
    const c = {
      code,
      name: course.name?.he || code,
      short: course.name?.he || code, // → shorten by hand
      emoji: EMOJI[i % EMOJI.length],
      color: COLORS[i % COLORS.length],
      url: `https://shnaton.huji.ac.il/course/${code}`,
      moodle: '',
      myGroups: {},
      groups: [],
      info: [`${course.academicPoints} נ״ז${course.courseStructureType ? ` · ${course.courseStructureType}` : ''}`],
    };
    for (const g of groups.sort((a, b) => a.code.localeCompare(b.code))) {
      const type = TYPES[g.studySessionTypeCode] || 'lecture';
      const teachers = [...new Set(g.studySessions.flatMap((s) => (s.displayTeachers || s.teachers || []).map(teacher)))];
      // a slot without a teacher next to ones with a teacher is a quiz / exam hour the catalogue
      // lists weekly (e.g. Tuesdays 09:00–09:45 for the whole course), not a class
      const weekly = g.studySessions.filter((s) => s.dayOfWeek != null && s.startTime != null);
      const taught = weekly.some((s) => (s.teachers || []).length);
      for (const s of weekly) {
        if (taught && !(s.teachers || []).length) {
          warnings.push(`${code} ${g.code}: מפגש קבוע בלי מרצה (יום ${'אבגדהוש'[s.dayOfWeek]}׳ ${hhmm(s.startTime)}–${hhmm(s.endTime)}) — כנראה שעת בחנים, לא נכנס`);
        }
      }
      const slots = weekly
        .filter((s) => !taught || (s.teachers || []).length)
        .map((s) => {
          const dates = (s.studySessionSchedules || []).map((d) => d.date?.slice(0, 10)).filter(Boolean).sort();
          sessions.push({ course: code, group: g.code, day: s.dayOfWeek, start: hhmm(s.startTime), dates });
          for (const d of s.studySessionSchedules || []) {
            if (d.startTime != null || d.roomId) warnings.push(`${code} ${g.code}: ב-${d.date?.slice(0, 10)} בשעה/בחדר אחר — לבדוק`);
          }
          return { day: s.dayOfWeek, start: hhmm(s.startTime), end: hhmm(s.endTime), room: room(s.displayRoom || s.room) };
        })
        .sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));
      if (!slots.length) { warnings.push(`${code} ${g.code}: אין מפגשים קבועים בשנתון — דילגתי`); continue; }
      c.groups.push({ code: g.code, type, lecturer: teachers.join(' / '), slots });
    }
    for (const code2 of mine) {
      const g = c.groups.find((x) => x.code === code2);
      if (!g) warnings.push(`${code}: הקבוצה ${code2} לא נמצאה`);
      else if (c.myGroups[g.type]) warnings.push(`${code}: שתי קבוצות ${g.type} — השארתי את ${c.myGroups[g.type]}`);
      else c.myGroups[g.type] = g.code;
    }
    if (!c.myGroups.lecture && c.groups.some((g) => g.type === 'lecture')) warnings.push(`${code}: חסרה קבוצת ההרצאה שלך (myGroups)`);
    if (!c.myGroups.recitation && c.groups.some((g) => g.type === 'recitation')) warnings.push(`${code}: חסרה קבוצת התרגול שלך (myGroups)`);
    out.courses.push(c);
  });

  // The semester runs from the first to the last meeting of any group.
  const all = sessions.flatMap((s) => s.dates).sort();
  out.start = all[0] || '';
  out.end = all[all.length - 1] || '';

  // A weekly slot "should" meet every 7 days between its first and last date. A date missing in
  // every slot that should meet on it is a day with no classes (holiday); a date missing in only
  // some is a cancellation of those groups. Groups that start late get "from".
  const expected = (s) => {
    const out2 = [];
    if (!s.dates.length) return out2;
    for (let t = day(s.dates[0]); t <= day(s.dates[s.dates.length - 1]); t += 7 * DAY) out2.push(ymd(t));
    return out2;
  };
  const due = new Map(); // date → [{ session, held }]
  for (const s of sessions) {
    const held = new Set(s.dates);
    for (const d of expected(s)) {
      if (!due.has(d)) due.set(d, []);
      due.get(d).push({ s, held: held.has(d) });
    }
  }
  const off = [];
  for (const [d, list] of [...due].sort()) {
    const missing = list.filter((x) => !x.held);
    if (!missing.length) continue;
    if (missing.length === list.length && list.length >= 2) off.push(d);
    else for (const { s } of missing) out.cancellations.push({ course: s.course, group: s.group, date: d, start: s.start, note: 'לא מופיע בשנתון' });
  }
  // consecutive off days (a week of Hanukkah) → one range; the reason is filled in by hand
  for (const d of off) {
    const last = out.noClass[out.noClass.length - 1];
    if (last && day(d) - day(last.to) <= 7 * DAY && !hasMeetingBetween(sessions, last.to, d)) last.to = d;
    else out.noClass.push({ from: d, to: d, reason: '' });
  }
  for (const c of out.courses) {
    for (const g of c.groups) {
      const first = sessions.filter((s) => s.course === c.code && s.group === g.code).map((s) => s.dates[0]).filter(Boolean).sort()[0];
      if (first && day(first) - day(out.start) >= 7 * DAY) g.from = first;
    }
  }
  return { semester: out, warnings };
}

// any meeting at all strictly between two off days (then they're separate holidays)
const hasMeetingBetween = (sessions, a, b) => sessions.some((s) => s.dates.some((d) => d > a && d < b));

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/^.*\//, ''))) {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const toStdout = process.argv.includes('--stdout');
  const m = (args.shift() || '').match(/^(\d{4})([AB])$/);
  if (!m || !args.length) {
    console.error('usage: node tools/scaffold-semester.mjs 2027B 67109=1-01,2-01 83335=1-01,2-03 … [--stdout]');
    process.exit(1);
  }
  const sem = { id: `${m[1]}${m[2]}`, year: +m[1], period: m[2] === 'A' ? 1 : 2 };
  const file = new URL(`../semesters/${sem.id}.json`, import.meta.url);
  if (!toStdout && existsSync(file)) {
    console.error(`semesters/${sem.id}.json already exists — not overwriting (use --stdout to compare).`);
    process.exit(1);
  }
  const specs = args.map((a) => { const [code, groups = ''] = a.split('='); return { code, groups: groups.split(',').filter(Boolean) }; });
  for (const s of specs) s.course = (await getJson(`${SHNATON_API}/courses/code/${s.code}?year=${sem.year}`))[0] || null;
  const ids = specs.filter((s) => s.course).map((s) => s.course.id);
  const groups = ids.length ? await getJson(`${SHNATON_API}/courses/groups-with-sessions?year=${sem.year}&courseIds=${ids.join(',')}`) : {};
  for (const s of specs) s.apiGroups = s.course ? groups[s.course.id] || [] : [];
  const { semester, warnings } = buildSemester(sem, specs);
  const json = JSON.stringify(semester, null, 1);
  if (toStdout) console.log(json);
  else {
    writeFileSync(file, json + '\n');
    const index = JSON.parse(readFileSync(new URL('../semesters/index.json', import.meta.url), 'utf8'));
    console.error(`Wrote semesters/${sem.id}.json: ${semester.courses.length} courses, ${semester.courses.reduce((n, c) => n + c.groups.length, 0)} groups, `
      + `${semester.start} – ${semester.end}, ${semester.noClass.length} breaks, ${semester.cancellations.length} cancellations.`);
    if (!index.semesters.some((s) => s.id === sem.id)) console.error(`Not in semesters/index.json yet — add { "id": "${sem.id}", "name": "${semester.name}", "start": "${semester.start}" } when it's ready.`);
  }
  console.error(warnings.length ? `To check:\n- ${warnings.join('\n- ')}` : 'Nothing to check.');
  console.error('Left for afterwards: short names, emoji/colours, Moodle links, holiday names, exams and tasks, course rules (info), topics, icsRules, panopto.');
}

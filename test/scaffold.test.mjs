import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSemester, hebrewYear } from '../tools/scaffold-semester.mjs';

const H = 3600e3;
const weekly = (from, weeks, skip = []) => Array.from({ length: weeks }, (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 7 * 864e5).toISOString().slice(0, 10))
  .filter((d) => !skip.includes(d)).map((d) => ({ date: `${d}T00:00:00` }));
const session = (day, start, end, dates, teachers = [{ title: { he: 'מר' }, name: { he: 'דנה כהן' } }], room = { name: { he: 'B220' }, building: { name: { he: 'הנדסה' } } }) =>
  ({ dayOfWeek: day, startTime: start * H, endTime: end * H, teachers, room, studySessionSchedules: dates });

test('scaffold: groups, slots, rooms, titles, holidays and cancellations from the catalogue', () => {
  // Sundays from 11.10 for 10 weeks; 6.12 (week 9) is Hanukkah for everyone; group 2-02 also skips 1.11
  const sun = (skip = []) => weekly('2026-10-11', 10, ['2026-12-06', ...skip]);
  const mon = weekly('2026-10-12', 10, ['2026-12-07']);
  const course = { id: 1, name: { he: 'מבני נתונים' }, academicPoints: 4 };
  const apiGroups = [
    { code: '1-01', period: 1, studySessionTypeCode: '1', studySessions: [
      session(0, 14, 15.75, sun(), [{ title: { he: 'פרופ' }, name: { he: 'לאו יוסקוביץ' } }], { name: { he: 'אודיטוריום הנדסה' }, building: { name: { he: 'הנדסה' } } }),
      session(2, 9, 9.75, weekly('2026-10-13', 10), []), // quiz hour: no teacher
    ] },
    { code: '2-01', period: 1, studySessionTypeCode: '2', studySessions: [session(1, 10, 11.75, mon)] },
    { code: '2-02', period: 1, studySessionTypeCode: '2', studySessions: [session(0, 16, 17.75, sun(['2026-11-01']))] },
    { code: '2-03', period: 1, studySessionTypeCode: '2', studySessions: [session(1, 12, 13.75, weekly('2026-10-26', 8, ['2026-12-07']))] },
    { code: '1-02', period: 2, studySessionTypeCode: '1', studySessions: [session(3, 10, 11.75, weekly('2027-03-10', 10))] }, // semester B
  ];
  const { semester: s, warnings } = buildSemester({ id: '2027A', year: 2027, period: 1 }, [{ code: '67109', groups: ['1-01', '2-02'], course, apiGroups }]);
  assert.equal(s.name, 'סמסטר א׳ תשפ״ז');
  assert.equal(s.start, '2026-10-11');
  const c = s.courses[0];
  assert.deepEqual(c.myGroups, { lecture: '1-01', recitation: '2-02' });
  assert.deepEqual(c.groups.map((g) => g.code), ['1-01', '2-01', '2-02', '2-03']); // not semester B's 1-02
  const lecture = c.groups[0];
  assert.deepEqual(lecture.slots, [{ day: 0, start: '14:00', end: '15:45', room: 'אודיטוריום הנדסה' }]); // no quiz hour
  assert.equal(lecture.lecturer, 'פרופ׳ לאו יוסקוביץ');
  assert.equal(c.groups[1].lecturer, 'דנה כהן'); // "מר" dropped
  assert.equal(c.groups[1].slots[0].room, 'B220 הנדסה');
  assert.equal(c.groups[3].from, '2026-10-26'); // starts two weeks late
  assert.deepEqual(s.noClass.map((n) => [n.from, n.to]), [['2026-12-06', '2026-12-07']]);
  assert.deepEqual(s.cancellations.map((x) => [x.group, x.date]), [['2-02', '2026-11-01']]);
  assert.ok(warnings.some((w) => w.includes('בלי מרצה')));
});

test('hebrewYear', () => {
  assert.equal(hebrewYear(2027), 'תשפ״ז');
  assert.equal(hebrewYear(2016), 'תשע״ו');
  assert.equal(hebrewYear(2015), 'תשע״ה');
});

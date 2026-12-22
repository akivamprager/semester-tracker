// "Check mail": prints what arrived in the sync gist — course emails (full text), Moodle and
// catalogue changes — then the open deadlines and the health of the background services.
// Read-only: nothing is changed or marked as read. For the maintainer (or an AI assistant) to go
// through and then update semesters/<id>.json; the routine is in AGENTS.md.
//
//   node tools/inbox.mjs                 the last 7 days
//   node tools/inbox.mjs 2026-12-22      since a date (or a full ISO time)
//
// Uses the GitHub CLI's login (gh auth login). Prints private mail — never run it in the public
// GitHub job, and don't commit its output.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { computeUnits, mergeTasks } from '../schedule.js';
import { activeNotices, maintenanceNotices } from '../maintenance.js';
import { GIST_DESC } from '../sync.js';

const DAY = 864e5;
const now = new Date();
const since = process.argv[2] ? new Date(process.argv[2]) : new Date(+now - 7 * DAY);
if (isNaN(+since)) { console.error('usage: node tools/inbox.mjs [YYYY-MM-DD]'); process.exit(1); }

const token = execSync('gh auth token', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
const get = async (url) => {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  return res;
};
// the oldest gist with the description, like the app and the job
const list = await (await get('https://api.github.com/gists?per_page=100')).json();
const mine = list.filter((g) => g.description === GIST_DESC).sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
if (!mine) throw new Error('Sync gist not found');
const gist = await (await get(`https://api.github.com/gists/${mine.id}`)).json();
const file = async (name) => {
  const f = gist.files[name];
  if (!f) return {};
  return f.truncated ? (await get(f.raw_url)).json() : JSON.parse(f.content);
};
const [mail, progress] = [await file('mail.json'), await file('progress.json')];

const index = JSON.parse(readFileSync(new URL('../semesters/index.json', import.meta.url), 'utf8'));
const sem = JSON.parse(readFileSync(new URL(`../semesters/${index.default}.json`, import.meta.url), 'utf8'));
const short = (code) => sem.courses.find((c) => c.code === code)?.short || code || '';
const local = (d) => new Date(d).toLocaleString('sv-SE', { timeZone: 'Asia/Jerusalem' }).slice(0, 16);

console.log(`# Emails since ${local(since)} (the script last read Gmail: ${mail.checkedAt ? local(mail.checkedAt) : 'never'})`);
for (const m of (mail.messages || []).filter((x) => new Date(x.date) > since).sort((a, b) => a.date.localeCompare(b.date))) {
  const parts = (m.text || '').split('-'.repeat(69)); // Moodle forum mail: header / post / footer
  const body = (parts.length > 2 ? parts[1] : m.text || '').split('\n').filter((l) => l.trim()).join('\n');
  console.log(`\n## ${local(m.date)} | ${m.fromName || m.from} | ${m.subject}\n${body}`);
}

console.log('\n# Moodle and catalogue changes');
const entries = Object.entries(progress).filter(([k, v]) => k.startsWith(`${sem.id}/inbox/`) && !k.includes('/inbox/mail-') && new Date(v.d?.at) > since);
for (const [, { d }] of entries.sort((a, b) => a[1].d.at.localeCompare(b[1].d.at))) console.log(`${local(d.at)} | ${short(d.course)} | ${d.text}`);

console.log('\n# Deadlines and exams: a week back, three weeks ahead');
const courses = computeUnits(sem, now);
for (const t of mergeTasks(sem, courses, progress, now)
  .filter((x) => x.kind !== 'practice' && x.dueDate && Math.abs(+x.dueDate - +now - 7 * DAY) < 14 * DAY)
  .sort((a, b) => +a.dueDate - +b.dueDate)) {
  console.log(`${t.done ? 'done' : 'OPEN'} | ${t.due} | ${short(t.course)} | ${t.title} | ${t.id}`);
}

console.log('\n# Background services');
for (const [k, v] of Object.entries(progress)) if (k.startsWith('status/')) console.log(k.slice(7), JSON.stringify(v.d));
for (const n of activeNotices(maintenanceNotices(sem, index, progress, now), progress, now)) console.log('🔧', n.title);

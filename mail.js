// Course emails → the in-app notification center. The Google Apps Script
// (tools/google-apps-script.gs → checkMail) copies new emails from the Moodle / university
// senders into the sync gist file mail.json; tools/morning.mjs turns new ones into inbox
// entries (and a push). Pure: testable in node.
//
// mail.json = { checkedAt, messages: [{ id, from, fromName, subject, date, text }] }
// Inbox entry: <sem>/inbox/mail-<id> = { s: 'set', d: { kind: 'mail', v, icon, text, body, link, from, course, at, read } }

import { parseSubmission, matchSubmission } from './insights.js';
import { cleanTitle } from './ics.js';
import { INBOX_READ_DAYS } from './sync.js';

export const MAIL_FILE = 'mail.json';
const MOODLE_SENDER = 'noreply@moodle.huji.ac.il';
const PUSH_WITHIN_MS = 24 * 3600e3; // older messages (first run, late job) arrive silently
// Bump when the way entries are built changes: existing entries are rebuilt (read/hidden kept).
const MAIL_FORMAT = 2;

const SENDER_LABELS = {
  [MOODLE_SENDER]: 'מודל',
  'do_not_reply@savion.huji.ac.il': 'האוניברסיטה',
  'estii@savion.huji.ac.il': 'מזכירות הוראה',
};

// Automatic Moodle mails that are never course news (and may hold an IP address).
const NOISE = /כניסה חדשה לחשבון|new sign-?in|מועד הפעילויות הבאות מתקרב|upcoming activities/i;
export const isNoise = (m) => NOISE.test(m.subject || '');

// The course an email is about: a course number anywhere, else the course name in the subject.
export function mailCourse(sem, msg) {
  const text = `${msg.subject}\n${msg.text || ''}`;
  const byCode = sem.courses.find((c) => text.includes(c.code));
  if (byCode) return byCode.code;
  const byName = sem.courses.find((c) => msg.subject.includes(c.name) || msg.subject.includes(c.short));
  return byName?.code || '';
}

// Moodle wraps plain text at ~40 Hebrew characters; join those lines back into paragraphs.
function unwrap(text) {
  const lines = text.split('\n');
  const out = [];
  for (const line of lines) {
    const prev = out[out.length - 1];
    const startsItem = /^\s*([*•\-–]|\d+[.)]|[א-ת][.)'׳])\s?/.test(line);
    if (prev && prev.trim().length >= 28 && line.trim() && !startsItem && !/[:]$/.test(prev.trim())) {
      out[out.length - 1] = `${prev.trimEnd()} ${line.trim()}`;
    } else {
      out.push(line);
    }
  }
  return out.join('\n');
}

// The readable part of an email + a link to the post (Moodle forum mails).
export function mailBody(m) {
  let text = (m.text || '').replace(/\r/g, '');
  let link = '';
  const parts = text.split(/^-{20,}\s*$/m);
  if (m.from === MOODLE_SENDER && parts.length >= 2) {
    // forum mail: header (course -> forum -> subject, link, author) | post | footer
    link = parts[0].match(/https:\/\/moodle\.huji\.ac\.il\/\S*discuss\.php\S*/)?.[0] || '';
    text = parts[1];
  } else {
    // assignment mails etc.: "Links:\n------\n[1] url" at the end
    const [body, links] = text.split(/^Links:\s*$/m);
    link = links?.match(/https:\/\/\S+/)?.[0] || '';
    text = body;
  }
  text = text
    .replace(/\*([^*\n]+)\*/g, '$1') // *bold* markers
    .replace(/^[ \t ]+$/gm, '')
    .replace(/[ \t]+$/gm, '');
  text = unwrap(text).replace(/\n{3,}/g, '\n\n').trim();
  return { body: text, link };
}

// ---------- direct links to assignments ----------
// Moodle's emails carry an activity's own page — due reminders, the weekly "to submit" list,
// submission confirmations, "quiz opens" — while the calendar export only gives its day.
// Returns [{ course, name, url }].
const ACTIVITY_URL = /https:\/\/moodle\.huji\.ac\.il\/[\w-]+\/mod\/(?:assign|quiz)\/view\.php\?id=\d+/g;
export function assignmentLinks(m) {
  if (m.from !== MOODLE_SENDER) return [];
  const urls = (m.text || '').match(ACTIVITY_URL) || [];
  if (!urls.length) return [];
  const flat = (m.text || '').replace(/\s+/g, ' ');
  // the weekly list: "* NAME בקורס 80430_1 - …", one link per item, in order
  const items = [...flat.matchAll(/\* (.+?) בקורס (\d{5})/g)];
  if (items.length) return items.filter((_, i) => urls[i]).map((x, i) => ({ course: x[2], name: x[1], url: urls[i] }));
  const one = flat.match(/המטלה (.+?) בקורס (\d{5})/) // due reminder
    || flat.match(/The quiz (.+?) in course (\d{5})/i); // quiz opens
  if (one) return [{ course: one[2], name: one[1], url: urls[0] }];
  const sub = parseSubmission(m); // "אישור הגשת המטלה 'X'"
  return sub?.course ? [{ course: sub.course, name: sub.name, url: urls[0] }] : [];
}

const norm = (s) => cleanTitle(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

// The task an activity belongs to: through the semester's Moodle rules (e.g. "C LAB WEEK 4"
// → 67315-lab-4), else the one task of that course with the same name.
export function linkedTask(sem, found, tasks) {
  for (const r of sem.icsRules || []) {
    if (!r.task || r.field !== 'due') continue;
    const re = new RegExp(r.match, 'i');
    const g = `${found.name} closes`.match(re) || `${found.name} is due`.match(re);
    if (!g) continue;
    const id = r.task.replace(/\{(\d)\}/g, (_, n) => g[n]);
    return tasks.find((t) => t.id === id) || null;
  }
  const same = tasks.filter((t) => t.course === found.course && norm(t.title) === norm(found.name));
  return same.length === 1 ? same[0] : null;
}

// New (or outdated) inbox entries. Emails about one of the courses are "loud" (unread +
// push if recent); everything else (general university mail, last year's courses) is
// listed already read, without a push. Noise is hidden.
// tasks (optional, merged tasks): a Moodle "assignment submitted" email marks its task done.
export function mailInboxUpdates(sem, mail, progress, now, tasks = []) {
  const updates = {};
  const notify = [];
  for (const m of mail.messages || []) {
    const key = `${sem.id}/inbox/mail-${m.id}`;
    const prev = progress[key]?.d;
    if (prev && prev.v === MAIL_FORMAT) continue;
    // past the inbox's keep window (sync.js drops read ones): don't bring it back as new
    if (!prev && +now - Date.parse(m.date) > INBOX_READ_DAYS * 864e5) continue;
    const course = mailCourse(sem, m);
    const moodle = m.from === MOODLE_SENDER;
    const noise = isNoise(m);
    // also a course outside this semester with an exam still ahead (e.g. a second sitting)
    const other = course ? '' : (m.subject || '').match(/(?<!\d)\d{5}(?!\d)/)?.[0];
    const examAhead = !!other && tasks.some((t) => t.kind === 'exam' && t.course === other && t.dueDate > now);
    const loud = (!!course || examAhead) && !noise;
    const { body, link } = mailBody(m);
    // a submission confirmation: tick the task (only when the email is new, so a later
    // un-tick by the user is never overridden)
    const submitted = !prev && parseSubmission(m);
    const task = submitted && matchSubmission(submitted, tasks.filter((t) => !updates[`${sem.id}/task/${t.id}`]), m.date);
    if (task) updates[`${sem.id}/task/${task.id}`] = { s: 'done', t: +now };
    updates[key] = {
      s: 'set',
      t: +now,
      d: {
        kind: 'mail',
        v: MAIL_FORMAT,
        icon: task ? '✅' : moodle ? '📢' : '🏛️',
        text: task ? `הוגש: ${task.title} — סומן כבוצע`
          : (m.subject || '(ללא נושא)').replace(/^\d{5}(_\d+)?-[^:]*:\s*/, ''), // course prefix → tag
        body,
        link,
        from: SENDER_LABELS[m.from] || m.fromName || m.from,
        course,
        at: m.date,
        read: !!prev?.read || !loud || !!task, // a confirmation is news only to the task list
        ...(noise || prev?.hidden ? { hidden: true } : {}),
      },
    };
    if (!prev && loud && !task && +now - +new Date(m.date) < PUSH_WITHIN_MS) notify.push({ subject: updates[key].d.text, course });
  }
  // direct links (every email each time, so new tasks pick up links from older emails); a link
  // the user pasted is kept, only Moodle's calendar-day link (or none) is replaced
  const linked = new Set();
  for (const m of mail.messages || []) {
    for (const found of assignmentLinks(m)) {
      const t = linkedTask(sem, found, tasks);
      if (!t || linked.has(t.id) || t.url === found.url || (t.url && !t.url.includes('/calendar/view.php'))) continue;
      linked.add(t.id);
      const k = `${sem.id}/taskdata/${t.id}`;
      updates[k] = { s: 'set', t: +now, d: { ...(progress[k]?.d || {}), url: found.url } };
    }
  }
  return { updates, notify };
}

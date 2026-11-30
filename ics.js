// Moodle calendar export (.ics) → task changes. Pure, so it's testable in node.
//
// Each event becomes a task with id `ics-<moodle event id>`, unless a semester `icsRules`
// entry says otherwise:
//   { "match": "regex", "ignore": true }                         skip the event
//   { "match": "regex", "task": "67315-lab-{1}", "field": "due" } set a field of an
//      existing task ({1} = first regex group); field is "due" or "showFrom"
// Without a rule, only deadline events are imported: "X is due" / "X closes", or Moodle's
// Hebrew "יש להגיש את 'X'" / "X נסגר". With { now }, upcoming `ics-` tasks that are no longer
// in the export (deleted in Moodle) are removed.

const p2 = (n) => String(n).padStart(2, '0');
const localStamp = (d) =>
  `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;

function parseIcsDate(value) {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h = '23', mi = '59', s = '00', z] = m;
  return z
    ? new Date(Date.UTC(+y, mo - 1, +d, +h, +mi, +s))
    : new Date(+y, mo - 1, +d, +h, +mi, +s);
}

const unescapeText = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

export function parseIcs(text) {
  const lines = text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const events = [];
  let ev = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') ev = {};
    else if (line === 'END:VEVENT') { if (ev) events.push(ev); ev = null; }
    else if (ev) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const name = line.slice(0, i).split(';')[0];
      const value = line.slice(i + 1);
      if (name === 'UID') ev.uid = value;
      if (name === 'SUMMARY') ev.summary = unescapeText(value).trim();
      if (name === 'CATEGORIES') ev.category = unescapeText(value);
      if (name === 'DTSTART') ev.start = parseIcsDate(value);
    }
  }
  return events.filter((e) => e.uid && e.summary && e.start);
}

// The assignment name from a Moodle deadline event, or null if it isn't one.
export function deadlineTitle(summary) {
  const m = summary.match(/^(.+?)\s+(?:is due|closes)$/i)
    || summary.match(/^יש להגיש את\s+['"׳״‘’“”](.+?)['"׳״‘’“”]\s*$/)
    || summary.match(/^(.+?)\s+נסגר(?:ת)?$/);
  return m ? m[1].trim() : null;
}

export const cleanTitle = (summary) =>
  (deadlineTitle(summary) ?? summary)
    .replace(/\s+\d{4}-\d{2}\b/g, '')
    .trim();

// Moodle's calendar on the event's day, scrolled to it ("עבור לפעילות" opens the assignment).
// The export has no link of its own; the site comes from the UID ("54051@moodle.huji.ac.il/2026-27").
export function moodleUrl(ev) {
  const m = (ev.uid || '').match(/^(\d+)@([a-z0-9.-]+)(\/[\w-]+)?$/i);
  if (!m || !/(^|\.)huji\.ac\.il$/i.test(m[2])) return null;
  return `https://${m[2]}${m[3] || ''}/calendar/view.php?view=day&time=${Math.floor(ev.start / 1000)}#event_${m[1]}`;
}
// a link the user pasted (anything but our calendar link) is kept
const autoUrl = (url) => !url || url.includes('/calendar/view.php');

// Returns [{ id, d }] — task data to merge into `<sem>/taskdata/<id>`:
// for new tasks the full task, for existing tasks only the changed date field.
// A course's own deadline rule over Moodle's time, e.g. Intro to EE "Sunday 23:59" while Moodle
// shows Monday 23:59 or Monday 12:59: the given weekday/time closest to Moodle's time.
//   "dueRules": [{ "course", "weekday" (0 = Sunday), "time": "HH:MM", "from": "YYYY-MM-DD", "note" }]
// (only for deadlines from `from` on — earlier ones followed the old rule)
export function ruleDue(start, rule) {
  const [h, m] = rule.time.split(':').map(Number);
  let best = null;
  for (let k = -7; k <= 7; k++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + k, h, m);
    if (d.getDay() !== rule.weekday) continue;
    if (!best || Math.abs(+d - +start) < Math.abs(+best - +start)) best = d;
  }
  return best;
}

export function icsTaskChanges(sem, events, existingTasks, { now } = /** @type {{ now?: Date }} */ ({})) {
  const courseCodes = new Set(sem.courses.map((c) => c.code));
  const byId = new Map(existingTasks.map((t) => [t.id, t]));
  // deleted tasks never reach existingTasks (merged task lists leave them out)
  const deleted = new Map((sem.tasks || []).filter((t) => t.deleted).map((t) => [t.id, t]));
  const changes = [];
  for (const ev of events) {
    const rule = (sem.icsRules || []).find((r) => new RegExp(r.match).test(ev.summary));
    if (rule?.ignore) continue;
    if (rule?.task) {
      const stamp = localStamp(ev.start);
      const groups = ev.summary.match(new RegExp(rule.match));
      const id = rule.task.replace(/\{(\d)\}/g, (_, n) => groups[n]);
      const current = byId.get(id)?.[rule.field];
      const currentStamp = current instanceof Date ? localStamp(current) : current;
      if (!byId.has(id)) continue;
      const d = {};
      if (currentStamp !== stamp) d[rule.field] = stamp;
      const url = rule.field === 'due' ? moodleUrl(ev) : null;
      if (url && autoUrl(byId.get(id).url) && byId.get(id).url !== url) d.url = url;
      if (Object.keys(d).length) changes.push({ id, d });
      continue;
    }
    if (deadlineTitle(ev.summary) === null) continue;
    const course = ev.category?.match(/^(\d{5})/)?.[1];
    if (!courseCodes.has(course)) continue;
    const id = 'ics-' + ev.uid.split('@')[0];
    const dueRule = (sem.dueRules || []).find((r) => r.course === course
      && (!r.from || ev.start >= new Date(`${r.from}T00:00:00`)));
    const stamp = dueRule ? localStamp(ruleDue(ev.start, dueRule)) : localStamp(ev.start);
    const existing = byId.get(id);
    const url = moodleUrl(ev);
    const gone = deleted.get(id) || (existing?.deleted ? existing : null);
    if (gone) {
      // Deleted in Moodle earlier and published again: only with a new, upcoming date (an
      // outdated export still holding the deleted copy must not bring it back).
      // judged by Moodle's own date (before any course rule): a re-publish changes it, an old copy doesn't
      if (gone.due !== localStamp(ev.start) && (!now || ev.start > now)) {
        changes.push({ id, d: { course, title: cleanTitle(ev.summary), kind: 'hw', due: stamp, note: 'פורסם מחדש במודל', url, deleted: false } });
      }
    } else if (!existing) {
      changes.push({ id, d: { course, title: cleanTitle(ev.summary), kind: 'hw', due: stamp, note: 'מהמודל', url } });
    } else {
      const d = {};
      if (existing.due !== stamp) d.due = stamp;
      if (url && autoUrl(existing.url) && existing.url !== url) d.url = url;
      if (Object.keys(d).length) changes.push({ id, d });
    }
  }
  // Deleted in Moodle: an upcoming `ics-` task inside the export's time window that the export
  // no longer contains. (Past ones are kept — the export only reaches a few days back.)
  if (now) {
    const inFeed = new Set(events.map((ev) => 'ics-' + ev.uid.split('@')[0]));
    const windowEnd = Math.max(...events.map((ev) => +ev.start));
    for (const t of existingTasks) {
      if (t.id.startsWith('ics-') && !t.deleted && !inFeed.has(t.id)
        && t.dueDate && t.dueDate > now && +t.dueDate <= windowEnd) {
        changes.push({ id: t.id, d: { deleted: true } });
      }
    }
  }
  return changes;
}

// Runs from .github/workflows/morning.yml. On every run:
//   1. Moodle (if MOODLE_ICS_URL is set): fetch the calendar export, compare it with the
//      previous fetch (gist file moodle-feed.json) → messages in the app's notification
//      center + a push; and apply the task changes (new / moved / deleted assignments).
//   1b. Course emails (gist file mail.json, filled by the Google Apps Script) → notification
//      center + a push. Only counts are logged (the repo, and so its logs, are public).
//   1c. Panopto (if the PANOPTO_* secrets and the token file exist): match each course
//      folder's recordings to sessions → progress <sem>/rec/<course> (links in the app).
//   2. Keep the subscription calendar (calendar.ics) current.
//   3. Once a day after 07:00: the morning summary push.
// Progress, subscriptions and snapshots live in the private sync gist.
// Env: GIST_TOKEN, VAPID_PRIVATE_KEY, MOODLE_ICS_URL (optional), TZ=Asia/Jerusalem,
//      FORCE=true (send the morning summary now), EVENT (push = calendar only).
import { readFileSync } from 'node:fs';
import webpush from 'web-push';
import { dailySummary, morningTitle } from '../summary.js';
import { ymd, computeUnits, mergeTasks } from '../schedule.js';
import { buildCalendar, CALENDAR_FILE } from '../calendar.js';
import { parseIcs, icsTaskChanges } from '../ics.js';
import { feedSnapshot, diffFeeds, diffMessages, INBOX_PREFIX } from '../moodle.js';
import { MAIL_FILE, mailInboxUpdates } from '../mail.js';
import { matchRecordings, recKey } from '../recordings.js';
import { WIDGET_FILE, buildWidget, widgetFile, sameWidget } from '../widget.js';
import { TOKEN_FILE, encrypt, decrypt, refreshToken, folderSessions } from './panopto-lib.mjs';
import { merge } from '../sync.js';
import { isShabbat } from '../prayer.js';
import { RELAY_FILE, isUnreachable, pickRelay } from '../relay.js';
import { SHNATON_FILE, SHNATON_API, courseSnapshot, diffShnaton, keepPlausible } from '../shnaton.js';
import { maintenanceNotices, activeNotices, noticesToPush } from '../maintenance.js';

const SEND_HOUR = 7;
const SEND_UNTIL = 11; // a "good morning" summary arriving later than this is useless
// private gist (progress, subscriptions, emails, tokens) / published gist (calendar + widget
// summary only — its address is the shared calendar link). See sync.js.
const GIST_DESC = 'semester-tracker-progress';
const PUBLISHED_DESC = 'semester-tracker-published';
const FEED_FILE = 'moodle-feed.json';
const SITE = 'https://akivamprager.github.io/semester-tracker/';
const force = process.env.FORCE === 'true';
// On a push (schedule data changed) only the calendar is refreshed, no notification.
const calendarOnly = process.env.EVENT === 'push';

async function gh(path, opts = {}) {
  const res = await fetch('https://api.github.com' + path, {
    ...opts,
    headers: {
      Authorization: `Bearer ${process.env.GIST_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
  });
  if (!res.ok) throw new Error(`GitHub ${res.status}: ${await res.text()}`);
  tokenExpiry = res.headers.get('github-authentication-token-expiration') || tokenExpiry;
  return res.json();
}
let tokenExpiry = null; // GIST_TOKEN's expiry, as GitHub reports it (none = never expires)

// The oldest gist with this description (the app folds in any duplicates from a race).
async function findGist(description = GIST_DESC) {
  const all = [];
  for (let page = 1; page < 10; page++) {
    const list = await gh(`/gists?per_page=100&page=${page}`);
    all.push(...list.filter((g) => g.description === description));
    if (list.length < 100) break;
  }
  all.sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
  if (all.length) return gh(`/gists/${all[0].id}`);
  if (description !== GIST_DESC) return null; // the app creates the published gist
  throw new Error('Sync gist not found — connect sync in the app first.');
}

const fileJson = (gist, name) => JSON.parse(gist.files[name]?.content || '{}');
// Big gist files come back truncated; the full text is at raw_url.
const fullJson = async (gist, name) => {
  const f = gist.files[name];
  if (!f) return {};
  if (!f.truncated) return JSON.parse(f.content);
  const res = await fetch(f.raw_url, { headers: { Authorization: `Bearer ${process.env.GIST_TOKEN}` } });
  if (!res.ok) throw new Error(`${name}: raw ${res.status}`); // never continue with an empty copy
  return res.json();
};
const writeFiles = (gist, files) => gh(`/gists/${gist.id}`, {
  method: 'PATCH',
  body: JSON.stringify({ files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v === null ? null : { content: v }])) }),
});

// Saves updates into progress.json: re-reads it first so changes a device made meanwhile aren't
// overwritten, and remembers what was written for checkWrites() at the end of the run.
const written = {};
let lastWrite = 0;
async function saveProgress(updates, extraFiles = {}) {
  gist = await gh(`/gists/${gist.id}`);
  progress = merge(await fullJson(gist, 'progress.json'), updates);
  await writeFiles(gist, { 'progress.json': JSON.stringify(progress), ...extraFiles });
  for (const k of Object.keys(updates)) if (progress[k]) written[k] = progress[k];
  lastWrite = Date.now();
}

// A device that synced in the same second (read before our write, wrote after it) replaced the
// file with its copy, which lacks what we wrote. Read back once at the end — a few seconds later,
// so such a write has landed — and put back whatever is missing. (The device's own changes are
// never lost: it keeps them and sends them again on its next sync.)
async function checkWrites() {
  if (!Object.keys(written).length) return;
  await new Promise((r) => setTimeout(r, Math.max(0, 5000 - (Date.now() - lastWrite))));
  const current = await fullJson(await gh(`/gists/${gist.id}`), 'progress.json');
  const lost = Object.fromEntries(Object.entries(written).filter(([k, v]) => !current[k] || current[k].t < v.t));
  if (!Object.keys(lost).length) return;
  console.log(`progress.json: a device synced at the same moment and overwrote ${Object.keys(lost).length} of this run's entries — writing them again`);
  await saveProgress(lost);
}

// No notifications on Shabbat: Moodle/email pushes are counted instead, and one short
// "waiting for you" push goes out on the first run after Shabbat (entries still reach 🔔).
async function notify(push, payload) {
  if (isShabbat(sem, now)) {
    push.heldOnShabbat = (push.heldOnShabbat || 0) + 1;
    console.log('Shabbat — push held');
    return;
  }
  await sendPush(push, payload);
}

async function sendPush(push, payload) {
  if (!push.subs?.length) { console.log('No subscriptions — turn on the morning notification in the app.'); return; }
  const { vapidPublicKey } = JSON.parse(readFileSync(new URL('../push-config.json', import.meta.url)));
  webpush.setVapidDetails(SITE, vapidPublicKey, process.env.VAPID_PRIVATE_KEY);
  const alive = [];
  for (const sub of push.subs) {
    try {
      await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 6 * 3600, urgency: 'normal' });
      alive.push(sub);
      console.log('Sent to', sub.label || '(unnamed device)', '—', new URL(sub.endpoint).host);
    } catch (e) {
      // 404/410: the device unsubscribed or the subscription expired — drop it.
      if (e.statusCode === 404 || e.statusCode === 410) console.log('Dropping expired subscription:', sub.label || '(unnamed device)');
      else { alive.push(sub); console.error('Send failed:', e.statusCode, e.body || e.message); }
    }
  }
  push.subs = alive;
}

const now = new Date();
const today = ymd(now);
let gist = await findGist();
const push = fileJson(gist, 'push.json');
let pushChanged = false;

const index = JSON.parse(readFileSync(new URL('../semesters/index.json', import.meta.url)));
const entry = index.semesters.find((s) => s.id === index.default) || index.semesters[0];
const sem = JSON.parse(readFileSync(new URL(`../semesters/${entry.file}`, import.meta.url)));
let progress = await fullJson(gist, 'progress.json');

// A copy the Mac uploaded because the university blocks this job (relay.js), or null.
const direct = {}; // sites this run reached by itself
async function relayed(name, error) {
  if (!isUnreachable(error)) return null;
  const relay = gist.files[RELAY_FILE] ? await fullJson(gist, RELAY_FILE) : null;
  const entry = pickRelay(relay, name, progress[`status/${name}`]?.d?.at, now);
  if (entry) console.log(`${name}: can't be reached from here — using the Mac's copy from ${entry.at}`);
  return entry;
}

// ---- 1. Moodle ----
if (process.env.MOODLE_ICS_URL && !calendarOnly) {
  try {
    let copy = null;
    let ics;
    try {
      const res = await fetch(process.env.MOODLE_ICS_URL);
      if (!res.ok) throw new Error(`Moodle ${res.status}`);
      ics = await res.text();
      direct.moodle = true;
    } catch (e) {
      copy = await relayed('moodle', e);
      if (!copy) throw e;
      ics = copy.ics;
    }
    const events = parseIcs(ics);
    if (!events.length) throw new Error('Moodle export is empty (link expired?)');
    const prev = gist.files[FEED_FILE] ? fileJson(gist, FEED_FILE) : null;
    const courses = computeUnits(sem, now);
    const updates = {};

    // a. notification center: anything that changed since the previous fetch
    if (prev) {
      const ignore = (sem.icsRules || []).filter((r) => r.ignore).map((r) => r.match);
      const shortName = (code) => sem.courses.find((c) => c.code === code)?.short;
      const messages = diffMessages(diffFeeds(prev, events, now, ignore), shortName);
      messages.forEach((m, i) => {
        updates[`${INBOX_PREFIX(sem)}${now.getTime()}-${i}`] = { s: 'set', t: now.getTime(), d: { ...m, at: now.toISOString(), read: false } };
      });
      console.log(`Moodle: ${messages.length} change(s) since the previous fetch`);
      if (messages.length) {
        const lines = messages.slice(0, 4).map((m) => `${m.icon} ${m.text}`);
        if (messages.length > 4) lines.push(`ועוד ${messages.length - 4}`);
        await notify(push, { title: '📥 עדכונים מהמודל', body: lines.join('\n'), tag: 'moodle', url: './?inbox=1' });
        pushChanged = true;
      }
    } else {
      console.log('Moodle: first fetch — saved as the baseline, no notifications');
    }

    // b. tasks: new / moved / deleted assignments (same logic as the app's import button)
    const tasks = mergeTasks(sem, courses, progress, now, { includeHidden: true });
    for (const { id, d } of icsTaskChanges(sem, events, tasks, { now })) {
      const key = `${sem.id}/taskdata/${id}`;
      updates[key] = { s: 'set', t: now.getTime(), d: { ...(progress[key]?.d || {}), ...d } };
    }
    console.log(`Moodle: ${Object.keys(updates).length} progress update(s)`);
    // shown in the app's Settings ("last checked …")
    updates['status/moodle'] = { s: 'set', t: now.getTime(), d: { at: copy?.at || now.toISOString(), events: events.length, ...(copy ? { relay: true } : {}) } };

    // c. save: re-read progress first so app changes made meanwhile aren't overwritten
    await saveProgress(updates, { [FEED_FILE]: JSON.stringify(feedSnapshot(events)) });
  } catch (e) {
    console.error('Moodle import failed:', e.message, e.cause?.code || ''); // never block the rest of the run
    // 'link' = Moodle answered but refused / sent nothing (expired link); 'unreachable' = no connection or
    // Moodle is down (passes by itself); 'failed' = anything else (a bug — see the run's log).
    const error = /^Moodle (401|403|404)|empty/.test(e.message) ? 'link'
      : isUnreachable(e) ? 'unreachable' : 'failed';
    try { // shown as a maintenance notice if it keeps failing (maintenance.js)
      await saveProgress({
        'status/moodle': { s: 'set', t: now.getTime(), d: { ...(progress['status/moodle']?.d || {}), error, errorAt: now.toISOString() } },
      });
    } catch { /* next run */ }
  }
}

// ---- 1b. course emails ----
if (!calendarOnly && gist.files[MAIL_FILE]) {
  try {
    const mail = await fullJson(gist, MAIL_FILE);
    // open tasks, so that a Moodle "submitted" confirmation can tick its task
    const tasks = mergeTasks(sem, computeUnits(sem, now), progress, now, { includeHidden: true });
    const { updates, notify: toNotify } = mailInboxUpdates(sem, mail, progress, now, tasks);
    console.log(`Mail: ${Object.keys(updates).length} new message(s), ${toNotify.length} to notify`);
    // shown in the app's Settings ("last checked …")
    if (mail.checkedAt && progress['status/mail']?.d?.at !== mail.checkedAt) {
      updates['status/mail'] = { s: 'set', t: now.getTime(), d: { at: mail.checkedAt, messages: mail.messages?.length || 0 } };
    }
    if (Object.keys(updates).length) await saveProgress(updates);
    if (toNotify.length) {
      const shortName = (code) => sem.courses.find((c) => c.code === code)?.short;
      const lines = toNotify.slice(0, 4).map((m) => (m.course ? `${shortName(m.course)}: ${m.subject}` : m.subject));
      if (toNotify.length > 4) lines.push(`ועוד ${toNotify.length - 4}`);
      await notify(push, { title: '📢 הודעות בקורסים', body: lines.join('\n'), tag: 'mail', url: './?inbox=1' });
      pushChanged = true;
    }
  } catch (e) {
    console.error('Mail import failed:', e.message);
  }
}

// ---- 1b'. Shnaton watch: changes in times, rooms, lecturers, sessions → 🔔 (data is updated by hand) ----
if (!calendarOnly && sem.shnatonYear) {
  try {
    const year = sem.shnatonYear;
    let copy = null;
    let byCode; // [[course code, its groups]]
    try {
      const ids = [];
      for (const c of sem.courses) {
        const r = await fetch(`${SHNATON_API}/courses/code/${c.code}?year=${year}`);
        const found = r.ok ? (await r.json())[0] : null;
        if (found?.id) ids.push([c.code, found.id]);
      }
      const res = await fetch(`${SHNATON_API}/courses/groups-with-sessions?year=${year}&courseIds=${ids.map((x) => x[1]).join(',')}`);
      if (!res.ok) throw new Error(`Shnaton ${res.status}`);
      const all = await res.json();
      byCode = ids.map(([code, id]) => [code, all[id]]);
      direct.shnaton = true;
    } catch (e) {
      copy = await relayed('shnaton', e);
      if (!copy || copy.year !== year) throw e;
      byCode = sem.courses.filter((c) => copy.groups?.[c.code]).map((c) => [c.code, copy.groups[c.code]]);
      if (!byCode.length) throw e;
    }
    const prev = gist.files[SHNATON_FILE] ? await fullJson(gist, SHNATON_FILE) : null;
    // a course that came back (nearly) empty is a glitch of the API, not a change: keep the old copy
    const { snap, skipped } = keepPlausible(prev, Object.fromEntries(byCode.map(([code, groups]) => [code, courseSnapshot(groups)])));
    if (skipped.length) console.log(`Shnaton: ${skipped.length} course(s) looked incomplete — kept the previous copy`);
    const names = Object.fromEntries(sem.courses.map((c) => [c.code, c.short]));
    const changes = prev ? diffShnaton(prev, snap, ymd(now), names) : [];
    console.log(`Shnaton: ${changes.length} change(s)${prev ? '' : ' (first fetch — saved as the baseline)'}`);
    const updates = { 'status/shnaton': { s: 'set', t: now.getTime(), d: { at: copy?.at || now.toISOString(), courses: byCode.length, ...(copy ? { relay: true } : {}) } } };
    changes.forEach((m, i) => {
      updates[`${INBOX_PREFIX(sem)}shn-${now.getTime()}-${i}`] = {
        s: 'set', t: now.getTime(), d: { kind: 'shnaton', icon: '🏫', text: m.text, course: m.course, at: now.toISOString(), read: false },
      };
    });
    if (changes.length) {
      const lines = changes.slice(0, 4).map((m) => m.text);
      if (changes.length > 4) lines.push(`ועוד ${changes.length - 4}`);
      await notify(push, { title: '🏫 שינויים בשנתון', body: lines.join('\n'), tag: 'shnaton', url: './?inbox=1' });
      pushChanged = true;
    }
    await saveProgress(updates, JSON.stringify(snap) !== JSON.stringify(prev) ? { [SHNATON_FILE]: JSON.stringify(snap) } : {});
  } catch (e) {
    console.error('Shnaton check failed:', e.message); // never block the rest of the run
    try { // lets the Mac know a copy is needed
      await saveProgress({
        'status/shnaton': { s: 'set', t: now.getTime(), d: { ...(progress['status/shnaton']?.d || {}), error: isUnreachable(e) ? 'unreachable' : 'failed', errorAt: now.toISOString() } },
      });
    } catch { /* next run */ }
  }
}

// ---- 1c. Panopto recordings ----
if (!calendarOnly && sem.panopto && process.env.PANOPTO_KEY && gist.files[TOKEN_FILE]) {
  const updates = {};
  try {
    const key = Buffer.from(process.env.PANOPTO_KEY, 'base64');
    const saved = fileJson(gist, TOKEN_FILE);
    const refresh = decrypt(saved.token, key);
    const tok = await refreshToken(sem.panopto.host, refresh, process.env.PANOPTO_CLIENT_ID, process.env.PANOPTO_CLIENT_SECRET);
    if (tok.refresh_token && tok.refresh_token !== refresh) {
      // save the new one right away — the old one may already be invalid
      await writeFiles(gist, { [TOKEN_FILE]: JSON.stringify({ ...saved, token: encrypt(tok.refresh_token, key), savedAt: now.toISOString() }) });
    }
    let total = 0;
    for (const course of sem.courses) {
      const folder = sem.panopto.folders?.[course.code];
      if (!folder) continue;
      const sessions = await folderSessions(sem.panopto.host, tok.access_token, folder, sem.start);
      const map = matchRecordings(sem, course, sessions);
      total += Object.keys(map).length;
      if (JSON.stringify(map) !== JSON.stringify(progress[recKey(sem, course.code)]?.d)) {
        updates[recKey(sem, course.code)] = { s: 'set', t: now.getTime(), d: map };
      }
    }
    console.log(`Panopto: ${total} recorded session(s), ${Object.keys(updates).length} course(s) changed`);
    updates['status/panopto'] = { s: 'set', t: now.getTime(), d: { at: now.toISOString(), sessions: total } };
  } catch (e) {
    const expired = e.message === 'expired';
    console.error('Panopto failed:', expired ? 'login expired — run node tools/panopto-login.mjs again' : e.message);
    updates['status/panopto'] = { s: 'set', t: now.getTime(), d: { ...(progress['status/panopto']?.d || {}), error: expired ? 'expired' : 'failed', errorAt: now.toISOString() } };
  }
  try {
    await saveProgress(updates);
  } catch (e) {
    console.error('Panopto save failed:', e.message);
  }
}

// ---- 1d. once a day: token expiry dates and the repo's last commit (for maintenance notices) ----
if (!calendarOnly && now - new Date(progress['status/tokens']?.d?.at || 0) > 20 * 3600e3) {
  try {
    const mail = gist.files[MAIL_FILE] ? await fullJson(gist, MAIL_FILE) : {};
    const repo = process.env.GITHUB_REPOSITORY || 'akivamprager/semester-tracker';
    const [last] = await gh(`/repos/${repo}/commits?per_page=1`);
    const updates = {
      // the Google script reports its own tokens in mail.json (null = no expiry)
      'status/tokens': { s: 'set', t: now.getTime(), d: { at: now.toISOString(), job: tokenExpiry, scriptGist: mail.tokens?.gist || null, scriptGithub: mail.tokens?.github || null } },
      'status/repo': { s: 'set', t: now.getTime(), d: { lastCommit: last?.commit?.committer?.date || null } },
    };
    await saveProgress(updates);
    console.log(`Maintenance: token ${tokenExpiry ? 'expires ' + tokenExpiry.slice(0, 10) : 'has no expiry'}, last commit ${updates['status/repo'].d.lastCommit?.slice(0, 10)}`);
  } catch (e) {
    console.error('Maintenance check failed:', e.message);
  }
}

// ---- 1e. maintenance notices → a push when new, then weekly (never on Shabbat or early morning) ----
if (!calendarOnly && !isShabbat(sem, now) && now.getHours() >= 8) {
  try {
    const notices = activeNotices(maintenanceNotices(sem, index, progress, now), progress, now);
    const due = noticesToPush(notices, push.maint || {}, now);
    if (due.length) {
      await sendPush(push, {
        title: '🔧 הסמסטרון צריך תחזוקה',
        body: due.slice(0, 4).map((n) => `${n.icon} ${n.title}`).join('\n'),
        tag: 'maintenance', url: './',
      });
      push.maint = Object.fromEntries(notices.map((n) => [n.id, push.maint?.[n.id] || now.toISOString()]));
      for (const n of due) push.maint[n.id] = now.toISOString();
      pushChanged = true;
    } else if (Object.keys(push.maint || {}).some((id) => !notices.find((n) => n.id === id))) {
      push.maint = Object.fromEntries(notices.map((n) => [n.id, push.maint[n.id]]).filter(([, v]) => v));
      pushChanged = true;
    }
    console.log(`Maintenance: ${notices.length} notice(s), ${due.length} pushed`);
  } catch (e) {
    console.error('Maintenance notices failed:', e.message);
  }
}

// ---- 2. calendar + Mac widget summary → the published gist ----
const published = await findGist(PUBLISHED_DESC);
if (!published) {
  console.log('No published gist yet — open the app once (it creates it)');
} else {
  if (progress['prefs/calendar']?.d?.enabled) {
    const ics = buildCalendar(sem, progress);
    if (published.files[CALENDAR_FILE]?.content !== ics) {
      await writeFiles(published, { [CALENDAR_FILE]: ics });
      console.log('Calendar updated');
    }
  }
  try {
    const widget = buildWidget(sem, progress, now, index);
    if (!sameWidget(published.files[WIDGET_FILE]?.content, widget)) {
      await writeFiles(published, { [WIDGET_FILE]: widgetFile(widget, now) });
      console.log('Widget summary updated');
    }
  } catch (e) {
    console.error('Widget summary failed:', e.message);
  }
}

// ---- 3. morning summary ----
// ---- after Shabbat: what came in meanwhile ----
if (!calendarOnly && push.heldOnShabbat && !isShabbat(sem, now)) {
  await sendPush(push, { title: '🔔 עדכונים משבת', body: 'הגיעו עדכונים מהמודל או מהמייל בזמן השבת — פתח את 🔔 לפרטים.', tag: 'shabbat', url: './?inbox=1' });
  push.heldOnShabbat = 0;
  pushChanged = true;
}

// no morning summary on Shabbat (Saturday) — Sunday's covers the week
const shabbatMorning = isShabbat(sem, now);
const sendMorning = !calendarOnly && !shabbatMorning
  && (force || (now.getHours() >= SEND_HOUR && now.getHours() < SEND_UNTIL && push.lastSent !== today));
if (!sendMorning) {
  console.log(`Morning summary: skip (hour ${now.getHours()}, last sent ${push.lastSent})`);
} else {
  const summary = dailySummary(sem, progress, now);
  if (summary || force) {
    await sendPush(push, summary || { title: morningTitle(now), body: 'אין היום שום דבר פתוח 🎉' });
  } else {
    console.log('Nothing to report today.');
  }
  push.lastSent = today;
  pushChanged = true;
  // shown in the app's Settings ("sent today at 07:12 to 3 devices")
  await saveProgress({
    'status/morning': { s: 'set', t: Date.now(), d: { at: new Date().toISOString(), devices: push.subs?.length || 0, sent: !!(summary || force) } },
  });
}
if (pushChanged) await writeFiles(gist, { 'push.json': JSON.stringify(push, null, 1) });
// both sites reached directly again: the Mac's copy isn't needed any more
if (direct.moodle && direct.shnaton && gist.files[RELAY_FILE]) {
  try { await writeFiles(gist, { [RELAY_FILE]: null }); } catch (e) { console.error('Relay cleanup failed:', e.message); }
}
try { await checkWrites(); } catch (e) { console.error('Write check failed:', e.message); }

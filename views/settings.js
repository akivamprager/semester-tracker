import { badgeCount, badgePrefs } from '../badge.js';
import { buildCalendar } from '../calendar.js';
import { readinessOn } from '../insights.js';
import { PRAYER_LABELS, planDay, prayerPrefs } from '../prayer.js';
import { DAY_LABELS, computeUnits, homeDays } from '../schedule.js';
import { dailySummary, morningTitle } from '../summary.js';
import * as store from '../sync.js';
import { SHORTCUTS_HELP, render } from '../app.js';
import { agoLabel, dayDiff, esc, fmt, hm, now, runSync, startOfDay, state } from './common.js';

export function viewSettings() {
  const sems = state.index.semesters
    .map((s) => `<option value="${s.id}" ${s.id === state.sem.id ? 'selected' : ''}>${esc(s.name)}</option>`)
    .join('');
  const connected = !!store.getToken();
  return `
  <section class="card">
    <h2>📖 מדריך</h2>
    <p class="help">סיור קצר באפליקציה: מה כל לשונית עושה, התקנה בטלפון ובמחשב, סנכרון ויומן.</p>
    <div class="row">
      <a class="btn" href="guide.html">לפתוח את המדריך</a>
      <button class="btn" data-action="share-guide">↗ לשתף עם חבר</button>
    </div>
  </section>
  <section class="card">
    <h2>🎨 מראה</h2>
    <div class="segmented theme-pick" role="radiogroup" aria-label="מראה">
      ${[['system', '🖥️ אוטומטי'], ['light', '☀️ בהיר'], ['dark', '🌙 כהה']].map(([v, label]) =>
        `<button role="radio" aria-checked="${window.trackerTheme?.get() === v}" class="${window.trackerTheme?.get() === v ? 'active' : ''}"
          data-action="theme" data-theme="${v}">${label}</button>`).join('')}
    </div>
    <p class="help">"אוטומטי" עוקב אחרי הגדרות המכשיר. נשמר בכל מכשיר בנפרד.</p>
  </section>
  <h3 class="settings-group">חשבון וסנכרון</h3>
  <div id="old-gist"></div>
  <section class="card">
    <h2>☁️ סנכרון בין מכשירים</h2>
    ${connected
      ? `<p class="help">מחובר ל-GitHub Gist פרטי. ${state.sync.status === 'err' ? 'שגיאה: ' + esc(state.sync.msg) : ''}</p>
         <div class="row">
           <button class="btn primary" data-action="sync">סנכרן עכשיו</button>
           <button class="btn" data-action="disconnect">נתק</button>
         </div>`
      : `<p class="help">כדי לסנכרן בין הטלפון למחשב ולשמור גיבוי בענן: צור
           <a href="https://github.com/settings/tokens/new?scopes=gist&description=semester-tracker" target="_blank" rel="noopener">טוקן GitHub עם הרשאת gist בלבד</a>
           (Expiration: No expiration), והדבק אותו כאן. אותו טוקן בכל מכשיר.</p>
         <label for="token">טוקן</label>
         <input id="token" type="password" autocomplete="off" placeholder="ghp_…">
         <div class="row"><button class="btn primary" data-action="connect">התחבר</button></div>`}
  </section>
  ${moodleCard()}
  ${mailCard()}
  ${shnatonCard()}
  ${panoptoCard()}
  <h3 class="settings-group">התראות ויומן</h3>
  <section class="card" id="push-card"><h2>🔔 התראות</h2><p class="help">טוען…</p></section>
  ${calendarCard()}
  ${badgeCard()}
  <h3 class="settings-group">תכנון</h3>
  ${homeCard()}
  ${readinessCard()}
  ${prayerCard()}
  <h3 class="settings-group">מתקדם</h3>
  <section class="card">
    <h2>סמסטר</h2>
    <select id="sem-select">${sems}</select>
    <p class="help">ההתקדמות נשמרת לכל סמסטר בנפרד. לסמסטר חדש מוסיפים קובץ ב-<code>semesters/</code>.</p>
  </section>
  <section class="card desktop-only">
    <h2>קיצורי מקלדת</h2>
    <p class="help">${SHORTCUTS_HELP} · ? הצגת הקיצורים</p>
  </section>
  <section class="card">
    <h2>גיבוי ידני</h2>
    <div class="row">
      <button class="btn" data-action="export">ייצוא לקובץ</button>
      <button class="btn" data-action="import">ייבוא מקובץ</button>
    </div>
    <input id="import-file" type="file" accept="application/json" hidden>
  </section>`;
}

// Number on the app icon (Dock on Mac, home-screen app on iPhone). What it counts is set
// in Settings (badge.js). Android doesn't support it; there the icon gets a dot while a
// notification is unread.
const BADGE_SUPPORTED = 'setAppBadge' in navigator;
export function updateAppBadge(courses) {
  const { total } = badgeCount(state.sem, courses, state.progress, now());
  if (BADGE_SUPPORTED) (total ? navigator.setAppBadge(total) : navigator.clearAppBadge()).catch(() => {});
  return total;
}

const BADGE_LABELS = {
  lessons: 'שיעורים להשלים',
  hw: 'מטלות להגשה',
  practice: 'תרגול עצמי פתוח',
  exams: 'בחינות קרובות',
  today: 'מפגשים שנשארו היום',
};

export function badgePreview(courses) {
  const { total, parts } = badgeCount(state.sem, courses, state.progress, now());
  const detail = Object.entries(parts).map(([k, n]) => `${BADGE_LABELS[k]} ${n}`).join(' + ');
  return `כרגע: <b>${total}</b>${detail ? ` (${detail})` : ' — התג כבוי'}`;
}

function homeCard() {
  const days = homeDays(state.progress);
  return `<section class="card" id="home-card">
    <h2>🏠 ימים בבית</h2>
    <p class="help">בימים האלה צופים בהקלטות מהבית: השיעורים נשארים במערכת וב"להשלים" (עם ▶), אבל בלי תזכורת
      "שיעור בעוד 15 דק׳" ביומן, בלי "השיעור הבא" במק ובלי חלונות.</p>
    <div class="check-row"><span>בבית בימים:</span>
      ${['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳'].map((n, i) => `<label class="day-chip"><input type="checkbox" class="home-pref" data-day="${i}" ${days.includes(i) ? 'checked' : ''}> ${n}</label>`).join('')}
    </div>
  </section>`;
}

export function prayerCard() {
  const p = prayerPrefs(state.progress);
  const toggle = `<label class="switch-row">
      <span><b>🙏 מנחה וערבית במערכת</b><br>
        <small>${p.enabled ? 'מוצג במערכת, בהתראת הבוקר וביומן' : 'כבוי — לא מופיע בשום מקום'}</small></span>
      <input type="checkbox" role="switch" class="switch prayer-pref" data-pref="enabled" ${p.enabled ? 'checked' : ''}
        aria-label="מנחה וערבית במערכת">
    </label>`;
  if (!p.enabled) return `<section class="card" id="prayer-card">${toggle}</section>`;

  const days = ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳'];
  const courses = computeUnits(state.sem, now());
  const hint = [];
  const d = startOfDay(now());
  for (let i = 0; i < 7 && hint.length < 4; i++, d.setDate(d.getDate() + 1)) {
    const plan = planDay(state.sem, courses, new Date(d), p);
    if (plan.length) {
      hint.push(`יום ${DAY_LABELS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}: ${plan
        .map((x) => `${PRAYER_LABELS[x.prayer]} ${x.minyan.sunsetOffset != null ? '≈' : ''}${hm(x.start)} (${x.minyan.place})`).join(' · ')}`);
    }
  }
  return `<section class="card" id="prayer-card">
    ${toggle}
    <div class="check-row"><span>בלי תפילות בימים:</span>
      ${days.map((n, i) => `<label class="day-chip"><input type="checkbox" class="prayer-pref" data-pref="skip" data-day="${i}" ${p.skipDays.includes(i) ? 'checked' : ''}> ${n}</label>`).join('')}
    </div>
    ${hint.length ? `<p class="help"><b>השבוע:</b><br>${hint.map(esc).join('<br>')}</p>` : ''}
    <details><summary>איך נבחר המניין</summary>
      <p class="help">מנחה: מניין רגיל שמתאים למערכת שלך באותו יום (הפסקות בין שעות אקדמיות נחשבות פנויות, 5 דק׳ הליכה לכל כיוון). המניין הקצר רק אם אין מניין רגיל שמתאים.
        ערבית: רק במניין שאחרי השקיעה, ורק אם השיעור האחרון נגמר עד חצי שעה לפני המניין. מניין "15 דק׳ לפני השקיעה" מחושב לפי שקיעה בגבעת רם ומעוגל — השעה המדויקת בבית הכנסת.</p>
    </details>
  </section>`;
}

function badgeCard() {
  const p = badgePrefs(state.progress);
  const days = (name, value) => `<select class="badge-pref" data-pref="${name}">
      ${[1, 2, 3, 7, 14].map((n) => `<option value="${n}" ${n === value ? 'selected' : ''}>${n === 1 ? 'יום' : n + ' ימים'}</option>`).join('')}
    </select>`;
  const check = (name, label, extra = '') => `<label class="check-row">
      <input type="checkbox" class="badge-pref" data-pref="${name}" ${p[name] ? 'checked' : ''}>
      <span>${label}</span>${extra}
    </label>`;
  return `<section class="card" id="badge-card">
    <h2>🔢 מספר על אייקון האפליקציה</h2>
    ${check('lessons', 'הרצאות ותרגולים שהתקיימו ולא סימנתי')}
    ${check('hw', 'מטלות להגשה שמועדן בעוד', ' ' + days('hwDays', p.hwDays) + ' <span>או שעבר</span>')}
    ${check('practice', 'תרגול עצמי (לא נבדק) שעוד פתוח')}
    ${check('exams', 'בחינות ובחנים בעוד', ' ' + days('examDays', p.examDays))}
    ${check('today', 'מפגשים שנשארו היום (בכל הקבוצות)')}
    <p class="help" id="badge-preview">${badgePreview(computeUnits(state.sem, now()))}</p>
    <p class="help">${BADGE_SUPPORTED
      ? 'המספר מופיע על האייקון ב-Dock (מק) או במסך הבית (אייפון), ומתעדכן גם בהתראת הבוקר. ההגדרה מסונכרנת לכל המכשירים.'
      : 'הדפדפן הזה לא מציג מספר על האייקון. באנדרואיד מופיעה במקומו נקודה כשיש התראה שלא נקראה. ההגדרה עדיין משפיעה על המק ועל התראת הבוקר.'}</p>
  </section>`;
}

export function rerenderSettings() {
  document.getElementById('main').innerHTML = viewSettings();
  render();
  fillSettingsCards();
}

// Settings cards whose content is fetched after the page is drawn — every redraw fills them.
export function fillSettingsCards() {
  renderPushCard();
  renderOldGist();
}

// ---------- calendar subscription ----------
// calendar.ics in the sync gist (see calendar.js); the GitHub Action keeps it fresh too.
const CAL_PREFS_KEY = 'prefs/calendar';
export const GCAL_SCRIPT_KEY = 'prefs/gcal-script'; // user confirmed the Apps Script companion is set up
// The same Google script copies the emails (writes mail.json at least every 3 hours, shown as
// status/mail) — so a stale "last checked" means the calendar copy has stopped too.
const scriptStalled = () => {
  const at = state.progress['status/mail']?.d?.at;
  return !!at && +now() - +new Date(at) > 8 * 3600e3;
};
export const calendarEnabled = () => !!state.progress[CAL_PREFS_KEY]?.d?.enabled && !!store.getToken();

function calendarCard() {
  if (!store.getToken()) {
    return `<section class="card"><h2>📆 יומן (Google / Apple)</h2>
      <p class="help">כדי לקבל את המערכת והמטלות ביומן צריך קודם לחבר סנכרון.</p></section>`;
  }
  const url = store.calendarInfo().url;
  if (!state.progress[CAL_PREFS_KEY]?.d?.enabled || !url) {
    return `<section class="card"><h2>📆 יומן (Google / Apple)</h2>
      <p class="help">יומן חי עם השיעורים של הקבוצות שלך (כולל כיתות ושינויים), מועדי הגשה ובחינות.
        מקבלים ממנו ווידג׳ט יומן במסך הבית, תזכורות לפני כל שיעור ו-Siri.
        הכתובת לא רשומה בשום מקום, אבל מי שיש לו אותה יכול לראות את היומן.</p>
      <div class="row"><button class="btn primary" data-action="cal-on">הפעל יומן</button></div></section>`;
  }
  const webcal = url.replace(/^https:/, 'webcal:');
  const script = !!state.progress[GCAL_SCRIPT_KEY]?.d?.enabled;
  const scriptUrl = 'https://github.com/akivamprager/semester-tracker/blob/main/tools/google-apps-script.gs';
  return `<section class="card"><h2>📆 יומן (Google / Apple)</h2>
    <p class="help">קובץ היומן פעיל ✓ — מתעדכן בכל סנכרון ובכל ריצה של המשימה האוטומטית.</p>
    ${script && scriptStalled()
      ? `<div class="status-line warn">⚠️ <b>הסקריפט של Google לא רץ</b> מאז ${agoLabel(state.progress['status/mail'].d.at)} — גם היומן לא מתעדכן.
          לבדוק ב-script.google.com ← Executions (שגיאת 401 = הטוקן פג: טוקן חדש ב-Script properties).</div>`
      : script
      ? `<div class="status-line ok">✓ <b>Google Calendar</b> מסונכרן כל שעה דרך הסקריפט — היומן "הסמסטרון", צבע לפי קורס, תזכורות: 15 דק׳ לפני שיעור; הגשה — יום ו-3 שעות לפני; בחינה — שבוע, יום ושעה לפני (בלי תזכורות בשבת).
          <button class="link" data-action="gcal-script" data-on="0">לא הגדרתי</button></div>`
      : `<details class="setup">
          <summary><b>Google Calendar שמתעדכן כל שעה</b> (מומלץ)</summary>
          <p class="help">Google קורא יומן-בקישור רק פעם ב-8–24 שעות. סקריפט קטן בחשבון Google שלך מעתיק את היומן כל שעה ליומן אמיתי,
            וגם מפעיל את התראת הבוקר בזמן (07:00–07:30):</p>
          <ol class="help">
            <li>script.google.com ← פרויקט חדש ← להדביק את <a href="${scriptUrl}" target="_blank" rel="noopener">הקוד הזה</a> ← שמירה.</li>
            <li>⚙️ Project Settings ← Script properties: <code>CALENDAR_URL</code> = הכתובת למטה,
              ו-<code>GITHUB_TOKEN</code> (לא חובה — רק להתראת הבוקר ולבדיקת המודל).</li>
            <li>לבחור <code>setup</code> ← Run ← לאשר הרשאות.</li>
            <li>ב-Google Calendar למחוק את היומן-בקישור הישן, כדי שלא יהיו כפילויות.</li>
          </ol>
          <div class="row"><button class="btn" data-action="gcal-script" data-on="1">✓ הגדרתי את הסקריפט</button></div>
        </details>`}
    <div class="row">
      <input type="text" readonly value="${esc(url)}" class="cal-url" dir="ltr">
      <button class="btn" data-action="cal-copy" data-url="${esc(url)}">העתק</button>
    </div>
    <details class="setup">
      <summary>הוספה כקישור (בלי סקריפט)</summary>
      <div class="row">
        <a class="btn" href="https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}" target="_blank" rel="noopener">Google Calendar (מתעדכן לאט)</a>
        <a class="btn" href="${esc(webcal)}">Apple Calendar</a>
      </div>
      <p class="help"><b>Google:</b> מתעדכן רק פעם ב-8–24 שעות; תזכורות דרך "התראות כברירת מחדל" בהגדרות היומן.<br>
        <b>Apple:</b> בחלון ההרשמה להוריד את הסימון מ"הסר: התראות" ולבחור "רענון: כל שעה".</p>
    </details>
    <div class="row"><button class="btn danger" data-action="cal-off">כבה יומן</button></div>
  </section>`;
}

// Moodle: automatic check by the GitHub job (status written to status/moodle) + manual import.
function panoptoCard() {
  if (!state.sem.panopto) return '';
  const st = state.progress['status/panopto']?.d;
  if (!st) {
    return `<section class="card"><h2>🎬 הקלטות (Panopto)</h2>
      <p class="help">עדיין לא חובר. ההתחברות פעם אחת מהמק: <bdi>node tools/panopto-login.mjs</bdi>.</p></section>`;
  }
  const failed = st.error && (!st.at || st.errorAt > st.at);
  const stale = !failed && +now() - +new Date(st.at) > 8 * 3600e3;
  return `<section class="card"><h2>🎬 הקלטות (Panopto)</h2>
    <div class="status-line ${failed || stale ? 'warn' : 'ok'}">${failed
      ? `⚠️ <b>${st.error === 'expired' ? 'ההתחברות ל-Panopto פגה' : 'הבדיקה האחרונה נכשלה'}</b> (${agoLabel(st.errorAt)}).
         ${st.error === 'expired' ? 'צריך להתחבר מחדש מהמק: <bdi>node tools/panopto-login.mjs</bdi>.' : 'ננסה שוב בבדיקה הבאה.'}`
      : `${stale ? '⚠️' : '✓'} <b>מחובר</b> — נבדק לאחרונה ${agoLabel(st.at)} (${st.sessions} מפגשים מוקלטים).
         ליד כל שיעור להשלמה יש ▶ צפה בהקלטה, וב"מועדים בכל הקבוצות" — הקלטה לכל קבוצה.`}</div>
  </section>`;
}

export function readinessCard() {
  const on = readinessOn(state.progress);
  return `<section class="card" id="readiness-card">
    <label class="switch-row">
      <span><b>📚 מוכנות לבחנים ולמבחנים</b><br>
        <small>${on ? 'ליד כל בוחן/מבחן קרוב: כמה מהשיעורים שבחומר כבר צפית, ומה חסר' : 'כבוי'}</small></span>
      <input type="checkbox" role="switch" class="switch" data-action-change="readiness" ${on ? 'checked' : ''} aria-label="מוכנות לבחנים">
    </label>
  </section>`;
}

function shnatonCard() {
  const st = state.progress['status/shnaton']?.d;
  if (!st) return '';
  const stale = +now() - +new Date(st.at) > 8 * 3600e3;
  return `<section class="card">
    <h2>🏫 מעקב שנתון</h2>
    <div class="status-line ${stale ? 'warn' : 'ok'}">${stale ? '⚠️' : '✓'} נבדק לאחרונה ${agoLabel(st.at)} (${st.courses} קורסים).
      שינוי בשעות, בכיתות, במרצים או במפגשים מגיע ל-🔔.</div>
  </section>`;
}

function mailCard() {
  const st = state.progress['status/mail']?.d;
  if (!st) {
    return `<section class="card">
      <h2>📢 הודעות מהמייל</h2>
      <p class="help">עדיין לא מחובר. הודעות מהמודל ומהאוניברסיטה שמגיעות ל-Gmail יכולות להופיע כאן ב-🔔 —
        ההגדרה בסקריפט של Google (<bdi>GIST_TOKEN</bdi> ואז <bdi>setup</bdi>), ההוראות בראש הקובץ <bdi>tools/google-apps-script.gs</bdi>.</p>
    </section>`;
  }
  const stale = +now() - +new Date(st.at) > 8 * 3600e3;
  return `<section class="card">
    <h2>📢 הודעות מהמייל</h2>
    <div class="status-line ${stale ? 'warn' : 'ok'}">${stale ? '⚠️' : '✓'} <b>מחובר</b> — נבדק לאחרונה ${agoLabel(st.at)}.
      הודעות מהמודל ומהקורסים שלך מגיעות ל-🔔 עם התראה; הודעות כלליות של האוניברסיטה נכנסות בשקט.
      ${stale ? '<br>לא נבדק כבר כמה שעות — לבדוק ב-script.google.com → Executions.' : ''}</div>
  </section>`;
}

function moodleCard() {
  const st = state.progress['status/moodle']?.d;
  const stale = st && +now() - +new Date(st.at) > 6 * 3600e3;
  return `<section class="card">
    <h2>📥 מודל</h2>
    ${st
      ? `<div class="status-line ${stale ? 'warn' : 'ok'}">${stale ? '⚠️' : '✓'} <b>סנכרון אוטומטי</b> — נבדק לאחרונה ${agoLabel(st.at)} (${st.events} אירועים).
          מטלות חדשות, מועדים שזזו ומטלות שנמחקו מתעדכנים לבד, ומופיעים ב-🔔.
          ${stale ? '<br>לא נבדק כבר כמה שעות — אם זה נמשך, ייתכן שהקישור למודל פג (צריך קישור חדש ב-GitHub secret).' : ''}</div>`
      : `<p class="help">אין עדיין סנכרון אוטומטי. אפשר לייבא ידנית:</p>`}
    <details class="setup" ${st ? '' : 'open'}>
      <summary>ייבוא ידני מקובץ</summary>
      <p class="help">במודל: לוח שנה → ייצוא לוח שנה (כל הקורסים, אירועים אחרונים וקרובים) → ייצוא. בחר כאן את קובץ ה-<bdi>.ics</bdi>
        שירד, או גרור אותו לחלון האפליקציה / שתף אותו לאפליקציה (אנדרואיד). מה שסימנת כבוצע נשאר.</p>
      <div class="row"><button class="btn" data-action="import-ics">בחר קובץ <bdi>.ics</bdi></button></div>
    </details>
    <input id="ics-file" type="file" accept=".ics,text/calendar" hidden>
  </section>`;
}

export async function setCalendar(enabled) {
  state.progress[CAL_PREFS_KEY] = { s: 'set', d: { enabled }, t: Date.now() };
  store.saveLocal(state.progress);
  if (enabled) {
    await store.publishCalendar(buildCalendar(state.sem, state.progress));
  } else {
    // Remove the published file so the old URL stops showing anything.
    await store.publishCalendar('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//semester-tracker//HE\r\nEND:VCALENDAR\r\n');
  }
  await runSync();
}

// ---------- morning notification ----------
// The GitHub Action (tools/morning.mjs) sends the summary via Web Push to every
// subscription saved in the sync gist. Needs sync connected and, on iPhone, the app
// opened from the home screen.
let pushConfig = null;
export async function loadPushConfig() {
  pushConfig = await fetch('push-config.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
}

function b64urlToBytes(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function pushRegistration() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return null;
  return navigator.serviceWorker.getRegistration();
}

// After the move to two gists: the old one (whose address was shared as the calendar link and
// whose history still has the private files) must be deleted by hand.
async function renderOldGist() {
  const old = await store.oldGists();
  const el = document.getElementById('old-gist');
  if (!el) return;
  el.innerHTML = old.length ? `<section class="card">
      <h2>🔒 למחוק ${old.length === 1 ? 'את הגיסט הישן' : `${old.length} גיסטים ישנים`}</h2>
      <div class="status-line warn">⚠️ הנתונים הפרטיים (התקדמות, מיילים, התראות) עברו לגיסט פרטי חדש.
        הגיסט הישן עדיין קיים — כתובתו שותפה כקישור היומן, וההיסטוריה שלו כוללת את הנתונים. צריך למחוק אותו.</div>
      <p class="help">ב-GitHub: פתח את הקישור → <b>Delete</b> (מימין למעלה) → אשר. הכרטיס הזה ייעלם לבד.
        לפני כן: עדכן את קישור היומן החדש בסקריפט של Google ובאפליקציית המק (📆 יומן, למטה).</p>
      <div class="row">${old.map((g, i) => `<a class="btn" href="${esc(g.url)}" target="_blank" rel="noopener">פתח ${old.length > 1 ? `גיסט ${i + 1}` : 'את הגיסט הישן'} ↗</a>`).join('')}</div>
    </section>` : '';
}

export async function renderPushCard() {
  const card = document.getElementById('push-card');
  if (!card) return;
  const reg = await pushRegistration();
  const sub = reg && (await reg.pushManager.getSubscription());
  let body;
  if (!reg) {
    body = `<p class="help">ההתראות עובדות רק כשהאפליקציה פתוחה ממסך הבית. באייפד/אייפון: בספארי או בכרום ← שתף ← "הוסף למסך הבית", ולפתוח משם (iPadOS 16.4 ומעלה).</p>`;
  } else if (!pushConfig) {
    body = '<p class="help">ההתראות עוד לא הוגדרו בשרת (חסר push-config.json).</p>';
  } else if (!store.getToken()) {
    body = '<p class="help">כדי לקבל התראות צריך קודם לחבר סנכרון (למעלה).</p>';
  } else if (sub) {
    const st = state.progress['status/morning']?.d;
    const sentToday = st && dayDiff(new Date(st.at)) === 0;
    body = `<p class="help">פעיל במכשיר הזה ✓ — <b>סיכום בוקר</b> (07:00–07:30): השיעורים של היום, מה שנשאר להשלים ומטלות קרובות,
        ו<b>עדכונים מהמודל</b> כשמשהו משתנה (גם ב-🔔).</p>
      ${st ? `<div class="status-line ${sentToday ? 'ok' : ''}">${sentToday ? '✓' : '🕑'} סיכום הבוקר נשלח לאחרונה: ${sentToday ? 'היום' : fmt(new Date(st.at), false)} ב-${hm(new Date(st.at))}
        ${st.devices ? `ל-${st.devices} מכשירים` : ''}</div>` : ''}
      <div class="row">
        <button class="btn" data-action="push-test">הצג דוגמה</button>
        <button class="btn" data-action="push-off">כבה</button>
      </div>`;
  } else {
    body = `<p class="help">סיכום בוקר (07:00–07:30) ועדכונים מהמודל כהתראה בטלפון. ההפעלה היא לכל מכשיר בנפרד.</p>
      <div class="row"><button class="btn primary" data-action="push-on">הפעל התראת בוקר</button></div>`;
  }
  card.innerHTML = `<h2>🔔 התראות</h2>${body}`;
}

export async function pushOn() {
  // Ask first: Safari (iPhone/iPad) only allows the prompt directly from the tap,
  // before any other await.
  const permission = await Notification.requestPermission();
  const reg = await pushRegistration();
  if (permission !== 'granted') {
    alert('לא ניתנה הרשאה להתראות. אפשר לשנות בהגדרות המכשיר.');
    return;
  }
  const sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: b64urlToBytes(pushConfig.vapidPublicKey),
  });
  await store.addPushSubscription({ ...sub.toJSON(), label: deviceLabel(), added: new Date().toISOString().slice(0, 10) });
}

// "Android · Chrome (app)", "Mac · Chrome (app)", "iPad · Safari (app)" — so the morning
// job's log says which device got the notification.
function deviceLabel() {
  const ua = navigator.userAgent;
  // iPadOS Safari/Chrome identify as "Macintosh" — a touchscreen "Mac" is an iPad.
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const os = /Android/.test(ua) ? 'Android' : ipad ? 'iPad' : /iPhone/.test(ua) ? 'iPhone'
    : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'device';
  const browser = /Edg\/|EdgiOS/.test(ua) ? 'Edge' : /Chrome\/|CriOS/.test(ua) ? 'Chrome'
    : /Firefox\/|FxiOS/.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  const installed = matchMedia('(display-mode: standalone), (display-mode: window-controls-overlay)').matches ? ' (app)' : '';
  return [os, browser].filter(Boolean).join(' · ') + installed;
}

export async function pushOff() {
  const reg = await pushRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await store.removePushSubscription(sub.endpoint).catch(() => {});
  await sub.unsubscribe();
}

export async function pushTest() {
  const reg = await pushRegistration();
  const s = dailySummary(state.sem, state.progress, now()) || { title: morningTitle(now()), body: 'אין היום שום דבר פתוח 🎉' };
  await reg.showNotification(s.title, {
    body: s.body, tag: 'morning', icon: 'icon-192.png', dir: 'rtl', lang: 'he',
    actions: [{ action: 'schedule', title: '📅 מערכת' }, { action: 'tasks', title: '✏️ משימות' }],
  });
}

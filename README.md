# הסמסטרון — semester companion (lectures, recordings, deadlines)

Working on it with an AI assistant? Routines, rules and decisions are in [AGENTS.md](AGENTS.md).

Static PWA (no build step). Shows every lecture/recitation that already happened in *any*
group of your courses and that you haven't checked off yet.

- **Equivalence:** running count — lecture #N of any group (with the same number of weekly
  meetings as yours) = your lecture #N. It becomes available as soon as the first group finishes it.
- **Progress:** stored in the browser (localStorage) and synced to a private GitHub Gist
  (Settings → paste a token with only the `gist` scope). Export/Import for manual backups.
- **Test a date:** append `?now=2026-11-20T12:00` to the URL.

## New semester
`node tools/scaffold-semester.mjs 2027B 67109=1-01,2-01 83335=1-01,2-03 …` builds `semesters/2027B.json`
from the Shnaton API: every group's weekly slots, rooms and lecturers, the first/last teaching day,
days with no classes at all (holidays, names left blank) and sessions the catalogue skips for one
group (cancellations). It prints what to check (quiz hours listed as weekly slots, date-specific
times or rooms). Then fill in by hand / with an AI assistant: short names, emoji, Moodle links, `info`
(rules), exams and `tasks`, `topics`, `icsRules`, `panopto`, `minyanim`, and add the semester to
`semesters/index.json`. Tested by regenerating 2027A: 26 of 27 groups identical to the hand-made file.
Make it the `default` in `semesters/index.json` when it starts. Old semesters' progress stays (keys
are prefixed by semester id).

## Semester file
Optional per course: `info` (list of rules/notes shown in the Courses tab) and `topics`
(`{"lecture": [...], "recitation": [...]}`, topic of unit #1, #2, …). Semester-level `tasks`
(`id`, `course`, `kind` `hw`/`exam`, `title`, `due` `YYYY-MM-DD[THH:MM]`, `note`) and
`generatedTasks` (e.g. a weekly lab due `offsetDays` after the last group's recitation #n).
Tasks the user adds or edits in the app are stored with the progress (synced).

Moodle import: Settings → "ייבוא מטלות מהמודל" takes a Moodle calendar export (.ics,
parsed by `ics.js`). "… is due"/"… closes" events become tasks (`ics-<event id>`); the
semester's `icsRules` can ignore events or map them onto existing tasks (e.g.
`C Lab week N closes` → due date of `67315-lab-N`). Weekly tasks on a fixed pattern use
`generatedTasks[].weekly` (`open`/`due` day + time, `confirmed` = how many match Moodle).

One-off changes: `cancellations` (`course`, `group`, `date`), `extras`
(`course`, `group`, `date`, `start`, `end`) and permanent room moves `roomChanges`
(`course`, `group`, `from`, `room`; earlier sessions keep the old room). A group can start late with `"from": "YYYY-MM-DD"`.

## Develop
```
python3 -m http.server 8321      # then open http://localhost:8321
npm test                         # stamps sw.js, then runs test/
npm run check                    # type check (TypeScript reading the JS, no build step)
```

No framework and no build: the browser runs these files as they are.
- `app.js`: render(), event handling (one delegated listener per event type, `data-action`), boot
  and updates. The screens are in `views/`: `today`, `todo` (+ the sessions sheet and
  recordings), `timetable`, `tasks`, `courses`, `settings`, `inbox`; shared helpers and the app
  `state` in `views/common.js`.
- Logic shared with the GitHub job and the tests (no DOM): `schedule.js`, `insights.js`,
  `summary.js`, `maintenance.js`, `widget.js`, `calendar.js`, `ics.js`, `mail.js`, `prayer.js`.
- Views return HTML strings; `setHTML()` (views/common.js) applies them with
  [morphdom](https://github.com/patrick-steele-idem/morphdom) (`vendor/morphdom.js`), which
  changes only what differs — scroll, the field being typed in and open `<details>` stay.
- Types: `jsconfig.json` + JSDoc comments where inference isn't enough; `globals.d.ts` declares
  what the DOM types lack. Nothing of it is shipped.
- A new module must go in `SHELL` in `sw.js` (offline cache) and get a `<link rel="modulepreload">`
  in `index.html` — `test/sw.test.mjs` fails otherwise.

## Morning notification
A GitHub Action (`.github/workflows/morning.yml`, runs `tools/morning.mjs`) sends a Web Push
each morning (~07:00 Israel time) with today's sessions, lessons to catch up on, and
upcoming homework/exams (`summary.js`, same logic as the app's "הצג דוגמה" button).
It reads progress and device subscriptions (`push.json`) from the sync gist.

One-time setup (from this folder):
```
node tools/setup-push.mjs   # VAPID keys: secret VAPID_PRIVATE_KEY + push-config.json
gh secret set GIST_TOKEN    # paste the same gist token used in the app
git add -A && git commit -m "Set up push" && git push
```
Then in the app (opened from the home screen): Settings → הפעל התראת בוקר.
Test right away: `gh workflow run morning.yml` (sends regardless of the hour).

Note: GitHub pauses scheduled workflows in a repo with no commits for 60 days.

## Calendar subscription
Settings → "📆 יומן": publishes `calendar.ics` (built by `calendar.js`: own group's sessions
with rooms and moves, deadlines, exams; ✓ on done items) to the *published* gist. Subscribe to its
raw URL in Google Calendar (→ Android widget/reminders) or Apple Calendar. The app updates
it on every sync; the GitHub Action refreshes it daily and when `semesters/` changes.

## Mincha / Maariv
`prayer.js` picks, per campus day, the minyan from the semester's `minyanim` list that clashes
least with the user's own sessions (Settings → 🙏 switch). Sunset-relative minyanim use the
semester's `sunsets` table (Jerusalem, with elevation, from Hebcal — refresh it for a new
semester with `https://www.hebcal.com/zmanim?cfg=json&geonameid=281184&ue=on&start=…&end=…`);
days missing from the table fall back to the built-in calculation.

## Google Apps Script companion (reliable timing)
GitHub's scheduler can be hours late or skip runs, and Google Calendar re-reads subscribed
calendars only every ~8–24h. `tools/google-apps-script.gs` runs in your Google account and
fixes both: hourly it syncs `calendar.ics` into a real Google calendar ("הסמסטרון"), at
07:00–07:30 it starts the morning job, and every 2 hours the Moodle check. Setup steps are at
the top of the file (script properties `CALENDAR_URL` and `GITHUB_TOKEN`, then run `setup`).

### Course emails
With the script property `GIST_TOKEN` (classic token, `gist` scope only), `checkMail` runs every
30 minutes: it reads (never changes) Gmail messages from `MAIL_SENDERS` only, strips email
addresses and token links, and keeps the last 45 days in the gist file `mail.json`. The job
(`mail.js`) turns new ones into 🔔 entries: Moodle mail and mail naming one of the courses →
unread + push; general university mail → listed quietly. The job logs counts only (public repo).


## Panopto recordings
`node tools/panopto-login.mjs` (once, on the Mac): browser login to Panopto with an API client
(Server-side Web Application, redirect `http://localhost:9127/callback`); saves GitHub secrets
`PANOPTO_CLIENT_ID` / `_SECRET` / `_KEY` and the refresh token, encrypted with `PANOPTO_KEY`, in the
sync gist (`panopto-token.json`, rotated by the job). The semester's `panopto` block has the host
and each course's folder id. Every job run lists the folders and matches recordings to sessions
(`recordings.js`: by the name "<code> <date> שעור/תרגיל <group in Hebrew numerals>", else by
date + time) → progress `<sem>/rec/<course>` → "▶ צפה בהקלטה" in the app.

## Mac menu bar app + widget (mac/)
`./mac/build.sh install` builds a small native helper with Xcode's compiler (no Xcode project;
signed with the free Apple Development certificate, which widgets need) and installs it in
`~/Library/Application Support/Hasemestron`, out of the app list. It only *displays*
`widget.json` — a summary written to the published gist by `widget.js` (from the web app on every
sync and from the morning job): the next days' own sessions, lessons to catch up on (with
the time each becomes available and its Panopto link), open tasks and prayers. The menu bar
shows the running/next class; the panel lists everything; ✓ writes the same progress entry as
the web app (needs the gist token, stored in the Keychain). The widget fetches the file
itself (sandboxed, network only). The first build asks for the calendar address (to locate
the gist), kept in `mac/gist.local`. Icon: `node tools/make-icons.mjs` also writes
`mac/AppIcon.icns`.

### When the university blocks the job
Since 12/2026 `moodle.huji.ac.il` and `shnaton.huji.ac.il` are at times unreachable for servers abroad
(GitHub and Google both), while they work from Israel. The job then records `error: 'unreachable'` in
`status/moodle` / `status/shnaton`; the Mac app (`mac/Sources/App/Relay.swift`) checks hourly and only
then uploads a copy to the private gist (`relay.json`: the calendar about every 2 hours, the Shnaton daily,
without staff emails). The job uses it if it's newer than its last check (`relay.js`), marks the status
`relay: true`, and deletes the file once it reaches both sites by itself. The Mac needs the gist token and
Moodle's calendar export address (panel → ⚙️ → גיבוי למודל), kept in the Keychain, and must be on.

## Security notes
- **Two gists.** A secret gist (and its whole history) is readable by anyone with its address.
  So the *private* gist (`semester-tracker-progress`: progress, push subscriptions, emails,
  Moodle snapshot, encrypted Panopto token) is only ever found by its description, and its
  address is never shown; the *published* gist (`semester-tracker-published`) holds only
  `calendar.ics` and `widget.json` — the calendar link points there and may be shared. The app
  splits an older combined gist by itself and asks (⚙️) to delete the old one.
- **Secrets** live only in GitHub secrets (`GIST_TOKEN`, `VAPID_PRIVATE_KEY`, `MOODLE_ICS_URL`,
  `PANOPTO_*`), Apps Script properties, the browser (gist token) and the macOS Keychain
  (gist token, Moodle calendar address).
- **Job supply chain:** actions pinned to commits, dependencies from `package-lock.json`
  (`npm ci --ignore-scripts`), read-only `GITHUB_TOKEN`. Logs print counts only (public repo).
- **Site:** a Content-Security-Policy allows only this site's scripts and GitHub/Google Fonts
  connections; all outside text (Moodle, emails) is HTML-escaped; links from data are https only.


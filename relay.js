// The university sometimes blocks its sites (Moodle, Shnaton) for servers abroad, where the GitHub
// job runs (since 12/2026). The Mac app is in Israel: when the job records that it can't get
// through, the Mac uploads a copy to the private gist (mac/Sources/App/Relay.swift) and the job
// uses it in place of its own download. relay.json:
//   { moodle: { at, ics }, shnaton: { at, year, groups: { <course code>: [groups, trimmed] } } }
// status/moodle and status/shnaton: `relay: true` = the last check used such a copy; `error:
// 'unreachable'` = no connection and no newer copy. Either one asks the Mac for a fresh copy.
export const RELAY_FILE = 'relay.json';
const MAX_AGE_H = { moodle: 26, shnaton: 50 }; // older copies aren't worth importing

/** relay[name] if it's newer than the last successful check and still fresh, else null. */
export function pickRelay(relay, name, lastAt, now = new Date()) {
  const entry = relay?.[name];
  const at = Date.parse(entry?.at);
  if (!at || at <= (Date.parse(lastAt) || 0) || at > +now + 600e3) return null;
  return +now - at <= MAX_AGE_H[name] * 3600e3 ? entry : null;
}

/** No connection, or the site is down — as opposed to an answer we don't like. */
export const isUnreachable = (e) => e.message === 'fetch failed' || e.name === 'TimeoutError'
  || e.name === 'SyntaxError' /* the Shnaton answered with a web page */ || /^(Moodle|Shnaton) 5\d\d/.test(e.message);

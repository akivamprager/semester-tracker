import { computeUnits } from '../schedule.js';
import * as store from '../sync.js';
import { agoLabel, courseStyle, esc, linkify, now, scheduleSync, state } from './common.js';
import { sheetEl } from './todo.js';

// ---------- notification center (Moodle changes and course emails, written by the GitHub job) ----------
export function inboxEntries() {
  const prefix = `${state.sem.id}/inbox/`;
  return Object.entries(state.progress)
    .filter(([k, v]) => k.startsWith(prefix) && v.d && !v.d.hidden)
    .map(([key, v]) => ({ key, ...v.d }))
    .sort((a, b) => (b.at || '').localeCompare(a.at || ''));
}

export function inboxHtml(entries) {
  const courses = computeUnits(state.sem, now());
  const rows = entries.map((m) => {
    const c = courses.find((x) => x.code === m.course);
    return `<div class="inbox-item ${m.read ? '' : 'unread'}">
      <span class="inbox-icon" aria-hidden="true">${esc(m.icon || '📥')}</span>
      <div class="inbox-body">
        <div class="inbox-text">${esc(m.text)}</div>
        <div class="meta">${c ? `<span class="course-tag colored" ${courseStyle(c)}>${c.emoji} <bdi>${esc(c.short)}</bdi></span> · ` : ''}${m.from ? `${esc(m.from)} · ` : ''}${agoLabel(m.at)}</div>
        ${m.body ? `<details class="inbox-mail"><summary>הצג הודעה</summary><div class="inbox-mail-body">${linkify(m.body)}</div></details>` : ''}
        ${/^https:\/\//.test(m.link || '') ? `<a class="inbox-link" href="${esc(m.link)}" target="_blank" rel="noopener">פתח במודל ›</a>` : ''}
      </div>
    </div>`;
  }).join('');
  return `<div class="sheet-head" style="--c: var(--accent)">
      <div>
        <div class="sheet-title">🔔 עדכונים</div>
        <div class="meta">שינויים בלוח השנה של המודל והודעות מהמייל</div>
      </div>
      <button class="icon-btn sheet-close" data-action="sheet-close" aria-label="סגור">✕</button>
    </div>
    <div class="sheet-list">${rows || '<div class="empty">אין עדכונים עדיין. כשמשהו ישתנה במודל — מטלה חדשה, מועד שזז או מטלה שנמחקה — או כשתגיע הודעה בקורס, זה יופיע כאן.</div>'}</div>
    <div class="sheet-actions">
      <button class="link" data-action="inbox-tasks">למשימות ›</button>
      ${rows ? '<button class="link inbox-clear" data-action="inbox-clear">נקה הכל</button>' : ''}
    </div>`;
}

export function openInbox() {
  state.panel = 'inbox';
  state.sheetKey = null;
  const entries = inboxEntries();
  const d = sheetEl();
  d.innerHTML = `<div class="sheet-inner">${inboxHtml(entries)}</div>`;
  if (!d.open) d.showModal();
  // Seen now (still highlighted in this view); synced so the bell clears on every device.
  const unread = entries.filter((m) => !m.read);
  if (unread.length) {
    const t = Date.now();
    for (const m of unread) state.progress[m.key] = { s: 'set', d: { ...state.progress[m.key].d, read: true }, t };
    store.saveLocal(state.progress);
    updateInboxBadge();
    scheduleSync();
  }
}

export function updateInboxBadge() {
  const n = inboxEntries().filter((m) => !m.read).length;
  const el = document.getElementById('inbox-count');
  if (el) el.textContent = String(n || '');
}

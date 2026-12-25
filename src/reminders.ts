/** Reminders on the home page. When one is due it is sent once to the owner (Telegram and/or email). */
import express from 'express';
import { config } from './config.js';
import { db, log, redact, setSetting } from './db.js';
import { alertRecipients, mailConfigured, notifyOwner } from './mail.js';
import { SetupError } from './n8nsetup.js';
import { findTelegramChat, sendTelegram, telegramAlertsOn, telegramStatus } from './telegram.js';

db.exec(`
CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  due_at INTEGER NOT NULL,
  next_try_at INTEGER NOT NULL,       -- due_at, later after a failed send
  notified_at INTEGER,
  done_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(done_at, notified_at, next_try_at);`);

interface Reminder { id: number; title: string; note: string; due_at: number }
const RETRY_MS = 5 * 60_000;
/** Older than this and never sent (no channel was connected): stays on the home page, but is not sent late. */
const STALE_MS = 24 * 3600_000;

const canSend = () => telegramAlertsOn() || (mailConfigured() && alertRecipients().length > 0);

let busy = false;
export async function sendDueReminders(now = Date.now()): Promise<void> {
  if (busy || !canSend()) return;
  busy = true;
  try {
    const due = db.prepare('SELECT * FROM reminders WHERE done_at IS NULL AND notified_at IS NULL AND next_try_at <= ? AND due_at > ? ORDER BY due_at LIMIT 10').all(now, now - STALE_MS) as Reminder[];
    for (const r of due) {
      const ok = await notifyOwner(`Reminder: ${r.title}`, `${r.note ? `${r.note}\n\n` : ''}Mark it done:\n${config.baseUrl}/#reminders`, { tag: 'reminder', key: `reminder-${r.id}-${r.due_at}` });
      if (ok) db.prepare('UPDATE reminders SET notified_at = ? WHERE id = ? AND due_at = ?').run(Date.now(), r.id, r.due_at);
      else db.prepare('UPDATE reminders SET next_try_at = ? WHERE id = ? AND due_at = ?').run(Date.now() + RETRY_MS, r.id, r.due_at);
    }
  } finally {
    busy = false;
  }
}

export function startReminders(): void {
  const tick = () => void sendDueReminders().catch((e) => log('error', `Reminders: ${redact((e as Error).message)}`));
  setInterval(tick, Number(process.env.REMINDER_TICK_MS ?? 30_000)).unref();
  tick();
}

const bad = (m: string): never => { throw new SetupError(m); };
function input(b: any) {
  const title = String(b?.title ?? '').trim();
  const note = String(b?.note ?? '').trim();
  const due = Number(b?.due_at);
  if (!title) bad('Write what to remind you about');
  if ([...title].length > 200) bad('Keep the title under 200 characters');
  if ([...note].length > 1000) bad('Keep the note under 1,000 characters');
  if (!Number.isFinite(due) || due <= 0) bad('Pick a date and time');
  return { title, note, due_at: Math.floor(due) };
}
const view = () => ({
  reminders: [
    ...db.prepare('SELECT * FROM reminders WHERE done_at IS NULL ORDER BY due_at').all(),
    ...db.prepare('SELECT * FROM reminders WHERE done_at IS NOT NULL ORDER BY done_at DESC LIMIT 5').all(),
  ],
  telegram: telegramStatus(),
  email: mailConfigured() && alertRecipients().length > 0,
});

export const remindersRouter = express.Router();
const wrap = (fn: (req: express.Request) => unknown): express.RequestHandler => async (req, res) => {
  try {
    res.json((await fn(req)) ?? { ok: true });
  } catch (e) {
    const known = e instanceof SetupError;
    if (!known) log('error', `Reminders: ${redact((e as Error).message)}`);
    res.status(known ? 400 : 500).json({ error: known ? (e as Error).message : 'Something went wrong. See Activity for details.' });
  }
};
const changed = (info: { changes: number }) => (info.changes ? view() : bad('That reminder no longer exists'));

remindersRouter.get('/', wrap(view));
remindersRouter.post('/', wrap((req) => {
  const r = input(req.body);
  if (r.due_at < Date.now() - 60_000) bad('Pick a time in the future');
  db.prepare('INSERT INTO reminders (title, note, due_at, next_try_at, created_at) VALUES (@title, @note, @due_at, @due_at, @now)').run({ ...r, now: Date.now() });
  return view();
}));
// Telegram routes come before /:id so "telegram" is never read as an id.
remindersRouter.post('/telegram', wrap(async (req) => ({ ...(await findTelegramChat(req.body?.token)), ...view() })));
remindersRouter.put('/telegram', wrap((req) => { setSetting('tg_alerts', req.body?.alerts ? 'on' : 'off'); return view(); }));
remindersRouter.post('/telegram/test', wrap(async () => {
  await sendTelegram('✅ Autopilot is connected. Reminders and post problems will arrive here.');
  return view();
}));
remindersRouter.put('/:id', wrap((req) => {
  const r = input(req.body);
  return changed(db.prepare('UPDATE reminders SET title=@title, note=@note, due_at=@due_at, next_try_at=@due_at, notified_at=NULL, done_at=NULL WHERE id=@id').run({ ...r, id: Number(req.params.id) }));
}));
remindersRouter.post('/:id/done', wrap((req) => changed(db.prepare('UPDATE reminders SET done_at = ? WHERE id = ?').run(req.body?.done === false ? null : Date.now(), Number(req.params.id)))));
remindersRouter.delete('/:id', wrap((req) => changed(db.prepare('DELETE FROM reminders WHERE id = ?').run(Number(req.params.id)))));

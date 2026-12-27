/**
 * Free trials, owner side (main instance only): the public signup form at /trial, the owner's approve / decline on the
 * Clients page, and alerts when a client's trial is about to end. The app never creates instances itself: an approved
 * request waits here until scripts/client.sh trials, on the server, picks it up through src/trialcli.ts.
 */
import express from 'express';
import { APPS, managed } from './apps.js';
import { clients, clientStatus } from './clients.js';
import { config } from './config.js';
import { db, getSetting, log, redact, setSetting } from './db.js';
import { mailConfigured, notifyOwner, sendMail } from './mail.js';

db.exec(`
CREATE TABLE IF NOT EXISTS trial_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  business TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  ig TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | ready | failed | declined
  client TEXT,                            -- instance name, chosen on approval
  error TEXT,
  mailed INTEGER NOT NULL DEFAULT 0,      -- the login details were emailed
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);`);

export interface TrialRequest {
  id: number; name: string; business: string; email: string; ig: string; phone: string; status: string;
  client: string | null; error: string | null; mailed: number; created_at: number; decided_at: number | null;
}

export const trialDays = (): number => {
  const n = Number((process.env.TRIAL_DAYS ?? '').trim() || 14);
  return Number.isInteger(n) && n >= 0 && n <= 365 ? n : 14;
};
export function trialApps(): string {
  const want = (process.env.TRIAL_APPS ?? '').split(',').map((s) => s.trim());
  return APPS.filter((a) => want.includes(a)).join(',') || 'dm';
}
export const trialsOpen = () => !managed() && trialDays() > 0;
const contact = () => (process.env.TRIAL_CONTACT ?? '').trim() || config.mailReplyTo || 'hello@zealcoder.in';

/** Same rules as scripts/client.sh: these values end up in a command line and an .env file. */
export const NAME_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;
const EMAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}$/;
const IG_RE = /^[A-Za-z0-9._]{1,30}$/;
const RESERVED = ['insta', 'www', 'app', 'api', 'n8n', 'mail', 'admin', 'shared'];

const byId = (id: unknown) => db.prepare('SELECT * FROM trial_requests WHERE id = ?').get(Number(id)) as TrialRequest | undefined;
const nameTaken = (name: string, id = 0) =>
  RESERVED.includes(name) || clients().some((c) => c.name === name)
  || !!db.prepare("SELECT 1 FROM trial_requests WHERE client = ? AND id != ? AND status IN ('approved', 'ready', 'failed')").get(name, id);

/** A free subdomain name made from the Instagram username, e.g. sweet.bakes -> sweet-bakes. */
export function suggestName(ig: string): string {
  const base = ig.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 27);
  const start = base.length >= 2 ? base : `client-${base || '1'}`;
  for (let n = 1; ; n++) {
    const name = n === 1 ? start : `${start}-${n}`;
    if (!nameTaken(name)) return name;
  }
}

// ---------- public form ----------
const hits = new Map<string, { n: number; reset: number }>();
function limited(ip: string): boolean {
  const now = Date.now();
  for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  const h = hits.get(ip) ?? { n: 0, reset: now + 3600_000 };
  h.n++;
  hits.set(ip, h);
  return h.n > 5;
}
const line = (v: unknown, max: number) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);

export const trialSignup = express.Router();
trialSignup.get('/', (_req, res) => void res.json({ open: trialsOpen(), days: trialDays(), contact: contact() }));
trialSignup.post('/', (req, res) => {
  const bad = (status: number, error: string) => void res.status(status).json({ error });
  if (!trialsOpen()) return bad(404, 'Free trials are not open right now.');
  const b = req.body ?? {};
  if (line(b.website, 10)) return void res.json({ ok: true }); // hidden field: only bots fill it in
  const r = {
    name: line(b.name, 80), business: line(b.business, 120), email: line(b.email, 200).toLowerCase(), phone: line(b.phone, 24),
    ig: line(b.ig, 200).replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '').toLowerCase(),
  };
  if (!r.name) return bad(400, 'Please enter your name.');
  if (!EMAIL_RE.test(r.email)) return bad(400, 'Please check the email address.');
  if (!IG_RE.test(r.ig)) return bad(400, 'Please enter your Instagram username, for example sweetbakes.');
  if (r.phone && !/^\+?[\d\s()-]{8,24}$/.test(r.phone)) return bad(400, 'Please check the WhatsApp number, or leave it empty.');
  if (limited(req.ip ?? 'unknown')) return bad(429, 'Too many requests from here. Please try again in an hour.');
  if (db.prepare("SELECT 1 FROM trial_requests WHERE (email = ? OR ig = ?) AND status != 'declined'").get(r.email, r.ig) || clients().some((c) => c.ig.toLowerCase().split(',').includes(r.ig))) {
    return bad(409, `A trial was already requested with this email or Instagram account. For help, write to ${contact()}.`);
  }
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM trial_requests WHERE status = 'pending'").get() as { n: number };
  if (n >= 200) return bad(503, `We have too many requests right now. Please write to ${contact()}.`);
  const id = db.prepare('INSERT INTO trial_requests (name, business, email, ig, phone, created_at) VALUES (@name, @business, @email, @ig, @phone, @now)').run({ ...r, now: Date.now() }).lastInsertRowid;
  log('info', `New trial request from @${r.ig}`);
  void notifyOwner(
    `New trial request: @${r.ig}`,
    `${r.name}${r.business ? ` (${r.business})` : ''} wants to try Autopilot.\n\nInstagram: @${r.ig}\nEmail: ${r.email}${r.phone ? `\nWhatsApp: ${r.phone}` : ''}\n\nApprove or decline:\n${config.baseUrl}/clients`,
    { tag: 'trial', key: `trial-request-${id}` },
  );
  res.json({ ok: true });
});

// ---------- owner ----------
const list = () => ({
  open: trialsOpen(), days: trialDays(), apps: trialApps().split(','), mail: mailConfigured(),
  // When the server script last looked for approved requests; tells the page whether automatic setup is running.
  checkedAt: Number(getSetting('trial_checked_at')) || null,
  requests: (db.prepare("SELECT * FROM trial_requests ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'failed' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END, created_at DESC LIMIT 100").all() as TrialRequest[])
    .map((r) => ({ ...r, suggested: r.client ?? (r.status === 'pending' ? suggestName(r.ig) : null) })),
});

export const trialsRouter = express.Router();
trialsRouter.use((_req, res, next) => (managed() ? void res.status(404).json({ error: 'Not found' }) : next()));
trialsRouter.get('/', (_req, res) => void res.json(list()));
trialsRouter.post('/:id/approve', (req, res) => {
  const r = byId(req.params.id);
  if (!r) return void res.status(404).json({ error: 'No such request' });
  if (!['pending', 'failed'].includes(r.status)) return void res.status(409).json({ error: 'This request was already handled' });
  // A failed setup may have left the instance half made under its first name, so a retry keeps that name.
  const name = r.status === 'failed' && r.client ? r.client : line(req.body?.name, 40).toLowerCase() || suggestName(r.ig);
  if (!NAME_RE.test(name)) return void res.status(400).json({ error: 'The name needs 2-31 characters: a-z, 0-9 and -' });
  if (r.status === 'pending' && nameTaken(name, r.id)) return void res.status(409).json({ error: `"${name}" is already used, pick another name` });
  db.prepare("UPDATE trial_requests SET status = 'approved', client = ?, error = NULL, decided_at = ? WHERE id = ?").run(name, Date.now(), r.id);
  log('info', `Trial approved for @${r.ig} as ${name}`);
  res.json(list());
});
trialsRouter.post('/:id/decline', (req, res) => {
  const done = db.prepare("UPDATE trial_requests SET status = 'declined', decided_at = ? WHERE id = ? AND status IN ('pending', 'failed')").run(Date.now(), Number(req.params.id));
  if (!done.changes) return void res.status(409).json({ error: 'This request was already handled' });
  res.json(list());
});
trialsRouter.delete('/:id', (req, res) => {
  const done = db.prepare("DELETE FROM trial_requests WHERE id = ? AND status IN ('declined', 'ready')").run(Number(req.params.id));
  if (!done.changes) return void res.status(409).json({ error: 'Only finished requests can be removed from the list' });
  res.json(list());
});

// ---------- used by src/trialcli.ts ----------
export function nextApproved(): TrialRequest | undefined {
  setSetting('trial_checked_at', Date.now());
  return db.prepare("SELECT * FROM trial_requests WHERE status = 'approved' ORDER BY decided_at LIMIT 1").get() as TrialRequest | undefined;
}
export async function markReady(id: number, url: string, password: string): Promise<boolean> {
  const r = byId(id);
  if (!r || r.status !== 'approved') return false;
  let mailed = false;
  if (mailConfigured()) {
    try {
      await sendMail({
        to: r.email, tag: 'trial', idempotencyKey: `trial-ready-${r.id}`, subject: 'Your Autopilot free trial is ready', replyTo: contact(),
        text: `Hi ${r.name},\n\nYour ${trialDays()}-day free trial of Autopilot is ready.\n\nOpen: ${url}\nPassword: ${password}\n\nThe next step is connecting your Instagram account @${r.ig}. It must be a professional (business or creator) account. We will help you with that: just reply to this email or write to ${contact()}.\n\nWhen the trial ends, automatic replies stop. Your rules and messages are kept.`,
      });
      mailed = true;
    } catch (e) {
      log('warn', `Trial email to @${r.ig} could not be sent: ${redact((e as Error).message)}`);
    }
  }
  db.prepare("UPDATE trial_requests SET status = 'ready', mailed = ?, error = NULL WHERE id = ?").run(mailed ? 1 : 0, id);
  await notifyOwner(`Trial ready: ${r.client}`, `${url} is running for @${r.ig}.\n\n${mailed ? `The login details were emailed to ${r.email}.` : `The login details could NOT be emailed. Get the password on the server with: scripts/client.sh password ${r.client}\nThen send it to ${r.email}.`}\n\nNext: connect their Instagram account.`, { tag: 'trial', key: `trial-owner-ready-${id}` });
  return true;
}
export async function markFailed(id: number, error: string): Promise<void> {
  const msg = redact(error).replace(/\s+/g, ' ').trim().slice(-300) || 'unknown error';
  if (!db.prepare("UPDATE trial_requests SET status = 'failed', error = ? WHERE id = ? AND status = 'approved'").run(msg, id).changes) return;
  const r = byId(id)!;
  await notifyOwner(`Trial setup failed: ${r.client}`, `The instance for @${r.ig} could not be created:\n${msg}\n\nTry again from ${config.baseUrl}/clients`, { tag: 'trial' });
}

// ---------- alerts to the owner ----------
export async function checkTrials(): Promise<void> {
  const remind = Number(process.env.TRIAL_REMIND_DAYS ?? 2) * 86400_000;
  for (const c of clients()) {
    const s = await clientStatus(c).catch(() => null);
    const t = s?.trial;
    if (!t?.endsAt) continue;
    const kind = t.ended ? 'ended' : t.endsAt - Date.now() <= remind ? 'soon' : null;
    const key = `trial_alert_${c.name}`;
    const mark = `${kind}:${t.endsAt}`;
    if (!kind || getSetting(key) === mark) continue;
    const ok = await notifyOwner(
      kind === 'ended' ? `Trial ended: ${c.name}` : `Trial ends in ${t.daysLeft} day${t.daysLeft === 1 ? '' : 's'}: ${c.name}`,
      `${kind === 'ended' ? `The trial of @${c.ig} is over. Their tools are locked and their data is kept.` : `The trial of @${c.ig} is almost over. A good time to talk about a plan.`}\n\nExtend it or make it permanent:\n${config.baseUrl}/clients`,
      { tag: 'trial', key: `trial-owner-${c.name}-${mark}` },
    );
    if (ok) setSetting(key, mark);
  }
}
export function startTrialAlerts(): void {
  if (managed()) return;
  const tick = () => void checkTrials().catch((e) => log('error', `Trial alerts: ${redact((e as Error).message)}`));
  setInterval(tick, Number(process.env.TRIAL_TICK_MS ?? 30 * 60_000)).unref();
  tick();
}

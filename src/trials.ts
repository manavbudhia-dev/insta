/**
 * Free trials, owner side (main instance only). A person registers with name and email at /register and opens the link
 * we email them (that proves the address and signs this browser in to /trial, which is closed to everyone else), then
 * picks their Instagram account there: by sending us a code as a DM, which
 * tells us their username, or by typing it. The trial starts by itself while there is room (TRIAL_MAX_ACTIVE); after
 * that it waits for the owner's Approve on the Clients page. Also alerts the owner when a trial is about to end.
 * The app never creates instances itself: an approved request waits here until scripts/client.sh trials, on the
 * server, picks it up through src/trialcli.ts.
 */
import crypto from 'node:crypto';
import express from 'express';
import { APPS, managed } from './apps.js';
import { clientLoginLink, clients, clientStatus, sendProfile } from './clients.js';
import { config, googleConfigured } from './config.js';
import { db, getSetting, log, redact, setSetting } from './db.js';
import { emailKey, emailProblem } from './emailcheck.js';
import { mailConfigured, notifyOwner, sendMail } from './mail.js';
import { syncTeams } from './workspaces.js';

db.exec(`
CREATE TABLE IF NOT EXISTS trial_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  business TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL,
  ig TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', -- new (not finished yet) | pending | approved | ready | customer | failed | declined
  client TEXT,                            -- instance name, chosen on approval
  error TEXT,
  mailed INTEGER NOT NULL DEFAULT 0,      -- the login details were emailed
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);`);
{
  const have = new Set((db.prepare('PRAGMA table_info(trial_requests)').all() as { name: string }[]).map((c) => c.name));
  const add = (c: string, ddl: string) => { if (!have.has(c)) db.exec(`ALTER TABLE trial_requests ADD COLUMN ${c} ${ddl}`); };
  add('email_key', "TEXT NOT NULL DEFAULT ''");
  add('email_ok', 'INTEGER NOT NULL DEFAULT 0');
  add('ig_ok', 'INTEGER NOT NULL DEFAULT 0');    // proved by a DM from that account
  add('phone_ok', 'INTEGER NOT NULL DEFAULT 0'); // proved by a WhatsApp message from that number
  add('token_hash', 'TEXT');                     // the emailed link; only its hash is kept
  add('token_until', 'INTEGER NOT NULL DEFAULT 0');
  add('code', 'TEXT');                           // what they send us by DM or WhatsApp
  add('code_until', 'INTEGER NOT NULL DEFAULT 0');
  add('mails', 'INTEGER NOT NULL DEFAULT 0');
  add('mailed_at', 'INTEGER NOT NULL DEFAULT 0');
  add('terms_at', 'INTEGER');                    // when they ticked the box, and which version of the terms that was
  add('terms_version', 'TEXT');
  for (const x of db.prepare("SELECT id, email FROM trial_requests WHERE email_key = ''").all() as { id: number; email: string }[]) {
    db.prepare('UPDATE trial_requests SET email_key = ? WHERE id = ?').run(emailKey(x.email), x.id);
  }
}

/** The effective date on public/terms.html and public/refund.html. Change all three together. */
export const TERMS_VERSION = '2026-12-28';

export interface TrialRequest {
  id: number; name: string; business: string; email: string; ig: string; phone: string; status: string;
  client: string | null; error: string | null; mailed: number; created_at: number; decided_at: number | null;
  email_key: string; email_ok: number; ig_ok: number; phone_ok: number; token_hash: string | null; token_until: number;
  code: string | null; code_until: number; mails: number; mailed_at: number;
  terms_at: number | null; terms_version: string | null;
}

export const trialDays = (): number => {
  const n = Number((process.env.TRIAL_DAYS ?? '').trim() || 14);
  return Number.isInteger(n) && n >= 0 && n <= 365 ? n : 14;
};
export function trialApps(): string {
  const want = (process.env.TRIAL_APPS ?? '').split(',').map((s) => s.trim());
  return APPS.filter((a) => want.includes(a)).join(',') || 'dm';
}
/** Open only when email works: without it nobody could confirm their address. */
export const trialsOpen = () => !managed() && trialDays() > 0 && mailConfigured();
const num = (key: string, fallback: number) => {
  const v = (process.env[key] ?? '').trim();
  return /^\d+$/.test(v) ? Number(v) : fallback;
};
const contact = () => (process.env.TRIAL_CONTACT ?? '').trim() || config.mailReplyTo || 'hello@zealcoder.in';

/** Same rules as scripts/client.sh: these values end up in a command line and an .env file. */
export const NAME_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;
const IG_RE = /^[A-Za-z0-9._]{1,30}$/;
const RESERVED = ['insta', 'www', 'app', 'api', 'n8n', 'mail', 'admin', 'shared'];

const byId = (id: unknown) => db.prepare('SELECT * FROM trial_requests WHERE id = ?').get(Number(id)) as TrialRequest | undefined;
const nameTaken = (name: string, id = 0) =>
  RESERVED.includes(name) || clients().some((c) => c.name === name)
  || !!db.prepare("SELECT 1 FROM trial_requests WHERE client = ? AND id != ? AND status IN ('approved', 'ready', 'customer', 'failed')").get(name, id);

/** A free subdomain name made from the Instagram username, e.g. sweet.bakes -> sweet-bakes. */
export function suggestName(ig: string): string {
  const base = ig.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 27);
  const start = base.length >= 2 ? base : `client-${base || '1'}`;
  for (let n = 1; ; n++) {
    const name = n === 1 ? start : `${start}-${n}`;
    if (!nameTaken(name)) return name;
  }
}

// ---------- public signup ----------
const HOUR = 3600_000;
const LINK_MS = 24 * HOUR;
const hits = new Map<string, { n: number; reset: number }>();
function limited(key: string, max: number): boolean {
  const now = Date.now();
  for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  const h = hits.get(key) ?? { n: 0, reset: now + HOUR };
  h.n++;
  hits.set(key, h);
  return h.n > max;
}
const line = (v: unknown, max: number) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const sha = (v: string) => crypto.createHash('sha256').update(v).digest('hex');
class Bad extends Error { constructor(message: string, readonly status = 400) { super(message); } }
const wrap = (fn: (req: express.Request, res: express.Response) => unknown): express.RequestHandler => async (req, res) => {
  try {
    if (!trialsOpen()) throw new Bad('Free trials are not open right now.', 404);
    res.json(await fn(req, res));
  } catch (e) {
    const known = e instanceof Bad;
    if (!known) log('error', `Trial signup: ${redact((e as Error).message)}`);
    res.status(known ? e.status : 500).json({ error: known ? e.message : 'Something went wrong. Please try again.' });
  }
};

/** Emails the link. At most one a minute and five a day per address, and a daily total, so the form cannot be used to spam people. */
async function sendLink(r: TrialRequest): Promise<void> {
  const now = Date.now();
  if (now - r.mailed_at < 60_000) return;
  const today = r.mailed_at > now - 24 * HOUR ? r.mails : 0;
  if (today >= 5) throw new Bad(`We already sent several links to this address today. Look in spam too, or write to ${contact()}.`, 429);
  const day = `trial_mails_${new Date(now).toISOString().slice(0, 10)}`;
  const sent = Number(getSetting(day)) || 0;
  if (sent >= num('TRIAL_MAILS_PER_DAY', 60)) throw new Bad(`Too many signups today. Please try again tomorrow or write to ${contact()}.`, 503);
  const token = crypto.randomBytes(32).toString('base64url');
  // Counted before sending, so parallel requests cannot slip past the limits.
  setSetting(day, sent + 1);
  db.prepare("DELETE FROM settings WHERE key LIKE 'trial_mails_%' AND key != ?").run(day);
  db.prepare('UPDATE trial_requests SET mails = ?, mailed_at = ? WHERE id = ?').run(today + 1, now, r.id);
  try {
    // After the #, so the token never reaches a server log.
    await sendMail({
      to: r.email, tag: 'trial', replyTo: contact(), subject: r.email_ok ? 'Your link to Autopilot' : 'Confirm your email to start your Autopilot trial',
      text: `Hi ${r.name},\n\n${r.email_ok ? 'Open this link to go to your trial:' : 'Open this link to confirm your email and start your free trial:'}\n${config.baseUrl}/trial/setup#${token}\n\nIt works for 24 hours. If you did not ask for this, ignore this email and nothing happens.`,
    });
  } catch (e) {
    log('warn', `Trial link could not be emailed: ${redact((e as Error).message)}`);
    db.prepare('UPDATE trial_requests SET mailed_at = 0 WHERE id = ?').run(r.id);
    throw new Bad('We could not send the email. Please check the address and try again.', 502);
  }
  db.prepare('UPDATE trial_requests SET token_hash = ?, token_until = ? WHERE id = ?').run(sha(token), now + LINK_MS, r.id);
}

export const trialSignup = express.Router();
trialSignup.get('/', (_req, res) => void res.json({ open: trialsOpen(), days: trialDays(), contact: contact(), ...(googleConfigured() ? { google: true } : {}) }));

// Step 1: name and email. The answer does not say whether the address is already known.
trialSignup.post('/', wrap(async (req) => {
  const b = req.body ?? {};
  if (line(b.website, 10)) return { ok: true }; // hidden field: only bots fill it in
  const name = line(b.name, 80);
  const email = line(b.email, 201).toLowerCase();
  // The name goes into an email to that address, so it must not carry a message or a link.
  if (!name || [...name].length > 50 || /[<>/\\@:]|www\.|\.\w{2,}/i.test(name)) throw new Bad('Please enter just your name.');
  if (limited(`ip:${req.ip}`, num('TRIAL_SIGNUPS_PER_HOUR', 8))) throw new Bad('Too many requests from here. Please try again in an hour.', 429);
  const problem = await emailProblem(email);
  if (problem) throw new Bad(problem);
  const key = emailKey(email);
  db.prepare("DELETE FROM trial_requests WHERE status = 'new' AND created_at < ?").run(Date.now() - 7 * 24 * HOUR);
  let r = db.prepare('SELECT * FROM trial_requests WHERE email_key = ? ORDER BY id DESC LIMIT 1').get(key) as TrialRequest | undefined;
  if (r?.status === 'declined') throw new Bad(`Please write to ${contact()} about a trial.`, 409);
  if (!r) {
    r = byId(db.prepare("INSERT INTO trial_requests (name, business, email, email_key, ig, status, created_at) VALUES (?, ?, ?, ?, '', 'new', ?)").run(name, line(b.business, 120), email, key, Date.now()).lastInsertRowid)!;
  } else if (r.status === 'new' && !r.email_ok) {
    db.prepare('UPDATE trial_requests SET name = ?, business = ?, email = ? WHERE id = ?').run(name, line(b.business, 120), email, r.id);
    r = byId(r.id)!;
  }
  await sendLink(r);
  return { ok: true };
}));

// Registered before, on another device or signed out: the same kind of link. The answer never says whether we know the address.
trialSignup.post('/signin', wrap(async (req) => {
  const email = line(req.body?.email, 201).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Bad('Please check the email address.');
  if (limited(`ip:${req.ip}`, num('TRIAL_SIGNUPS_PER_HOUR', 8))) throw new Bad('Too many requests from here. Please try again in an hour.', 429);
  const r = db.prepare("SELECT * FROM trial_requests WHERE email_key = ? AND status != 'declined' ORDER BY id DESC LIMIT 1").get(emailKey(email)) as TrialRequest | undefined;
  if (r) await sendLink(r).catch((e) => log('warn', `Trial sign-in link: ${redact((e as Error).message)}`));
  return { ok: true };
}));
/**
 * Someone who is not a dashboard owner came back from Google with a confirmed address: that registers them, or signs them
 * in to the trial they already have. Returns where to send them, or null when trials are closed.
 */
export async function trialGoogle(req: express.Request, res: express.Response, email: string, googleName: string): Promise<string | null> {
  if (!trialsOpen()) return null;
  const error = (m: string) => `/register?error=${encodeURIComponent(m)}`;
  const key = emailKey(email);
  let r = db.prepare('SELECT * FROM trial_requests WHERE email_key = ? ORDER BY id DESC LIMIT 1').get(key) as TrialRequest | undefined;
  if (r?.status === 'declined') return error(`Please write to ${contact()} about a trial.`);
  if (!r) {
    if (limited(`ip:${req.ip}`, num('TRIAL_SIGNUPS_PER_HOUR', 8))) return error('Too many requests from here. Please try again in an hour.');
    const problem = await emailProblem(email);
    if (problem) return error(problem);
    const name = line(googleName, 50) || email.split('@')[0];
    r = byId(db.prepare("INSERT INTO trial_requests (name, email, email_key, email_ok, ig, status, created_at) VALUES (?, ?, ?, 1, '', 'new', ?)").run(name, email, key, Date.now()).lastInsertRowid)!;
    log('info', 'New trial registration with Google');
  } else if (!r.email_ok) db.prepare('UPDATE trial_requests SET email_ok = 1 WHERE id = ?').run(r.id);
  remember(req, res, r);
  // Already running: straight into their own dashboard.
  const c = ['ready', 'customer'].includes(r.status) ? clients().find((x) => x.name === r.client) : undefined;
  const link = c && await clientLoginLink(c).catch(() => null);
  return link ? `${c!.url}${link.path}` : '/trial';
}
trialSignup.post('/signout', wrap((req, res) => {
  const c = cookieOf(req);
  if (c) db.prepare('DELETE FROM trial_sessions WHERE hash = ?').run(sha(c));
  setCookie(res, '', 0);
  return { ok: true };
}));

// ---------- step 2, with the emailed link ----------
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 6 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');

// Whoever opened the link stays signed in to /trial in that browser. Only a hash of the cookie is stored.
db.exec('CREATE TABLE IF NOT EXISTS trial_sessions (hash TEXT PRIMARY KEY, request_id INTEGER NOT NULL, until INTEGER NOT NULL)');
const SESSION_MS = 60 * 24 * HOUR;
const COOKIE = 'trial_session';
const cookieOf = (req: express.Request) => new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]{43})(?:;|$)`).exec(req.headers.cookie ?? '')?.[1];
const setCookie = (res: express.Response, value: string, maxAge: number) =>
  void res.append('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.baseUrl.startsWith('https://') ? '; Secure' : ''}`);
export function registered(req: express.Request): TrialRequest | undefined {
  const c = cookieOf(req);
  if (!c || !trialsOpen()) return undefined;
  return db.prepare("SELECT r.* FROM trial_sessions s JOIN trial_requests r ON r.id = s.request_id WHERE s.hash = ? AND s.until > ? AND r.status != 'declined'").get(sha(c), Date.now()) as TrialRequest | undefined;
}
export const isRegistered = (req: express.Request) => !!registered(req);
function remember(req: express.Request, res: express.Response, r: TrialRequest): void {
  if (registered(req)?.id === r.id) return;
  const value = crypto.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM trial_sessions WHERE until < ? OR request_id NOT IN (SELECT id FROM trial_requests)').run(Date.now());
  db.prepare('INSERT INTO trial_sessions (hash, request_id, until) VALUES (?, ?, ?)').run(sha(value), r.id, Date.now() + SESSION_MS);
  setCookie(res, value, SESSION_MS / 1000);
}

function byToken(req: express.Request): TrialRequest {
  if (!req.body?.token) {
    const r = registered(req);
    if (r) return r;
    throw new Bad('Please register or sign in first.', 401);
  }
  const t = typeof req.body?.token === 'string' ? req.body.token : '';
  const r = /^[\w-]{43}$/.test(t) ? (db.prepare('SELECT * FROM trial_requests WHERE token_hash = ? AND token_until > ?').get(sha(t), Date.now()) as TrialRequest | undefined) : undefined;
  if (!r) throw new Bad('This link has expired. Ask for a new one.', 410);
  return r;
}
/** Our Instagram account people send the code to. Only offered while DMs really reach this server. */
function igChannel(): string | null {
  const user = getSetting('ig_username');
  if (!user || !getSetting('ig_token') || !IG_RE.test(user) || process.env.TRIAL_IG_CODE === '0') return null;
  const seen = db.prepare("SELECT 1 FROM messages WHERE direction = 'in' AND kind != 'comment' AND created_at > ? LIMIT 1").get(Date.now() - 30 * 24 * HOUR);
  return seen || process.env.TRIAL_IG_CODE === '1' ? user : null;
}
/** Our WhatsApp number, unless it is Meta's test number. People message us first, so no OTP has to be paid for. */
function waChannel(): string | null {
  const digits = getSetting('wa_display_phone').replace(/\D/g, '');
  if (process.env.TRIAL_WA_CODE === '0' || !getSetting('wa_phone_id') || !getSetting('wa_token') || digits.length < 8) return null;
  return /test number/i.test(getSetting('wa_display_name')) ? null : digits;
}
function view(r: TrialRequest) {
  if (r.status === 'new' && (!r.code || r.code_until < Date.now() + 10 * 60_000)) {
    r.code = newCode();
    db.prepare('UPDATE trial_requests SET code = ?, code_until = ? WHERE id = ?').run(r.code, Date.now() + HOUR, r.id);
  }
  const code = `AP-${r.code}`;
  const ig = igChannel();
  const wa = waChannel();
  return {
    status: r.status, name: r.name, email: r.email, days: trialDays(), contact: contact(),
    ig: r.ig || null, igVerified: !!r.ig_ok, phone: r.phone || null, phoneVerified: !!r.phone_ok,
    ...(r.status === 'new' ? { code, igChat: ig && { user: ig, url: `https://ig.me/m/${ig}` }, waChat: wa && `https://wa.me/${wa}?text=${encodeURIComponent(`${code} (send this to confirm my number)`)}` } : {}),
  };
}

// Opening the link proves the address. The page also calls this to see whether a code has arrived or the setup is done.
trialSignup.post('/state', wrap((req, res) => {
  const r = byToken(req);
  if (req.body?.token) remember(req, res, r);
  if (!r.email_ok) {
    db.prepare('UPDATE trial_requests SET email_ok = 1 WHERE id = ?').run(r.id);
    r.email_ok = 1;
  }
  return view(r);
}));

const cleanIg = (v: unknown) => line(v, 200).replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '').toLowerCase();
const igTaken = (ig: string, id: number) =>
  !!db.prepare("SELECT 1 FROM trial_requests WHERE ig = ? AND id != ? AND status NOT IN ('new', 'declined')").get(ig, id)
  || clients().some((c) => c.ig.toLowerCase().split(',').includes(ig));

/** Instances that exist or are being made because of a trial; each one takes memory on the server. */
function activeTrials(): number {
  const names = new Set(clients().map((c) => c.name));
  return (db.prepare("SELECT client, status FROM trial_requests WHERE status IN ('approved', 'ready', 'failed')").all() as { client: string; status: string }[])
    .filter((x) => x.status !== 'ready' || names.has(x.client)).length;
}

trialSignup.post('/start', wrap((req) => {
  const r = byToken(req);
  if (r.status !== 'new') return view(r); // pressed twice
  if (!r.email_ok) throw new Bad('Please open the link from your email first.');
  const ig = r.ig_ok ? r.ig : cleanIg(req.body?.ig);
  if (!IG_RE.test(ig) || /^\.|\.$|\.\./.test(ig)) throw new Bad('Please enter your Instagram username, for example sweetbakes.');
  if (igTaken(ig, r.id)) throw new Bad(`@${ig} already has a trial or an account. For help, write to ${contact()}.`, 409);
  let phone = r.phone;
  if (!r.phone_ok) {
    phone = line(req.body?.phone, 24);
    const d = phone.replace(/\D/g, '');
    if (phone && (!/^\+?[\d\s()-]+$/.test(phone) || d.length < 10 || d.length > 15 || (d.length === 10 && !/^[6-9]/.test(d)))) throw new Bad('Please check the phone number, or leave it empty.');
  }
  if (req.body?.agree !== true) throw new Bad('Please tick the box to accept the Terms and Conditions and the Refund Policy.');
  const auto = process.env.TRIAL_AUTO !== '0' && activeTrials() < num('TRIAL_MAX_ACTIVE', 5);
  db.prepare('UPDATE trial_requests SET ig = ?, phone = ?, status = ?, client = ?, code = NULL, decided_at = ?, terms_at = ?, terms_version = ? WHERE id = ?')
    .run(ig, phone, auto ? 'approved' : 'pending', auto ? suggestName(ig) : null, auto ? Date.now() : null, Date.now(), TERMS_VERSION, r.id);
  log('info', `Trial ${auto ? 'started' : 'requested'} by @${ig}`);
  void notifyOwner(
    auto ? `New trial started: @${ig}` : `New trial request: @${ig}`,
    `${r.name}${r.business ? ` (${r.business})` : ''} ${auto ? 'started a free trial.' : 'is waiting for your approval.'}\n\nInstagram: @${ig} (${r.ig_ok ? 'confirmed by DM' : 'typed, not confirmed'})\nEmail: ${r.email} (confirmed)${phone ? `\nWhatsApp: ${phone} (${r.phone_ok ? 'confirmed' : 'not confirmed'})` : ''}\n\n${config.baseUrl}/clients`,
    { tag: 'trial', key: `trial-request-${r.id}` },
  );
  return view(byId(r.id)!);
}));

/** One click into their own dashboard, without typing the password. */
trialSignup.post('/open', wrap(async (req) => {
  const r = byToken(req);
  const c = ['ready', 'customer'].includes(r.status) ? clients().find((x) => x.name === r.client) : undefined;
  if (!c) throw new Bad('Your trial is not ready yet.', 409);
  try {
    return { url: `${c.url}${(await clientLoginLink(c)).path}` };
  } catch (e) {
    log('warn', `Trial sign-in link for ${c.name}: ${redact((e as Error).message)}`);
    throw new Bad(`We could not open it. Use the password from the email at ${c.url}`, 502);
  }
}));

// ---------- codes that arrive as an Instagram DM or a WhatsApp message ----------
function byCode(text: string): TrialRequest | undefined {
  const m = /(?:^|\s)AP-?([A-HJ-NP-Z2-9]{6})(?=\s|$|[.!])/i.exec(text);
  if (!m || managed()) return undefined;
  return db.prepare("SELECT * FROM trial_requests WHERE code = ? AND code_until > ? AND status = 'new' AND email_ok = 1").get(m[1].toUpperCase(), Date.now()) as TrialRequest | undefined;
}
export const isTrialCode = (text: string) => !!byCode(text);
/** Returns the reply to send, or null when the message is not a trial code. */
export function confirmInstagram(text: string, username: string | null): string | null {
  const r = byCode(text);
  if (!r) return null;
  if (!username || !IG_RE.test(username)) return 'We got your code but could not read your username. Please type it on the trial page.';
  const ig = username.toLowerCase();
  if (igTaken(ig, r.id)) return `@${ig} already has a trial or an account. For help, write to ${contact()}.`;
  db.prepare('UPDATE trial_requests SET ig = ?, ig_ok = 1 WHERE id = ?').run(ig, r.id);
  return `Thanks, @${ig} is confirmed. Go back to the trial page to finish.`;
}
export function confirmWhatsApp(text: string, waId: string): string | null {
  const r = byCode(text);
  if (!r || !/^\d{8,15}$/.test(waId)) return null;
  db.prepare('UPDATE trial_requests SET phone = ?, phone_ok = 1 WHERE id = ?').run(`+${waId}`, r.id);
  return 'Thanks, your number is confirmed. Go back to the trial page to finish.';
}

// ---------- owner ----------
const list = () => ({
  open: trialsOpen(), days: trialDays(), apps: trialApps().split(','), mail: mailConfigured(),
  // When the server script last looked for approved requests; tells the page whether automatic setup is running.
  checkedAt: Number(getSetting('trial_checked_at')) || null,
  maxActive: num('TRIAL_MAX_ACTIVE', 5), auto: process.env.TRIAL_AUTO !== '0', active: activeTrials(),
  unfinished: (db.prepare("SELECT COUNT(*) AS n FROM trial_requests WHERE status = 'new'").get() as { n: number }).n,
  requests: (db.prepare("SELECT * FROM trial_requests WHERE status != 'new' ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'failed' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END, created_at DESC LIMIT 100").all() as TrialRequest[])
    .map(({ token_hash: _t, code: _c, ...r }) => ({ ...r, suggested: r.client ?? (r.status === 'pending' ? suggestName(r.ig) : null) })),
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
  const done = db.prepare("DELETE FROM trial_requests WHERE id = ? AND status IN ('declined', 'ready', 'customer')").run(Number(req.params.id));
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
  await syncTeams(r.client ?? undefined);
  await notifyOwner(`Trial ready: ${r.client}`, `${url} is running for @${r.ig}.\n\n${mailed ? `The login details were emailed to ${r.email}.` : `The login details could NOT be emailed. Get the password on the server with: scripts/client.sh password ${r.client}\nThen send it to ${r.email}.`}\n\nNext: connect their Instagram account.`, { tag: 'trial', key: `trial-owner-ready-${id}` });
  return true;
}
export async function markFailed(id: number, error: string): Promise<void> {
  const msg = redact(error).replace(/\s+/g, ' ').trim().slice(-300) || 'unknown error';
  if (!db.prepare("UPDATE trial_requests SET status = 'failed', error = ? WHERE id = ? AND status = 'approved'").run(msg, id).changes) return;
  const r = byId(id)!;
  await notifyOwner(`Trial setup failed: ${r.client}`, `The instance for @${r.ig} could not be created:\n${msg}\n\nTry again from ${config.baseUrl}/clients`, { tag: 'trial' });
}

// ---------- accounts their owner deleted ----------
/** The next instance whose week is over. Asked from the instance itself, right now, so a change of mind always counts. */
export async function dueDeletion(): Promise<string | null> {
  for (const c of clients()) {
    const s = await clientStatus(c).catch(() => null);
    if (Number(s?.deleteAt) > 0 && s.deleteAt <= Date.now()) return c.name;
  }
  return null;
}
/** After the server removed it: forget the registration too, and say so. */
export async function markDeleted(name: string): Promise<void> {
  const r = db.prepare("SELECT * FROM trial_requests WHERE client = ? AND status IN ('ready', 'customer')").get(name) as TrialRequest | undefined;
  if (r) {
    db.prepare('DELETE FROM trial_sessions WHERE request_id = ?').run(r.id);
    db.prepare('DELETE FROM trial_requests WHERE id = ?').run(r.id);
    if (mailConfigured()) {
      await sendMail({ to: r.email, tag: 'account', replyTo: contact(), idempotencyKey: `deleted-${r.id}`, subject: 'Your Autopilot account has been deleted', text: `Hi ${r.name},\n\nYour Autopilot workspace and everything in it has been deleted, as you asked.\n\nYou can also remove Autopilot from Instagram: Settings, Website permissions, Apps and websites.\n\nQuestions? Write to ${contact()}.` })
        .catch((e) => log('warn', `Deletion email: ${redact((e as Error).message)}`));
    }
  }
  for (const k of [`delete_alert_${name}`, `trial_alert_${name}`]) db.prepare('DELETE FROM settings WHERE key = ?').run(k);
  log('info', `Client ${name} was deleted at their request`);
  await notifyOwner(`Account deleted: ${name}`, `The workspace "${name}" and its data were deleted, as its owner asked a week ago.`, { tag: 'trial' });
}

// ---------- alerts to the owner ----------
export async function checkTrials(): Promise<void> {
  await syncTeams();
  const remind = Number(process.env.TRIAL_REMIND_DAYS ?? 2) * 86400_000;
  for (const c of clients()) {
    const s = await clientStatus(c).catch(() => null);
    const t = s?.trial;
    if (s && !s.hasProfile) {
      const r = db.prepare("SELECT name, business, phone FROM trial_requests WHERE client = ? AND status IN ('ready', 'customer')").get(c.name) as { name: string; business: string; phone: string } | undefined;
      if (r) await sendProfile(c, r).catch(() => {});
    }
    if (s?.deleteAt) {
      const k = `delete_alert_${c.name}`;
      if (getSetting(k) !== String(s.deleteAt) && await notifyOwner(`${c.name} asked to delete their account`, `@${c.ig} asked to delete their workspace ${c.url}. Everything there has stopped. It is deleted on ${new Date(s.deleteAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' })} unless they change their mind.`, { tag: 'trial', key: `${k}-${s.deleteAt}` })) setSetting(k, String(s.deleteAt));
      continue; // no "your trial is ending" on top
    }
    // Made permanent: a customer now, so it no longer takes one of the trial places.
    if (s && !t) db.prepare("UPDATE trial_requests SET status = 'customer' WHERE client = ? AND status = 'ready'").run(c.name);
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
  // After a deploy the clients start together with this instance, so the first round can miss them.
  setTimeout(tick, 60_000).unref();
}

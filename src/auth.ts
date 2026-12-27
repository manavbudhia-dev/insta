import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config, googleConfigured } from './config.js';
import { db, log } from './db.js';
import { notifyOwner } from './mail.js';

const SESSION_DAYS = 30;
// Over HTTPS the __Host- prefix makes browsers refuse a cookie that was planted by a subdomain or over plain HTTP.
const isHttps = () => config.baseUrl.startsWith('https://');
const cookieName = () => (isHttps() ? '__Host-sid' : 'sid');

function sign(data: string): string {
  return crypto.createHmac('sha256', config.sessionSecret).update(data).digest('base64url');
}

/** Stateless signed token: "<purpose>.<expiry>.<nonce>.<hmac>". */
export function makeToken(purpose: string, ttlMs: number): string {
  const body = `${purpose}.${Date.now() + ttlMs}.${crypto.randomBytes(9).toString('base64url')}`;
  return `${body}.${sign(body)}`;
}
export function checkToken(purpose: string, value: string | undefined): boolean {
  if (!value) return false;
  const i = value.lastIndexOf('.');
  if (i < 0) return false;
  const body = value.slice(0, i);
  const mac = Buffer.from(value.slice(i + 1));
  const expected = Buffer.from(sign(body));
  if (mac.length !== expected.length || !crypto.timingSafeEqual(mac, expected)) return false;
  const [p, exp] = body.split('.');
  return p === purpose && Number(exp) > Date.now();
}

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

/** Changing ADMIN_PASSWORD ends every session; the fingerprint is not reversible. */
function passwordFingerprint(): string {
  return crypto.createHash('sha256').update(`pw:${config.sessionSecret}:${config.adminPassword}`).digest('hex').slice(0, 16);
}

/** A session cookie is only honoured while its nonce is still on the server, so logout really ends it. */
function sessionNonce(value: string | undefined): string | undefined {
  return value && checkToken('session', value) ? value.split('.')[2] : undefined;
}

// Sessions of team members carry their id; the owner's have none.
if (!(db.prepare('PRAGMA table_info(sessions)').all() as { name: string }[]).some((c) => c.name === 'member_id')) db.exec('ALTER TABLE sessions ADD COLUMN member_id INTEGER');

function session(req: Request): { member_id: number | null } | undefined {
  const nonce = sessionNonce(readCookie(req, cookieName()));
  if (!nonce) return undefined;
  const row = db.prepare('SELECT expires_at, pw_fp, member_id FROM sessions WHERE nonce = ?').get(nonce) as { expires_at: number; pw_fp: string; member_id: number | null } | undefined;
  return row && row.expires_at > Date.now() && row.pw_fp === passwordFingerprint() ? row : undefined;
}

/** The owner, or a team member on a request that teamGate (team.ts) has let through. */
export function isLoggedIn(req: Request): boolean {
  const s = session(req);
  return !!s && (s.member_id === null || (req as any).teamAllowed === true);
}
// Whether signing in proved that the address is theirs (Google, or a link only they were emailed).
if (!(db.prepare('PRAGMA table_info(sessions)').all() as { name: string }[]).some((c) => c.name === 'verified')) db.exec('ALTER TABLE sessions ADD COLUMN verified INTEGER NOT NULL DEFAULT 0');
export function sessionVerified(req: Request): boolean {
  if (!session(req)) return false;
  return !!(db.prepare('SELECT verified FROM sessions WHERE nonce = ?').get(sessionNonce(readCookie(req, cookieName()))) as { verified: number } | undefined)?.verified;
}
export const sessionMemberId = (req: Request): number | null => session(req)?.member_id ?? null;

export interface SessionUser { method: 'password' | 'google' | 'link'; email: string | null; name: string | null; picture: string | null }

/** The signed-in dashboard user, with the Google name and profile photo when they signed in with Google. */
export function currentUser(req: Request): SessionUser | null {
  if (!session(req)) return null;
  const nonce = sessionNonce(readCookie(req, cookieName()));
  const r = db.prepare('SELECT email, name, picture FROM sessions WHERE nonce = ?').get(nonce) as { email: string | null; name: string | null; picture: string | null } | undefined;
  return { method: r?.email ? 'google' : 'password', email: r?.email ?? null, name: r?.name ?? null, picture: r?.picture ?? null };
}

/** Only Google's own photo host, over HTTPS: anything else is dropped rather than shown. */
export function safePicture(v: unknown): string | null {
  try {
    const u = new URL(String(v ?? ''));
    return u.protocol === 'https:' && /(^|\.)googleusercontent\.com$/.test(u.hostname) ? u.href.slice(0, 1000) : null;
  } catch {
    return null;
  }
}

export function requireLogin(req: Request, res: Response, next: NextFunction): void {
  if (isLoggedIn(req)) return next();
  if (req.originalUrl.startsWith('/api/')) res.status(401).json({ error: 'Not signed in' });
  else res.redirect('/');
}

// Simple in-memory brute-force guard: 8 attempts per 15 minutes per IP.
const attempts = new Map<string, { n: number; reset: number }>();

/** With GOOGLE_ONLY (and Google fully set up) the password form is refused. */
export const passwordLoginEnabled = (): boolean => !(config.googleOnly && googleConfigured());

export function login(req: Request, res: Response): void {
  if (!passwordLoginEnabled()) {
    res.status(403).json({ error: 'Password sign-in is turned off. Use “Continue with Google”.' });
    return;
  }
  const ip = req.ip ?? 'unknown';
  const now = Date.now();
  const a = attempts.get(ip);
  if (a && a.reset > now && a.n >= 8) {
    res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
    return;
  }
  const given = crypto.createHash('sha256').update(String(req.body?.password ?? '')).digest();
  const real = crypto.createHash('sha256').update(config.adminPassword).digest();
  if (!crypto.timingSafeEqual(given, real)) {
    const n = a && a.reset > now ? a.n + 1 : 1;
    attempts.set(ip, a && a.reset > now ? { n, reset: a.reset } : { n, reset: now + 15 * 60_000 });
    log('warn', `Failed dashboard login from ${cleanIp(req)} (attempt ${n}${n >= 8 ? ', locked out for 15 minutes' : ''})`);
    if (n === 8) {
      void notifyOwner(
        `Sign-in attempts blocked on ${new URL(config.baseUrl).host}`,
        `8 wrong passwords in a row came from ${cleanIp(req)}, so that address is locked out of the dashboard for 15 minutes.\n\nIf it was not you, consider a longer ADMIN_PASSWORD or switching to Google sign-in only (GOOGLE_ONLY=true).\n\n${config.baseUrl}`,
        { tag: 'lockout' },
      );
    }
    res.status(401).json({ error: 'Wrong password' });
    return;
  }
  attempts.delete(ip);
  for (const [k, v] of attempts) if (v.reset <= now) attempts.delete(k); // keep the map from growing forever
  startSession(req, res, { method: 'password' });
  res.json({ ok: true });
}

const cleanIp = (req: Request) => (req.ip ?? 'unknown').replace(/[^\w.:%-]/g, '');

/** Signs the browser in (sets the session cookie) and emails the owner a sign-in alert when email is set up. */
export function startSession(req: Request, res: Response, who: { method: 'password' | 'google' | 'link'; email?: string; name?: string; picture?: string | null; member?: number; verified?: boolean }): void {
  const now = Date.now();
  const secure = isHttps() ? '; Secure' : '';
  const ttl = SESSION_DAYS * 86400_000;
  const token = makeToken('session', ttl);
  db.prepare('INSERT INTO sessions (nonce, expires_at, pw_fp, email, name, picture, member_id, verified) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    token.split('.')[2], now + ttl, passwordFingerprint(), who.email ?? null, who.name ? who.name.slice(0, 120) : null, safePicture(who.picture), who.member ?? null, who.method === 'google' || who.verified ? 1 : 0,
  );
  const cookie = `${cookieName()}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DAYS * 86400}${secure}`;
  const prev = res.getHeader?.('Set-Cookie');
  res.setHeader('Set-Cookie', prev == null ? cookie : [...(Array.isArray(prev) ? prev : [String(prev)]), cookie]);
  const how = who.method === 'google' ? `Google (${who.email})` : who.method === 'link' ? `an emailed link (${who.email})` : 'password';
  log('info', `${who.member ? 'Team' : 'Dashboard'} sign-in with ${how} from ${cleanIp(req)}`);
  if (config.signinAlerts && !who.member) {
    const agent = String(req.headers?.['user-agent'] ?? 'unknown').slice(0, 200);
    void notifyOwner(
      `New sign-in to ${new URL(config.baseUrl).host}`,
      `Someone just signed in to your Autopilot dashboard.\n\nMethod: ${how}\nIP address: ${cleanIp(req)}\nBrowser: ${agent}\nTime: ${new Date(now).toUTCString()}\n\nIf this was not you, change ADMIN_PASSWORD on the server (that signs everyone out) and check GOOGLE_ALLOWED_EMAILS.\n\n${config.baseUrl}`,
      { tag: 'signin', key: `signin-${token.split('.')[2]}` },
    );
  }
}

/** Ends the dashboard session (also used by the LinkedIn section's "Sign out"). Appends, so other cookies set on the same response survive. */
export function endSession(req: Request, res: Response): void {
  const nonce = sessionNonce(readCookie(req, cookieName()));
  if (nonce) db.prepare('DELETE FROM sessions WHERE nonce = ?').run(nonce);
  const clear = `${cookieName()}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${isHttps() ? '; Secure' : ''}`;
  const prev = res.getHeader?.('Set-Cookie');
  res.setHeader('Set-Cookie', prev == null ? clear : [...(Array.isArray(prev) ? prev : [String(prev)]), clear]);
}

export function logout(req: Request, res: Response): void {
  endSession(req, res);
  res.json({ ok: true });
}

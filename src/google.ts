/**
 * "Continue with Google" for the dashboard (OAuth 2.0 authorization code flow with PKCE, no extra packages).
 * Only the addresses or @domains in GOOGLE_ALLOWED_EMAILS get into this dashboard. While free trials are open, anyone
 * else lands on their own trial (see trialGoogle); otherwise they are turned away.
 *
 * Google Cloud Console → APIs & Services → Credentials → OAuth client ID (type "Web application"):
 *   Authorized redirect URI:  <BASE_URL>/auth/google/callback
 */
import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import { checkToken, makeToken, safePicture, startSession } from './auth.js';
import { config, googleConfigured } from './config.js';
import { log, redact } from './db.js';
import { notifyOwner } from './mail.js';
import { joined, memberByEmail } from './team.js';
import { ownWorkspace } from './workspaces.js';
import { trialGoogle } from './trials.js';

const STATE_COOKIE = 'g_oauth';
const COOKIE_PATH = '/auth/google';
const TTL_MS = 10 * 60_000;
const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

export const redirectUri = () => `${config.baseUrl}${COOKIE_PATH}/callback`;

/** Where to land after signing in: same-site app paths only, never another host. */
export function safeNext(v: unknown): string {
  const s = String(v ?? '');
  return /^\/(dm|scheduler|linkedin|whatsapp|locked|clients|team|trial)(\/[\w./?=&#-]*)?$/.test(s) && !s.startsWith('//') ? s : '/';
}

/** Exact address match, or a domain entry written as "@example.com". */
export function emailAllowed(email: string): boolean {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf('@');
  if (at < 1) return false;
  const domain = e.slice(at);
  return config.googleAllowed.some((a) => (a.startsWith('@') ? a === domain : a === e));
}

const b64url = (b: Buffer) => b.toString('base64url');
const secure = () => (config.baseUrl.startsWith('https://') ? '; Secure' : '');

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

/** Decodes the ID token's claims. It came straight from Google's token endpoint over TLS, so no signature check is needed. */
export function idTokenClaims(idToken: string): Record<string, any> {
  const part = idToken.split('.')[1];
  if (!part) throw new Error('Google sent no usable ID token');
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

export const googleRouter = express.Router();

googleRouter.get('/', (req: Request, res: Response) => {
  if (!googleConfigured()) {
    res.redirect(`/?login_error=${encodeURIComponent('Google sign-in is not set up on this server.')}`);
    return;
  }
  // The state is signed (so it cannot be forged) and pinned to this browser by a short-lived cookie (so a
  // sign-in started elsewhere cannot be finished here). The PKCE verifier rides in the same cookie.
  const state = makeToken('google', TTL_MS);
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const nonce = state.split('.')[2];
  const next = safeNext(req.query.next);
  const value = encodeURIComponent(JSON.stringify({ state, verifier, next }));
  res.setHeader('Set-Cookie', `${STATE_COOKIE}=${value}; Path=${COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=${TTL_MS / 1000}${secure()}`);
  const q = new URLSearchParams({
    client_id: config.googleClientId,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  // A single allowed address: pre-select it in Google's account chooser. Not for people on a trial.
  if (next === '/trial') { /* any account */ }
  else if (config.googleAllowed.length === 1 && !config.googleAllowed[0].startsWith('@')) q.set('login_hint', config.googleAllowed[0]);
  else if (config.googleAllowed.length === 1) q.set('hd', config.googleAllowed[0].slice(1));
  res.redirect(`${config.googleAuthBase}/o/oauth2/v2/auth?${q}`);
});

googleRouter.get('/callback', async (req: Request, res: Response) => {
  const clear = `${STATE_COOKIE}=; Path=${COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=0${secure()}`;
  res.setHeader('Set-Cookie', clear);
  const fail = (msg: string) => res.redirect(`/?login_error=${encodeURIComponent(msg)}`);

  let saved: { state?: string; verifier?: string; next?: string } = {};
  try {
    saved = JSON.parse(readCookie(req, STATE_COOKIE) ?? '{}');
  } catch {
    /* tampered or missing */
  }
  if (req.query.error) return fail(req.query.error === 'access_denied' ? 'Google sign-in was cancelled.' : `Google said: ${String(req.query.error).slice(0, 100)}`);
  const state = String(req.query.state ?? '');
  if (!googleConfigured()) return fail('Google sign-in is not set up on this server.');
  if (!saved.state || saved.state !== state || !checkToken('google', state) || !saved.verifier) {
    return fail('That sign-in link expired or was started in another browser. Please try again.');
  }

  try {
    const r = await fetch(config.googleTokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: String(req.query.code ?? ''),
        client_id: config.googleClientId,
        client_secret: config.googleClientSecret,
        redirect_uri: redirectUri(),
        grant_type: 'authorization_code',
        code_verifier: saved.verifier,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const tok = (await r.json().catch(() => ({}))) as { id_token?: string; error?: string; error_description?: string };
    if (!r.ok || !tok.id_token) throw new Error(tok.error_description || tok.error || `Google answered ${r.status}`);

    const c = idTokenClaims(tok.id_token);
    const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
    if (!ISSUERS.has(c.iss) || !aud.includes(config.googleClientId)) throw new Error('The Google token was not issued for this app');
    if (!(Number(c.exp) * 1000 > Date.now())) throw new Error('The Google token has expired');
    if (c.nonce !== state.split('.')[2]) throw new Error('The Google token does not belong to this sign-in');
    const email = String(c.email ?? '').toLowerCase();
    if (!email || c.email_verified !== true) return fail('Your Google account has no verified email address.');

    const name = typeof c.name === 'string' ? c.name.trim() : typeof c.given_name === 'string' ? c.given_name.trim() : '';
    // From the trial pages they want their own account, even when they are on the team as well.
    const member = emailAllowed(email) || saved.next === '/trial' ? undefined : memberByEmail(email);
    if (member) {
      joined(member.id);
      startSession(req, res, { method: 'google', email, name: name || member.name, picture: safePicture(c.picture), member: member.id });
      const next = safeNext(saved.next);
      return res.redirect(next === '/' && ownWorkspace(req, email) ? '/#accounts' : next);
    }
    if (!emailAllowed(email) || saved.next === '/trial') {
      const to = await trialGoogle(req, res, email, name);
      if (to) return res.redirect(to);
    }
    if (!emailAllowed(email)) {
      log('warn', `Google sign-in refused for ${email.replace(/[^\w.@+-]/g, '')}: not in GOOGLE_ALLOWED_EMAILS`);
      void notifyOwner(
        `Google sign-in refused on ${new URL(config.baseUrl).host}`,
        `${email} tried to sign in to your Autopilot dashboard with Google and was turned away (not in GOOGLE_ALLOWED_EMAILS).\n\nIP address: ${(req.ip ?? 'unknown').replace(/[^\w.:%-]/g, '')}\nTime: ${new Date().toUTCString()}\n\nTo let them in, add the address to GOOGLE_ALLOWED_EMAILS on the server and restart.`,
        { tag: 'signin-refused', key: `refused-${state.split('.')[2]}` },
      );
      return fail(`${email} is not allowed to sign in here.`);
    }

    startSession(req, res, { method: 'google', email, name: name || undefined, picture: safePicture(c.picture) });
    res.redirect(safeNext(saved.next));
  } catch (e) {
    log('error', `Google sign-in failed: ${redact((e as Error).message)}`);
    fail('Google sign-in failed. Please try again.');
  }
});

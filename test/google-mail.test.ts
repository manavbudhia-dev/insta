/** Sign in with Google and Resend email, against a real server process with mock Google and Resend endpoints. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const APP_PORT = 34911;
const MOCK_PORT = 34912;
const APP = `http://127.0.0.1:${APP_PORT}`;
const MOCK = `http://127.0.0.1:${MOCK_PORT}`;
const CLIENT_ID = 'cid.apps.googleusercontent.com';

// ---- mock Google token endpoint + Resend ----
let idClaims: Record<string, unknown> = {};
let tokenRequests: URLSearchParams[] = [];
const mails: { body: any; headers: http.IncomingHttpHeaders }[] = [];
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (code: number, json: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
    if (req.url === '/token' && req.method === 'POST') {
      const form = new URLSearchParams(raw);
      tokenRequests.push(form);
      if (form.get('client_secret') !== 'gsecret' || !form.get('code_verifier')) return send(400, { error: 'invalid_client' });
      return send(200, { access_token: 'at', id_token: `${b64({ alg: 'RS256' })}.${b64(idClaims)}.sig` });
    }
    if (req.url === '/emails' && req.method === 'POST') {
      if (req.headers.authorization !== 'Bearer re_test') return send(401, { name: 'validation_error', message: 'API key is invalid' });
      mails.push({ body: JSON.parse(raw), headers: req.headers });
      return send(200, { id: `mail-${mails.length}` });
    }
    send(404, {});
  });
});

let child: ChildProcess;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'insta-google-'));

async function until<T>(fn: () => Promise<T> | T, what: string, ms = 5000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
const cookiesOf = (r: Response) => r.headers.getSetCookie().map((c) => c.split(';')[0]);

before(async () => {
  await new Promise<void>((r) => mock.listen(MOCK_PORT, '127.0.0.1', r));
  child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    env: {
      ...process.env, PORT: String(APP_PORT), BASE_URL: APP, DATA_DIR: dataDir,
      ADMIN_PASSWORD: 'correct-horse-battery', SESSION_SECRET: 'x'.repeat(32),
      GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'gsecret', GOOGLE_ALLOWED_EMAILS: 'owner@gmail.com, @zealcoder.in',
      TRIAL_DAYS: '0', GOOGLE_AUTH_BASE: MOCK, GOOGLE_TOKEN_URL: `${MOCK}/token`,
      RESEND_API_KEY: 're_test', MAIL_FROM: 'Autopilot <alerts@zealcoder.in>', ALERT_EMAIL: 'alerts@zealcoder.in', RESEND_BASE: MOCK,
      GRAPH_BASE: `${MOCK}/graph`,
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await until(() => fetch(APP + '/healthz').then((r) => r.ok).catch(() => false), 'server start', 20000);
});
after(() => {
  child?.kill();
  mock.close();
});

/** Starts a Google sign-in and returns the state cookie plus what was sent to Google. */
async function begin(next = '') {
  const r = await fetch(`${APP}/auth/google${next ? `?next=${encodeURIComponent(next)}` : ''}`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  const to = new URL(r.headers.get('location')!);
  return { to, cookie: cookiesOf(r).find((c) => c.startsWith('g_oauth='))! };
}
const claimsFor = (to: URL, email: string, extra: Record<string, unknown> = {}) => ({
  iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 600,
  email, email_verified: true, nonce: to.searchParams.get('nonce'), ...extra,
});
const callback = (to: URL, cookie: string, state = to.searchParams.get('state')!) =>
  fetch(`${APP}/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`, { redirect: 'manual', headers: { cookie } });

test('session endpoint advertises Google and password sign-in', async () => {
  const s = await (await fetch(APP + '/api/session')).json();
  assert.deepEqual(s, { loggedIn: false, google: true, password: true });
});

test('the Google link uses PKCE, a signed state, and the right redirect URI', async () => {
  const { to, cookie } = await begin('/linkedin/');
  assert.equal(to.origin + to.pathname, `${MOCK}/o/oauth2/v2/auth`);
  assert.equal(to.searchParams.get('client_id'), CLIENT_ID);
  assert.equal(to.searchParams.get('redirect_uri'), `${APP}/auth/google/callback`);
  assert.equal(to.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(to.searchParams.get('code_challenge'));
  assert.match(to.searchParams.get('scope')!, /openid/);
  assert.ok(cookie, 'state cookie set');
});

test('an allowed Google account is signed in, sent to "next", and the owner gets a sign-in email', async () => {
  const { to, cookie } = await begin('/linkedin/');
  idClaims = claimsFor(to, 'Owner@Gmail.com', { name: 'Manav Budhia', picture: 'https://lh3.googleusercontent.com/a/photo123=s96-c' });
  mails.length = 0;
  const r = await callback(to, cookie);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/linkedin/');
  const sid = cookiesOf(r).find((c) => c.startsWith('sid=') && c.length > 4);
  assert.ok(sid, 'session cookie set');
  assert.equal(tokenRequests.at(-1)!.get('redirect_uri'), `${APP}/auth/google/callback`);
  const s = await (await fetch(APP + '/api/session', { headers: { cookie: sid! } })).json();
  assert.equal(s.loggedIn, true);
  // Google name and profile photo come along with the session.
  assert.deepEqual(s.user, { method: 'google', email: 'owner@gmail.com', name: 'Manav Budhia', picture: 'https://lh3.googleusercontent.com/a/photo123=s96-c' });
  const shell = await (await fetch(APP + '/api/shell', { headers: { cookie: sid! } })).json();
  assert.equal(shell.user.picture, 'https://lh3.googleusercontent.com/a/photo123=s96-c');
  // The LinkedIn section treats the dashboard owner as its admin, under their Google name.
  const me = await fetch(APP + '/linkedin/api/me', { headers: { cookie: sid! } });
  assert.equal(me.status, 200);
  const mj = await me.json();
  assert.equal(mj.name, 'Manav Budhia');
  assert.equal(mj.picture, 'https://lh3.googleusercontent.com/a/photo123=s96-c');

  const m = await until(() => mails.find((x) => /New sign-in/.test(x.body.subject)), 'sign-in email');
  assert.deepEqual(m.body.to, ['alerts@zealcoder.in']);
  assert.equal(m.body.from, 'Autopilot <alerts@zealcoder.in>');
  assert.match(m.body.text, /Google \(owner@gmail\.com\)/);
  assert.ok(m.headers['idempotency-key']);
});

test('a whole allowed domain works; a photo from any other host is dropped', async () => {
  const { to, cookie } = await begin();
  idClaims = claimsFor(to, 'team@zealcoder.in', { picture: 'https://evil.example/track.png' });
  const r = await callback(to, cookie);
  assert.equal(r.headers.get('location'), '/');
  const sid = cookiesOf(r).find((c) => c.startsWith('sid=') && c.length > 4);
  assert.ok(sid);
  const s = await (await fetch(APP + '/api/session', { headers: { cookie: sid! } })).json();
  assert.equal(s.user.picture, null);
  assert.equal(s.user.name, null);
});

test('an account that is not allowed is refused, and the owner is told', async () => {
  const { to, cookie } = await begin();
  idClaims = claimsFor(to, 'stranger@gmail.com');
  mails.length = 0;
  const r = await callback(to, cookie);
  assert.match(r.headers.get('location')!, /^\/\?login_error=.*not%20allowed/);
  assert.ok(!cookiesOf(r).some((c) => c.startsWith('sid=') && c.length > 4));
  await until(() => mails.find((x) => /refused/.test(x.body.subject) && /stranger@gmail\.com/.test(x.body.text)), 'refusal email');
});

test('while trials are open, other Google accounts get their own trial and never this dashboard', async () => {
  const T = 'http://127.0.0.1:34871';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-gt-'));
  const p = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    env: {
      ...process.env, PORT: '34871', BASE_URL: T, DATA_DIR: dir, ADMIN_PASSWORD: 'correct-horse-battery', SESSION_SECRET: 'x'.repeat(32), EMAIL_DNS_CHECK: '0',
      GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'gsecret', GOOGLE_ALLOWED_EMAILS: 'owner@gmail.com', GOOGLE_AUTH_BASE: MOCK, GOOGLE_TOKEN_URL: `${MOCK}/token`,
      RESEND_API_KEY: 're_test', MAIL_FROM: 'a@zealcoder.in', ALERT_EMAIL: 'alerts@zealcoder.in', RESEND_BASE: MOCK, GRAPH_BASE: `${MOCK}/graph`,
    }, stdio: ['ignore', 'ignore', 'inherit'],
  });
  try {
    await until(() => fetch(T + '/healthz').then((r) => r.ok).catch(() => false), 'trial server start', 20000);
    const signIn = async (email: string, next = '', extra = {}) => {
      const r = await fetch(`${T}/auth/google${next && `?next=${encodeURIComponent(next)}`}`, { redirect: 'manual' });
      const to = new URL(r.headers.get('location')!);
      idClaims = claimsFor(to, email, extra);
      const back = await fetch(`${T}/auth/google/callback?code=abc&state=${encodeURIComponent(to.searchParams.get('state')!)}`, { redirect: 'manual', headers: { cookie: cookiesOf(r)[0] } });
      const c = cookiesOf(back);
      return { hint: to.searchParams.get('login_hint'), to: back.headers.get('location'), sid: c.find((x) => /^sid=./.test(x)), trial: c.find((x) => /^trial_session=./.test(x)) };
    };
    const state = async (cookie: string) => (await fetch(T + '/api/trial/state', { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: '{}' })).json() as Promise<any>;
    const a = await signIn('ruchi.t@gmail.com', '', { name: 'Ruchi' });
    assert.deepEqual([a.to, a.sid], ['/trial', undefined]);
    const s = await state(a.trial!);
    assert.deepEqual([s.status, s.name, s.email], ['new', 'Ruchi', 'ruchi.t@gmail.com'], 'no email link needed');
    assert.equal((await fetch(T + '/api/shell', { headers: { cookie: a.trial! } })).status, 401);
    const again = await signIn('ruchit@gmail.com', '/trial');
    assert.deepEqual([again.hint, (await state(again.trial!)).email], [null, 'ruchi.t@gmail.com'], 'same inbox, same trial');
    const bad = await signIn('x@gmail.com', '', { email_verified: false });
    assert.deepEqual([/login_error/.test(bad.to!), bad.trial], [true, undefined]);
    const owner = await signIn('owner@gmail.com');
    assert.deepEqual([owner.to, !!owner.sid, owner.trial], ['/', true, undefined]);
  } finally {
    p.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a team member signs in with Google as a member, not as the owner; paused, they are refused', async () => {
  const lr = await fetch(APP + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'correct-horse-battery' }) });
  const own = { 'Content-Type': 'application/json', cookie: cookiesOf(lr)[0] };
  const add = (email: string) => fetch(APP + '/api/team', { method: 'POST', headers: own, body: JSON.stringify({ name: 'Priya', email, perms: { instagram: 1 } }) });
  assert.equal((await add('someone@zealcoder.in')).status, 400, 'an owner address cannot be a member');
  const made = await (await add('priya@example.com')).json();
  const signIn = async () => {
    const { to, cookie } = await begin();
    idClaims = claimsFor(to, 'Priya@example.com', { name: 'Priya' });
    return callback(to, cookie);
  };
  const cookie = cookiesOf(await signIn()).find((c) => c.startsWith('sid=') && c.length > 4)!;
  const status = async (p: string) => (await fetch(APP + p, { headers: { cookie } })).status;
  assert.equal((await (await fetch(APP + '/api/session', { headers: { cookie } })).json()).loggedIn, true);
  assert.deepEqual([await status('/api/posts'), await status('/api/settings'), await status('/api/team')], [200, 403, 403]);
  await fetch(`${APP}/api/team/${made.members[0].id}`, { method: 'PUT', headers: own, body: JSON.stringify({ active: false }) });
  assert.equal(await status('/api/posts'), 401);
  assert.ok(!cookiesOf(await signIn()).some((c) => c.startsWith('sid=') && c.length > 4));
});

test('forged state, missing cookie, wrong audience, wrong nonce and unverified email are all refused', async () => {
  const bad = async (r: Response) => {
    assert.equal(r.status, 302);
    assert.match(r.headers.get('location')!, /^\/\?login_error=/);
    assert.ok(!cookiesOf(r).some((c) => c.startsWith('sid=') && c.length > 4));
  };
  let { to, cookie } = await begin();
  idClaims = claimsFor(to, 'owner@gmail.com');
  await bad(await callback(to, cookie, 'google.9999999999999.x.forged'));
  await bad(await fetch(`${APP}/auth/google/callback?code=abc&state=${to.searchParams.get('state')}`, { redirect: 'manual' }));
  ({ to, cookie } = await begin());
  idClaims = claimsFor(to, 'owner@gmail.com', { aud: 'someone-else' });
  await bad(await callback(to, cookie));
  ({ to, cookie } = await begin());
  idClaims = claimsFor(to, 'owner@gmail.com', { nonce: 'other' });
  await bad(await callback(to, cookie));
  ({ to, cookie } = await begin());
  idClaims = claimsFor(to, 'owner@gmail.com', { email_verified: false });
  await bad(await callback(to, cookie));
});

test('"next" can only point inside the app', async () => {
  const { to, cookie } = await begin('https://evil.example/');
  idClaims = claimsFor(to, 'owner@gmail.com');
  const r = await callback(to, cookie);
  assert.equal(r.headers.get('location'), '/');
});

test('a password session has no Google profile', async () => {
  const sid = await passwordSession();
  const s = await (await fetch(APP + '/api/session', { headers: { cookie: sid } })).json();
  assert.deepEqual(s.user, { method: 'password', email: null, name: null, picture: null });
});

async function passwordSession(): Promise<string> {
  const r = await fetch(APP + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'correct-horse-battery' }) });
  assert.equal(r.status, 200);
  return cookiesOf(r).find((c) => c.startsWith('sid='))!;
}

test('password sign-in still works and also sends an alert', async () => {
  mails.length = 0;
  await passwordSession();
  await until(() => mails.find((x) => /New sign-in/.test(x.body.subject) && /Method: password/.test(x.body.text)), 'password sign-in email');
});

test('mail status and test email', async () => {
  const sid = await passwordSession();
  const st = await (await fetch(APP + '/api/mail', { headers: { cookie: sid } })).json();
  assert.deepEqual(st, { configured: true, from: 'Autopilot <alerts@zealcoder.in>', alertTo: ['alerts@zealcoder.in'] });
  mails.length = 0;
  const r = await fetch(APP + '/api/mail/test', { method: 'POST', headers: { cookie: sid } });
  assert.equal(r.status, 200);
  assert.equal(mails.at(-1)?.body.subject, 'Autopilot test email');
  assert.equal(mails.at(-1)?.body.tags?.[0]?.value, 'test');
  assert.match(mails.at(-1)?.body.html, /<a href="http:\/\/127\.0\.0\.1:34911">/);
  assert.equal((await fetch(APP + '/api/mail/test', { method: 'POST' })).status, 401);
});

test('a LinkedIn team invite is emailed to the new member', async () => {
  const sid = await passwordSession();
  mails.length = 0;
  const r = await fetch(APP + '/linkedin/api/users', {
    method: 'POST', headers: { cookie: sid, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'editor@zealcoder.in', role: 'editor' }),
  });
  const j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.equal(j.emailed, true);
  const m = mails.find((x) => x.body.to[0] === 'editor@zealcoder.in');
  assert.ok(m, 'invite email sent');
  assert.ok(m!.body.text.includes(j.tempPassword));
  assert.match(m!.body.text, /\/linkedin\/classic\.html/);
});

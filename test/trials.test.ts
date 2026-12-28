/** Free trials: public signup, owner approval, the server-side command line, expiry on the client instance, extend and make permanent. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { emailKey, emailProblem } from '../src/emailcheck.js';
import Database from 'better-sqlite3';

const MAIN = 'http://127.0.0.1:34851';
const CLIENT = 'http://127.0.0.1:34852';
const SECRET = 't'.repeat(48);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-trial-'));
const mainDir = path.join(tmp, 'main');
const clientDir = path.join(tmp, 'client');
const clientsFile = path.join(tmp, 'clients.json');
fs.writeFileSync(clientsFile, JSON.stringify([{ name: 'oldbakery', url: CLIENT, internal: CLIENT, ig: 'oldbakery', secret: SECRET }]));

const mails: any[] = [];
const resend = http.createServer((req, res) => {
  let b = '';
  req.on('data', (d) => (b += d));
  req.on('end', () => { mails.push(JSON.parse(b)); res.setHeader('Content-Type', 'application/json'); res.end('{"id":"m1"}'); });
});
const env = (url: string, extra: Record<string, string>) => ({
  ...process.env, META_APP_ID: '1', META_CONFIG_ID: '2', PORT: new URL(url).port, BASE_URL: url, ADMIN_PASSWORD: 'correct-horse-battery', SESSION_SECRET: 's'.repeat(32), META_APP_SECRET: 'x'.repeat(20),
  GRAPH_BASE: 'http://127.0.0.1:1', RESEND_API_KEY: 're_test', MAIL_FROM: 'Autopilot <a@zealcoder.in>', RESEND_BASE: 'http://127.0.0.1:34853', SIGNIN_ALERTS: 'false', TRIAL_TICK_MS: '200', ...extra,
});
const mainEnv = env(MAIN, { DATA_DIR: mainDir, CLIENTS_FILE: clientsFile, ALERT_EMAIL: 'owner@zealcoder.in', TRIAL_MAX_ACTIVE: '3', EMAIL_DNS_CHECK: '0' });
const clientEnv = env(CLIENT, { DATA_DIR: clientDir, CONTROL_SECRET: SECRET, CLIENT_NAME: 'oldbakery', ALERT_EMAIL: 'baker@example.com', TRIAL_LENGTH_DAYS: '14', TRIAL_APPS: 'dm', TRIAL_CONTACT: 'hello@zealcoder.in' });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => unknown, what: string) {
  for (let i = 0; i < 100; i++) { if (await ok()) return; await wait(100); }
  throw new Error(`timed out: ${what}`);
}
let procs: ChildProcess[] = [];
async function boot(e: Record<string, any>) {
  const p = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], { env: e, stdio: ['ignore', 'ignore', 'inherit'] });
  procs.push(p);
  await until(() => fetch(e.BASE_URL + '/healthz').then((r) => r.ok).catch(() => false), 'start');
  return p;
}
async function call(base: string, cookie: string, method: string, p: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(base + p, { method, redirect: 'manual', headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), Cookie: cookie, ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.clone().json().catch(() => ({})) as any, res };
}
const login = async (base: string) => (await call(base, '', 'POST', '/api/login', { password: 'correct-horse-battery' })).res.headers.get('set-cookie')!.split(';')[0];
// Async, because the command emails through the mock server in this process.
const cli = (args: string[], input = '') => new Promise<string>((resolve, reject) => {
  const p = spawn(process.execPath, ['--import', 'tsx', 'src/trialcli.ts', ...args], { env: mainEnv as any, stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  p.stdout.on('data', (d) => (out += d));
  p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(`trialcli exit ${code}`))));
  p.stdin.end(input);
});
const signup = (body: any, ip = '1.1.1.1') => call(MAIN, '', 'POST', '/api/trial', body, { 'X-Forwarded-For': ip });
const setEnd = (ms: number) => { const d = new Database(path.join(clientDir, 'app.db')); d.prepare("UPDATE settings SET value = ? WHERE key = 'trial_ends_at'").run(String(ms)); d.close(); };

let mc = '', cc = '', clientProc: ChildProcess;
before(async () => {
  await new Promise<void>((r) => resend.listen(34853, '127.0.0.1', r));
  clientProc = await boot(clientEnv);
  await boot(mainEnv);
  [mc, cc] = await Promise.all([login(MAIN), login(CLIENT)]);
});
after(() => { for (const p of procs) p.kill(); resend.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const linkFor = (email: string) => /\/trial\/setup#([\w-]{43})/.exec(mails.filter((m) => m.to[0] === email && m.text.includes('/trial/setup#')).at(-1)?.text ?? '')?.[1] ?? '';
const step = (p: string, token: string, body: any = {}) => call(MAIN, '', 'POST', `/api/trial${p}`, { token, ...body });
const mdb = <T>(fn: (d: Database.Database) => T): T => { const d = new Database(path.join(mainDir, 'app.db')); try { return fn(d); } finally { d.close(); } };
const sign = (raw: string) => 'sha256=' + crypto.createHmac('sha256', 'x'.repeat(20)).update(raw).digest('hex');

test('email check: format, typos, throwaway inboxes, domains without email', async () => {
  const dnsErr = (code: string) => () => Promise.reject(Object.assign(new Error(code), { code }));
  const good = { resolveMx: async () => [{ exchange: 'mx.x' }], resolve4: async () => [] };
  assert.equal(await emailProblem('meera.shah+shop@gmail.com', good), '');
  for (const e of ['x', 'a@b', 'a..b@x.com', '.a@x.com', 'a@-x.com', 'a b@x.com', 'x$(id)@b.co']) assert.match(await emailProblem(e, good), /check the email/, e);
  assert.equal(await emailProblem('meera@gmial.com', good), 'Did you mean meera@gmail.com?');
  assert.match(await emailProblem('a@mailinator.com', good), /temporary/);
  assert.match(await emailProblem('a@nope.example', { resolveMx: dnsErr('ENOTFOUND'), resolve4: dnsErr('ENOTFOUND') }), /does not receive email/);
  assert.match(await emailProblem('a@nomail.com', { resolveMx: async () => [{ exchange: '' }], resolve4: async () => ['1.1.1.1'] }), /does not receive/);
  assert.equal(await emailProblem('a@plain.com', { resolveMx: dnsErr('ENODATA'), resolve4: async () => ['1.1.1.1'] }), '');
  assert.equal(await emailProblem('a@slow.com', { resolveMx: dnsErr('ETIMEOUT'), resolve4: dnsErr('ETIMEOUT') }), '', 'our own DNS trouble blocks nobody');
  assert.equal(emailKey('M.eera+x@GoogleMail.com'), 'meera@gmail.com');
  assert.equal(emailKey('a.b+x@zoho.com'), 'a.b@zoho.com');
});

test('step 1: only a link is emailed, nothing starts, limits hold', async () => {
  assert.deepEqual((await call(MAIN, '', 'GET', '/api/trial')).json, { open: true, days: 14, contact: 'hello@zealcoder.in' });
  for (const p of ['/register', '/trial/setup']) assert.equal((await fetch(MAIN + p)).status, 200);
  assert.equal((await call(MAIN, '', 'GET', '/trial')).res.headers.get('location'), '/register', 'closed until registered');
  assert.equal((await fetch(MAIN + '/trial.html')).status, 404);
  assert.equal((await call(MAIN, '', 'POST', '/api/trial/state', {})).status, 401);
  assert.equal((await call(CLIENT, '', 'POST', '/api/trial', { name: 'a', email: 'a@gmail.com' })).status, 404, 'not on client instances');
  const ok = { name: 'Meera', business: 'Sweet Bakes', email: 'Meera.Shah@Gmail.com' };
  for (const name of ['', { a: 1 }, 'Win at http://x.io', 'visit evil.com now']) assert.equal((await signup({ ...ok, name }, '2.0.0.1')).status, 400, String(name));
  assert.equal((await signup({ ...ok, email: 'a@mailinator.com' }, '2.0.0.1')).status, 400);
  assert.equal((await call(MAIN, '', 'POST', '/api/trial', ok, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await signup({ ...ok, website: 'spam' })).status, 200);
  assert.equal(mails.length, 0);
  assert.equal((await signup(ok)).status, 200);
  assert.equal(mails.length, 1);
  assert.ok(linkFor('meera.shah@gmail.com'));
  // Same inbox written differently within a minute: same answer, no second email.
  assert.equal((await signup({ ...ok, email: 'meerashah+2@gmail.com' })).status, 200);
  assert.equal(mails.length, 1);
  const l = (await call(MAIN, mc, 'GET', '/api/trials')).json;
  assert.deepEqual([l.requests.length, l.unfinished], [0, 1]);
  const row = mdb((d) => d.prepare('SELECT * FROM trial_requests').get()) as any;
  assert.ok(!JSON.stringify(row).includes(linkFor('meera.shah@gmail.com')), 'only the hash is stored');
  mdb((d) => d.prepare('UPDATE trial_requests SET mails = 5, mailed_at = mailed_at - 120000').run());
  assert.equal((await signup(ok)).status, 429, 'five links a day');
  for (let i = 0; i < 8; i++) await signup({ name: 'x', email: `bad${i}` }, '3.0.0.1');
  assert.equal((await signup({ name: 'x', email: 'x@gmail.com' }, '3.0.0.1')).status, 429);
});

test('step 2: Instagram username and phone come from messages with the code', async () => {
  const token = linkFor('meera.shah@gmail.com');
  assert.equal((await step('/state', 'x'.repeat(43))).status, 410);
  assert.equal((await step('/start', token, { ig: 'sweet.bakes' })).status, 400, 'the link has to be opened first');
  let s = (await step('/state', token)).json;
  assert.deepEqual([s.status, s.igChat, s.waChat], ['new', null, null], 'nothing connected: type it');
  assert.match(s.code, /^AP-[A-Z2-9]{6}$/);
  // Connect our Instagram account and a WhatsApp number.
  mdb((d) => {
    const set = d.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const [k, v] of Object.entries({ ig_user_id: '178', ig_username: 'zealcoder_in', ig_token: 'tok', wa_phone_id: '555', wa_token: 'tok', wa_display_phone: '+91 73301 10010', wa_display_name: 'Test Number' })) set.run(k, v);
    d.prepare("INSERT INTO messages (igsid, direction, kind, created_at) VALUES ('9', 'in', 'dm', ?)").run(Date.now());
    d.prepare("INSERT INTO contacts (igsid, username, first_seen, profile_checked) VALUES ('771', 'Sweet.Bakes', 1, 1)").run();
  });
  s = (await step('/state', token)).json;
  assert.deepEqual([s.igChat.url, s.waChat], ['https://ig.me/m/zealcoder_in', null], "Meta's test number is not offered");
  mdb((d) => d.prepare("UPDATE settings SET value = 'Zealcoder' WHERE key = 'wa_display_name'").run());
  s = (await step('/state', token)).json;
  assert.match(s.waChat, /^https:\/\/wa\.me\/917330110010\?text=AP-/);
  const hook = (p: string, body: any) => { const raw = JSON.stringify(body); return fetch(MAIN + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sign(raw) }, body: raw }); };
  const dm = (from: string, text: string) => hook('/webhook', { object: 'instagram', entry: [{ id: '178', messaging: [{ sender: { id: from }, recipient: { id: '178' }, message: { mid: `m${Math.random()}`, text } }] }] });
  await dm('771', 'AP-ZZZZZZ');
  await dm('771', `hi ${s.code.toLowerCase()}`);
  await until(async () => (await step('/state', token)).json.igVerified, 'username from the DM');
  await hook('/whatsapp/webhook', { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '555' }, messages: [{ from: '919876543210', id: 'w1', type: 'text', text: { body: `${s.code} (send this to confirm my number)` } }] } }] }] });
  await until(async () => (await step('/state', token)).json.phoneVerified, 'number from WhatsApp');
  s = (await step('/state', token)).json;
  assert.deepEqual([s.ig, s.phone], ['sweet.bakes', '+919876543210']);
  // A typed name cannot replace the confirmed one.
  s = (await step('/start', token, { ig: 'someoneelse', phone: '1', agree: true })).json;
  assert.deepEqual([s.status, s.ig, s.code], ['approved', 'sweet.bakes', undefined]);
  await until(() => mails.some((m) => m.subject === 'New trial started: @sweet.bakes' && m.to[0] === 'owner@zealcoder.in' && /confirmed by DM/.test(m.text)), 'owner alert');
});

test('the server creates it; a failure can be retried; one click opens the dashboard', async () => {
  const token = linkFor('meera.shah@gmail.com');
  assert.equal((await step('/open', token)).status, 409);
  const row = /^(\d+)\tsweet-bakes\tsweet\.bakes\tmeera\.shah@gmail\.com\t14\tdm\n$/.exec(await cli(['next']));
  const id = row![1];
  await cli(['failed', id], 'DNS is missing');
  assert.equal((await step('/state', token)).json.status, 'failed');
  assert.equal((await call(MAIN, mc, 'POST', `/api/trials/${id}/approve`, {})).status, 200);
  await cli(['ready', id, 'https://sweet-bakes.zealcoder.in'], 'pw-abc-123');
  const m = mails.filter((x) => x.to[0] === 'meera.shah@gmail.com').at(-1);
  assert.match(m.text, /https:\/\/sweet-bakes\.zealcoder\.in\nPassword: pw-abc-123/);
  assert.ok(!mails.some((x) => x.to[0] === 'owner@zealcoder.in' && x.text.includes('pw-abc-123')));
  fs.writeFileSync(clientsFile, JSON.stringify([...JSON.parse(fs.readFileSync(clientsFile, 'utf8')), { name: 'sweet-bakes', url: CLIENT, internal: CLIENT, ig: 'sweet.bakes', secret: SECRET }]));
  const { url } = (await step('/open', token)).json;
  const first = await fetch(url, { redirect: 'manual' });
  const cookie = first.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await call(CLIENT, cookie, 'GET', '/api/session')).json.loggedIn, true);
  assert.equal((await fetch(url, { redirect: 'manual' })).headers.get('set-cookie'), null, 'works once');
  assert.equal((await fetch(MAIN + new URL(url).pathname + new URL(url).search, { redirect: 'manual' })).headers.get('set-cookie'), null, 'not on the main instance');
  const l = (await call(MAIN, mc, 'GET', '/api/trials')).json;
  assert.deepEqual([l.requests[0].status, l.requests[0].ig_ok, l.requests[0].token_hash, l.active], ['ready', 1, undefined, 1]);
});

test('after registering, /trial opens in that browser; sign in and out', async () => {
  const token = linkFor('meera.shah@gmail.com');
  const cookie = (await step('/state', token)).res.headers.get('set-cookie')!.split(';')[0];
  assert.match(cookie, /^trial_session=[\w-]{43}$/);
  assert.equal((await call(MAIN, cookie, 'GET', '/trial')).status, 200);
  assert.equal((await call(MAIN, cookie, 'GET', '/register')).res.headers.get('location'), '/trial');
  const s = await call(MAIN, cookie, 'POST', '/api/trial/state', {});
  assert.deepEqual([s.json.status, s.json.email, s.res.headers.get('set-cookie')], ['ready', 'meera.shah@gmail.com', null]);
  assert.match((await call(MAIN, cookie, 'POST', '/api/trial/open', {})).json.url, /\/auth\/trial\?t=/);
  assert.equal((await call(MAIN, cookie, 'GET', '/api/session')).json.loggedIn, false, 'not a dashboard login');
  assert.equal((await call(MAIN, cookie, 'GET', '/api/trials')).status, 401);
  // Sign in from another device: a link by email, and the same answer for an unknown address.
  mdb((d) => d.prepare('UPDATE trial_requests SET mails = 0, mailed_at = 0').run());
  const n = mails.length;
  const ask = (email: string) => call(MAIN, '', 'POST', '/api/trial/signin', { email }, { 'X-Forwarded-For': '5.0.0.1' });
  assert.deepEqual((await ask('nobody@gmail.com')).json, { ok: true });
  assert.equal(mails.length, n);
  assert.deepEqual((await ask('meerashah@gmail.com')).json, { ok: true });
  assert.equal(mails.at(-1).subject, 'Your link to Autopilot');
  assert.equal((await step('/state', linkFor('meera.shah@gmail.com'))).json.status, 'ready');
  await call(MAIN, cookie, 'POST', '/api/trial/signout', {});
  assert.equal((await call(MAIN, cookie, 'GET', '/trial')).res.headers.get('location'), '/register');
});

test('typed usernames, and approval by the owner once the places are taken', async () => {
  mdb((d) => d.prepare("INSERT INTO trial_requests (name, email, email_key, ig, status, client, created_at) VALUES ('a', 'a@x.co', 'a@x.co', 'a1', 'approved', 'a1', 1), ('b', 'b@x.co', 'b@x.co', 'b1', 'failed', 'b1', 1)").run());
  assert.equal((await signup({ name: 'Ravi', email: 'ravi.k@gmail.com' }, '4.0.0.1')).status, 200);
  const t = linkFor('ravi.k@gmail.com');
  await step('/state', t);
  for (const ig of ['', 'a b;rm', '../x', '.dot']) assert.equal((await step('/start', t, { ig })).status, 400, ig);
  assert.equal((await step('/start', t, { ig: '@Sweet.Bakes' })).status, 409);
  assert.equal((await step('/start', t, { ig: 'OldBakery' })).status, 409);
  assert.equal((await step('/start', t, { ig: 'ravis.cakes', phone: '12345' })).status, 400);
  for (const agree of [undefined, false, 'yes']) assert.match((await step('/start', t, { ig: 'ravis.cakes', agree })).json.error, /tick the box/);
  assert.equal((await step('/start', t, { ig: 'https://www.instagram.com/Ravis.Cakes/?hl=en', agree: true })).json.status, 'pending', 'TRIAL_MAX_ACTIVE reached');
  const r = (await call(MAIN, mc, 'GET', '/api/trials')).json.requests.find((x: any) => x.ig === 'ravis.cakes');
  assert.deepEqual([r.email_ok, r.ig_ok, r.suggested], [1, 0, 'ravis-cakes']);
  const approve = (name: string) => call(MAIN, mc, 'POST', `/api/trials/${r.id}/approve`, { name });
  assert.equal((await approve('Bad Name!')).status, 400);
  assert.equal((await approve('admin')).status, 409);
  assert.equal((await approve('sweet-bakes')).status, 409);
  assert.equal((await approve('ravis')).status, 200);
  assert.equal((await approve('ravis')).status, 409, 'only once');
  assert.equal((await call(MAIN, '', 'GET', '/api/trials')).status, 401);
  assert.equal((await call(CLIENT, cc, 'GET', '/api/trials')).status, 404);
});

test('a trial instance starts with 14 days and only the trial tools', async () => {
  const a = (await call(CLIENT, cc, 'GET', '/api/apps')).json;
  assert.equal(a.trial.daysLeft, 14);
  assert.deepEqual(a.apps, { dm: true, scheduler: false, linkedin: false, whatsapp: false, facebook: false, reddit: false });
  assert.equal(a.upsell.contact, 'hello@zealcoder.in');
  assert.equal((await call(CLIENT, cc, 'PUT', '/internal/trial', { permanent: true })).status, 404, 'the client cannot change it');
  assert.equal((await call(MAIN, mc, 'GET', '/api/apps')).json.trial, null);
});

test('a client instance does not offer the owner\'s tooling', async () => {
  for (const p of ['/api/leadfinder', '/api/leadfinder/router', '/api/reminders', '/api/integrations/webhook', '/api/integrations/n8n', '/api/mail']) {
    assert.equal((await call(CLIENT, cc, 'GET', p)).status, 404, p);
    assert.equal((await call(MAIN, mc, 'GET', p)).status, 200, p);
    assert.equal((await call(CLIENT, '', 'GET', p)).status, 401, p);
  }
  assert.equal((await call(CLIENT, cc, 'POST', '/api/reminders/telegram', { token: 'x' })).status, 404);
  assert.equal((await call(CLIENT, cc, 'GET', '/api/settings')).status, 200);
});

test('Instagram login on a client goes through the main instance and stays in one browser', async () => {
  const start = await call(CLIENT, cc, 'GET', '/auth/instagram');
  const to = new URL(start.res.headers.get('location')!);
  assert.equal(to.searchParams.get('redirect_uri'), `${MAIN}/auth/instagram/callback`, 'the one address registered with Meta');
  const state = to.searchParams.get('state')!;
  const cookie = start.res.headers.get('set-cookie')!.split(';')[0];
  assert.match(state, /^127\.0\.0\.1:34852~oauth\./);
  const back = await call(MAIN, '', 'GET', `/auth/instagram/callback?code=C%2F1&state=${encodeURIComponent(state)}`);
  const on = back.res.headers.get('location')!;
  assert.equal(on, `${CLIENT}/auth/instagram/callback?code=C%2F1&state=${encodeURIComponent(state)}`);
  const p = on.slice(CLIENT.length);
  const where = async (c: string) => decodeURIComponent((await call(CLIENT, c, 'GET', p)).res.headers.get('location')!);
  assert.match(await where(''), /expired/, 'another browser');
  assert.doesNotMatch(await where(cookie), /expired/);
  const evil = await call(MAIN, '', 'GET', '/auth/instagram/callback?code=1&state=evil.example~x');
  assert.match(evil.res.headers.get('location')!, /^\/dm\/\?error=/, 'never to an unknown host');
});

test('reminder, end, extend and permanent', async () => {
  setEnd(Date.now() + 86400_000);
  await until(() => mails.some((m) => m.to[0] === 'baker@example.com' && /trial ends on/.test(m.subject)), 'client reminder');
  await until(() => mails.some((m) => m.subject === 'Trial ends in 1 day: oldbakery'), 'owner reminder');

  setEnd(Date.now() - 1000);
  assert.equal((await call(CLIENT, cc, 'GET', '/api/rules')).status, 403);
  assert.equal((await call(CLIENT, cc, 'GET', '/dm/')).res.headers.get('location'), '/locked?app=dm');
  assert.equal((await call(CLIENT, cc, 'GET', '/api/apps')).json.trial.ended, true);
  await until(() => mails.some((m) => m.to[0] === 'baker@example.com' && /has ended/.test(m.subject)), 'client ended');
  await until(() => mails.some((m) => m.subject === 'Trial ended: oldbakery'), 'owner ended');
  await wait(700);
  assert.equal(mails.filter((m) => m.subject === 'Trial ended: oldbakery').length, 1, 'told once');

  // The owner still sees and can change the switches, and that does not wipe them.
  let c = (await call(MAIN, mc, 'GET', '/api/clients/')).json.clients[0];
  assert.deepEqual([c.trial.ended, c.apps.dm], [true, true]);
  c = (await call(MAIN, mc, 'PUT', '/api/clients/oldbakery', { apps: { scheduler: true } })).json;
  assert.deepEqual([c.apps.dm, c.apps.scheduler, c.apps.linkedin], [true, true, false]);

  // A restart does not start a new trial.
  clientProc.kill();
  await until(() => fetch(CLIENT + '/healthz').then(() => false).catch(() => true), 'stop');
  await boot(clientEnv);
  assert.equal((await call(CLIENT, cc, 'GET', '/api/rules')).status, 403);

  const T = (b: any) => call(MAIN, mc, 'PUT', '/api/clients/oldbakery/trial', b);
  for (const bad of [{}, { extendDays: 0 }, { extendDays: 1.5 }, { extendDays: 9999 }]) assert.equal((await T(bad)).status, 400);
  assert.equal((await T({ extendDays: 7 })).json.trial.daysLeft, 7);
  assert.equal((await call(CLIENT, cc, 'GET', '/api/rules')).status, 200);
  assert.equal((await call(CLIENT, cc, 'GET', '/api/posts')).status, 200);
  assert.equal((await T({ permanent: true })).json.trial, null);
  assert.equal((await call(CLIENT, cc, 'GET', '/api/apps')).json.trial, null);
});

test('account: details, deleting with a week to change your mind, then purged', async () => {
  const A = (method: string, p = '', b?: any) => call(CLIENT, cc, method, `/api/profile${p}`, b);
  assert.equal((await call(CLIENT, '', 'GET', '/api/profile')).status, 401);
  assert.equal((await call(MAIN, mc, 'POST', '/api/profile/delete', { confirm: 'DELETE' })).status, 404, 'the main instance cannot be deleted from a page');
  assert.equal((await A('PUT', '', { name: '' })).status, 400);
  const saved = (await A('PUT', '', { name: 'Asha <b>', business: 'Sweet Bakes', phone: '+91 98765 43210' })).json;
  assert.deepEqual([saved.name, saved.business, saved.phone, saved.email], ['Asha b', 'Sweet Bakes', '+91 98765 43210', 'baker@example.com']);

  assert.equal((await A('POST', '/delete', { confirm: 'yes' })).status, 400);
  assert.equal((await A('GET')).json.deleteAt, null);
  const at = (await A('POST', '/delete', { confirm: 'delete' })).json.deleteAt;
  assert.ok(Math.abs(at - Date.now() - 7 * 86400_000) < 60_000);
  assert.equal((await call(CLIENT, cc, 'GET', '/api/rules')).status, 403, 'everything stops at once');
  await until(() => mails.some((m) => m.to[0] === 'baker@example.com' && /will be deleted/.test(m.subject)), 'email to the person');
  await until(() => mails.some((m) => m.subject === 'oldbakery asked to delete their account'), 'email to the owner');
  assert.equal((await cli(['due-deletion'])).trim(), '', 'not before the week is over');
  await A('POST', '/keep');
  assert.equal((await call(CLIENT, cc, 'GET', '/api/rules')).status, 200);

  await A('POST', '/delete', { confirm: 'DELETE' });
  const d = new Database(path.join(clientDir, 'app.db'));
  d.prepare("UPDATE settings SET value = ? WHERE key = 'delete_at'").run(String(Date.now() - 1000));
  d.close();
  assert.equal((await cli(['due-deletion'])).trim(), 'oldbakery');
  await A('POST', '/keep');
  assert.equal((await cli(['due-deletion'])).trim(), '', 'a change of mind counts until the very end');

  const m = new Database(path.join(mainDir, 'app.db'));
  m.prepare("INSERT INTO trial_requests (name, email, email_key, ig, status, client, created_at) VALUES ('Old', 'old@example.com', 'old@example.com', 'gone', 'ready', 'gone-shop', 1)").run();
  await cli(['deleted', 'gone-shop']);
  assert.equal(m.prepare("SELECT 1 FROM trial_requests WHERE client = 'gone-shop'").get(), undefined);
  m.close();
  assert.ok(mails.some((x) => x.to[0] === 'old@example.com' && /has been deleted/.test(x.subject)));
});

test('one person with their own account and a place on the team moves between both', async () => {
  // An earlier test listed a second name for this same instance.
  fs.writeFileSync(clientsFile, JSON.stringify([{ name: 'oldbakery', url: CLIENT, internal: CLIENT, ig: 'oldbakery', secret: SECRET }]));
  const m = new Database(path.join(mainDir, 'app.db'));
  m.prepare("INSERT INTO trial_requests (name, email, email_key, email_ok, ig, status, client, created_at) VALUES ('Baker', 'baker@example.com', ?, 1, 'oldbakery', 'customer', 'oldbakery', 1)").run(emailKey('baker@example.com'));
  const W = (base: string, c: string) => call(base, c, 'GET', '/api/workspaces');
  assert.deepEqual((await W(CLIENT, cc)).json.list, [], 'not on the team yet');
  const add = await call(MAIN, mc, 'POST', '/api/team', { name: 'Baker', email: 'baker@example.com', perms: { instagram: 1 } });
  await until(async () => (await W(CLIENT, cc)).json.list.length === 2, 'the instance hears about it');

  // Their account -> team.
  const open = async (base: string, c: string) => { const r = await call(base, c, 'POST', '/api/workspaces/open', {}); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json.url as string; };
  const sid = (r: Response) => r.headers.getSetCookie().find((x) => /sid=./.test(x))?.split(';')[0];
  const url = await open(CLIENT, cc);
  assert.ok(url.startsWith(`${MAIN}/auth/workspace?t=oldbakery.`), url);
  const door = (u: string) => fetch(u, { redirect: 'manual' });
  assert.equal(sid(await door(url.replace(/.$/, (x) => (x === '0' ? '1' : '0')))), undefined, 'a changed ticket is worth nothing');
  const team = sid(await door(url))!;
  assert.equal((await call(MAIN, team, 'GET', '/api/apps')).json.member.name, 'Baker');
  assert.equal((await call(MAIN, team, 'GET', '/api/settings')).status, 403, 'as a member, never as the owner');
  assert.equal(sid(await door(url)), undefined, 'works once');

  // Team -> their account.
  assert.deepEqual((await W(MAIN, team)).json.list.map((x: any) => [x.role, x.current]), [['Team member', true], ['Your account', false]]);
  const back = await open(MAIN, team);
  assert.ok(back.startsWith(`${CLIENT}/auth/trial?t=`));
  assert.equal((await call(CLIENT, sid(await door(back))!, 'GET', '/api/profile')).status, 200);

  // An invite link the owner can also see does not prove the address, so it does not open their private account.
  const token = add.json.invite.link.split('#join=')[1];
  const joined = await call(MAIN, '', 'POST', '/api/team/join', { token: (await call(MAIN, mc, 'POST', `/api/team/${add.json.members.find((x: any) => x.email === 'baker@example.com').id}/link`, {})).json.invite.link.split('#join=')[1] });
  assert.ok(token);
  const guest = sid(joined.res)!;
  assert.deepEqual((await W(MAIN, guest)).json, { list: [], signIn: '/register' });
  assert.equal((await call(MAIN, guest, 'POST', '/api/workspaces/open', {})).status, 404);

  // Taken off the team: the way in closes, also for a ticket already made.
  const late = await open(CLIENT, cc);
  await call(MAIN, mc, 'DELETE', `/api/team/${add.json.members.find((x: any) => x.email === 'baker@example.com').id}`);
  assert.equal(sid(await door(late)), undefined);
  await until(async () => (await W(CLIENT, cc)).json.list.length === 0, 'and the menu entry goes');
  m.close();
});

test('the terms and refund pages are public, linked and carry the version that is recorded', async () => {
  const TERMS_VERSION = /TERMS_VERSION = '([\d-]+)'/.exec(fs.readFileSync('src/trials.ts', 'utf8'))![1];
  const date = new Date(TERMS_VERSION).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  for (const base of [MAIN, CLIENT]) for (const p of ['/terms', '/refund']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, base + p);
    const html = await r.text();
    assert.ok(html.includes(`Effective ${date}`), p);
    assert.match(html, /non-refundable/);
  }
  const d = new Database(path.join(mainDir, 'app.db'), { readonly: true });
  const row = d.prepare("SELECT terms_at, terms_version FROM trial_requests WHERE ig = 'ravis.cakes'").get() as any;
  d.close();
  assert.equal(row.terms_version, TERMS_VERSION);
  assert.ok(row.terms_at > 0);
});

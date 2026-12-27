/** Free trials: public signup, owner approval, the server-side command line, expiry on the client instance, extend and make permanent. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import Database from 'better-sqlite3';

const MAIN = 'http://127.0.0.1:34851';
const CLIENT = 'http://127.0.0.1:34852';
const SECRET = 't'.repeat(48);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-trial-'));
const mainDir = path.join(tmp, 'main');
const clientDir = path.join(tmp, 'client');
const clientsFile = path.join(tmp, 'clients.json');
fs.writeFileSync(clientsFile, JSON.stringify([{ name: 'oldbakery', url: 'https://oldbakery.zealcoder.in', internal: CLIENT, ig: 'oldbakery', secret: SECRET }]));

const mails: any[] = [];
const resend = http.createServer((req, res) => {
  let b = '';
  req.on('data', (d) => (b += d));
  req.on('end', () => { mails.push(JSON.parse(b)); res.setHeader('Content-Type', 'application/json'); res.end('{"id":"m1"}'); });
});
const env = (url: string, extra: Record<string, string>) => ({
  ...process.env, PORT: new URL(url).port, BASE_URL: url, ADMIN_PASSWORD: 'correct-horse-battery', SESSION_SECRET: 's'.repeat(32), META_APP_SECRET: 'x'.repeat(20),
  GRAPH_BASE: 'http://127.0.0.1:1', RESEND_API_KEY: 're_test', MAIL_FROM: 'Autopilot <a@zealcoder.in>', RESEND_BASE: 'http://127.0.0.1:34853', SIGNIN_ALERTS: 'false', TRIAL_TICK_MS: '200', ...extra,
});
const mainEnv = env(MAIN, { DATA_DIR: mainDir, CLIENTS_FILE: clientsFile, ALERT_EMAIL: 'owner@zealcoder.in' });
const clientEnv = env(CLIENT, { DATA_DIR: clientDir, CONTROL_SECRET: SECRET, ALERT_EMAIL: 'baker@example.com', TRIAL_LENGTH_DAYS: '14', TRIAL_APPS: 'dm', TRIAL_CONTACT: 'hello@zealcoder.in' });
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

test('signup form: public on the main instance, checks its input, one trial per person', async () => {
  assert.deepEqual((await call(MAIN, '', 'GET', '/api/trial')).json, { open: true, days: 14, contact: 'hello@zealcoder.in' });
  assert.equal((await fetch(MAIN + '/trial')).status, 200);
  assert.equal((await call(CLIENT, '', 'POST', '/api/trial', { name: 'a', email: 'a@b.co', ig: 'a' })).status, 404, 'not on client instances');
  const ok = { name: 'Meera', business: 'Sweet Bakes', email: 'Meera@Example.com', ig: 'https://www.instagram.com/Sweet.Bakes/?hl=en', phone: '+91 98765 43210' };
  assert.equal((await signup({ ...ok, name: '' }, '2.0.0.1')).status, 400);
  assert.equal((await signup({ ...ok, email: 'x$(id)@b.co' }, '2.0.0.1')).status, 400);
  assert.equal((await signup({ ...ok, ig: 'a b;rm' }, '2.0.0.1')).status, 400);
  assert.equal((await signup({ ...ok, name: { a: 1 } }, '2.0.0.1')).status, 400);
  assert.equal((await call(MAIN, '', 'POST', '/api/trial', ok, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await signup({ ...ok, website: 'spam' })).status, 200, 'bots get a normal answer');
  assert.equal((await signup(ok)).status, 200);
  assert.equal((await signup({ ...ok, ig: 'other' })).status, 409);
  assert.equal((await signup({ ...ok, email: 'new@example.com' })).status, 409);
  assert.equal((await signup({ ...ok, email: 'n@example.com', ig: 'OldBakery' })).status, 409, 'an existing client');
  await until(() => mails.some((m) => m.subject === 'New trial request: @sweet.bakes' && m.to[0] === 'owner@zealcoder.in'), 'owner alert');
  for (let i = 0; i < 5; i++) await signup({ ...ok, email: `r${i}@example.com`, ig: `r${i}` }, '3.0.0.1');
  assert.equal((await signup({ ...ok, email: 'r9@example.com', ig: 'r9' }, '3.0.0.1')).status, 429);
});

test('the owner approves; the server command creates it, a failure can be retried', async () => {
  assert.equal((await call(MAIN, '', 'GET', '/api/trials')).status, 401);
  assert.equal((await call(CLIENT, cc, 'GET', '/api/trials')).status, 404);
  const l = (await call(MAIN, mc, 'GET', '/api/trials')).json;
  assert.equal(l.requests.length, 6, 'the bot request was not stored');
  const r = l.requests.find((x: any) => x.ig === 'sweet.bakes');
  assert.equal(r.suggested, 'sweet-bakes');
  assert.equal(await cli(['next']), '', 'nothing before approval');
  const approve = (name: string, id = r.id) => call(MAIN, mc, 'POST', `/api/trials/${id}/approve`, { name });
  assert.equal((await approve('Bad Name!')).status, 400);
  assert.equal((await approve('oldbakery')).status, 409);
  assert.equal((await approve('admin')).status, 409);
  assert.equal((await approve('sweetbakes')).status, 200);
  assert.equal((await approve('sweetbakes')).status, 409, 'only once');
  const other = l.requests.find((x: any) => x.ig === 'r0');
  assert.equal((await approve('sweetbakes', other.id)).status, 409, 'name already promised');
  assert.equal(await cli(['next']), `${r.id}\tsweetbakes\tsweet.bakes\tmeera@example.com\t14\tdm\n`);
  await cli(['failed', String(r.id)], 'DNS is missing');
  let now = (await call(MAIN, mc, 'GET', '/api/trials')).json.requests.find((x: any) => x.id === r.id);
  assert.deepEqual([now.status, now.error], ['failed', 'DNS is missing']);
  assert.equal((await approve('')).status, 200);
  assert.match(await cli(['next']), /\tsweetbakes\t/);
  await cli(['ready', String(r.id), 'https://sweetbakes.zealcoder.in'], 'pw-abc-123');
  const m = mails.find((x) => x.to[0] === 'meera@example.com');
  assert.match(m.text, /https:\/\/sweetbakes\.zealcoder\.in\nPassword: pw-abc-123/);
  assert.ok(!mails.some((x) => x.to[0] === 'owner@zealcoder.in' && x.text.includes('pw-abc-123')));
  now = (await call(MAIN, mc, 'GET', '/api/trials')).json.requests.find((x: any) => x.id === r.id);
  assert.deepEqual([now.status, now.mailed], ['ready', 1]);
  assert.equal(await cli(['next']), '');
  assert.equal((await call(MAIN, mc, 'POST', `/api/trials/${other.id}/decline`)).status, 200);
});

test('a trial instance starts with 14 days and only the trial tools', async () => {
  const a = (await call(CLIENT, cc, 'GET', '/api/apps')).json;
  assert.equal(a.trial.daysLeft, 14);
  assert.deepEqual(a.apps, { dm: true, scheduler: false, linkedin: false, whatsapp: false, facebook: false, reddit: false });
  assert.equal(a.upsell.contact, 'hello@zealcoder.in');
  assert.equal((await call(CLIENT, cc, 'PUT', '/internal/trial', { permanent: true })).status, 404, 'the client cannot change it');
  assert.equal((await call(MAIN, mc, 'GET', '/api/apps')).json.trial, null);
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

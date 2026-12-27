/** Team members: invite, per-app permissions, approval of posts, and nothing else reachable. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import Database from 'better-sqlite3';

const URL_ = 'http://127.0.0.1:34861';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-team-'));
const mails: any[] = [];
const resend = http.createServer((req, res) => {
  let b = '';
  req.on('data', (d) => (b += d));
  req.on('end', () => { mails.push(JSON.parse(b)); res.setHeader('Content-Type', 'application/json'); res.end('{"id":"m1"}'); });
});
const env = {
  ...process.env, META_APP_ID: '1', META_CONFIG_ID: '2', PORT: '34861', BASE_URL: URL_, ADMIN_PASSWORD: 'correct-horse-battery', SESSION_SECRET: 's'.repeat(32), META_APP_SECRET: 'x'.repeat(20),
  GRAPH_BASE: 'http://127.0.0.1:1', RESEND_API_KEY: 're_test', MAIL_FROM: 'Autopilot <a@zealcoder.in>', RESEND_BASE: 'http://127.0.0.1:34863', SIGNIN_ALERTS: 'false', ALERT_EMAIL: 'owner@zealcoder.in', DATA_DIR: dir, CONTROL_SECRET: '',
};
let proc: ChildProcess, owner = '';
async function call(cookie: string, method: string, p: string, body?: unknown) {
  const res = await fetch(URL_ + p, { method, redirect: 'manual', headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), Cookie: cookie }, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, json: (await res.clone().json().catch(() => ({}))) as any, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '', to: res.headers.get('location') };
}
const token = (link: string) => link.split('#join=')[1];
async function member(email: string, perms: any) {
  const r = await call(owner, 'POST', '/api/team', { name: email.split('@')[0], email, perms });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const j = await call('', 'POST', '/api/team/join', { token: token(r.json.invite.link) });
  assert.equal(j.status, 200);
  return { id: r.json.members.find((m: any) => m.email === email).id as number, cookie: j.cookie, link: r.json.invite.link as string };
}
const later = () => Date.now() + 3600_000;
const media = [{ url: 'https://x.example/a.jpg', kind: 'image' }];
const ig = (caption: string, at = later()) => ({ type: 'IMAGE', caption, media, scheduled_at: at });
const posts = async () => (await call(owner, 'GET', '/api/posts')).json as any[];
const list = async () => { const r: any = await posts(); return (Array.isArray(r) ? r : r.posts) as any[]; };

before(async () => {
  await new Promise<void>((r) => resend.listen(34863, '127.0.0.1', r));
  proc = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], { env: env as any, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 100 && !(await fetch(URL_ + '/healthz').then((r) => r.ok).catch(() => false)); i++) await new Promise((r) => setTimeout(r, 100));
  owner = (await call('', 'POST', '/api/login', { password: 'correct-horse-battery' })).cookie;
});
after(() => { proc.kill(); resend.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('invite: validated, emailed, works once', async () => {
  assert.equal((await call('', 'GET', '/api/team')).status, 401);
  assert.equal((await call(owner, 'POST', '/api/team', { name: 'A', email: 'nope', perms: { instagram: 1 } })).status, 400);
  assert.equal((await call(owner, 'POST', '/api/team', { name: 'A', email: 'a@b.co', perms: { instagram: 7 } })).status, 400);
  const m = await member('once@example.com', { instagram: 1 });
  assert.equal(mails.at(-1).to[0] ?? mails.at(-1).to, 'once@example.com');
  assert.ok(mails.at(-1).text.includes(m.link));
  assert.equal((await call('', 'POST', '/api/team/join', { token: token(m.link) })).status, 410);
  assert.equal((await call(owner, 'POST', '/api/team', { name: 'A', email: 'ONCE@example.com', perms: { instagram: 1 } })).status, 409);
  const stored = new Database(path.join(dir, 'app.db'), { readonly: true });
  assert.ok(!JSON.stringify(stored.prepare('SELECT * FROM team_members').all()).includes(token(m.link)));
  stored.close();
});

test('a member reaches only what was allowed', async () => {
  const m = await member('writer@example.com', { instagram: 1 });
  assert.equal((await call(m.cookie, 'GET', '/api/posts')).status, 200);
  const apps = (await call(m.cookie, 'GET', '/api/apps')).json;
  assert.deepEqual([apps.apps.scheduler, apps.apps.dm, apps.apps.linkedin, apps.apps.facebook, apps.team, apps.clients], [true, false, false, false, false, false]);
  for (const [method, p] of [
    ['GET', '/api/team'], ['POST', '/api/team'], ['GET', '/api/settings'], ['PUT', '/api/settings'], ['GET', '/api/contacts'], ['GET', '/api/rules'], ['POST', '/api/rules'], ['GET', '/api/insights'], ['GET', '/api/logs'],
    ['GET', '/api/clients'], ['GET', '/api/trials'], ['GET', '/api/reminders'], ['GET', '/API/settings'], ['GET', '/api/settings/'], ['GET', '/facebook/api/state'], ['PUT', '/facebook/api/settings'], ['GET', '/reddit/api/posts'],
    ['GET', '/linkedin/api/posts'], ['GET', '/linkedin/api/me'], ['GET', '/whatsapp/api/state'], ['GET', '/whatsapp/api/settings'],
  ]) assert.equal((await call(m.cookie, method, p, method === 'GET' ? undefined : {})).status, 403, `${method} ${p}`);
  for (const p of ['/auth/instagram', '/facebook/auth/connect', '/linkedin/auth/linkedin']) {
    const r = await call(m.cookie, 'GET', p);
    assert.deepEqual([r.status, r.to], [302, '/'], p);
  }
});

test('approval: waits, is sent back, is approved', async () => {
  const m = await member('approve@example.com', { instagram: 1, linkedin: 1 });
  const id = (await call(m.cookie, 'POST', '/api/posts', ig('hello', Date.now() - 1000))).json.id;
  const st = async () => (await list()).find((p) => p.id === id);
  assert.equal((await st()).status, 'review');
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(mails.some((x) => /sent a post for approval/.test(x.subject)));
  // Moving it does not get it past approval, and neither does naming a status.
  assert.equal((await call(m.cookie, 'POST', `/api/posts/${id}/reschedule`, { scheduled_at: later() })).status, 200);
  assert.equal((await call(m.cookie, 'PUT', `/api/posts/${id}`, { ...ig('hello 2'), status: 'scheduled' })).status, 200);
  assert.equal((await st()).status, 'review');
  assert.equal((await call(m.cookie, 'POST', `/api/team/review/instagram/${id}`, { approve: true })).status, 403);
  assert.equal((await call(owner, 'GET', '/api/apps')).json.waiting, 1);
  let r = await call(owner, 'POST', `/api/team/review/instagram/${id}`, { approve: false, note: 'Shorter' });
  assert.equal(r.json.waiting.length, 0);
  assert.match((await st()).error, /Shorter/);
  assert.equal((await call(m.cookie, 'PUT', `/api/posts/${id}`, ig('hi'))).status, 200);
  assert.equal((await st()).error, null);
  r = await call(owner, 'POST', `/api/team/review/instagram/${id}`, { approve: true });
  assert.equal(r.status, 200);
  assert.equal((await st()).status, 'scheduled');
  assert.equal((await call(owner, 'POST', `/api/team/review/instagram/${id}`, { approve: true })).status, 409);
  // Changing an approved post sends it back for approval.
  await call(m.cookie, 'POST', `/api/posts/${id}/reschedule`, { scheduled_at: later() + 1000 });
  assert.equal((await st()).status, 'review');
});

test('own posts only, unless allowed to change others', async () => {
  const id = (await call(owner, 'POST', '/api/posts', ig('by owner'))).json.id;
  const m = await member('pub@example.com', { instagram: 2 });
  for (const [method, p] of [['PUT', ''], ['DELETE', ''], ['POST', '/reschedule']]) assert.equal((await call(m.cookie, method, `/api/posts/${id}${p}`, method === 'DELETE' ? undefined : { ...ig('x') })).status, 403);
  const mine = (await call(m.cookie, 'POST', '/api/posts', ig('mine'))).json;
  assert.equal(mine.status, 'scheduled');
  assert.equal((await call(m.cookie, 'DELETE', `/api/posts/${mine.id}`)).status, 200);
  // Permissions apply to the open session at once.
  await call(owner, 'PUT', `/api/team/${m.id}`, { perms: { instagram: 2, others: true, inbox: true } });
  assert.equal((await call(m.cookie, 'PUT', `/api/posts/${id}`, ig('edited'))).status, 200);
  assert.equal((await call(m.cookie, 'GET', '/api/contacts')).status, 200);
  assert.equal((await call(m.cookie, 'GET', '/api/rules')).status, 403);
});

test('reddit and LinkedIn follow the same levels', async () => {
  const m = await member('multi@example.com', { reddit: 1, linkedin: 1 });
  const r = await call(m.cookie, 'POST', '/reddit/api/posts', { type: 'text', subreddit: 'test', title: 'Hi there', text: 'x', scheduled_at: later() });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await call(m.cookie, 'GET', '/reddit/api/posts')).json.find((p: any) => p.id === r.json.id)?.status, 'review');
  assert.equal((await call(m.cookie, 'GET', '/reddit/api/state')).json.review, true);

  const me = await call(m.cookie, 'GET', '/linkedin/api/me');
  assert.deepEqual([me.status, me.json.role, me.json.owner, me.json.review], [200, 'editor', false, true]);
  assert.equal((await call(m.cookie, 'GET', '/linkedin/api/settings')).status, 403);
  assert.equal((await call(m.cookie, 'POST', '/linkedin/api/users', {})).status, 403);
  const li = new Database(path.join(dir, 'linkedin', 'autopilot.db'));
  const acc = li.prepare("insert into accounts(urn,name,kind,token,expires_at) values('urn:li:person:1','Z','member','x',?)").run(later() * 2).lastInsertRowid;
  li.close();
  const p = await call(m.cookie, 'POST', '/linkedin/api/posts', { accountId: Number(acc), text: 'Hi', whenAt: later(), type: 'text' });
  assert.deepEqual([p.status, p.json.status], [200, 'review'], JSON.stringify(p.json));
  assert.equal((await call(m.cookie, 'POST', `/linkedin/api/posts/${p.json.id}/retry`, {})).status, 403);
  assert.equal((await call(m.cookie, 'POST', `/linkedin/api/posts/${p.json.id}/reschedule`, { whenAt: later() + 5000 })).status, 200);
  const w = (await call(owner, 'GET', '/api/team')).json.waiting.map((x: any) => x.app).filter((a: string) => a !== 'instagram').sort();
  assert.deepEqual(w, ['linkedin', 'reddit']);
  for (const [app, id] of [['reddit', r.json.id], ['linkedin', p.json.id]]) assert.equal((await call(owner, 'POST', `/api/team/review/${app}/${id}`, { approve: true })).status, 200);
  assert.equal((await call(m.cookie, 'GET', '/linkedin/api/posts')).json.find((x: any) => x.id === p.json.id).status, 'scheduled');
  assert.equal((await call(m.cookie, 'POST', '/linkedin/api/logout', {})).status, 200);
  assert.equal((await call(m.cookie, 'GET', '/linkedin/api/me')).status, 401);
});

test('pausing and removing sign the member out; a new link only by email', async () => {
  const m = await member('gone@example.com', { instagram: 2 });
  await call(owner, 'PUT', `/api/team/${m.id}`, { active: false });
  assert.equal((await call(m.cookie, 'GET', '/api/posts')).status, 401);
  assert.equal((await call(owner, 'POST', `/api/team/${m.id}/link`, {})).status, 400);
  await call(owner, 'PUT', `/api/team/${m.id}`, { active: true });
  const n = mails.length;
  const known = await call('', 'POST', '/api/team/link', { email: 'gone@example.com' });
  const unknown = await call('', 'POST', '/api/team/link', { email: 'stranger@example.com' });
  assert.deepEqual([known.status, known.json], [unknown.status, unknown.json]);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(mails.length, n + 1);
  const back = await call('', 'POST', '/api/team/join', { token: /#join=([\w-]{43})/.exec(mails.at(-1).text)![1] });
  assert.equal((await call(back.cookie, 'GET', '/api/posts')).status, 200);
  await call(owner, 'DELETE', `/api/team/${m.id}`);
  assert.equal((await call(back.cookie, 'GET', '/api/posts')).status, 401);
});

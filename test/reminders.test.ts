/** Reminders and Telegram alerts, against a real server process with a mock Telegram (and a failing Instagram). */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import Database from 'better-sqlite3';

const APP_PORT = 34941;
const MOCK_PORT = 34942;
const APP = `http://127.0.0.1:${APP_PORT}`;
const MOCK = `http://127.0.0.1:${MOCK_PORT}`;
const TOKEN = `123456789:${'A'.repeat(35)}`;

const sent: { chat_id: string; text: string }[] = [];
let updates: unknown[] = [];
let failSends = 0;
const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (code: number, json: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
    const m = /^\/tg\/bot([^/]+)\/(\w+)/.exec(req.url!);
    if (m) {
      if (m[1] !== TOKEN) return send(401, { ok: false, description: 'Unauthorized' });
      if (m[2] === 'getMe') return send(200, { ok: true, result: { username: 'zc_alerts_bot' } });
      if (m[2] === 'getUpdates') return send(200, { ok: true, result: updates });
      if (m[2] === 'sendMessage') {
        if (failSends > 0) { failSends--; return send(500, { ok: false, description: 'try later' }); }
        sent.push(JSON.parse(raw));
        return send(200, { ok: true, result: {} });
      }
    }
    send(400, { error: { message: 'mock Instagram says no', code: 100 } });
  });
});

let child: ChildProcess;
let cookie = '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'insta-rem-'));
async function until<T>(fn: () => Promise<T> | T, what: string, ms = 5000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 40));
  }
}
const api = async (url: string, method = 'GET', body?: unknown) => {
  const r = await fetch(`${APP}/api${url}`, { method, headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: (await r.json()) as any };
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  await new Promise<void>((r) => mock.listen(MOCK_PORT, r));
  child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    env: {
      ...process.env, PORT: String(APP_PORT), BASE_URL: APP, DATA_DIR: dataDir, ADMIN_PASSWORD: 'correct-horse-battery', SESSION_SECRET: 'x'.repeat(32),
      TELEGRAM_API: `${MOCK}/tg`, GRAPH_BASE: `${MOCK}/graph`, REMINDER_TICK_MS: '100', SCHEDULER_TICK_MS: '100', CONTAINER_POLL_MS: '20', RESEND_API_KEY: '',
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await until(() => fetch(APP + '/healthz').then((r) => r.ok).catch(() => false), 'server start', 20000);
  const r = await fetch(APP + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'correct-horse-battery' }) });
  assert.equal(r.status, 200);
  cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
});
after(() => { child?.kill(); mock.close(); });

test('needs a login', async () => {
  assert.equal((await fetch(APP + '/api/reminders')).status, 401);
});

test('connects Telegram: wrong token, then no message yet, then connected; the token never comes back', async () => {
  assert.equal((await api('/reminders/telegram', 'POST', { token: `987654321:${'B'.repeat(35)}` })).status, 400);
  let r = await api('/reminders/telegram', 'POST', { token: TOKEN });
  assert.equal(r.json.found, false);
  assert.equal(r.json.telegram.ready, false);
  updates = [{ message: { chat: { id: 42, first_name: 'Manav' } } }];
  r = await api('/reminders/telegram', 'POST', { token: '' });
  assert.equal(r.json.found, true);
  assert.deepEqual(r.json.telegram, { ready: true, alerts: true, hasToken: true, bot: 'zc_alerts_bot', chatName: 'Manav' });
  assert.equal(JSON.stringify(r.json).includes(TOKEN), false);
  assert.equal((await api('/reminders/telegram/test', 'POST', {})).status, 200);
  assert.equal(sent.at(-1)!.chat_id, '42');
});

test('a due reminder is sent exactly once, and a failed send is tried again', async () => {
  sent.length = 0;
  failSends = 1;
  const r = await api('/reminders', 'POST', { title: 'Reconnect LinkedIn', note: 'Before 8:30 PM', due_at: Date.now() + 300 });
  assert.equal(r.status, 200);
  await until(() => failSends === 0, 'first attempt');
  await pause(200);
  assert.equal(sent.length, 0);
  const db = new Database(path.join(dataDir, 'app.db'));
  db.prepare('UPDATE reminders SET next_try_at = 0').run(); // skip the 5-minute wait
  db.close();
  await until(() => sent.length, 'the reminder');
  await pause(400);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /^Reminder: Reconnect LinkedIn\n\nBefore 8:30 PM/);
  assert.ok((await api('/reminders')).json.reminders[0].notified_at);
});

test('done, edited and deleted reminders behave', async () => {
  sent.length = 0;
  let r = await api('/reminders', 'POST', { title: 'Done early', due_at: Date.now() + 500 });
  const id = r.json.reminders.find((x: any) => x.title === 'Done early').id;
  await api(`/reminders/${id}/done`, 'POST', { done: true });
  await pause(800);
  assert.equal(sent.length, 0);
  await api(`/reminders/${id}`, 'PUT', { title: 'New time', due_at: Date.now() + 200 });
  await until(() => sent.length, 'edited reminder');
  assert.match(sent[0].text, /New time/);
  r = await api(`/reminders/${id}`, 'DELETE');
  assert.equal(r.json.reminders.some((x: any) => x.id === id), false);
  assert.equal((await api(`/reminders/${id}`, 'DELETE')).status, 400);
  assert.equal((await api('/reminders', 'POST', { title: '', due_at: Date.now() + 1000 })).status, 400);
  assert.equal((await api('/reminders', 'POST', { title: 'Past', due_at: 1000 })).status, 400);
});

test('a failed Instagram post is reported on Telegram, unless alerts are switched off', async () => {
  const db = new Database(path.join(dataDir, 'app.db'));
  const set = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  set.run('ig_token', 'IGTESTTOKEN123'); set.run('ig_user_id', '1789'); set.run('ig_username', 'zealcoder_in');
  db.close();
  const post = () => api('/posts', 'POST', { type: 'IMAGE', caption: 'Hands in the dough', media: [{ url: 'https://example.com/a.jpg', kind: 'image' }], scheduled_at: Date.now() });
  const failed = async (n: number) => (await api('/posts')).json.filter((p: any) => p.status === 'failed').length === n;
  sent.length = 0;
  assert.equal((await post()).status, 200);
  await until(() => failed(1), 'the post to fail', 15000);
  await until(() => sent.length, 'the alert');
  assert.match(sent[0].text, /^Instagram post failed\n\n“Hands in the dough”/);
  await api('/reminders/telegram', 'PUT', { alerts: false });
  sent.length = 0;
  await post();
  await until(() => failed(2), 'the second post to fail', 15000);
  await pause(300);
  assert.equal(sent.length, 0);
});

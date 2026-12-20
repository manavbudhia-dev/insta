/**
 * Instagram Login (instagram.com OAuth, graph.instagram.com): boots the real server against a mock
 * that plays both api.instagram.com and graph.instagram.com, then connects, sends, publishes and refreshes.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const APP_PORT = 34811;
const MOCK_PORT = 34812;
const APP = `http://127.0.0.1:${APP_PORT}`;
const MOCK = `http://127.0.0.1:${MOCK_PORT}`;
const META_SECRET = 'meta-app-secret';
const IG_SECRET = 'ig-app-secret';
const IG_ID = '17841400000000077';

interface Call { method: string; path: string; query: Record<string, string>; body: any; auth?: string; host: 'fb' | 'ig' | 'api' }
const calls: Call[] = [];
let subscribed: string[] = [];
let accountType = 'BUSINESS';

const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const url = new URL(req.url!, 'http://x');
    // One mock, three hosts: the server is pointed at /fb, /ig and /api prefixes.
    const [, prefix] = url.pathname.split('/');
    const host = prefix as Call['host'];
    const p = url.pathname.slice(prefix.length + 1).replace(/^\/v[\d.]+/, '');
    const ctype = String(req.headers['content-type'] ?? '');
    const body = !raw ? {} : ctype.includes('json') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
    calls.push({ method: req.method!, path: p, query: Object.fromEntries(url.searchParams), body, auth: req.headers.authorization, host });
    const send = (code: number, json: unknown) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    if (host === 'api' && p === '/oauth/access_token') {
      const ok = body.code === 'IGCODE' && body.client_secret === IG_SECRET && body.client_id === 'IGAPP1'
        && body.grant_type === 'authorization_code' && body.redirect_uri === `${APP}/auth/instagram/login-callback`;
      return ok ? send(200, { data: [{ access_token: 'IGAA-short', user_id: IG_ID, permissions: 'instagram_business_basic' }] })
        : send(400, { error_type: 'OAuthException', code: 400, error_message: 'Invalid authorization code' });
    }
    if (host === 'ig') {
      if (p === '/access_token') {
        return url.searchParams.get('grant_type') === 'ig_exchange_token' && url.searchParams.get('client_secret') === IG_SECRET
          && url.searchParams.get('access_token') === 'IGAA-short'
          ? send(200, { access_token: 'IGAA-long-1', token_type: 'bearer', expires_in: 5184000 })
          : send(400, { error: { message: 'bad exchange', code: 190 } });
      }
      if (p === '/refresh_access_token') return send(200, { access_token: 'IGAA-long-2', token_type: 'bearer', expires_in: 5184000 });
      if (p === '/me' && req.method === 'GET') return send(200, { user_id: IG_ID, id: '2600000000000001', username: 'bakery', account_type: accountType });
      if (p === `/${IG_ID}` && req.method === 'GET') return send(200, { username: 'bakery', name: 'The Bakery', followers_count: 321 });
      if (p === '/me/subscribed_apps') {
        if (req.method === 'POST') {
          subscribed = (url.searchParams.get('subscribed_fields') ?? '').split(',').filter(Boolean);
          return send(200, { success: true });
        }
        return send(200, { data: subscribed.length ? [{ id: 'IGAPP1', subscribed_fields: subscribed }] : [] });
      }
      if (p === `/${IG_ID}/messages`) return send(200, { recipient_id: body.recipient?.id, message_id: 'mid.ig.' + calls.length });
      if (p === `/${IG_ID}/media` && req.method === 'POST') return send(200, { id: 'C1' });
      if (p === '/C1') return send(200, { status_code: 'FINISHED' });
      if (p === `/${IG_ID}/media_publish`) return send(200, { id: 'P1' });
      if (p === `/${IG_ID}/media` && req.method === 'GET') return send(200, { data: [] });
      if (p === '/USER9') return send(200, { name: 'Riya', username: 'riya' });
    }
    if (host === 'fb' && p.endsWith('/subscriptions')) return send(200, { data: [] });
    send(404, { error: { message: `mock: no route ${host}${p}`, code: 100 } });
  });
});

let child: ChildProcess;
let cookie = '';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-iglogin-'));

async function call(method: string, p: string, body?: unknown) {
  const res = await fetch(APP + p, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), Cookie: cookie },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => ({})), res };
}
async function until<T>(fn: () => T | Promise<T>, what: string, ms = 8000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
async function startOAuth(query = ''): Promise<URL> {
  const r = await fetch(`${APP}/auth/instagram${query}`, { headers: { Cookie: cookie }, redirect: 'manual' });
  assert.equal(r.status, 302);
  return new URL(r.headers.get('location')!);
}

before(async () => {
  await new Promise<void>((r) => mock.listen(MOCK_PORT, r));
  child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    env: {
      ...process.env, PORT: String(APP_PORT), BASE_URL: APP, DATA_DIR: dataDir,
      ADMIN_PASSWORD: 'correct-horse', SESSION_SECRET: 'x'.repeat(32),
      META_APP_ID: '123', META_APP_SECRET: META_SECRET, META_CONFIG_ID: 'CFG9', WEBHOOK_VERIFY_TOKEN: 'verify-me',
      IG_APP_ID: 'IGAPP1', IG_APP_SECRET: IG_SECRET,
      GRAPH_BASE: `${MOCK}/fb`, IG_GRAPH_BASE: `${MOCK}/ig`, IG_API_BASE: `${MOCK}/api`,
      QUEUE_TICK_MS: '100', SEND_GAP_MS: '10', SCHEDULER_TICK_MS: '200', CONTAINER_POLL_MS: '50',
      WEBHOOK_WATCH_DELAY_MS: '100', FORWARD_WEBHOOKS_FILE: path.join(dataDir, 'forward.json'),
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await until(() => fetch(APP + '/healthz').then((r) => r.ok).catch(() => false), 'server start', 20000);
  const ok = await call('POST', '/api/login', { password: 'correct-horse' });
  cookie = ok.res.headers.get('set-cookie')!.split(';')[0];
});
after(() => {
  child?.kill();
  mock.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('Connect defaults to Instagram Login; Facebook stays available with ?via=facebook', async () => {
  const dialog = await startOAuth();
  assert.equal(dialog.origin + dialog.pathname, 'https://www.instagram.com/oauth/authorize');
  assert.equal(dialog.searchParams.get('client_id'), 'IGAPP1');
  assert.equal(dialog.searchParams.get('redirect_uri'), `${APP}/auth/instagram/login-callback`);
  assert.equal(dialog.searchParams.get('response_type'), 'code');
  assert.match(dialog.searchParams.get('scope')!, /instagram_business_manage_messages/);
  assert.match(dialog.searchParams.get('scope')!, /instagram_business_content_publish/);
  const fb = await startOAuth('?via=facebook');
  assert.equal(fb.origin + fb.pathname, 'https://www.facebook.com/dialog/oauth');
  const s = (await call('GET', '/api/status')).json;
  assert.equal(s.config.igLogin, true);
  assert.equal(s.config.igRedirectUri, `${APP}/auth/instagram/login-callback`);
});

test('a personal account is refused with a clear way forward', async () => {
  accountType = 'PERSONAL';
  const state = (await startOAuth()).searchParams.get('state')!;
  const r = await fetch(`${APP}/auth/instagram/login-callback?code=IGCODE&state=${encodeURIComponent(state)}`, { redirect: 'manual' });
  assert.match(decodeURIComponent(r.headers.get('location')!), /Business or Creator/);
  accountType = 'BUSINESS';
  assert.equal((await call('GET', '/api/status')).json.account, null);
});

test('login callback: state is checked, code becomes a long-lived token, webhooks are subscribed on graph.instagram.com', async () => {
  const forged = await fetch(`${APP}/auth/instagram/login-callback?code=IGCODE&state=forged`, { redirect: 'manual' });
  assert.match(forged.headers.get('location')!, /error=/);
  // A Facebook Login state must not open the Instagram callback (and vice versa).
  const fbState = (await startOAuth('?via=facebook')).searchParams.get('state')!;
  const crossed = await fetch(`${APP}/auth/instagram/login-callback?code=IGCODE&state=${encodeURIComponent(fbState)}`, { redirect: 'manual' });
  assert.match(crossed.headers.get('location')!, /error=/);
  const cancelled = await fetch(`${APP}/auth/instagram/login-callback?error=access_denied&error_reason=user_denied`, { redirect: 'manual' });
  assert.match(decodeURIComponent(cancelled.headers.get('location')!), /cancelled/);

  const state = (await startOAuth()).searchParams.get('state')!;
  // Instagram appends "#_" to the code; it must be stripped.
  const ok = await fetch(`${APP}/auth/instagram/login-callback?code=${encodeURIComponent('IGCODE#_')}&state=${encodeURIComponent(state)}`, { redirect: 'manual' });
  assert.equal(ok.headers.get('location'), '/dm/?connected=1');

  const s = (await call('GET', '/api/status')).json;
  assert.equal(s.account.username, 'bakery');
  assert.equal(s.account.id, IG_ID, 'the professional account ID (user_id), not the app-scoped id');
  assert.equal(s.account.login, 'instagram');
  assert.ok(s.account.tokenExpiresAt > Date.now() + 59 * 86400_000);
  await until(() => subscribed.length === 3, 'webhook subscription');
  assert.deepEqual(subscribed, ['messages', 'messaging_postbacks', 'comments']);
  const sub = calls.find((c) => c.host === 'ig' && c.method === 'POST' && c.path === '/me/subscribed_apps')!;
  assert.equal(sub.auth, 'Bearer IGAA-long-1');
  assert.equal(sub.query.appsecret_proof, undefined, 'graph.instagram.com calls carry no appsecret_proof');
  assert.ok(!calls.some((c) => c.host === 'fb' && c.auth === 'Bearer IGAA-long-1'), 'the Instagram token never goes to graph.facebook.com');
});

test('webhooks signed with the Instagram app secret are accepted and replies go out through graph.instagram.com', async () => {
  await call('POST', '/api/rules', { name: 'Price', trigger_type: 'dm', match_mode: 'contains', keywords: ['price'], reply_text: 'Prices start at ₹500' });
  const payload = { object: 'instagram', entry: [{ id: IG_ID, time: Date.now(), messaging: [{ sender: { id: 'USER9' }, recipient: { id: IG_ID }, timestamp: Date.now(), message: { mid: 'm.1', text: 'price?' } }] }] };
  const raw = JSON.stringify(payload);
  const sign = (secret: string) => 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const bad = await fetch(APP + '/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sign('wrong') }, body: raw });
  assert.equal(bad.status, 401);
  const good = await fetch(APP + '/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sign(IG_SECRET) }, body: raw });
  assert.equal(good.status, 200);
  const sent = await until(() => calls.find((c) => c.host === 'ig' && c.method === 'POST' && c.path === `/${IG_ID}/messages`), 'auto-reply sent');
  assert.equal(sent.body.recipient.id, 'USER9');
  assert.equal(sent.body.message.text, 'Prices start at ₹500');
});

test('scheduled posts publish through graph.instagram.com with the caption untouched', async () => {
  const caption = `We're open & "baking" today <3 #bakery`;
  const r = await call('POST', '/api/posts', { type: 'IMAGE', caption, media: [{ url: 'https://cdn.test/cake.jpg', kind: 'image' }], scheduled_at: Date.now() - 1000 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const created = await until(() => calls.find((c) => c.host === 'ig' && c.method === 'POST' && c.path === `/${IG_ID}/media`), 'container created');
  assert.equal(created.body.caption ?? created.query.caption, caption);
  await until(() => calls.find((c) => c.host === 'ig' && c.path === `/${IG_ID}/media_publish`), 'published');
});

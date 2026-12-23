/** Facebook Page and Reddit schedulers against mock Facebook and Reddit servers. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import Database from 'better-sqlite3';

const PORT = 34841;
const MOCK_PORT = 34842;
const APP = `http://127.0.0.1:${PORT}`;
const MOCK = `http://127.0.0.1:${MOCK_PORT}`;
const SECRET = 'fb-app-secret';
const USER = 'EAAuser_token_1234567890abcdef';
const LONG = 'EAAlong_token_1234567890abcdef';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-so-'));
let child: ChildProcess;
let cookie = '';

interface Call { method: string; path: string; query: Record<string, string>; body: any; auth: string; agent: string }
let calls: Call[] = [];
let feed: ((res: http.ServerResponse) => boolean) | null = null; // scripted answer for the next /feed call
let videoStatus = 'ready';
let redditErrors: string[][] = [];

const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const url = new URL(req.url!, MOCK);
    const p = url.pathname.replace(/^\/v[\d.]+/, '');
    const query = Object.fromEntries(url.searchParams);
    const auth = String(req.headers.authorization ?? '');
    const form = String(req.headers['content-type']).includes('urlencoded');
    const body = !raw ? {} : form ? Object.fromEntries(new URLSearchParams(raw)) : JSON.parse(raw);
    calls.push({ method: req.method!, path: p, query, body, auth, agent: String(req.headers['user-agent']) });
    const send = (code: number, json: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
    const tok = auth.replace('Bearer ', '');
    // Reddit
    if (p === '/api/v1/access_token') return send(200, body.grant_type === 'authorization_code' ? { access_token: 'rd-access-0', refresh_token: 'rd-refresh', expires_in: 3600 } : { access_token: 'rd-access-1', expires_in: 3600 });
    if (p === '/api/v1/me') return send(200, { id: 'abc', name: 'zealuser', icon_img: 'https://i.redd.it/a.png?x=1&amp;y=2' });
    if (p.endsWith('/api/link_flair_v2')) return send(200, [{ id: 'f1', text: 'Question' }]);
    if (p === '/api/submit') return send(200, { json: { errors: redditErrors, data: redditErrors.length ? {} : { id: 'p1', name: 't3_p1', url: 'https://www.reddit.com/r/test/comments/p1/x/' } } });
    // Facebook
    if (tok && query.appsecret_proof !== crypto.createHmac('sha256', SECRET).update(tok).digest('hex')) return send(400, { error: { message: 'Invalid appsecret_proof provided in the API argument', code: 100 } });
    if (p === '/oauth/access_token') {
      if (query.grant_type === 'fb_exchange_token') return query.fb_exchange_token === USER ? send(200, { access_token: LONG }) : send(400, { error: { message: 'no', code: 100 } });
      return query.code === 'GOOD' ? send(200, { access_token: USER }) : send(400, { error: { message: 'Invalid verification code', code: 100 } });
    }
    if (p === '/me') return send(200, { id: '1', name: 'Someone' });
    if (p === '/me/accounts') return tok !== LONG ? send(400, { error: { message: 'expected the long-lived token', code: 100 } }) : send(200, { data: [
      { id: '111', name: 'Bakery', access_token: 'EAApage111_aaaaaaaaaaaaaaaaaaaa', tasks: ['CREATE_CONTENT', 'MANAGE'] },
      { id: '222', name: 'Cafe', access_token: 'EAApage222_aaaaaaaaaaaaaaaaaaaa', tasks: ['CREATE_CONTENT'] },
      { id: '333', name: 'Read only', access_token: 'EAApage333_aaaaaaaaaaaaaaaaaaaa', tasks: ['ANALYZE'] }] });
    if (p === '/111/feed') return feed?.(res) ? undefined : send(200, { id: '111_900' });
    if (p === '/111/photos') return send(200, body.published === false ? { id: 'ph' + calls.length } : { id: 'ph1', post_id: '111_901' });
    if (p === '/111/videos') return send(200, { id: '777' });
    if (p === '/777') return send(200, { status: { video_status: videoStatus } });
    send(404, { error: { message: `mock: no route ${p}`, code: 100 } });
  });
});

async function call(method: string, p: string, body?: unknown, c = cookie, headers: Record<string, string> = {}) {
  const res = await fetch(APP + p, {
    method, redirect: 'manual', headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), Cookie: c, ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.clone().json().catch(() => ({})), res };
}
async function until(id: number, platform: string, statuses: string[]): Promise<any> {
  const end = Date.now() + 8000;
  for (;;) {
    const p = (await call('GET', `/${platform}/api/posts`)).json.find((x: any) => x.id === id);
    if (p && statuses.includes(p.status)) return p;
    if (Date.now() > end) throw new Error(`post ${id} is ${p?.status} (${p?.error}), expected ${statuses}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
const add = async (platform: string, body: object) => {
  const r = await call('POST', `/${platform}/api/posts`, { scheduled_at: Date.now(), ...body });
  assert.equal(r.status, 200, r.json.error);
  return r.json.id as number;
};
const soon = () => Date.now() + 3600_000;
let page = 0;

before(async () => {
  await new Promise<void>((r) => mock.listen(MOCK_PORT, r));
  child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    env: {
      ...process.env, PORT: String(PORT), BASE_URL: APP, DATA_DIR: dataDir, ADMIN_PASSWORD: 'correct-horse', SESSION_SECRET: 'z'.repeat(32),
      META_APP_ID: '123', META_APP_SECRET: SECRET, FB_CONFIG_ID: '99999', GRAPH_BASE: MOCK, REDDIT_AUTH_BASE: MOCK, REDDIT_API_BASE: MOCK,
      SCHEDULER_TICK_MS: '100', SOCIAL_RETRY_MS: '100', SOCIAL_VIDEO_POLL_MS: '100',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const end = Date.now() + 20000;
  while (!(await fetch(APP + '/healthz').then((r) => r.ok).catch(() => false))) {
    if (Date.now() > end) throw new Error('server did not start');
    await new Promise((r) => setTimeout(r, 100));
  }
  cookie = (await call('POST', '/api/login', { password: 'correct-horse' })).res.headers.get('set-cookie')!.split(';')[0];
});
after(() => {
  child?.kill();
  mock.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('needs a login, and refuses requests from other sites', async () => {
  for (const p of ['facebook', 'reddit']) {
    assert.equal((await call('GET', `/${p}/api/posts`, undefined, '')).status, 401);
    assert.equal((await call('GET', `/${p}/auth/connect`, undefined, '')).res.headers.get('location'), '/');
    assert.equal((await call('POST', `/${p}/api/posts`, {}, cookie, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await call('GET', `/${p}/`)).status, 200);
  }
});

test('Facebook: a pasted token is made long-lived, asks which Pages, and is stored encrypted', async () => {
  const first = await call('POST', '/facebook/api/token', { token: USER });
  assert.deepEqual(first.json.choose, [{ id: '111', name: 'Bakery' }, { id: '222', name: 'Cafe' }]);
  assert.equal((await call('GET', '/facebook/api/state')).json.accounts.length, 0);
  const r = await call('POST', '/facebook/api/token', { token: USER, pages: ['111'] });
  assert.deepEqual(r.json.connected, ['Bakery']);
  const state = await call('GET', '/facebook/api/state');
  assert.equal(state.json.accounts.length, 1);
  assert.doesNotMatch(await state.res.text(), /EAA/);
  page = state.json.accounts[0].id;
  const raw = new Database(path.join(dataDir, 'app.db'), { readonly: true });
  assert.match((raw.prepare('SELECT token FROM social_accounts').get() as any).token, /^enc:v1:/);
  raw.close();
});

test('Facebook login: needs our signed state', async () => {
  const go = (await call('GET', '/facebook/auth/connect')).res.headers.get('location')!;
  const u = new URL(go);
  assert.equal(u.searchParams.get('config_id'), '99999');
  assert.match((await call('GET', '/facebook/auth/callback?code=GOOD&state=forged', undefined, '')).res.headers.get('location')!, /error=/);
  // A state made for Facebook is not valid for Reddit.
  assert.match((await call('GET', `/reddit/auth/callback?code=x&state=${encodeURIComponent(u.searchParams.get('state')!)}`, undefined, '')).res.headers.get('location')!, /error=/);
  const ok = await call('GET', `/facebook/auth/callback?code=GOOD&state=${encodeURIComponent(u.searchParams.get('state')!)}`, undefined, '');
  assert.equal(ok.res.headers.get('location'), '/facebook/?connected=1#settings');
  const { accounts } = (await call('GET', '/facebook/api/state')).json;
  assert.deepEqual(accounts.map((a: any) => a.name), ['Bakery', 'Cafe']);
  assert.equal(accounts[0].id, page, 'reconnecting keeps the same account');
});

test('Facebook: link, photo, album and video posts', async () => {
  calls = [];
  const link = await until(await add('facebook', { account_id: page, text: 'Hello', link: 'https://zealcoder.in' }), 'facebook', ['published']);
  assert.equal(link.permalink, 'https://www.facebook.com/111_900');
  assert.deepEqual(calls.find((c) => c.path === '/111/feed')!.body, { message: 'Hello', link: 'https://zealcoder.in/' });
  assert.equal(calls.find((c) => c.path === '/111/feed')!.auth, 'Bearer EAApage111_aaaaaaaaaaaaaaaaaaaa');

  const img = (n: number) => ({ url: `https://cdn.test/${n}.jpg`, kind: 'image' });
  assert.equal((await until(await add('facebook', { account_id: page, text: 'One', media: [img(1)] }), 'facebook', ['published'])).ext_id, '111_901');
  calls = [];
  await until(await add('facebook', { account_id: page, text: 'Two', media: [img(1), img(2)] }), 'facebook', ['published']);
  assert.equal(calls.filter((c) => c.path === '/111/photos' && c.body.published === false).length, 2);
  assert.equal(calls.find((c) => c.path === '/111/feed')!.body.attached_media.length, 2);

  videoStatus = 'error';
  const v = await until(await add('facebook', { account_id: page, text: 'Clip', media: [{ url: 'https://cdn.test/a.mp4', kind: 'video' }] }), 'facebook', ['failed']);
  assert.match(v.error, /could not process/);
  videoStatus = 'ready';
});

test('Facebook: rate limits are retried, an unconfirmed post never is, a dead token marks the Page', async () => {
  let n = 0;
  const answer = (code: number, json: unknown, times = 1) => { n = 0; feed = (res) => { if (n++ >= times) return false; res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); return true; }; };
  answer(400, { error: { message: 'Too many calls', code: 32 } });
  assert.equal((await until(await add('facebook', { account_id: page, text: 'retry me' }), 'facebook', ['published', 'failed'])).status, 'published');
  assert.equal(n, 2);

  answer(502, 'bad gateway');
  const lost = await until(await add('facebook', { account_id: page, text: 'maybe live' }), 'facebook', ['published', 'failed']);
  assert.equal(lost.status, 'failed');
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(n, 1, 'sent once only');

  answer(400, { error: { message: 'Session has expired', code: 190 } });
  const dead = await add('facebook', { account_id: page, text: 'dead token' });
  await until(dead, 'facebook', ['failed']);
  assert.match((await call('GET', '/facebook/api/state')).json.accounts[0].error, /expired/);
  feed = null;
  // Retrying after a fix works and clears the warning.
  assert.equal((await call('PUT', `/facebook/api/posts/${dead}`, { account_id: page, text: 'fixed', scheduled_at: Date.now() })).status, 200);
  await until(dead, 'facebook', ['published']);
  assert.equal((await call('GET', '/facebook/api/state')).json.accounts[0].error, null);
  assert.equal((await call('PUT', `/facebook/api/posts/${dead}`, { account_id: page, text: 'again', scheduled_at: Date.now() })).status, 400, 'a published post cannot be sent again');
});

test('validation, moving, calendar, deleting', async () => {
  const no = async (platform: string, b: object, re: RegExp) => { const r = await call('POST', `/${platform}/api/posts`, { scheduled_at: soon(), ...b }); assert.equal(r.status, 400); assert.match(r.json.error, re); };
  await no('facebook', { text: 'x' }, /Page/);
  await no('facebook', { account_id: page }, /Write something/);
  await no('facebook', { account_id: page, text: 'x', link: 'javascript:alert(1)' }, /https/);
  await no('facebook', { account_id: page, text: 'x', scheduled_at: Date.now() - 864e5 }, /future/);
  await no('reddit', { subreddit: 'r/test' }, /title/);
  await no('reddit', { subreddit: 'not a sub', title: 'x' }, /r\/name/);
  const id = await add('facebook', { account_id: page, text: 'later', scheduled_at: soon() });
  const at = Date.now() + 2 * 864e5;
  assert.equal((await call('POST', `/facebook/api/posts/${id}/reschedule`, { scheduled_at: at })).status, 200);
  const cal = (await call('GET', `/facebook/api/calendar?from=${at - 1000}&to=${at + 1000}`)).json;
  assert.deepEqual(cal.map((p: any) => p.id), [id]);
  assert.equal(cal[0].target, 'Bakery');
  assert.equal((await call('DELETE', `/reddit/api/posts/${id}`)).status, 400, 'one platform cannot touch the other');
  assert.equal((await call('DELETE', `/facebook/api/posts/${id}`)).status, 200);
});

test('Reddit without an app: the post becomes ready, opens filled in, and can be marked as posted', async () => {
  calls = [];
  const id = await add('reddit', { subreddit: 'https://www.reddit.com/r/smallbusiness/', title: 'A & B?', text: 'Body text' });
  const p = await until(id, 'reddit', ['ready']);
  const u = new URL(p.submit_url);
  assert.equal(u.pathname, '/r/smallbusiness/submit');
  assert.equal(u.searchParams.get('title'), 'A & B?');
  assert.equal(u.searchParams.get('text'), 'Body text');
  assert.equal(calls.length, 0, 'nothing is sent to Reddit');
  assert.equal((await call('POST', `/reddit/api/posts/${id}/posted`, { url: 'https://evil.example/x' })).status, 400);
  assert.equal((await call('POST', `/reddit/api/posts/${id}/posted`, { url: 'https://www.reddit.com/r/smallbusiness/comments/1/' })).status, 200);
  assert.equal((await until(id, 'reddit', ['published'])).target, 'r/smallbusiness');
  const me = await until(await add('reddit', { subreddit: 'u/zealuser', title: 'Mine' }), 'reddit', ['ready']);
  assert.match(me.submit_url, /\/user\/zealuser\/submit/);
});

test('Reddit with an existing app: text and links publish; refusals are shown; images stay manual', async () => {
  assert.equal((await call('PUT', '/reddit/api/settings', { client_id: 'abcdefghij1234', client_secret: 'top-secret-value' })).status, 200);
  const go = new URL((await call('GET', '/reddit/auth/connect')).res.headers.get('location')!);
  assert.equal(go.searchParams.get('duration'), 'permanent');
  const back = await call('GET', `/reddit/auth/callback?code=c&state=${encodeURIComponent(go.searchParams.get('state')!)}`, undefined, '');
  assert.equal(back.res.headers.get('location'), '/reddit/?connected=1#settings');
  const state = await call('GET', '/reddit/api/state');
  assert.equal(state.json.automatic, true);
  assert.doesNotMatch(await state.res.text(), /top-secret-value|rd-refresh/);
  assert.deepEqual((await call('GET', '/reddit/api/flairs?subreddit=r/test')).json, [{ id: 'f1', text: 'Question' }]);

  const ok = await until(await add('reddit', { subreddit: 'r/test', title: 'Auto', link: 'https://zealcoder.in', flair_id: 'f1', flair_text: 'Question' }), 'reddit', ['published']);
  assert.equal(ok.permalink, 'https://www.reddit.com/r/test/comments/p1/x/');
  const sent = calls.find((c) => c.path === '/api/submit')!;
  assert.equal(sent.body.sr, 'test');
  assert.equal(sent.body.kind, 'link');
  assert.equal(sent.auth, 'Bearer rd-access-1');
  assert.match(sent.agent, /zealcoder-autopilot/);

  redditErrors = [['SUBREDDIT_NOTALLOWED', "you aren't allowed to post there.", 'sr']];
  assert.match((await until(await add('reddit', { subreddit: 'r/test', title: 'No' }), 'reddit', ['failed'])).error, /allowed/);
  redditErrors = [];
  await until(await add('reddit', { subreddit: 'r/test', title: 'Pic', media: [{ url: 'https://cdn.test/1.jpg', kind: 'image' }] }), 'reddit', ['ready']);
});

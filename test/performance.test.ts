/** Performance tab: the real server against a mock Graph API, and LinkedIn exports built here. */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { after, before, test } from 'node:test';

const PORT = 34861, MOCK_PORT = 34862;
const APP = `http://127.0.0.1:${PORT}`;
const OWN = '17840000000000088';
const DAY = 86400_000;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-pf-'));
let child: ChildProcess, cookie = '';
let fb: 'ok' | 'no-permission' | 'small' = 'ok';
let commentsAllowed = true;
const fbTime = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, '+0000');

const mock = http.createServer((req, res) => {
  const u = new URL(req.url!, 'http://x'), p = u.pathname.replace(/^\/v[\d.]+/, ''), q = u.searchParams;
  const send = (code: number, json: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
  const isPage = String(req.headers.authorization).includes('EAApage');
  if (p === '/me') return send(200, isPage ? { id: '111', name: 'Zealcoder', category: 'Software' } : { id: '1' });
  if (p === '/me/accounts') return send(400, { error: { message: 'not a user', code: 100 } });
  if (p === '/me/assigned_instagram_accounts') return send(200, { data: [{ id: OWN, username: 'zeal' }] });
  if (p === `/${OWN}`) return send(200, { username: 'zeal', followers_count: 1000, follows_count: 50, media_count: 1 });
  if (/subscribed_apps$/.test(p)) return send(200, { success: true, data: [] });
  if (p === `/${OWN}/media`) return send(200, { data: [{ id: 'P1', caption: 'IG post', media_type: 'IMAGE', media_product_type: 'FEED', permalink: 'https://instagram.com/p/P1', timestamp: new Date(Date.now() - 2 * DAY).toISOString(), like_count: 40, comments_count: 4 }] });
  if (p === '/P1/insights') return send(200, { data: [{ name: 'views', values: [{ value: 900 }] }, { name: 'total_interactions', values: [{ value: 60 }] }] });
  if (p === `/${OWN}/insights`) {
    assert.ok(Number(q.get('until')) - Number(q.get('since')) <= 30 * 86400, 'at most 30 days per request');
    if (q.get('metric_type') === 'time_series') return send(200, { data: [{ values: [{ value: 120, end_time: new Date().toISOString() }] }] });
    return send(200, { data: [{ total_value: { value: q.get('metric') === 'views' ? 300 : 30 } }] });
  }
  if (p === '/111') return send(200, { id: '111', followers_count: 210 });
  if (p === '/111/insights') {
    if (fb === 'no-permission') return send(403, { error: { message: '(#200) Requires read_insights permission', code: 200 } });
    if (fb === 'small') return send(200, { data: [] });
    const metric = q.get('metric')!, since = Number(q.get('since')) * 1000, until = Number(q.get('until')) * 1000;
    if (!['page_media_view', 'page_post_engagements', 'page_follows'].includes(metric)) return send(400, { error: { message: 'invalid metric', code: 100 } });
    const n = Math.round((until - since) / DAY), recent = Date.now() - until < DAY;
    return send(200, { data: [{ values: Array.from({ length: n }, (_, i) => ({ value: metric === 'page_follows' ? 200 : metric === 'page_media_view' ? (recent ? 20 : 10) : 2, end_time: fbTime(since + (i + 1) * DAY) })) }] });
  }
  if (p === '/111/published_posts') {
    const f = q.get('fields')!;
    if (!commentsAllowed && f.includes('comments')) return send(400, { error: { message: '(#10) needs pages_read_user_content', code: 10 } });
    return send(200, { data: [{ id: '111_1', message: 'FB post', created_time: fbTime(Date.now() - DAY), permalink_url: 'https://www.facebook.com/111/posts/1', shares: { count: 1 }, reactions: { summary: { total_count: 5 } }, ...(f.includes('comments') ? { comments: { summary: { total_count: 2 } } } : {}), ...(f.includes('post_media_view') ? { insights: { data: [{ values: [{ value: 88 }] }] } } : {}) }] });
  }
  send(404, { error: { message: `no route ${p}`, code: 100 } });
});

/** A minimal .xlsx: one compressed XML part per sheet, strings written inline. */
function xlsx(sheets: Record<string, (string | number | null)[][]>): Buffer {
  const e = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const names = Object.keys(sheets);
  const files: [string, string][] = [
    ['xl/workbook.xml', `<workbook><sheets>${names.map((n, i) => `<sheet name="${e(n)}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<Relationships>${names.map((_, i) => `<Relationship Id="r${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`],
    ...names.map((n, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, `<worksheet><sheetData>${sheets[n].map((r, y) => `<row r="${y + 1}">${r.map((c, x) => (c === null ? '' : typeof c === 'number' ? `<c r="${String.fromCharCode(65 + x)}${y + 1}"><v>${c}</v></c>` : `<c r="${String.fromCharCode(65 + x)}${y + 1}" t="inlineStr"><is><t>${e(c)}</t></is></c>`)).join('')}</row>`).join('')}</sheetData></worksheet>`]),
  ];
  const parts: Buffer[] = [], dir: Buffer[] = [];
  let at = 0;
  for (const [name, body] of files) {
    const data = zlib.deflateRawSync(body), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(8, 8); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(name.length, 26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, Buffer.from(name), data); dir.push(c, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const d = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(d.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, end]);
}
type Order = 'mdy' | 'dmy';
const show = (ms: number, o: Order) => { const d = new Date(ms), a = [d.getUTCMonth() + 1, d.getUTCDate()]; return `${(o === 'mdy' ? a : a.reverse()).join('/')}/${d.getUTCFullYear()}`; };
function exported(last: number, n: number, o: Order, each = 10) {
  const days = Array.from({ length: n }, (_, i) => show(last - (n - 1 - i) * DAY, o));
  const post = (id: number) => `https://www.linkedin.com/feed/update/urn:li:activity:73000000000000000${id}`;
  return xlsx({
    DISCOVERY: [['Overall Performance', `${days[0]} - ${days.at(-1)}`], ['Impressions', each * n]],
    ENGAGEMENT: [['Date', 'Impressions', 'Engagements'], ...days.map((d) => [d, each, 1])],
    'TOP POSTS': [['Maximum of 50 posts'], [], ['Post URL', 'Post publish date', 'Engagements', null, 'Post URL', 'Post publish date', 'Impressions'],
      [post(11), days.at(-2)!, 70, null, post(12), days.at(-1)!, 400], [null, null, null, null, post(11), days.at(-2)!, 350]],
    FOLLOWERS: [[`Total followers on ${days.at(-1)}:`, '1,234'], [], ['Date', 'New followers'], ...days.map((d) => [d, 2])],
  });
}

async function call(method: string, p: string, body?: unknown, c = cookie) {
  const raw = Buffer.isBuffer(body);
  const res = await fetch(APP + p, { method, headers: { ...(body !== undefined ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}), Cookie: c }, body: body === undefined ? undefined : raw ? new Uint8Array(body as Buffer) : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => ({})) as any, res };
}
const view = async (q = 'days=30') => { const r = await call('GET', `/api/performance?${q}`); assert.equal(r.status, 200); return { ...r.json, by: Object.fromEntries(r.json.platforms.map((p: any) => [p.id, p])) }; };
before(async () => {
  await new Promise<void>((r) => mock.listen(MOCK_PORT, r));
  child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    env: { ...process.env, PORT: String(PORT), BASE_URL: APP, DATA_DIR: dataDir, ADMIN_PASSWORD: 'correct-horse', SESSION_SECRET: 'z'.repeat(32), META_APP_ID: '123', META_APP_SECRET: 's', GRAPH_BASE: `http://127.0.0.1:${MOCK_PORT}` },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const end = Date.now() + 20000;
  while (!(await fetch(APP + '/healthz').then((r) => r.ok).catch(() => false))) { if (Date.now() > end) throw new Error('server did not start'); await new Promise((r) => setTimeout(r, 100)); }
  cookie = (await call('POST', '/api/login', { password: 'correct-horse' })).res.headers.get('set-cookie')!.split(';')[0];
});
after(() => { child?.kill(); mock.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('needs a login; nothing connected is three empty platforms, not an error', async () => {
  assert.equal((await call('GET', '/api/performance', undefined, '')).status, 401);
  assert.equal((await call('POST', '/api/performance/linkedin', Buffer.from('x'), '')).status, 401);
  const v = await view();
  assert.deepEqual(v.platforms.map((p: any) => [p.id, p.connected]), [['instagram', false], ['facebook', false], ['linkedin', false]]);
});

test('Instagram and Facebook: totals, comparison, daily numbers and posts', async () => {
  assert.equal((await call('POST', '/api/account/token', { token: 'EAAinstagram_1234567890abcdef' })).status, 200);
  const t = await call('POST', '/facebook/api/token', { token: 'EAApage111_aaaaaaaaaaaaaaaaaaaa' });
  assert.equal(t.status, 200, JSON.stringify(t.json));
  const v = await view();
  assert.equal(v.by.instagram.followers, 1000);
  assert.deepEqual(v.by.instagram.views, { value: 300, prev: 300 });
  const f = v.by.facebook;
  assert.equal(f.followers, 210);
  assert.deepEqual(f.views, { value: 600, prev: 300 });
  assert.deepEqual(f.engagements, { value: 60, prev: 60 });
  assert.equal(f.daily.dates.length, 30);
  assert.deepEqual(f.gained, { value: 10, since: null });
  assert.deepEqual(v.top.map((p: any) => [p.platform, p.views, p.engagements]), [['instagram', 900, 60], ['facebook', 88, 8]]);
  // 90 days: added up from three requests, and nothing to compare with because Meta keeps 90 days.
  assert.deepEqual((await view('days=90')).by.instagram.views, { value: 900, prev: null });
});

test('Facebook: missing permission, and a small Page, each say so, and never hide Instagram', async () => {
  fb = 'no-permission'; commentsAllowed = false;
  const a = await view('days=7');
  assert.equal(a.by.facebook.note, 'fb_permission');
  assert.equal(a.by.facebook.views, null);
  assert.deepEqual(a.by.facebook.engagements, { value: 6, prev: null }, 'reactions and shares still count');
  fb = 'small'; commentsAllowed = true;
  assert.equal((await view('days=7&fresh=1')).by.facebook.note, 'fb_small');
  assert.equal(a.by.instagram.views.value, 300);
});

test('LinkedIn: an export is read, and importing again does not count twice', async () => {
  const last = Date.parse('2026-12-28');
  const r = await call('POST', '/api/performance/linkedin', exported(last, 60, 'mdy'));
  assert.deepEqual(r.json, { days: 60, posts: 2, from: '2026-10-30', to: '2026-12-28' });
  let li = (await view()).by.linkedin;
  assert.equal(li.followers, 1234);
  assert.deepEqual(li.views, { value: 300, prev: 300 });
  assert.deepEqual(li.engagements, { value: 30, prev: 30 });
  assert.deepEqual(li.gained, { value: 60, since: null });
  assert.equal(li.until, '2026-12-28');
  const top = (await view()).top;
  assert.deepEqual([top[0].platform, top[0].views, top[0].engagements], ['linkedin', 350, 70]);
  await call('POST', '/api/performance/linkedin', exported(last, 30, 'mdy', 11));
  li = (await view()).by.linkedin;
  assert.deepEqual(li.views, { value: 330, prev: 300 });
  assert.equal((await view('days=90')).by.linkedin.views.prev, null, 'no comparison without the days before');
});

test('LinkedIn: day and month in either order, even when every day is 12 or lower', async () => {
  const last = Date.parse('2026-12-07');
  for (const o of ['mdy', 'dmy'] as const) {
    assert.equal((await call('DELETE', '/api/performance/linkedin')).status, 200);
    const r = await call('POST', '/api/performance/linkedin', exported(last, 7, o));
    assert.deepEqual([r.json.from, r.json.to], ['2026-12-01', '2026-12-07'], o);
  }
});

test('LinkedIn: other files are refused with a reason', async () => {
  const no = async (b: Buffer, re: RegExp) => { const r = await call('POST', '/api/performance/linkedin', b); assert.equal(r.status, 400); assert.match(r.json.error, re); };
  await no(Buffer.from('a,b\n1,2'), /not an Excel/);
  await no(xlsx({ Sheet1: [['Name', 'Price'], ['Cake', 500]] }), /does not look like a LinkedIn/);
  await no(xlsx({ ENGAGEMENT: [['Date', 'Impressions', 'Engagements']] }), /no days/);
});

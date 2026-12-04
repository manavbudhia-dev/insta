/**
 * WhatsApp automation end to end: boots the real server against a mock WhatsApp Cloud API and drives it with
 * signed webhooks, the dashboard API and the n8n API key.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const APP_PORT = 34821;
const MOCK_PORT = 34822;
const HOOK_PORT = 34823;
const APP = `http://127.0.0.1:${APP_PORT}`;
const SECRET = 'wa-test-app-secret';
const PHONE_ID = '1112223334445556';
const WABA_ID = '9998887776665554';
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-wa-'));

interface Call { method: string; path: string; body: any; auth?: string }
const calls: Call[] = [];
let nextId = 1;
let failNext: { code: number; status: number } | null = null;
const aiCalls: any[] = [];
const createdTemplates: any[] = [];
/** Mock Claude: answers about delivery only once it has been taught, otherwise says it is not sure. */
function claudeReply(body: any) {
  const system = String(body.system ?? '');
  const userText = String(body.messages?.at(-1)?.content ?? '');
  const asked = userText.split('now says:').pop()!.toLowerCase();
  let out = { confident: false, reply: '', buttons: [] as string[] };
  if (/deliver/.test(asked) && /deliver across india/i.test(system)) out = { confident: true, reply: 'Yes! We deliver across India in 2-3 days.', buttons: ['Pricing', 'Not a real button'] };
  else if (/^\s*thanks/.test(asked)) out = { confident: true, reply: 'You are welcome! 😊', buttons: [] };
  return { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: JSON.stringify(out) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } };
}
const sends = () => calls.filter((c) => c.method === 'POST' && c.path === `/${PHONE_ID}/messages` && c.body.type);

const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const url = new URL(req.url!, 'http://x');
    const p = url.pathname.replace(/^\/v[\d.]+/, '');
    const body = raw ? JSON.parse(raw) : {};
    calls.push({ method: req.method!, path: p, body, auth: req.headers.authorization });
    const send = (code: number, json: unknown) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    if (p === '/messages') {
      const key = req.headers['x-api-key'] ?? String(req.headers.authorization ?? '').replace(/^Bearer /, '');
      if (key !== 'sk-ant-test-key-0123456789abcdefghij') return send(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
      aiCalls.push(body);
      return send(200, claudeReply(body));
    }
    if (req.headers.authorization !== 'Bearer EAAtest-token-123456789012345') return send(401, { error: { message: 'Invalid OAuth access token', code: 190 } });
    if (p === `/${PHONE_ID}` && req.method === 'GET') return send(200, { display_phone_number: '+91 98765 00000', verified_name: 'Zeal Shop', quality_rating: 'GREEN', messaging_limit_tier: 'TIER_1K' });
    if (p === `/${PHONE_ID}/messages`) {
      if (body.status === 'read') return send(200, { success: true });
      if (failNext) {
        const f = failNext;
        failNext = null;
        return send(f.status, { error: { message: 'Simulated failure', code: f.code } });
      }
      return send(200, { messaging_product: 'whatsapp', contacts: [{ input: body.to, wa_id: body.to }], messages: [{ id: `wamid.out${nextId++}` }] });
    }
    if (p === `/${WABA_ID}/subscribed_apps`) return send(200, { success: true });
    if (p === `/${WABA_ID}/message_templates` && req.method === 'POST') {
      if (body.name === 'bad_one') return send(400, { error: { message: 'Invalid parameter', code: 100, error_data: { details: 'Body has too many variables' } } });
      createdTemplates.push({ name: body.name, language: body.language, status: 'APPROVED', category: body.category, components: body.components });
      return send(200, { id: 't' + createdTemplates.length, status: 'PENDING', category: body.category });
    }
    if (p === `/${WABA_ID}/message_templates` && req.method === 'DELETE') {
      const i = createdTemplates.findIndex((t) => t.name === url.searchParams.get('name'));
      if (i >= 0) createdTemplates.splice(i, 1);
      return send(200, { success: true });
    }
    if (p === `/${WABA_ID}/message_templates`) {
      return send(200, {
        data: [
          ...createdTemplates,
          { name: 'offer', language: 'en_US', status: 'APPROVED', category: 'MARKETING', components: [{ type: 'BODY', text: 'Hi {{1}}, use code {{2}} today!' }] },
          { name: 'hello_world', language: 'en_US', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hello World' }] },
          { name: 'pending_one', language: 'en_US', status: 'PENDING', category: 'MARKETING', components: [{ type: 'BODY', text: 'Soon' }] },
        ],
      });
    }
    send(404, { error: { message: `mock: unknown ${p}` } });
  });
});

// Stands in for n8n's Webhook node.
const hookHits: { headers: http.IncomingHttpHeaders; raw: string }[] = [];
const hook = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    hookHits.push({ headers: req.headers, raw });
    res.writeHead(200).end('ok');
  });
});

let child: ChildProcess;
let cookie = '';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean | Promise<boolean>, ms = 5000) {
  const end = Date.now() + ms;
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await wait(50);
  }
}

async function call(method: string, p: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(APP + p, {
    method, redirect: 'manual',
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), Cookie: cookie, ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.clone().json().catch(() => ({})), res };
}

let seq = 0;
async function webhook(value: any, secret = SECRET) {
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: WABA_ID, changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: PHONE_ID }, ...value } }] }] });
  const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
  return fetch(APP + '/whatsapp/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: raw });
}
const inbound = (from: string, text: string, name = 'Asha Rao') =>
  webhook({ contacts: [{ profile: { name }, wa_id: from }], messages: [{ from, id: `wamid.in${++seq}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }] });

before(async () => {
  await new Promise<void>((r) => mock.listen(MOCK_PORT, r));
  await new Promise<void>((r) => hook.listen(HOOK_PORT, r));
  child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    env: {
      ...process.env, PORT: String(APP_PORT), BASE_URL: APP, DATA_DIR: dataDir, ADMIN_PASSWORD: 'correct-horse-battery', SESSION_SECRET: 'z'.repeat(32),
      META_APP_SECRET: SECRET, ANTHROPIC_API_KEY: '', ANTHROPIC_BASE_URL: `http://127.0.0.1:${MOCK_PORT}`, GRAPH_BASE: `http://127.0.0.1:${MOCK_PORT}`, WA_TICK_MS: '100', WA_SEND_GAP_MS: '0', QUEUE_TICK_MS: '100', OUTHOOK_RETRY_MS: '',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const end = Date.now() + 20000;
  while (!(await fetch(APP + '/healthz').then((r) => r.ok).catch(() => false))) {
    if (Date.now() > end) throw new Error('server did not start');
    await wait(100);
  }
});
after(() => {
  child?.kill();
  mock.close();
  hook.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('dashboard API needs the platform login; the page is served with the strict CSP', async () => {
  assert.equal((await call('GET', '/whatsapp/api/status')).status, 401);
  const r = await call('POST', '/api/login', { password: 'correct-horse-battery' });
  cookie = r.res.headers.get('set-cookie')!.split(';')[0];
  const s = await call('GET', '/whatsapp/api/status');
  assert.equal(s.status, 200);
  assert.equal(s.json.configured, false);
  assert.equal(s.res.headers.get('cache-control'), 'no-store');

  const page = await fetch(APP + '/whatsapp/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /src="\/whatsapp\/app.js"/);
  assert.match(page.headers.get('content-security-policy')!, /script-src 'self';/);
  assert.equal((await fetch(APP + '/whatsapp', { redirect: 'manual' })).headers.get('location'), '/whatsapp/');
  assert.equal((await fetch(APP + '/whatsapp/app.js')).status, 200);
});

test('settings: save IDs and token, test the connection, subscribe; secrets are never echoed back', async () => {
  assert.equal((await call('PUT', '/whatsapp/api/settings', { phoneId: '+91 98765' })).status, 400);
  const s = await call('PUT', '/whatsapp/api/settings', { phoneId: PHONE_ID, wabaId: WABA_ID, token: 'EAAtest-token-123456789012345', defaultCc: '91' });
  assert.equal(s.status, 200);
  assert.equal(s.json.tokenSet, true);
  assert.equal(s.json.appSecretFromEnv, true);
  assert.equal(s.json.webhookUrl, `${APP}/whatsapp/webhook`);
  assert.ok(!JSON.stringify(s.json).includes('EAAtest'));
  const t = await call('POST', '/whatsapp/api/settings/test');
  assert.equal(t.status, 200);
  assert.equal(t.json.info.verified_name, 'Zeal Shop');
  assert.equal((await call('POST', '/whatsapp/api/settings/subscribe')).json.ok, true);
  assert.ok(calls.some((c) => c.path === `/${WABA_ID}/subscribed_apps` && c.method === 'POST'));
  // The token is stored encrypted.
  const Database = (await import('better-sqlite3')).default;
  const db = new Database(path.join(dataDir, 'app.db'), { readonly: true });
  const row = db.prepare("SELECT value FROM settings WHERE key = 'wa_token'").get() as { value: string };
  db.close();
  assert.match(row.value, /^enc:v1:/);
});

test('webhook: verify handshake, signature required', async () => {
  const { json } = await call('GET', '/whatsapp/api/settings');
  const ok = await fetch(`${APP}/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${json.verifyToken}&hub.challenge=42`);
  assert.equal(await ok.text(), '42');
  assert.equal((await fetch(`${APP}/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42`)).status, 403);
  assert.equal((await webhook({ messages: [] }, 'wrong-secret')).status, 401);
});

test('auto-replies: welcome on the first message, keyword rule with buttons after, cooldown respected', async () => {
  const w = await call('POST', '/whatsapp/api/rules', { name: 'Welcome', trigger_type: 'welcome', reply_text: 'Hi {{first_name}}, welcome!' });
  assert.equal(w.status, 200);
  assert.equal((await call('POST', '/whatsapp/api/rules', { name: 'No keywords', reply_text: 'x' })).status, 400);
  const k = await call('POST', '/whatsapp/api/rules', { name: 'Price', keywords: ['price', 'cost'], reply_text: 'Plans start at 999.', buttons: ['Buy now', 'Talk to us'], cooldown_minutes: 60 });
  assert.equal(k.status, 200);

  await inbound('919800000001', 'hello there');
  await until(() => sends().length === 1);
  const first = sends()[0].body;
  assert.equal(first.to, '919800000001');
  assert.equal(first.type, 'text');
  assert.equal(first.text.body, 'Hi Asha, welcome!');
  assert.ok(calls.some((c) => c.body.status === 'read' && c.body.message_id === `wamid.in${seq}`), 'marks as read');

  await inbound('919800000001', 'what is the PRICE?');
  await until(() => sends().length === 2);
  const second = sends()[1].body;
  assert.equal(second.type, 'interactive');
  assert.equal(second.interactive.body.text, 'Plans start at 999.');
  assert.deepEqual(second.interactive.action.buttons.map((b: any) => b.reply.title), ['Buy now', 'Talk to us']);

  await inbound('919800000001', 'price again');
  await wait(400);
  assert.equal(sends().length, 2, 'cooldown stops a second price reply');
  // "blink" must not match "link"-style partial words: "pricey" is not "price".
  await inbound('919800000001', 'pricey');
  await wait(300);
  assert.equal(sends().length, 2);

  const rules = (await call('GET', '/whatsapp/api/rules')).json;
  assert.equal(rules.find((r: any) => r.name === 'Price').hits, 1);
});

test('delivery receipts move forward only; inbox shows the thread', async () => {
  const wamid = 'wamid.out2';
  await webhook({ statuses: [{ id: wamid, status: 'read', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: '919800000001' }] });
  await webhook({ statuses: [{ id: wamid, status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: '919800000001' }] });
  await wait(100);
  const t = await call('GET', '/whatsapp/api/contacts/919800000001/messages');
  assert.equal(t.status, 200);
  assert.equal(t.json.contact.name, 'Asha Rao');
  assert.equal(t.json.contact.window_open, true);
  const m = t.json.messages.find((x: any) => x.wamid === wamid);
  assert.equal(m.status, 'read');
  assert.ok(t.json.messages.some((x: any) => x.direction === 'in' && x.text === 'what is the PRICE?'));
});

test('manual reply pauses the bot for that chat; outside the 24h window only templates go', async () => {
  const before = sends().length;
  const r = await call('POST', '/whatsapp/api/contacts/919800000001/send', { text: 'Hey, I am here' });
  assert.equal(r.status, 200);
  await until(() => sends().length === before + 1);
  assert.equal(sends().at(-1)!.body.text.body, 'Hey, I am here');
  // Paused: the bot no longer answers this person by itself.
  await call('POST', '/whatsapp/api/rules', { name: 'Hours', keywords: ['hours'], reply_text: 'We are open 9-6.' });
  await inbound('919800000001', 'hours?');
  await wait(400);
  assert.equal(sends().length, before + 1);

  const closed = await call('POST', '/whatsapp/api/contacts/919811111111/send', { text: 'cold message' });
  assert.equal(closed.status, 400);
  assert.match(closed.json.error, /24 hours/);
});

test('STOP opts out (and gets a confirmation); broadcasts skip opted-out numbers', async () => {
  const before = sends().length;
  await inbound('919800000002', 'STOP', 'Ravi');
  await until(() => sends().length === before + 1);
  assert.match(sends().at(-1)!.body.text.body, /unsubscribed/);

  const sync = await call('POST', '/whatsapp/api/templates/sync');
  assert.equal(sync.json.count, 3);
  const pending = await call('POST', '/whatsapp/api/broadcasts', { name: 'x', template: 'pending_one', language: 'en_US', recipients: '919800000003' });
  assert.equal(pending.status, 400);
  const missingVars = await call('POST', '/whatsapp/api/broadcasts', { name: 'x', template: 'offer', language: 'en_US', recipients: '919800000003' });
  assert.equal(missingVars.status, 400);

  const preview = await call('POST', '/whatsapp/api/broadcasts/preview', { template: 'offer', language: 'en_US', recipients: 'phone,name,code\n9800000003, Meera, SAVE10\n919800000002, Ravi, SAVE10\nnot-a-number, a, b\n+91 98000 00003, dup, X' });
  assert.equal(preview.json.valid, 2);
  assert.equal(preview.json.invalidCount, 1);

  const b = await call('POST', '/whatsapp/api/broadcasts', { name: 'Diwali', template: 'offer', language: 'en_US', recipients: '9800000003, Meera, SAVE10\n919800000002, Ravi, SAVE10' });
  assert.equal(b.status, 200);
  assert.equal(b.json.total, 2);
  await until(async () => (await call('GET', '/whatsapp/api/broadcasts')).json[0].status === 'done');
  const tpl = sends().filter((c) => c.body.type === 'template');
  assert.equal(tpl.length, 1, 'opted-out number skipped');
  assert.equal(tpl[0].body.to, '919800000003', 'default country code added');
  assert.deepEqual(tpl[0].body.template, { name: 'offer', language: { code: 'en_US' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Meera' }, { type: 'text', text: 'SAVE10' }] }] });
  const row = (await call('GET', '/whatsapp/api/broadcasts')).json[0];
  assert.equal(row.sent, 1);
  assert.equal(row.skipped, 1);
});

test('n8n: API key sends messages; events are signed and delivered', async () => {
  assert.equal((await call('POST', '/whatsapp/api/external/send', { to: '919800000001', text: 'x' }, { Cookie: '' })).status, 401);
  const { json } = await call('POST', '/whatsapp/api/settings/api-key');
  assert.match(json.key, /^wak_/);
  const before = sends().length;
  const r = await fetch(APP + '/whatsapp/api/external/send', {
    method: 'POST', headers: { Authorization: `Bearer ${json.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ to: '+91 98000 00004', template: 'hello_world', language: 'en_US' }),
  });
  assert.equal(r.status, 202);
  const q = await r.json();
  await until(() => sends().length === before + 1);
  assert.equal(sends().at(-1)!.body.to, '919800000004');
  const st = await fetch(`${APP}/whatsapp/api/external/status/${q.id}`, { headers: { Authorization: `Bearer ${json.key}` } }).then((x) => x.json());
  assert.equal(st.queue_status, 'sent');

  const s = await call('PUT', '/whatsapp/api/settings', { hookUrl: `http://127.0.0.1:${HOOK_PORT}/webhook/wa` });
  assert.match(s.json.hookSecret, /^whsec_/);
  await inbound('919800000005', 'hi from n8n test', 'Kiran');
  await until(() => hookHits.some((h) => h.headers['x-autopilot-event'] === 'whatsapp.message.received'));
  const hit = hookHits.find((h) => h.headers['x-autopilot-event'] === 'whatsapp.message.received')!;
  const expected = 'sha256=' + crypto.createHmac('sha256', s.json.hookSecret).update(hit.raw).digest('hex');
  assert.equal(hit.headers['x-autopilot-signature'], expected);
  const evt = JSON.parse(hit.raw);
  assert.equal(evt.data.text, 'hi from n8n test');
  assert.equal(evt.data.contact.wa_id, '919800000005');
  assert.equal(evt.account.phone_number_id, PHONE_ID);
});

test('a failed send shows in Activity and can be retried; auth failure is not retried', async () => {
  failNext = { code: 190, status: 401 };
  const r = await call('POST', '/whatsapp/api/contacts/919800000005/send', { text: 'will fail' });
  assert.equal(r.status, 200);
  await until(async () => (await call('GET', '/whatsapp/api/activity')).json.failed.length === 1);
  const a = (await call('GET', '/whatsapp/api/activity')).json;
  assert.match(a.failed[0].error, /Simulated failure/);
  const before = sends().length;
  assert.equal((await call('POST', `/whatsapp/api/outbox/${a.failed[0].id}/retry`)).status, 200);
  await until(() => sends().length === before + 1);
  assert.equal((await call('GET', '/whatsapp/api/status')).json.configured, true);
});

test('failed sends stay out of the chat and can be cleared from Activity', async () => {
  failNext = { code: 131026, status: 400 };
  await call('POST', '/whatsapp/api/contacts/919800000005/send', { text: 'will fail too' });
  await until(async () => (await call('GET', '/whatsapp/api/activity')).json.failed.some((f: any) => f.wa_id === '919800000005'));
  const thread = (await call('GET', '/whatsapp/api/contacts/919800000005/messages')).json;
  assert.equal(thread.queued.length, 0, 'failed send is not shown in the chat');
  const f = (await call('GET', '/whatsapp/api/activity')).json.failed.find((x: any) => x.wa_id === '919800000005');
  assert.equal((await call('POST', `/whatsapp/api/outbox/${f.id}/dismiss`)).status, 200);
  assert.ok(!(await call('GET', '/whatsapp/api/activity')).json.failed.some((x: any) => x.id === f.id));
  assert.equal((await call('POST', `/whatsapp/api/outbox/${f.id}/dismiss`)).status, 400);
  const all = (await call('POST', '/whatsapp/api/outbox/dismiss-failed')).json;
  assert.equal(all.ok, true);
  assert.equal((await call('GET', '/whatsapp/api/activity')).json.failed.length, 0);
  assert.equal((await call('GET', '/whatsapp/api/status')).json.failed24h, 0);
});

test('n8n events can be picked; only ticked events are sent', async () => {
  const s = await call('PUT', '/whatsapp/api/settings', { hookEvents: ['whatsapp.opt_out'] });
  assert.deepEqual(s.json.hookEvents, ['whatsapp.opt_out']);
  assert.equal((await call('PUT', '/whatsapp/api/settings', { hookEvents: [] })).status, 400);
  const before = hookHits.length;
  await inbound('919800000007', 'not for n8n', 'Ravi');
  await wait(600);
  assert.ok(!hookHits.slice(before).some((h) => h.headers['x-autopilot-event'] === 'whatsapp.message.received'), 'unticked event is not sent');
  await call('PUT', '/whatsapp/api/settings', { hookEvents: ['whatsapp.message.received', 'whatsapp.reply.sent', 'whatsapp.reply.failed', 'whatsapp.opt_out'] });
});

test('one-click n8n setup for WhatsApp: creates, publishes and connects "WhatsApp Autopilot → Leads Sheet"', async () => {
  const workflows: Record<string, any> = {};
  const hits: { path: string; event: string }[] = [];
  const n8n = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x');
      const body = raw ? JSON.parse(raw) : null;
      const send = (code: number, json: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
      if (url.pathname.startsWith('/webhook/')) { hits.push({ path: url.pathname, event: String(req.headers['x-autopilot-event']) }); return send(200, { message: 'Workflow was started' }); }
      if (req.headers['x-n8n-api-key'] !== 'n8n-wa-key') return send(401, { message: 'unauthorized' });
      if (url.pathname === '/api/v1/workflows' && req.method === 'GET') return send(200, { data: Object.values(workflows) });
      if (url.pathname === '/api/v1/credentials') return send(200, { data: [{ id: 'c1', name: 'Google Sheets account', type: 'googleSheetsOAuth2Api' }] });
      if (url.pathname === '/api/v1/workflows' && req.method === 'POST') { const id = 'wa' + (Object.keys(workflows).length + 1); workflows[id] = { ...body, id }; return send(200, workflows[id]); }
      const m = /^\/api\/v1\/workflows\/([^/]+)(\/activate)?$/.exec(url.pathname);
      if (m && workflows[m[1]]) {
        if (m[2]) { workflows[m[1]].active = true; return send(200, workflows[m[1]]); }
        if (req.method === 'PUT') { workflows[m[1]] = { ...body, id: m[1], active: workflows[m[1]].active }; return send(200, workflows[m[1]]); }
      }
      send(404, { message: 'not found' });
    });
  });
  await new Promise<void>((r) => n8n.listen(34824, r));
  const base = 'http://127.0.0.1:34824';
  const sheet = 'https://docs.google.com/spreadsheets/d/1y6Ksm1CVBpe2mTkLSrhOSD_jlca1M9yMhKTrh7x7jt8/edit';
  try {
    assert.equal((await call('POST', '/whatsapp/api/n8n/connect', { baseUrl: base, apiKey: 'nope', sheetUrl: sheet })).status, 400);
    const first = await call('POST', '/whatsapp/api/n8n/connect', { baseUrl: base, apiKey: 'n8n-wa-key', sheetUrl: sheet });
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(first.json.published, true);
    assert.equal(first.json.tested, true);
    const wf = workflows[first.json.workflowId];
    assert.equal(wf.name, 'WhatsApp Autopilot → Leads Sheet');
    assert.equal(wf.active, true);
    const sheetNode = wf.nodes.find((n: any) => n.type === 'n8n-nodes-base.googleSheets');
    assert.equal(sheetNode.parameters.sheetName.value, 'WhatsApp');
    assert.deepEqual(Object.keys(sheetNode.parameters.columns.value), ['Time', 'Name', 'Phone', 'New contact', 'Text']);
    const path = wf.nodes.find((n: any) => n.type === 'n8n-nodes-base.webhook').parameters.path;
    assert.match(path, /^wa-autopilot-[0-9a-f]{16}$/);
    // The app's WhatsApp webhook now points at the workflow, and the test event reached it.
    const s = (await call('GET', '/whatsapp/api/settings')).json;
    assert.equal(s.hookUrl, `${base}/webhook/${path}`);
    assert.ok(hits.some((h) => h.path === `/webhook/${path}` && h.event === 'whatsapp.test'));
    // A real message flows to it.
    await inbound('919800000008', 'lead via one-click', 'Meera');
    await until(() => hits.some((h) => h.event === 'whatsapp.message.received'));
    // Second run reuses the saved key and updates the same workflow.
    const second = await call('POST', '/whatsapp/api/n8n/connect', {});
    assert.equal(second.json.workflowId, first.json.workflowId);
    assert.equal(Object.keys(workflows).length, 1);
    const st = (await call('GET', '/whatsapp/api/n8n')).json;
    assert.ok(!JSON.stringify(st).includes('n8n-wa-key'), 'the API key is never sent back');
    // Forget drops only the WhatsApp workflow link, not the shared API key.
    const f = (await call('POST', '/whatsapp/api/n8n/disconnect')).json;
    assert.equal(f.workflowId, null);
    assert.equal(f.hasApiKey, true);
  } finally {
    n8n.close();
  }
});


test('AI assistant: unsure questions go to Unanswered, it learns from my Inbox reply, the next customer gets a proper answer', async () => {
  // Off by default: needs a key first.
  assert.equal((await call('PUT', '/whatsapp/api/ai', { enabled: true })).status, 400);
  assert.equal((await call('PUT', '/whatsapp/api/ai', { key: 'not-a-key' })).status, 400);
  const saved = await call('PUT', '/whatsapp/api/ai', { key: 'sk-ant-test-key-0123456789abcdefghij', business: 'We sell handmade candles.' });
  assert.equal(saved.json.keySet, true);
  assert.equal(saved.json.keySource, 'own');
  assert.ok(!JSON.stringify(saved.json).includes('sk-ant-test'), 'the key is never sent back');
  assert.equal((await call('PUT', '/whatsapp/api/ai', { enabled: true })).json.enabled, true);

  // First messages get the welcome rule; start each customer's chat so the next message is a normal one.
  for (const n of ['919811100001', '919811100002', '919811100003']) await inbound(n, 'start chat ' + n, 'Customer');
  await wait(400);

  // 1. Customer A asks something nobody taught: not sure, so the AI does not reply; it lands in Unanswered.
  const before = sends().length;
  await inbound('919811100001', 'Do you deliver to Pune?', 'Priya');
  await until(async () => (await call('GET', '/whatsapp/api/ai/unanswered')).json.some((u: any) => u.question === 'Do you deliver to Pune?'));
  await wait(300);
  assert.ok(!sends().slice(before).some((c) => c.body.to === '919811100001' && /deliver/i.test(JSON.stringify(c.body))), 'no made-up answer');

  // 2. I answer by hand in the Inbox: that becomes a learned answer.
  await call('PUT', '/whatsapp/api/contacts/919811100001', { paused: false });
  assert.equal((await call('POST', '/whatsapp/api/contacts/919811100001/send', { text: 'Yes, we deliver across India in 2-3 days.' })).status, 200);
  const kn = (await call('GET', '/whatsapp/api/knowledge')).json;
  const learned = kn.find((k: any) => k.source === 'learned');
  assert.ok(learned, 'learned from my reply');
  assert.match(learned.question, /deliver to Pune/);
  assert.match(learned.answer, /deliver across India/);
  assert.ok(!(await call('GET', '/whatsapp/api/ai/unanswered')).json.some((u: any) => u.wa_id === '919811100001'), 'no longer unanswered');

  // 3. Customer B asks the same kind of thing: the AI answers on its own, with only real buttons.
  const b4 = sends().length;
  await inbound('919811100002', 'Do you deliver in Mumbai?', 'Arjun');
  await until(() => sends().slice(b4).some((c) => c.body.to === '919811100002'));
  const reply = sends().slice(b4).find((c) => c.body.to === '919811100002')!;
  assert.match(JSON.stringify(reply.body), /deliver across India in 2-3 days/);
  assert.ok(!JSON.stringify(reply.body).includes('Not a real button'), 'invented buttons are dropped');
  const lastCall = aiCalls.at(-1);
  assert.match(lastCall.system, /We sell handmade candles/);
  assert.match(lastCall.system, /deliver across India/);

  // 4. Keyword rules still win over the AI.
  const calls0 = aiCalls.length;
  await inbound('919811100002', 'price', 'Arjun');
  await wait(400);
  assert.equal(aiCalls.length, calls0, 'a keyword message does not call the AI');

  // 5. Teaching from Unanswered, and the dry-run test box.
  await inbound('919811100003', 'Are your candles vegan?', 'Sana');
  let u: any;
  await until(async () => !!(u = (await call('GET', '/whatsapp/api/ai/unanswered')).json.find((x: any) => x.wa_id === '919811100003')));
  assert.equal((await call('POST', `/whatsapp/api/ai/unanswered/${u.id}/teach`, { answer: 'Yes, 100% soy wax and vegan.' })).status, 200);
  assert.ok((await call('GET', '/whatsapp/api/knowledge')).json.some((k: any) => /vegan/.test(k.question) && k.source === 'manual'));
  const t = (await call('POST', '/whatsapp/api/ai/test', { text: 'thanks a lot' })).json;
  assert.equal(t.confident, true);

  await call('PUT', '/whatsapp/api/ai', { enabled: false });
});


test('templates: create one, add the demo pack, delete; sends are counted by category in the free-message counter', async () => {
  // Validation happens before Meta is asked.
  assert.equal((await call('POST', '/whatsapp/api/templates', { name: 'Bad Name', category: 'UTILITY', body: 'Hi' })).status, 400);
  assert.equal((await call('POST', '/whatsapp/api/templates', { name: 'x1', category: 'UTILITY', body: 'Hi {{1}} and {{3}} ok' , examples: 'a,b,c' })).status, 400);
  assert.equal((await call('POST', '/whatsapp/api/templates', { name: 'x2', category: 'UTILITY', body: 'Hi {{1}}, done' })).status, 400, 'needs samples');
  const bad = await call('POST', '/whatsapp/api/templates', { name: 'bad_one', category: 'UTILITY', body: 'Hello there' });
  assert.ok(bad.status >= 400);
  assert.match(bad.json.error, /too many variables/);

  const ok = await call('POST', '/whatsapp/api/templates', { name: 'order_update', category: 'UTILITY', header: 'Order', body: 'Hi {{1}}, order {{2}} shipped.', examples: 'Asha, #1', buttons: ['Track', 'Help'] });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const sent = calls.filter((c) => c.method === 'POST' && c.path === `/${WABA_ID}/message_templates`).at(-1)!.body;
  assert.deepEqual(sent.components.map((c: any) => c.type), ['HEADER', 'BODY', 'BUTTONS']);
  assert.deepEqual(sent.components[1].example.body_text, [['Asha', '#1']]);

  const demo1 = (await call('POST', '/whatsapp/api/templates/demo')).json;
  assert.equal(demo1.failed.length, 0, JSON.stringify(demo1.failed));
  assert.ok(demo1.created.includes('demo_order_shipped') && demo1.created.includes('demo_festive_offer'));
  const demo2 = (await call('POST', '/whatsapp/api/templates/demo')).json;
  assert.equal(demo2.created.length, 0, 'second run adds nothing');
  const list = (await call('GET', '/whatsapp/api/templates')).json.templates;
  assert.equal(list.find((t: any) => t.name === 'demo_festive_offer').category, 'MARKETING');
  assert.equal(list.find((t: any) => t.name === 'demo_appointment_reminder').params, 3);

  // Usage: one marketing template, one utility template, one service reply.
  const u0 = (await call('GET', '/whatsapp/api/usage')).json;
  assert.equal(u0.free, 1000);
  await call('POST', '/whatsapp/api/contacts/919822200001/send', { template: 'demo_festive_offer', language: 'en_US', params: ['Arjun', '20%'] });
  await call('POST', '/whatsapp/api/contacts/919822200001/send', { template: 'order_update', language: 'en_US', params: ['Arjun', '#9'] });
  await inbound('919822200001', 'Book a demo', 'Arjun');
  await call('PUT', '/whatsapp/api/contacts/919822200001', { paused: false });
  await call('POST', '/whatsapp/api/contacts/919822200001/send', { text: 'Sure, what time suits you?' });
  await until(async () => {
    const u = (await call('GET', '/whatsapp/api/usage')).json;
    return u.byCategory.marketing.sent + u.byCategory.marketing.delivered > u0.byCategory.marketing.sent + u0.byCategory.marketing.delivered
      && u.byCategory.utility.sent + u.byCategory.utility.delivered > u0.byCategory.utility.sent + u0.byCategory.utility.delivered
      && u.service.used > u0.service.used;
  });
  const u = (await call('GET', '/whatsapp/api/usage')).json;
  assert.ok(u.service.remaining <= 1000 - u.service.used);
  assert.ok(u.cost.marketing > 0, 'marketing is charged');
  assert.equal(u.cost.service, 0, 'service replies are inside the free 1,000');
  assert.ok(u.received > 0, 'customer messages are counted separately (free)');
  assert.equal((await call('PUT', '/whatsapp/api/usage/rates', { marketing: -1 })).status, 400);
  assert.equal((await call('PUT', '/whatsapp/api/usage/rates', { marketing: 1 })).json.rates.marketing, 1);

  assert.equal((await call('DELETE', '/whatsapp/api/templates/order_update')).status, 200);
  assert.ok(!(await call('GET', '/whatsapp/api/templates')).json.templates.some((t: any) => t.name === 'order_update'));
});

test('stats: daily series and period comparisons for the dashboard charts; contacts carry unread counts', async () => {
  const r = await call('GET', '/whatsapp/api/stats?days=7');
  assert.equal(r.status, 200);
  assert.equal(r.json.days, 7);
  assert.equal(r.json.series.length, 7);
  for (const k of ['incoming', 'automated', 'sent', 'failed', 'contacts']) assert.equal(typeof r.json.series[0][k], 'number');
  assert.ok(r.json.series.reduce((a: number, d: any) => a + d.incoming, 0) > 0);
  assert.equal(typeof r.json.current.events, 'number');
  assert.ok('successRate' in r.json.rules && 'triggeredToday' in r.json.rules);
  assert.equal((await call('GET', '/whatsapp/api/stats?days=500')).json.days, 90);
  const c = await call('GET', '/whatsapp/api/contacts');
  assert.ok(c.json.length > 0);
  for (const k of ['unread', 'last_direction', 'last_source']) assert.ok(k in c.json[0]);
});

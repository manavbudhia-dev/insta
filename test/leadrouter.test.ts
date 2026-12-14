/**
 * One-click Lead Router: builds the n8n workflow (mock n8n), creates the LeadFinder and Telegram credentials,
 * points Instagram + WhatsApp + LeadFinder at it and sends a test through it. Also runs the workflow's Code nodes.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-router-'));
const PORT = 34871;
const BASE = `http://127.0.0.1:${PORT}`;
process.env.DATA_DIR = dataDir;
process.env.SESSION_SECRET = 'r'.repeat(32);
process.env.BASE_URL = 'https://insta.example.com';
process.env.TELEGRAM_API = `${BASE}/tg`;
const BOT = '123456789:AAHtestTOKENtestTOKENtestTOKEN12345';

const calls: { method: string; path: string; body: any; headers: http.IncomingHttpHeaders }[] = [];
let workflows: Record<string, any> = {};
let nextId = 1;
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const p = new URL(req.url!, BASE).pathname;
    const body = raw ? JSON.parse(raw) : null;
    calls.push({ method: req.method!, path: p, body, headers: req.headers });
    const send = (code: number, j: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); };
    // Telegram
    if (p === `/tg/bot${BOT}/getMe`) return send(200, { ok: true, result: { id: 1, username: 'zeal_leads_bot' } });
    if (p === `/tg/bot${BOT}/getUpdates`) return send(200, { ok: true, result: [{ update_id: 5, message: { chat: { id: 987654321, first_name: 'Manav', type: 'private' }, text: '/start' } }] });
    if (p.startsWith('/tg/')) return send(401, { ok: false, description: 'Unauthorized' });
    // n8n public API
    if (p.startsWith('/api/v1/')) {
      if (req.headers['x-n8n-api-key'] !== 'n8n_api_test') return send(401, { message: 'unauthorized' });
      if (p === '/api/v1/workflows' && req.method === 'GET') return send(200, { data: [] });
      if (p === '/api/v1/credentials' && req.method === 'GET') return send(200, { data: [{ id: 'g1', name: 'Google Sheets account', type: 'googleSheetsOAuth2Api' }] });
      if (p.startsWith('/api/v1/credentials/schema/')) return send(200, { properties: p.endsWith('telegramApi') ? { accessToken: {}, baseUrl: {} } : {} });
      if (p === '/api/v1/credentials' && req.method === 'POST') return send(200, { id: 'c' + nextId++, name: body.name });
      if (p.startsWith('/api/v1/credentials/') && req.method === 'DELETE') return send(200, {});
      if (p === '/api/v1/workflows' && req.method === 'POST') { const id = 'w' + nextId++; workflows[id] = body; return send(200, { id }); }
      const m = /^\/api\/v1\/workflows\/(\w+)(\/activate)?$/.exec(p);
      if (m && req.method === 'PUT') { if (!workflows[m[1]]) return send(404, {}); workflows[m[1]] = body; return send(200, { id: m[1] }); }
      if (m && m[2]) return send(200, { active: true });
    }
    // the router webhook (n8n) and LeadFinder
    if (p.startsWith('/webhook/lead-router-')) return send(200, { message: 'Workflow was started' });
    if (p === '/lf/api/history') return send(req.headers.authorization === 'Bearer lf_testtoken_123456' ? 200 : 401, []);
    if (p === '/lf/api/settings') return send(200, {});
    send(404, { message: 'mock: ' + p });
  });
});

let R: typeof import('../src/leadrouter.js');
let L: typeof import('../src/leadsync.js');
let db: typeof import('../src/db.js');

before(async () => {
  await new Promise<void>((r) => server.listen(PORT, r));
  db = await import('../src/db.js');
  L = await import('../src/leadsync.js');
  R = await import('../src/leadrouter.js');
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('needs LeadFinder, a bot token and a chat first', async () => {
  await assert.rejects(R.connectRouter({ baseUrl: BASE, apiKey: 'n8n_api_test', sheetUrl: 'https://docs.google.com/spreadsheets/d/abcdefghijklmnopqrstuvwx/edit' }), /Connect LeadFinder/);
  assert.equal(L.saveLfConfig({ url: `${BASE}/lf`, token: 'lf_testtoken_123456' }), '');
  await assert.rejects(R.connectRouter({ baseUrl: BASE, apiKey: 'n8n_api_test', sheetUrl: 'https://docs.google.com/spreadsheets/d/abcdefghijklmnopqrstuvwx/edit' }), /Telegram bot token/);
  await assert.rejects(R.findTelegramChat('nope'), /bot token/);
});

test('finds the Telegram chat after you message the bot', async () => {
  const r = await R.findTelegramChat(BOT);
  assert.deepEqual([r.found, r.chatId, r.chatName, r.bot], [true, '987654321', 'Manav', 'zeal_leads_bot']);
});

test('builds, publishes and tests the Lead Router; Instagram, WhatsApp and LeadFinder point at it', async () => {
  const r = await R.connectRouter({ baseUrl: BASE + '/home/workflows', apiKey: 'n8n_api_test', sheetUrl: 'https://docs.google.com/spreadsheets/d/abcdefghijklmnopqrstuvwx/edit' });
  assert.equal(r.published, true);
  assert.equal(r.tested, true);
  assert.equal(r.lfHooked, true);
  assert.equal(r.active, true);
  assert.match(r.webhookUrl!, new RegExp(`^${BASE}/webhook/lead-router-[0-9a-f]{16}$`));

  const wf = workflows[r.workflowId!];
  const names = wf.nodes.map((n: any) => n.name);
  for (const n of ['Lead comes in', 'Make it a lead', 'Email sent from Zealmail?', 'Mark Contacted in LeadFinder', 'One item per lead', 'Save in LeadFinder', 'Row + alert', 'All Leads sheet', 'Telegram alert']) assert.ok(names.includes(n), n);
  assert.equal(wf.nodes.find((x: any) => x.name === 'Mark Contacted in LeadFinder').parameters.url, `${BASE}/lf/api/leads/contacted`);
  // every connection points at a node that exists
  for (const [from, c] of Object.entries<any>(wf.connections)) {
    assert.ok(names.includes(from), from);
    for (const branch of c.main) for (const t of branch) assert.ok(names.includes(t.node), t.node);
  }
  // the "One item per lead" node splits LeadFinder's answer into one item per lead
  const split = new Function('$input', wf.nodes.find((x: any) => x.name === 'One item per lead').parameters.jsCode);
  const items = split({ all: () => [{ json: { app_url: 'https://lf', leads: [{ lead_id: 'a' }, { lead_id: 'b' }] } }] });
  assert.deepEqual(items.map((i: any) => [i.json.lead.lead_id, i.json.message]), [['a', 'Email sent'], ['b', 'Email sent']]);
  const node = (n: string) => wf.nodes.find((x: any) => x.name === n);
  assert.equal(node('Save in LeadFinder').parameters.url, `${BASE}/lf/api/leads/inbound`);
  assert.equal(node('Telegram alert').parameters.chatId, '987654321');
  assert.equal(node('All Leads sheet').parameters.columns.matchingColumns[0], 'Lead ID');
  assert.deepEqual(node('All Leads sheet').credentials.googleSheetsOAuth2Api, { id: 'g1', name: 'Google Sheets account' });
  // secrets live in n8n credentials, not in the workflow
  assert.ok(!JSON.stringify(wf).includes('lf_testtoken') && !JSON.stringify(wf).includes(BOT));
  const credPosts = calls.filter((c) => c.path === '/api/v1/credentials' && c.method === 'POST').map((c) => c.body);
  assert.deepEqual(credPosts.find((c) => c.type === 'httpHeaderAuth').data, { name: 'Authorization', value: 'Bearer lf_testtoken_123456' });
  assert.deepEqual(credPosts.find((c) => c.type === 'telegramApi').data, { accessToken: BOT, baseUrl: 'https://api.telegram.org' });

  assert.equal(db.getSetting('outhook_url'), r.webhookUrl);
  assert.equal(db.getSetting('wa_hook_url'), r.webhookUrl);
  assert.deepEqual(calls.find((c) => c.path === '/lf/api/settings')!.body, { leads_hook_url: r.webhookUrl });
  assert.deepEqual(calls.filter((c) => c.path.startsWith('/webhook/')).at(-1)!.body, { event: 'router.test' });

  // direct sending is off while the router runs
  const before = calls.length;
  L.pushLead({ channel: 'instagram', contact: '42', username: 'x.y', text: 'hi' });
  await new Promise((res) => setTimeout(res, 100));
  assert.equal(calls.filter((c, i) => i >= before && c.path === '/lf/api/leads/inbound').length, 0);
});

test('running it again updates the same workflow and replaces the credentials', async () => {
  const id = db.getSetting('router_workflow_id');
  const r = await R.connectRouter({});
  assert.equal(r.workflowId, id);
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.path.startsWith('/api/v1/credentials/')));
});

test('turning it off goes back to sending directly', async () => {
  R.disconnectRouter();
  assert.equal(db.getSetting('lf_mode'), 'direct');
  assert.equal(db.getSetting('outhook_url'), '');
  assert.equal(R.routerStatus().active, false);
});

test("the workflow's Code nodes: skip repeats, spot buying intent, shape the sheet row and the hot alert", () => {
  const store = {};
  const intake = new Function('$json', '$getWorkflowStaticData', R.intakeCode('https://insta.example.com'));
  const run = (body: unknown) => intake({ body }, () => store).json;
  const ig = (text: string) => ({ event: 'message.received', data: { text, contact: { igsid: '1789', username: 'salon.glow', name: 'Anjali' } } });
  assert.deepEqual([run(ig('hi')).save, run(ig('hello?')).save], [true, false]);
  const intent = run(ig('price kitna hai?'));
  assert.deepEqual([intent.save, intent.request.stage], [true, 'interested']);
  const wa = run({ event: 'whatsapp.message.received', data: { text: 'call 9876543210', contact: { wa_id: '919812345678', name: 'Ravi' } } });
  assert.deepEqual([wa.request.whatsapp, wa.request.phone, wa.request.chat_url], ['919812345678', '9876543210', 'https://insta.example.com/whatsapp/#inbox/919812345678']);
  assert.equal(run({ event: 'whatsapp.message.received', data: { text: 'STOP', contact: { wa_id: '919800000000' } } }).save, false);
  assert.equal(run({ event: 'reply.sent', data: {} }).save, false);
  assert.deepEqual([run({ event: 'router.test' }).hot, run({ event: 'lead.inbound', lead: { lead_id: 'x' } }).sheet], [true, true]);
  // Zealmail sent an email -> mark Contacted
  const zm = run({ type: 'message.outbound', data: { messageId: 'm1', to: '"Priya" <priya@glow.in>', cc: 'ops@x.com' } });
  assert.deepEqual([zm.contacted, zm.save, zm.request.to], [true, false, '"Priya" <priya@glow.in>, ops@x.com']);
  assert.equal(run({ type: 'message.inbound', data: { from: 'a@b.c' } }).contacted, false);

  const shape = new Function('$json', '$', '$now', R.shapeCode());
  const now = { setZone: () => ({ toFormat: () => '2026-12-13 23:10' }) };
  const out = shape({ became_hot: true, app_url: 'https://leads.example.com', lead: { lead_id: 'instagram:salon.glow', first_name: 'Anjali', last_name: '', email: 'a@glow.in', status: 'risky', score: 70, temp: 'hot', pipeline: 'interested', channels: [{ channel: 'instagram', handle: 'salon.glow', url: 'https://www.instagram.com/salon.glow/' }] } },
    () => ({ item: { json: { message: 'price? <b>' } } }), now).json;
  assert.deepEqual(Object.keys(out.row), R.SHEET_COLUMNS);
  assert.deepEqual([out.row.Handle, out.row.Temperature, out.row.Stage, out.hot], ['@salon.glow', 'Hot', 'Interested', true]);
  assert.match(out.alert_text, /Hot lead: Anjali/);
  assert.match(out.alert_text, /price\? &lt;b&gt;/);
  assert.deepEqual(shape({ save: false }, () => ({ item: { json: {} } }), now).json, { sheet: false, hot: false });
});

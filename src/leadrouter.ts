/**
 * One-click "Lead Router" in n8n: every Instagram DM / comment and WhatsApp message (from this app) and every lead
 * saved in LeadFinder (LinkedIn bookmark) goes through one n8n workflow that
 *   1. turns it into a lead (and skips repeats: once a week per person, unless they share an email / phone / buying intent),
 *   2. saves it in LeadFinder (which de-duplicates people and scores them),
 *   3. adds or updates its row in the "All Leads" tab of the Google Sheet,
 *   4. sends a Telegram alert when a lead turns Hot,
 *   5. moves a lead to Contacted when you email them from Zealmail (its message.outbound webhook).
 * Built through n8n's public API with the n8n address, API key, Google Sheet and Google credential the one-click
 * n8n setup already uses. Running it again updates the same workflow and credentials.
 */
import crypto from 'node:crypto';
import express from 'express';
import { config } from './config.js';
import { getSetting, log, redact, setSetting } from './db.js';
import { lfConfig } from './leadsync.js';
import { findSheetsCredential, n8n, n8nStatus, normBase, SetupError, SHEETS_CRED_TYPE, sheetId } from './n8nsetup.js';
import { saveHookConfig } from './outhook.js';
import { open, seal } from './vault.js';
import { saveHookUrl as saveWaHookUrl } from './whatsapp/hook.js';

export const ROUTER_NAME = 'Lead Router: Instagram + WhatsApp + LinkedIn → LeadFinder, Sheet, Telegram';
export const SHEET_TAB = 'All Leads';
export const SHEET_COLUMNS = ['Lead ID', 'Updated', 'Name', 'Channel', 'Handle', 'Email', 'Phone', 'Status', 'Score', 'Temperature', 'Stage', 'Last message', 'Profile', 'LeadFinder'];
const TELEGRAM_API = process.env.TELEGRAM_API ?? 'https://api.telegram.org';

// ---------------------------------------------------------------- Telegram
async function tg(token: string, method: string, body?: unknown): Promise<any> {
  let res: Response;
  try {
    res = await fetch(`${TELEGRAM_API}/bot${token}/${method}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new SetupError(`Could not reach Telegram: ${redact((e as Error).message)}`);
  }
  const j = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: any; description?: string };
  if (!j.ok) throw new SetupError(res.status === 401 || res.status === 404 ? 'Telegram did not accept the bot token. Copy it again from @BotFather.' : `Telegram: ${j.description ?? res.status}`);
  return j.result;
}

const validToken = (t: string) => /^\d{5,}:[\w-]{30,}$/.test(t);

/** After you send any message to your bot, this finds your chat. */
export async function findTelegramChat(rawToken: unknown) {
  const token = String(rawToken ?? '').trim() || open(getSetting('tg_token'));
  if (!validToken(token)) throw new SetupError('Paste the bot token from @BotFather (it looks like 123456789:AA…).');
  const bot = await tg(token, 'getMe');
  const updates = (await tg(token, 'getUpdates?limit=50&timeout=0')) as any[];
  const msg = [...updates].reverse().map((u) => u.message ?? u.channel_post ?? u.my_chat_member).find((m) => m?.chat?.id);
  setSetting('tg_token', seal(token));
  setSetting('tg_bot', String(bot.username ?? ''));
  if (!msg) return { found: false, bot: bot.username as string };
  const c = msg.chat;
  const name = c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || String(c.id);
  setSetting('tg_chat_id', String(c.id));
  setSetting('tg_chat_name', name);
  return { found: true, bot: bot.username as string, chatId: String(c.id), chatName: name };
}

// ---------------------------------------------------------------- the workflow
/** The n8n Code node that turns an incoming event into a lead (or skips it). Plain JS, run by n8n. */
export function intakeCode(appUrl: string): string {
  return `// Turns an event from Autopilot or LeadFinder into a lead, and skips repeats.
const APP = ${JSON.stringify(appUrl)};
const b = $json.body || {};
const ev = b.event || '';
const d = b.data || {};
const out = { save: false, contacted: false, sheet: false, hot: false, test: false };

if (ev === 'router.test') {
  return { json: Object.assign(out, { test: true, hot: true, alert_text: '\\u2705 <b>Lead Router connected</b>\\nHot leads from Instagram, WhatsApp and LinkedIn will arrive here.' }) };
}
// Zealmail sent an email: mark those people Contacted in LeadFinder.
if (b.type === 'message.outbound') {
  const to = [d.to, d.cc].filter(Boolean).join(', ');
  if (!to) return { json: out };
  return { json: Object.assign(out, { contacted: true, request: { to: to, message_id: d.messageId || '' } }) };
}
// Saved in LeadFinder itself (LinkedIn bookmark, email found): already stored there, just sheet + alert.
if (ev === 'lead.inbound' || ev === 'lead.updated') {
  return { json: Object.assign(out, { sheet: true, hot: !!b.became_hot, lead: b.lead, app_url: b.app_url, message: '' }) };
}

const EMAIL = /[\\w.+'-]+@[\\w-]+(?:\\.[\\w-]+)*\\.[a-z]{2,}/i;
// Buying words, English + Hinglish
const INTENT = /\\b(price|prices|pricing|cost|rate|rates|charges?|fees?|quote|quotation|buy|purchase|order|demo|interested|book|booking|kitna|kitne|kitni|daam|bhav|chahiye)\\b/i;
function phoneIn(t) {
  const raw = (t.replace(EMAIL, '').match(/(?:\\+?\\d[\\s-]?){10,14}\\d?/) || [''])[0];
  const digits = raw.replace(/\\D/g, '');
  const plus = raw.trim().startsWith('+');
  const ok = (plus && digits.length >= 10 && digits.length <= 15) || /^[6-9]\\d{9}$/.test(digits) || /^91[6-9]\\d{9}$/.test(digits);
  return ok ? (plus ? '+' : '') + digits : '';
}

let lead, key;
if (ev === 'message.received' || ev === 'comment.received') {
  const c = d.contact || {};
  const comment = ev === 'comment.received';
  if (!c.username && !/^\\d+$/.test(c.igsid || '')) return { json: out };
  lead = { channel: 'instagram', source: comment ? 'instagram-comment' : 'instagram', chat_url: APP + '/dm/#inbox' };
  if (c.username) lead.instagram = c.username;
  if (/^\\d+$/.test(c.igsid || '')) lead.instagram_id = c.igsid;
  if (c.name) lead.name = c.name;
  key = 'ig:' + (c.igsid || c.username);
} else if (ev === 'whatsapp.message.received') {
  const c = d.contact || {};
  if (!c.wa_id) return { json: out };
  lead = { channel: 'whatsapp', source: 'whatsapp', whatsapp: c.wa_id, chat_url: APP + '/whatsapp/#inbox/' + c.wa_id };
  if (c.name) lead.name = c.name;
  key = 'wa:' + c.wa_id;
} else {
  return { json: out }; // replies sent, failures, opt-outs: not leads
}

const text = String(d.text || '').replace(/\\s+/g, ' ').trim().slice(0, 1000);
if (/^(stop|unsubscribe|stop all|opt out|optout)$/i.test(text)) return { json: out };
const email = ((text.match(EMAIL) || [''])[0]).toLowerCase();
const phone = phoneIn(text);
const intent = INTENT.test(text);

// Once a week per person, unless they now share an email, a number or a buying word.
const store = $getWorkflowStaticData('global');
store.seen = store.seen || {};
const now = Date.now();
for (const k of Object.keys(store.seen)) if (now - store.seen[k].t > 30 * 864e5) delete store.seen[k];
const prev = store.seen[key];
const fresh = (email && email !== (prev && prev.email)) || (phone && phone !== (prev && prev.phone)) || (intent && !(prev && prev.intent));
if (prev && !fresh && now - prev.t < 7 * 864e5) return { json: out };
store.seen[key] = { t: now, email: email || (prev && prev.email) || '', phone: phone || (prev && prev.phone) || '', intent: intent || !!(prev && prev.intent) };

if (text) lead.text = text;
if (email) lead.email = email;
if (phone) lead.phone = phone;
lead.stage = email || phone || intent ? 'interested' : 'new';
return { json: Object.assign(out, { save: true, request: lead, message: text }) };
`;
}

/** The n8n Code node that turns LeadFinder's answer into a sheet row and a Telegram message. */
export function shapeCode(): string {
  return `// LeadFinder's answer -> one sheet row + the Telegram alert text.
if ($json.test) return { json: { sheet: false, hot: true, alert_text: $json.alert_text } };
const lead = $json.lead;
if (!lead) return { json: { sheet: false, hot: false } }; // skipped, or LeadFinder could not be reached (n8n shows the error)
let message = $json.message || '';
if (!message) { try { message = $('Make it a lead').item.json.message || ''; } catch (e) { /* came from LeadFinder */ } }
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ch = (lead.channels || [])[0] || null;
const NAMES = { instagram: 'Instagram', whatsapp: 'WhatsApp', linkedin: 'LinkedIn' };
const channel = ch ? NAMES[ch.channel] || ch.channel : (String(lead.source || '').startsWith('website') ? 'Website' : 'Email finder');
const handle = !ch ? '' : ch.channel === 'instagram' ? '@' + ch.handle : ch.channel === 'whatsapp' ? '+' + ch.handle : ch.handle;
const wa = (lead.channels || []).find((c) => c.channel === 'whatsapp');
const STATUS = { valid: 'Verified', risky: 'Unsure', not_found: 'Not found', invalid: 'Invalid', phone: 'Phone only', social: 'No email yet' };
const STAGE = { '': 'New', contacted: 'Contacted', interested: 'Interested', replied: 'Replied', closed: 'Closed' };
const name = [lead.first_name, lead.last_name].filter(Boolean).join(' ');
const app = $json.app_url || '';
const row = {
  'Lead ID': lead.lead_id,
  'Updated': $now.setZone('Asia/Kolkata').toFormat('yyyy-MM-dd HH:mm'),
  'Name': name,
  'Channel': channel,
  'Handle': handle,
  'Email': lead.email || '',
  'Phone': wa ? '+' + wa.handle : '',
  'Status': STATUS[lead.status] || lead.status || '',
  'Score': lead.score,
  'Temperature': lead.temp ? lead.temp.charAt(0).toUpperCase() + lead.temp.slice(1) : '',
  'Stage': STAGE[lead.pipeline || ''] || lead.pipeline,
  'Last message': message,
  'Profile': ch ? ch.url : '',
  'LeadFinder': app ? app + '/#/leads' : '',
};
const lines = [
  '\\ud83d\\udd25 <b>Hot lead: ' + esc(name || handle || lead.email) + '</b>',
  esc(channel) + (handle ? ' \\u00b7 ' + esc(handle) : '') + ' \\u00b7 score ' + lead.score + '/100',
];
if (lead.email) lines.push('\\u2709\\ufe0f ' + esc(lead.email));
if (message) lines.push('\\ud83d\\udcac \\u201c' + esc(message.slice(0, 300)) + '\\u201d');
const links = [];
if (ch && ch.url) links.push('<a href="' + esc(ch.url) + '">' + (ch.channel === 'whatsapp' ? 'Chat on WhatsApp' : 'Open ' + esc(channel)) + '</a>');
if (app) links.push('<a href="' + esc(app) + '/#/leads">Open in LeadFinder</a>');
if (links.length) lines.push(links.join(' \\u00b7 '));
return { json: { sheet: true, hot: !!$json.became_hot || !!$json.hot, row, alert_text: lines.join('\\n') } };
`;
}

export interface RouterParts {
  path: string;
  appUrl: string;
  lfUrl: string;
  sheetUrl: string;
  chatId: string;
  creds: { sheets: { id: string; name: string } | null; leadfinder: { id: string; name: string }; telegram: { id: string; name: string } };
}

export function buildRouterWorkflow(p: RouterParts) {
  const id = () => crypto.randomUUID();
  const ifNode = (name: string, expr: string, pos: [number, number]) => ({
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
        conditions: [{ id: 'c1', leftValue: `={{ ${expr} }}`, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
        combinator: 'and',
      },
      options: {},
    },
    id: id(), name, type: 'n8n-nodes-base.if', typeVersion: 2.2, position: pos,
  });
  const col = (c: string) => ({ id: c, displayName: c, required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true });
  const sticky = (content: string, pos: [number, number], w: number, h: number, color = 4) => ({
    parameters: { content, width: w, height: h, color }, id: id(), name: `Note ${pos.join(',')}`, type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: pos,
  });
  return {
    name: ROUTER_NAME,
    nodes: [
      sticky('## Lead Router\nInstagram DMs, comments and WhatsApp messages (from Autopilot) and LinkedIn leads (from LeadFinder) come in on one webhook.\nEach person is saved in **LeadFinder**, written to the **All Leads** sheet, and a **Telegram** alert goes out when a lead turns Hot.\nWhen you email someone from **Zealmail**, their lead moves to **Contacted**.', [-80, -340], 560, 220, 6),
      {
        parameters: { httpMethod: 'POST', path: p.path, options: {} },
        id: id(), name: 'Lead comes in', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 0], webhookId: id(),
      },
      {
        parameters: { mode: 'runOnceForEachItem', jsCode: intakeCode(p.appUrl) },
        id: id(), name: 'Make it a lead', type: 'n8n-nodes-base.code', typeVersion: 2, position: [220, 0],
      },
      ifNode('Email sent from Zealmail?', '$json.contacted', [440, 0]),
      {
        parameters: {
          method: 'POST', url: `${p.lfUrl}/api/leads/contacted`,
          authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
          sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json.request) }}',
          options: { timeout: 15000 },
        },
        id: id(), name: 'Mark Contacted in LeadFinder', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [680, -300],
        retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, onError: 'continueRegularOutput',
        credentials: { httpHeaderAuth: p.creds.leadfinder },
      },
      {
        parameters: { jsCode: "// One item per lead that was emailed, so each sheet row is updated.\nreturn $input.all().flatMap((i) => (i.json.leads || []).map((lead) => ({ json: { lead, app_url: i.json.app_url, became_hot: false, message: 'Email sent' } })));" },
        id: id(), name: 'One item per lead', type: 'n8n-nodes-base.code', typeVersion: 2, position: [920, -300],
      },
      ifNode('New for LeadFinder?', '$json.save', [680, 100]),
      {
        parameters: {
          method: 'POST', url: `${p.lfUrl}/api/leads/inbound`,
          authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
          sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json.request) }}',
          options: { timeout: 15000 },
        },
        id: id(), name: 'Save in LeadFinder', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [920, 0],
        retryOnFail: true, maxTries: 3, waitBetweenTries: 5000, onError: 'continueRegularOutput',
        credentials: { httpHeaderAuth: p.creds.leadfinder },
      },
      {
        parameters: { mode: 'runOnceForEachItem', jsCode: shapeCode() },
        id: id(), name: 'Row + alert', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1160, 0],
      },
      ifNode('Add to sheet?', '$json.sheet', [1380, -100]),
      {
        parameters: {
          operation: 'appendOrUpdate',
          documentId: { __rl: true, value: p.sheetUrl, mode: 'url' },
          sheetName: { __rl: true, value: SHEET_TAB, mode: 'name' },
          columns: {
            mappingMode: 'defineBelow',
            value: Object.fromEntries(SHEET_COLUMNS.map((c) => [c, `={{ $json.row[${JSON.stringify(c)}] }}`])),
            matchingColumns: ['Lead ID'],
            schema: SHEET_COLUMNS.map(col),
          },
          options: {},
        },
        id: id(), name: 'All Leads sheet', type: 'n8n-nodes-base.googleSheets', typeVersion: 4.5, position: [1620, -120],
        onError: 'continueRegularOutput',
        ...(p.creds.sheets ? { credentials: { [SHEETS_CRED_TYPE]: p.creds.sheets } } : {}),
      },
      ifNode('Hot lead?', '$json.hot', [1380, 120]),
      {
        parameters: {
          chatId: p.chatId, text: '={{ $json.alert_text }}',
          additionalFields: { appendAttribution: false, parse_mode: 'HTML', disable_web_page_preview: true },
        },
        id: id(), name: 'Telegram alert', type: 'n8n-nodes-base.telegram', typeVersion: 1.2, position: [1620, 100], webhookId: id(),
        credentials: { telegramApi: p.creds.telegram },
      },
    ],
    connections: {
      'Lead comes in': { main: [[{ node: 'Make it a lead', type: 'main', index: 0 }]] },
      'Make it a lead': { main: [[{ node: 'Email sent from Zealmail?', type: 'main', index: 0 }]] },
      'Email sent from Zealmail?': { main: [[{ node: 'Mark Contacted in LeadFinder', type: 'main', index: 0 }], [{ node: 'New for LeadFinder?', type: 'main', index: 0 }]] },
      'Mark Contacted in LeadFinder': { main: [[{ node: 'One item per lead', type: 'main', index: 0 }]] },
      'One item per lead': { main: [[{ node: 'Row + alert', type: 'main', index: 0 }]] },
      'New for LeadFinder?': { main: [[{ node: 'Save in LeadFinder', type: 'main', index: 0 }], [{ node: 'Row + alert', type: 'main', index: 0 }]] },
      'Save in LeadFinder': { main: [[{ node: 'Row + alert', type: 'main', index: 0 }]] },
      'Row + alert': { main: [[{ node: 'Add to sheet?', type: 'main', index: 0 }, { node: 'Hot lead?', type: 'main', index: 0 }]] },
      'Add to sheet?': { main: [[{ node: 'All Leads sheet', type: 'main', index: 0 }], []] },
      'Hot lead?': { main: [[{ node: 'Telegram alert', type: 'main', index: 0 }], []] },
    },
    settings: { executionOrder: 'v1', saveDataSuccessExecution: 'all' },
  };
}

// ---------------------------------------------------------------- setup
/** Creates (or replaces) an n8n credential, so secrets live encrypted in n8n and not in the workflow. */
async function upsertCredential(base: string, key: string, settingKey: string, name: string, type: string, data: Record<string, unknown>) {
  const old = getSetting(settingKey);
  if (old) await n8n(base, key, 'DELETE', `/credentials/${encodeURIComponent(old)}`).catch(() => undefined);
  // Newer n8n versions add optional fields (e.g. Telegram's baseUrl): fill them when the schema asks for them.
  try {
    const schema = await n8n(base, key, 'GET', `/credentials/schema/${type}`);
    if (type === 'telegramApi' && schema?.properties?.baseUrl && !('baseUrl' in data)) data.baseUrl = 'https://api.telegram.org';
  } catch { /* older n8n: no schema endpoint */ }
  const created = await n8n(base, key, 'POST', '/credentials', { name, type, data });
  const id = String(created?.id ?? '');
  if (!id) throw new SetupError(`n8n did not return the id of the "${name}" credential`);
  setSetting(settingKey, id);
  return { id, name };
}

export function routerStatus() {
  const n = n8nStatus();
  const lf = lfConfig();
  const id = getSetting('router_workflow_id');
  const path = getSetting('router_path');
  return {
    n8nBase: n.baseUrl, hasN8nKey: n.hasApiKey, sheetUrl: n.sheetUrl, googleCredential: n.credential,
    leadfinder: !!(lf.url && lf.token),
    telegram: { hasToken: !!getSetting('tg_token'), bot: getSetting('tg_bot') || null, chatId: getSetting('tg_chat_id') || null, chatName: getSetting('tg_chat_name') || null },
    workflowId: id || null,
    workflowUrl: n.baseUrl && id ? `${n.baseUrl}/workflow/${id}` : null,
    webhookUrl: n.baseUrl && path ? `${n.baseUrl}/webhook/${path}` : null,
    active: getSetting('lf_mode') === 'n8n',
    sheetTab: SHEET_TAB, columns: SHEET_COLUMNS,
  };
}

export interface RouterInput { baseUrl?: unknown; apiKey?: unknown; sheetUrl?: unknown; telegramToken?: unknown; chatId?: unknown }

export async function connectRouter(input: RouterInput) {
  // n8n: the address / key / sheet shared with the other one-click setups.
  const base = normBase(String(input.baseUrl || getSetting('n8n_base_url')));
  const key = String(input.apiKey ?? '').trim() || open(getSetting('n8n_api_key'));
  if (!key) throw new SetupError('Paste an n8n API key (n8n → Settings → n8n API → Create an API key).');
  const sheetUrl = String(input.sheetUrl || getSetting('n8n_sheet_url')).trim();
  sheetId(sheetUrl);
  const lf = lfConfig();
  if (!lf.url || !lf.token) throw new SetupError('Connect LeadFinder above first (address + key).');
  const tgToken = String(input.telegramToken ?? '').trim() || open(getSetting('tg_token'));
  if (!validToken(tgToken)) throw new SetupError('Paste your Telegram bot token from @BotFather.');
  const chatId = String(input.chatId ?? '').trim() || getSetting('tg_chat_id');
  if (!/^-?\d{3,}$/.test(chatId)) throw new SetupError('Send any message to your bot in Telegram, then press "Find my chat".');
  await tg(tgToken, 'getMe');

  await n8n(base, key, 'GET', '/workflows?limit=1');
  setSetting('n8n_base_url', base);
  setSetting('n8n_api_key', seal(key));
  setSetting('n8n_sheet_url', sheetUrl);
  setSetting('tg_token', seal(tgToken));
  setSetting('tg_chat_id', chatId);

  const sheets = await findSheetsCredential(base, key);
  setSetting('n8n_sheets_credential', JSON.stringify(sheets));
  const creds = {
    sheets,
    leadfinder: await upsertCredential(base, key, 'router_lf_cred', 'LeadFinder key (Autopilot)', 'httpHeaderAuth', { name: 'Authorization', value: `Bearer ${lf.token}` }),
    telegram: await upsertCredential(base, key, 'router_tg_cred', 'Lead alerts bot (Autopilot)', 'telegramApi', { accessToken: tgToken }),
  };

  const path = getSetting('router_path') || `lead-router-${crypto.randomBytes(8).toString('hex')}`;
  const body = buildRouterWorkflow({ path, appUrl: config.baseUrl, lfUrl: lf.url, sheetUrl, chatId, creds });
  let id = getSetting('router_workflow_id');
  if (id) {
    try {
      await n8n(base, key, 'PUT', `/workflows/${encodeURIComponent(id)}`, body);
    } catch (e) {
      if ((e as { status?: number }).status !== 404) throw e;
      id = '';
    }
  }
  if (!id) {
    const created = await n8n(base, key, 'POST', '/workflows', body);
    id = String(created?.id ?? '');
    if (!id) throw new SetupError('n8n did not return the new workflow id');
  }
  setSetting('router_workflow_id', id);
  setSetting('router_path', path);
  try {
    await n8n(base, key, 'POST', `/workflows/${encodeURIComponent(id)}/activate`);
  } catch (e) {
    throw new SetupError(`The workflow was saved but n8n would not publish it: ${(e as Error).message}. Open it in n8n to see what is missing.`);
  }
  const hookUrl = `${base}/webhook/${path}`;

  // Instagram + WhatsApp events go to the router; LeadFinder tells it about LinkedIn saves.
  const e1 = saveHookConfig({ url: hookUrl });
  const e2 = saveWaHookUrl(hookUrl);
  if (e1 || e2) throw new SetupError(e1 || e2);
  setSetting('lf_mode', 'n8n');
  let lfHooked = true;
  try {
    const r = await fetch(`${lf.url}/api/settings`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lf.token}` },
      body: JSON.stringify({ leads_hook_url: hookUrl }), signal: AbortSignal.timeout(15_000),
    });
    lfHooked = r.ok;
  } catch { lfHooked = false; }

  // Prove the whole path: Autopilot -> n8n -> Telegram.
  let tested = false, testError: string | null = null;
  try {
    const r = await fetch(hookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event: 'router.test' }), signal: AbortSignal.timeout(20_000) });
    tested = r.ok;
    if (!r.ok) testError = `n8n answered HTTP ${r.status}`;
  } catch (e) { testError = redact((e as Error).message); }

  log('info', `Lead Router built in n8n (workflow ${id}); test ${tested ? 'sent' : `failed: ${testError}`}${lfHooked ? '' : '; LeadFinder could not be told the router address'}`);
  return { ...routerStatus(), published: true, tested, testError, lfHooked, needsGoogle: !sheets };
}

/** Back to sending straight from this app (no n8n). */
export function disconnectRouter(): void {
  saveHookConfig({ url: '' });
  saveWaHookUrl('');
  setSetting('lf_mode', 'direct');
  const lf = lfConfig();
  if (lf.url && lf.token) {
    void fetch(`${lf.url}/api/settings`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lf.token}` },
      body: JSON.stringify({ leads_hook_url: '' }), signal: AbortSignal.timeout(15_000),
    }).catch(() => undefined);
  }
  log('info', 'Lead Router turned off: leads go straight to LeadFinder again (the workflow in n8n was left as it is)');
}

export const routerRouter = express.Router();
const wrap = (fn: (req: express.Request) => Promise<unknown> | unknown) => async (req: express.Request, res: express.Response) => {
  try {
    res.json(await fn(req));
  } catch (e) {
    const known = e instanceof SetupError;
    if (!known) log('error', `Lead Router setup: ${redact((e as Error).message)}`);
    res.status(known ? 400 : 500).json({ error: known ? (e as Error).message : 'Something went wrong. See Activity for details.' });
  }
};
routerRouter.get('/', wrap(() => routerStatus()));
routerRouter.post('/', wrap((req) => connectRouter(req.body ?? {})));
routerRouter.post('/find-chat', wrap((req) => findTelegramChat(req.body?.token)));
routerRouter.delete('/', wrap(() => { disconnectRouter(); return routerStatus(); }));

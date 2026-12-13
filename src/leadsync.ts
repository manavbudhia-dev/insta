/**
 * LeadFinder connector: everyone who messages you on Instagram (DM, comment, story reply) or WhatsApp becomes a lead
 * in your LeadFinder app (leads.zealcoder.in). Each new person is sent once; they are sent again when they share an
 * email or phone number in a chat, or come back after a week. Sending runs in the background, one at a time, with
 * retries, and never slows down or breaks automatic replies.
 */
import express from 'express';
import { config } from './config.js';
import { db, firstTime, getSetting, log, redact, setSetting } from './db.js';
import { open, seal } from './vault.js';

db.exec(`
CREATE TABLE IF NOT EXISTS lf_sync (
  channel TEXT NOT NULL,              -- instagram | whatsapp
  contact TEXT NOT NULL,              -- igsid / user:<name>, or WhatsApp number
  sent_at INTEGER NOT NULL,
  email TEXT,
  phone TEXT,
  PRIMARY KEY (channel, contact)
);
`);

export const LF_CHANNELS = ['instagram', 'whatsapp'] as const;
export type LfChannel = (typeof LF_CHANNELS)[number];
const RESEND_AFTER_MS = 7 * 864e5;
const RETRY_DELAYS_MS = (process.env.LEADFINDER_RETRY_MS ?? '5000,30000').split(',').map(Number).filter((n) => n >= 0);
const TIMEOUT_MS = 15_000;
const EMAIL_RE = /[\w.+'-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/i;
// A phone number typed in a chat: 10+ digits, optional +, spaces or dashes in between.
const PHONE_RE = /(?:\+?\d[\s-]?){10,14}\d?/;

export interface LfConfig { url: string; token: string; channels: LfChannel[] }

export function lfConfig(): LfConfig {
  const saved = getSetting('lf_channels', LF_CHANNELS.join(','));
  return {
    url: (process.env.LEADFINDER_URL || getSetting('lf_url')).replace(/\/+$/, ''),
    token: process.env.LEADFINDER_TOKEN || open(getSetting('lf_token')),
    channels: saved.split(',').filter((c): c is LfChannel => (LF_CHANNELS as readonly string[]).includes(c)),
  };
}

export function leadFinderActive(channel?: LfChannel): boolean {
  const c = lfConfig();
  return !!(c.url && c.token && (!channel || c.channels.includes(channel)));
}

/** Validates and saves. An empty URL turns it off. An empty token keeps the saved one. Returns an error or ''. */
export function saveLfConfig(input: { url?: unknown; token?: unknown; channels?: unknown }): string {
  const url = String(input.url ?? '').trim().replace(/\/+$/, '').replace(/\/#.*$/, '');
  if (url) {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return 'Enter the full LeadFinder address, for example https://leads.zealcoder.in';
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'The address must start with https://';
    if (u.username || u.password) return 'Put the key in the Key box, not in the address';
  }
  const token = String(input.token ?? '').trim();
  if (token && !/^lf_[\w-]{10,}$/.test(token)) return 'That does not look like a LeadFinder key (it starts with lf_)';
  if (input.channels !== undefined) {
    if (!Array.isArray(input.channels)) return 'channels must be a list';
    setSetting('lf_channels', input.channels.map(String).filter((c) => (LF_CHANNELS as readonly string[]).includes(c)).join(','));
  }
  setSetting('lf_url', url ? new URL(url).origin + new URL(url).pathname.replace(/\/+$/, '') : '');
  if (token) setSetting('lf_token', seal(token));
  if (!url) setSetting('lf_token', '');
  return '';
}

function remember(ok: boolean, info: string): void {
  setSetting('lf_last', JSON.stringify({ at: Date.now(), ok, info }));
  if (ok) setSetting('lf_sent', Number(getSetting('lf_sent', '0')) + 1);
}

async function post(cfg: LfConfig, body: Record<string, unknown>): Promise<{ ok: boolean; status: number; error?: string; created?: boolean }> {
  try {
    const res = await fetch(`${cfg.url}/api/leads/inbound`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.token}`, 'User-Agent': 'Autopilot-LeadFinder/1' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const j = (await res.json().catch(() => ({}))) as { error?: string; created?: boolean };
    if (res.ok) return { ok: true, status: res.status, created: !!j.created };
    const error = res.status === 401 ? 'LeadFinder did not accept the key (create a new one in LeadFinder → Automation)' : j.error || `answered HTTP ${res.status}`;
    return { ok: false, status: res.status, error };
  } catch (e) {
    return { ok: false, status: 0, error: redact((e as Error).message || 'network error') };
  }
}

// One delivery at a time, so a burst of DMs (or a backfill) never floods LeadFinder.
let chain: Promise<void> = Promise.resolve();
let pending = 0;
export const leadFinderPending = () => pending;

function deliver(body: Record<string, unknown>): void {
  pending++;
  chain = chain.then(async () => {
    try {
      const cfg = lfConfig();
      if (!cfg.url || !cfg.token) return;
      for (let attempt = 0; ; attempt++) {
        const r = await post(cfg, body);
        const permanent = r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429;
        if (r.ok || permanent || attempt >= RETRY_DELAYS_MS.length) {
          remember(r.ok, r.ok ? (r.created ? 'new lead' : 'lead updated') : r.error ?? 'failed');
          if (!r.ok && firstTime(`lf-fail:${Math.floor(Date.now() / 3600_000)}`)) log('warn', `LeadFinder: could not send a lead (${r.error}).`);
          return;
        }
        await new Promise((res) => setTimeout(res, RETRY_DELAYS_MS[attempt]));
      }
    } finally {
      pending--;
    }
  });
}

export interface LeadInput {
  channel: LfChannel;
  contact: string;            // igsid (or user:<name>) / WhatsApp number
  name?: string | null;
  username?: string | null;   // Instagram
  text?: string | null;
  kind?: string;              // dm | comment | story_reply | story_mention | message
  force?: boolean;            // backfill / test: send even if sent recently
}

/** Builds what LeadFinder expects. Exported for tests. */
export function leadBody(l: LeadInput, found: { email: string; phone: string }): Record<string, unknown> {
  const text = String(l.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000);
  const shared = !!(found.email || found.phone);
  const body: Record<string, unknown> = {
    channel: l.channel,
    source: l.channel === 'instagram' ? (l.kind === 'comment' ? 'instagram-comment' : 'instagram') : 'whatsapp',
    name: (l.name ?? '').trim() || undefined,
    text: text || undefined,
    // Someone who shared their email or number is a warm lead; everyone else starts as New.
    stage: shared ? 'interested' : 'new',
    email: found.email || undefined,
    phone: found.phone || undefined,
  };
  if (l.channel === 'instagram') {
    if (l.username) body.instagram = l.username;
    if (/^\d+$/.test(l.contact)) body.instagram_id = l.contact;
    body.chat_url = `${config.baseUrl}/dm/#inbox`;
  } else {
    body.whatsapp = l.contact;
    body.chat_url = `${config.baseUrl}/whatsapp/#inbox/${l.contact}`;
  }
  return body;
}

export function findContactDetails(text: string | null | undefined): { email: string; phone: string } {
  const t = String(text ?? '');
  const email = (t.match(EMAIL_RE)?.[0] ?? '').toLowerCase();
  const raw = t.replace(EMAIL_RE, '').match(PHONE_RE)?.[0] ?? '';
  const digits = raw.replace(/\D/g, '');
  // Only clear phone numbers: +country code, an Indian mobile (10 digits from 6-9), or 91 + mobile. Not dates or order ids.
  const plus = raw.trim().startsWith('+');
  const ok = (plus && digits.length >= 10 && digits.length <= 15) || /^[6-9]\d{9}$/.test(digits) || /^91[6-9]\d{9}$/.test(digits);
  const phone = ok ? (plus ? '+' : '') + digits : '';
  return { email, phone };
}

/** Called for every incoming message or comment. Cheap when there is nothing to send. Never throws. */
export function pushLead(l: LeadInput): void {
  try {
    if (!leadFinderActive(l.channel)) return;
    if (getSetting('lf_mode') === 'n8n') return; // the n8n Lead Router handles it (see leadrouter.ts)
    if (l.channel === 'instagram' && !l.username && !/^\d+$/.test(l.contact)) return; // nothing to recognise them by
    const found = findContactDetails(l.text);
    const prev = db.prepare('SELECT * FROM lf_sync WHERE channel = ? AND contact = ?').get(l.channel, l.contact) as
      | { sent_at: number; email: string | null; phone: string | null } | undefined;
    const fresh = (found.email && found.email !== prev?.email) || (found.phone && found.phone !== prev?.phone);
    if (prev && !fresh && !l.force && Date.now() - prev.sent_at < RESEND_AFTER_MS) return;
    // Remember right away, so two quick messages from a new person send one lead, not two.
    db.prepare(`INSERT INTO lf_sync (channel, contact, sent_at, email, phone) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(channel, contact) DO UPDATE SET sent_at = excluded.sent_at,
        email = COALESCE(excluded.email, lf_sync.email), phone = COALESCE(excluded.phone, lf_sync.phone)`)
      .run(l.channel, l.contact, Date.now(), found.email || null, found.phone || null);
    deliver(leadBody(l, found));
  } catch (e) {
    log('warn', `LeadFinder: ${redact((e as Error).message)}`);
  }
}

/** Sends everyone who wrote in the last `days` days (each person once). Returns how many were queued. */
export function backfill(days = 90): number {
  const since = Date.now() - days * 864e5;
  const cfg = lfConfig();
  let n = 0;
  if (cfg.channels.includes('instagram')) {
    const rows = db.prepare(`SELECT c.igsid, c.username, c.name,
        (SELECT text FROM messages m WHERE m.igsid = c.igsid AND m.direction = 'in' ORDER BY m.created_at DESC LIMIT 1) AS text,
        (SELECT kind FROM messages m WHERE m.igsid = c.igsid AND m.direction = 'in' ORDER BY m.created_at DESC LIMIT 1) AS kind
      FROM contacts c WHERE c.last_inbound_at > ? OR c.first_seen > ?`).all(since, since) as any[];
    for (const r of rows) {
      if (!r.username && !/^\d+$/.test(r.igsid)) continue;
      pushLead({ channel: 'instagram', contact: r.igsid, username: r.username, name: r.name, text: r.text, kind: r.kind, force: true });
      n++;
    }
  }
  if (cfg.channels.includes('whatsapp')) {
    const hasWa = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'wa_contacts'").get();
    const rows = hasWa ? (db.prepare(`SELECT c.wa_id, c.name,
        (SELECT text FROM wa_messages m WHERE m.wa_id = c.wa_id AND m.direction = 'in' ORDER BY m.created_at DESC LIMIT 1) AS text
      FROM wa_contacts c WHERE c.opted_out = 0 AND (c.last_inbound_at > ? OR c.first_seen > ?)`).all(since, since) as any[]) : [];
    for (const r of rows) {
      pushLead({ channel: 'whatsapp', contact: r.wa_id, name: r.name, text: r.text, kind: 'message', force: true });
      n++;
    }
  }
  if (n) log('info', `LeadFinder: sending ${n} existing contact${n === 1 ? '' : 's'}`);
  return n;
}

function view() {
  const c = lfConfig();
  let last = null;
  try { last = JSON.parse(getSetting('lf_last') || 'null'); } catch { /* ignore */ }
  return {
    url: c.url, hasToken: !!c.token, channels: c.channels, fromEnv: !!(process.env.LEADFINDER_URL && process.env.LEADFINDER_TOKEN),
    connected: !!(c.url && c.token), mode: getSetting('lf_mode') === 'n8n' ? 'n8n' : 'direct', sent: Number(getSetting('lf_sent', '0')), pending, last,
    people: (db.prepare('SELECT COUNT(*) AS n FROM lf_sync').get() as { n: number }).n,
  };
}

/** Checks the address and key without creating a lead. */
async function check(): Promise<{ ok: boolean; error?: string }> {
  const c = lfConfig();
  if (!c.url || !c.token) return { ok: false, error: 'Add the LeadFinder address and key first' };
  try {
    const res = await fetch(`${c.url}/api/history?limit=1`, { headers: { Authorization: `Bearer ${c.token}` }, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) return { ok: true };
    if (res.status === 401) return { ok: false, error: 'LeadFinder did not accept the key. Create a new one in LeadFinder → Automation.' };
    if (res.status === 404) return { ok: false, error: 'No LeadFinder at that address. Check it (for example https://leads.zealcoder.in).' };
    return { ok: false, error: `LeadFinder answered HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, error: `Could not reach LeadFinder: ${redact((e as Error).message)}` };
  }
}

export const leadFinderRouter = express.Router();
leadFinderRouter.get('/', (_req, res) => void res.json(view()));
leadFinderRouter.put('/', async (req, res) => {
  const err = saveLfConfig(req.body ?? {});
  if (err) return void res.status(400).json({ error: err });
  const v = view();
  if (!v.connected) {
    log('info', 'LeadFinder connection turned off');
    return void res.json(v);
  }
  const r = await check();
  if (!r.ok) return void res.status(400).json({ error: r.error, ...v });
  log('info', 'LeadFinder connected: new Instagram and WhatsApp contacts will be sent as leads');
  res.json({ ...v, checked: true });
});
leadFinderRouter.post('/check', async (_req, res) => void res.json(await check()));
leadFinderRouter.post('/backfill', (req, res) => {
  if (!leadFinderActive()) return void res.status(400).json({ error: 'Connect LeadFinder first' });
  const days = Math.max(1, Math.min(365, Number(req.body?.days) || 90));
  res.json({ queued: backfill(days) });
});

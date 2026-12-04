/**
 * AI assistant for WhatsApp: answers messages that no keyword rule covers, using only what the owner has taught it
 * (a business description plus question → answer pairs), and learns new pairs from the owner's own replies.
 *
 * - A customer writes something no keyword rule matches. Claude reads the business info, the most relevant learned
 *   answers and the recent chat, and either answers (when the knowledge covers it) or says it is not sure.
 * - Not sure: the catch-all rule (if any) goes out as before, and the question lands in "Unanswered" for the owner.
 * - The owner replies by hand in the Inbox (or answers from "Unanswered"): that question → answer pair is saved, so
 *   the next customer who asks something similar gets a proper answer without waiting.
 * The bot never learns from its own answers, only from the owner's, so it cannot drift on its own.
 */
import Anthropic from '@anthropic-ai/sdk';
import { db, getSetting, redact, setSetting } from '../db.js';
import { apiKey as linkedinKey } from '../linkedin/autogen.js';
import { open, seal } from '../vault.js';
import { waLog } from './store.js';

export const DEFAULT_AI_MODEL = 'claude-haiku-5-5';

db.exec(`
CREATE TABLE IF NOT EXISTS wa_knowledge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual',   -- manual (typed in the AI tab) | learned (from a reply in the Inbox)
  enabled INTEGER NOT NULL DEFAULT 1,
  uses INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS wa_ai_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wa_id TEXT NOT NULL,
  question TEXT NOT NULL,
  reply TEXT,
  confident INTEGER NOT NULL,
  taught INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wa_ai_log ON wa_ai_log(confident, taught, created_at);
`);

// ---------- settings ----------

export function aiKey(): { key: string; source: 'own' | 'env' | 'linkedin' | null } {
  const own = open(getSetting('wa_ai_key'));
  if (own) return { key: own, source: 'own' };
  if (process.env.ANTHROPIC_API_KEY) return { key: process.env.ANTHROPIC_API_KEY, source: 'env' };
  let li = '';
  try { li = linkedinKey(); } catch { /* LinkedIn module not ready */ }
  return li ? { key: li, source: 'linkedin' } : { key: '', source: null };
}
export const aiEnabled = () => getSetting('wa_ai_enabled') === '1' && !!aiKey().key;
export const aiModel = () => getSetting('wa_ai_model') || DEFAULT_AI_MODEL;

export function aiSettings() {
  const k = aiKey();
  return {
    enabled: getSetting('wa_ai_enabled') === '1',
    learn: getSetting('wa_ai_learn', '1') === '1',
    business: getSetting('wa_ai_business'),
    model: aiModel(),
    keySet: !!k.key,
    keySource: k.source,
    knowledge: (db.prepare('SELECT COUNT(*) AS n FROM wa_knowledge WHERE enabled = 1').get() as { n: number }).n,
    answered7d: (db.prepare('SELECT COUNT(*) AS n FROM wa_ai_log WHERE confident = 1 AND created_at > ?').get(Date.now() - 7 * 86400_000) as { n: number }).n,
  };
}

export function saveAiSettings(b: any): string {
  if (b.key !== undefined) {
    const key = String(b.key ?? '').trim();
    if (key && !/^sk-ant-[\w-]{20,}$/.test(key)) return 'That does not look like an Anthropic API key (it starts with sk-ant-)';
    setSetting('wa_ai_key', key ? seal(key) : '');
  }
  if (b.business !== undefined) setSetting('wa_ai_business', String(b.business ?? '').trim().slice(0, 8000));
  if (b.learn !== undefined) setSetting('wa_ai_learn', b.learn ? '1' : '0');
  if (b.model !== undefined) {
    const m = String(b.model ?? '').trim();
    if (m && !/^claude-[\w.-]{3,60}$/.test(m)) return 'Model must be a Claude model id, e.g. claude-haiku-5-5';
    setSetting('wa_ai_model', m);
  }
  if (b.enabled !== undefined) {
    if (b.enabled && !aiKey().key) return 'Add an Anthropic API key first';
    setSetting('wa_ai_enabled', b.enabled ? '1' : '0');
  }
  return '';
}

// ---------- knowledge ----------

const TOKEN = /[\p{L}\p{N}]+/gu;
const STOP = new Set(['the', 'a', 'an', 'is', 'are', 'do', 'you', 'your', 'i', 'me', 'my', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'it', 'can', 'what', 'how', 'hai', 'ka', 'ki', 'ke', 'kya', 'h', 'ho', 'se', 'me', 'please', 'pls', 'hi', 'hello']);
export function tokens(s: string): Set<string> {
  return new Set((String(s).toLowerCase().normalize('NFKC').match(TOKEN) ?? []).filter((t) => !STOP.has(t) && t.length > 1));
}
export function similarity(a: string, b: string): number {
  const x = tokens(a), y = tokens(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  return both / (x.size + y.size - both);
}

export interface Knowledge { id: number; question: string; answer: string; source: string; enabled: number; uses: number; created_at: number; updated_at: number }

export const listKnowledge = () => db.prepare('SELECT * FROM wa_knowledge ORDER BY updated_at DESC').all() as Knowledge[];

/** Saves a pair, or updates the answer of a near-identical question instead of adding a duplicate. */
export function addKnowledge(question: string, answer: string, source: 'manual' | 'learned'): Knowledge | { error: string } {
  const q = String(question ?? '').trim().slice(0, 500);
  const a = String(answer ?? '').trim().slice(0, 2000);
  if (!q) return { error: 'Write the question customers ask' };
  if (!a) return { error: 'Write the answer' };
  const now = Date.now();
  const same = listKnowledge().find((k) => similarity(k.question, q) >= 0.75);
  if (same) {
    db.prepare('UPDATE wa_knowledge SET answer = ?, updated_at = ?, enabled = 1 WHERE id = ?').run(a, now, same.id);
    return db.prepare('SELECT * FROM wa_knowledge WHERE id = ?').get(same.id) as Knowledge;
  }
  const r = db.prepare('INSERT INTO wa_knowledge (question, answer, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(q, a, source, now, now);
  return db.prepare('SELECT * FROM wa_knowledge WHERE id = ?').get(r.lastInsertRowid) as Knowledge;
}

/** The learned answers most related to what the customer is asking (plus the newest ones, so short chats still work). */
function relevantKnowledge(text: string, limit = 25): Knowledge[] {
  const all = (db.prepare('SELECT * FROM wa_knowledge WHERE enabled = 1 ORDER BY updated_at DESC LIMIT 500').all() as Knowledge[]);
  if (all.length <= limit) return all;
  const scored = all.map((k) => ({ k, s: similarity(k.question + ' ' + k.answer, text) })).sort((a, b) => b.s - a.s);
  const pick = new Map<number, Knowledge>();
  for (const { k, s } of scored) if (s > 0 && pick.size < limit - 5) pick.set(k.id, k);
  for (const k of all) if (pick.size < limit && !pick.has(k.id)) pick.set(k.id, k);
  return [...pick.values()];
}

// ---------- learning from the owner's replies ----------

/**
 * The owner just replied by hand. The customer messages since the owner's previous reply (that no keyword rule
 * answered) are the question; the owner's reply is the answer.
 */
export function learnFromReply(waId: string, reply: string, isRuleMatch: (text: string) => boolean): Knowledge | null {
  if (getSetting('wa_ai_learn', '1') !== '1') return null;
  const answer = String(reply ?? '').trim();
  if (answer.length < 2) return null;
  const now = Date.now();
  const prev = db.prepare("SELECT MAX(created_at) AS t FROM wa_outbox WHERE wa_id = ? AND source = 'manual' AND created_at < ?").get(waId, now - 1000) as { t: number | null };
  const since = Math.max(prev?.t ?? 0, now - 24 * 3600_000);
  const asked = (db.prepare("SELECT text FROM wa_messages WHERE wa_id = ? AND direction = 'in' AND created_at > ? AND text IS NOT NULL AND text != '' ORDER BY created_at DESC LIMIT 5").all(waId, since) as { text: string }[])
    .map((r) => r.text.trim())
    .filter((t) => t.length >= 2 && !isRuleMatch(t))
    .slice(0, 3)
    .reverse();
  if (!asked.length) return null;
  const k = addKnowledge(asked.join(' / '), answer, 'learned');
  if ('error' in k) return null;
  db.prepare('UPDATE wa_ai_log SET taught = 1 WHERE wa_id = ? AND confident = 0 AND taught = 0 AND created_at > ?').run(waId, since);
  waLog('info', `AI learned an answer from your reply to +${waId}: "${k.question.slice(0, 80)}"`);
  return k;
}

// ---------- answering ----------

const SCHEMA = {
  type: 'object',
  properties: {
    confident: { type: 'boolean' },
    reply: { type: 'string' },
    buttons: { type: 'array', items: { type: 'string' } },
  },
  required: ['confident', 'reply', 'buttons'],
  additionalProperties: false,
};

let cached: { key: string; client: Anthropic } | null = null;
function client(): Anthropic {
  const { key } = aiKey();
  if (!key) throw new Error('No Anthropic API key set');
  if (cached?.key !== key) cached = { key, client: new Anthropic({ apiKey: key, authToken: null, timeout: 30_000, maxRetries: 1 }) };
  return cached.client;
}

export interface AiAnswer { confident: boolean; reply: string; buttons: string[] }

export async function askAi(waId: string | null, text: string, opts: { name?: string | null; buttons: string[]; history?: { direction: string; text: string }[] }): Promise<AiAnswer> {
  const business = getSetting('wa_ai_business') || '(The owner has not described the business yet.)';
  const facts = relevantKnowledge(text + ' ' + (opts.history ?? []).slice(-4).map((h) => h.text).join(' '));
  const system = [
    'You are the WhatsApp assistant of a small business. You reply to customers on WhatsApp on the owner\'s behalf.',
    'Answer ONLY from the business information and the learned answers below. Never invent prices, dates, offers, phone numbers, addresses or promises that are not written there.',
    'If the information below does not clearly answer the customer, set "confident" to false and leave "reply" empty: a human will answer instead.',
    'Greetings, thanks and small talk you may answer briefly with "confident" true.',
    'Reply in the same language and script as the customer (English, Hindi, or Hinglish in Latin letters). Be warm and short: at most 3 short paragraphs, WhatsApp style (*bold* allowed), no markdown headings or links you were not given.',
    opts.buttons.length ? `You may add up to 3 quick-reply buttons, chosen ONLY from this exact list: ${opts.buttons.map((b) => JSON.stringify(b)).join(', ')}. Use none if none fit.` : 'Do not add buttons.',
    '',
    '<business_info>', business, '</business_info>',
    '',
    '<learned_answers>',
    ...(facts.length ? facts.map((k) => `Q: ${k.question}\nA: ${k.answer}`) : ['(none yet)']),
    '</learned_answers>',
  ].join('\n');
  const history = (opts.history ?? []).slice(-10).map((h) => `${h.direction === 'in' ? 'Customer' : 'Business'}: ${h.text}`).join('\n');
  const user = `${history ? `Recent chat:\n${history}\n\n` : ''}Customer${opts.name ? ` (${opts.name})` : ''} now says: ${text}\n\nReply as JSON.`;

  let res: any;
  try {
    res = await (client() as any).beta.messages.create({
      model: aiModel(),
      max_tokens: 800,
      system,
      messages: [{ role: 'user', content: user }],
      output_config: { format: { type: 'json_schema', schema: SCHEMA } },
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('Anthropic rejected the API key');
    if (e instanceof Anthropic.RateLimitError) throw new Error('Anthropic rate limit reached');
    if (e instanceof Anthropic.APIError) throw new Error(redact(e.message || `Anthropic answered ${e.status}`));
    throw e;
  }
  if (res.stop_reason === 'refusal') return { confident: false, reply: '', buttons: [] };
  const raw = (res.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
  let j: any;
  try {
    const clean = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    j = JSON.parse(clean.slice(clean.indexOf('{'), clean.lastIndexOf('}') + 1));
  } catch {
    throw new Error('The AI answer could not be read');
  }
  const reply = String(j.reply ?? '').trim().slice(0, 4000);
  const allowed = new Set(opts.buttons);
  const buttons = (Array.isArray(j.buttons) ? j.buttons : []).map(String).filter((b: string) => allowed.has(b)).slice(0, 3);
  const confident = !!j.confident && reply.length > 0;
  if (confident) {
    // Count which learned answers were in play, so the owner sees what is useful.
    const used = facts.filter((k) => similarity(k.answer, reply) > 0.2).map((k) => k.id);
    if (used.length) db.prepare(`UPDATE wa_knowledge SET uses = uses + 1 WHERE id IN (${used.map(() => '?').join(',')})`).run(...used);
  }
  if (waId) {
    db.prepare('INSERT INTO wa_ai_log (wa_id, question, reply, confident, created_at) VALUES (?, ?, ?, ?, ?)').run(waId, text.slice(0, 1000), confident ? reply : null, confident ? 1 : 0, Date.now());
  }
  return { confident, reply, buttons: confident ? buttons : [] };
}

export function logAiError(waId: string, text: string, err: Error): void {
  db.prepare('INSERT INTO wa_ai_log (wa_id, question, confident, error, created_at) VALUES (?, ?, 0, ?, ?)').run(waId, text.slice(0, 1000), redact(err.message).slice(0, 300), Date.now());
}

export function unanswered() {
  return db.prepare('SELECT id, wa_id, question, error, created_at FROM wa_ai_log WHERE confident = 0 AND taught = 0 ORDER BY id DESC LIMIT 50').all();
}
export function teach(logId: number, answer: string): Knowledge | { error: string } {
  const row = db.prepare('SELECT question FROM wa_ai_log WHERE id = ?').get(logId) as { question: string } | undefined;
  if (!row) return { error: 'Not found' };
  const k = addKnowledge(row.question, answer, 'manual');
  if (!('error' in k)) db.prepare('UPDATE wa_ai_log SET taught = 1 WHERE id = ? OR (question = ? AND confident = 0)').run(logId, row.question);
  return k;
}
export function dismissUnanswered(logId: number): void {
  db.prepare('UPDATE wa_ai_log SET taught = 1 WHERE id = ?').run(logId);
}

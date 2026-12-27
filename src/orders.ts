/**
 * Orders that come out of Instagram chats. An order writes itself from what the customer says (item, date, phone,
 * address, amount) and moves on when the owner tells the customer it is ready, on its way or delivered, in Instagram
 * or from the dashboard. Pressing the step on the dashboard also sends the customer that message.
 */
import express, { type Request } from 'express';
import { db, getSetting, log, redact, setSetting } from './db.js';
import { enqueue, windowOpen } from './queue.js';
import { find, tzOf } from './smart.js';

db.exec(`
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  igsid TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',   -- new | confirmed | ready | dispatched | delivered | cancelled
  item TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',      -- the message it came from; empty when added by hand
  due_at INTEGER,
  amount TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  tracking TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_contact ON orders(igsid, status);`);

export const STEPS = ['new', 'confirmed', 'ready', 'dispatched', 'delivered'] as const;
type Step = (typeof STEPS)[number];
type Status = Step | 'cancelled';
interface Order { id: number; igsid: string; status: Status; item: string; source: string; due_at: number | null; amount: string; phone: string; address: string; tracking: string; created_at: number; updated_at: number }

const TEMPLATES: Record<Exclude<Step, 'new'>, string> = {
  confirmed: 'Hi {name}, your order is confirmed ✅\nOrder: {item}\nDate: {date}\nTotal: {amount}',
  ready: 'Hi {name}, your order is ready 🎉\nOrder: {item}\nTotal: {amount}',
  dispatched: 'Hi {name}, your order is on its way 🚚\nOrder: {item}\nTracking: {tracking}\nAddress: {address}',
  delivered: 'Hi {name}, your order has been delivered. Thank you! 💜',
};
export function templates(): typeof TEMPLATES {
  try { return { ...TEMPLATES, ...JSON.parse(getSetting('order_templates') || '{}') }; } catch { return TEMPLATES; }
}

// ---------- reading the chat ----------

const w = (list: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`, 'iu');
const UNIT = 'kgs?|kilo|gms?|grams?|pcs?|pieces?|box(?:es)?|dozen|plates?|packets?|sets?|pairs?|ltr|litres?|किलो|पीस';
const STOP = '(?:ka|ki|ke|ko|chahiye|chaiye|price|rate|cost|kitn[ae]|for|on|by|please|pls|plz|kal|hai|he|order|book|buy|with|and|aur|tomorrow|today|aaj|deliver\\p{L}*|bhej\\p{L}*|kar\\p{L}*|chahie|rs|rupees|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|am|pm|baje|का|की|के|चाहिए)';
/** "2 kg chocolate cake", "3 brownie boxes": a number and the words after it, up to a word that is not the item. */
export function readItem(text: string): string {
  const name = `(?:(?!${STOP}(?![\\p{L}\\p{N}]))\\p{L}[\\p{L}'-]*(?:[ ]+|(?![\\p{L}'-])))`;
  const m = new RegExp(`(?<![\\p{L}\\p{N}/:.-])\\d{1,4}(?:\\.\\d+)?\\s*(?:(?:${UNIT})(?!\\p{L})\\s*${name}{0,4}|(?!(?:${UNIT})(?!\\p{L}))(?:st|nd|rd|th)?(?<!st|nd|rd|th)\\s+${name}{1,4})`, 'iu').exec(text);
  return m ? m[0].trim().replace(/\s+/g, ' ').slice(0, 120) : '';
}
const readAmount = (t: string) => /(?:₹|(?<!\p{L})rs\.?|(?<!\p{L})inr)\s*([\d,]{2,9})(?!\d)/iu.exec(t)?.[0].trim() ?? /(?<![\d,])[\d,]{2,9}\s*(?:rs|rupees|rupay|\/-)(?!\p{L})/iu.exec(t)?.[0].trim() ?? '';
/** A pin code or an address word, in a message long enough to be an address. */
function readAddress(t: string): string {
  const s = t.trim();
  if (s.split(/\s+/).length < 4 || s.length > 400 || s.includes('?')) return '';
  return /(?<!\d)[1-9]\d{2} ?\d{3}(?!\d)/.test(s) && !/^\D*\d{6}\D*$/.test(s.replace(/\p{L}{3,}/gu, '')) || w('address|flat|house no|h ?no|street|sector|nagar|colony|road|near|gali|mohalla|पता').test(s) ? s : '';
}
const wantsOrder = (text: string, labels: string[]) => !labels.includes('Problem') && (labels.includes('Booking') || w('orders?|buy|purchase|chahiye|chaiye|chahie|khareed\\p{L}*|mangwan\\p{L}*|चाहिए|ऑर्डर').test(text));

const openOrder = (igsid: string) => db.prepare("SELECT * FROM orders WHERE igsid = ? AND status NOT IN ('delivered','cancelled') ORDER BY id DESC LIMIT 1").get(igsid) as Order | undefined;
const zone = () => tzOf(getSetting('tz_minutes') || 330);

/** Each message a customer writes: begins an order, or fills in what the open one still lacks. */
export function fromCustomer(igsid: string, text: string, now = Date.now()): void {
  try {
    if (!text.trim()) return;
    const f = find(text, now, zone());
    let o = openOrder(igsid);
    if (!o) {
      if (!wantsOrder(text, f.labels)) return;
      const id = db.prepare('INSERT INTO orders (igsid, source, created_at, updated_at) VALUES (?, ?, ?, ?)').run(igsid, text.slice(0, 500), now, now).lastInsertRowid;
      o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Order;
      // The date or item is often in the message just before "order kar do".
      const before = db.prepare("SELECT text, created_at FROM messages WHERE igsid = ? AND direction = 'in' AND created_at > ? ORDER BY id DESC LIMIT 10").all(igsid, now - 864e5) as { text: string | null; created_at: number }[];
      fill(o, text, now);
      for (const m of before) fill(db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as Order, m.text ?? '', m.created_at);
      return;
    }
    if (o.status === 'new' || o.status === 'confirmed') fill(o, text, now);
  } catch (e) {
    log('error', `Orders: ${redact((e as Error).message)}`); // never in the way of the automatic replies
  }
}
function fill(o: Order, text: string, at: number): void {
  const f = find(text, at, zone());
  db.prepare('UPDATE orders SET item = ?, due_at = ?, phone = ?, address = ?, amount = ?, updated_at = ? WHERE id = ?')
    .run(o.item || readItem(text), o.due_at ?? f.date?.at ?? null, o.phone || f.phone, o.address || readAddress(text), o.amount || readAmount(text), Date.now(), o.id);
}

const SAID: [Exclude<Step, 'new'>, RegExp][] = [
  ['delivered', w('delivered|deliver (?:ho gaya|ho gya|kar diya)|डिलीवर हो गया')],
  ['dispatched', w('dispatch(?:ed)?(?: kar diya| ho gaya)?|shipped|out for delivery|on (?:its|the) way|bhej (?:diya|di)|courier kar diya|nikal (?:gaya|gya|chuka)|भेज दिया')],
  ['ready', w('ready|taiya+r|tayyar|तैयार')],
  ['confirmed', w('order (?:is )?(?:confirm(?:ed)?|booked)|confirmed')],
];
/** "ready?", "kal ready hoga", "not ready yet" do not mean it is ready. */
const NOT_YET = w("not|nahi|nahin|isn't|will|would|once|when|jab|if|agar|hoga|hogi|ho ?ja+y?e?ga|ho ?ja+y?e?gi|rahega|by|tak|soon|before|tomorrow|kal|नहीं|होगा");
export function readStep(text: string): Exclude<Step, 'new'> | null {
  for (const part of text.split(/[\n.!]+/)) {
    if (part.includes('?') || NOT_YET.test(part)) continue;
    const hit = SAID.find(([, re]) => re.test(part));
    if (hit) return hit[0];
  }
  return null;
}
/** Each message the owner writes by hand: moves the open order forward, never back. */
export function fromOwner(igsid: string, text: string): void {
  try {
    const o = openOrder(igsid);
    if (!o) return;
    const step = readStep(text);
    if (step && STEPS.indexOf(step) > STEPS.indexOf(o.status as Step)) db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(step, o.id);
    const amount = readAmount(text);
    db.prepare("UPDATE orders SET amount = CASE WHEN amount = '' THEN ? ELSE amount END, updated_at = ? WHERE id = ?").run(amount, Date.now(), o.id);
  } catch (e) {
    log('error', `Orders: ${redact((e as Error).message)}`);
  }
}

// ---------- telling the customer ----------

export function message(o: Order & { name?: string | null }, step: Exclude<Step, 'new'>): string {
  const date = o.due_at ? new Date(o.due_at + zone() * 60_000).toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '';
  const v: Record<string, string> = { name: o.name?.trim().split(/\s+/)[0] || 'there', item: o.item, date, amount: o.amount, tracking: o.tracking, address: o.address };
  // A line about something the order does not have is left out.
  return templates()[step].split('\n').filter((l) => ![...l.matchAll(/\{(\w+)\}/g)].some(([, k]) => v[k] === '')).map((l) => l.replace(/\{(\w+)\}/g, (all, k) => v[k] ?? all)).join('\n').trim();
}

class Bad extends Error {}
const SELECT = 'SELECT o.*, c.username, c.name FROM orders o LEFT JOIN contacts c ON c.igsid = o.igsid';
const one = (id: unknown) => db.prepare(`${SELECT} WHERE o.id = ?`).get(Number(id)) as (Order & { username: string | null; name: string | null }) | undefined;
const LIMITS = { item: 200, amount: 40, phone: 30, address: 400, tracking: 300 } as const;

function save(id: number, b: any): void {
  for (const k of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) if (b?.[k] !== undefined) db.prepare(`UPDATE orders SET ${k} = ?, updated_at = ? WHERE id = ?`).run(String(b[k]).trim().slice(0, LIMITS[k]), Date.now(), id);
  if (b?.due_at !== undefined) {
    const at = b.due_at === null ? null : Number(b.due_at);
    if (at !== null && (!Number.isFinite(at) || at <= 0)) throw new Bad('Pick a date and time');
    db.prepare('UPDATE orders SET due_at = ?, updated_at = ? WHERE id = ?').run(at, Date.now(), id);
  }
}

export const ordersRouter = express.Router();
const h = (fn: (req: Request) => unknown): express.RequestHandler => (req, res) => {
  try {
    res.json(fn(req) ?? { ok: true });
  } catch (e) {
    if (!(e instanceof Bad)) log('error', `Orders: ${redact((e as Error).message)}`);
    res.status(e instanceof Bad ? 400 : 500).json({ error: e instanceof Bad ? e.message : 'Something went wrong' });
  }
};
ordersRouter.get('/', h(() => ({
  orders: (db.prepare(`${SELECT} WHERE o.status NOT IN ('delivered','cancelled') OR o.updated_at > ? ORDER BY o.due_at IS NULL, o.due_at, o.id LIMIT 300`).all(Date.now() - 30 * 864e5) as Order[]).map((o) => ({ ...o, windowOpen: windowOpen(o.igsid) })),
  templates: templates(),
})));
ordersRouter.post('/', h((req) => {
  const igsid = String(req.body?.igsid ?? '');
  if (!db.prepare('SELECT 1 FROM contacts WHERE igsid = ?').get(igsid)) throw new Bad('Pick a person from the inbox');
  if (openOrder(igsid)) throw new Bad('This person already has an open order');
  const now = Date.now();
  const id = Number(db.prepare("INSERT INTO orders (igsid, status, created_at, updated_at) VALUES (?, 'confirmed', ?, ?)").run(igsid, now, now).lastInsertRowid);
  for (const m of db.prepare("SELECT text, created_at FROM messages WHERE igsid = ? AND direction = 'in' AND created_at > ? ORDER BY id DESC LIMIT 20").all(igsid, now - 7 * 864e5) as { text: string | null; created_at: number }[]) fill(one(id)!, m.text ?? '', m.created_at);
  save(id, req.body);
  return { id };
}));
ordersRouter.put('/templates', h((req) => {
  const out: Record<string, string> = {};
  for (const k of Object.keys(TEMPLATES)) {
    const t = String(req.body?.[k] ?? '').trim();
    if (t.length > 700) throw new Bad('Keep each message under 700 characters');
    if (t) out[k] = t; // empty: back to the standard text
  }
  setSetting('order_templates', JSON.stringify(out));
  return { templates: templates() };
}));
/** Saves details and, with `status`, moves the order; `tell` also sends the customer that step's message. */
ordersRouter.put('/:id', h((req) => {
  const o = one(req.params.id);
  if (!o) throw new Bad('That order no longer exists');
  const status = req.body?.status as Status | undefined;
  if (status !== undefined && status !== 'cancelled' && !STEPS.includes(status as Step)) throw new Bad('Unknown step');
  save(o.id, req.body);
  if (!status || status === o.status) return { order: one(o.id) };
  db.prepare('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?').run(status, Date.now(), o.id);
  const order = one(o.id)!;
  if (!req.body?.tell || status === 'cancelled' || status === 'new') return { order };
  const text = message(order, status);
  // Instagram allows a message only within 24 hours of the customer's last one.
  const sent = windowOpen(o.igsid) && Buffer.byteLength(text) <= 1000;
  if (sent) enqueue({ kind: 'dm', target: o.igsid, igsid: o.igsid, payload: { text }, preview: text, source: 'manual' });
  return { order, sent, message: text };
}));
ordersRouter.delete('/:id', h((req) => void db.prepare('DELETE FROM orders WHERE id = ?').run(Number(req.params.id))));

/** For the home page: orders to look at, and orders due by the end of tomorrow that are not ready. */
export function ordersSummary(now = Date.now()) {
  const n = (sql: string, ...a: unknown[]) => (db.prepare(sql).get(...a) as { n: number }).n;
  const tz = zone() * 60_000;
  const end = (Math.floor((now + tz) / 864e5) + 2) * 864e5 - tz;
  return { newOrders: n("SELECT COUNT(*) n FROM orders WHERE status = 'new'"), dueOrders: n("SELECT COUNT(*) n FROM orders WHERE status = 'confirmed' AND due_at < ?", end) };
}

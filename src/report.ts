/** The Reports page: what sold, what people ask about, and how quickly they are answered. Everything comes from this workspace's own chats and orders. */
import { db } from './db.js';
import { automationMetrics } from './insights.js';
import { find } from './smart.js';

const DAY = 864e5;
const UNITS: [RegExp, string][] = [[/^(?:kgs?|kilo|किलो)$/i, 'kg'], [/^(?:gms?|g|grams?)$/i, 'g'], [/^(?:ltr|litres?|liters?)$/i, 'l'], [/^dozen$/i, 'dozen']];

/** "2 kg Chocolate cakes" -> what it is, how much, and a key that puts "chocolate cake" and "Chocolate Cakes" together. */
export function splitItem(raw: string): { key: string; name: string; qty: number; unit: string } | null {
  const m = /^\s*(?:(\d+(?:\.\d+)?)\s*(?:(kgs?|kilo|gms?|grams?|g|ltr|litres?|liters?|dozen|pcs?|pieces?|box(?:es)?|plates?|packets?|sets?|pairs?|x|किलो|पीस)(?!\p{L}))?\s*(?:of\s+)?)?(.*)$/iu.exec(raw.replace(/\s+/g, ' '));
  const name = (m?.[3] ?? '').replace(/^[\s,.:;-]+|[\s,.:;!-]+$/g, '');
  if (!m || !name) return null;
  const key = name.toLowerCase().split(' ').map((w) => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w)).join(' ');
  return { key, name: name.charAt(0).toUpperCase() + name.slice(1), qty: m[1] ? Number(m[1]) : 1, unit: UNITS.find(([re]) => re.test(m[2] ?? ''))?.[1] ?? 'pcs' };
}
/** "₹1,500", "Rs 1500 total" -> 1500. Null when there is no single clear number. */
export function amountOf(raw: string): number | null {
  const all = raw.replace(/(\d),(?=\d)/g, '$1').match(/\d+(?:\.\d+)?/g);
  return all?.length === 1 ? Number(all[0]) : null;
}

interface Row { igsid: string; status: string; item: string; amount: string; created_at: number; username: string | null; name: string | null }

export function report(days: number, tzMinutes: number, withPeople = true) {
  const now = Date.now(), off = tzMinutes * 60_000;
  const today = Math.floor((now + off) / DAY);
  const start = (today - days + 1) * DAY - off, prev = start - days * DAY;
  // "Not an order" and cancelled ones are left out everywhere, except in the status list.
  const rows = db.prepare('SELECT o.igsid, o.status, o.item, o.amount, o.created_at, c.username, c.name FROM orders o LEFT JOIN contacts c ON c.igsid = o.igsid WHERE o.created_at >= ? ORDER BY o.created_at').all(prev) as Row[];
  const good = rows.filter((r) => r.status !== 'cancelled');
  const cur = good.filter((r) => r.created_at >= start), before = good.filter((r) => r.created_at < start);
  const total = (l: Row[]) => l.reduce((n, r) => n + (amountOf(r.amount) ?? 0), 0);

  const items = new Map<string, { names: Map<string, number>; orders: number; amounts: Map<string, number>; value: number }>();
  let unnamed = 0;
  for (const r of cur) {
    const i = splitItem(r.item);
    if (!i) { unnamed++; continue; }
    const e = items.get(i.key) ?? { names: new Map(), orders: 0, amounts: new Map(), value: 0 };
    e.orders++;
    e.names.set(i.name, (e.names.get(i.name) ?? 0) + 1);
    e.amounts.set(i.unit, (e.amounts.get(i.unit) ?? 0) + i.qty);
    e.value += amountOf(r.amount) ?? 0;
    items.set(i.key, e);
  }
  const perDay = Array.from({ length: days }, () => 0);
  for (const r of cur) perDay[Math.floor((r.created_at + off) / DAY) - (today - days + 1)]++;

  const people = new Map<string, { who: string; orders: number; value: number }>();
  for (const r of cur) {
    const p = people.get(r.igsid) ?? { who: r.username ? `@${r.username}` : r.name || `Instagram user …${r.igsid.slice(-4)}`, orders: 0, value: 0 };
    p.orders++;
    p.value += amountOf(r.amount) ?? 0;
    people.set(r.igsid, p);
  }

  // A person counts once per topic, however often they ask.
  const asks = new Map<string, Set<string>>();
  for (const m of db.prepare("SELECT igsid, text, created_at FROM messages WHERE direction = 'in' AND created_at >= ? AND text IS NOT NULL ORDER BY id DESC LIMIT 20000").all(start) as { igsid: string; text: string; created_at: number }[]) {
    for (const l of find(m.text, m.created_at, tzMinutes).labels) (asks.get(l) ?? asks.set(l, new Set()).get(l)!).add(m.igsid);
  }

  const a = automationMetrics(days, tzMinutes);
  const hours = Array.from({ length: 24 }, (_, h) => a.heat.reduce((n, d) => n + d[h], 0));
  const weekdays = a.heat.map((d) => d.reduce((n: number, x: number) => n + x, 0));
  const top = (l: number[]) => (Math.max(...l) > 0 ? l.indexOf(Math.max(...l)) : null);
  const auto = a.totals.autoReplies.value, manual = a.totals.manualReplies.value + (db.prepare("SELECT COUNT(*) n FROM messages WHERE direction = 'out' AND source = 'human' AND created_at >= ?").get(start) as { n: number }).n;
  return {
    days,
    dates: a.daily.dates,
    orders: { value: cur.length, prev: before.length, perDay, toConfirm: cur.filter((r) => r.status === 'new').length },
    sales: { value: total(cur), prev: total(before), without: cur.filter((r) => amountOf(r.amount) === null).length },
    messages: a.totals.received, newContacts: a.totals.newContacts,
    replies: { auto, manual, medianMs: a.response.median },
    items: [...items.values()].sort((x, y) => y.orders - x.orders || y.value - x.value).slice(0, 8).map((e) => ({
      name: [...e.names].sort((x, y) => y[1] - x[1] || x[0].length - y[0].length)[0][0], orders: e.orders, value: e.value, amounts: [...e.amounts].map(([u, n]) => `${Math.round(n * 100) / 100} ${u}`).join(', '),
    })),
    unnamed,
    status: ['new', 'confirmed', 'ready', 'dispatched', 'delivered', 'cancelled'].map((s) => ({ status: s, n: rows.filter((r) => r.created_at >= start && r.status === s).length })),
    customers: { ordered: people.size, repeat: [...people.values()].filter((p) => p.orders > 1).length, top: withPeople ? [...people.values()].sort((x, y) => y.orders - x.orders || y.value - x.value).slice(0, 5) : [] },
    asks: [...asks].map(([name, s]) => ({ name, n: s.size })).sort((x, y) => y.n - x.n),
    busy: { hour: top(hours), weekday: top(weekdays) },
    automations: a.automations.slice(0, 5),
  };
}

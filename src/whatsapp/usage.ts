/**
 * What this month's WhatsApp messages cost: every delivered message your number sends is counted by Meta's
 * category. Service messages (free-form replies inside the 24-hour window: auto-replies, AI, your own replies)
 * get 1,000 free per number per month; templates (marketing, utility, authentication) are charged each.
 * Messages customers send you are always free and are not counted.
 *
 * The cost is an estimate from the rates below (Meta's India list rates, excl. GST); they can be changed in
 * Settings, and Meta's own invoice is what counts.
 */
import { db, getSetting, setSetting } from '../db.js';
import './store.js'; // creates wa_messages / wa_templates first

export const FREE_SERVICE_PER_MONTH = 1000;
export const DEFAULT_RATES: Record<string, number> = { marketing: 0.8631, utility: 0.115, authentication: 0.115, service: 0.115 };
const CATEGORIES = ['service', 'utility', 'marketing', 'authentication'] as const;

db.exec(`CREATE INDEX IF NOT EXISTS idx_wa_messages_out_month ON wa_messages(direction, created_at)`);
if (!(db.prepare('PRAGMA table_info(wa_messages)').all() as { name: string }[]).some((c) => c.name === 'category')) {
  db.exec('ALTER TABLE wa_messages ADD COLUMN category TEXT');
}

/** Meta category for an outgoing message: templates by their approved category, everything else is "service". */
export function categoryFor(kind: string, payload: any): string {
  if (kind !== 'template') return 'service';
  const name = String(payload?.template?.name ?? '');
  const lang = String(payload?.template?.language?.code ?? '');
  const row = db.prepare('SELECT category FROM wa_templates WHERE name = ? ORDER BY language = ? DESC LIMIT 1').get(name, lang) as { category: string | null } | undefined;
  const c = String(row?.category ?? '').toLowerCase();
  return (CATEGORIES as readonly string[]).includes(c) ? c : 'utility';
}

export function rates(): Record<string, number> {
  try {
    const saved = JSON.parse(getSetting('wa_rates') || '{}');
    return { ...DEFAULT_RATES, ...Object.fromEntries(Object.entries(saved).filter(([k, v]) => k in DEFAULT_RATES && Number(v) >= 0).map(([k, v]) => [k, Number(v)])) };
  } catch {
    return { ...DEFAULT_RATES };
  }
}
export function saveRates(input: any): string {
  const out: Record<string, number> = {};
  for (const k of Object.keys(DEFAULT_RATES)) {
    if (input?.[k] === undefined || input[k] === '') continue;
    const n = Number(input[k]);
    if (!Number.isFinite(n) || n < 0 || n > 100) return `Rate for ${k} must be between 0 and 100`;
    out[k] = n;
  }
  setSetting('wa_rates', JSON.stringify(out));
  return '';
}

/** Start and end (ms) of a calendar month in India time. `month` is "YYYY-MM"; default: this month. */
export function monthRange(month?: string, now = Date.now()): { month: string; from: number; to: number } {
  const IST = 330 * 60_000;
  let y: number, m: number;
  const mm = /^(\d{4})-(\d{2})$/.exec(String(month ?? ''));
  if (mm) {
    y = Number(mm[1]);
    m = Number(mm[2]) - 1;
  } else {
    const d = new Date(now + IST);
    y = d.getUTCFullYear();
    m = d.getUTCMonth();
  }
  const from = Date.UTC(y, m, 1) - IST;
  const to = Date.UTC(y, m + 1, 1) - IST;
  return { month: `${y}-${String(m + 1).padStart(2, '0')}`, from, to };
}

export function usage(month?: string) {
  const { month: label, from, to } = monthRange(month);
  const rows = db.prepare(`
    SELECT COALESCE(category, CASE WHEN type = 'template' THEN 'utility' ELSE 'service' END) AS cat,
      SUM(status IN ('delivered', 'read')) AS delivered, SUM(status = 'sent') AS sent, SUM(status = 'failed') AS failed
    FROM wa_messages WHERE direction = 'out' AND created_at >= ? AND created_at < ? GROUP BY cat`).all(from, to) as { cat: string; delivered: number; sent: number; failed: number }[];
  const by = Object.fromEntries(CATEGORIES.map((c) => [c, { delivered: 0, sent: 0, failed: 0 }])) as Record<string, { delivered: number; sent: number; failed: number }>;
  for (const r of rows) {
    const c = (CATEGORIES as readonly string[]).includes(r.cat) ? r.cat : 'utility';
    by[c].delivered += r.delivered || 0;
    by[c].sent += r.sent || 0;
    by[c].failed += r.failed || 0;
  }
  // "sent" messages are on their way and usually become delivered, so they count against the allowance too.
  const counted = (c: string) => by[c].delivered + by[c].sent;
  const serviceUsed = counted('service');
  const r = rates();
  const billable = {
    service: Math.max(0, serviceUsed - FREE_SERVICE_PER_MONTH),
    utility: counted('utility'),
    marketing: counted('marketing'),
    authentication: counted('authentication'),
  };
  const cost = Object.fromEntries(Object.entries(billable).map(([k, n]) => [k, Math.round(n * (r[k] ?? 0) * 100) / 100]));
  const received = (db.prepare("SELECT COUNT(*) AS n FROM wa_messages WHERE direction = 'in' AND created_at >= ? AND created_at < ?").get(from, to) as { n: number }).n;
  const daysInMonth = Math.round((to - from) / 86400_000);
  const elapsed = Math.min(daysInMonth, Math.max(1, Math.ceil((Math.min(Date.now(), to) - from) / 86400_000)));
  return {
    month: label,
    free: FREE_SERVICE_PER_MONTH,
    service: { used: serviceUsed, remaining: Math.max(0, FREE_SERVICE_PER_MONTH - serviceUsed), percent: Math.min(100, Math.round((serviceUsed / FREE_SERVICE_PER_MONTH) * 100)), projected: Math.round((serviceUsed / elapsed) * daysInMonth) },
    byCategory: by,
    billable,
    rates: r,
    cost,
    totalCost: Math.round(Object.values(cost).reduce((a, b) => a + b, 0) * 100) / 100,
    received,
    testNumber: /test number/i.test(getSetting('wa_display_name')),
  };
}

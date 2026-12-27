/**
 * What matters in the Instagram inbox: finds enquiries, dates and contact details in English, Hinglish and Hindi
 * messages, and keeps the owner's own notes and follow-up dates. Plain word rules on this server; nothing is sent to
 * an outside service. The rules can miss or over-mark a chat, so the owner can always mark one by hand.
 */
import { config } from './config.js';
import { db, getSetting, log, redact } from './db.js';
import { notifyOwner } from './mail.js';

{
  const have = new Set((db.prepare('PRAGMA table_info(contacts)').all() as { name: string }[]).map((c) => c.name));
  const add = (name: string, ddl: string) => { if (!have.has(name)) db.exec(`ALTER TABLE contacts ADD COLUMN ${name} ${ddl}`); };
  add('note', "TEXT NOT NULL DEFAULT ''");
  add('starred', 'INTEGER NOT NULL DEFAULT 0'); // marked important by hand
  add('done_at', 'INTEGER NOT NULL DEFAULT 0'); // "done": only messages after this can make the chat important again
  add('follow_up_at', 'INTEGER');
  add('follow_up_text', "TEXT NOT NULL DEFAULT ''");
  add('follow_up_try_at', 'INTEGER NOT NULL DEFAULT 0'); // -1: the reminder was sent
}

export interface Found { labels: string[]; date: { text: string; at: number } | null; phone: string; email: string }

// \b does not know Devanagari, so word edges are "not next to a letter".
const words = (list: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list})(?![\\p{L}\\p{N}])`, 'iu');
const LABELS: [string, RegExp][] = [
  ['Problem', words('complaints?|refund|not working|damaged|broken|defective|wrong (?:item|product|order)|not (?:received|delivered)|cancel(?:led)?|kharab|toot[ae]?|nahi (?:aaya|mila|mili)|nahin (?:aaya|mila|mili)|शिकायत|खराब|रिफंड')],
  ['Price', words('pric(?:e|es|ing)|cost|rates?|rate list|charges|fees?|quotation|quote|budget|discount|kitn[ae] (?:ka|ki|ke|hai|lagega|lagenge|hoga|price|charge|paisa|paise|rupay|rupees)|k(?:ee|i)mat|daam|कीमत|दाम|रेट|कितने (?:का|की|के|में)') ],
  ['Order', words('orders?|buy|purchase|cod|cash on delivery|deliver(?:y|ed)?|in stock|available|availability|chahiye|chaiye|khareed\\w*|mangwan\\w*|चाहिए|ऑर्डर|डिलीवरी')],
  ['Booking', words('book(?:ing|ed)?|appointments?|reserv(?:e|ation)|slots?|schedule|demo|बुक(?:िंग)?|अपॉइंटमेंट')],
  ['Payment', words('payments?|paid|upi|g ?pay|google pay|phone ?pe|paytm|invoice|advance|पेमेंट')],
  ['Urgent', words('urgent(?:ly)?|asap|emergency|jaldi|जल्दी')],
];
const PHONE = /(?<![\d+])(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)|(?<!\d)\+\d[\d\s-]{8,16}\d(?!\d)/;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const M = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAYS: [number, string][] = [[0, 'sunday|raviwar|ravivar|itwar|रविवार'], [1, 'monday|somwar|somvar|सोमवार'], [2, 'tuesday|mangalwar|mangalvar|मंगलवार'], [3, 'wednesday|budhwar|budhvar|बुधवार'], [4, 'thursday|guruwar|guruvar|गुरुवार'], [5, 'friday|shukrawar|shukravar|शुक्रवार'], [6, 'saturday|shaniwar|shanivar|शनिवार']];
const DAY = 864e5;

/** A day still to come that the message talks about. `tz`: minutes east of UTC of the person reading. */
export function findDate(text: string, sentAt: number, tz: number): Found['date'] {
  const local = new Date(sentAt + tz * 60_000); // its UTC fields read as wall-clock time
  const today = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  let day: number | null = null, hit = '';
  const take = (m: RegExpExecArray | null, at: (m: RegExpExecArray) => number | null) => {
    if (day !== null || !m) return;
    const d = at(m);
    if (d !== null && d >= today && d <= today + 400 * DAY) { day = d; hit = m[0].trim(); }
  };
  const dated = (d: number, mo: number, y?: number) => {
    const make = (yy: number) => { const t = Date.UTC(yy, mo, d); return new Date(t).getUTCMonth() === mo && d > 0 ? t : null; };
    if (y !== undefined) return make(y < 100 ? 2000 + y : y);
    const t = make(local.getUTCFullYear());
    return t !== null && t < today - 60 * DAY ? make(local.getUTCFullYear() + 1) : t; // "3 Jan" written in December
  };
  const mon = (s: string) => MONTHS.indexOf(s.slice(0, 3).toLowerCase());
  take(new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${M}(?! be)(?!\\p{L})(?:,? (20\\d\\d))?`, 'iu').exec(text), (m) => dated(+m[1], mon(m[2]), m[3] ? +m[3] : undefined));
  take(new RegExp(`(?<!\\p{L})${M} (\\d{1,2})(?:st|nd|rd|th)?(?!\\d|:)(?:,? (20\\d\\d))?`, 'iu').exec(text), (m) => dated(+m[2], mon(m[1]), m[3] ? +m[3] : undefined));
  take(/(?<![\d/.-])(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))(?![\d/-])/.exec(text), (m) => (+m[2] <= 12 ? dated(+m[1], +m[2] - 1, +m[3]) : null));
  take(words('day after tomorrow').exec(text), () => today + 2 * DAY);
  take(words('tomorrow|tmrw|tomorow').exec(text), () => today + DAY);
  // "kal" and "parso" also mean the past: only taken when the message is not about something that already happened.
  if (!words('th[aei]|tha|gaya|gayi|gaye|aay[ae]|aaya|kiya|hua|hui|थ[ाेी]|गया|गई|आया').test(text)) {
    take(words('kal|कल').exec(text), () => today + DAY);
    take(words('parso|parson|परसों').exec(text), () => today + 2 * DAY);
  }
  for (const [n, names] of DAYS) take(words(names).exec(text), () => today + (((n - local.getUTCDay() + 7) % 7) || 7) * DAY);
  if (day === null) return null;
  const t = /(?<![\d:])(\d{1,2})(?::(\d{2}))? ?(am|pm|baje|बजे)(?!\p{L})/iu.exec(text);
  let mins = 10 * 60;
  if (t && +t[1] <= 24 && +(t[2] ?? 0) < 60) {
    let hr = +t[1] % 24;
    const half = t[3].toLowerCase();
    if (half === 'pm' || (half !== 'am' && hr < 12 && (words('shaam|sham|raat|dopahar|evening|night|शाम|रात|दोपहर').test(text) || (hr < 8 && !words('subah|savere|morning|सुबह').test(text))))) hr = (hr % 12) + 12;
    else if (half === 'am') hr %= 12;
    mins = hr * 60 + +(t[2] ?? 0);
    hit = `${hit}, ${t[0].trim()}`;
  }
  return { text: hit, at: day + (mins - tz) * 60_000 };
}

export function find(text: string, sentAt: number, tz: number): Found {
  const email = EMAIL.exec(text)?.[0] ?? '';
  const phone = PHONE.exec(text)?.[0].trim() ?? '';
  return { labels: LABELS.filter(([, re]) => re.test(text)).map(([l]) => l), date: findDate(text, sentAt, tz), phone, email };
}

interface Contact { igsid: string; starred: number; done_at: number; follow_up_at: number | null; note: string }
interface Msg { igsid: string; text: string | null; direction: string; created_at: number }
const recent = db.prepare("SELECT igsid, text, direction, created_at FROM messages WHERE igsid = ? AND direction = 'in' AND created_at > ? ORDER BY created_at DESC, id DESC LIMIT 30");
const last = db.prepare('SELECT direction FROM messages WHERE igsid = ? ORDER BY created_at DESC, id DESC LIMIT 1');

/** Why a chat matters, from what the person wrote in the last 30 days and since it was marked done. */
export function sumUp(c: Contact, tz: number, now = Date.now()) {
  const labels = new Set<string>();
  let date: Found['date'] = null, phone = '', email = '';
  for (const m of recent.all(c.igsid, now - 30 * DAY) as Msg[]) {
    const f = find(m.text ?? '', m.created_at, tz);
    phone ||= f.phone;
    email ||= f.email;
    if (m.created_at <= c.done_at) continue;
    for (const l of f.labels) labels.add(l);
    if (f.phone || f.email) labels.add('Contact details');
    if (f.date && f.date.at > now - DAY) { date ??= f.date; labels.add('Date'); }
  }
  const rank = [...LABELS.map(([l]) => l), 'Date', 'Contact details'];
  return {
    labels: [...labels].sort((a, b) => rank.indexOf(a) - rank.indexOf(b)), date, phone, email,
    important: !!c.starred || labels.size > 0,
    needs_reply: (last.get(c.igsid) as { direction: string } | undefined)?.direction === 'in',
    follow_up_due: !!c.follow_up_at && c.follow_up_at <= now,
  };
}
export const tzOf = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) && Math.abs(n) <= 900 ? Math.round(n) : 330; };

/** The zone the dashboard was last opened in; India until then. */
export const zone = () => tzOf(getSetting('tz_minutes') || 330);

/** For the home page. */
export function inboxSummary(tz: number) {
  const rows = db.prepare('SELECT * FROM contacts WHERE last_inbound_at > ? OR starred = 1 OR follow_up_at IS NOT NULL').all(Date.now() - 30 * DAY) as (Contact & { username: string | null; name: string | null; follow_up_text: string })[];
  let waiting = 0;
  const due: { id: string; who: string; text: string; at: number }[] = [];
  for (const c of rows) {
    const s = sumUp(c, tz);
    if (s.important && s.needs_reply) waiting++;
    if (s.follow_up_due) due.push({ id: c.igsid, who: whoIs(c), text: c.follow_up_text, at: c.follow_up_at! });
  }
  return { waiting, due: due.sort((a, b) => a.at - b.at) };
}
const whoIs = (c: { username: string | null; name: string | null }) => (c.username ? `@${c.username}` : c.name || 'an Instagram user');

/** Saves what the owner set on a chat. Returns what is wrong, or ''. */
export function saveContact(id: string, b: any): string {
  const set: string[] = [], v: unknown[] = [];
  const put = (col: string, val: unknown) => { set.push(`${col} = ?`); v.push(val); };
  if (b?.note !== undefined) {
    const note = String(b.note).trim();
    if (note.length > 4000) return 'Keep the note under 4,000 characters';
    put('note', note);
  }
  if (b?.important !== undefined) {
    put('starred', b.important ? 1 : 0);
    if (!b.important) put('done_at', Date.now());
  }
  if (b?.follow_up_at !== undefined) {
    const at = b.follow_up_at === null ? null : Number(b.follow_up_at);
    if (at !== null && (!Number.isFinite(at) || at <= 0)) return 'Pick a date and time';
    put('follow_up_at', at === null ? null : Math.floor(at));
    put('follow_up_text', at === null ? '' : String(b.follow_up_text ?? '').trim().slice(0, 200));
    put('follow_up_try_at', 0);
  }
  if (set.length) db.prepare(`UPDATE contacts SET ${set.join(', ')} WHERE igsid = ?`).run(...v, id);
  return '';
}

let busy = false;
/** Sends each follow-up when it is due, by email or Telegram, whichever the workspace has. */
export async function sendFollowUps(now = Date.now()): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const due = db.prepare('SELECT * FROM contacts WHERE follow_up_at <= ? AND follow_up_at > ? AND follow_up_try_at BETWEEN 0 AND ? ORDER BY follow_up_at LIMIT 10').all(now, now - DAY, now) as any[];
    for (const c of due) {
      const ok = await notifyOwner(`Follow up with ${whoIs(c)}`, `${c.follow_up_text ? `${c.follow_up_text}\n\n` : ''}${c.note ? `Your note: ${c.note.slice(0, 500)}\n\n` : ''}Open the chat:\n${config.baseUrl}/dm/#inbox/${encodeURIComponent(c.igsid)}`, { tag: 'follow-up', key: `follow-up-${c.igsid}-${c.follow_up_at}` });
      db.prepare('UPDATE contacts SET follow_up_try_at = ? WHERE igsid = ? AND follow_up_at = ?').run(ok ? -1 : now + 5 * 60_000, c.igsid, c.follow_up_at);
    }
  } finally {
    busy = false;
  }
}
export function startFollowUps(): void {
  setInterval(() => void sendFollowUps().catch((e) => log('error', `Follow-ups: ${redact((e as Error).message)}`)), Number(process.env.REMINDER_TICK_MS ?? 30_000)).unref();
}

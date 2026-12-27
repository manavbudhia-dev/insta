/** Reads a line that says when to post: "kal 6 pm", "3 jan 18:30", "aaj shaam 7 baje", "monday 10am", "in 2 hours", "now". */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const M = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const WEEK = ['sun(?:day)?|raviwar|ravivar|itwar|रविवार', 'mon(?:day)?|somwar|somvar|सोमवार', 'tue(?:s(?:day)?)?|mangalwar|mangalvar|मंगलवार', 'wed(?:nesday)?|budhwar|budhvar|बुधवार', 'thu(?:rs(?:day)?)?|guruwar|guruvar|गुरुवार', 'fri(?:day)?|shukrawar|shukravar|शुक्रवार', 'sat(?:urday)?|shaniwar|shanivar|शनिवार'];
const DAY = 864e5;
const E = (s: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s})(?![\\p{L}\\p{N}])`, 'iu');
const FILLER = E('at|on|ko|par|pe|the|schedule|scheduled|time|date|post|karo|kar|do|next|this|coming|baje|se');

export type When = { at: number } | { missing: 'time' } | { past: true };

/** null when the line is anything but a time. `tz`: minutes east of UTC. */
export function readWhen(line: string, now: number, tz: number): When | null {
  let s = ` ${line.toLowerCase().replace(/[🕐-🕧⏰⏱📅🗓️]/gu, ' ')} `;
  const take = (re: RegExp): RegExpExecArray | null => { const m = re.exec(s); if (m) s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`; return m; };
  const rest = () => { while (take(FILLER)); return s.replace(/[\s,:;.\-–—|()]+/g, ''); };
  if (take(E('now|abhi|right now|turant|अभी'))) return rest() === '' ? { at: now } : null;
  const rel = take(/(?:in|after)?\s*(?<!\d)(\d{1,3})\s*(minutes?|mins?|hours?|hrs?|ghante|ghanta|मिनट|घंटे)(?!\p{L})(?:\s*(?:baad|mein|me|में|बाद))?/iu);
  if (rel) return rest() === '' ? { at: now + Number(rel[1]) * (/^(m|मि)/i.test(rel[2]) ? 60_000 : 3600_000) } : null;

  const local = new Date(now + tz * 60_000);
  const today = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const year = local.getUTCFullYear();
  let day: number | null = null;
  const set = (d: number, mo: number, y?: string) => {
    const make = (yy: number) => { const t = Date.UTC(yy, mo, d); return new Date(t).getUTCDate() === d && new Date(t).getUTCMonth() === mo ? t : NaN; };
    day = y ? make(y.length === 2 ? 2000 + Number(y) : Number(y)) : make(year);
    if (!y && day < today) day = make(year + 1);
  };
  const mon = (x: string) => MONTHS.indexOf(x.slice(0, 3));
  let m: RegExpExecArray | null;
  if ((m = take(new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?\\s*(${M})(?!\\p{L})(?:,?\\s*(20\\d\\d))?`, 'iu')))) set(Number(m[1]), mon(m[2]), m[3]);
  else if ((m = take(new RegExp(`(?<!\\p{L})(${M})\\s*(\\d{1,2})(?:st|nd|rd|th)?(?![\\d:])(?:,?\\s*(20\\d\\d))?`, 'iu')))) set(Number(m[2]), mon(m[1]), m[3]);
  else if ((m = take(/(?<![\d/-])(\d{1,2})[/-](\d{1,2})(?:[/-](20\d\d|\d\d))?(?![\d/-])/))) set(Number(m[1]), Number(m[2]) - 1, m[3]);
  else if (take(E('day after tomorrow|parso|parson|परसों'))) day = today + 2 * DAY;
  else if (take(E('tomorrow|tmrw|tomorow|kal|कल'))) day = today + DAY;
  else if (take(E('today|aaj|आज'))) day = today;
  else for (let i = 0; i < 7 && day === null; i++) if (take(E(WEEK[i]))) day = today + ((i - local.getUTCDay() + 7) % 7) * DAY;
  const weekday = day !== null && !m && day !== today + DAY && day !== today + 2 * DAY;
  if (day !== null && Number.isNaN(day)) return null;

  const part = take(E('subah|savere|morning|सुबह')) ? 'am' : take(E('dopahar|afternoon|दोपहर')) ? 'pm' : take(E('shaam|sham|evening|शाम')) ? 'pm' : take(E('raat|night|tonight|रात')) ? 'night' : '';
  let mins: number | null = null;
  const t = take(/(?<![\d:])(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?|baje|बजे)(?!\p{L})/iu) ?? take(/(?<![\d:])(\d{1,2})[:.](\d{2})()(?![\d:])/) ?? (part || day !== null ? take(/(?<![\d:])(\d{1,2})()()(?![\d:])/) : null);
  if (t) {
    let h = Number(t[1]);
    const min = Number(t[2] || 0), half = (t[3] || '').replace(/\./g, '');
    if (h > 24 || min > 59 || (/^[ap]m$/.test(half) && (h < 1 || h > 12))) return null;
    h %= 24;
    if (half === 'pm') h = (h % 12) + 12;
    else if (half === 'am') h %= 12;
    else if (part === 'pm' && h < 12) h += 12;
    else if (part === 'night' && h < 12) h = h >= 7 ? h + 12 : h; // "raat 9" is 21:00, "raat 1" is 01:00
    else if (part === 'night' && h === 12) h = 0;
    else if (half && !part && h >= 1 && h < 8) h += 12; // "5 baje": the afternoon
    mins = h * 60 + min;
  }
  if (rest() !== '' || (day === null && mins === null)) return null;
  if (mins === null) return { missing: 'time' };
  const at = (d: number) => d + (mins! - tz) * 60_000;
  if (day === null) return { at: at(today) > now ? at(today) : at(today + DAY) };
  if (at(day) > now - 60_000) return { at: at(day) };
  return weekday && day === today && E(WEEK[local.getUTCDay()]).test(line) ? { at: at(day + 7 * DAY) } : { past: true };
}

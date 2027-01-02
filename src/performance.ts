/**
 * Performance tab: the Facebook Page, Instagram account and LinkedIn profile side by side.
 *
 * Instagram and Facebook are read live from the Graph API. LinkedIn only gives a personal profile's numbers to apps it
 * has approved for the Community Management API, so those come from the .xlsx file LinkedIn lets every member export.
 * The platforms are read separately: one being down or not connected never hides the others.
 */
import { appEnabled } from './apps.js';
import { db, getSetting, log, redact, setSetting } from './db.js';
import { cached, clearInsightsCache, recentMedia, takeSnapshot, accountInsights, mediaInsights } from './insights.js';
import { acct, connected, ig } from './instagram.js';
import './linkedin/config.js'; // before its database: it looks at whether one exists
import linkedinDb from './linkedin/db.js';
import { graph } from './social/facebook.js';
import { accountsOf, SocialError, tokenOf, type Account } from './social/store.js';
import { readXlsx, type Cell } from './xlsx.js';

const DAY = 86400_000;
const TTL = 15 * 60_000;

db.exec(`
CREATE TABLE IF NOT EXISTS fb_snapshots (
  page TEXT NOT NULL, day TEXT NOT NULL, followers INTEGER NOT NULL, PRIMARY KEY (page, day)
);
CREATE TABLE IF NOT EXISTS li_daily (
  day TEXT PRIMARY KEY, impressions INTEGER, engagements INTEGER, new_followers INTEGER
);
CREATE TABLE IF NOT EXISTS li_posts (
  url TEXT PRIMARY KEY, day TEXT NOT NULL, impressions INTEGER, engagements INTEGER
);`);

interface Num { value: number; prev: number | null }
export interface Post { platform: string; at: number; text: string; url: string; views: number | null; engagements: number }
interface Platform {
  id: 'facebook' | 'instagram' | 'linkedin';
  connected: boolean;
  name?: string;
  followers?: number | null;
  /** Followers gained; `since` is set when we have been counting for less than the whole period. */
  gained?: { value: number; since: string | null } | null;
  views?: Num | null;
  engagements?: Num | null;
  daily?: { label: string; dates: string[]; values: number[] } | null;
  posts?: number | null;
  /** Why numbers are missing, and what to do: see NOTES in public/performance.js. */
  note?: string;
  error?: string;
  until?: string | null;
  importedAt?: number | null;
  pages?: { id: number; name: string }[];
  page?: number;
}
type Result = Platform & { top: Post[] };

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const num = (v: unknown) => Number(v) || 0;
/** Growth between the first and last count in the period. */
function gainedFrom(rows: { day: string; followers: number | null }[], from: string): Platform['gained'] {
  const r = rows.filter((x) => x.followers !== null) as { day: string; followers: number }[];
  if (r.length < 2) return null;
  return { value: r.at(-1)!.followers - r[0].followers, since: r[0].day > from ? r[0].day : null };
}

// ---------------------------------------------------------------- Instagram

/** Meta answers at most 30 days per request and keeps 90: longer periods are added up, older ones are unknown. */
async function igTotal(metric: string, from: number, to: number): Promise<number | null> {
  if (Date.now() - from > 91 * DAY) return null;
  let total = 0;
  for (let a = from; a < to; a += 30 * DAY) {
    const r: any = await ig.get(`${acct()}/insights`, { metric, period: 'day', metric_type: 'total_value', since: Math.floor(a / 1000), until: Math.floor(Math.min(to, a + 30 * DAY) / 1000) });
    const v = r.data?.[0]?.total_value?.value;
    if (typeof v !== 'number') return null;
    total += v;
  }
  return total;
}

async function instagram(days: number): Promise<Result> {
  if (!connected()) return { id: 'instagram', connected: false, top: [] };
  const user = getSetting('ig_user_id');
  const now = Date.now(), from = now - days * DAY;
  if (!db.prepare('SELECT 1 FROM ig_snapshots WHERE account = ? AND day = ?').get(user, iso(now))) await takeSnapshot();
  const snaps = db.prepare('SELECT day, followers FROM ig_snapshots WHERE account = ? AND day >= ? ORDER BY day').all(user, iso(from)) as { day: string; followers: number | null }[];
  const base = {
    id: 'instagram' as const, connected: true, name: `@${getSetting('ig_username')}`,
    followers: snaps.at(-1)?.followers ?? (num(getSetting('ig_followers', '0')) || null), gained: gainedFrom(snaps, iso(from)),
  };
  const [media, reach] = await Promise.all([recentMedia(), accountInsights(days)]);
  const mine = media.filter((m) => m.timestamp && Date.parse(m.timestamp) >= from);
  const pair = (metric: string) => cached(`perf:ig:${user}:${metric}:${days}`, TTL, async (): Promise<Num | null> => {
    const value = await igTotal(metric, from, now).catch(() => null);
    return value === null ? null : { value, prev: await igTotal(metric, from - days * DAY, from).catch(() => null) };
  });
  const [views, engagements] = reach.available ? await Promise.all([pair('views'), pair('total_interactions')]) : [null, null];
  // Each post costs a request, so only the ones with the most likes and comments are looked up.
  const best = [...mine].sort((a, b) => num(b.like_count) + num(b.comments_count) - num(a.like_count) - num(a.comments_count)).slice(0, 8);
  const top = await Promise.all(best.map(async (m): Promise<Post> => {
    const i = reach.available ? await mediaInsights(m).catch(() => null) : null;
    return { platform: 'instagram', at: Date.parse(m.timestamp!), text: m.caption ?? '', url: m.permalink ?? '', views: i?.views ?? null, engagements: i?.total_interactions ?? num(m.like_count) + num(m.comments_count) };
  }));
  return {
    ...base, views, engagements, posts: mine.length, top,
    daily: reach.available && reach.reach.length ? { label: 'Accounts reached', dates: reach.reach.map((r) => r.date), values: reach.reach.map((r) => r.value) } : null,
    ...(reach.available ? {} : reach.needsPermission ? { note: 'ig_permission' } : { error: redact(reach.error) }),
  };
}

// ---------------------------------------------------------------- Facebook Page

const call = <T = any>(a: Account, path: string, query: Record<string, string>) => graph<T>('GET', `/${a.ext_id}${path}`, { token: tokenOf(a), proof: !!a.use_proof, query });
const refused = (e: unknown) => [10, 200, 283].includes((e as SocialError)?.opts?.code ?? 0) || /permission/i.test((e as Error)?.message ?? '');

/** One metric for the period and the one before. Facebook stamps a day's number with the end of that day. */
async function fbDaily(a: Account, metric: string, from: number, to: number) {
  const r = await call(a, '/insights', { metric, period: 'day', since: String(Math.floor(from / 1000)), until: String(Math.floor(to / 1000)) });
  const values = (r.data?.[0]?.values ?? []) as { value: unknown; end_time?: string }[];
  return values.filter((v) => v.end_time).map((v) => ({ day: iso(Date.parse(v.end_time!.replace(/\+0000$/, 'Z')) - DAY), value: num(v.value) }));
}

const snapFb = db.prepare('INSERT INTO fb_snapshots (page, day, followers) VALUES (?, ?, ?) ON CONFLICT(page, day) DO UPDATE SET followers = excluded.followers');
async function fbFollowers(a: Account): Promise<number | null> {
  const p = await call(a, '', { fields: 'followers_count' });
  if (typeof p.followers_count !== 'number') return null;
  snapFb.run(a.ext_id, iso(Date.now()), p.followers_count);
  return p.followers_count;
}

/** The Page's posts in the period. What may be read depends on the permissions given, so it asks for less each time. */
async function fbPosts(a: Account, from: number): Promise<Post[]> {
  const core = 'id,message,created_time,permalink_url,shares';
  const likes = 'reactions.summary(total_count).limit(0)', comments = 'comments.summary(total_count).limit(0)';
  const tries = [[core, likes, comments, 'insights.metric(post_media_view)'], [core, likes, comments], [core, likes], [core]];
  for (const [i, fields] of tries.entries()) {
    try {
      const out: Post[] = [];
      let after = '';
      for (let page = 0; page < 4; page++) {
        const r = await call(a, '/published_posts', { fields: fields.join(','), limit: '50', since: String(Math.floor(from / 1000)), ...(after ? { after } : {}) });
        for (const p of r.data ?? []) {
          const views = p.insights?.data?.[0]?.values?.[0]?.value;
          out.push({
            platform: 'facebook', at: Date.parse(String(p.created_time).replace(/\+0000$/, 'Z')), text: p.message ?? '', url: p.permalink_url ?? '',
            views: typeof views === 'number' ? views : null,
            engagements: num(p.reactions?.summary?.total_count) + num(p.comments?.summary?.total_count) + num(p.shares?.count),
          });
        }
        after = r.paging?.next ? r.paging.cursors?.after ?? '' : '';
        if (!after) break;
      }
      return out;
    } catch (e) {
      const o = (e as SocialError).opts ?? {};
      if (o.auth || o.transient || i === tries.length - 1) throw e;
    }
  }
  return [];
}

async function facebook(days: number, want: number): Promise<Result> {
  const all = accountsOf('facebook');
  const a = all.find((x) => x.id === want) ?? all[0];
  if (!a) return { id: 'facebook', connected: false, top: [] };
  const base = { id: 'facebook' as const, connected: true, name: a.name, page: a.id, pages: all.map((x) => ({ id: x.id, name: x.name })) };
  return cached(`perf:fb:${a.ext_id}:${days}`, TTL, async (): Promise<Result> => {
    const now = Date.now(), from = now - days * DAY;
    const followers = await fbFollowers(a);
    let note = '';
    let views: Num | null = null, engagements: Num | null = null, daily: Platform['daily'] = null;
    const read = async (metric: string) => {
      const cur = await fbDaily(a, metric, from, now);
      if (!cur.length) return null;
      const prev = await fbDaily(a, metric, from - days * DAY, from).catch(() => []);
      return { cur, total: { value: sum(cur.map((v) => v.value)), prev: prev.length ? sum(prev.map((v) => v.value)) : null } };
    };
    try {
      const v = await read('page_media_view');
      if (v) {
        views = v.total;
        daily = { label: 'Views', dates: v.cur.map((x) => x.day), values: v.cur.map((x) => x.value) };
        // These are extras: Meta renames Page metrics often, and one that is gone must not take the rest with it.
        engagements = (await read('page_post_engagements').catch(() => null))?.total ?? null;
        for (const d of await fbDaily(a, 'page_follows', from, now).catch(() => [])) {
          if (d.value > 0 && d.day < iso(now)) db.prepare('INSERT OR IGNORE INTO fb_snapshots (page, day, followers) VALUES (?, ?, ?)').run(a.ext_id, d.day, d.value);
        }
      } else note = 'fb_small';
    } catch (e) {
      const o = (e as SocialError).opts ?? {};
      if (o.auth || o.transient) throw e;
      note = refused(e) ? 'fb_permission' : 'fb_small';
      if (note === 'fb_small') log('warn', `Facebook Page insights: ${(e as Error).message}`);
    }
    let posts: Post[] | null = null;
    try { posts = await fbPosts(a, from); } catch (e) { if ((e as SocialError).opts?.auth) throw e; }
    const snaps = db.prepare('SELECT day, followers FROM fb_snapshots WHERE page = ? AND day >= ? ORDER BY day').all(a.ext_id, iso(from)) as { day: string; followers: number }[];
    return {
      ...base, followers, gained: gainedFrom(snaps, iso(from)), views, daily,
      // Without Page insights, reactions, comments and shares on the period's posts are still known.
      engagements: engagements ?? (posts ? { value: sum(posts.map((p) => p.engagements)), prev: null } : null),
      posts: posts?.length ?? null, top: posts ?? [], ...(note ? { note } : {}),
    };
  }).catch((e) => ({ ...base, top: [], error: redact((e as Error).message) }));
}

// ---------------------------------------------------------------- LinkedIn profile (imported)

function linkedin(days: number): Result {
  const last = (db.prepare('SELECT MAX(day) d, MIN(day) f FROM li_daily').get() as { d: string | null; f: string | null });
  if (!last.d) return { id: 'linkedin', connected: false, top: [] };
  // The period ends where the file ended, not today: days after the last import are unknown, not zero.
  const end = Date.parse(last.d);
  const from = iso(end - (days - 1) * DAY), prevFrom = iso(end - (2 * days - 1) * DAY);
  const rows = db.prepare('SELECT * FROM li_daily WHERE day >= ? ORDER BY day').all(prevFrom) as { day: string; impressions: number | null; engagements: number | null; new_followers: number | null }[];
  const cur = rows.filter((r) => r.day >= from), prev = rows.filter((r) => r.day < from);
  const pair = (k: 'impressions' | 'engagements'): Num => ({ value: sum(cur.map((r) => num(r[k]))), prev: prev.length === days ? sum(prev.map((r) => num(r[k]))) : null });
  const posts = db.prepare('SELECT * FROM li_posts WHERE day >= ? AND day <= ?').all(from, last.d) as { url: string; day: string; impressions: number | null; engagements: number | null }[];
  const gained = cur.filter((r) => r.new_followers !== null);
  const name = (linkedinDb.prepare("select name from accounts where kind='member' order by id limit 1").get() as { name: string } | undefined)?.name;
  return {
    id: 'linkedin', connected: true, name: name || 'Your profile', followers: num(getSetting('li_followers')) || null,
    gained: gained.length ? { value: sum(gained.map((r) => r.new_followers!)), since: gained[0].day > from ? gained[0].day : null } : null,
    views: pair('impressions'), engagements: pair('engagements'),
    daily: { label: 'Impressions', dates: cur.map((r) => r.day), values: cur.map((r) => num(r.impressions)) },
    posts: null, until: last.d, importedAt: num(getSetting('li_imported_at')) || null,
    top: posts.map((p) => ({ platform: 'linkedin', at: Date.parse(p.day), text: textOf(p.url), url: p.url, views: p.impressions, engagements: num(p.engagements) })),
  };
}
/** The export has links only. A post published from here is recognised by the id in its link. */
function textOf(url: string): string {
  const id = /(\d{15,25})/.exec(url)?.[1];
  return id ? (linkedinDb.prepare("select text from posts where urn like ? limit 1").get(`%:${id}`) as { text: string } | undefined)?.text ?? '' : '';
}

/** Dates come as Excel numbers, ISO, or day and month in the order of the person's LinkedIn language. */
function dateReader(all: Cell[]): (c: Cell) => string | null {
  const parts = (c: Cell) => /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s*$/.exec(String(c ?? ''))?.slice(1).map(Number);
  const make = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? iso(t.getTime()) : null; };
  const as = (order: 'mdy' | 'dmy') => (c: Cell) => { const p = parts(c); return p ? (order === 'mdy' ? make(p[2], p[0], p[1]) : make(p[2], p[1], p[0])) : null; };
  // The days of an export follow each other, so the right order is the one that fits, over the shortest stretch.
  const score = (read: (c: Cell) => string | null) => {
    const t = all.filter((c) => parts(c)).map(read);
    if (t.includes(null)) return Infinity;
    const ms = t.map((x) => Date.parse(x!));
    return ms.length ? Math.max(...ms) - Math.min(...ms) : 0;
  };
  const text = score(as('dmy')) < score(as('mdy')) ? as('dmy') : as('mdy');
  return (c) => {
    if (typeof c === 'number') return c > 36_000 && c < 75_000 ? iso((Math.floor(c) - 25_569) * DAY) : null;
    const s = /^\s*(\d{4}-\d{2}-\d{2})/.exec(String(c ?? ''));
    return s ? (Number.isNaN(Date.parse(s[1])) ? null : s[1]) : text(c);
  };
}
const count = (c: Cell | undefined) => { if (typeof c === 'number') return Math.max(0, Math.round(c)); const s = String(c ?? '').replace(/[,\s\u00a0]/g, ''); return /^\d+$/.test(s) ? Number(s) : null; };

export class ImportError extends Error {}

/** Saves a LinkedIn analytics export. Importing again adds new days and updates the ones already known. */
export function importLinkedIn(file: Buffer): { days: number; posts: number; from: string; to: string } {
  let book: Map<string, Cell[][]>;
  try { book = readXlsx(file); } catch { throw new ImportError('This is not an Excel (.xlsx) file. Choose the file LinkedIn downloaded, without changing it.'); }
  const sheet = (re: RegExp) => [...book].find(([n]) => re.test(n.trim()))?.[1] ?? [];
  const label = (c: Cell | undefined) => String(c ?? '').trim().toLowerCase();
  const table = (rows: Cell[][], first: RegExp) => { const i = rows.findIndex((r) => r.some((c) => first.test(label(c)))); return i < 0 ? null : { head: rows[i].map(label), rows: rows.slice(i + 1) }; };

  const eng = table(sheet(/^engagement$/i), /^date$/), fol = table(sheet(/^followers$/i), /^date$/), best = table(sheet(/^top posts$/i), /^post url$/);
  const cImp = eng?.head.indexOf('impressions') ?? -1, cEng = eng?.head.indexOf('engagements') ?? -1;
  if (!eng || cImp < 0) throw new ImportError('This does not look like a LinkedIn analytics export. On LinkedIn open Analytics, then Post impressions, and press Export. LinkedIn has to be set to English.');
  const dCol = eng.head.indexOf('date');
  const read = dateReader(eng.rows.map((r) => r[dCol] ?? null));
  const daily = eng.rows.flatMap((r) => { const day = read(r[dCol] ?? null); return day ? [{ day, impressions: count(r[cImp]) ?? 0, engagements: cEng < 0 ? null : count(r[cEng]) ?? 0 }] : []; });
  if (!daily.length) throw new ImportError('There are no days in this file. Choose a longer period on LinkedIn and export again.');

  const posts = new Map<string, { day: string; impressions: number | null; engagements: number | null }>();
  // Two lists side by side: the best posts by engagements, and by impressions.
  best?.head.forEach((h, c) => {
    if (h !== 'post url') return;
    const metric = best.head[c + 2] === 'impressions' ? 'impressions' : best.head[c + 2] === 'engagements' ? 'engagements' : null;
    if (!metric) return;
    for (const r of best.rows) {
      const url = String(r[c] ?? '').trim(), day = read(r[c + 1] ?? null);
      if (!/^https:\/\/([\w-]+\.)?linkedin\.com\//.test(url) || !day) continue;
      const p = posts.get(url) ?? { day, impressions: null, engagements: null };
      p[metric] = count(r[c + 2]);
      posts.set(url, p);
    }
  });
  const days = daily.map((d) => d.day).sort();
  const newest = days.at(-1)! >= ((db.prepare('SELECT MAX(day) d FROM li_daily').get() as { d: string | null }).d ?? '');

  db.transaction(() => {
    const putDay = db.prepare(`INSERT INTO li_daily (day, impressions, engagements) VALUES (?, ?, ?)
      ON CONFLICT(day) DO UPDATE SET impressions = excluded.impressions, engagements = COALESCE(excluded.engagements, engagements)`);
    for (const d of daily) putDay.run(d.day, d.impressions, d.engagements);
    if (fol) {
      const c = fol.head.indexOf('date'), n = fol.head.indexOf('new followers');
      const put = db.prepare('UPDATE li_daily SET new_followers = ? WHERE day = ?');
      if (n >= 0) for (const r of fol.rows) { const day = read(r[c] ?? null), v = count(r[n]); if (day && v !== null) put.run(v, day); }
    }
    // A short export counts only that stretch for a post, so the larger number is the better one.
    const putPost = db.prepare(`INSERT INTO li_posts (url, day, impressions, engagements) VALUES (?, ?, ?, ?)
      ON CONFLICT(url) DO UPDATE SET impressions = NULLIF(MAX(COALESCE(impressions, -1), COALESCE(excluded.impressions, -1)), -1), engagements = NULLIF(MAX(COALESCE(engagements, -1), COALESCE(excluded.engagements, -1)), -1)`);
    for (const [url, p] of posts) putPost.run(url, p.day, p.impressions, p.engagements);
    const total = sheet(/^followers$/i).find((r) => /^total followers/.test(label(r[0])));
    const followers = count(total?.slice(1).find((c) => count(c) !== null));
    if (newest && followers !== null) setSetting('li_followers', String(followers));
    setSetting('li_imported_at', String(Date.now()));
  })();
  log('info', `LinkedIn analytics imported: ${daily.length} days, ${posts.size} posts`);
  return { days: daily.length, posts: posts.size, from: days[0], to: days.at(-1)! };
}
export function clearLinkedIn(): void {
  db.exec('DELETE FROM li_daily; DELETE FROM li_posts;');
  setSetting('li_followers', '');
  setSetting('li_imported_at', '');
}

// ---------------------------------------------------------------- all together

let refreshedAt = 0;
export async function performanceView(days: number, page: number, fresh: boolean) {
  if (fresh && Date.now() - refreshedAt > 60_000) { refreshedAt = Date.now(); clearInsightsCache(); }
  const safe = (id: Platform['id'], p: Promise<Result>) => p.catch((e): Result => ({ id, connected: true, top: [], error: redact((e as Error).message) }));
  const found = await Promise.all([
    ...(appEnabled('dm') || appEnabled('scheduler') ? [safe('instagram', instagram(days))] : []),
    ...(appEnabled('facebook') ? [safe('facebook', facebook(days, page))] : []),
    ...(appEnabled('linkedin') ? [safe('linkedin', Promise.resolve().then(() => linkedin(days)))] : []),
  ]);
  const top = found.flatMap((p) => p.top).sort((a, b) => b.engagements - a.engagements || num(b.views) - num(a.views)).slice(0, 10);
  return { days, platforms: found.map(({ top: _top, ...p }) => p), top };
}

/** Facebook keeps no follower history for small Pages, so it is counted here. */
export function startPerformance(): void {
  const run = async () => { for (const a of accountsOf('facebook')) await fbFollowers(a).catch(() => null); };
  setTimeout(() => void run(), 20_000).unref();
  setInterval(() => void run(), 6 * 3600_000).unref();
}

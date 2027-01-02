/**
 * Team members of the owner's dashboard (main instance only). The owner invites someone by email and chooses, per app,
 * what they may do. They sign in with Google or with a link we email them; there is no password to share.
 *
 * Everything is closed unless listed in `allowed()`: teamGate runs before every route, and a member's session counts as
 * "signed in" (see isLoggedIn) only for a request the gate has let through.
 */
import crypto from 'node:crypto';
import express, { type Request, type RequestHandler } from 'express';
import { APPS, managed } from './apps.js';
import { sessionMemberId, startSession } from './auth.js';
import { config, googleConfigured } from './config.js';
import { db, log, redact } from './db.js';
import { emailAllowed } from './google.js';
import './linkedin/config.js'; // before its database: it looks at whether one exists
import linkedinDb from './linkedin/db.js';
import './social/store.js'; // creates social_posts
import { mailConfigured, notifyOwner, sendMail } from './mail.js';
import { syncTeams } from './workspaces.js';

export const POST_APPS = ['instagram', 'facebook', 'linkedin', 'reddit'] as const;
export type PostApp = (typeof POST_APPS)[number];
/** Posting: 0 no access, 1 every post waits for the owner's approval, 2 posts go out by themselves. */
export type Level = 0 | 1 | 2;
export type Perms = Record<PostApp, Level> & { others: boolean; inbox: boolean; automations: boolean; insights: boolean; telegram: boolean };
const EXTRAS = ['others', 'inbox', 'automations', 'insights', 'telegram'] as const;

db.exec(`
CREATE TABLE IF NOT EXISTS team_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  perms TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  token_hash TEXT,                        -- the invite or sign-in link; only its hash is kept
  token_until INTEGER NOT NULL DEFAULT 0,
  token_private INTEGER NOT NULL DEFAULT 0, -- only the member was sent this link, so using it proves the address
  mailed_at INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER,
  seen_at INTEGER,
  created_at INTEGER NOT NULL
);`);
if (!(db.prepare('PRAGMA table_info(team_members)').all() as { name: string }[]).some((c) => c.name === 'token_private')) db.exec('ALTER TABLE team_members ADD COLUMN token_private INTEGER NOT NULL DEFAULT 0');
// Who wrote a post (null: the owner), and why it was sent back.
for (const t of ['posts', 'social_posts']) {
  const have = new Set((db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name));
  if (!have.has('created_by')) db.exec(`ALTER TABLE ${t} ADD COLUMN created_by INTEGER`);
  if (!have.has('review_note')) db.exec(`ALTER TABLE ${t} ADD COLUMN review_note TEXT`);
}

interface Row { id: number; email: string; name: string; perms: string; active: number; token_until: number; token_private: number; mailed_at: number; joined_at: number | null; seen_at: number | null; created_at: number }
export interface Member { id: number; email: string; name: string; perms: Perms }

export function cleanPerms(v: any): Perms {
  const p = {} as Perms;
  for (const a of POST_APPS) p[a] = ([1, 2].includes(Number(v?.[a])) ? Number(v[a]) : 0) as Level;
  for (const k of EXTRAS) p[k] = v?.[k] === true;
  return p;
}
const toMember = (r: Row): Member => ({ id: r.id, email: r.email, name: r.name, perms: cleanPerms(JSON.parse(r.perms)) });

const CACHE = Symbol('team');
/** The signed-in team member, or null for the owner and visitors. Read from the database on every request, so changes apply at once. */
export function teamMember(req: Request): Member | null {
  const known = (req as any)[CACHE];
  if (known !== undefined) return known;
  const id = managed() ? null : sessionMemberId(req);
  const row = id ? (db.prepare('SELECT * FROM team_members WHERE id = ? AND active = 1').get(id) as Row | undefined) : undefined;
  if (row && Date.now() - (row.seen_at ?? 0) > 5 * 60_000) db.prepare('UPDATE team_members SET seen_at = ? WHERE id = ?').run(Date.now(), row.id);
  return ((req as any)[CACHE] = row ? toMember(row) : null);
}

/** For a new or changed post: who wrote it, and whether it goes out or waits for approval. */
export function postStamp(req: Request, app: PostApp): { created_by: number | null; status: 'scheduled' | 'review' } {
  return stampFor(teamMember(req), app);
}
export const stampFor = (m: Member | null, app: PostApp): { created_by: number | null; status: 'scheduled' | 'review' } => ({ created_by: m?.id ?? null, status: m && m.perms[app] < 2 ? 'review' : 'scheduled' });
export function memberById(id: number): Member | null {
  const r = db.prepare('SELECT * FROM team_members WHERE id = ? AND active = 1').get(id) as Row | undefined;
  return r ? toMember(r) : null;
}
/** Tells the owner, at most once per post every 10 minutes, that something waits for them. */
const told = new Map<string, number>();
export function tellReview(req: Request, app: PostApp, id: number, text: string): void {
  tellReviewFor(teamMember(req), app, id, text);
}
export function tellReviewFor(m: Member | null, app: PostApp, id: number, text: string): void {
  const key = `${app}:${id}`;
  if (!m || m.perms[app] === 2 || (told.get(key) ?? 0) > Date.now() - 600_000) return;
  for (const [k, t] of told) if (t < Date.now() - 600_000) told.delete(k);
  told.set(key, Date.now());
  void notifyOwner(`${m.name} sent a post for approval`, `${NAMES[app]}: ${text.trim().slice(0, 300) || '(no text)'}\n\nApprove or send it back:\n${config.baseUrl}/team`, { tag: 'team' });
}
const NAMES: Record<PostApp, string> = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', reddit: 'Reddit' };

// ---------- what a member may call ----------

type Rule = true | false | string; // a string is the reason shown to them
function allowed(m: Member, method: string, path: string): Rule {
  const p = m.perms;
  const get = method === 'GET' || method === 'HEAD';
  if (get && ['/api/apps', '/api/shell', '/api/workspaces'].includes(path)) return true;
  if (method === 'POST' && path === '/api/workspaces/open') return true; // their own account elsewhere

  const write = (app: PostApp, table: 'posts' | 'social_posts', rest: string): Rule => {
    if (rest === '' && method === 'POST') return true;
    const id = /^\/(\d+)(\/reschedule|\/posted)?$/.exec(rest);
    if (!id || !(id[2] ? method === 'POST' : ['PUT', 'DELETE'].includes(method))) return false;
    const row = db.prepare(`SELECT created_by${table === 'social_posts' ? ', platform' : ''} FROM ${table} WHERE id = ?`).get(Number(id[1])) as { created_by: number | null; platform?: string } | undefined;
    if (!row || (row.platform && row.platform !== app)) return 'That post no longer exists';
    return p.others || row.created_by === m.id ? true : 'You can only change your own posts';
  };

  if (p.instagram) {
    if (get && (path === '/api/posts' || path === '/api/calendar')) return true;
    if (path.startsWith('/api/posts')) return write('instagram', 'posts', path.slice(10));
  }
  if ((p.instagram || p.facebook || p.reddit) && method === 'POST' && path === '/api/upload') return true;
  for (const app of ['facebook', 'reddit'] as const) {
    const base = `/${app}/api`;
    if (!p[app] || !path.startsWith(`${base}/`)) continue;
    if (get && ['/state', '/posts', '/calendar', '/flairs'].includes(path.slice(base.length))) return true;
    if (path.startsWith(`${base}/posts`)) return write(app, 'social_posts', path.slice(base.length + 6));
  }
  if (p.inbox) {
    if (get && (path === '/api/inbox' || /^\/api\/contacts(\/\d+\/messages)?$/.test(path))) return true;
    if (method === 'PUT' && /^\/api\/contacts\/\d+$/.test(path)) return true;
    if ((['GET', 'POST'].includes(method) && path === '/api/orders') || (['PUT', 'DELETE'].includes(method) && /^\/api\/orders\/\d+$/.test(path))) return true;
    if (method === 'POST' && /^\/api\/contacts\/\d+\/(send|pause)$/.test(path)) return true;
  }
  if (p.automations) {
    if (/^\/api\/(rules|flows)(\/[\w-]+){0,2}$/.test(path)) return true;
    if ((get && path === '/api/media') || (method === 'POST' && (path === '/api/media/refresh' || path === '/api/upload'))) return true;
  }
  if (p.telegram && method === 'POST' && path === '/api/telegram/link') return true; // their own link only
  if (p.insights && get && /^\/api\/(insights(\/instagram)?|report|performance)$/.test(path)) return true;
  return false;
}

/** Paths that answer everyone, signed in or not. */
const OPEN = /^\/api\/(session|login|logout|trial(\/\w+)?|team\/(join|link))$/;

export const teamGate: RequestHandler = (req, res, next) => {
  const m = teamMember(req);
  if (!m) return next();
  const path = req.path.length > 1 ? req.path.replace(/\/$/, '') : req.path;
  if (OPEN.test(path)) return next();
  const isApi = /^(\/\w+)?\/api(\/|$)/i.test(path);
  // The LinkedIn section has its own sign-in: it asks teamMember() and applies the same levels itself.
  if (/^\/linkedin\/api\//.test(path) && m.perms.linkedin) return next();
  const ok = isApi ? allowed(m, req.method, path) : false;
  if (ok === true) {
    (req as any).teamAllowed = true;
    return next();
  }
  if (isApi) return void res.status(403).json({ error: ok || 'You do not have access to this. Ask the owner of this workspace.' });
  // Connecting accounts is for the owner; other pages are plain files that load their data through the API above.
  if (/^\/((facebook|reddit|linkedin)\/)?auth\/(?!(google|workspace)(\/|$))/i.test(path)) return void res.redirect('/');
  next();
};

/** The apps a member sees on the home page. */
export function memberApps(m: Member, on: Record<string, boolean>): Record<string, boolean> {
  const p = m.perms;
  const can: Record<string, boolean> = { dm: p.inbox || p.automations || p.insights, scheduler: !!p.instagram, linkedin: !!p.linkedin, facebook: !!p.facebook, reddit: !!p.reddit };
  return Object.fromEntries(APPS.map((a) => [a, !!on[a] && !!can[a]]));
}

// ---------- links ----------

const sha = (v: string) => crypto.createHash('sha256').update(v).digest('hex');
const byId = (id: unknown) => db.prepare('SELECT * FROM team_members WHERE id = ?').get(Number(id)) as Row | undefined;
function newLink(id: number, ttl: number, onlyThem = false): string {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('UPDATE team_members SET token_hash = ?, token_until = ?, token_private = ? WHERE id = ?').run(sha(token), Date.now() + ttl, onlyThem ? 1 : 0, id);
  return `${config.baseUrl}/#join=${token}`; // after the #, so it never reaches a server log
}
const describe = (p: Perms): string => {
  const out = POST_APPS.filter((a) => p[a]).map((a) => `- ${NAMES[a]}: ${p[a] === 2 ? 'write and publish posts' : 'write posts, the owner approves them'}`);
  if (p.others) out.push("- Change other people's posts");
  if (p.inbox) out.push('- Instagram inbox: read and answer messages');
  if (p.automations) out.push('- Instagram automations');
  if (p.insights) out.push('- Results on Instagram, Facebook and LinkedIn');
  if (p.telegram) out.push('- Schedule posts from Telegram (connect it from your account menu)');
  return out.join('\n');
};
async function invite(r: Row): Promise<{ link: string; emailed: boolean; emailError: string }> {
  const link = newLink(r.id, 7 * 86400_000);
  if (!mailConfigured()) return { link, emailed: false, emailError: 'Email is not set up on this server' };
  try {
    await sendMail({
      to: r.email, tag: 'invite', subject: 'You have been invited to a team on Autopilot',
      text: `Hi ${r.name},\n\nYou can now work on ${new URL(config.baseUrl).host}:\n\n${describe(toMember(r).perms)}\n\nOpen this link to sign in. It works once, for 7 days:\n${link}\n${googleConfigured() ? `\nLater you can sign in with Google (${r.email}) at ${config.baseUrl}\n` : ''}\nPlease do not forward this email.`,
    });
    return { link, emailed: true, emailError: '' };
  } catch (e) {
    return { link, emailed: false, emailError: redact((e as Error).message) };
  }
}

/** Called by Google sign-in: an active member with this confirmed address, or undefined. */
export function memberByEmail(email: string): Member | undefined {
  if (managed()) return undefined;
  const r = db.prepare('SELECT * FROM team_members WHERE email = ? AND active = 1').get(email.toLowerCase()) as Row | undefined;
  return r && toMember(r);
}
export const allMembers = (): Member[] => (db.prepare('SELECT * FROM team_members WHERE active = 1').all() as Row[]).map(toMember);
export function joined(id: number): void {
  db.prepare('UPDATE team_members SET joined_at = COALESCE(joined_at, ?), token_hash = NULL WHERE id = ?').run(Date.now(), id);
}

const hits = new Map<string, { n: number; reset: number }>();
function limited(ip: string): boolean {
  const now = Date.now();
  for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  const h = hits.get(ip) ?? { n: 0, reset: now + 3600_000 };
  h.n++;
  hits.set(ip, h);
  return h.n > 20;
}

export const teamPublic = express.Router();
teamPublic.post('/join', (req, res) => {
  const t = typeof req.body?.token === 'string' ? req.body.token : '';
  if (limited(req.ip ?? '')) return void res.status(429).json({ error: 'Too many attempts. Try again in an hour.' });
  const r = !managed() && /^[\w-]{43}$/.test(t) ? (db.prepare('SELECT * FROM team_members WHERE token_hash = ? AND token_until > ? AND active = 1').get(sha(t), Date.now()) as Row | undefined) : undefined;
  if (!r) return void res.status(410).json({ error: 'This link was already used or has expired. Ask for a new one.' });
  joined(r.id);
  startSession(req, res, { method: 'link', email: r.email, name: r.name, member: r.id, verified: !!r.token_private });
  res.json({ ok: true });
});
// The answer never says whether an address is on the team.
teamPublic.post('/link', (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  if (limited(req.ip ?? '')) return void res.status(429).json({ error: 'Too many attempts. Try again in an hour.' });
  const r = !managed() && mailConfigured() ? (db.prepare('SELECT * FROM team_members WHERE email = ? AND active = 1').get(email) as Row | undefined) : undefined;
  if (r && Date.now() - r.mailed_at > 60_000) {
    db.prepare('UPDATE team_members SET mailed_at = ? WHERE id = ?').run(Date.now(), r.id);
    sendMail({ to: r.email, tag: 'invite', subject: 'Your sign-in link for Autopilot', text: `Hi ${r.name},\n\nOpen this link to sign in. It works once, for 30 minutes:\n${newLink(r.id, 30 * 60_000, true)}\n\nIf you did not ask for it, ignore this email.` })
      .catch((e) => log('warn', `Team sign-in link: ${redact((e as Error).message)}`));
  }
  res.json({ ok: true });
});
export const hasTeam = () => !managed() && mailConfigured() && !!db.prepare('SELECT 1 FROM team_members WHERE active = 1 LIMIT 1').get();

// ---------- owner ----------

class Bad extends Error { constructor(message: string, readonly status = 400) { super(message); } }
const wrap = (fn: (req: Request) => unknown): RequestHandler => async (req, res) => {
  try {
    res.json((await fn(req)) ?? overview());
  } catch (e) {
    if (!(e instanceof Bad)) log('error', `Team: ${redact((e as Error).message)}`);
    res.status(e instanceof Bad ? e.status : 500).json({ error: e instanceof Bad ? e.message : 'Something went wrong' });
  }
};
const text = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const find = (req: Request): Row => byId(req.params.id) ?? (() => { throw new Bad('No such team member', 404); })();
const signOut = (id: number) => db.prepare('DELETE FROM sessions WHERE member_id = ?').run(id);
function readPerms(v: unknown): Perms {
  const p = cleanPerms(v);
  if (!POST_APPS.some((a) => p[a]) && !p.inbox && !p.automations && !p.insights) throw new Bad('Choose at least one thing they can do');
  return p;
}

interface Waiting { app: PostApp; id: number; at: number; text: string; author: string; type: string; media: { url: string; kind: string }[]; target: string; edit: string }
function waiting(): Waiting[] {
  const names = new Map((db.prepare('SELECT id, name FROM team_members').all() as { id: number; name: string }[]).map((m) => [m.id, m.name]));
  const by = (id: number | null) => (id ? names.get(id) ?? 'Removed member' : 'You');
  const ig = (db.prepare("SELECT * FROM posts WHERE status = 'review' AND review_note IS NULL").all() as any[]).map((p) => ({
    app: 'instagram' as const, id: p.id, at: p.scheduled_at, text: p.caption, author: by(p.created_by), type: String(p.type).toLowerCase(), media: JSON.parse(p.media), target: '', edit: `/scheduler/#posts/edit/${p.id}` }));
  const so = (db.prepare("SELECT p.*, a.name AS account_name FROM social_posts p LEFT JOIN social_accounts a ON a.id = p.account_id WHERE p.status = 'review' AND p.review_note IS NULL").all() as any[]).map((p) => ({
    app: p.platform as PostApp, id: p.id, at: p.scheduled_at, text: [p.title, p.text, p.link].filter(Boolean).join('\n'), author: by(p.created_by), type: p.type, media: JSON.parse(p.media),
    target: p.platform === 'facebook' ? p.account_name ?? '' : `r/${p.subreddit}`, edit: `/${p.platform}/#edit/${p.id}` }));
  const li = (linkedinDb.prepare("select p.*, u.name as author, a.name as account from posts p left join users u on u.id = p.created_by left join accounts a on a.id = p.account_id where p.status = 'review' and p.review_note is null").all() as any[]).map((p) => ({
    app: 'linkedin' as const, id: p.id, at: p.when_at, text: p.text, author: p.author ?? 'Removed member', type: p.type, target: p.account ?? '', edit: `/linkedin/?edit=${p.id}`,
    media: p.type === 'image' ? (JSON.parse(p.media_json || '[]') as { id: number }[]).map((m) => ({ url: `/linkedin/api/media/${m.id}`, kind: 'image' })) : [] }));
  return [...ig, ...so, ...li].sort((a, b) => a.at - b.at);
}
export const waitingCount = (): number => waiting().length;

function overview() {
  const rows = db.prepare('SELECT * FROM team_members ORDER BY created_at').all() as Row[];
  return {
    google: googleConfigured(), mail: mailConfigured(),
    members: rows.map((r) => ({ ...toMember(r), active: !!r.active, joined: !!r.joined_at, seenAt: r.seen_at, createdAt: r.created_at })),
    waiting: waiting(),
  };
}

export const teamRouter = express.Router();
teamRouter.use((_req, res, next) => (managed() ? void res.status(404).json({ error: 'Not found' }) : next()));
// After any change to the team, the instances of people on it hear about it.
teamRouter.use((req, res, next) => {
  if (req.method !== 'GET') res.on('finish', () => void syncTeams());
  next();
});
teamRouter.get('/', wrap(() => overview()));
teamRouter.post('/', wrap(async (req) => {
  const email = text(req.body?.email, 201).toLowerCase();
  const name = text(req.body?.name, 60);
  if (!name) throw new Bad('Enter their name');
  if (email.length > 200 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/.test(email)) throw new Bad('Check the email address');
  if (emailAllowed(email)) throw new Bad('That address already signs in as an owner of this dashboard');
  if (db.prepare('SELECT 1 FROM team_members WHERE email = ?').get(email)) throw new Bad('That address is already on your team', 409);
  const perms = readPerms(req.body?.perms);
  const id = db.prepare('INSERT INTO team_members (email, name, perms, created_at) VALUES (?, ?, ?, ?)').run(email, name, JSON.stringify(perms), Date.now()).lastInsertRowid;
  log('info', `Team member added: ${name}`);
  return { ...overview(), invite: { name, email, ...(await invite(byId(id)!)) } };
}));
teamRouter.put('/:id', wrap((req) => {
  const r = find(req);
  const b = req.body ?? {};
  const name = b.name === undefined ? r.name : text(b.name, 60);
  if (!name) throw new Bad('Enter their name');
  const perms = b.perms === undefined ? r.perms : JSON.stringify(readPerms(b.perms));
  const active = b.active === undefined ? r.active : b.active ? 1 : 0;
  db.prepare('UPDATE team_members SET name = ?, perms = ?, active = ? WHERE id = ?').run(name, perms, active, r.id);
  if (!active) signOut(r.id);
  log('info', `Team member ${name}: ${active === r.active ? 'permissions changed' : active ? 'access restored' : 'access paused'}`);
}));
teamRouter.post('/:id/link', wrap(async (req) => {
  const r = find(req);
  if (!r.active) throw new Bad('Restore their access first');
  return { ...overview(), invite: { name: r.name, email: r.email, ...(await invite(r)) } };
}));
teamRouter.delete('/:id', wrap((req) => {
  const r = find(req);
  signOut(r.id);
  db.prepare('DELETE FROM tg_users WHERE member_id = ?').run(r.id);
  db.prepare('DELETE FROM tg_codes WHERE member_id = ?').run(r.id);
  db.prepare('DELETE FROM team_members WHERE id = ?').run(r.id);
  log('info', `Team member removed: ${r.name}`);
}));

teamRouter.post('/review/:app/:id', wrap(async (req) => {
  const app = req.params.app as PostApp;
  const id = Number(req.params.id);
  const post = waiting().find((w) => w.app === app && w.id === id);
  if (!post) throw new Bad('This post is no longer waiting', 409);
  const approve = req.body?.approve === true;
  const note = approve ? null : text(req.body?.note, 300) || 'Please change this post';
  const now = Date.now();
  // Its time may have passed while it waited: then it goes out now.
  const at = Math.max(post.at, now);
  const store = app === 'linkedin' ? linkedinDb : db;
  const table = app === 'instagram' || app === 'linkedin' ? 'posts' : 'social_posts';
  const when = app === 'linkedin' ? 'when_at = @at, attempts = 0' : app === 'instagram' ? 'scheduled_at = @at' : 'scheduled_at = @at, next_attempt_at = @at, attempts = 0';
  const done = approve
    ? store.prepare(`UPDATE ${table} SET status = 'scheduled', ${when}, error = NULL, review_note = NULL WHERE id = @id AND status = 'review'`).run({ at, id })
    : store.prepare(`UPDATE ${table} SET review_note = @note, error = @error WHERE id = @id AND status = 'review'`).run({ note, error: `Sent back: ${note}`, id });
  if (!done.changes) throw new Bad('This post is no longer waiting', 409);
  log('info', `${NAMES[app]} post by ${post.author} ${approve ? 'approved' : 'sent back'}`);
  const author = app === 'linkedin'
    ? (linkedinDb.prepare('select u.email from posts p join users u on u.id = p.created_by where p.id = ?').get(id) as { email: string } | undefined)?.email
    : byId((db.prepare(`SELECT created_by FROM ${table} WHERE id = ?`).get(id) as { created_by: number | null }).created_by)?.email;
  if (author && mailConfigured() && memberByEmail(author)) {
    sendMail({ to: author, tag: 'team', subject: approve ? `Your ${NAMES[app]} post was approved` : `Your ${NAMES[app]} post needs a change`, text: `${approve ? `It goes out ${at > now ? 'at the time you picked' : 'now'}.` : `Note: ${note}\n\nEdit it here and it goes back for approval:\n${config.baseUrl}${post.edit}`}\n\n"${post.text.slice(0, 200)}"` })
      .catch((e) => log('warn', `Team email: ${redact((e as Error).message)}`));
  }
}));

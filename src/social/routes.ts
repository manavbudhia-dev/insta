/** Dashboard API and login for the Facebook and Reddit schedulers, mounted at /facebook and /reddit. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { checkToken, isLoggedIn, makeToken } from '../auth.js';
import { postStamp, teamMember, tellReview } from '../team.js';
import { config } from '../config.js';
import { db, log, redact, setSetting } from '../db.js';
import { alertRecipients, mailConfigured } from '../mail.js';
import { seal } from '../vault.js';
import { FB_PERMISSIONS, fbAuthorizeUrl, fbConfigId, fbExchangeCode, fbLoginReady, fbRedirectUri, findPages, savePage } from './facebook.js';
import { rdAccount, rdAuthorizeUrl, rdClientId, rdConnect, rdFlairs, rdReady, rdRedirectUri, submitUrl } from './reddit.js';
import { account, accountsOf, PLATFORM_NAMES, SocialError, type Platform, type SocialPost } from './store.js';

const PAGE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'social', 'index.html');

export class SocialUserError extends Error {}
const BadRequest = SocialUserError;
const bad = (msg: string): never => {
  throw new BadRequest(msg);
};
const h = (fn: (req: Request, res: Response) => unknown) => async (req: Request, res: Response) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out ?? { ok: true });
  } catch (e) {
    if (e instanceof BadRequest) return void res.status(400).json({ error: e.message });
    if (e instanceof SocialError) return void res.status(502).json({ error: redact(e.message) });
    log('error', `API ${req.method} ${req.originalUrl.split('?')[0]} failed: ${(e as Error).message}`);
    res.status(500).json({ error: 'Something went wrong. The details are in the Logs.' });
  }
};

/** "r/India", "/r/india/", a full address or "u/name" → the name Reddit uses ("India", "u_name"). */
export function parseSubreddit(raw: unknown): string {
  const s = String(raw ?? '').trim().replace(/^https?:\/\/(www\.|old\.)?reddit\.com/i, '').replace(/^\/+|\/+$/g, '');
  const user = /^(?:u|user)\/([\w-]{3,20})$/i.exec(s);
  if (user) return `u_${user[1]}`;
  const sub = /^(?:r\/)?([A-Za-z0-9_][\w-]{1,22})$/i.exec(s);
  return sub ? sub[1] : bad('Write the community as r/name (or u/yourname for your own profile)');
}

function linkOf(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (/^https?:$/.test(u.protocol) && s.length <= 2000) return u.href;
  } catch {
    /* not an address */
  }
  return bad('The link must start with https://');
}

function input(platform: Platform, b: any) {
  const text = String(b.text ?? '').trim();
  const title = String(b.title ?? '').trim();
  const link = linkOf(b.link);
  const media = (Array.isArray(b.media) ? b.media : [])
    .map((m: any) => ({ url: String(m?.url ?? ''), kind: m?.kind === 'video' ? 'video' : 'image' }))
    .filter((m: any) => /^https?:\/\/\S+$/.test(m.url));
  const at = Number(b.scheduled_at);
  if (!Number.isFinite(at)) bad('Pick a date and time');
  if (at < Date.now() - 5 * 60_000) bad('Pick a time in the future');
  const videos = media.filter((m: any) => m.kind === 'video').length;
  if (link && media.length) bad('A post can have a link or photos/video, not both. Put the link in the text instead.');
  const row = {
    platform, account_id: null as number | null, subreddit: null as string | null, title: '', text, link, media: JSON.stringify(media),
    type: videos ? 'video' : media.length ? 'image' : link ? 'link' : 'text', flair_id: null as string | null, flair_text: null as string | null, nsfw: 0, scheduled_at: Math.floor(at),
  };
  if (platform === 'facebook') {
    const a = account(Number(b.account_id));
    if (a?.platform !== 'facebook') bad('Choose a Facebook Page');
    row.account_id = a!.id;
    if (!text && !media.length && !link) bad('Write something, or add a photo, video or link');
    if (text.length > 60_000) bad('The text is too long for Facebook');
    if (videos && media.length > 1) bad('A Facebook post can hold one video, or up to 10 photos');
    if (media.length > 10) bad('Add up to 10 photos');
  } else {
    row.subreddit = parseSubreddit(b.subreddit);
    row.title = title;
    if (!title) bad('Reddit posts need a title');
    if ([...title].length > 300) bad('Reddit titles can be at most 300 characters');
    if (text.length > 40_000) bad('Reddit text can be at most 40,000 characters');
    if (link && text) bad('A Reddit post is either a link or text. Clear one of them.');
    if (videos || media.length > 1) bad('Add one image. For video or galleries, post on Reddit directly.');
    row.flair_id = b.flair_id ? String(b.flair_id).slice(0, 60) : null;
    row.flair_text = row.flair_id ? String(b.flair_text ?? '').slice(0, 64) : null;
    row.nsfw = b.nsfw ? 1 : 0;
  }
  return row;
}

const view = (p: SocialPost & { account_name?: string | null }) => ({
  ...p, media: JSON.parse(p.media), nsfw: !!p.nsfw,
  target: p.platform === 'facebook' ? p.account_name ?? 'Disconnected Page' : p.subreddit!.startsWith('u_') ? `u/${p.subreddit!.slice(2)}` : `r/${p.subreddit}`,
  ...(p.platform === 'reddit' ? { submit_url: submitUrl(p) } : {}),
});
const SELECT = 'SELECT p.*, a.name AS account_name FROM social_posts p LEFT JOIN social_accounts a ON a.id = p.account_id';

/** Deletes a removed post's uploads, unless another post still uses the same file. */
function removeMedia(json: string): void {
  for (const m of JSON.parse(json) as { url: string }[]) {
    const file = m.url.startsWith(`${config.baseUrl}/media/`) ? m.url.slice(`${config.baseUrl}/media/`.length) : '';
    if (!/^[0-9a-f]{32}\.(jpg|mp4|mov)$/.test(file)) continue;
    const used = db.prepare("SELECT 1 FROM posts WHERE instr(media, @f) UNION SELECT 1 FROM social_posts WHERE instr(media, @f) LIMIT 1").get({ f: file });
    if (!used) fs.rm(path.join(config.dataDir, 'media', file), { force: true }, () => {});
  }
}

export function createSocialPost(platform: Platform, b: any, st: { status: string; created_by: number | null }): number {
  const p = input(platform, b);
  return Number(db.prepare(`INSERT INTO social_posts (platform, account_id, subreddit, type, title, text, link, media, flair_id, flair_text, nsfw, scheduled_at, next_attempt_at, created_at, status, created_by)
    VALUES (@platform, @account_id, @subreddit, @type, @title, @text, @link, @media, @flair_id, @flair_text, @nsfw, @scheduled_at, @scheduled_at, @now, @status, @created_by)`).run({ ...p, ...st, now: Date.now() }).lastInsertRowid);
}

export function createSocialApp(platform: Platform): express.Router {
  const r = express.Router();
  const name = PLATFORM_NAMES[platform];
  r.get('/', (_req, res) => res.sendFile(PAGE));

  // ---------- connecting ----------
  r.get('/auth/connect', (req, res) => {
    if (!isLoggedIn(req)) return void res.redirect('/');
    const ready = platform === 'facebook' ? fbLoginReady() : rdReady();
    if (!ready) return void res.redirect(`/${platform}/#settings`);
    const state = makeToken(`oauth-${platform}`, 10 * 60_000);
    res.redirect(platform === 'facebook' ? fbAuthorizeUrl(state) : rdAuthorizeUrl(state));
  });
  // Arrives without the session cookie (SameSite=Strict); the signed state proves a signed-in admin started it.
  r.get('/auth/callback', async (req, res) => {
    const fail = (msg: string) => res.redirect(`/${platform}/?error=${encodeURIComponent(msg.slice(0, 300))}#settings`);
    if (!checkToken(`oauth-${platform}`, String(req.query.state ?? ''))) return fail('Login link expired. Please try connecting again.');
    if (req.query.error) return fail(String(req.query.error_description ?? req.query.error));
    try {
      const code = String(req.query.code ?? '');
      if (platform === 'facebook') for (const p of await findPages(await fbExchangeCode(code))) savePage(p);
      else await rdConnect(code);
      log('info', `${name} connected`);
      res.redirect(`/${platform}/?connected=1#settings`);
    } catch (e) {
      log('error', `${name} connect failed: ${(e as Error).message}`);
      fail(redact((e as Error).message));
    }
  });

  const api = express.Router();
  api.use((req, res, next) => (isLoggedIn(req) ? next() : void res.status(401).json({ error: 'Not signed in' })));
  api.use(express.json({ limit: '1mb' }));

  api.get('/state', h((req) => ({
    platform, name, member: !!teamMember(req), review: postStamp(req, platform).status === 'review',
    accounts: accountsOf(platform).map((a) => ({ id: a.id, name: a.name, picture: a.picture, error: a.error })),
    email: mailConfigured() && alertRecipients().length > 0,
    ...(platform === 'facebook'
      ? { loginReady: fbLoginReady(), metaApp: !!(config.metaAppId && config.metaAppSecret), configId: fbConfigId(), redirectUri: fbRedirectUri(), permissions: FB_PERMISSIONS }
      : { automatic: !!rdAccount(), appReady: rdReady(), clientId: rdClientId(), redirectUri: rdRedirectUri() }),
  })));
  api.put('/settings', h((req) => {
    if (platform === 'facebook') {
      const id = String(req.body?.config_id ?? '').trim();
      if (id && !/^\d{5,30}$/.test(id)) bad('The configuration ID is a long number');
      return void setSetting('fb_config_id', id);
    }
    const id = String(req.body?.client_id ?? '').trim();
    const secret = String(req.body?.client_secret ?? '').trim();
    if (id && !/^[\w-]{10,60}$/.test(id)) bad('That does not look like a Reddit client ID');
    if (id !== rdClientId() && id && !secret) bad('Enter the client secret too');
    setSetting('reddit_client_id', id);
    if (secret || !id) setSetting('reddit_client_secret', secret ? seal(secret) : '');
  }));
  if (platform === 'facebook') {
    /** Connect with a pasted token. When it reaches several Pages, the first call lists them and the second says which to add. */
    api.post('/token', h(async (req) => {
      const token = String(req.body?.token ?? '').trim();
      if (token.length < 20) bad('Paste the access token');
      const pages = await findPages(token);
      const wanted = Array.isArray(req.body?.pages) ? req.body.pages.map(String) : null;
      if (pages.length > 1 && !wanted) return { choose: pages.map((p) => ({ id: p.id, name: p.name })) };
      const add = wanted ? pages.filter((p) => wanted.includes(p.id)) : pages;
      if (!add.length) bad('Choose at least one Page');
      add.forEach(savePage);
      log('info', `Facebook Page connected: ${add.map((p) => p.name).join(', ')}`);
      return { connected: add.map((p) => p.name) };
    }));
  } else {
    api.get('/flairs', h((req) => rdFlairs(parseSubreddit(req.query.subreddit))));
  }
  api.delete('/accounts/:id', h((req) => {
    db.prepare('DELETE FROM social_accounts WHERE id = ? AND platform = ?').run(Number(req.params.id), platform);
    log('info', `${name} account disconnected`);
  }));

  // ---------- posts ----------
  api.get('/posts', h(() => [
    ...db.prepare(`${SELECT} WHERE p.platform = ? AND p.status IN ('scheduled','publishing','ready','review') ORDER BY p.scheduled_at`).all(platform) as any[],
    ...db.prepare(`${SELECT} WHERE p.platform = ? AND p.status IN ('published','failed') ORDER BY p.scheduled_at DESC LIMIT 100`).all(platform) as any[],
  ].map(view)));
  api.get('/calendar', h((req) => {
    const from = Number(req.query.from);
    const to = Number(req.query.to);
    if (!(to > from) || to - from > 50 * 86400_000) bad('Invalid date range');
    return (db.prepare(`${SELECT} WHERE p.platform = ? AND CASE WHEN p.status = 'published' THEN p.published_at ELSE p.scheduled_at END BETWEEN ? AND ? ORDER BY p.scheduled_at`).all(platform, from, to - 1) as any[]).map(view);
  }));
  api.post('/posts', h((req) => {
    const id = createSocialPost(platform, req.body ?? {}, postStamp(req, platform));
    tellReview(req, platform, id, String(req.body?.title || req.body?.text || req.body?.link || ''));
    return { id };
  }));
  const EDITABLE = "status IN ('scheduled','failed','ready','review')";
  api.put('/posts/:id', h((req) => {
    const p = input(platform, req.body ?? {});
    const info = db.prepare(`UPDATE social_posts SET account_id=@account_id, subreddit=@subreddit, type=@type, title=@title, text=@text, link=@link, media=@media, flair_id=@flair_id, flair_text=@flair_text,
      nsfw=@nsfw, scheduled_at=@scheduled_at, next_attempt_at=@scheduled_at, status=@status, review_note=NULL, attempts=0, error=NULL, ext_id=NULL, permalink=NULL, published_at=NULL WHERE id=@id AND platform=@platform AND ${EDITABLE}`).run({ ...p, status: postStamp(req, platform).status, id: Number(req.params.id) });
    if (!info.changes) bad('This post can no longer be edited');
    tellReview(req, platform, Number(req.params.id), p.title || p.text || p.link);
  }));
  api.post('/posts/:id/reschedule', h((req) => {
    const at = Number(req.body?.scheduled_at);
    if (!Number.isFinite(at) || at < Date.now() - 60_000) bad('Pick a time in the future');
    const info = db.prepare(`UPDATE social_posts SET scheduled_at=?, next_attempt_at=?, status=CASE WHEN status='review' THEN 'review' ELSE ? END, attempts=0, error=CASE WHEN status='review' THEN error ELSE NULL END WHERE id=? AND platform=? AND ${EDITABLE}`).run(at, at, postStamp(req, platform).status, Number(req.params.id), platform);
    if (!info.changes) bad('This post can no longer be moved');
  }));
  if (platform === 'reddit') {
    api.post('/posts/:id/posted', h((req) => {
      const url = String(req.body?.url ?? '').trim();
      if (url && !/^https:\/\/(www\.|old\.)?(reddit\.com|redd\.it)\/\S+$/.test(url)) bad('Paste the address of the Reddit post, or leave it empty');
      const info = db.prepare("UPDATE social_posts SET status='published', permalink=?, published_at=? WHERE id=? AND platform='reddit' AND status='ready'").run(url || null, Date.now(), Number(req.params.id));
      if (!info.changes) bad('This post is not waiting to be posted');
    }));
  }
  api.delete('/posts/:id', h((req) => {
    const id = Number(req.params.id);
    const row = db.prepare('SELECT media FROM social_posts WHERE id = ? AND platform = ?').get(id, platform) as { media: string } | undefined;
    const info = db.prepare("DELETE FROM social_posts WHERE id = ? AND platform = ? AND status != 'publishing'").run(id, platform);
    if (!info.changes) bad(row ? 'This post is being published right now' : 'That post no longer exists');
    removeMedia(row!.media);
  }));
  api.use((_req, res) => void res.status(404).json({ error: 'Not found' }));
  r.use('/api', api);
  return r;
}

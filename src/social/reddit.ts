/**
 * Reddit. Two ways to publish:
 *  - Reminder (default, no API): at the scheduled time the post becomes "ready" and opens in Reddit's own form,
 *    already filled in. Needed because Reddit stopped accepting new API apps on 31 October 2026.
 *  - Automatic: only with a Reddit app that was approved before then. Reddit has said its public Data API ends in March 2027.
 */
import { config } from '../config.js';
import { getSetting } from '../db.js';
import { open } from '../vault.js';
import { accountsOf, saveAccount, send, SocialError, tokenOf, type Account, type SocialPost } from './store.js';

export const rdClientId = () => getSetting('reddit_client_id');
const rdSecret = () => open(getSetting('reddit_client_secret'));
export const rdReady = () => !!(rdClientId() && rdSecret());
export const rdRedirectUri = () => `${config.baseUrl}/reddit/auth/callback`;
/** The connected user, when automatic posting is possible. */
export const rdAccount = (): Account | undefined => (rdReady() ? accountsOf('reddit')[0] : undefined);
/** Images always go through Reddit's own form; text and links can be automatic. */
export const rdAutomatic = (p: Pick<SocialPost, 'type'>) => p.type !== 'image' && !!rdAccount();

const agent = () => `web:zealcoder-autopilot:1.0 (${new URL(config.baseUrl).host})`;

export function rdAuthorizeUrl(state: string): string {
  const u = new URL('https://www.reddit.com/api/v1/authorize');
  for (const [k, v] of Object.entries({
    client_id: rdClientId(), response_type: 'code', state, redirect_uri: rdRedirectUri(), duration: 'permanent', scope: 'identity submit flair',
  })) u.searchParams.set(k, v);
  return u.toString();
}

async function tokenCall(params: Record<string, string>): Promise<any> {
  const r = await send('Reddit', `${config.redditAuthBase}/api/v1/access_token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${rdClientId()}:${rdSecret()}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': agent(),
    },
    body: new URLSearchParams(params).toString(),
  });
  if (r.ok && r.json?.access_token) return r.json;
  if (r.status === 429 || r.status >= 500) throw new SocialError(`Reddit answered ${r.status}`, { status: r.status, transient: true });
  throw new SocialError(`Reddit refused the login (${r.json?.error ?? r.status}). Connect the account again, and check that Reddit still allows your app.`, { status: r.status, auth: true });
}

const access = new Map<string, { token: string; until: number }>(); // keyed by the sealed refresh token
async function accessToken(a: Account): Promise<string> {
  const c = access.get(a.token);
  if (c && c.until > Date.now()) return c.token;
  const r = await tokenCall({ grant_type: 'refresh_token', refresh_token: tokenOf(a) });
  access.set(a.token, { token: r.access_token, until: Date.now() + (Number(r.expires_in) || 3600) * 1000 - 60_000 });
  return r.access_token;
}

async function api(token: string, method: 'GET' | 'POST', path: string, form?: Record<string, string>, creates = false): Promise<any> {
  const r = await send('Reddit', `${config.redditApiBase}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'User-Agent': agent(), ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
  }, creates);
  if (r.ok && r.json) return r.json;
  if (creates && r.status >= 500) throw new SocialError(`Reddit answered ${r.status} without confirming the post. Check Reddit before retrying.`, { status: r.status });
  const why = r.status === 401 ? 'Reddit no longer accepts this login. Connect the account again.'
    : r.status === 403 ? 'Reddit refused access (403). You may not be allowed to post there, or Reddit has closed API access for your app.'
      : r.status === 404 ? 'Reddit could not find that community' : r.json?.message || `Reddit answered ${r.status}`;
  throw new SocialError(why, { status: r.status, auth: r.status === 401, transient: r.status === 429 || r.status >= 500 });
}

export async function rdConnect(code: string): Promise<void> {
  const t = await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: rdRedirectUri() });
  if (!t.refresh_token) throw new SocialError('Reddit did not return a permanent login. Try connecting again.');
  const me = await api(t.access_token, 'GET', '/api/v1/me');
  const pic = String(me.icon_img ?? '').replace(/&amp;/g, '&');
  saveAccount({ platform: 'reddit', ext_id: String(me.id), name: String(me.name), picture: /^https:\/\//.test(pic) ? pic : null, token: t.refresh_token });
}

export async function rdFlairs(sub: string): Promise<{ id: string; text: string }[]> {
  const a = rdAccount();
  if (!a) return [];
  const r = await api(await accessToken(a), 'GET', `/r/${encodeURIComponent(sub)}/api/link_flair_v2`);
  return (Array.isArray(r) ? r : []).map((f: any) => ({ id: String(f.id), text: String(f.text ?? '') })).filter((f) => f.text);
}

export async function rdPublish(post: SocialPost, a: Account): Promise<{ id: string; url: string }> {
  const form: Record<string, string> = {
    api_type: 'json', sr: post.subreddit!, title: post.title, kind: post.type === 'link' ? 'link' : 'self', nsfw: String(!!post.nsfw), sendreplies: 'true', resubmit: 'true',
    ...(post.type === 'link' ? { url: post.link } : { text: post.text }),
    ...(post.flair_id ? { flair_id: post.flair_id, flair_text: post.flair_text ?? '' } : {}),
  };
  const r = await api(await accessToken(a), 'POST', '/api/submit', form, true);
  // Reddit reports refusals (rules, missing flair, posting too fast) in a 200 answer.
  const errors = (r.json?.errors ?? []) as string[][];
  if (errors.length) throw new SocialError(errors.map((e) => e[1] || e[0]).join('; '), { transient: errors.every((e) => e[0] === 'RATELIMIT') });
  const d = r.json?.data ?? {};
  if (!d.id && !d.name) throw new SocialError('Reddit accepted the request but returned no post id. Check Reddit before retrying.');
  return { id: String(d.name ?? d.id), url: /^https:\/\/(www\.|old\.)?reddit\.com\//.test(d.url ?? '') ? d.url : '' };
}

/** Reddit's own "create post" page, filled in. Very long text is left out (the address would be refused); the dashboard has a copy button. */
export function submitUrl(p: Pick<SocialPost, 'subreddit' | 'type' | 'title' | 'text' | 'link'>): string {
  const sub = p.subreddit ?? '';
  const u = new URL(`https://www.reddit.com/${sub.startsWith('u_') ? `user/${sub.slice(2)}` : `r/${sub}`}/submit`);
  u.searchParams.set('type', p.type === 'link' ? 'LINK' : p.type === 'image' ? 'IMAGE' : 'TEXT');
  u.searchParams.set('title', p.title);
  if (p.type === 'link') u.searchParams.set('url', p.link);
  if (p.type === 'text' && encodeURIComponent(p.text).length <= 5000) u.searchParams.set('text', p.text);
  return u.toString();
}

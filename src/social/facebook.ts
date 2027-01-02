/**
 * Facebook Pages through the official Pages API. Personal profiles and groups cannot be posted to by any app.
 * Needs a Page access token with pages_show_list, pages_read_engagement and pages_manage_posts.
 */
import crypto from 'node:crypto';
import { config } from '../config.js';
import { getSetting } from '../db.js';
import { saveAccount, send, SocialError, tokenOf, type Account, type SocialPost } from './store.js';

export const FB_PERMISSIONS = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'];
export const fbConfigId = () => getSetting('fb_config_id') || config.fbConfigId;
export const fbRedirectUri = () => `${config.baseUrl}/facebook/auth/callback`;
export const fbLoginReady = () => !!(config.metaAppId && config.metaAppSecret && fbConfigId());

interface Opts { token?: string; proof?: boolean; query?: Record<string, string>; body?: unknown; creates?: boolean }
export async function graph<T = any>(method: 'GET' | 'POST', path: string, o: Opts = {}): Promise<T> {
  const url = new URL(`${config.graphBase}/${config.graphVersion}${path}`);
  for (const [k, v] of Object.entries(o.query ?? {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = {};
  if (o.token) {
    headers.Authorization = `Bearer ${o.token}`;
    if (o.proof !== false && config.metaAppSecret) {
      url.searchParams.set('appsecret_proof', crypto.createHmac('sha256', config.metaAppSecret).update(o.token).digest('hex'));
    }
  }
  if (o.body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await send('Facebook', url, { method, headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined }, o.creates);
  if (r.ok && r.json && !r.json.error) return r.json as T;
  const err = r.json?.error ?? {};
  const code = Number(err.code) || undefined;
  const message = err.error_user_msg || err.message || `Facebook answered ${r.status}`;
  // A gateway error (no Facebook error object) on the publishing call says nothing about whether the post went out.
  if (o.creates && !err.code) throw new SocialError(`Facebook answered ${r.status} without confirming the post. Check your Page before retrying.`, { status: r.status });
  throw new SocialError(message, {
    status: r.status, code, auth: code === 190,
    transient: r.status === 429 || [4, 17, 32, 341, 613].includes(code ?? -1) || (!o.creates && (r.status >= 500 || code === 1 || code === 2)),
  });
}

/** The login dialog; the permissions come from the login configuration, as with Instagram. */
export function fbAuthorizeUrl(state: string): string {
  const u = new URL('https://www.facebook.com/dialog/oauth');
  for (const [k, v] of Object.entries({
    client_id: config.metaAppId, config_id: fbConfigId(), redirect_uri: fbRedirectUri(), response_type: 'code', override_default_response_type: 'true', state,
  })) u.searchParams.set(k, v);
  return u.toString();
}
export async function fbExchangeCode(code: string): Promise<string> {
  const r = await graph<{ access_token?: string }>('GET', '/oauth/access_token', {
    query: { client_id: config.metaAppId, client_secret: config.metaAppSecret, redirect_uri: fbRedirectUri(), code },
  });
  if (!r.access_token) throw new SocialError('Facebook did not return an access token');
  return r.access_token;
}

export interface FoundPage { id: string; name: string; picture: string | null; token: string; proof: boolean }

/** The Pages a token can publish to. Accepts a user token, a system user token, or a single Page's own token. */
export async function findPages(given: string): Promise<FoundPage[]> {
  let token = given;
  let proof = !!config.metaAppSecret;
  let me: any;
  const fields = 'id,name,picture{url}';
  try {
    me = await graph('GET', '/me', { token, proof, query: { fields: 'id,name' } });
  } catch (e) {
    // A token made with another Meta app cannot carry this app's proof.
    if (!proof || !/appsecret_proof/i.test((e as Error).message)) throw e;
    proof = false;
    me = await graph('GET', '/me', { token, proof, query: { fields: 'id,name' } });
  }
  if (proof && config.metaAppId) {
    // Pages reached through a short-lived user token get short-lived tokens: swap for a long-lived one first.
    // Page and system user tokens refuse this, and are already long-lived.
    const long = await graph<{ access_token?: string }>('GET', '/oauth/access_token', {
      query: { grant_type: 'fb_exchange_token', client_id: config.metaAppId, client_secret: config.metaAppSecret, fb_exchange_token: token },
    }).catch(() => null);
    if (long?.access_token) token = long.access_token;
  }
  const pages: FoundPage[] = [];
  let listError: unknown;
  try {
    let after = '';
    for (let i = 0; i < 10; i++) {
      const r = await graph<{ data?: any[]; paging?: { next?: string; cursors?: { after?: string } } }>('GET', '/me/accounts', {
        token, proof, query: { fields: `${fields},access_token,tasks`, limit: '100', ...(after ? { after } : {}) },
      });
      for (const p of r.data ?? []) {
        if (!p.access_token || (Array.isArray(p.tasks) && !p.tasks.includes('CREATE_CONTENT'))) continue;
        pages.push({ id: String(p.id), name: String(p.name ?? p.id), picture: p.picture?.data?.url ?? null, token: p.access_token, proof });
      }
      after = r.paging?.next ? r.paging.cursors?.after ?? '' : '';
      if (!after) break;
    }
  } catch (e) {
    listError = e;
  }
  if (pages.length) return pages;
  // Only a Page node has a category, so this tells a Page token from a person's.
  const page = await graph<any>('GET', '/me', { token: given, proof, query: { fields: `${fields},category` } }).catch(() => null);
  if (page?.category) return [{ id: String(page.id), name: String(page.name ?? page.id), picture: page.picture?.data?.url ?? null, token: given, proof }];
  if (listError) throw listError;
  throw new SocialError(`No Facebook Page found for ${me?.name ?? 'this login'}. Use a login that can create content on the Page, and tick the Page when Facebook asks what to share. Permissions needed: ${FB_PERMISSIONS.join(', ')}.`);
}
export const savePage = (p: FoundPage) => saveAccount({ platform: 'facebook', ext_id: p.id, name: p.name, picture: p.picture, token: p.token, use_proof: p.proof });

/** Publishes now. Returns the id of the post (or video). */
export async function fbPublish(post: SocialPost, a: Account): Promise<string> {
  const token = tokenOf(a);
  const proof = !!a.use_proof;
  const media = JSON.parse(post.media) as { url: string; kind: 'image' | 'video' }[];
  const create = async (path: string, body: unknown) => {
    const r = await graph<{ id?: string; post_id?: string }>('POST', `/${a.ext_id}${path}`, { token, proof, body, creates: true });
    const id = r.post_id || r.id;
    if (!id) throw new SocialError('Facebook accepted the post but returned no id. Check your Page before retrying.');
    return id;
  };
  if (post.type === 'video') return create('/videos', { file_url: media[0].url, description: post.text });
  if (post.type === 'image' && media.length === 1) return create('/photos', { url: media[0].url, caption: post.text });
  if (post.type === 'image') {
    // Several photos: upload each one unpublished, then attach them to a single post.
    const ids: string[] = [];
    for (const m of media) {
      ids.push((await graph<{ id: string }>('POST', `/${a.ext_id}/photos`, { token, proof, body: { url: m.url, published: false } })).id);
    }
    return create('/feed', { message: post.text, attached_media: ids.map((media_fbid) => ({ media_fbid })) });
  }
  return create('/feed', { message: post.text, ...(post.link ? { link: post.link } : {}) });
}

/** Facebook processes a video after accepting it: 'ready', 'processing', or 'error'. */
export async function fbVideoStatus(videoId: string, a: Account): Promise<string> {
  const r = await graph<{ status?: { video_status?: string } }>('GET', `/${videoId}`, { token: tokenOf(a), proof: !!a.use_proof, query: { fields: 'status' } });
  return r.status?.video_status ?? 'processing';
}

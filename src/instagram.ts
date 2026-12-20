/**
 * Two ways to connect an Instagram professional account:
 *
 * 1. Facebook Login for Business ("facebook"): facebook.com OAuth dialog with a `config_id`.
 *    Token: a Business Integration System User Access Token (META app ID and secret). Host: graph.facebook.com.
 *    The Instagram account must be linked to a Facebook Page in a business portfolio.
 * 2. Instagram Login ("instagram", easiest for clients): instagram.com OAuth with instagram_business_* scopes.
 *    Token: a long-lived Instagram user token (60 days, refreshed automatically). Host: graph.instagram.com.
 *    No Facebook account or Page needed.
 *
 * The same paths (/{ig-id}/messages, /{ig-id}/media, /{comment-id}/replies …) work on both hosts, so every call
 * goes through `request`, which picks the host for the connected account.
 */
import crypto from 'node:crypto';
import { config, IG_LOGIN_SCOPES, WEBHOOK_FIELDS } from './config.js';
import { db, delSetting, getSetting, log, redact, setSetting } from './db.js';
import { isSealed, open as openSecret, seal } from './vault.js';

export class IgError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: number,
    public subcode?: number,
    /** A POST whose outcome is unknown (timeout / connection reset): it may already have been delivered. */
    public ambiguous = false,
  ) {
    super(message);
  }
  /**
   * Rate limits and server-side hiccups are worth retrying; everything else is not.
   * An ambiguous send is never retried: the Send API has no idempotency key, so a retry could message the person twice.
   */
  get transient(): boolean {
    if (this.ambiguous) return false;
    return this.status >= 500 || this.status === 429 || [1, 2, 4, 17, 32, 613].includes(this.code ?? -1);
  }
  get authFailure(): boolean {
    return this.code === 190;
  }
}

let tokenCache: { stored: string; plain: string } | undefined;
export function token(): string {
  const stored = getSetting('ig_token');
  if (!stored) return '';
  if (tokenCache?.stored !== stored) {
    const plain = openSecret(stored);
    if (!plain) log('error', 'The stored Instagram token cannot be decrypted (was SESSION_SECRET changed?). Reconnect the account from the Overview page.');
    tokenCache = { stored, plain };
  }
  return tokenCache.plain;
}

/** Encrypts a token that an older version stored as plain text. */
export function sealStoredToken(): void {
  const stored = getSetting('ig_token');
  if (stored && !isSealed(stored)) setSetting('ig_token', seal(stored));
}
export function connected(): boolean {
  return token() !== '' && getSetting('ig_user_id') !== '';
}
/** Path prefix for the connected Instagram professional account, e.g. "/17841400000000000". */
export function acct(): string {
  const id = getSetting('ig_user_id');
  if (!id) throw new IgError('No Instagram account is connected', 400);
  return `/${id}`;
}

type Params = Record<string, string | number | boolean | undefined>;
export type LoginKind = 'facebook' | 'instagram';

/** How the connected account logged in. Accounts connected before Instagram Login existed are "facebook". */
export function loginKind(): LoginKind {
  return getSetting('ig_login') === 'instagram' ? 'instagram' : 'facebook';
}
const hostBase = (host: LoginKind) => (host === 'instagram' ? config.igGraphBase : config.graphBase);

async function request<T = any>(
  method: 'GET' | 'POST',
  path: string,
  opts: { query?: Params; body?: unknown; accessToken?: string | null; host?: LoginKind } = {},
): Promise<T> {
  const host = opts.host ?? loginKind();
  const url = new URL(`${hostBase(host)}/${config.graphVersion}${path}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }
  const accessToken = opts.accessToken === null ? '' : opts.accessToken ?? token();
  const headers: Record<string, string> = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
    // Required when the Meta app has "Require App Secret" on; harmless otherwise. Not used by graph.instagram.com.
    if (host === 'facebook' && config.metaAppSecret) {
      url.searchParams.set('appsecret_proof', crypto.createHmac('sha256', config.metaAppSecret).update(accessToken).digest('hex'));
    }
  }
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    // Failures before a connection exists are safe to retry; anything later on a POST may have been delivered.
    const code = String((e as any)?.cause?.code ?? '');
    const neverSent = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'].includes(code);
    const ambiguous = method === 'POST' && !neverSent;
    throw new IgError(
      `Network error: ${(e as Error).message}${ambiguous ? ' (the request may still have been delivered; check Instagram before resending)' : ''}`,
      503, undefined, undefined, ambiguous,
    );
  }
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    /* non-JSON body */
  }
  if (!res.ok || json.error) {
    const err = json.error ?? {};
    throw new IgError(err.message ?? `HTTP ${res.status}: ${text.slice(0, 200)}`, res.status, err.code, err.error_subcode);
  }
  return json as T;
}

export const ig = {
  get: <T = any>(path: string, query?: Params) => request<T>('GET', path, { query }),
  post: <T = any>(path: string, body?: unknown, query?: Params) => request<T>('POST', path, { body, query }),
  /** Follow a full `paging.next` URL returned by the API. */
  next: async <T = any>(url: string): Promise<T> => {
    const u = new URL(url);
    if (u.origin !== new URL(hostBase(loginKind())).origin) throw new IgError('Unexpected paging URL', 400);
    const path = u.pathname.replace(/^\/v[\d.]+/, '');
    const query = Object.fromEntries(u.searchParams);
    delete query.access_token;
    return request<T>('GET', path, { query });
  },
};

// ---------- login ----------

export function redirectUri(): string {
  return `${config.baseUrl}/auth/instagram/callback`;
}

/** The Unified Login dialog. `prompt=login` always offers both the Instagram and Facebook options. */
export function authorizeUrl(state: string): string {
  const u = new URL('https://www.facebook.com/dialog/oauth');
  u.searchParams.set('client_id', config.metaAppId);
  u.searchParams.set('config_id', config.metaConfigId);
  u.searchParams.set('redirect_uri', redirectUri());
  u.searchParams.set('response_type', 'code');
  // Same as the Login URL Meta generates: make sure we get an authorization code, whatever the configuration default is.
  u.searchParams.set('override_default_response_type', 'true');
  u.searchParams.set('prompt', 'login');
  u.searchParams.set('state', state);
  return u.toString();
}

export async function exchangeCode(code: string): Promise<void> {
  const base = { client_id: config.metaAppId, client_secret: config.metaAppSecret, code };
  let res: { access_token: string; expires_in?: number };
  try {
    res = await request('GET', '/oauth/access_token', { query: { ...base, redirect_uri: redirectUri() }, accessToken: null, host: 'facebook' });
  } catch (e) {
    // Meta's Unified Login sample omits redirect_uri; fall back to that form if the standard one is refused.
    if ((e as IgError).status >= 500) throw e;
    res = await request('GET', '/oauth/access_token', { query: base, accessToken: null, host: 'facebook' });
  }
  if (!res.access_token) throw new Error('Meta did not return an access token');
  await saveToken(res.access_token, res.expires_in);
}

// ---------- Instagram Login (no Facebook account or Page needed) ----------

export function igRedirectUri(): string {
  return `${config.baseUrl}/auth/instagram/login-callback`;
}

/** instagram.com login dialog. `force_reauth` lets someone sign in with a different Instagram account. */
export function igAuthorizeUrl(state: string): string {
  const u = new URL(`${config.igAuthorizeBase}/oauth/authorize`);
  u.searchParams.set('client_id', config.igAppId);
  u.searchParams.set('redirect_uri', igRedirectUri());
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', IG_LOGIN_SCOPES.join(','));
  u.searchParams.set('force_reauth', 'true');
  u.searchParams.set('state', state);
  return u.toString();
}

async function igFetch(url: URL, init: RequestInit = {}): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new IgError(`Network error: ${(e as Error).message}`, 503);
  }
  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    /* non-JSON body */
  }
  if (!res.ok || json.error || json.error_message) {
    const err = typeof json.error === 'object' ? json.error : {};
    const message = err.message ?? json.error_message ?? (typeof json.error === 'string' ? json.error : '') ?? '';
    throw new IgError(message || `HTTP ${res.status}: ${text.slice(0, 200)}`, res.status, err.code ?? json.code, err.error_subcode);
  }
  return json;
}

/** Code → short-lived token (api.instagram.com) → long-lived 60-day token (graph.instagram.com). */
export async function exchangeIgCode(code: string): Promise<void> {
  const form = new URLSearchParams({
    client_id: config.igAppId, client_secret: config.igAppSecret, grant_type: 'authorization_code',
    redirect_uri: igRedirectUri(), code: code.replace(/#_$/, ''),
  });
  const short = await igFetch(new URL(`${config.igApiBase}/oauth/access_token`), { method: 'POST', body: form });
  // Meta has returned both { access_token, … } and { data: [{ access_token, … }] }.
  const shortToken: string = short.access_token ?? short.data?.[0]?.access_token ?? '';
  if (!shortToken) throw new Error('Instagram did not return an access token');
  const long = new URL(`${config.igGraphBase}/access_token`);
  long.searchParams.set('grant_type', 'ig_exchange_token');
  long.searchParams.set('client_secret', config.igAppSecret);
  long.searchParams.set('access_token', shortToken);
  const res = await igFetch(long);
  if (!res.access_token) throw new Error('Instagram did not return a long-lived access token');
  await saveIgToken(res.access_token, Number(res.expires_in) || 60 * 86400);
}

/** Stores an Instagram Login token and makes its account the active one. */
export async function saveIgToken(accessToken: string, expiresInSec: number): Promise<void> {
  const me = await request<{ user_id?: string; id?: string; username?: string; account_type?: string }>('GET', '/me', {
    query: { fields: 'user_id,username,account_type' },
    accessToken,
    host: 'instagram',
  });
  // user_id is the professional account ID used by webhooks and the Messaging API.
  const id = String(me.user_id ?? me.id ?? '');
  if (!id) throw new Error('Instagram did not say which account signed in');
  if (me.account_type && !/BUSINESS|MEDIA_CREATOR|CREATOR/i.test(me.account_type)) {
    throw new Error('This is a personal Instagram account. Switch it to a Business or Creator account in the Instagram app (Settings → Account type and tools), then connect again.');
  }
  const account = { id, username: me.username ?? '' };
  const lock = config.igAccountLock;
  if (lock.length && !lock.includes(account.id) && !lock.includes(account.username.toLowerCase())) {
    throw new Error(`This workspace is set up for @${lock.join(', @')}. Sign in with that Instagram account.`);
  }
  setSetting('ig_login', 'instagram');
  setSetting('ig_token', seal(accessToken));
  setSetting('ig_token_saved_at', Date.now());
  setSetting('ig_token_expires_at', Date.now() + expiresInSec * 1000);
  setSetting('client_business_id', '');
  setSetting('ig_accounts', JSON.stringify([account]));
  if (!getSetting('connected_at')) setSetting('connected_at', Date.now());
  await selectAccount(account.id);
}

let refreshing: Promise<void> | null = null;
/**
 * Instagram Login tokens last 60 days and can be refreshed once they are 24 hours old.
 * Refreshed when 20 days or fewer remain, so a working account never needs reconnecting.
 */
export function refreshIgToken(): Promise<void> {
  if (loginKind() !== 'instagram' || !connected()) return Promise.resolve();
  const savedAt = Number(getSetting('ig_token_saved_at', '0'));
  const expires = Number(getSetting('ig_token_expires_at', '0'));
  if (Date.now() - savedAt < 86400_000 || (expires && expires - Date.now() > 20 * 86400_000)) return Promise.resolve();
  refreshing ??= (async () => {
    try {
      const u = new URL(`${config.igGraphBase}/refresh_access_token`);
      u.searchParams.set('grant_type', 'ig_refresh_token');
      u.searchParams.set('access_token', token());
      const res = await igFetch(u);
      if (!res.access_token) throw new Error('no token in the response');
      setSetting('ig_token', seal(res.access_token));
      setSetting('ig_token_saved_at', Date.now());
      setSetting('ig_token_expires_at', Date.now() + (Number(res.expires_in) || 60 * 86400) * 1000);
      log('info', 'Refreshed the Instagram access token');
    } catch (e) {
      log('warn', `Could not refresh the Instagram access token (will retry): ${redact((e as Error).message)}`);
    }
  })().finally(() => { refreshing = null; });
  return refreshing;
}

export interface IgAccount {
  id: string;
  username: string;
}

/**
 * Stores a system user token, discovers the Instagram accounts it was granted
 * and subscribes the chosen account to webhooks.
 */
export async function saveToken(accessToken: string, expiresInSec?: number): Promise<void> {
  // Informational only: never let this block the connection.
  const me = await request<{ id: string; client_business_id?: string }>('GET', '/me', {
    query: { fields: 'client_business_id' },
    accessToken,
    host: 'facebook',
  }).catch(() => ({ id: '', client_business_id: '' }));
  const list = await request<{ data?: IgAccount[] }>('GET', '/me/assigned_instagram_accounts', {
    query: { fields: 'id,username' },
    accessToken,
    host: 'facebook',
  });
  const all = (list.data ?? []).map((a) => ({ id: String(a.id), username: a.username ?? '' }));
  // A client instance only ever sees its own client's account, even when the token can reach others.
  const lock = config.igAccountLock;
  const accounts = lock.length ? all.filter((a) => lock.includes(a.id) || lock.includes(a.username.toLowerCase())) : all;
  if (all.length && !accounts.length) {
    throw new Error(`This token cannot reach @${lock.join(', @')}. Ask the client to share that Instagram account with your business portfolio, then try again.`);
  }
  if (!accounts.length) {
    throw new Error(
      'This token has no Instagram account assigned. Connect again and tick your Instagram professional account when asked which assets to share.',
    );
  }

  // Expiry comes from the login configuration: many system user tokens never expire.
  let expiresAt = expiresInSec ? Date.now() + expiresInSec * 1000 : 0;
  if (!expiresInSec && config.metaAppId && config.metaAppSecret) {
    try {
      const dbg = await request<{ data?: { expires_at?: number } }>('GET', '/debug_token', {
        query: { input_token: accessToken, access_token: `${config.metaAppId}|${config.metaAppSecret}` },
        accessToken: null,
        host: 'facebook',
      });
      if (dbg.data?.expires_at) expiresAt = dbg.data.expires_at * 1000;
    } catch {
      /* best-effort */
    }
  }

  setSetting('ig_login', 'facebook');
  setSetting('ig_token', seal(accessToken));
  setSetting('ig_token_saved_at', Date.now());
  setSetting('ig_token_expires_at', expiresAt);
  setSetting('client_business_id', me.client_business_id ?? '');
  setSetting('ig_accounts', JSON.stringify(accounts));
  if (!getSetting('connected_at')) setSetting('connected_at', Date.now());

  const previous = getSetting('ig_user_id');
  const chosen = accounts.find((a) => a.id === previous) ?? accounts[0];
  if (accounts.length > 1) {
    log('info', `${accounts.length} Instagram accounts were shared; using @${chosen.username}. Switch on the Overview page.`);
  }
  await selectAccount(chosen.id);
}

export function accounts(): IgAccount[] {
  try {
    return JSON.parse(getSetting('ig_accounts', '[]'));
  } catch {
    return [];
  }
}

/** Make one of the shared Instagram accounts the active one. */
export async function selectAccount(id: string): Promise<void> {
  const account = accounts().find((a) => a.id === id);
  if (!account) throw new Error('That Instagram account was not shared with this app');
  if (getSetting('ig_user_id') !== account.id) {
    // A different account: its older comments must not trigger replies, and queued sends belong to the old account.
    setSetting('connected_at', Date.now());
    db.prepare("UPDATE outbox SET status = 'skipped', error = 'Instagram account was switched before this was sent' WHERE status = 'pending'").run();
  }
  if (getSetting('ig_user_id') !== account.id) {
    for (const k of ['webhooks_subscribed', 'webhooks_checked_at', 'webhooks_error']) delSetting(k);
  }
  setSetting('ig_user_id', account.id);
  setSetting('ig_username', account.username);
  for (const k of ['ig_name', 'ig_picture', 'ig_followers']) delSetting(k);
  try {
    const p = await ig.get<any>(acct(), { fields: 'username,name,profile_picture_url,followers_count' });
    if (p.username) setSetting('ig_username', p.username);
    setSetting('ig_name', p.name ?? '');
    setSetting('ig_picture', p.profile_picture_url ?? '');
    setSetting('ig_followers', p.followers_count ?? 0);
  } catch {
    /* profile details are cosmetic */
  }
  log('info', `Connected Instagram account @${getSetting('ig_username')}`);
  await ensureWebhooks('connect');
}

// ---------- webhook subscription: checked with Meta and repaired automatically ----------

/** Instagram Login subscribes through /me; Facebook Login through the account ID. */
const subPath = () => (loginKind() === 'instagram' ? '/me/subscribed_apps' : `${acct()}/subscribed_apps`);

const fieldNames = (list: unknown): string[] =>
  (Array.isArray(list) ? list : []).map((f: any) => (typeof f === 'string' ? f : f?.name)).filter(Boolean);

/**
 * The fields this account is subscribed to for our app, as Meta reports them.
 * null means Meta's answer could not be read (we then rely on the subscribe call itself).
 */
async function readSubscription(): Promise<string[] | null> {
  let res: any;
  try {
    res = await ig.get(subPath());
  } catch (e) {
    if ((e as IgError).authFailure) throw e;
    return null;
  }
  if (!Array.isArray(res?.data)) return null;
  const ours = [config.metaAppId, config.igAppId].filter(Boolean);
  const mine = res.data.find((d: any) => ours.includes(String(d?.id))) ?? (res.data.length === 1 ? res.data[0] : undefined);
  return mine ? fieldNames(mine.subscribed_fields) : [];
}

/**
 * The app-level webhook settings (callback URL and fields) can only be changed in the Meta dashboard,
 * but they can be read with the app's own token, so the dashboard can say whether they are right.
 */
async function readAppSubscription(): Promise<void> {
  if (!config.metaAppId || !config.metaAppSecret) return void delSetting('app_webhook');
  try {
    const res = await request<{ data?: any[] }>('GET', `/${config.metaAppId}/subscriptions`, {
      query: { access_token: `${config.metaAppId}|${config.metaAppSecret}` },
      accessToken: null,
      host: 'facebook',
    });
    const s = (res.data ?? []).find((x) => x?.object === 'instagram');
    setSetting('app_webhook', JSON.stringify({
      checked: true, found: !!s, callbackUrl: s?.callback_url ?? '', active: !!s?.active, fields: fieldNames(s?.fields),
    }));
  } catch (e) {
    setSetting('app_webhook', JSON.stringify({ checked: false, error: redact((e as Error).message) }));
  }
}

async function doEnsure(reason: 'connect' | 'check' | 'manual'): Promise<void> {
  if (!connected()) return;
  try {
    let fields = await readSubscription();
    const missing = () => WEBHOOK_FIELDS.filter((f) => !(fields ?? []).includes(f));
    if (fields === null || missing().length) {
      const before = fields === null ? 'unknown' : missing().join(', ');
      await ig.post(subPath(), undefined, { subscribed_fields: WEBHOOK_FIELDS.join(',') });
      fields = (await readSubscription()) ?? [...WEBHOOK_FIELDS];
      if (missing().length) throw new Error(`Meta accepted the request but still lists these fields as unsubscribed: ${missing().join(', ')}`);
      if (reason === 'connect') log('info', `Subscribed @${getSetting('ig_username')} to webhooks: ${WEBHOOK_FIELDS.join(', ')}`);
      else if (before !== 'unknown') log('warn', `Webhook subscription was missing ${before}; re-subscribed automatically`);
    }
    if (getSetting('webhooks_error')) log('info', 'Webhook subscription is working again');
    setSetting('webhooks_subscribed', fields.join(','));
    setSetting('webhooks_error', '');
  } catch (e) {
    const msg = redact((e as Error).message);
    if (getSetting('webhooks_error') !== msg) log('warn', `Could not subscribe the account to webhooks (retrying automatically): ${msg}`);
    setSetting('webhooks_error', msg);
  }
  setSetting('webhooks_checked_at', Date.now());
  await readAppSubscription();
}

let ensuring: Promise<void> | null = null;
/** Check the account's webhook subscription with Meta and fix it if anything is missing. Safe to call often. */
export function ensureWebhooks(reason: 'connect' | 'check' | 'manual' = 'check'): Promise<void> {
  ensuring ??= doEnsure(reason).finally(() => { ensuring = null; });
  return ensuring;
}

export interface WebhookState {
  fields: string[]; expected: string[]; ok: boolean; checkedAt: number; error: string;
  app: null | { checked: boolean; found?: boolean; callbackUrl?: string; active?: boolean; fields?: string[]; error?: string };
}
export function webhookState(): WebhookState {
  const fields = getSetting('webhooks_subscribed').split(',').filter(Boolean);
  let app = null;
  try {
    app = JSON.parse(getSetting('app_webhook', 'null'));
  } catch {
    /* ignore */
  }
  return {
    fields, expected: [...WEBHOOK_FIELDS], ok: WEBHOOK_FIELDS.every((f) => fields.includes(f)) && !getSetting('webhooks_error'),
    checkedAt: Number(getSetting('webhooks_checked_at', '0')), error: getSetting('webhooks_error'), app,
  };
}

/** Re-check every 30 minutes, or every 5 minutes while the last attempt failed. */
export function startWebhookWatch(): void {
  const recheck = Number(process.env.WEBHOOK_RECHECK_MS ?? 30 * 60_000);
  const due = () => {
    const age = Date.now() - Number(getSetting('webhooks_checked_at', '0'));
    return age > recheck || (!!getSetting('webhooks_error') && age > recheck / 6);
  };
  setTimeout(() => void ensureWebhooks('check'), Number(process.env.WEBHOOK_WATCH_DELAY_MS ?? 8000)).unref();
  setInterval(() => { if (due()) void ensureWebhooks('check'); }, Math.min(60_000, Math.max(50, recheck / 6))).unref();
}

export function disconnect(): void {
  for (const k of ['ig_login', 'ig_token', 'ig_token_saved_at', 'ig_token_expires_at', 'ig_user_id', 'ig_accounts', 'client_business_id',
    'ig_username', 'ig_name', 'ig_picture', 'ig_followers', 'webhooks_subscribed', 'webhooks_checked_at', 'webhooks_error',
    'app_webhook', 'connected_at']) {
    delSetting(k);
  }
  log('info', 'Instagram account disconnected');
}

/**
 * System user tokens usually never expire; Instagram Login tokens are refreshed automatically.
 * If a token is still close to expiry, warn ahead of time: reconnecting from the dashboard issues a fresh one.
 */
export function checkTokenExpiry(): void {
  if (!connected()) return;
  if (loginKind() === 'instagram') void refreshIgToken();
  const expires = Number(getSetting('ig_token_expires_at', '0'));
  if (!expires) return;
  const days = Math.floor((expires - Date.now()) / 86400_000);
  if (days < 0) log('error', 'The Instagram access token has expired — reconnect the account from the Overview page');
  else if (days <= 7) log('warn', `The Instagram access token expires in ${days} day(s) — reconnect the account from the Overview page`);
}

export function isOwnAccount(id: string | undefined): boolean {
  return !!id && id === getSetting('ig_user_id');
}

// ---------- messaging ----------

export interface SendResult {
  recipient_id?: string;
  message_id?: string;
  id?: string;
}

export function sendDm(igsid: string, message: unknown): Promise<SendResult> {
  return ig.post(`${acct()}/messages`, { recipient: { id: igsid }, message });
}
/** One private DM in response to a comment (allowed once per comment, within 7 days). */
export function sendPrivateReply(commentId: string, message: unknown): Promise<SendResult> {
  return ig.post(`${acct()}/messages`, { recipient: { comment_id: commentId }, message });
}
export function replyToComment(commentId: string, text: string): Promise<SendResult> {
  return ig.post(`/${commentId}/replies`, { message: text });
}
export function getProfile(igsid: string): Promise<{ name?: string; username?: string }> {
  return ig.get(`/${igsid}`, { fields: 'name,username' });
}

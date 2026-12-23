/** Facebook Page and Reddit posts: accounts, scheduled posts and the error type both publishers share. */
import { db } from '../db.js';
import { open, seal } from '../vault.js';

export const PLATFORMS = ['facebook', 'reddit'] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_NAMES: Record<Platform, string> = { facebook: 'Facebook', reddit: 'Reddit' };

db.exec(`
CREATE TABLE IF NOT EXISTS social_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,             -- facebook (a Page) | reddit (a user)
  ext_id TEXT NOT NULL,
  name TEXT NOT NULL,
  picture TEXT,
  token TEXT NOT NULL,                -- encrypted: Page access token, or Reddit refresh token
  use_proof INTEGER NOT NULL DEFAULT 1, -- facebook: the token belongs to META_APP_ID, so appsecret_proof can be sent
  error TEXT,                         -- set when the platform refuses the token; cleared on reconnect
  created_at INTEGER NOT NULL,
  UNIQUE (platform, ext_id)
);
CREATE TABLE IF NOT EXISTS social_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  account_id INTEGER,                 -- facebook: the Page
  subreddit TEXT,                     -- reddit: "smallbusiness", or "u_name" for a profile
  type TEXT NOT NULL,                 -- text | link | image | video
  title TEXT NOT NULL DEFAULT '',     -- reddit only
  text TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  media TEXT NOT NULL DEFAULT '[]',   -- [{url, kind: image|video}]
  flair_id TEXT,
  flair_text TEXT,
  nsfw INTEGER NOT NULL DEFAULT 0,
  scheduled_at INTEGER NOT NULL,
  next_attempt_at INTEGER NOT NULL,   -- equals scheduled_at until a temporary error pushes it back
  status TEXT NOT NULL DEFAULT 'scheduled', -- scheduled | publishing | ready (reddit: waiting for you to post it) | published | failed
  attempts INTEGER NOT NULL DEFAULT 0,
  ext_id TEXT,
  permalink TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  published_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_social_due ON social_posts(status, next_attempt_at);
`);

export interface Account { id: number; platform: Platform; ext_id: string; name: string; picture: string | null; token: string; use_proof: number; error: string | null; created_at: number }
export interface SocialPost {
  id: number; platform: Platform; account_id: number | null; subreddit: string | null; type: 'text' | 'link' | 'image' | 'video';
  title: string; text: string; link: string; media: string; flair_id: string | null; flair_text: string | null; nsfw: number;
  scheduled_at: number; next_attempt_at: number; status: string; attempts: number; ext_id: string | null; permalink: string | null;
  error: string | null; created_at: number; published_at: number | null;
}

export class SocialError extends Error {
  constructor(
    message: string,
    public opts: { status?: number; code?: number; transient?: boolean; auth?: boolean } = {},
  ) {
    super(message);
  }
}

/**
 * fetch with a deadline. `creates` marks the one request that makes the post visible: when its outcome is unknown
 * (timeout, reset) it is never retried, because the post may already be live.
 */
export async function send(name: string, url: string | URL, init: RequestInit, creates = false): Promise<{ status: number; ok: boolean; json: any; text: string }> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(creates ? 90_000 : 30_000) });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON body */
    }
    return { status: res.status, ok: res.ok, json, text };
  } catch (e) {
    const neverSent = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'].includes(String((e as any)?.cause?.code ?? ''));
    if (creates && !neverSent) throw new SocialError(`${name} did not confirm the post in time. Check ${name} before retrying.`);
    throw new SocialError(`Could not reach ${name}: ${(e as Error).message}`, { transient: true });
  }
}

export const accountsOf = (p: Platform) => db.prepare('SELECT * FROM social_accounts WHERE platform = ? ORDER BY name').all(p) as Account[];
export const account = (id: number | null) => db.prepare('SELECT * FROM social_accounts WHERE id = ?').get(id) as Account | undefined;
export function tokenOf(a: Account): string {
  const t = open(a.token);
  if (!t) throw new SocialError(`The saved ${PLATFORM_NAMES[a.platform]} login for ${a.name} cannot be read (was SESSION_SECRET changed?). Connect it again.`, { auth: true });
  return t;
}
export function saveAccount(a: { platform: Platform; ext_id: string; name: string; picture?: string | null; token: string; use_proof?: boolean }): void {
  db.prepare(`INSERT INTO social_accounts (platform, ext_id, name, picture, token, use_proof, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(platform, ext_id) DO UPDATE SET name = excluded.name, picture = excluded.picture, token = excluded.token, use_proof = excluded.use_proof, error = NULL`)
    .run(a.platform, a.ext_id, a.name.slice(0, 200), a.picture ?? null, seal(a.token), a.use_proof === false ? 0 : 1, Date.now());
}
export const markAccount = (id: number, error: string | null) => void db.prepare('UPDATE social_accounts SET error = ? WHERE id = ?').run(error, id);

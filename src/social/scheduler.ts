/** Publishes due Facebook and Reddit posts. Each row is claimed first, so a post can never go out twice. */
import { appEnabled } from '../apps.js';
import { config } from '../config.js';
import { db, log, redact } from '../db.js';
import { notifyOwner } from '../mail.js';
import { fbPublish, fbVideoStatus } from './facebook.js';
import { rdAccount, rdAutomatic, rdPublish, submitUrl } from './reddit.js';
import { account, markAccount, PLATFORM_NAMES, PLATFORMS, SocialError, type SocialPost } from './store.js';

const MAX_ATTEMPTS = 3;
const RETRY_MS = Number(process.env.SOCIAL_RETRY_MS ?? 5 * 60_000);
const VIDEO_POLL_MS = Number(process.env.SOCIAL_VIDEO_POLL_MS ?? 30_000);
const running = new Set<Promise<void>>();
let stopping = false;
let timer: NodeJS.Timeout | undefined;

/** Reddit without API access: hand the post to the owner, filled in and one click away. */
function remind(p: SocialPost): void {
  db.prepare("UPDATE social_posts SET status = 'ready', error = NULL WHERE id = ? AND status = 'publishing'").run(p.id);
  const where = p.subreddit!.startsWith('u_') ? `u/${p.subreddit!.slice(2)}` : `r/${p.subreddit}`;
  log('info', `Reddit post #${p.id} is ready to post in ${where}`);
  void notifyOwner(
    `Time to post in ${where}: ${p.title.slice(0, 80)}`,
    `Your Reddit post for ${where} is due now.\n\nOpen it in Reddit, filled in:\n${submitUrl(p)}\n\n${p.type === 'image' ? 'Reddit cannot take the image from a link: download it from the dashboard and add it in the form.\n\n' : ''}Copy the text or mark it as posted:\n${config.baseUrl}/reddit/#ready`,
    { tag: 'reddit', key: `reddit-ready-${p.id}-${p.scheduled_at}` },
  );
}

async function run(id: number): Promise<void> {
  const claimed = db.prepare("UPDATE social_posts SET status = 'publishing', attempts = attempts + 1, error = NULL WHERE id = ? AND status = 'scheduled'").run(id);
  if (!claimed.changes) return;
  const p = db.prepare('SELECT * FROM social_posts WHERE id = ?').get(id) as SocialPost;
  const name = PLATFORM_NAMES[p.platform];
  if (p.platform === 'reddit' && !rdAutomatic(p)) return remind(p);
  const a = p.platform === 'reddit' ? rdAccount() : account(p.account_id);
  let extId: string;
  let url: string;
  try {
    if (!a) throw new SocialError('This Page was disconnected. Edit the post and pick a connected Page.');
    if (p.platform === 'facebook') {
      extId = await fbPublish(p, a);
      url = `https://www.facebook.com/${extId}`;
    } else {
      ({ id: extId, url } = await rdPublish(p, a));
    }
  } catch (e) {
    const opts = e instanceof SocialError ? e.opts : {};
    const msg = redact((e as Error).message).slice(0, 500);
    if (opts.auth && a) markAccount(a.id, msg);
    const retry = opts.transient && p.attempts < MAX_ATTEMPTS;
    db.prepare("UPDATE social_posts SET status = ?, error = ?, next_attempt_at = ? WHERE id = ? AND status = 'publishing'")
      .run(retry ? 'scheduled' : 'failed', msg, retry ? Date.now() + p.attempts * RETRY_MS : p.next_attempt_at, id);
    log(retry ? 'warn' : 'error', `${name} post #${id} ${retry ? 'will be retried' : 'failed'}: ${msg}`);
    if (!retry) void notifyOwner(`${name} post failed`, `A scheduled ${name} post could not be published.\n\n${msg}\n\nFix and retry it here:\n${config.baseUrl}/${p.platform}/`, { tag: 'social', key: `social-failed-${id}-${Date.now()}` });
    return;
  }
  // The post is live: nothing below may turn it back into something that gets sent again.
  db.prepare("UPDATE social_posts SET status = 'published', ext_id = ?, permalink = ?, published_at = ?, error = NULL WHERE id = ?").run(extId, url || null, Date.now(), id);
  if (a.error) markAccount(a.id, null);
  log('info', `Published ${name} post #${id}`);
  if (p.type === 'video') watchVideo(id, extId, a.id);
}

/** Facebook can still reject a video while processing it; then the post is shown as failed. */
function watchVideo(id: number, videoId: string, accountId: number, left = 40): void {
  setTimeout(async () => {
    const a = account(accountId);
    if (!a || stopping || left <= 0) return;
    const status = await fbVideoStatus(videoId, a).catch(() => 'processing');
    if (status === 'error') {
      db.prepare("UPDATE social_posts SET status = 'failed', error = 'Facebook could not process this video. Export it again as H.264 MP4 and retry.' WHERE id = ? AND ext_id = ?").run(id, videoId);
      log('error', `Facebook could not process the video of post #${id}`);
    } else if (status === 'processing' || status === 'uploading') watchVideo(id, videoId, accountId, left - 1);
  }, VIDEO_POLL_MS).unref();
}

function tick(): void {
  if (stopping) return;
  for (const platform of PLATFORMS) {
    if (!appEnabled(platform)) continue;
    const due = db.prepare("SELECT id FROM social_posts WHERE platform = ? AND status = 'scheduled' AND next_attempt_at <= ? ORDER BY next_attempt_at LIMIT 3").all(platform, Date.now()) as { id: number }[];
    for (const { id } of due) {
      const job: Promise<void> = run(id).catch((e) => log('error', `Post #${id}: ${(e as Error).message}`)).finally(() => running.delete(job));
      running.add(job);
    }
  }
}

export function startSocial(): void {
  const stuck = db.prepare("UPDATE social_posts SET status = 'failed', error = 'Interrupted by a server restart. Check whether it was posted before retrying.' WHERE status = 'publishing'").run();
  if (stuck.changes) log('warn', `${stuck.changes} Facebook/Reddit post(s) were interrupted mid-publish and marked failed`);
  timer = setInterval(tick, Number(process.env.SCHEDULER_TICK_MS ?? 20_000));
  timer.unref();
}
export async function stopSocial(): Promise<void> {
  stopping = true;
  clearInterval(timer);
  await Promise.all(running);
}

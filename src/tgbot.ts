/**
 * Posting from Telegram: a photo or video, a caption and a line with the time, sent to the owner's own bot, become a
 * scheduled post. Only the owner and team members whose "Telegram bot" switch is on are answered, each with the same
 * posting levels as on the dashboard; that is read from the database on every message.
 *
 * Messages are fetched (getUpdates), so the bot needs no public address, and a webhook another service has set on the
 * same bot is left alone.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request } from 'express';
import { createInstagramPost, saveUploads, UserError } from './api.js';
import { appEnabled, managed } from './apps.js';
import { config } from './config.js';
import { db, getSetting, log, redact, setSetting } from './db.js';
import { connected } from './instagram.js';
import linkedinDb, { MEDIA_DIR } from './linkedin/db.js';
import { createSocialPost, SocialUserError } from './social/routes.js';
import { accountsOf } from './social/store.js';
import { zone } from './smart.js';
import { memberById, stampFor, teamMember, tellReviewFor, type Member, type PostApp } from './team.js';
import { tg } from './telegram.js';
import { open } from './vault.js';
import { readWhen } from './when.js';

db.exec(`
CREATE TABLE IF NOT EXISTS tg_users (tg_id TEXT PRIMARY KEY, member_id INTEGER, name TEXT NOT NULL, linked_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tg_codes (hash TEXT PRIMARY KEY, member_id INTEGER, until INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tg_drafts (tg_id TEXT PRIMARY KEY, media TEXT NOT NULL DEFAULT '[]', caption TEXT, at INTEGER, target TEXT, story INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
-- Posts made from Telegram: told there when they are out, failed, approved or sent back.
CREATE TABLE IF NOT EXISTS tg_posts (app TEXT NOT NULL, post_id INTEGER NOT NULL, tg_id TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY (app, post_id));`);

if (!(db.pragma('table_info(tg_drafts)') as { name: string }[]).some((c) => c.name === 'kind')) db.exec("ALTER TABLE tg_drafts ADD COLUMN kind TEXT NOT NULL DEFAULT ''");

const FILE_API = process.env.TELEGRAM_API ?? 'https://api.telegram.org';
const MAX_FILE = 20 * 1024 * 1024; // what Telegram lets a bot download
const sha = (v: string) => crypto.createHash('sha256').update(v).digest('hex');
const token = () => open(getSetting('tg_token'));
export const botOn = () => !managed() && getSetting('tg_posting') === 'on' && !!getSetting('tg_token');

// ---------- who is writing ----------

/** The owner (null member), a team member, or undefined for anyone else. */
function personOf(tgId: string): { member: Member | null } | undefined {
  const row = db.prepare('SELECT member_id FROM tg_users WHERE tg_id = ?').get(tgId) as { member_id: number | null } | undefined;
  if (row?.member_id === null) return { member: null };
  if (row) {
    const m = memberById(row.member_id!);
    return m?.perms.telegram ? { member: m } : undefined;
  }
  // The private chat that alerts go to is the owner's own.
  return getSetting('tg_chat_id') === tgId ? { member: null } : undefined;
}
export function newLink(memberId: number | null): string {
  const code = crypto.randomBytes(24).toString('base64url');
  db.prepare('DELETE FROM tg_codes WHERE until < ? OR member_id IS ?').run(Date.now(), memberId);
  db.prepare('INSERT INTO tg_codes VALUES (?, ?, ?)').run(sha(code), memberId, Date.now() + 7 * 864e5);
  return `https://t.me/${getSetting('tg_bot')}?start=${code}`;
}

// ---------- where a post can go ----------

interface Target { key: string; app: PostApp; name: string }
function targets(m: Member | null): Target[] {
  const may = (a: PostApp) => !m || m.perms[a] > 0;
  const out: Target[] = [];
  if (may('instagram') && appEnabled('scheduler') && connected()) out.push({ key: 'instagram', app: 'instagram', name: `Instagram @${getSetting('ig_username')}` });
  if (may('facebook') && appEnabled('facebook')) for (const a of accountsOf('facebook')) out.push({ key: `facebook:${a.id}`, app: 'facebook', name: `Facebook ${a.name}` });
  if (may('linkedin') && appEnabled('linkedin')) for (const a of linkedinDb.prepare('select id, name from accounts order by id').all() as { id: number; name: string }[]) out.push({ key: `linkedin:${a.id}`, app: 'linkedin', name: `LinkedIn ${a.name ?? ''}`.trim() });
  return out;
}
const APP_WORD: [PostApp, RegExp][] = [['instagram', /(?<!\p{L})(?:instagram|insta|ig)(?!\p{L})/iu], ['facebook', /(?<!\p{L})(?:facebook|fb)(?!\p{L})/iu], ['linkedin', /(?<!\p{L})(?:linkedin|linked in)(?!\p{L})/iu]];
/** What the post is, when the message says so; otherwise the files decide (photo, reel, carousel). */
export type Kind = '' | 'post' | 'reel' | 'story' | 'carousel';
const KIND_WORD: [Kind, RegExp][] = [
  ['story', /(?<!\p{L})(?:story|stories|स्टोरी)(?!\p{L})/iu], ['reel', /(?<!\p{L})(?:reels?|रील)(?!\p{L})/iu], ['carousel', /(?<!\p{L})(?:carousel|album|slides?)(?!\p{L})/iu],
  ['post', /(?<!\p{L})(?:feed|(?:normal|simple|photo|image|picture|video)(?:\s+post)?|post)(?!\p{L})/iu],
];
const AROUND = /(?<![\p{L}\p{M}])(?:as|an?|type|hai|h|ye|yeh|it|is|isko|isse|ise|make|banao|bana|dalo|daalo|lagao|lagana|karna|karo|kar|do|dena|schedule|post|mein|me|on|par|pe|ko|to|है|इसे|में|पर)(?![\p{L}\p{M}])/giu;

/** Takes the "when and where" line out of a text; everything else is the caption, hashtags included. */
export function readText(text: string, now: number, tz: number) {
  const out: { caption: string; at: number | null; app: PostApp | null; kind: Kind; problem: string } = { caption: '', at: null, app: null, kind: '', problem: '' };
  const lines = text.split('\n');
  let timed = false;
  const order = [...lines.keys()].reverse(); // people write the time last, or first
  for (const i of order) {
    const line = lines[i].trim();
    if (!line || line.length > 80 || line.startsWith('#')) continue;
    const app = APP_WORD.find(([, re]) => re.test(line));
    const kind = KIND_WORD.find(([, re]) => re.test(line));
    let bare = APP_WORD.reduce((s, [, re]) => s.replace(re, ' '), line);
    if (kind) bare = bare.replace(kind[1], ' ');
    if (kind || app) bare = bare.replace(AROUND, ' ');
    bare = bare.replace(/^[\s,:;.\-–—|()]+|[\s,:;.\-–—|()]+$/g, '');
    // One line gives the time; the type and the place may be on it or on a line of their own ("reel").
    const when = bare && !timed ? readWhen(bare, now, tz) : null;
    if (!when && (bare || !(app || (kind && (kind[0] !== 'post' || /feed|\spost/i.test(line)))))) continue;
    if (when && 'at' in when) out.at = when.at;
    else if (when) out.problem = 'missing' in when ? 'I got the day but not the time. For example: kal 6 pm' : 'That time has already passed.';
    out.app ??= app?.[0] ?? null;
    out.kind ||= kind?.[0] ?? '';
    lines[i] = '\u0000';
    if (when) timed = true;
  }
  out.caption = lines.filter((l) => l !== '\u0000').join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return out;
}

// ---------- drafts ----------

interface Draft { tg_id: string; media: string; caption: string | null; at: number | null; target: string | null; kind: Kind; updated_at: number }
type Media = { url: string; kind: 'image' | 'video' };
const draftOf = (id: string) => db.prepare('SELECT * FROM tg_drafts WHERE tg_id = ? AND updated_at > ?').get(id, Date.now() - 864e5) as Draft | undefined;
const dropDraft = (id: string) => db.prepare('DELETE FROM tg_drafts WHERE tg_id = ?').run(id);
function change(id: string, patch: Partial<Omit<Draft, 'tg_id'>>): Draft {
  if (!draftOf(id)) db.prepare('INSERT OR REPLACE INTO tg_drafts (tg_id, updated_at) VALUES (?, ?)').run(id, Date.now());
  for (const [k, v] of Object.entries({ ...patch, updated_at: Date.now() })) db.prepare(`UPDATE tg_drafts SET ${k} = ? WHERE tg_id = ?`).run(v, id);
  return draftOf(id)!;
}

type Button = { text: string; callback_data: string };
const say = (chat: string, text: string, buttons?: Button[][]) => tg(token(), 'sendMessage', { chat_id: chat, text: [...text].slice(0, 4000).join(''), link_preview_options: { is_disabled: true }, ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}) });
const show = (at: number) => new Date(at + zone() * 60_000).toLocaleString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const HELP = `Send a photo or video with the caption. Put the time on its own line:

New chocolate cake 🎂
#cake #jalandhar
kal 6 pm

Times I understand: kal 6 pm, 3 jan 18:30, monday 10 am, aaj shaam 7 baje, in 2 hours, now.
It goes to Instagram. To post elsewhere add the name to that line: "kal 6 pm facebook", "kal 6 pm linkedin". 
What should it be? Write it on that line too:
"reel kal 6 pm" - a reel (send a video)
"story kal 6 pm" - an Instagram story
"post kal 6 pm" - a normal photo post
"carousel kal 6 pm" - several photos sent together
Without a word, a photo becomes a post, a video a reel, several files a carousel.

/posts shows what is scheduled
/cancel drops the post you are writing`;

const typeOf = (kind: Kind, media: Media[]) => (kind === 'story' ? 'STORIES' : media.length > 1 ? 'CAROUSEL' : media[0].kind === 'video' ? 'REELS' : 'IMAGE');
const TYPE_NAME: Record<string, string> = { IMAGE: 'Photo post', REELS: 'Reel', STORIES: 'Story', CAROUSEL: 'Carousel' };
/** Why these files cannot be the type that was asked for; empty when they can. */
function misfit(kind: Kind, media: Media[]): string {
  if (!media.length) return '';
  if (kind === 'reel' && (media.length > 1 || media[0].kind !== 'video')) return 'A reel needs one video. Send the video now';
  if (kind === 'story' && media.length > 1) return 'A story holds one photo or video. Send just that one now';
  if (kind === 'carousel' && media.length < 2) return 'A carousel needs 2 or more photos. Select them all and send them together now';
  return '';
}

/** Asks for whatever is still missing, one thing at a time; with everything there, schedules the post. */
async function advance(id: string, member: Member | null, d: Draft): Promise<void> {
  const media = JSON.parse(d.media) as Media[];
  const all = targets(member);
  if (!all.length) return void (await say(id, 'There is no connected account you can post to.'));
  let target = all.find((t) => t.key === d.target);
  if (!target) {
    const wanted = (d.target as PostApp | null) ?? all[0].app;
    const some = all.filter((t) => t.app === wanted);
    if (!some.length) { change(id, { target: null }); return void (await say(id, `You cannot post to ${wanted} from here. You can post to: ${[...new Set(all.map((t) => t.app))].join(', ')}.`)); }
    if (some.length > 1) return void (await say(id, 'Which account?', some.slice(0, 20).map((t) => [{ text: t.name, callback_data: `to:${t.key}` }])));
    target = some[0];
  }
  if (d.kind === 'story' && target.app !== 'instagram') {
    const ig = all.some((t) => t.app === 'instagram');
    return void (await say(id, `I can make stories on Instagram only, not on ${target.name}. What should I do?`, [[{ text: 'Normal post there', callback_data: 'kind:post' }, ...(ig ? [{ text: 'Story on Instagram', callback_data: 'to:instagram' }] : [])]]));
  }
  if (!media.length && (target.app === 'instagram' || !d.caption || d.kind === 'reel' || d.kind === 'carousel')) return void (await say(id, d.kind === 'reel' ? 'Now send the video for the reel.' : d.kind === 'carousel' ? 'Now send the photos, all together.' : 'Now send the photo or video.'));
  const wrong = misfit(d.kind, media);
  if (wrong) {
    const other = media.length > 1 ? [{ text: 'Make it a carousel', callback_data: 'kind:carousel' }] : [{ text: media[0].kind === 'video' ? 'Make it a reel' : 'Make it a photo post', callback_data: 'kind:post' }, ...(d.kind !== 'story' && target.app === 'instagram' ? [{ text: 'Make it a story', callback_data: 'kind:story' }] : [])];
    return void (await say(id, `${wrong}, or choose:`, [other]));
  }
  if (d.caption === null && d.kind !== 'story') return void (await say(id, 'What is the caption? You can add the time on the last line.', [[{ text: 'No caption', callback_data: 'nocap' }]]));
  if (d.at === null) {
    return void (await say(id, 'When should it go out? Write it, for example: kal 6 pm', [
      [{ text: 'Now', callback_data: 'at:now' }, { text: 'Today 7 pm', callback_data: 'at:today 7 pm' }],
      [{ text: 'Tomorrow 10 am', callback_data: 'at:tomorrow 10 am' }, { text: 'Tomorrow 7 pm', callback_data: 'at:tomorrow 7 pm' }]]));
  }
  const at = Math.max(d.at, Date.now()), caption = d.caption ?? '';
  const st = stampFor(member, target.app);
  let postId: number;
  if (target.app === 'instagram') {
    // Stories have no caption; it is kept, in case the post is changed back from a story.
    postId = createInstagramPost({ type: typeOf(d.kind, media), media, caption, scheduled_at: at }, st);
  } else if (target.app === 'facebook') postId = createSocialPost('facebook', { account_id: Number(target.key.split(':')[1]), text: caption, media, scheduled_at: at }, st);
  else postId = createLinkedInPost(Number(target.key.split(':')[1]), caption, media, at, member, st.status);
  dropDraft(id);
  db.prepare('INSERT OR REPLACE INTO tg_posts VALUES (?, ?, ?, ?)').run(target.app, postId, id, st.status);
  tellReviewFor(member, target.app, postId, caption);
  const soon = at - Date.now() < 60_000;
  const story = d.kind === 'story', what = target.app === 'instagram' ? TYPE_NAME[typeOf(d.kind, media)] : !media.length ? 'Text post' : media[0].kind === 'video' ? 'Video' : media.length > 1 ? 'Photos' : 'Photo post';
  await say(id, `${st.status === 'review' ? '📝 Sent to the owner for approval' : soon ? '🚀 Publishing now' : '✅ Scheduled'}\n${target.name} · ${what}\n${soon ? '' : `${show(at)}\n`}${media.length > 1 ? `${media.length} files\n` : ''}${caption ? (story ? '\nInstagram stories have no caption, so your text will not show. Write it on the photo or video itself.' : `\n${caption.slice(0, 300)}`) : ''}`,
    [...(!soon && target.app === 'instagram' && media.length === 1 ? [[switchButton(story, media[0].kind, postId)]] : []), [...(soon ? [] : [{ text: 'Change time', callback_data: `time:${target.app}:${postId}` }]), { text: 'Cancel post', callback_data: `del:${target.app}:${postId}` }]]);
}

const switchButton = (story: boolean, file: Media['kind'], postId: number): Button => (story ? { text: file === 'video' ? 'Make it a reel' : 'Make it a photo post', callback_data: `feed:instagram:${postId}` } : { text: 'Make it a story', callback_data: `story:instagram:${postId}` });

function createLinkedInPost(account: number, text: string, media: Media[], at: number, m: Member | null, status: string): number {
  const videos = media.filter((x) => x.kind === 'video').length;
  if ([...text].length > 3000) throw new UserError('LinkedIn posts can be at most 3,000 characters');
  if (!text) throw new UserError('LinkedIn posts need some text');
  if (videos && media.length > 1) throw new UserError('A LinkedIn post can hold one video, or up to 9 photos');
  if (media.length > 9) throw new UserError('A LinkedIn post can hold up to 9 photos');
  const now = Date.now();
  let user = (m ? linkedinDb.prepare('select id from users where email = ?').get(m.email) : linkedinDb.prepare("select id from users where role = 'admin' order by id limit 1").get()) as { id: number } | undefined;
  if (!user && m) {
    // Same as on the LinkedIn pages: the hash is not a real one, so this row can never be used to sign in there.
    linkedinDb.prepare("insert into users(email,name,hash,role,created_at) values(?,?,'!','editor',?)").run(m.email, m.name, now);
    user = linkedinDb.prepare('select id from users where email = ?').get(m.email) as { id: number };
  }
  return linkedinDb.transaction(() => {
    const ids = media.map((x) => {
      const from = path.join(config.dataDir, 'media', path.basename(new URL(x.url).pathname));
      const ext = x.kind === 'video' ? 'mp4' : 'jpg', file = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
      if (x.kind === 'video' && !from.endsWith('.mp4')) throw new UserError('LinkedIn needs an MP4 video');
      fs.copyFileSync(from, path.join(MEDIA_DIR, file));
      fs.rmSync(from, { force: true });
      return Number(linkedinDb.prepare('insert into media(file,kind,mime,name,size,created_by,created_at) values(?,?,?,?,?,?,?)').run(file, x.kind, x.kind === 'video' ? 'video/mp4' : 'image/jpeg', 'telegram', fs.statSync(path.join(MEDIA_DIR, file)).size, user!.id, now).lastInsertRowid);
    });
    const id = Number(linkedinDb.prepare('insert into posts(account_id,text,when_at,status,created_by,created_at,updated_at,type,media_json) values(?,?,?,?,?,?,?,?,?)')
      .run(account, text, at, status, user!.id, now, now, videos ? 'video' : media.length ? 'image' : 'text', media.length ? JSON.stringify(ids.map((i) => ({ id: i, label: '' }))) : null).lastInsertRowid);
    for (const i of ids) linkedinDb.prepare('update media set post_id = ? where id = ?').run(id, i);
    return id;
  })();
}

// ---------- posts already made ----------

const TABLE: Record<string, { db: any; table: string; at: string }> = {
  instagram: { db, table: 'posts', at: 'scheduled_at' }, facebook: { db, table: 'social_posts', at: 'scheduled_at' }, linkedin: { db: linkedinDb, table: 'posts', at: 'when_at' },
};
/** A post this person made from Telegram, or for the owner any post made from Telegram, while it is still waiting. */
function ownPost(id: string, member: Member | null, app: string, postId: number): boolean {
  const made = db.prepare('SELECT tg_id FROM tg_posts WHERE app = ? AND post_id = ?').get(app, postId) as { tg_id: string } | undefined;
  if (!made || (member && made.tg_id !== id) || (member && !member.perms[app as PostApp])) return false;
  const t = TABLE[app];
  return !!t.db.prepare(`SELECT 1 FROM ${t.table} WHERE id = ? AND status IN ('scheduled','review')`).get(postId);
}
const moving = new Map<string, { app: string; id: number; until: number }>(); // "Change time" was pressed; the next text is the time

async function list(id: string, member: Member | null): Promise<void> {
  const rows: { at: number; line: string }[] = [];
  const mine = (app: string) => (db.prepare(`SELECT post_id FROM tg_posts WHERE app = ?${member ? ' AND tg_id = ?' : ''}`).all(...(member ? [app, id] : [app])) as { post_id: number }[]).map((r) => r.post_id);
  for (const [app, t] of Object.entries(TABLE)) for (const p of mine(app)) {
    const r = t.db.prepare(`SELECT *, ${t.at} AS at FROM ${t.table} WHERE id = ? AND status IN ('scheduled','review')`).get(p) as any;
    if (r) rows.push({ at: r.at, line: `${show(r.at)} · ${app}${app === 'instagram' ? ` · ${TYPE_NAME[r.type]}` : ''}${r.status === 'review' ? ' · waiting for approval' : ''}\n${String(r.caption ?? r.text ?? '').split('\n')[0].slice(0, 80) || '(no caption)'}` });
  }
  rows.sort((a, b) => a.at - b.at);
  await say(id, rows.length ? rows.slice(0, 15).map((r) => r.line).join('\n\n') : 'Nothing is scheduled from Telegram. Send a photo to begin.');
}

// ---------- incoming ----------

async function download(fileId: string, name: string): Promise<{ path: string; originalname: string; size: number }> {
  const f = await tg(token(), 'getFile', { file_id: fileId });
  if (Number(f.file_size) > MAX_FILE) throw new UserError('Telegram only gives me files up to 20 MB. Upload this one on the dashboard.');
  const res = await fetch(`${FILE_API}/file/bot${token()}/${f.file_path}`, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new UserError('Telegram did not give me that file. Send it again.');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_FILE) throw new UserError('That file is too large.');
  const dir = path.join(config.dataDir, 'tmp');
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `tg-${crypto.randomBytes(8).toString('hex')}`);
  fs.writeFileSync(tmp, buf);
  return { path: tmp, originalname: name, size: buf.length };
}
/** The file in a message: a photo (largest size), a video, or either sent "as a file". */
function fileIn(msg: any): { id: string; name: string } | null {
  if (msg.photo?.length) return { id: msg.photo.at(-1).file_id, name: 'photo.jpg' };
  const v = msg.video ?? msg.animation ?? msg.document;
  if (!v) return null;
  if (Number(v.file_size) > MAX_FILE) throw new UserError('Telegram only gives me files up to 20 MB. Upload this one on the dashboard.');
  const mime = String(v.mime_type ?? '');
  const ext = mime === 'video/mp4' ? '.mp4' : mime === 'video/quicktime' ? '.mov' : /^image\/(jpeg|png|webp|heic|heif)$/.test(mime) ? `.${mime.slice(6)}` : '';
  if (!ext) throw new UserError('Send a photo (JPG, PNG, WebP) or a video (MP4, MOV).');
  return { id: v.file_id, name: `file${ext}` };
}

const albums = new Map<string, NodeJS.Timeout>(); // photos sent together arrive as separate messages
const strangers = new Map<string, number>();

function applyText(id: string, d: Draft | undefined, text: string): { draft: Draft; problem: string; read: boolean } {
  const r = readText(text, Date.now(), zone());
  const patch: Partial<Draft> = {};
  if (r.at !== null) patch.at = r.at;
  if (r.app) patch.target = r.app;
  if (r.kind) patch.kind = r.kind;
  if (r.kind === 'story' && !r.app && !d?.target) patch.target = 'instagram';
  // While only the time is missing, other words are not taken for a new caption.
  const wantsTime = !!d && d.caption !== null && d.at === null && JSON.parse(d.media).length > 0;
  if (r.caption && !wantsTime) patch.caption = d?.caption ? `${d.caption}\n${r.caption}` : r.caption;
  return { draft: change(id, patch), problem: r.problem, read: Object.keys(patch).length > 0 };
}

async function onMessage(msg: any): Promise<void> {
  if (msg.chat?.type !== 'private' || msg.from?.is_bot) return;
  const id = String(msg.from.id);
  const text = String(msg.text ?? msg.caption ?? '').trim();
  const start = /^\/start(?:@\w+)?\s+([\w-]{32})$/.exec(text);
  if (start) {
    const c = db.prepare('SELECT member_id FROM tg_codes WHERE hash = ? AND until > ?').get(sha(start[1]), Date.now()) as { member_id: number | null } | undefined;
    if (!c || (c.member_id !== null && !memberById(c.member_id)?.perms.telegram)) return void (await say(id, 'This link was already used or has expired. Ask for a new one.'));
    db.prepare('DELETE FROM tg_codes WHERE hash = ?').run(sha(start[1]));
    if (c.member_id !== null) db.prepare('DELETE FROM tg_users WHERE member_id = ?').run(c.member_id); // one Telegram account per member
    const name = [msg.from.first_name, msg.from.last_name].filter(Boolean).join(' ').slice(0, 80) || String(msg.from.username ?? id);
    db.prepare('INSERT OR REPLACE INTO tg_users VALUES (?, ?, ?, ?)').run(id, c.member_id, name, Date.now());
    log('info', `Telegram connected for posting: ${name}`);
    return void (await say(id, `✅ Connected.\n\n${HELP}`));
  }
  const who = personOf(id);
  if (!who) {
    if ((strangers.get(id) ?? 0) > Date.now() - 3600_000) return;
    if (strangers.size > 1000) strangers.clear();
    strangers.set(id, Date.now());
    return void (await say(id, 'This bot is private. Ask its owner for a link to use it.'));
  }
  const { member } = who;
  if (/^\/(start|help)(@\w+)?$/.test(text)) return void (await say(id, HELP));
  if (/^\/posts(@\w+)?$/.test(text)) return list(id, member);
  if (/^\/cancel(@\w+)?$/.test(text)) { moving.delete(id); dropDraft(id); return void (await say(id, 'Dropped. Send a photo or video to begin again.')); }

  const file = fileIn(msg);
  const move = moving.get(id);
  if (move && !file && move.until > Date.now()) {
    const w = readWhen(text, Date.now(), zone());
    if (!w || !('at' in w)) return void (await say(id, w && 'past' in w ? 'That time has already passed. Write another one.' : 'I could not read that time. For example: kal 6 pm'));
    moving.delete(id);
    if (!ownPost(id, member, move.app, move.id)) return void (await say(id, 'That post can no longer be changed.'));
    const t = TABLE[move.app];
    t.db.prepare(`UPDATE ${t.table} SET ${t.at} = ?${move.app === 'facebook' ? ', next_attempt_at = ?' : ''} WHERE id = ?`).run(...(move.app === 'facebook' ? [w.at, w.at, move.id] : [w.at, move.id]));
    return void (await say(id, `✅ Moved to ${show(w.at)}`));
  }
  moving.delete(id);

  if (file) {
    const [saved] = await saveUploads([await download(file.id, file.name)]);
    const group = msg.media_group_id ? `${id}:${msg.media_group_id}` : '';
    const same = group && albums.has(group);
    const old = draftOf(id);
    // A new photo begins a new post, unless it belongs to the album being sent or completes text sent before it.
    // A file sent because the first one did not suit the type takes its place, and caption and time stay.
    if (old && !same && JSON.parse(old.media).length) { if (!text && misfit(old.kind, JSON.parse(old.media))) change(id, { media: '[]' }); else dropDraft(id); }
    const media = [...JSON.parse(draftOf(id)?.media ?? '[]'), { url: saved.url, kind: saved.kind }] as Media[];
    if (media.length > 20) throw new UserError('A carousel can hold up to 20 files');
    let d = change(id, { media: JSON.stringify(media) }), problem = '';
    if (text) ({ draft: d, problem } = applyText(id, d, text));
    if (!group) { if (problem) await say(id, problem); return advance(id, member, d); }
    clearTimeout(albums.get(group));
    albums.set(group, setTimeout(() => {
      albums.delete(group);
      const now = draftOf(id), p = personOf(id);
      if (now && p) void advance(id, p.member, now).catch((e) => failed(id, e));
    }, Number(process.env.TG_ALBUM_MS ?? 2000)));
    return;
  }
  if (!text || text.startsWith('/')) return void (await say(id, HELP));
  const { draft, problem, read } = applyText(id, draftOf(id), text);
  if (problem) return void (await say(id, problem));
  if (!read) return void (await say(id, 'I could not read that time. For example: kal 6 pm, or 3 jan 18:30'));
  await advance(id, member, draft);
}

async function onButton(q: any): Promise<void> {
  const id = String(q.from.id), data = String(q.data ?? '');
  const who = q.message?.chat?.type === 'private' ? personOf(id) : undefined;
  const done = (text?: string) => tg(token(), 'answerCallbackQuery', { callback_query_id: q.id, ...(text ? { text } : {}) }).catch(() => {});
  if (!who) return void (await done('You no longer have access.'));
  const clear = () => tg(token(), 'editMessageReplyMarkup', { chat_id: id, message_id: q.message.message_id }).catch(() => {});
  const post = /^(del|time|story|feed):(instagram|facebook|linkedin):(\d+)$/.exec(data);
  if (post) {
    if (!ownPost(id, who.member, post[2], Number(post[3]))) { await clear(); return void (await done('That post can no longer be changed.')); }
    if (post[1] === 'time') { moving.set(id, { app: post[2], id: Number(post[3]), until: Date.now() + 15 * 60_000 }); await done(); return void (await say(id, 'What is the new time? For example: kal 6 pm')); }
    if (post[1] === 'story' || post[1] === 'feed') {
      const row = db.prepare('SELECT media, caption, scheduled_at FROM posts WHERE id = ?').get(Number(post[3])) as { media: string; caption: string; scheduled_at: number };
      const files = JSON.parse(row.media) as Media[], story = post[1] === 'story';
      if (post[2] !== 'instagram' || files.length !== 1) return void (await done());
      const type = typeOf(story ? 'story' : 'post', files), again = stampFor(who.member, 'instagram').status === 'review';
      db.prepare(`UPDATE posts SET type = ?${again ? ", status = 'review', review_note = NULL" : ''} WHERE id = ? AND status IN ('scheduled','review')`).run(type, Number(post[3]));
      await clear(); await done();
      return void (await say(id, `✅ It is now a ${TYPE_NAME[type].toLowerCase()}, ${again ? 'waiting for approval, ' : ''}for ${show(row.scheduled_at)}.${story && row.caption ? '\nStories have no caption, so your text will not show.' : ''}`,
        [[switchButton(story, files[0].kind, Number(post[3]))], [{ text: 'Change time', callback_data: `time:instagram:${post[3]}` }, { text: 'Cancel post', callback_data: `del:instagram:${post[3]}` }]]));
    }
    const t = TABLE[post[2]];
    t.db.prepare(`DELETE FROM ${t.table} WHERE id = ? AND status IN ('scheduled','review')`).run(Number(post[3]));
    db.prepare('DELETE FROM tg_posts WHERE app = ? AND post_id = ?').run(post[2], Number(post[3]));
    await clear(); await done('Cancelled');
    return void (await say(id, 'Cancelled. It will not be posted.'));
  }
  const d = draftOf(id);
  await clear(); await done();
  if (!d) return void (await say(id, 'That post is no longer being written. Send the photo again.'));
  if (data === 'nocap') return advance(id, who.member, change(id, { caption: '' }));
  const kind = /^kind:(post|story|carousel)$/.exec(data)?.[1] as Kind | undefined;
  if (kind) return advance(id, who.member, change(id, { kind }));
  if (data.startsWith('to:')) return advance(id, who.member, change(id, { target: data.slice(3) }));
  if (data.startsWith('at:')) {
    const w = readWhen(data.slice(3), Date.now(), zone());
    if (!w || !('at' in w)) return void (await say(id, 'That time has already passed. Write another one, for example: kal 6 pm'));
    return advance(id, who.member, change(id, { at: w.at }));
  }
}

const known = (e: unknown) => e instanceof UserError || e instanceof SocialUserError;
async function failed(id: string, e: unknown): Promise<void> {
  if (!known(e)) log('error', `Telegram posting: ${redact((e as Error).message)}`);
  // The draft stays, so what is wrong can be corrected with one more message; /cancel drops it.
  await say(id, known(e) ? `${(e as Error).message}\n\nSend it again, or /cancel.` : 'Something went wrong. Try again in a minute.').catch(() => {});
}
export async function handle(u: any): Promise<void> {
  try {
    if (u.message) await onMessage(u.message);
    else if (u.callback_query) await onButton(u.callback_query);
  } catch (e) {
    const id = u.message?.from?.id ?? u.callback_query?.from?.id;
    if (id) await failed(String(id), e);
  }
}

/** Tells people how their Telegram posts ended. */
async function follow(): Promise<void> {
  for (const p of db.prepare('SELECT * FROM tg_posts').all() as { app: string; post_id: number; tg_id: string; status: string }[]) {
    const t = TABLE[p.app];
    const row = t.db.prepare(`SELECT * FROM ${t.table} WHERE id = ?`).get(p.post_id) as any;
    const drop = () => db.prepare('DELETE FROM tg_posts WHERE app = ? AND post_id = ?').run(p.app, p.post_id);
    if (!row || !personOf(p.tg_id)) { drop(); continue; }
    const now = row.status === 'review' && row.review_note ? 'back' : row.status;
    if (now === p.status || now === 'publishing' || now === 'ready') continue;
    const what = `"${String(row.caption ?? row.text ?? '').split('\n')[0].slice(0, 60) || 'your post'}"`;
    const text = now === 'published' ? `✅ Published on ${p.app}: ${what}` : now === 'failed' ? `⚠️ Could not publish on ${p.app}: ${what}\n${redact(String(row.error ?? '')).slice(0, 300)}`
      : now === 'back' ? `✏️ Sent back: ${what}\n${row.review_note}\n\nChange it on the dashboard, or cancel it with /posts and send a new one.` : now === 'scheduled' && p.status !== 'scheduled' ? `👍 Approved: ${what}\nGoes out ${show(row[t.at])}` : '';
    if (now === 'published') drop(); else db.prepare('UPDATE tg_posts SET status = ? WHERE app = ? AND post_id = ?').run(now, p.app, p.post_id);
    if (text) await say(p.tg_id, text).catch(() => {});
  }
}

// ---------- the loop ----------

let problem = '';
let running = false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms).unref());
async function loop(): Promise<void> {
  if (running) return;
  running = true;
  while (botOn()) {
    try {
      const updates = (await tg(token(), 'getUpdates', { offset: Number(getSetting('tg_offset') || 0), timeout: 25, allowed_updates: ['message', 'callback_query'] }, 40_000)) as any[];
      problem = '';
      for (const u of updates) {
        setSetting('tg_offset', String(u.update_id + 1)); // first, so a message that breaks something is not read again
        // Nothing older than an hour: what was written while this was off is not acted on by surprise.
        if (u.message && Date.now() / 1000 - Number(u.message.date) > 3600) continue;
        await handle(u);
      }
    } catch (e) {
      const text = redact((e as Error).message);
      const busy = /conflict|webhook/i.test(text);
      const next = busy ? 'Another service is reading this bot (for example a Telegram Trigger in n8n). Make a separate bot for posting, or stop the other one.' : text;
      if (next !== problem) log('warn', `Telegram posting: ${next}`);
      problem = next;
      await sleep(busy ? 60_000 : 10_000);
    }
  }
  running = false;
}
export function startTelegramBot(): void {
  if (managed()) return;
  void loop();
  let busy = false;
  setInterval(() => {
    void loop(); // also picks it up when it was switched on, or the bot was changed
    if (busy || !botOn()) return;
    busy = true;
    void follow().catch((e) => log('error', `Telegram posting: ${redact((e as Error).message)}`)).finally(() => (busy = false));
  }, Number(process.env.REMINDER_TICK_MS ?? 20_000)).unref();
}

// ---------- dashboard ----------

const linked = (memberId: number | null) => (db.prepare('SELECT name FROM tg_users WHERE member_id IS ? ORDER BY linked_at DESC').get(memberId) as { name: string } | undefined)?.name ?? null;
const view = () => ({
  bot: getSetting('tg_bot') || null, hasToken: !!getSetting('tg_token'), on: botOn(), problem: botOn() ? problem : '',
  owner: linked(null) ?? (personOf(getSetting('tg_chat_id') || '-') ? getSetting('tg_chat_name') || 'You' : null),
  members: Object.fromEntries((db.prepare('SELECT member_id, name FROM tg_users WHERE member_id IS NOT NULL').all() as { member_id: number; name: string }[]).map((r) => [r.member_id, r.name])),
});
export const telegramRouter = express.Router();
telegramRouter.use((_req, res, next) => (managed() ? void res.status(404).json({ error: 'Not found' }) : next()));
const reply = (fn: (req: Request) => unknown): express.RequestHandler => (req, res) => {
  try {
    res.json(fn(req));
  } catch (e) {
    if (!(e instanceof UserError)) log('error', `Telegram posting: ${redact((e as Error).message)}`);
    res.status(e instanceof UserError ? 400 : 500).json({ error: e instanceof UserError ? e.message : 'Something went wrong' });
  }
};
telegramRouter.get('/', reply(view));
telegramRouter.put('/', reply((req) => {
  if (req.body?.on && !getSetting('tg_token')) throw new UserError('Connect your bot first, under Tools → Reminders → Telegram');
  setSetting('tg_posting', req.body?.on ? 'on' : 'off');
  problem = '';
  void loop();
  return view();
}));
/** A one-time link that connects a Telegram account: a member's own, or for the owner anyone's on the team. */
telegramRouter.post('/link', reply((req) => {
  if (!botOn()) throw new UserError('Posting from Telegram is switched off');
  const me = teamMember(req);
  const memberId = me ? me.id : req.body?.member_id == null ? null : Number(req.body.member_id);
  const m = memberId === null ? null : memberById(memberId);
  if (memberId !== null && !m) throw new UserError('That team member has no access right now');
  if (m && !m.perms.telegram) throw new UserError('Switch on "Telegram bot" for them first');
  return { link: newLink(memberId) };
}));
telegramRouter.delete('/link/:id', reply((req) => {
  db.prepare('DELETE FROM tg_users WHERE member_id = ?').run(Number(req.params.id));
  db.prepare('DELETE FROM tg_codes WHERE member_id = ?').run(Number(req.params.id));
  return view();
}));

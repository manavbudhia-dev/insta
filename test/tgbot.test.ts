/** Posting from Telegram, against a mock Telegram: times, drafts, albums, team permissions, and strangers. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import sharp from 'sharp';
import { readWhen } from '../src/when.js';

const PORT = 34871;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-tg-'));
Object.assign(process.env, { DATA_DIR: dir, ADMIN_PASSWORD: 'correct-horse-battery', SESSION_SECRET: 's'.repeat(32), META_APP_SECRET: 'x'.repeat(20), BASE_URL: 'https://insta.example', META_APP_ID: '1', META_CONFIG_ID: '2', TELEGRAM_API: `http://127.0.0.1:${PORT}`, TG_ALBUM_MS: '150', REMINDER_TICK_MS: '100', CONTROL_SECRET: '' });
const { handle, newLink, readText, startTelegramBot } = await import('../src/tgbot.js');
const { db, setSetting } = await import('../src/db.js');
const { seal } = await import('../src/vault.js');
const { default: li } = await import('../src/linkedin/db.js');

const sent: any[] = [];
let queue: any[] = [];
let jpg: Buffer;
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(200)]);
const mock = http.createServer((req, res) => {
  let b = '';
  req.on('data', (d) => (b += d));
  req.on('end', () => {
    const method = req.url!.split('/').at(-1)!;
    if (req.url!.startsWith('/file/')) return void res.end(req.url!.endsWith('.mp4') ? mp4 : jpg);
    const body = b ? JSON.parse(b) : {};
    const ok = (result: unknown) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ ok: true, result })); };
    if (method === 'getUpdates') { const q = queue.filter((u) => u.update_id >= body.offset); queue = []; return void setTimeout(() => ok(q), q.length ? 0 : 50); }
    if (method === 'getFile') return ok({ file_path: JSON.parse(b).file_id === 'v' ? 'videos/1.mp4' : 'photos/1.jpg', file_size: 1000 });
    if (method === 'sendMessage') sent.push(body);
    ok({ message_id: 1 });
  });
});
before(async () => {
  jpg = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#f0f' } }).jpeg().toBuffer();
  await new Promise<void>((r) => mock.listen(PORT, '127.0.0.1', r));
  fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
  for (const [k, v] of Object.entries({ tg_token: seal('123456789:' + 'A'.repeat(35)), tg_bot: 'zeal_bot', tg_chat_id: '1', tg_chat_name: 'Manav', tg_posting: 'on', ig_token: seal('tok'), ig_user_id: '178', ig_username: 'zealcoder_in' })) setSetting(k, v);
});
after(() => { setSetting('tg_posting', 'off'); mock.closeAllConnections(); mock.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const IST = 330;
const now = Date.parse('2026-12-27T19:00:00+05:30'); // Sunday
const when = (s: string) => { const w = readWhen(s, now, IST); return w && 'at' in w ? new Date(w.at + IST * 60_000).toISOString().slice(0, 16) : w; };
test('times are read as people write them', () => {
  for (const [s, want] of Object.entries({
    'kal 6 pm': '2026-12-28T18:00', 'Kal shaam 7 baje': '2026-12-28T19:00', 'tomorrow at 10:30am': '2026-12-28T10:30', '3 jan 18:30': '2027-01-03T18:30', 'January 3rd, 6 pm': '2027-01-03T18:00',
    'monday 10 am': '2026-12-28T10:00', 'sunday 10 am': '2027-01-03T10:00', 'aaj raat 9 baje': '2026-12-27T21:00', '31/12 9:15 pm': '2026-12-31T21:15', '6 pm': '2026-12-28T18:00', '8 pm': '2026-12-27T20:00',
    'time: parso subah 8': '2026-12-29T08:00', 'in 2 hours': '2026-12-27T21:00', '30 min baad': '2026-12-27T19:30', now: '2026-12-27T19:00', '⏰ kal 5 baje': '2026-12-28T17:00', 'कल शाम 6 बजे': '2026-12-28T18:00',
  })) assert.equal(when(s), want, s);
  assert.deepEqual(when('kal'), { missing: 'time' });
  assert.deepEqual(when('aaj 10 am'), { past: true });
  for (const s of ['Order now', '2 kg cake', 'Open till 9 pm daily', '32 jan 5 pm', '25:00', 'sale 50%', 'New cake for monday mood', '13 pm']) assert.equal(when(s), null, s);
});

let n = 0;
const from = (id: number, x: any) => handle({ update_id: ++n, message: { message_id: n, date: Date.now() / 1000, chat: { id, type: 'private' }, from: { id, first_name: 'P' + id }, ...x } });
const press = (id: number, data: string) => handle({ update_id: ++n, callback_query: { id: 'q', data, from: { id }, message: { message_id: 1, chat: { id, type: 'private' } } } });
const photo = [{ file_id: 'small' }, { file_id: 'big' }];
const last = () => db.prepare('SELECT * FROM posts ORDER BY id DESC').get() as any;
const count = () => (db.prepare('SELECT COUNT(*) n FROM posts').get() as any).n;
const member = (id: number, perms: any) => db.prepare("INSERT INTO team_members (id, email, name, perms, created_at) VALUES (?, ?, ?, ?, 1)").run(id, `m${id}@x.co`, `M${id}`, JSON.stringify(perms));
const join = async (tgId: number, memberId: number) => from(tgId, { text: `/start ${newLink(memberId).split('start=')[1]}` });

test('a photo with a caption, hashtags and a time is scheduled at once', async () => {
  await from(1, { photo, caption: 'New chocolate cake 🎂\n#cake #jalandhar\nkal 6 pm' });
  const p = last();
  assert.deepEqual([p.type, p.caption, p.status, p.created_by], ['IMAGE', 'New chocolate cake 🎂\n#cake #jalandhar', 'scheduled', null]);
  assert.equal(new Date(p.scheduled_at + IST * 60_000).toISOString().slice(11, 16), '18:00');
  const url = JSON.parse(p.media)[0].url;
  assert.match(url, /^https:\/\/insta\.example\/media\/[0-9a-f]{32}\.jpg$/);
  assert.ok(fs.existsSync(path.join(dir, 'media', path.basename(url))));
  assert.match(sent.at(-1).text, /^✅ Scheduled\nInstagram @zealcoder_in/);
});

test('it asks for what is missing, then schedules', async () => {
  const c = count();
  await from(1, { photo });
  assert.match(sent.at(-1).text, /caption/);
  await from(1, { text: 'Hello\n#hi' });
  assert.match(sent.at(-1).text, /When/);
  await from(1, { text: 'jab bhi ho' });
  assert.match(sent.at(-1).text, /could not read that time/);
  assert.equal(count(), c);
  await press(1, 'at:tomorrow 10 am');
  assert.deepEqual([count(), last().caption], [c + 1, 'Hello\n#hi']);
});

test('several photos sent together become one carousel', async () => {
  const c = count();
  await from(1, { photo, media_group_id: 'g', caption: 'Three\nkal 7 pm' });
  await from(1, { photo, media_group_id: 'g' });
  await from(1, { photo, media_group_id: 'g' });
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual([count(), last().type, JSON.parse(last().media).length], [c + 1, 'CAROUSEL', 3]);
});

test('the time can be changed and the post cancelled', async () => {
  const p = last();
  await press(1, `time:instagram:${p.id}`);
  await from(1, { text: 'parso 9 am' });
  assert.equal(new Date(last().scheduled_at + IST * 60_000).toISOString().slice(11, 16), '09:00');
  await press(1, `del:instagram:${p.id}`);
  assert.equal(db.prepare('SELECT 1 FROM posts WHERE id = ?').get(p.id), undefined);
});

test('the type is read from the time line or a line of its own, and captions are left alone', () => {
  const read = (s: string) => { const r = readText(s, now, IST); return [r.kind, r.app, r.at !== null, r.caption]; };
  for (const [s, want] of [
    ['Hi\nreel kal 6 pm', ['reel', null, true, 'Hi']], ['reel\nHi\nkal 6 pm', ['reel', null, true, 'Hi']], ['Hi\nkal 6 pm\nas story', ['story', null, true, 'Hi']],
    ['Hi\nye reel hai\nkal 6 pm', ['reel', null, true, 'Hi']], ['Hi\ntype: story\nkal 6 pm', ['story', null, true, 'Hi']], ['Hi\nkal 6 pm insta story', ['story', 'instagram', true, 'Hi']],
    ['Hi\nisko story par lagana kal 6 pm', ['story', null, true, 'Hi']], ['Hi\nkal 6 pm photo post', ['post', null, true, 'Hi']], ['Hi\nfeed post\nnow', ['post', null, true, 'Hi']], ['A\ncarousel - 3 jan 18:30', ['carousel', null, true, 'A']],
    ['Hi\nरील कल शाम 6 बजे', ['reel', null, true, 'Hi']], ['reel facebook kal 6 pm', ['reel', 'facebook', true, '']],
    ['Story time with cakes\nWatch our new reel\nkal 6 pm', ['', null, true, 'Story time with cakes\nWatch our new reel']], ['Photo\n#reel\nkal 6 pm', ['', null, true, 'Photo\n#reel']],
  ] as [string, unknown[]][]) assert.deepEqual(read(s), want, s);
});

const video = { file_id: 'v', mime_type: 'video/mp4', file_size: 1000 };
test('reel, story and carousel: made as asked, and a file that does not fit is asked for again', async () => {
  await from(1, { photo, caption: 'Menu\nstory kal 6 pm' });
  assert.equal(last().type, 'STORIES');
  assert.match(sent.at(-1).text, /· Story[\s\S]*no caption/);
  await press(1, `feed:instagram:${last().id}`);
  assert.deepEqual([last().type, last().caption], ['IMAGE', 'Menu']);
  await press(1, `story:instagram:${last().id}`);
  assert.equal(last().type, 'STORIES');

  let c = count();
  await from(1, { photo, caption: 'My reel text\nreel kal 7 pm' });
  assert.equal(count(), c);
  assert.match(sent.at(-1).text, /A reel needs one video/);
  await from(1, { video });
  assert.deepEqual([count(), last().type, last().caption, JSON.parse(last().media).length], [c + 1, 'REELS', 'My reel text', 1]);

  c = count();
  await from(1, { photo, caption: 'One\ncarousel kal 7 pm' });
  assert.match(sent.at(-1).text, /2 or more/);
  for (let i = 0; i < 2; i++) await from(1, { photo, media_group_id: 'h' });
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual([count(), last().type, last().caption, JSON.parse(last().media).length], [c + 1, 'CAROUSEL', 'One', 2]);

  await from(1, { photo, media_group_id: 'k', caption: 'Two\nstory kal 7 pm' });
  await from(1, { photo, media_group_id: 'k' });
  await new Promise((r) => setTimeout(r, 400));
  assert.match(sent.at(-1).text, /A story holds one/);
  await press(1, 'kind:carousel');
  assert.deepEqual([count(), last().type], [c + 2, 'CAROUSEL']);
});

test('strangers get nothing but one short answer; groups are ignored', async () => {
  const c = count(), s = sent.length;
  await from(99, { photo, caption: 'hack\nnow' });
  await from(99, { photo, caption: 'hack\nnow' });
  await from(99, { text: '/start ' + 'a'.repeat(32) });
  await handle({ update_id: ++n, message: { chat: { id: -5, type: 'group' }, from: { id: 1 }, photo, caption: 'x\nnow' } });
  await press(99, `del:instagram:${last().id}`);
  assert.equal(count(), c);
  assert.deepEqual(sent.slice(s).map((m) => m.text.slice(0, 19)), ['This bot is private', 'This link was alrea']);
});

test('a team member needs the switch, uses the link once, and keeps their posting level', async () => {
  member(10, { instagram: 1 });
  await join(20, 10);
  assert.match(sent.at(-1).text, /already used or has expired/);
  db.prepare('UPDATE team_members SET perms = ? WHERE id = 10').run(JSON.stringify({ instagram: 1, telegram: true }));
  const link = newLink(10).split('start=')[1];
  await from(20, { text: `/start ${link}` });
  assert.match(sent.at(-1).text, /^✅ Connected/);
  await from(21, { text: `/start ${link}` });
  assert.match(sent.at(-1).text, /already used/);

  await from(20, { photo, caption: 'By member\nnow' });
  assert.deepEqual([last().status, last().created_by], ['review', 10]);
  assert.match(sent.at(-1).text, /Sent to the owner for approval/);
  await from(20, { photo, caption: 'FB\nkal 6 pm facebook' });
  assert.match(sent.at(-1).text, /cannot post to facebook/);
  await from(20, { text: '/cancel' });

  // Someone else's post is out of reach, and access ends the moment it is taken away.
  await from(1, { photo, caption: 'Owner\nkal 6 pm' });
  const owners = last().id;
  await press(20, `del:instagram:${owners}`);
  assert.equal(last().id, owners);
  db.prepare('UPDATE team_members SET active = 0 WHERE id = 10').run();
  const c = count();
  await from(20, { photo, caption: 'late\nnow' });
  assert.equal(count(), c);
});

test('LinkedIn: named on the time line, with its own copy of the photo', async () => {
  li.prepare("insert into users(email,name,hash,role,created_at) values('o@x','Owner','!','admin',1)").run(); // the server makes this row at start
  const a = li.prepare("insert into accounts(name,kind,urn) values('Zealcoder','organization','urn:li:organization:1')").run().lastInsertRowid;
  await from(1, { photo, caption: 'For LinkedIn\nkal 11 am linkedin' });
  const p = li.prepare('select * from posts order by id desc').get() as any;
  assert.deepEqual([p.account_id, p.text, p.status, p.type], [Number(a), 'For LinkedIn', 'scheduled', 'image']);
  const m = li.prepare('select * from media where id = ?').get(JSON.parse(p.media_json)[0].id) as any;
  assert.equal(m.post_id, p.id);
  assert.ok(fs.existsSync(path.join(dir, 'linkedin', 'media', m.file)));
  await from(1, { photo, caption: 'No stories there\nstory linkedin kal 11 am' });
  assert.match(sent.at(-1).text, /stories on Instagram only/);
  await press(1, 'to:instagram');
  assert.deepEqual([last().type, last().caption], ['STORIES', 'No stories there']);
});

test('messages are fetched by the loop, and the end of a post is reported', async () => {
  const c = count();
  queue = [{ update_id: 5000, message: { date: Date.now() / 1000 - 7200, chat: { id: 1, type: 'private' }, from: { id: 1 }, photo, caption: 'old\nnow' } },
    { update_id: 5001, message: { date: Date.now() / 1000, chat: { id: 1, type: 'private' }, from: { id: 1 }, photo, caption: 'via loop\nkal 6 pm' } }];
  startTelegramBot();
  for (let i = 0; i < 50 && count() === c; i++) await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual([count(), last().caption], [c + 1, 'via loop'], 'the two-hour-old message is skipped');
  db.prepare("UPDATE posts SET status = 'published' WHERE id = ?").run(last().id);
  for (let i = 0; i < 50 && !/Published/.test(sent.at(-1).text); i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(sent.at(-1).text, /✅ Published on instagram: "via loop"/);
});

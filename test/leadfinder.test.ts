/**
 * LeadFinder connector: Instagram and WhatsApp contacts are sent to a (mock) LeadFinder as leads,
 * once per person, again when they share an email or phone, never for STOP messages.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-lf-'));
process.env.DATA_DIR = dataDir;
process.env.SESSION_SECRET = 'l'.repeat(32);
process.env.LEADFINDER_RETRY_MS = '10';
process.env.BASE_URL = 'https://insta.example.com';

const PORT = 34861;
const hits: { auth?: string; path: string; body: any }[] = [];
let answer = 200;
const lf = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    hits.push({ auth: req.headers.authorization, path: req.url!, body: raw ? JSON.parse(raw) : null });
    const ok = req.headers.authorization === 'Bearer lf_testtoken_123456';
    res.writeHead(ok ? answer : 401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(ok ? { ok: true, created: true } : { error: 'Please sign in.' }));
  });
});

let L: typeof import('../src/leadsync.js');
let WA: typeof import('../src/whatsapp/engine.js');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function settle() {
  for (let i = 0; i < 100 && L.leadFinderPending() > 0; i++) await wait(20);
}

before(async () => {
  await new Promise<void>((r) => lf.listen(PORT, r));
  L = await import('../src/leadsync.js');
  WA = await import('../src/whatsapp/engine.js');
  const { setSetting } = await import('../src/db.js');
  setSetting('wa_mark_read', 0); // no Cloud API number in this test
});
after(() => {
  lf.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('finds emails and clear phone numbers in chat text, not dates or order ids', () => {
  assert.deepEqual(L.findContactDetails('mail me at Priya@SalonGlow.in pls'), { email: 'priya@salonglow.in', phone: '' });
  assert.equal(L.findContactDetails('call +91 98765 43210').phone, '+919876543210');
  assert.equal(L.findContactDetails('my no 9876543210').phone, '9876543210');
  assert.equal(L.findContactDetails('order 2024121310 placed on 2024-12-13').phone, '');
});

test('settings: bad key refused, nothing is sent until connected', () => {
  assert.match(L.saveLfConfig({ url: 'not a url' }), /full LeadFinder address/);
  assert.match(L.saveLfConfig({ url: 'https://x.io', token: 'abc' }), /starts with lf_/);
  L.pushLead({ channel: 'instagram', contact: '111', username: 'nobody', text: 'hi' });
  assert.equal(hits.length, 0);
  assert.equal(L.saveLfConfig({ url: `http://127.0.0.1:${PORT}/`, token: 'lf_testtoken_123456', channels: ['instagram', 'whatsapp'] }), '');
  assert.equal(L.lfConfig().url, `http://127.0.0.1:${PORT}`);
  assert.ok(L.leadFinderActive('whatsapp'));
});

test('an Instagram DM becomes one lead; a later email in chat is sent again as interested', async () => {
  L.pushLead({ channel: 'instagram', contact: '1789', username: 'salon.glow', name: 'Anjali', text: 'price?', kind: 'dm' });
  L.pushLead({ channel: 'instagram', contact: '1789', username: 'salon.glow', name: 'Anjali', text: 'hello??', kind: 'dm' });
  await settle();
  assert.equal(hits.length, 1);
  const b = hits[0].body;
  assert.equal(hits[0].path, '/api/leads/inbound');
  assert.equal(hits[0].auth, 'Bearer lf_testtoken_123456');
  assert.deepEqual([b.channel, b.instagram, b.instagram_id, b.name, b.stage, b.text], ['instagram', 'salon.glow', '1789', 'Anjali', 'new', 'price?']);
  assert.equal(b.chat_url, 'https://insta.example.com/dm/#inbox');

  L.pushLead({ channel: 'instagram', contact: '1789', username: 'salon.glow', text: 'it is anjali@glow.in', kind: 'dm' });
  await settle();
  assert.equal(hits.length, 2);
  assert.deepEqual([hits[1].body.email, hits[1].body.stage], ['anjali@glow.in', 'interested']);
});

test('a comment from someone with only a username is sent with the comment source', async () => {
  L.pushLead({ channel: 'instagram', contact: 'user:rahul.m', username: 'rahul.m', text: 'LINK', kind: 'comment' });
  await settle();
  const b = hits.at(-1)!.body;
  assert.deepEqual([b.source, b.instagram, b.instagram_id], ['instagram-comment', 'rahul.m', undefined]);
});

test('WhatsApp messages from the webhook handler become leads; STOP does not', async () => {
  const n = hits.length;
  WA.handleMessage({ id: 'wamid.lf1', from: '919812345678', type: 'text', text: { body: 'Need a bot, rohit@jain.in' } }, 'Rohit Jain');
  WA.handleMessage({ id: 'wamid.lf2', from: '919800000001', type: 'text', text: { body: 'STOP' } }, 'Someone');
  await settle();
  assert.equal(hits.length, n + 1);
  const b = hits.at(-1)!.body;
  assert.deepEqual([b.channel, b.whatsapp, b.name, b.email, b.stage], ['whatsapp', '919812345678', 'Rohit Jain', 'rohit@jain.in', 'interested']);
  assert.equal(b.chat_url, 'https://insta.example.com/whatsapp/#inbox/919812345678');
});

test('turning a channel off stops it; backfill resends everyone; a refused key is remembered', async () => {
  L.saveLfConfig({ url: `http://127.0.0.1:${PORT}`, channels: ['instagram'] });
  const n = hits.length;
  WA.handleMessage({ id: 'wamid.lf3', from: '919811111111', type: 'text', text: { body: 'hi' } }, 'New Person');
  await settle();
  assert.equal(hits.length, n);
  L.saveLfConfig({ url: `http://127.0.0.1:${PORT}`, channels: ['instagram', 'whatsapp'] });
  assert.ok(L.backfill(90) >= 2); // the WhatsApp contacts above (Instagram ones have no stored messages here)
  await settle();
  assert.ok(hits.length > n);

  L.saveLfConfig({ url: `http://127.0.0.1:${PORT}`, token: 'lf_wrongtoken_9999999' });
  L.pushLead({ channel: 'instagram', contact: '4242', username: 'z.z', text: 'hi', force: true });
  await settle();
  const { getSetting } = await import('../src/db.js');
  const last = JSON.parse(getSetting('lf_last'));
  assert.equal(last.ok, false);
  assert.match(last.info, /did not accept the key/);
});

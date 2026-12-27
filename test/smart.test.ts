/** What the inbox treats as important, and the dates it reads out of messages. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-smart-'));
Object.assign(process.env, { DATA_DIR: dir, ADMIN_PASSWORD: 'correct-horse-battery', SESSION_SECRET: 's'.repeat(32), META_APP_SECRET: 'x'.repeat(20), BASE_URL: 'http://127.0.0.1:1', META_APP_ID: '1', META_CONFIG_ID: '2' });
const { find, inboxSummary, saveContact, sumUp } = await import('../src/smart.js');
const { db } = await import('../src/db.js');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const IST = 330;
const sent = Date.parse('2026-12-27T18:54:00+05:30'); // a Sunday
const labels = (t: string) => find(t, sent, IST).labels;
const date = (t: string) => { const d = find(t, sent, IST).date; return d && new Date(d.at + IST * 60_000).toISOString().slice(0, 16); };

test('business messages are recognised in English, Hinglish and Hindi; small talk is not', () => {
  assert.deepEqual(labels('Cake ka price kya hai?'), ['Price']);
  assert.deepEqual(labels('ye kitne ka hai bhai'), ['Price']);
  assert.deepEqual(labels('Mujhe 2 kg cake chahiye'), ['Order']);
  assert.deepEqual(labels('appointment book karna hai'), ['Booking']);
  assert.deepEqual(labels('इसकी कीमत क्या है'), ['Price']);
  assert.deepEqual(labels('product is damaged, I want a refund'), ['Problem']);
  for (const t of ['Hare Krishna', 'Hnji 2 din ke liye aye the maharaj ji', 'good morning', 'nice pic 😍', 'corporate karate facebook', 'kitna sundar'])
    assert.deepEqual([labels(t), date(t)], [[], null], t);
});

test('dates still to come are read, with their time', () => {
  assert.equal(date('kal 5 baje milte hain'), '2026-12-28T17:00');
  assert.equal(date('tomorrow at 11 am ok?'), '2026-12-28T11:00');
  assert.equal(date('parso subah 7 baje'), '2026-12-29T07:00');
  assert.equal(date('3 jan ko chahiye'), '2027-01-03T10:00');
  assert.equal(date('party on January 5th, 7:30 pm'), '2027-01-05T19:30');
  assert.equal(date('delivery 31/12/2026'), '2026-12-31T10:00');
  assert.equal(date('friday free ho?'), '2027-01-01T10:00');
  assert.equal(date('12 am kal'), '2026-12-28T00:00');
});
test('past, impossible and look-alike dates are left out', () => {
  for (const t of ['kal aaya tha', 'kal party thi', '31/02/2027', '3/4 cup', '10 may be enough', '12 nov ko mile the', 'version 2-1']) assert.equal(date(t), null, t);
});
test('phone numbers and emails', () => {
  assert.equal(find('call me 98765 43210', sent, IST).phone, '98765 43210');
  assert.equal(find('+91 9876543210', sent, IST).phone, '+91 9876543210');
  assert.equal(find('order id 129876543210555', sent, IST).phone, '');
  assert.equal(find('mail a.b@shop.in pls', sent, IST).email, 'a.b@shop.in');
});

test('a chat becomes important, is marked done, and comes back with a new enquiry', () => {
  const now = Date.now();
  const get = () => db.prepare('SELECT * FROM contacts WHERE igsid = ?').get('1') as any;
  const say = (text: string, at: number, dir = 'in') => { db.prepare("INSERT INTO messages (igsid, direction, kind, text, created_at) VALUES ('1', ?, 'dm', ?, ?)").run(dir, text, at); db.prepare('UPDATE contacts SET last_inbound_at = ? WHERE igsid = ?').run(at, '1'); };
  db.prepare("INSERT INTO contacts (igsid, username, first_seen) VALUES ('1', 'asha', ?)").run(now);
  say('Hello', now - 5000);
  assert.equal(sumUp(get(), IST).important, false);
  say('price? 9876543210', now - 4000);
  assert.deepEqual(sumUp(get(), IST).labels, ['Price', 'Contact details']);
  assert.equal(inboxSummary(IST).waiting, 1);
  assert.equal(saveContact('1', { important: false }), '');
  assert.equal(sumUp(get(), IST).important, false);
  assert.equal(sumUp(get(), IST).phone, '9876543210', 'the number stays visible');
  say('order kar do', now + 5000);
  assert.deepEqual(sumUp(get(), IST).labels, ['Order']);
  assert.equal(saveContact('1', { note: '  2 kg cake ', follow_up_at: now - 1000, follow_up_text: 'Send price list' }), '');
  assert.equal(get().note, '2 kg cake');
  assert.deepEqual(inboxSummary(IST).due.map((d) => [d.who, d.text]), [['@asha', 'Send price list']]);
  assert.ok(saveContact('1', { follow_up_at: 'soon' }));
  assert.ok(saveContact('1', { note: 'x'.repeat(4001) }));
  saveContact('1', { follow_up_at: null });
  assert.deepEqual([get().follow_up_at, get().follow_up_text, get().note], [null, '', '2 kg cake']);
});

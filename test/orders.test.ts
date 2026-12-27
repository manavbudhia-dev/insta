/** Orders written from Instagram chats: what opens one, what fills it, what moves it, and what the customer is told. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import express from 'express';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-orders-'));
Object.assign(process.env, { DATA_DIR: dir, ADMIN_PASSWORD: 'correct-horse-battery', SESSION_SECRET: 's'.repeat(32), META_APP_SECRET: 'x'.repeat(20), BASE_URL: 'http://127.0.0.1:1', META_APP_ID: '1', META_CONFIG_ID: '2' });
const { fromCustomer, fromOwner, ordersRouter, ordersSummary, readItem, readStep } = await import('../src/orders.js');
const { db } = await import('../src/db.js');
const server = http.createServer(express().use(express.json()).use('/o', ordersRouter));
let base = '';
before(async () => { await new Promise<void>((r) => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(server.address() as any).port}/o`; });
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const call = async (method: string, p = '', body?: unknown) => { const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() as any }; };
const at = Date.parse('2026-12-27T19:00:00+05:30');
const person = (id: string, name: string | null, inbound = Date.now()) => db.prepare('INSERT INTO contacts (igsid, username, name, first_seen, last_inbound_at) VALUES (?, ?, ?, ?, ?)').run(id, `u${id}`, name, 1, inbound);
const says = (id: string, text: string, now = at) => { db.prepare("INSERT INTO messages (igsid, direction, kind, text, created_at) VALUES (?, 'in', 'dm', ?, ?)").run(id, text, now); fromCustomer(id, text, now); };
const order = (id: string) => db.prepare('SELECT * FROM orders WHERE igsid = ? ORDER BY id DESC').get(id) as any;

test('the item is read without the words around it', () => {
  assert.equal(readItem('2 kg chocolate cake ka price kya hai? Party 3 January ko hai'), '2 kg chocolate cake');
  assert.equal(readItem('mujhe 12 brownies chahiye'), '12 brownies');
  assert.equal(readItem('1.5 kg red velvet cake for 3 jan'), '1.5 kg red velvet cake');
  for (const t of ['3 January ko chahiye', 'call 9876543210 pe', 'kal 5 baje', 'cake chahiye', '3rd jan']) assert.equal(readItem(t), '', t);
});

test('what the owner writes moves an order only when it has happened', () => {
  assert.equal(readStep('Aapka cake ready hai 😊'), 'ready');
  assert.equal(readStep('order dispatch kar diya hai'), 'dispatched');
  assert.equal(readStep('Order confirmed! Kal tak ready ho jayega'), 'confirmed');
  assert.equal(readStep('delivered'), 'delivered');
  for (const t of ['cake kal ready hoga', 'ready?', 'abhi ready nahi hai', 'will be dispatched soon', 'already told you', 'hello']) assert.equal(readStep(t), null, t);
});

test('an order writes itself from the chat', () => {
  person('1', 'Asha Verma');
  says('1', 'Hare Krishna');
  says('1', '2 kg chocolate cake ka price kya hai? Party 3 January ko hai, 6 pm');
  assert.equal(order('1'), undefined, 'asking the price is not an order');
  says('1', 'theek hai, order kar do');
  says('1', '98765 43210, Flat 4, MG Road, Jalandhar 144001');
  fromOwner('1', 'Total ₹1,500 hoga');
  const o = order('1');
  assert.deepEqual([o.status, o.item, o.phone, o.address, o.amount], ['new', '2 kg chocolate cake', '98765 43210', '98765 43210, Flat 4, MG Road, Jalandhar 144001', '₹1,500']);
  assert.equal(new Date(o.due_at).toISOString(), '2027-01-03T12:30:00.000Z');
  assert.equal((db.prepare('SELECT COUNT(*) n FROM orders').get() as any).n, 1);
  assert.equal(ordersSummary(at).newOrders, 1);
});

test('small talk and complaints do not open an order', () => {
  person('2', null);
  for (const t of ['Hnji 2 din ke liye aye the maharaj ji', 'order abhi tak nahi aaya, refund chahiye', 'nice pic']) says('2', t);
  assert.equal(order('2'), undefined);
});

test('writing to the customer moves the order forward, never back', () => {
  fromOwner('1', 'cake ready hai');
  assert.equal(order('1').status, 'ready');
  fromOwner('1', 'order confirmed');
  assert.equal(order('1').status, 'ready');
});

test('one press moves the order and tells the customer; empty lines are left out', async () => {
  const id = order('1').id;
  const r = await call('PUT', `/${id}`, { status: 'dispatched', tell: true, address: '', tracking: 'https://track.example/1' });
  assert.deepEqual([r.status, r.json.sent, r.json.order.status], [200, true, 'dispatched']);
  assert.equal(r.json.message, 'Hi Asha, your order is on its way 🚚\nOrder: 2 kg chocolate cake\nTracking: https://track.example/1');
  const job = db.prepare('SELECT * FROM outbox ORDER BY id DESC').get() as any;
  assert.deepEqual([job.kind, job.igsid, JSON.parse(job.payload).text], ['dm', '1', r.json.message]);
  assert.equal((await call('PUT', `/${id}`, { status: 'nope' })).status, 400);
});

test('outside the 24-hour window nothing is sent, and the message is handed back', async () => {
  person('3', null, Date.now() - 30 * 3600_000);
  const { json } = await call('POST', '', { igsid: '3', item: 'Gift box' });
  assert.equal((await call('POST', '', { igsid: '3' })).status, 400);
  const before = (db.prepare('SELECT COUNT(*) n FROM outbox').get() as any).n;
  const r = await call('PUT', `/${json.id}`, { status: 'ready', tell: true });
  assert.deepEqual([r.json.sent, r.json.message], [false, 'Hi there, your order is ready 🎉\nOrder: Gift box']);
  assert.equal((db.prepare('SELECT COUNT(*) n FROM outbox').get() as any).n, before);
});

test('the messages can be changed, and emptied to go back', async () => {
  assert.equal((await call('PUT', '/templates', { ready: 'Namaste {name} ji, {item} taiyaar hai' })).json.templates.ready, 'Namaste {name} ji, {item} taiyaar hai');
  assert.match((await call('PUT', '/templates', { ready: '' })).json.templates.ready, /^Hi \{name\}/);
});

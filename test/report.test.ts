/** Reports: items put together, amounts read, periods compared, cancelled orders left out. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-report-'));
Object.assign(process.env, { DATA_DIR: dir, ADMIN_PASSWORD: 'correct-horse-battery', SESSION_SECRET: 's'.repeat(32), META_APP_SECRET: 'x'.repeat(20), BASE_URL: 'http://127.0.0.1:1', META_APP_ID: '1', META_CONFIG_ID: '2' });
await import('../src/orders.js');
const { amountOf, report, splitItem } = await import('../src/report.js');
const { db } = await import('../src/db.js');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('items and amounts are read', () => {
  assert.deepEqual(splitItem('2 kg chocolate cake'), { key: 'chocolate cake', name: 'Chocolate cake', qty: 2, unit: 'kg' });
  assert.equal(splitItem('1.5kg Chocolate Cakes')!.key, 'chocolate cake');
  assert.deepEqual([splitItem('12 brownies')!.key, splitItem('12 brownies')!.qty, splitItem('gift box')!.qty], ['brownie', 12, 1]);
  assert.equal(splitItem('glass jar')!.key, 'glass jar', 'words that end in ss stay');
  assert.equal(splitItem('  '), null);
  assert.deepEqual(['₹1,500', '1500 rs', 'Rs. 99.50', '₹1,25,000', '', '500 + 200'].map(amountOf), [1500, 1500, 99.5, 125000, null, null]);
});

test('the report adds up', () => {
  const now = Date.now(), D = 864e5;
  const c = db.prepare('INSERT INTO contacts (igsid, username, first_seen) VALUES (?, ?, ?)');
  c.run('1', 'asha', now - D); c.run('2', 'ravi', now - 40 * D);
  const o = (id: string, status: string, item: string, amount: string, ago: number) => db.prepare('INSERT INTO orders (igsid, status, item, amount, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, status, item, amount, now - ago * D, now);
  o('1', 'delivered', '2 kg chocolate cake', '₹1,500', 0); o('1', 'new', '1 kg Chocolate cakes', '', 2); o('2', 'ready', '12 brownies', '600 rs', 3);
  o('2', 'cancelled', '5 kg rasmalai', '₹9999', 1); o('2', 'delivered', 'old thing', '₹100', 35);
  const say = db.prepare("INSERT INTO messages (igsid, direction, kind, text, created_at) VALUES (?, 'in', 'dm', ?, ?)");
  say.run('1', 'price?', now - 1000); say.run('1', 'price please', now - 900); say.run('2', 'cake ka rate', now - 800);
  const r = report(30, 330);
  assert.deepEqual([r.orders.value, r.orders.prev, r.orders.toConfirm, r.orders.perDay.reduce((a, b) => a + b, 0)], [3, 1, 1, 3]);
  assert.deepEqual([r.sales.value, r.sales.prev, r.sales.without], [2100, 100, 1]);
  assert.deepEqual(r.items.map((i) => [i.name, i.orders, i.amounts, i.value]), [['Chocolate cake', 2, '3 kg', 1500], ['Brownies', 1, '12 pcs', 600]]);
  assert.deepEqual([r.customers.ordered, r.customers.repeat, r.customers.top[0]], [2, 1, { who: '@asha', orders: 2, value: 1500 }]);
  assert.deepEqual(r.asks.find((a) => a.name === 'Price'), { name: 'Price', n: 2 }, 'people, not messages');
  assert.equal(r.status.find((s) => s.status === 'cancelled')!.n, 1);
  assert.deepEqual(report(30, 330, false).customers.top, []);
  assert.equal(report(7, -600).orders.perDay.length, 7);
});

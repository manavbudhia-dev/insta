import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crmhook-'));
process.env.SESSION_SECRET ??= 'x'.repeat(48);
process.env.ADMIN_PASSWORD ??= 'test-password-123';
process.env.CRM_RETRY_MS = '10,10';
process.env.CRM_HOOK_SECRET = 'crm-secret';

test('events reach the CRM without n8n, signed, and are retried', async () => {
  const got: { event: string; ok: boolean; body: any }[] = [];
  let fail = 1;
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      if (fail-- > 0) return void res.writeHead(503).end();
      const want = 'sha256=' + crypto.createHmac('sha256', 'crm-secret').update(raw).digest('hex');
      got.push({ event: String(req.headers['x-autopilot-event']), ok: req.headers['x-autopilot-signature'] === want, body: JSON.parse(raw) });
      res.end('{}');
    });
  }).listen(0);
  await new Promise((r) => srv.once('listening', r));
  process.env.CRM_HOOK_URL = `http://127.0.0.1:${(srv.address() as any).port}/hooks/autopilot`;
  const ig = await import('../src/outhook.js');
  const wa = await import('../src/whatsapp/hook.js');
  assert.equal(ig.hookActive(), true);
  ig.emit('message.received', { text: 'hi' });
  wa.emit('whatsapp.message.received', { text: 'yo' });
  for (let i = 0; i < 100 && got.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(got.map((g) => g.event).sort(), ['message.received', 'whatsapp.message.received']);
  assert.ok(got.every((g) => g.ok));
  srv.close();
});

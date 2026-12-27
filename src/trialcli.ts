/**
 * Used by scripts/client.sh trials, run inside the main instance's container:
 *   node dist/trialcli.js next                    prints "id name instagram email days apps" (tab-separated), or nothing
 *   node dist/trialcli.js ready <id> <url>        reads the new password from stdin and emails the login details
 *   node dist/trialcli.js failed <id>             reads the reason from stdin
 */
import fs from 'node:fs';
import { db } from './db.js';
import { markFailed, markReady, nextApproved, trialApps, trialDays } from './trials.js';

const [cmd, id, url] = process.argv.slice(2);
const stdin = () => fs.readFileSync(0, 'utf8').trim();
if (cmd === 'next') {
  const r = nextApproved();
  if (r) process.stdout.write([r.id, r.client, r.ig, r.email, trialDays() || 14, trialApps()].join('\t') + '\n');
} else if (cmd === 'ready' && /^\d+$/.test(id ?? '') && url) {
  if (!(await markReady(Number(id), url, stdin()))) process.exitCode = 1;
} else if (cmd === 'failed' && /^\d+$/.test(id ?? '')) {
  await markFailed(Number(id), stdin());
} else {
  console.error('usage: trialcli next | ready <id> <url> | failed <id>');
  process.exitCode = 2;
}
db.close();

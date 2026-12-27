/**
 * Used by scripts/client.sh trials, run inside the main instance's container:
 *   node dist/trialcli.js next                    prints "id name instagram email days apps" (tab-separated), or nothing
 *   node dist/trialcli.js ready <id> <url>        reads the new password from stdin and emails the login details
 *   node dist/trialcli.js failed <id>             reads the reason from stdin
 *   node dist/trialcli.js due-deletion            prints the name of an instance whose owner deleted it over a week ago
 *   node dist/trialcli.js deleted <name>          after its container and data are gone
 */
import fs from 'node:fs';
import { db } from './db.js';
import { dueDeletion, markDeleted, markFailed, markReady, nextApproved, trialApps, trialDays } from './trials.js';

const [cmd, id, url] = process.argv.slice(2);
const stdin = () => fs.readFileSync(0, 'utf8').trim();
if (cmd === 'next') {
  const r = nextApproved();
  if (r) process.stdout.write([r.id, r.client, r.ig, r.email, trialDays() || 14, trialApps()].join('\t') + '\n');
} else if (cmd === 'ready' && /^\d+$/.test(id ?? '') && url) {
  if (!(await markReady(Number(id), url, stdin()))) process.exitCode = 1;
} else if (cmd === 'failed' && /^\d+$/.test(id ?? '')) {
  await markFailed(Number(id), stdin());
} else if (cmd === 'due-deletion') {
  const name = await dueDeletion();
  if (name) process.stdout.write(`${name}\n`);
} else if (cmd === 'deleted' && /^[a-z0-9-]{2,31}$/.test(id ?? '')) {
  await markDeleted(id);
} else {
  console.error('usage: trialcli due-deletion | deleted <name> | next | ready <id> <url> | failed <id>');
  process.exitCode = 2;
}
db.close();

/**
 * Account page of a client or trial instance: who it belongs to, and deleting it. Deleting stops everything at once and
 * keeps the data for a week, in case it was a mistake. After that scripts/client.sh, on the server, removes the
 * container with all its data (see dueDeletion in trials.ts).
 */
import express from 'express';
import { config } from './config.js';
import { db, delSetting, getSetting, log, redact, setSetting } from './db.js';
import { alertRecipients, notifyOwner } from './mail.js';
import { trialContact, trialView } from './trial.js';

export const DELETE_DAYS = 7;
const KEY = 'delete_at';
export function deleteAt(): number | null {
  const n = Number(getSetting(KEY));
  return Number.isFinite(n) && n > 0 ? n : null;
}

const FIELDS = { name: 50, business: 120, phone: 24 } as const;
type Profile = Record<keyof typeof FIELDS, string>;
const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>\s]+/g, ' ').trim().slice(0, max);
export const hasProfile = () => !!getSetting('profile_name');
const profile = (): Profile => ({ name: getSetting('profile_name'), business: getSetting('profile_business'), phone: getSetting('profile_phone') });
/** From the registration on the main instance; what the person changed here stays. */
export function initProfile(b: any): void {
  if (hasProfile()) return;
  for (const [k, max] of Object.entries(FIELDS)) if (b?.[k]) setSetting(`profile_${k}`, clean(b[k], max));
}

class Bad extends Error {}
const view = () => ({
  ...profile(), email: alertRecipients()[0] ?? null, address: config.baseUrl,
  instagram: getSetting('ig_username') || null, instagramAllowed: config.igAccountLock[0] ?? null,
  since: since(), trial: trialView(), contact: trialContact(), deleteAt: deleteAt(), deleteDays: DELETE_DAYS,
});
/** Kept on its own, because old log lines are cleared. */
function since(): number {
  if (!getSetting('account_since')) setSetting('account_since', String((db.prepare('SELECT MIN(created_at) AS t FROM logs').get() as { t: number | null }).t ?? Date.now()));
  return Number(getSetting('account_since'));
}
const day = (ms: number) => new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

export const accountRouter = express.Router();
const wrap = (fn: (req: express.Request) => unknown): express.RequestHandler => async (req, res) => {
  try {
    res.json((await fn(req)) ?? view());
  } catch (e) {
    if (!(e instanceof Bad)) log('error', `Account: ${redact((e as Error).message)}`);
    res.status(e instanceof Bad ? 400 : 500).json({ error: e instanceof Bad ? e.message : 'Something went wrong. Please try again.' });
  }
};
accountRouter.get('/', wrap(() => view()));
accountRouter.put('/', wrap((req) => {
  const name = clean(req.body?.name, FIELDS.name), phone = clean(req.body?.phone, FIELDS.phone);
  if (!name) throw new Bad('Enter your name');
  if (phone && (!/^\+?[\d\s()-]+$/.test(phone) || phone.replace(/\D/g, '').length < 10)) throw new Bad('Check the phone number, or leave it empty');
  setSetting('profile_name', name);
  setSetting('profile_business', clean(req.body?.business, FIELDS.business));
  setSetting('profile_phone', phone);
}));
accountRouter.post('/delete', wrap(async (req) => {
  if (String(req.body?.confirm ?? '').trim().toUpperCase() !== 'DELETE') throw new Bad('Type DELETE to confirm');
  if (deleteAt()) return;
  const at = Date.now() + DELETE_DAYS * 86400_000;
  setSetting(KEY, String(at));
  log('warn', `Account deletion requested, due ${new Date(at).toISOString()}`);
  await notifyOwner('Your Autopilot account will be deleted', `You asked us to delete your account at ${config.baseUrl}.\n\nEverything has stopped. On ${day(at)} your workspace, messages, contacts, orders, rules and files are deleted for good.\n\nChanged your mind, or was this not you? Sign in before then and press "Keep my account".`, { tag: 'account', key: `delete-${config.baseUrl}-${at}` });
}));
accountRouter.post('/keep', wrap(() => {
  if (!deleteAt()) return;
  delSetting(KEY);
  log('info', 'Account deletion cancelled');
}));

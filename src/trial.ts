/**
 * Free trial, client-instance side: when this instance's trial ends. scripts/client.sh starts one with
 * TRIAL_LENGTH_DAYS; the owner extends it or makes the account permanent from the Clients page. When it is over every
 * tool is locked and the workers stop, but nothing is deleted, so extending it brings everything back as it was.
 */
import { config } from './config.js';
import { getSetting, log, redact, setSetting } from './db.js';
import { alertRecipients, mailConfigured, notifyOwner } from './mail.js';

const DAY = 86400_000;
const KEY = 'trial_ends_at'; // epoch ms, or "none" once the account is permanent

export function trialEndsAt(): number | null {
  const n = Number(getSetting(KEY));
  return Number.isFinite(n) && n > 0 ? n : null;
}
export function trialEnded(now = Date.now()): boolean {
  const end = trialEndsAt();
  return end !== null && end <= now;
}
export function trialView(now = Date.now()) {
  const end = trialEndsAt();
  return end === null ? null : { endsAt: end, ended: end <= now, daysLeft: Math.max(0, Math.ceil((end - now) / DAY)) };
}

/** First start of a trial instance. Later starts change nothing, so a restart never hands out another trial. */
export function initTrial(apps: readonly string[]): void {
  const days = Number(process.env.TRIAL_LENGTH_DAYS);
  if (!(days > 0) || getSetting(KEY)) return;
  setSetting(KEY, Date.now() + days * DAY);
  const only = (process.env.TRIAL_APPS ?? '').split(',').map((s) => s.trim());
  if (!getSetting('apps_enabled') && apps.some((a) => only.includes(a))) {
    setSetting('apps_enabled', JSON.stringify(Object.fromEntries(apps.map((a) => [a, only.includes(a)]))));
  }
  log('info', `Free trial started: ${days} days`);
}

/** Owner only (control API). Extending counts from today when the trial is already over. */
export function changeTrial(b: { extendDays?: unknown; permanent?: unknown }): string | null {
  if (b.permanent === true) {
    setSetting(KEY, 'none');
    log('info', 'The account is now permanent (no trial end date)');
    return null;
  }
  const days = Number(b.extendDays);
  if (!Number.isInteger(days) || days < 1 || days > 365) return 'Give a whole number of days from 1 to 365';
  setSetting(KEY, Math.max(trialEndsAt() ?? 0, Date.now()) + days * DAY);
  log('info', `Trial extended by ${days} days`);
  return null;
}

const fmt = (ms: number) => new Date(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
export const trialContact = () => (process.env.TRIAL_CONTACT ?? '').trim() || config.mailReplyTo;

/** Emails to the person on trial: once shortly before the end, once when it is over. Extending resets both. */
export async function trialMails(now = Date.now()): Promise<void> {
  const end = trialEndsAt();
  if (end === null || !mailConfigured() || !alertRecipients().length) return;
  const remind = Number(process.env.TRIAL_REMIND_DAYS ?? 2) * DAY;
  const contact = trialContact() ? `\n\nTo continue, write to ${trialContact()}.` : '';
  const once = async (kind: string, subject: string, text: string) => {
    if (getSetting(`trial_mail_${kind}`) === String(end)) return;
    if (await notifyOwner(subject, text, { tag: 'trial', key: `trial-${kind}-${config.baseUrl}-${end}` })) setSetting(`trial_mail_${kind}`, end);
  };
  if (end <= now) {
    if (now - end < 3 * DAY) await once('ended', 'Your Autopilot trial has ended', `Your free trial ended on ${fmt(end)}, so automatic replies have stopped.\n\nYour rules, flows and messages are saved. They start working again as soon as your plan is active.${contact}`);
  } else if (end - now <= remind) {
    await once('soon', `Your Autopilot trial ends on ${fmt(end)}`, `Your free trial ends on ${fmt(end)}. After that, automatic replies stop. Nothing is deleted.${contact}\n\n${config.baseUrl}`);
  }
}
export function startTrialMails(): void {
  const tick = () => void trialMails().catch((e) => log('error', `Trial emails: ${redact((e as Error).message)}`));
  setInterval(tick, Number(process.env.TRIAL_TICK_MS ?? 10 * 60_000)).unref();
  tick();
}

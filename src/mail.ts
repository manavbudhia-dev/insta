/**
 * Email through Resend (https://resend.com). Optional: with no RESEND_API_KEY every send is a quiet no-op.
 * Used for owner alerts (new sign-ins, lockouts, LinkedIn connection reminders) and LinkedIn team invites.
 */
import crypto from 'node:crypto';
import { config } from './config.js';
import { log } from './db.js';
import { alertTelegram } from './telegram.js';

export interface Mail {
  to: string | string[];
  subject: string;
  text: string;
  /** Optional HTML body; when missing, the plain text is wrapped in a simple HTML layout. */
  html?: string;
  replyTo?: string;
  /** Same key within 24 h = Resend sends it only once (safe to retry). */
  idempotencyKey?: string;
  /** Resend tag (letters, digits, _ and - only), e.g. "signin". */
  tag?: string;
}

export const mailConfigured = (): boolean => !!(config.resendApiKey && config.mailFrom);
export const alertRecipients = (): string[] => config.alertEmails;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Plain text → minimal HTML: paragraphs, line breaks and clickable links. */
export function textToHtml(text: string): string {
  const body = text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}">${u}</a>`).replace(/\n/g, '<br>')}</p>`)
    .join('');
  return `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;line-height:1.5;color:#111;max-width:560px;margin:0 auto;padding:24px">${body}<p style="margin-top:28px;font-size:12px;color:#888">Sent by Autopilot · ${escapeHtml(config.baseUrl)}</p></body></html>`;
}

/** Sends one email. Throws on failure, so callers that care (tests, "send test email") can report it. */
export async function sendMail(m: Mail): Promise<{ id: string } | null> {
  if (!mailConfigured()) return null;
  const to = (Array.isArray(m.to) ? m.to : [m.to]).map((s) => s.trim()).filter(Boolean);
  if (!to.length) return null;
  const headers: Record<string, string> = { Authorization: `Bearer ${config.resendApiKey}`, 'Content-Type': 'application/json' };
  if (m.idempotencyKey) headers['Idempotency-Key'] = m.idempotencyKey.slice(0, 256);
  const body: Record<string, unknown> = {
    from: config.mailFrom, to: to.slice(0, 50), subject: m.subject.slice(0, 250), text: m.text, html: m.html ?? textToHtml(m.text),
  };
  const replyTo = m.replyTo || config.mailReplyTo;
  if (replyTo) body.reply_to = replyTo;
  if (m.tag && /^[A-Za-z0-9_-]{1,256}$/.test(m.tag)) body.tags = [{ name: 'category', value: m.tag }];
  const res = await fetch(`${config.resendBase}/emails`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
  if (!res.ok) throw new Error(`Resend answered ${res.status}: ${json.message || json.name || 'unknown error'}`);
  return { id: String(json.id ?? '') };
}

/**
 * Fire-and-forget alert to the owner: Telegram when it is connected on the home page, and email when it is set up.
 * Never throws; failures go to the activity log. Resolves true when at least one of them took it.
 */
export async function notifyOwner(subject: string, text: string, opts: { tag?: string; key?: string } = {}): Promise<boolean> {
  const [telegram, email] = await Promise.all([alertTelegram(opts.tag === 'linkedin' ? text : `${subject}\n\n${text}`), emailOwner(subject, text, opts)]);
  return telegram || email;
}

function emailOwner(subject: string, text: string, opts: { tag?: string; key?: string }): Promise<boolean> {
  const to = alertRecipients();
  if (!mailConfigured() || !to.length) return Promise.resolve(false);
  const key = opts.key ?? crypto.createHash('sha256').update(`${subject}\n${text}`).digest('hex');
  return sendMail({ to, subject, text, tag: opts.tag, idempotencyKey: key })
    .then(() => true)
    .catch((e) => {
      log('warn', `Email alert could not be sent: ${(e as Error).message}`);
      return false;
    });
}

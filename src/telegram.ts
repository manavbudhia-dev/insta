/**
 * The owner's own Telegram bot: hot-lead alerts (sent by n8n, see leadrouter.ts), reminders and problem alerts.
 * One bot token and one chat are shared by all of them. The token is stored encrypted and never sent to the browser.
 */
import { getSetting, log, redact, setSetting } from './db.js';
import { SetupError } from './n8nsetup.js';
import { open, seal } from './vault.js';

const TELEGRAM_API = process.env.TELEGRAM_API ?? 'https://api.telegram.org';

export async function tg(token: string, method: string, body?: unknown, timeout = 15_000): Promise<any> {
  let res: Response;
  try {
    res = await fetch(`${TELEGRAM_API}/bot${token}/${method}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
  } catch (e) {
    throw new SetupError(`Could not reach Telegram: ${redact((e as Error).message)}`);
  }
  const j = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: any; description?: string };
  if (!j.ok) throw new SetupError(res.status === 401 || res.status === 404 ? 'Telegram did not accept the bot token. Copy it again from @BotFather.' : `Telegram: ${j.description ?? res.status}`);
  return j.result;
}

export const validToken = (t: string) => /^\d{5,}:[\w-]{30,}$/.test(t);

/** After you send any message to your bot, this finds your chat. */
export async function findTelegramChat(rawToken: unknown) {
  const token = String(rawToken ?? '').trim() || open(getSetting('tg_token'));
  if (!validToken(token)) throw new SetupError('Paste the bot token from @BotFather (it looks like 123456789:AA…).');
  const bot = await tg(token, 'getMe');
  // While posting from Telegram is on, the bot's messages are read there (tgbot.ts); the chat found before still stands.
  if (getSetting('tg_posting') === 'on' && token === open(getSetting('tg_token')) && getSetting('tg_chat_id')) return { found: true, bot: bot.username as string, chatId: getSetting('tg_chat_id'), chatName: getSetting('tg_chat_name') };
  const updates = (await tg(token, 'getUpdates?limit=50&timeout=0')) as any[];
  const msg = [...updates].reverse().map((u) => u.message ?? u.channel_post ?? u.my_chat_member).find((m) => m?.chat?.id);
  setSetting('tg_token', seal(token));
  // A different bot cannot write to the old bot's chat until you message it, so forget that chat.
  if (getSetting('tg_bot') && getSetting('tg_bot') !== String(bot.username ?? '')) for (const k of ['tg_chat_id', 'tg_chat_name']) setSetting(k, '');
  if (getSetting('tg_bot') !== String(bot.username ?? '')) setSetting('tg_offset', '0');
  setSetting('tg_bot', String(bot.username ?? ''));
  if (!msg) return { found: false, bot: bot.username as string };
  const c = msg.chat;
  const name = c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || String(c.id);
  setSetting('tg_chat_id', String(c.id));
  setSetting('tg_chat_name', name);
  return { found: true, bot: bot.username as string, chatId: String(c.id), chatName: name };
}

export const telegramReady = () => !!(getSetting('tg_token') && getSetting('tg_chat_id'));
/** Connected, and alerts have not been switched off on the home page. */
export const telegramAlertsOn = () => telegramReady() && getSetting('tg_alerts') !== 'off';

export function telegramStatus() {
  return { ready: telegramReady(), alerts: getSetting('tg_alerts') !== 'off', hasToken: !!getSetting('tg_token'), bot: getSetting('tg_bot') || null, chatName: getSetting('tg_chat_name') || null };
}

/** Sends plain text (no parse_mode, so captions and error messages can never break the formatting). */
export async function sendTelegram(text: string): Promise<void> {
  const token = open(getSetting('tg_token'));
  const chat = getSetting('tg_chat_id');
  if (!token || !chat) throw new SetupError('Connect Telegram first.');
  await tg(token, 'sendMessage', { chat_id: chat, text: [...text].slice(0, 4000).join(''), link_preview_options: { is_disabled: true } });
}

/** Never throws: a Telegram problem must not affect whatever raised the alert. */
export function alertTelegram(text: string): Promise<boolean> {
  if (!telegramAlertsOn()) return Promise.resolve(false);
  return sendTelegram(text).then(() => true).catch((e) => {
    log('warn', `Telegram alert could not be sent: ${redact((e as Error).message)}`);
    return false;
  });
}

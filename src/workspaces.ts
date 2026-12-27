/**
 * One person, two accounts: their own workspace (a trial or client instance) and a place on the team here. Each side
 * lists the other in the account menu, and opens it without another sign-in.
 *
 * Here to there: the instance hands out its usual one-time sign-in link, once this browser has shown it belongs to that
 * registration. There to here: the instance signs a two-minute ticket with the control key only the two share; whose it
 * is comes from the registration kept here, never from the ticket.
 */
import crypto from 'node:crypto';
import express from 'express';
import { managed } from './apps.js';
import { currentUser, requireLogin, sessionVerified, startSession } from './auth.js';
import { clientLoginLink, clients, sendTeams, type Client } from './clients.js';
import { config } from './config.js';
import { db, firstTime, getSetting, log, redact, setSetting } from './db.js';
import { emailKey } from './emailcheck.js';
import { allMembers, joined, teamMember, type Member } from './team.js';
import { registered, trialsOpen } from './trials.js';

const label = () => (getSetting('ig_username') ? `@${getSetting('ig_username')}` : new URL(config.baseUrl).host);
const RUNNING = "status IN ('ready', 'customer') AND email_ok = 1";

// ---------- main instance ----------
/** The person's own running workspace. By confirmed address, or by the cookie of the browser they registered in. */
export function ownWorkspace(req: express.Request, email: string | null): Client | undefined {
  const row = registered(req) ?? (email ? (db.prepare(`SELECT * FROM trial_requests WHERE email_key = ? AND ${RUNNING} ORDER BY id DESC LIMIT 1`).get(emailKey(email)) as { client: string | null; status: string } | undefined) : undefined);
  return row && ['ready', 'customer'].includes(row.status) ? clients().find((c) => c.name === row.client) : undefined;
}
function memberOf(clientName: string): Member | undefined {
  const r = db.prepare(`SELECT email_key FROM trial_requests WHERE client = ? AND ${RUNNING}`).get(clientName) as { email_key: string } | undefined;
  return r && allMembers().find((m) => emailKey(m.email) === r.email_key);
}
/** Tells instances whether their owner is on the team here, so their menu can offer it. */
export async function syncTeams(only?: string): Promise<void> {
  if (managed()) return;
  await Promise.all(clients().filter((c) => !only || c.name === only).map((c) => sendTeams(c, memberOf(c.name) ? label() : '').catch(() => {})));
}

const sign = (secret: string, name: string, until: number, nonce: string) => crypto.createHmac('sha256', secret).update(`workspace:${name}:${until}:${nonce}`).digest('hex');
/** Arrives from an instance with a ticket. */
export const workspaceDoor: express.RequestHandler = (req, res) => {
  const [name, until, nonce, sig] = String(req.query.t ?? '').split('.');
  const c = managed() ? undefined : clients().find((x) => x.name === name);
  const good = c && /^[0-9a-f]{64}$/.test(sig ?? '') && Number(until) > Date.now() && Number(until) < Date.now() + 5 * 60_000
    && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(sign(c.secret, name, Number(until), nonce))) && firstTime(`workspace:${nonce}`);
  const m = good ? memberOf(name) : undefined;
  if (!m) return void res.redirect('/');
  joined(m.id);
  startSession(req, res, { method: 'link', email: m.email, name: m.name, member: m.id, verified: true });
  res.redirect('/');
};

// ---------- client instance ----------
export const saveTeams = (v: unknown) => setSetting('team_at', String(v ?? '').replace(/[^\w@.:-]/g, '').slice(0, 80));
const mainUrl = () => (getSetting('main_url') || (process.env.WEBHOOK_CALLBACK_URL ?? '').replace(/\/webhook\/?$/, '')).replace(/\/+$/, '');
function ticket(): string {
  const name = process.env.CLIENT_NAME ?? '', until = Date.now() + 2 * 60_000, nonce = crypto.randomBytes(16).toString('hex');
  return `${name}.${until}.${nonce}.${sign(process.env.CONTROL_SECRET ?? '', name, until, nonce)}`;
}

// ---------- both ----------
interface Place { name: string; role: string; current: boolean }
function places(req: express.Request): { list: Place[]; signIn: string | null; own?: Client } {
  if (managed()) {
    const team = getSetting('team_at');
    return { list: team && mainUrl() ? [{ name: label(), role: 'Your account', current: true }, { name: team, role: 'Team member', current: false }] : [], signIn: null };
  }
  const m = teamMember(req);
  if (!m) return { list: [], signIn: null };
  const own = ownWorkspace(req, sessionVerified(req) ? currentUser(req)?.email ?? null : null);
  return {
    own, list: own ? [{ name: label(), role: 'Team member', current: true }, { name: own.ig ? `@${own.ig}` : own.name, role: 'Your account', current: false }] : [],
    // This browser has not shown whose address it is yet: they sign in to their own account first.
    signIn: !own && trialsOpen() ? '/register' : null,
  };
}
export const workspacesRouter = express.Router();
workspacesRouter.use(requireLogin);
workspacesRouter.get('/', (req, res) => {
  const { list, signIn } = places(req);
  res.json({ list, signIn });
});
workspacesRouter.post('/open', async (req, res) => {
  const { list, own } = places(req);
  if (!list.length) return void res.status(404).json({ error: 'There is no other account to open' });
  if (managed()) return void res.json({ url: `${mainUrl()}/auth/workspace?t=${ticket()}` });
  try {
    res.json({ url: `${own!.url.replace(/\/+$/, '')}${(await clientLoginLink(own!)).path}` });
  } catch (e) {
    log('warn', `Opening ${own!.name}: ${redact((e as Error).message)}`);
    res.status(502).json({ error: 'That account does not answer right now. Try again in a minute.' });
  }
});

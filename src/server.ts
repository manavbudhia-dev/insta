import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { assertConfig, config, googleConfigured } from './config.js';
import { api } from './api.js';
import { APPS, appEnabled, appsView, controlRouter, lastActivity, managed, type AppId } from './apps.js';
import { clientCallback, clientsAvailable, clientsRouter } from './clients.js';
import { checkToken, currentUser, endSession, isLoggedIn, login, logout, makeToken, passwordLoginEnabled, requireLogin, startSession } from './auth.js';
import { googleRouter } from './google.js';
import { leadFinderRouter } from './leadsync.js';
import { routerRouter } from './leadrouter.js';
import { alertRecipients, mailConfigured, notifyOwner, sendMail } from './mail.js';
import { createLinkedInApp } from './linkedin/server.js';
import { createWhatsAppApp } from './whatsapp/routes.js';
import { db, firstTime, getSetting, log, redact } from './db.js';
import { authorizeUrl, exchangeCode, sealStoredToken, startWebhookWatch } from './instagram.js';
import { startFlowTimer } from './flows.js';
import { startSnapshots } from './insights.js';
import { startPerformance } from './performance.js';
import { startPoller } from './poller.js';
import { startQueue, stopQueue } from './queue.js';
import { botOn, startTelegramBot, telegramRouter } from './tgbot.js';
import { startFollowUps } from './smart.js';
import { remindersRouter, startReminders } from './reminders.js';
import { startScheduler } from './scheduler.js';
import { telegramAlertsOn } from './telegram.js';
import { createSocialApp } from './social/routes.js';
import { startSocial, stopSocial } from './social/scheduler.js';
import { PLATFORMS } from './social/store.js';
import { hasTeam, memberApps, teamGate, teamMember, teamPublic, teamRouter, tellReview, waitingCount } from './team.js';
import { accountRouter } from './account.js';
import { workspaceDoor, workspacesRouter } from './workspaces.js';
import { theme, themedPages } from './theme.js';
import { initTrial, startTrialMails } from './trial.js';
import { isRegistered, startTrialAlerts, trialSignup, trialsOpen, trialsRouter } from './trials.js';
import { receiveWebhook, verifyWebhook } from './webhook.js';

assertConfig();
initTrial(APPS);

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const app = express();
app.set('trust proxy', 1); // behind Caddy
app.disable('x-powered-by');

// The dashboard loads only its own script; Google Fonts is the single outside dependency, and Instagram's CDN supplies thumbnails.
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com", "img-src 'self' data: https:", "media-src 'self' https:",
  "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');
// The LinkedIn pages keep their scripts inline, so that section gets the same policy with inline scripts allowed.
const CSP_LINKEDIN = CSP.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'");
const httpsSite = config.baseUrl.startsWith('https://');
const isApiPath = (p: string) => /^\/(linkedin\/|whatsapp\/|facebook\/|reddit\/)?(api|auth)(\/|$)/.test(p);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', req.path.startsWith('/linkedin') ? CSP_LINKEDIN : CSP);
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (httpsSite) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  // Dashboard data and login/OAuth responses must never be cached by the browser or a proxy.
  if (isApiPath(req.path)) res.setHeader('Cache-Control', 'no-store');
  next();
});

// Team members: closed by default, before anything else is reached.
app.use(teamGate);

app.get('/healthz', (_req, res) => void res.json({ ok: true }));

// Webhook: the raw body is kept so the signature can be verified byte-for-byte.
app.get('/webhook', verifyWebhook);
app.post(
  '/webhook',
  express.json({ limit: '2mb', verify: (req, _res, buf) => void ((req as any).rawBody = buf) }),
  receiveWebhook,
);

// Uploaded media must be publicly reachable: Instagram downloads it when a post is published.
app.use(theme(publicDir));

app.use('/media', express.static(path.join(config.dataDir, 'media'), {
  maxAge: '1h', index: false, dotfiles: 'deny',
  // Files here are only ever images or video; if anything else were served, it must not be able to run script.
  setHeaders: (res) => res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox"),
}));

// Client instances: the owner's main dashboard switches apps here over the private network (never via Caddy).
app.use('/internal', controlRouter(() => ({
  account: { instagram: getSetting('ig_username') || null, whatsapp: getSetting('wa_display_phone') || null },
  lastActivityAt: lastActivity(),
})));

/** A switched-off app: its API answers 403 and its pages show what it does and how to unlock it. */
const locked = (id: AppId, isApi: (req: express.Request) => boolean): express.RequestHandler => (req, res, next) => {
  if (appEnabled(id)) return next();
  if (isApi(req) || req.method !== 'GET') {
    res.status(403).json({ error: 'This app is not part of your plan. Contact us to unlock it.', locked: id });
    return;
  }
  res.redirect(302, `/locked?app=${id}`);
};

// Defence in depth on top of SameSite cookies: a state-changing request from another site is refused outright.
const sameOrigin: express.RequestHandler = (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (origin) {
    let ok = false;
    try {
      const o = new URL(origin);
      ok = o.origin === new URL(config.baseUrl).origin || o.host === req.get('host');
    } catch {
      /* "null" or malformed origin */
    }
    if (!ok) {
      res.status(403).json({ error: 'Cross-site request blocked' });
      return;
    }
  }
  next();
};
app.use('/api', sameOrigin);

// LinkedIn post scheduler. Signed in to the dashboard = signed in there as its admin.
// Mounted before the platform's JSON parser: its media upload streams the raw request body.
const linkedin = createLinkedInApp({
  isOwner: isLoggedIn, endOwnerSession: endSession, enabled: () => appEnabled('linkedin'),
  // The owner shows up in the LinkedIn section under their Google name and photo.
  ownerProfile: (req: express.Request) => currentUser(req),
  onReview: (req: express.Request, id: number, text: string) => tellReview(req, 'linkedin', id, text),
  teamUser: (req: express.Request) => {
    const m = teamMember(req);
    return m && m.perms.linkedin ? { email: m.email, name: m.name, review: m.perms.linkedin === 1, others: m.perms.others } : null;
  },
  // Connection reminders, failed posts and AI-content alerts also go to the owner by Telegram and email; invites are emailed to new members.
  notifier: {
    enabled: () => telegramAlertsOn() || (mailConfigured() && alertRecipients().length > 0),
    send: (text: string) => notifyOwner(`LinkedIn: ${text.replace(/^Autopilot:\s*/, '').split(/(?<=\.)\s|:\s+https?:/)[0].slice(0, 90)}`, text, { tag: 'linkedin' }),
  },
  mailer: { enabled: mailConfigured, send: sendMail },
});
app.use('/linkedin/api', sameOrigin);
app.use('/linkedin', locked('linkedin', (req) => /^\/(api|auth)(\/|$)/.test(req.path)));
app.use('/linkedin', linkedin.app);

// WhatsApp automation (official Cloud API). Mounted before the JSON parser: its webhook verifies the raw body.
const whatsapp = createWhatsAppApp({ isLoggedIn });
app.use('/whatsapp/api', sameOrigin);
// The webhook still answers Meta (and ignores events) while the app is off, so Meta does not disable it.
app.use('/whatsapp', (req, res, next) => (req.path.startsWith('/webhook') ? next() : locked('whatsapp', (r) => r.path.startsWith('/api'))(req, res, next)));
app.use('/whatsapp', whatsapp.app);

// Facebook Page and Reddit schedulers: same page and API, one instance per platform.
for (const p of PLATFORMS) {
  app.use(`/${p}/api`, sameOrigin);
  app.use(`/${p}`, locked(p, (r) => r.path.startsWith('/api')), createSocialApp(p));
}

app.use(express.json({ limit: '1mb' }));

app.post('/api/login', login);
app.post('/api/logout', logout);
// Free trial signup: public, main instance only.
app.use('/api/trial', trialSignup);
app.use('/api/trials', requireLogin, trialsRouter);
app.use('/api/team', teamPublic);
app.use('/api/team', requireLogin, teamRouter);
app.use('/api/telegram', requireLogin, telegramRouter);
// The login forms read which sign-in methods this server offers.
app.get('/api/session', (req, res) => {
  const user = currentUser(req);
  res.json({ loggedIn: !!user, google: googleConfigured(), password: passwordLoginEnabled(), ...(trialsOpen() ? { trial: true } : {}), ...(hasTeam() ? { team: true } : {}), ...(user ? { user } : {}) });
});
app.use('/auth/google', googleRouter);
app.get('/auth/workspace', workspaceDoor);
app.use('/api/workspaces', workspacesRouter);
// One-time sign-in link for someone on trial; the main instance asks for it over the control API.
app.get('/auth/trial', (req, res) => {
  const t = String(req.query.t ?? '');
  if (managed() && checkToken('trial-login', t) && firstTime(`trial-login:${t.split('.')[2]}`)) startSession(req, res, { method: 'password' });
  res.redirect('/');
});

// Email (Resend): whether it is set up, and a test message to the alert address.
// The owner's own tooling. A client's instance neither shows these nor answers them.
app.use(['/api/leadfinder', '/api/reminders', '/api/integrations', '/api/mail'], requireLogin, (_req, res, next) =>
  managed() ? void res.status(404).json({ error: 'Not available here' }) : next());
app.get('/api/mail', requireLogin, (_req, res) => void res.json({ configured: mailConfigured(), from: config.mailFrom || null, alertTo: alertRecipients() }));
app.post('/api/mail/test', requireLogin, async (_req, res) => {
  if (!mailConfigured()) return void res.status(400).json({ error: 'Set RESEND_API_KEY and MAIL_FROM in .env first.' });
  if (!alertRecipients().length) return void res.status(400).json({ error: 'Set ALERT_EMAIL in .env to the address that should get alerts.' });
  try {
    const r = await sendMail({ to: alertRecipients(), subject: 'Autopilot test email', text: `Email from your Autopilot dashboard works.\n\nSign-in alerts and connection reminders will arrive at this address.\n\n${config.baseUrl}`, tag: 'test' });
    res.json({ ok: true, id: r?.id ?? null, to: alertRecipients() });
  } catch (e) {
    log('warn', `Test email failed: ${redact((e as Error).message)}`);
    res.status(502).json({ error: redact((e as Error).message) });
  }
});
// LeadFinder: Instagram and WhatsApp contacts become leads in the LeadFinder app.
app.use('/api/leadfinder/router', requireLogin, routerRouter);
app.use('/api/leadfinder', requireLogin, leadFinderRouter);
app.get('/api/apps', requireLogin, (req, res) => {
  const m = teamMember(req);
  const v = appsView();
  if (m) return void res.json({ ...v, apps: memberApps(m, v.apps), clients: false, team: false, member: { name: m.name, perms: m.perms, telegram: m.perms.telegram && botOn() } });
  res.json({ ...v, clients: clientsAvailable() || trialsOpen(), team: !managed(), waiting: managed() ? 0 : waitingCount() });
});
app.use('/api/clients', requireLogin, clientsRouter);
// Only a client's own instance can be deleted; the main one has no such page.
app.use('/api/profile', requireLogin, (_req, res, next) => (managed() ? next() : void res.status(404).json({ error: 'Not found' })), accountRouter);
app.use('/api/reminders', requireLogin, remindersRouter);

// Instagram OAuth. The state is a signed, short-lived token minted only for a signed-in admin,
// so the callback (a cross-site redirect that carries no session cookie) is still protected.
app.get('/auth/instagram', requireLogin, (_req, res) => {
  if (!config.metaAppId || !config.metaAppSecret || !config.metaConfigId) {
    res.status(400).send('Set META_APP_ID, META_APP_SECRET and META_CONFIG_ID in .env first.');
    return;
  }
  // Also pinned to this browser, so nobody can be sent a login link that connects their account to someone else's dashboard.
  const token = makeToken('oauth', 10 * 60_000);
  res.setHeader('Set-Cookie', `ig_oauth=${token}; Path=/auth/instagram; HttpOnly; SameSite=Lax; Max-Age=600${config.baseUrl.startsWith('https://') ? '; Secure' : ''}`);
  res.redirect(authorizeUrl(managed() ? `${new URL(config.baseUrl).host}~${token}` : token));
});
app.get('/auth/instagram/callback', async (req, res) => {
  const state = String(req.query.state ?? '');
  const onward = clientCallback(state, req.originalUrl.split('?')[1] ?? '');
  if (onward) return res.redirect(onward);
  const fail = (msg: string) => res.redirect(`/dm/?error=${encodeURIComponent(msg)}`);
  if (req.query.error) return fail(String(req.query.error_description ?? req.query.error));
  const token = state.slice(state.indexOf('~') + 1);
  const cookie = /(?:^|;\s*)ig_oauth=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
  if (cookie !== token || !checkToken('oauth', token)) return fail('Login link expired — please try connecting again');
  try {
    await exchangeCode(String(req.query.code ?? ''));
    res.redirect('/dm/?connected=1');
  } catch (e) {
    log('error', `Instagram connect failed: ${(e as Error).message}`);
    fail(redact((e as Error).message));
  }
});

// Instagram API routes belong to the DM app or the Scheduler; account, status and logs are shared by both.
const DM_API = /^\/(overview|rules|flows|media|contacts|outbox|insights$|report|inbox|orders|settings|integrations)(\/|$)/;
const SCHED_API = /^\/(posts|calendar)(\/|$)/;
app.use('/api', requireLogin, (req, res, next) => {
  if (DM_API.test(req.path)) return locked('dm', () => true)(req, res, next);
  // Uploads are shared by every scheduler that takes its media from here.
  if (req.path === '/upload' && !PLATFORMS.some((p) => appEnabled(p))) return locked('scheduler', () => true)(req, res, next);
  if (SCHED_API.test(req.path)) return locked('scheduler', () => true)(req, res, next);
  next();
});
app.use('/api', requireLogin, api);
app.use('/api', (_req, res) => void res.status(404).json({ error: 'Not found' }));

// "/" is the launcher; the two Instagram mini apps share one page that switches by its path.
app.get('/', (_req, res) => res.sendFile(path.join(publicDir, 'home.html')));
app.get(['/dm', '/dm/'], locked('dm', () => false), (_req, res) => res.sendFile(path.join(publicDir, 'index.html')));
app.get(['/scheduler', '/scheduler/'], locked('scheduler', () => false), (_req, res) => res.sendFile(path.join(publicDir, 'index.html')));
app.get('/locked', (_req, res) => res.sendFile(path.join(publicDir, 'locked.html')));
app.get('/trial/setup', (_req, res) => res.sendFile(path.join(publicDir, 'trial-setup.html')));
// The trial page is only for people who registered; everyone else registers first.
app.get('/trial', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (isRegistered(req)) res.sendFile(path.join(publicDir, 'trial-setup.html'));
  else res.redirect('/register');
});
app.get('/register', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (isRegistered(req)) res.redirect('/trial');
  else res.sendFile(path.join(publicDir, 'register.html'));
});
app.get('/team', (_req, res) => res.sendFile(path.join(publicDir, 'team.html')));
app.get('/clients', (_req, res) => res.sendFile(path.join(publicDir, 'clients.html')));
app.use(themedPages(publicDir));
app.use(express.static(publicDir, { extensions: ['html'], index: false }));

// Never leak stack traces or internals; oversized or malformed requests get a plain JSON answer.
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (res.headersSent) return;
  const status =
    err?.type === 'entity.too.large' || err?.code === 'LIMIT_FILE_SIZE' ? 413
    : err?.type === 'entity.parse.failed' || err?.name === 'MulterError' ? 400
    : Number(err?.status) >= 400 && Number(err?.status) < 500 ? Number(err.status) : 500;
  if (status === 500) log('error', `Request failed: ${err?.message ?? err}`);
  res.status(status).json({ error: status === 500 ? 'Something went wrong' : status === 413 ? 'That is too large' : 'Bad request' });
});

sealStoredToken(); // encrypt a token that an older version saved as plain text
const server = app.listen(config.port, () => {
  console.log(`insta-automation listening on :${config.port} (public URL ${config.baseUrl})`);
  startQueue();
  startPoller();
  startScheduler();
  startSocial();
  startFlowTimer();
  startReminders();
  startFollowUps();
  startTelegramBot();
  startTrialMails();
  startTrialAlerts();
  startWebhookWatch();
  startSnapshots();
  startPerformance();
  linkedin.start();
  whatsapp.start();
});

// A stray rejection should be logged, not take the whole worker down mid-send.
process.on('unhandledRejection', (e) => log('error', `Unhandled rejection: ${(e as Error)?.message ?? e}`));

// Docker stop / redeploy: finish the send in progress so it is not cut off after Instagram accepted it.
let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);
  server.close();
  await Promise.all([stopQueue(), stopSocial(), linkedin.stop(), whatsapp.stop()]);
  try {
    db.close();
  } catch {
    /* already closed */
  }
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

import path from 'node:path';

function env(name: string, fallback = ''): string {
  return (process.env[name] ?? fallback).trim();
}

export const config = {
  port: Number(env('PORT', '3000')),
  /** Public HTTPS origin, e.g. https://insta.zealcoder.in (no trailing slash). */
  baseUrl: env('BASE_URL', 'http://localhost:3000').replace(/\/+$/, ''),
  dataDir: path.resolve(env('DATA_DIR', './data')),
  adminPassword: env('ADMIN_PASSWORD'),
  sessionSecret: env('SESSION_SECRET'),
  /** Meta app credentials (App settings > Basic) — not the legacy "Instagram app" ID/secret. */
  metaAppId: env('META_APP_ID'),
  metaAppSecret: env('META_APP_SECRET'),
  /** Login configuration ID from "API setup with Unified login" > Configure your app. */
  metaConfigId: env('META_CONFIG_ID'),
  /**
   * Instagram API with Instagram Login (optional, recommended for clients): "Instagram app ID" and "Instagram app secret"
   * from the Meta dashboard > Instagram use case > API setup with Instagram login. With these set, clients connect by
   * signing in with Instagram alone: no Facebook account or Page needed.
   */
  igAppId: env('IG_APP_ID'),
  igAppSecret: env('IG_APP_SECRET'),
  webhookVerifyToken: env('WEBHOOK_VERIFY_TOKEN'),
  graphVersion: env('GRAPH_VERSION', 'v27.0'),
  /** Overridable for tests only. */
  graphBase: env('GRAPH_BASE', 'https://graph.facebook.com').replace(/\/+$/, ''),
  /** Instagram Login hosts. Overridable for tests only. */
  igGraphBase: env('IG_GRAPH_BASE', 'https://graph.instagram.com').replace(/\/+$/, ''),
  igApiBase: env('IG_API_BASE', 'https://api.instagram.com').replace(/\/+$/, ''),
  igAuthorizeBase: env('IG_AUTHORIZE_BASE', 'https://www.instagram.com').replace(/\/+$/, ''),
  /** Worker tick intervals (ms); lowered in tests. */
  queueTickMs: Number(env('QUEUE_TICK_MS', '2000')),
  sendGapMs: Number(env('SEND_GAP_MS', '1500')),
  /**
   * Multi-client setup. A client instance's Meta webhooks arrive at the main instance, so the callback URL the
   * Meta dashboard should show is the main one, not this instance's own /webhook.
   */
  webhookCallbackUrl: env('WEBHOOK_CALLBACK_URL') || `${env('BASE_URL', 'http://localhost:3000').replace(/\/+$/, '')}/webhook`,
  /** Instagram usernames or IDs this instance may use (comma-separated). Empty = any account the token can see. */
  igAccountLock: env('IG_ACCOUNT_LOCK').split(',').map((s) => s.trim().replace(/^@/, '').toLowerCase()).filter(Boolean),
  /** JSON file listing client instances (["http://client-a:3000", …]) that verified webhooks are passed on to. */
  forwardWebhooksFile: env('FORWARD_WEBHOOKS_FILE'),
  /** Upper bound for uploaded post media on disk. */
  maxMediaBytes: Number(env('MAX_MEDIA_MB', '5120')) * 1024 * 1024,

  /** Sign in with Google (optional). OAuth client of type "Web application" from Google Cloud Console. */
  googleClientId: env('GOOGLE_CLIENT_ID'),
  googleClientSecret: env('GOOGLE_CLIENT_SECRET'),
  /** Who may sign in with Google: full addresses and/or whole domains written as "@example.com" (comma-separated). */
  googleAllowed: env('GOOGLE_ALLOWED_EMAILS').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  /** true = the password form is switched off and only Google sign-in works (ADMIN_PASSWORD is still required). */
  googleOnly: /^(1|true|yes)$/i.test(env('GOOGLE_ONLY')),
  /** Overridable for tests only. */
  googleAuthBase: env('GOOGLE_AUTH_BASE', 'https://accounts.google.com').replace(/\/+$/, ''),
  googleTokenUrl: env('GOOGLE_TOKEN_URL', 'https://oauth2.googleapis.com/token'),

  /** Email through Resend (optional). */
  resendApiKey: env('RESEND_API_KEY'),
  /** Sender on a domain verified in Resend, e.g. "Autopilot <alerts@zealcoder.in>". */
  mailFrom: env('MAIL_FROM'),
  mailReplyTo: env('MAIL_REPLY_TO'),
  /** Where owner alerts go (comma-separated). Defaults to the Google allow-list's full addresses. */
  alertEmails: (env('ALERT_EMAIL') || env('GOOGLE_ALLOWED_EMAILS')).split(',').map((s) => s.trim()).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)),
  /** Email the owner on every new dashboard sign-in (default on when email is set up). */
  signinAlerts: !/^(0|false|no|off)$/i.test(env('SIGNIN_ALERTS', 'true')),
  /** Overridable for tests only. */
  resendBase: env('RESEND_BASE', 'https://api.resend.com').replace(/\/+$/, ''),
};

export const googleConfigured = (): boolean => !!(config.googleClientId && config.googleClientSecret && config.googleAllowed.length);

/** Permissions the login configuration must include (chosen in the Meta dashboard, not in the URL). */
export const PERMISSIONS = ['instagram_basic', 'instagram_manage_messages', 'instagram_manage_comments', 'instagram_content_publish', 'instagram_manage_insights'];

/** Scopes requested by Instagram Login (sent in the authorize URL). */
export const IG_LOGIN_SCOPES = [
  'instagram_business_basic', 'instagram_business_manage_messages', 'instagram_business_manage_comments',
  'instagram_business_content_publish', 'instagram_business_manage_insights',
];

export const igLoginConfigured = (): boolean => !!(config.igAppId && config.igAppSecret);

export const WEBHOOK_FIELDS =['messages', 'messaging_postbacks', 'comments'];

export function assertConfig(): void {
  const missing: string[] = [];
  if (config.adminPassword.length < 8) missing.push('ADMIN_PASSWORD (min 8 characters)');
  if (config.sessionSecret.length < 16) missing.push('SESSION_SECRET (min 16 characters)');
  if (missing.length) {
    console.error('Missing required configuration:\n  - ' + missing.join('\n  - '));
    process.exit(1);
  }
  // Warnings only: refusing to start would take a working deployment down on upgrade.
  const warn: string[] = [];
  const weak = ['password', 'changeme', 'admin', '12345678', 'qwertyui', 'letmein'];
  if (config.adminPassword.length < 12 || weak.some((w) => config.adminPassword.toLowerCase().includes(w))) {
    warn.push('ADMIN_PASSWORD is short or easy to guess; use 12+ random characters');
  }
  if (config.sessionSecret.length < 32) warn.push('SESSION_SECRET should be at least 32 characters (openssl rand -hex 32)');
  if (config.adminPassword === config.sessionSecret) warn.push('ADMIN_PASSWORD and SESSION_SECRET must not be the same value');
  if (process.env.NODE_ENV === 'production' && !config.baseUrl.startsWith('https://')) {
    warn.push('BASE_URL is not https: the session cookie will not be marked Secure and traffic is unencrypted');
  }
  if (!config.metaAppSecret) warn.push('META_APP_SECRET is not set: webhooks cannot be verified, so every webhook is rejected');
  if ((config.googleClientId || config.googleClientSecret) && !config.googleAllowed.length) {
    warn.push('Google sign-in is off: set GOOGLE_ALLOWED_EMAILS to the addresses (or @domains) allowed in');
  }
  if (config.googleOnly && !googleConfigured()) warn.push('GOOGLE_ONLY is set but Google sign-in is not fully configured, so the password form stays on');
  if (config.resendApiKey && !config.mailFrom) warn.push('RESEND_API_KEY is set but MAIL_FROM is not: no email will be sent');
  for (const w of warn) console.warn(`[security] ${w}`);
}

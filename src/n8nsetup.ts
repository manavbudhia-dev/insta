import crypto from 'node:crypto';
import { getSetting, log, redact, setSetting } from './db.js';
import { deliverNow, saveHookConfig } from './outhook.js';
import { open, seal } from './vault.js';

/**
 * One-click n8n setup: with the n8n URL and an n8n API key, this creates (or updates) the
 * "DM Autopilot → Leads Sheet" workflow (or, for WhatsApp, "WhatsApp Autopilot → Leads Sheet") through n8n's public API, publishes it, points the outgoing
 * webhook at it and sends a test event. Running it again updates the same workflow instead of adding one.
 * The one thing it cannot do is the Google sign-in: that credential is made once in n8n by a person.
 */

export const SHEETS_CRED_TYPE = 'googleSheetsOAuth2Api';

/** What one-click setup builds. Instagram and WhatsApp share the n8n address, API key, Google Sheet and credential. */
export interface SetupProfile {
  workflowName: string;
  /** Settings keys for this workflow's id and webhook path. */
  workflowKey: string;
  pathKey: string;
  pathPrefix: string;
  triggerName: string;
  filterName: string;
  /** n8n expression (without ={{ }}) that is true for the events to save. */
  filter: string;
  saveName: string;
  sheetTab: string;
  /** Column name → n8n expression (without ={{ }}). */
  columns: Record<string, string>;
}

export const INSTAGRAM_PROFILE: SetupProfile = {
  workflowName: 'DM Autopilot → Leads Sheet',
  workflowKey: 'n8n_workflow_id',
  pathKey: 'n8n_webhook_path',
  pathPrefix: 'dm-autopilot-',
  triggerName: 'From DM Autopilot',
  filterName: 'New DM or Comment?',
  filter: "['message.received', 'comment.received'].includes($json.body.event)",
  saveName: 'Save Lead',
  sheetTab: 'Leads',
  columns: {
    Time: "DateTime.fromISO($json.body.created_at).setZone('Asia/Kolkata').toFormat('yyyy-MM-dd HH:mm')",
    Event: "$json.body.event === 'comment.received' ? 'Comment' : 'DM'",
    Username: "$json.body.data.contact.username ? '@' + $json.body.data.contact.username : ''",
    Name: "$json.body.data.contact.name || ''",
    IGSID: "$json.body.data.contact.igsid || ''",
    Text: '$json.body.data.text',
  },
};

export const WHATSAPP_PROFILE: SetupProfile = {
  workflowName: 'WhatsApp Autopilot → Leads Sheet',
  workflowKey: 'wa_n8n_workflow_id',
  pathKey: 'wa_n8n_webhook_path',
  pathPrefix: 'wa-autopilot-',
  triggerName: 'From WhatsApp Autopilot',
  filterName: 'New WhatsApp message?',
  filter: "$json.body.event === 'whatsapp.message.received'",
  saveName: 'Save WhatsApp Lead',
  sheetTab: 'WhatsApp',
  columns: {
    Time: "DateTime.fromISO($json.body.created_at).setZone('Asia/Kolkata').toFormat('yyyy-MM-dd HH:mm')",
    Name: "$json.body.data.contact.name || ''",
    Phone: "'+' + $json.body.data.contact.wa_id",
    'New contact': "$json.body.data.contact.is_new ? 'Yes' : 'No'",
    Text: "$json.body.data.text || ('[' + $json.body.data.type + ']')",
  },
};

export class SetupError extends Error {}

export interface N8nStatus {
  baseUrl: string;
  hasApiKey: boolean;
  sheetUrl: string;
  workflowId: string | null;
  workflowUrl: string | null;
  webhookUrl: string | null;
  credential: { id: string; name: string } | null;
}

export function n8nStatus(profile: SetupProfile = INSTAGRAM_PROFILE): N8nStatus {
  const baseUrl = getSetting('n8n_base_url');
  const workflowId = getSetting(profile.workflowKey) || null;
  const path = getSetting(profile.pathKey);
  let credential = null;
  try { credential = JSON.parse(getSetting('n8n_sheets_credential') || 'null'); } catch { /* ignore */ }
  return {
    baseUrl,
    hasApiKey: !!getSetting('n8n_api_key'),
    sheetUrl: getSetting('n8n_sheet_url'),
    workflowId,
    workflowUrl: baseUrl && workflowId ? `${baseUrl}/workflow/${workflowId}` : null,
    webhookUrl: baseUrl && path ? `${baseUrl}/webhook/${path}` : null,
    credential,
  };
}

export function normBase(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new SetupError('Enter your n8n address, for example https://n8n.example.com');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new SetupError('The n8n address must start with https:// or http://');
  // People paste whatever is in the address bar: keep only the origin (and a sub-path install, minus n8n's own pages).
  const path = u.pathname.replace(/\/(home|workflow|workflows|signin|settings|projects)(\/.*)?$/, '').replace(/\/+$/, '');
  return u.origin + path;
}

export function sheetId(url: string): string {
  const m = /\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/.exec(url);
  if (!m) throw new SetupError('Paste the full Google Sheet link (https://docs.google.com/spreadsheets/d/…)');
  return m[1];
}

export async function n8n(base: string, key: string, method: string, path: string, body?: unknown): Promise<any> {
  let res: Response;
  try {
    res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers: { 'X-N8N-API-KEY': key, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    throw new SetupError(`Could not reach n8n at ${base}: ${redact((e as Error).message)}`);
  }
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const err = new SetupError(
      res.status === 401 || res.status === 403
        ? 'n8n refused the API key. Create one in n8n → Settings → n8n API and paste it here.'
        : `n8n answered ${res.status} for ${method} ${path}${json?.message ? `: ${json.message}` : ''}`,
    ) as SetupError & { status?: number };
    err.status = res.status;
    throw err;
  }
  return json;
}

/** The Google Sheets credential to use: the one picked before, else the first one in n8n. */
export async function findSheetsCredential(base: string, key: string, preferId?: string) {
  if (preferId) return { id: preferId, name: 'Google Sheets account' };
  try {
    const list = await n8n(base, key, 'GET', '/credentials?limit=250');
    const c = (list?.data ?? []).find((x: any) => x.type === SHEETS_CRED_TYPE);
    return c ? { id: String(c.id), name: String(c.name) } : null;
  } catch (e) {
    // Older n8n versions have no list endpoint, and only owners/admins may call it.
    if ((e as { status?: number }).status === 404 || (e as { status?: number }).status === 405) return null;
    throw e;
  }
}

export function buildWorkflow(path: string, sheetUrl: string, cred: { id: string; name: string } | null, profile: SetupProfile = INSTAGRAM_PROFILE) {
  const v = (expr: string) => `={{ ${expr} }}`;
  const col = (id: string) => ({ id, displayName: id, required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true });
  const p = profile;
  return {
    name: p.workflowName,
    nodes: [
      {
        parameters: { httpMethod: 'POST', path, options: {} },
        id: crypto.randomUUID(), name: p.triggerName, type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 0], webhookId: crypto.randomUUID(),
      },
      {
        parameters: {
          conditions: {
            options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
            conditions: [{ id: 'ev1', leftValue: v(p.filter), rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
            combinator: 'and',
          },
          options: {},
        },
        id: crypto.randomUUID(), name: p.filterName, type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [220, 0],
      },
      {
        parameters: {
          operation: 'append',
          documentId: { __rl: true, value: sheetUrl, mode: 'url' },
          sheetName: { __rl: true, value: p.sheetTab, mode: 'name' },
          columns: {
            mappingMode: 'defineBelow',
            value: Object.fromEntries(Object.entries(p.columns).map(([k, e]) => [k, v(e)])),
            matchingColumns: [],
            schema: Object.keys(p.columns).map(col),
          },
          options: {},
        },
        id: crypto.randomUUID(), name: p.saveName, type: 'n8n-nodes-base.googleSheets', typeVersion: 4.5, position: [460, -20],
        ...(cred ? { credentials: { [SHEETS_CRED_TYPE]: cred } } : {}),
      },
    ],
    connections: {
      [p.triggerName]: { main: [[{ node: p.filterName, type: 'main', index: 0 }]] },
      [p.filterName]: { main: [[{ node: p.saveName, type: 'main', index: 0 }], []] },
    },
    settings: { executionOrder: 'v1' },
  };
}

export interface ConnectInput { baseUrl?: unknown; apiKey?: unknown; sheetUrl?: unknown; credentialId?: unknown }

export interface ConnectHooks {
  /** Points the app's outgoing webhook at the workflow; returns an error message or ''. */
  saveUrl: (url: string | null) => string;
  /** Sends a test event to the saved URL. */
  test: () => Promise<{ ok: boolean; error?: string }>;
}

const INSTAGRAM_HOOKS: ConnectHooks = {
  saveUrl: (url) => saveHookConfig({ url }),
  test: () => deliverNow('test', { message: 'DM Autopilot connected to n8n by one-click setup.' }),
};

export async function connectN8n(input: ConnectInput, profile: SetupProfile = INSTAGRAM_PROFILE, hooks: ConnectHooks = INSTAGRAM_HOOKS) {
  const base = normBase(String(input.baseUrl ?? getSetting('n8n_base_url')));
  const key = String(input.apiKey ?? '').trim() || open(getSetting('n8n_api_key'));
  if (!key) throw new SetupError('Paste an n8n API key (n8n → Settings → n8n API → Create an API key).');
  const sheetUrl = String(input.sheetUrl ?? getSetting('n8n_sheet_url')).trim();
  sheetId(sheetUrl);

  // 1. The key works.
  await n8n(base, key, 'GET', '/workflows?limit=1');
  setSetting('n8n_base_url', base);
  setSetting('n8n_api_key', seal(key));
  setSetting('n8n_sheet_url', sheetUrl);

  // 2. Google Sheets credential (made once in n8n by a person).
  const cred = await findSheetsCredential(base, key, String(input.credentialId ?? '').trim() || undefined);
  setSetting('n8n_sheets_credential', JSON.stringify(cred));

  // 3. Create or update the workflow. A secret-looking path, so nobody can guess the URL and post fake leads.
  const path = getSetting(profile.pathKey) || `${profile.pathPrefix}${crypto.randomBytes(8).toString('hex')}`;
  const body = buildWorkflow(path, sheetUrl, cred, profile);
  let id = getSetting(profile.workflowKey);
  if (id) {
    try {
      await n8n(base, key, 'PUT', `/workflows/${encodeURIComponent(id)}`, body);
    } catch (e) {
      if ((e as { status?: number }).status !== 404) throw e;
      id = ''; // deleted in n8n: make a new one
    }
  }
  if (!id) {
    const created = await n8n(base, key, 'POST', '/workflows', body);
    id = String(created?.id ?? '');
    if (!id) throw new SetupError('n8n did not return the new workflow id');
  }
  setSetting(profile.workflowKey, id);
  setSetting(profile.pathKey, path);

  const status = n8nStatus(profile);
  if (!cred) {
    log('warn', `n8n setup: "${profile.workflowName}" created, but no Google Sheets credential was found in n8n`);
    return { ...status, published: false, tested: false, needs: 'google' as const };
  }

  // 4. Publish (n8n 2.x) / activate (1.x): same endpoint.
  try {
    await n8n(base, key, 'POST', `/workflows/${encodeURIComponent(id)}/activate`);
  } catch (e) {
    throw new SetupError(`The workflow was saved but n8n would not publish it: ${(e as Error).message}. Open it in n8n to see what is missing.`);
  }

  // 5. Point our webhook at it and prove it works.
  const err = hooks.saveUrl(status.webhookUrl);
  if (err) throw new SetupError(err);
  const test = await hooks.test();
  log('info', `n8n one-click setup finished: "${profile.workflowName}" (workflow ${id}); test event ${test.ok ? 'delivered' : `failed: ${test.error}`}`);
  return { ...status, published: true, tested: test.ok, testError: test.ok ? null : test.error, needs: null };
}

export function disconnectN8n(profile: SetupProfile = INSTAGRAM_PROFILE): void {
  // Instagram's "Forget" drops the shared API key too; WhatsApp's only forgets its own workflow link.
  const keys = profile === INSTAGRAM_PROFILE ? ['n8n_api_key', profile.workflowKey, profile.pathKey, 'n8n_sheets_credential'] : [profile.workflowKey, profile.pathKey];
  for (const k of keys) setSetting(k, '');
  log('info', `n8n one-click setup forgotten for "${profile.workflowName}" (the workflow in n8n was left as it is)`);
}

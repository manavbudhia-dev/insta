/** Checks an address before a verification link is sent to it: format, common typos, throwaway inboxes, and whether its domain takes email. */
import dns from 'node:dns/promises';
import { createRequire } from 'node:module';

const disposable = new Set<string>(createRequire(import.meta.url)('disposable-email-domains') as string[]);
const EMAIL_RE = /^[A-Za-z0-9_%+-]+(\.[A-Za-z0-9_%+-]+)*@([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,24}$/;
const TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gmal.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gnail.com': 'gmail.com', 'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.in': 'gmail.com', 'gmaill.com': 'gmail.com',
  'yaho.com': 'yahoo.com', 'yahooo.com': 'yahoo.com', 'yahoo.con': 'yahoo.com', 'hotmial.com': 'hotmail.com', 'hotmail.con': 'hotmail.com', 'outlok.com': 'outlook.com', 'outlook.con': 'outlook.com', 'rediffmail.co': 'rediffmail.com',
};

/** One person, one key: a.b+x@gmail.com and ab@googlemail.com are the same inbox. */
export function emailKey(email: string): string {
  let [user, domain] = email.toLowerCase().split('@');
  user = user.replace(/\+.*$/, '');
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') user = user.replace(/\./g, '');
  return `${user}@${domain}`;
}

export interface MxLookup { resolveMx(d: string): Promise<{ exchange: string }[]>; resolve4(d: string): Promise<string[]> }

/** Whether the domain can receive email. A DNS outage on our side never blocks anyone. */
export async function domainTakesMail(domain: string, r: MxLookup = new dns.Resolver({ timeout: 2500, tries: 1 })): Promise<boolean> {
  try {
    const mx = await r.resolveMx(domain);
    if (mx.length) return mx.some((m) => m.exchange && m.exchange !== '.'); // a lone "." means "no email here"
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOTFOUND') return false;
    if (code !== 'ENODATA') return true;
  }
  try {
    return (await r.resolve4(domain)).length > 0; // no MX record: mail goes to the domain itself
  } catch (e) {
    return !['ENOTFOUND', 'ENODATA'].includes((e as NodeJS.ErrnoException).code ?? '');
  }
}

/** Returns what is wrong with the address, or '' when it looks usable. */
export async function emailProblem(email: string, r?: MxLookup): Promise<string> {
  if (email.length > 200 || email.indexOf('@') > 64 || !EMAIL_RE.test(email)) return 'Please check the email address.';
  const [user, domain] = email.toLowerCase().split('@');
  if (TYPOS[domain]) return `Did you mean ${user}@${TYPOS[domain]}?`;
  for (let d = domain; d.includes('.'); d = d.slice(d.indexOf('.') + 1)) if (disposable.has(d)) return 'Please use your own email address, not a temporary one.';
  // Switched off in tests only, where there is no DNS.
  if (!r && process.env.EMAIL_DNS_CHECK === '0') return '';
  if (!(await domainTakesMail(domain, r))) return `${domain} does not receive email. Please check the address.`;
  return '';
}

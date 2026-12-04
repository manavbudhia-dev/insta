/**
 * Creating WhatsApp message templates from the dashboard, plus a ready-made demo pack (utility + marketing) that
 * shows each kind of automation. Templates go to Meta for review; most are approved within minutes, and the
 * category Meta finally assigns (it can move a "utility" template to "marketing") decides what each send costs.
 */
export interface TemplateInput {
  name: unknown; language?: unknown; category: unknown;
  header?: unknown; body: unknown; footer?: unknown;
  examples?: unknown;            // one sample value per {{n}} in the body, in order
  buttons?: unknown;             // quick replies: up to 3 titles
  url?: unknown; urlText?: unknown; // or one website button
}

const CATS = ['MARKETING', 'UTILITY'];

/** Validates and turns the form into Meta's create-template request. Returns { error } on bad input. */
export function buildTemplate(t: TemplateInput): { body: Record<string, unknown> } | { error: string } {
  const name = String(t.name ?? '').trim().toLowerCase();
  if (!/^[a-z0-9_]{1,512}$/.test(name)) return { error: 'Name: lowercase letters, numbers and _ only (e.g. order_update)' };
  const language = String(t.language ?? 'en_US').trim() || 'en_US';
  if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(language)) return { error: 'Language code like en_US, en or hi' };
  const category = String(t.category ?? '').toUpperCase();
  if (!CATS.includes(category)) return { error: 'Category must be Marketing or Utility' };
  const body = String(t.body ?? '').trim();
  if (!body) return { error: 'Write the message body' };
  if (body.length > 1024) return { error: 'Body: at most 1024 characters' };
  const vars = [...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  const count = vars.length ? Math.max(...vars) : 0;
  for (let i = 1; i <= count; i++) if (!vars.includes(i)) return { error: `Variables must be numbered {{1}}, {{2}}, … without gaps ({{${i}}} is missing)` };
  if (/^\s*\{\{\d+\}\}|\{\{\d+\}\}\s*$/.test(body)) return { error: 'The body cannot start or end with a variable: add some words around it' };
  const examples = (Array.isArray(t.examples) ? t.examples : String(t.examples ?? '').split(',')).map((x: unknown) => String(x ?? '').trim()).filter(Boolean);
  if (examples.length < count) return { error: `Add a sample value for each of the ${count} variable(s), comma separated` };
  const header = String(t.header ?? '').trim();
  if (header.length > 60) return { error: 'Header: at most 60 characters' };
  if (/\{\{/.test(header)) return { error: 'Header variables are not supported here; keep the header fixed text' };
  const footer = String(t.footer ?? '').trim();
  if (footer.length > 60) return { error: 'Footer: at most 60 characters' };
  const quick = (Array.isArray(t.buttons) ? t.buttons : []).map((b: unknown) => String(b ?? '').trim()).filter(Boolean);
  if (quick.length > 3) return { error: 'At most 3 quick-reply buttons' };
  if (quick.some((b: string) => b.length > 25)) return { error: 'Button titles: at most 25 characters' };
  const url = String(t.url ?? '').trim();
  if (url && !/^https:\/\/[^\s{}]+$/.test(url)) return { error: 'Website button: a full https:// link without variables' };
  if (url && quick.length) return { error: 'Use either quick-reply buttons or one website button, not both' };

  const components: any[] = [];
  if (header) components.push({ type: 'HEADER', format: 'TEXT', text: header });
  components.push({ type: 'BODY', text: body, ...(count ? { example: { body_text: [examples.slice(0, count)] } } : {}) });
  if (footer) components.push({ type: 'FOOTER', text: footer });
  if (quick.length) components.push({ type: 'BUTTONS', buttons: quick.map((text: string) => ({ type: 'QUICK_REPLY', text })) });
  if (url) components.push({ type: 'BUTTONS', buttons: [{ type: 'URL', text: String(t.urlText ?? '').trim().slice(0, 25) || 'Visit website', url }] });
  return { body: { name, language, category, components } };
}

/** One of each kind of automation: utility updates/reminders and marketing offers. Prefixed so they are easy to find. */
export const DEMO_TEMPLATES: (TemplateInput & { use: string; sample: string })[] = [
  {
    use: 'Utility · order update after purchase',
    name: 'demo_order_shipped', category: 'UTILITY',
    body: 'Hi {{1}}, your order {{2}} has been shipped 📦 It should reach you by {{3}}. Reply to this message if you need any help.',
    examples: ['Asha', '#1042', 'Monday'], sample: '919876543210, Asha, #1042, Monday',
  },
  {
    use: 'Utility · appointment reminder with Confirm / Reschedule',
    name: 'demo_appointment_reminder', category: 'UTILITY',
    body: 'Hi {{1}}, this is a reminder of your appointment on {{2}} at {{3}}. Please confirm below.',
    examples: ['Ravi', '12 Dec', '4:00 PM'], buttons: ['Confirm', 'Reschedule'], sample: '919876543210, Ravi, 12 Dec, 4:00 PM',
  },
  {
    use: 'Utility · payment reminder',
    name: 'demo_payment_reminder', category: 'UTILITY',
    body: 'Hi {{1}}, invoice {{2}} for ₹{{3}} is due on {{4}}. If you have already paid, please ignore this message or reply here.',
    examples: ['Meera', 'INV-2031', '4,999', '15 Dec'], sample: '919876543210, Meera, INV-2031, 4999, 15 Dec',
  },
  {
    use: 'Marketing · festive offer with buttons',
    name: 'demo_festive_offer', category: 'MARKETING',
    header: 'Special offer 🎉',
    body: 'Hi {{1}}, this week only: {{2}} off on WhatsApp and Instagram automation setup. Book a free demo and get started!',
    footer: 'Reply STOP to unsubscribe',
    examples: ['Arjun', '20%'], buttons: ['Book a demo', 'Not interested'], sample: '919876543210, Arjun, 20%',
  },
  {
    use: 'Marketing · new feature announcement',
    name: 'demo_new_feature', category: 'MARKETING',
    body: 'Hi {{1}} 👋 New from us: an AI assistant that answers your customers on WhatsApp 24/7 and learns from your replies. Want to see it in action?',
    footer: 'Reply STOP to unsubscribe',
    examples: ['Sana'], buttons: ['Show me', 'Pricing'], sample: '919876543210, Sana',
  },
  {
    use: 'Marketing · win back an old customer',
    name: 'demo_we_miss_you', category: 'MARKETING',
    body: 'Hi {{1}}, it has been a while! Here is {{2}} off your next order with code {{3}}. Valid till Sunday.',
    footer: 'Reply STOP to unsubscribe',
    examples: ['Kiran', '15%', 'COMEBACK15'], sample: '919876543210, Kiran, 15%, COMEBACK15',
  },
];

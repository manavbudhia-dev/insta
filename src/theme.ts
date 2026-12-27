/**
 * Light theme. The stylesheets are written for the dark theme only; the light one is derived from them here, so new CSS
 * gets a light version by itself. Colours are remapped by what they are used for (background, text, border, shadow).
 * What the rules below get wrong is corrected by hand in public/light.css.
 *
 * The choice lives in the "theme" cookie (set by public/theme.js); without one, pages are light. A light page asks for its stylesheets with
 * "?theme=light", so the two versions never share a cache entry.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

type Role = 'bg' | 'text' | 'border' | 'shadow';
interface Colour { L: number; C: number; H: number; a: number }

const COLOUR = /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi;
const INK = '30, 27, 75'; // replaces the see-through white used for hover states and hairlines

function rgbOf(s: string): [number, number, number, number] | null {
  if (s[0] === '#') {
    let h = s.slice(1);
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const n = [0, 2, 4, 6].map((i) => parseInt(h.slice(i, i + 2) || 'ff', 16));
    return [n[0], n[1], n[2], n[3] / 255];
  }
  const m = s.match(/[\d.]+%?/g)?.map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : Number(x)));
  return m && m.length >= 3 && m.every(Number.isFinite) ? [m[0], m[1], m[2], m[3] ?? 1] : null;
}

/** sRGB to OKLCH: lightness, chroma and hue as people see them. */
export function parse(s: string): Colour | null {
  const c = rgbOf(s);
  if (!c) return null;
  const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const k = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * k;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * k;
  return { L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * k, C: Math.hypot(A, B), H: Math.atan2(B, A), a: c[3] };
}

function css(L: number, C: number, H: number, a: number): string {
  const A = C * Math.cos(H), B = C * Math.sin(H);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const k = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const out = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * k,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * k,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * k,
  ].map((v) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))));
  return a < 1 ? `rgba(${out.join(', ')}, ${+a.toFixed(3)})` : '#' + out.map((v) => v.toString(16).padStart(2, '0')).join('');
}

const isBlack = (c: Colour) => c.L < 0.05;
const isWhite = (c: Colour) => c.L > 0.97 && c.C < 0.03;
const isBluish = (c: Colour) => c.H < -1 && c.H > -2; // the navy/violet base of the dark theme
/** A strong fill (button, badge, logo tile) that looks right on both themes. */
const isFill = (c: Colour) => c.L >= 0.5 || (c.L >= 0.36 && c.C >= 0.09);

function light(s: string, role: Role): string {
  const c = parse(s);
  if (!c || c.a === 0) return s;
  if (isWhite(c) && c.a < 0.5) return `rgba(${INK}, ${+(c.a * 0.8).toFixed(3)})`;
  if (role === 'shadow') {
    if (c.a === 1) return c.L < 0.36 ? light(s, 'bg') : s;
    return c.L < 0.36 ? `rgba(${INK}, ${+(c.a * 0.25).toFixed(3)})` : css(c.L, c.C, c.H, c.a * 0.7);
  }
  if (role === 'bg') {
    if (isFill(c) || (isBlack(c) && c.a < 1)) return s;
    const L = c.L < 0.192 ? 0.972 : c.L < 0.245 ? 1 : Math.max(0.9, 0.97 - (c.L - 0.245) * 0.55);
    const C = L === 1 ? 0 : isBluish(c) ? Math.min(0.03, c.C * 0.16) : c.C < 0.02 ? 0.004 : 0.035;
    return css(L, C, c.H, c.a);
  }
  if (role === 'border') {
    if (c.a < 1 && c.L >= 0.36) return s;
    if (c.L < 0.45 && c.C < 0.13) return css(0.89, Math.min(0.025, c.C * 0.4), c.H, c.a);
  }
  if (c.L <= 0.56) return s;
  if (c.C < (isBluish(c) ? 0.085 : 0.06)) return css(c.L >= 0.9 ? 0.25 + (1 - c.L) * 0.5 : 0.3 + (0.9 - c.L) * 0.9, Math.min(0.045, c.C + 0.015), isWhite(c) ? -1.45 : c.H, c.a);
  return css(0.5, Math.max(0.12, Math.min(c.C, isBluish(c) ? 0.21 : 0.15)), c.H, c.a);
}

const roleOf = (prop: string, value: string): Role | null => {
  if (prop.startsWith('--')) {
    if (/line|border|grid|base/.test(prop)) return 'border';
    const c = parse(value.match(COLOUR)?.[0] ?? '');
    return !c ? null : c.L > 0.56 && !/bg|soft|grad|panel|card/.test(prop) && c.a > 0.5 ? 'text' : 'bg';
  }
  if (/shadow|^filter$/.test(prop)) return 'shadow';
  if (/^background|^stop-color/.test(prop)) return 'bg';
  if (/^border|^outline|column-rule/.test(prop)) return 'border';
  if (/^(color|fill|stroke|caret-color|accent-color|text-decoration.*|-webkit-text-fill-color)$/.test(prop)) return 'text';
  return null;
};

/** Splits declarations on ";", but not inside brackets or quotes (data: URLs). */
const decls = (body: string) => (body.match(/(?:\((?:"[^"]*"|'[^']*'|[^()]|\([^()]*\))*\)|"[^"]*"|'[^']*'|[^;])+/g) ?? []).map((d) => {
  const i = d.indexOf(':');
  return i < 0 ? { prop: '', value: d } : { prop: d.slice(0, i).trim().toLowerCase(), value: d.slice(i + 1).trim() };
});

const FILL_VARS = /var\(--(grad|wa-grad|v|v2|accent|ok-solid)\s*[,)]/;
function hasFill(body: string): boolean {
  return decls(body).some(({ prop, value }) => /^background(-image|-color)?$/.test(prop)
    && (FILL_VARS.test(value) || (value.match(COLOUR) ?? []).some((s) => { const c = parse(s); return !!c && c.a >= 0.5 && ((isFill(c) && c.L < 0.76) || (isBlack(c) && c.a < 1)); })));
}

const RULE = /([^{};]+)\{([^{}]*)\}/g;
export function lightCss(source: string): string {
  const src = source.replace(/\/\*[\s\S]*?\*\//g, '');
  // Things with a strong fill keep their white text, and so does everything inside them.
  const fills = new Set<string>();
  for (const [, sel, body] of src.matchAll(RULE)) if (hasFill(body)) for (const s of sel.split(',')) fills.add(s.trim());
  const onFill = (sel: string) => sel.split(',').every((s) => {
    const parts = s.trim().split(/\s+/);
    return parts.some((_, i) => i > 0 && fills.has(parts.slice(0, i).join(' ')));
  });
  return src.replace(RULE, (_all, sel: string, body: string) => {
    const keepText = hasFill(body) || onFill(sel);
    const scrim = /position\s*:\s*fixed/.test(body) && /inset\s*:\s*0/.test(body);
    const out = decls(body).filter((d) => d.prop || d.value.trim()).map(({ prop, value }) => {
      if (prop === 'color-scheme') return 'color-scheme:light';
      const role = roleOf(prop, value);
      if (!role || (role === 'text' && keepText && !prop.startsWith('--'))) return prop ? `${prop}:${value}` : value;
      if (scrim && role === 'bg') return `${prop}:${value.replace(COLOUR, (s) => (parse(s)!.a < 1 ? `rgba(${INK}, .42)` : light(s, 'bg')))}`;
      return `${prop}:${value.replace(COLOUR, (s) => light(s, role))}`;
    });
    return `${sel}{${out.join(';')}}`;
  });
}

export function lightHtml(source: string): string {
  return source
    .replace(/<html\b/, '<html data-theme="light"')
    .replace(/(<meta name="theme-color" content=")[^"]*/, '$1#f5f6fc')
    .replace(/(<link rel="stylesheet" href="\/[^"?]+\.css)"/g, '$1?theme=light"')
    .replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/g, (_m, a, b, c) => a + lightCss(b) + c)
    .replace('</head>', '<link rel="stylesheet" href="/light.css">\n</head>');
}

const cache = new Map<string, { mtime: number; text: string }>();
function converted(file: string, convert: (s: string) => string): string {
  const mtime = fs.statSync(file).mtimeMs;
  const hit = cache.get(file);
  if (hit?.mtime === mtime) return hit.text;
  const text = convert(fs.readFileSync(file, 'utf8'));
  cache.set(file, { mtime, text });
  return text;
}

/** Light unless the person switched to dark. */
export const wantsLight = (req: Request) => !/(?:^|;\s*)theme=dark(?:;|$)/.test(req.headers.cookie ?? '');

/** Serves the light version of our own pages and stylesheets. Everything else passes through untouched. */
export function theme(publicDir: string) {
  const files = new Set((fs.readdirSync(publicDir, { recursive: true }) as string[]).map((f) => path.join(publicDir, f)));
  // Pages without a switch: the public landing page and the legal pages have their own fixed look.
  const themed = (f: string) => f.endsWith('.html') && files.has(f) && fs.readFileSync(f, 'utf8').includes('src="/theme.js"');
  const pages = new Set([...files].filter(themed));
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.endsWith('.css') && req.query.theme === 'light') {
      const file = path.join(publicDir, req.path);
      if (!files.has(file)) return next();
      return void res.set('Cache-Control', 'public, max-age=0').type('css').send(converted(file, lightCss));
    }
    const sendFile = res.sendFile;
    res.sendFile = function (this: Response, file: string, ...rest: unknown[]) {
      if (typeof file !== 'string' || !pages.has(path.normalize(file))) return (sendFile as Function).call(this, file, ...rest);
      this.vary('Cookie');
      if (!wantsLight(req)) return (sendFile as Function).call(this, file, ...rest);
      this.set('Cache-Control', 'private, no-cache').type('html').send(converted(path.normalize(file), lightHtml));
    } as Response['sendFile'];
    next();
  };
}

/** For a folder served with express.static: sends its themed pages through res.sendFile, where the theme is applied. */
export const themedPages = (dir: string) => (req: Request, res: Response, next: NextFunction) => {
  const name = req.path === '/' ? 'index.html' : req.path.slice(1);
  if ((req.method !== 'GET' && req.method !== 'HEAD') || !/^[\w-]+\.html$/.test(name) || !fs.existsSync(path.join(dir, name))) return next();
  res.sendFile(path.join(dir, name));
};

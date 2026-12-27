import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import express from 'express';
import { lightCss, parse, theme, themedPages } from '../src/theme.js';

const dir = path.resolve('public');
let server: Server, base = '';
before(async () => {
  const app = express();
  app.use(theme(dir));
  app.get('/', (_q, r) => r.sendFile(path.join(dir, 'home.html')));
  app.use(themedPages(dir), express.static(dir));
  await new Promise<void>((ok) => { server = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => server.close());
const get = (p: string, cookie = '') => fetch(base + p, { headers: { cookie } });
const colour = (css: string, prop: string) => parse(css.match(new RegExp(`${prop}:([^;}]+)`))![1])!;

test('dark surfaces turn light and light text turns dark', () => {
  const css = lightCss('.a { background: #111331; color: #f3f4ff; border: 1px solid #1c2542 }');
  assert.ok(colour(css, 'background').L > 0.95);
  assert.ok(colour(css, 'color').L < 0.35);
  assert.match(lightCss(':root { color-scheme: dark; }'), /color-scheme:light/);
});

test('strong fills keep their colour and white text, soft ones do not', () => {
  assert.match(lightCss('.b { background: #7c4dff; color: #fff }'), /background:#7c4dff;color:#fff/);
  assert.match(lightCss('.b { background: #7c4dff } .b small { color: #fff }'), /small \{color:#fff/);
  assert.ok(colour(lightCss('.s { background: var(--accent-soft); color: #fff }'), ';color').L < 0.35);
});

test('data: URLs and media queries survive', () => {
  const css = lightCss('@media (max-width: 700px) { .x { background: url("data:image/svg+xml;utf8,<svg/>") no-repeat; } }');
  assert.match(css, /@media \(max-width: 700px\) \{ \.x \{background:url\("data:image\/svg\+xml;utf8,<svg\/>"\) no-repeat\}/);
});

test('pages follow the cookie; dark stays byte for byte as written', async () => {
  const dark = await (await get('/', 'theme=dark')).text();
  assert.ok(!dark.includes('light.css') && dark.includes('/theme.js'));
  const res = await get('/'); // light is the default
  const light = await res.text();
  assert.match(light, /<html data-theme="light"/);
  assert.match(light, /home\.css\?theme=light/);
  assert.match(res.headers.get('vary') ?? '', /Cookie/);
  const page = await (await get('/linkedin/queue.html', 'a=1; theme=dark')).text();
  assert.ok(!page.includes('data-theme="light"'));
  assert.notEqual(await (await get('/home.css?theme=light')).text(), await (await get('/home.css')).text());
});

test('the landing and legal pages keep their own look; odd paths are not served', async () => {
  assert.ok(!(await (await get('/terms.html', 'theme=light')).text()).includes('light.css'));
  assert.equal((await get('/..%2fpackage.css?theme=light')).status, 404);
});

/* Light / dark switch, on every dashboard page. The server sends the light version when the "theme" cookie says so (src/theme.ts). */
(() => {
  const root = document.documentElement;
  const isLight = () => root.dataset.theme === 'light';
  const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';
  const MOON = '<path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a7 7 0 0 0 10.7 10.7z"/>';

  function paint() {
    btn.innerHTML = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${isLight() ? MOON : SUN}</svg>`;
    btn.title = `Switch to ${isLight() ? 'dark' : 'light'} theme`;
    btn.setAttribute('aria-label', btn.title);
  }

  /** Swaps only the styles, so an unfinished post or form on the page is kept. */
  async function apply(to) {
    document.cookie = `theme=${to}; path=/; max-age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
    const res = await fetch(location.pathname + location.search, { headers: { Accept: 'text/html' }, cache: 'no-store' });
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const pick = (d) => [...d.querySelectorAll('style, link[rel="stylesheet"][href^="/"]')];
    const fresh = pick(doc).map((n) => document.importNode(n, true));
    if (!res.ok || !fresh.length) return location.reload();
    const old = pick(document);
    const loaded = fresh.filter((n) => n.tagName === 'LINK').map((n) => new Promise((done) => { n.onload = n.onerror = done; }));
    document.head.append(...fresh);
    await Promise.all(loaded);
    old.forEach((n) => n.remove());
    if (to === 'light') root.dataset.theme = 'light'; else delete root.dataset.theme;
    const colour = doc.querySelector('meta[name="theme-color"]')?.content;
    if (colour) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', colour);
    paint();
  }

  let busy = false;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'theme-btn';
  btn.onclick = async () => {
    if (busy) return;
    busy = true;
    try { await apply(isLight() ? 'dark' : 'light'); } catch { location.reload(); } finally { busy = false; }
  };
  // The headers of the DM and WhatsApp apps are drawn again on every view, so the button is put back each time.
  const SPOTS = ['.top-acts', '#topbar .tools', '#head .head-right', 'header.row .right'];
  function place() {
    const spot = SPOTS.map((s) => document.querySelector(s)).find(Boolean);
    if (!spot || spot.contains(btn)) return;
    const size = spot.classList.contains('tools') ? 48 : 38;
    btn.style.cssText = `width:${size}px;height:${size}px;flex:none;display:grid;place-items:center;padding:0;border-radius:${size > 40 ? 14 : 10}px;border:1px solid var(--line-2, var(--line2));background:transparent;color:var(--muted);cursor:pointer`;
    spot.prepend(btn);
  }
  place();
  for (const el of document.querySelectorAll('#topbar, #head')) new MutationObserver(place).observe(el, { childList: true });
  paint();
})();

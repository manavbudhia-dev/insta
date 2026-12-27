/* WhatsApp Automation dashboard: overview, inbox, auto-reply rules, AI, template broadcasts, templates, activity and settings. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString();
  const when = (ms) => (ms ? new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  const time = (ms) => (ms ? new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
  const ago = (ms) => {
    if (!ms) return '';
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return new Date(ms).toLocaleDateString([], { day: 'numeric', month: 'short' });
  };
  const short = (ms) => {
    if (!ms) return '';
    const d = new Date(ms);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return time(ms);
    const y = new Date(today); y.setDate(y.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  };
  const dayLabel = (ms) => {
    const d = new Date(ms);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return 'Today';
    const y = new Date(today); y.setDate(y.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  };
  const pct = (a, b) => (b ? Math.round(((a - b) / b) * 100) : a ? 100 : 0);
  const main = $('#main');

  // ---------------- icons (lucide-style line icons) ----------------
  const P = {
    home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
    sparkles: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3z"/>',
    megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
    layers: '<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
    chart: '<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    chev: '<path d="m6 9 6 6 6-6"/>',
    right: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    checks: '<path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    filter: '<path d="M22 3H2l8 9.46V19l4 2v-8.54z"/>',
    more: '<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>',
    dots: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    send: '<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    msg: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    bot: '<rect x="3" y="11" width="18" height="10" rx="2"/><circle cx="12" cy="5" r="2"/><path d="M12 7v4"/><path d="M8 16h.01"/><path d="M16 16h.01"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    cal: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    pulse: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    flow: '<rect x="3" y="3" width="8" height="8" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect x="13" y="13" width="8" height="8" rx="2"/>',
    cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z"/>',
    play: '<path d="m6 3 14 9-14 9z"/>',
    pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
    target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    hand: '<path d="M18 11V6a2 2 0 0 0-4 0v5"/><path d="M14 10V4a2 2 0 0 0-4 0v6"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
  };
  const ic = (n, cls = '') => `<svg class="i${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true">${P[n] || ''}</svg>`;
  const WA_LOGO = '<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="#fff" d="M16 3.2A12.8 12.8 0 0 0 5.03 22.6L3.2 28.8l6.37-1.67A12.8 12.8 0 1 0 16 3.2Zm0 23.36a10.5 10.5 0 0 1-5.36-1.47l-.38-.23-3.78.99 1-3.68-.25-.38A10.56 10.56 0 1 1 16 26.56Zm5.8-7.9c-.32-.16-1.88-.93-2.17-1.03-.29-.11-.5-.16-.71.16-.21.32-.82 1.03-1 1.24-.19.21-.37.24-.69.08a8.66 8.66 0 0 1-4.32-3.78c-.33-.56.33-.52.94-1.74.1-.21.05-.4-.03-.56-.08-.16-.71-1.71-.97-2.34-.26-.62-.52-.53-.71-.54h-.61a1.17 1.17 0 0 0-.85.4 3.57 3.57 0 0 0-1.11 2.65 6.2 6.2 0 0 0 1.3 3.3 14.2 14.2 0 0 0 5.43 4.8c2.02.87 2.81.95 3.82.8.62-.09 1.88-.77 2.15-1.51.27-.74.27-1.38.19-1.51-.08-.14-.29-.22-.61-.38Z"/></svg>';
  $$('i[data-i]').forEach((el) => (el.outerHTML = ic(el.dataset.i)));

  const COLORS = [['#22c55e', '#15803d'], ['#8b5cf6', '#6d28d9'], ['#f59e0b', '#b45309'], ['#38bdf8', '#0369a1'], ['#f43f5e', '#be123c'], ['#14b8a6', '#0f766e'], ['#ec4899', '#be185d']];
  const initials = (name, waId) => {
    const n = String(name || '').trim();
    if (!n) return '#';
    const parts = n.split(/\s+/).filter(Boolean);
    return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || String(waId || '#').slice(-2);
  };
  const avatar = (name, waId, size = 42) => {
    const k = [...String(waId || name || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length;
    const [a, b] = COLORS[k];
    return `<span class="avatar" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px;background:linear-gradient(135deg,${a},${b})">${esc(initials(name, waId))}</span>`;
  };
  const kpi = (tile, icon, label, value, extra = '', spark = '') => `<div class="kpi"><div class="kt"><span class="tile ${tile}">${ic(icon)}</span><span class="lbl">${esc(label)}</span></div>
      <div class="row2"><div><b>${value}</b>${extra ? `<div class="delta-wrap">${extra}</div>` : ''}</div>${spark}</div></div>`;
  const delta = (cur, prev, label = 'vs previous period', invert = false) => {
    if (cur == null) return '';
    const d = pct(cur, prev);
    const good = invert ? d <= 0 : d >= 0;
    if (!prev && !cur) return `<span class="delta">— ${esc(label)}</span>`;
    return `<span class="delta ${d === 0 ? '' : good ? 'up' : 'down'}">${d > 0 ? '↑' : d < 0 ? '↓' : ''} ${Math.abs(d)}% <span class="muted">${esc(label)}</span></span>`;
  };

  // ---------------- small charts ----------------
  function spark(values, color) {
    const v = values.length ? values : [0];
    const max = Math.max(1, ...v);
    const w = 96, h = 34;
    const pts = v.map((y, i) => [v.length === 1 ? w : (i / (v.length - 1)) * w, h - 3 - (y / max) * (h - 8)]);
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
    const id = 'sg' + Math.random().toString(36).slice(2, 8);
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".35"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      <path d="${line} L${w} ${h} L0 ${h} Z" fill="url(#${id})"/><path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  const dayName = (ms, n) => new Date(ms + 330 * 60_000).toLocaleDateString([], n > 10 ? { day: 'numeric', month: 'short', timeZone: 'UTC' } : { weekday: 'short', timeZone: 'UTC' });
  function areaChart(series, keys) {
    const W = 700, H = 240, L = 34, R = 10, T = 12, B = 28;
    const max = Math.max(4, ...series.flatMap((d) => keys.map((k) => d[k.key])));
    const nice = Math.ceil(max / 4) * 4;
    const x = (i) => L + (series.length === 1 ? (W - L - R) / 2 : (i / (series.length - 1)) * (W - L - R));
    const y = (v) => T + (1 - v / nice) * (H - T - B);
    const grid = [0, 1, 2, 3, 4].map((g) => { const v = (nice / 4) * g; return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(129,140,248,.12)" stroke-dasharray="3 4"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${num(v)}</text>`; }).join('');
    const step = Math.ceil(series.length / 8);
    const labels = series.map((d, i) => (i % step === 0 || i === series.length - 1 ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(dayName(d.day, series.length))}</text>` : '')).join('');
    const paths = keys.map((k, n) => {
      const pts = series.map((d, i) => [x(i), y(d[k.key])]);
      const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
      const id = `ag${n}${Math.random().toString(36).slice(2, 6)}`;
      return `<defs><linearGradient id="${id}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${k.color}" stop-opacity=".32"/><stop offset="1" stop-color="${k.color}" stop-opacity="0"/></linearGradient></defs>
        <path d="${line} L${x(series.length - 1)} ${y(0)} L${x(0)} ${y(0)} Z" fill="url(#${id})"/>
        <path d="${line}" fill="none" stroke="${k.color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
        ${pts.map((p, i) => `<circle cx="${p[0]}" cy="${p[1]}" r="3" fill="#0b0e2a" stroke="${k.color}" stroke-width="2"><title>${esc(dayName(series[i].day, series.length))}: ${num(series[i][k.key])} ${esc(k.label.toLowerCase())}</title></circle>`).join('')}`;
    }).join('');
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(keys.map((k) => k.label).join(' and '))} per day">${grid}${labels}${paths}</svg>`;
  }
  function barChart(series, keys) {
    const W = 700, H = 220, L = 34, R = 10, T = 12, B = 28;
    const max = Math.max(4, ...series.map((d) => keys.reduce((a, k) => a + d[k.key], 0)));
    const nice = Math.ceil(max / 4) * 4;
    const slot = (W - L - R) / series.length;
    const bw = Math.min(28, slot * 0.55);
    const y = (v) => T + (1 - v / nice) * (H - T - B);
    const grid = [0, 1, 2, 3, 4].map((g) => { const v = (nice / 4) * g; return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(129,140,248,.12)" stroke-dasharray="3 4"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${num(v)}</text>`; }).join('');
    const step = Math.ceil(series.length / 10);
    const bars = series.map((d, i) => {
      const cx = L + slot * i + slot / 2;
      let base = 0;
      const rects = keys.map((k) => {
        const v = d[k.key];
        if (!v) return '';
        const r = `<rect x="${cx - bw / 2}" y="${y(base + v)}" width="${bw}" height="${y(base) - y(base + v)}" rx="4" fill="${k.color}"><title>${esc(dayName(d.day, series.length))}: ${num(v)} ${esc(k.label.toLowerCase())}</title></rect>`;
        base += v;
        return r;
      }).join('');
      return rects + (i % step === 0 ? `<text x="${cx}" y="${H - 8}" text-anchor="middle">${esc(dayName(d.day, series.length))}</text>` : '');
    }).join('');
    return `<svg class="bars" viewBox="0 0 ${W} ${H}" role="img" aria-label="Messages per day">${grid}${bars}</svg>`;
  }
  function ring(value, color = '#25d366') {
    const v = value == null ? 0 : Math.max(0, Math.min(100, value));
    const r = 46, c = 2 * Math.PI * r;
    return `<svg class="ring" viewBox="0 0 112 112" aria-hidden="true"><circle cx="56" cy="56" r="${r}" fill="none" stroke="rgba(255,255,255,.07)" stroke-width="10"/>
      <circle cx="56" cy="56" r="${r}" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${(c * v) / 100} ${c}" transform="rotate(-90 56 56)"/>
      <text x="56" y="56" text-anchor="middle" fill="#f3f4ff" font-size="20" font-weight="800" font-family="Plus Jakarta Sans, Inter, sans-serif">${value == null ? '—' : Math.round(v) + '%'}</text>
      <text x="56" y="74" text-anchor="middle" fill="#9ea2cc" font-size="10.5" font-family="Inter, sans-serif">success</text></svg>`;
  }

  // ---------------- plumbing ----------------
  let toastTimer;
  function toast(msg, bad = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (bad ? ' bad' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 4000);
  }
  async function api(path, opts = {}) {
    const r = await fetch('/whatsapp/api' + path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) {
      location.assign('/?next=' + encodeURIComponent('/whatsapp/' + location.hash));
      throw new Error('Not signed in');
    }
    if (!r.ok) throw new Error(j.error || `Something went wrong (${r.status})`);
    return j;
  }
  const run = (fn) => (...a) => Promise.resolve().then(() => fn(...a)).catch((e) => toast(e.message, true));
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Copy failed: select and copy it by hand', true); }
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-copy]');
    if (b) copy(b.dataset.copy);
  });

  function modal(html, onReady) {
    const back = document.createElement('div');
    back.className = 'wa modal-back';
    back.innerHTML = `<div class="panel modal" role="dialog" aria-modal="true">${html}</div>`;
    document.body.appendChild(back);
    const close = () => back.remove();
    back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
    back.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    $$('[data-close]', back).forEach((b) => (b.onclick = close));
    onReady?.(back, close);
    ($('input, textarea, select', back) || $('button', back))?.focus();
    return close;
  }

  // Dropdown menus: <div class="menu-wrap"><button data-menu>…</button><div class="menu" hidden>…</div></div>
  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-menu]');
    $$('.menu').forEach((m) => { if (!t || m !== t.nextElementSibling) m.hidden = true; });
    if (t) { const m = t.nextElementSibling; m.hidden = !m.hidden; e.stopPropagation(); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $$('.menu').forEach((m) => (m.hidden = true)); });

  // ---------------- shell: header, status, account ----------------
  let status = null;
  let me = null;
  fetch('/api/session').then((r) => r.json()).then((s) => { me = s?.user || null; renderConn(); }).catch(() => {});
  const isTest = (phone) => /^\+?1[\s-]?555/.test(String(phone || ''));
  const numLabel = () => (isTest(status?.display?.phone) ? 'Test Number' : status?.display?.name || 'Business number');

  function head(title, sub, actions = '') {
    $('#head').innerHTML = `<div><h1>${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div>
      <div class="head-right">${actions}<span id="conn-slot" class="head-right"></span></div>`;
    renderConn();
  }
  function renderConn() {
    const slot = $('#conn-slot');
    if (slot && status) {
      const st = !status.configured ? ['warn', 'Not connected'] : !status.automation ? ['warn', 'Paused'] : ['', 'Active'];
      const av = me?.picture
        ? `<img class="avatar-img" src="${esc(me.picture)}" alt="${esc(me.name || me.email || 'You')}" referrerpolicy="no-referrer">`
        : `<span class="avatar-img">${esc(initials(me?.name || me?.email || 'Y'))}</span>`;
      slot.innerHTML = `<div class="menu-wrap"><button type="button" class="status-pill ${st[0]}" data-menu aria-haspopup="true"><span class="d"></span>${esc(st[1])}${status.display?.phone ? `<span class="sep-dot">·</span><span class="num">${esc(status.display.phone)}</span>` : ''}${ic('chev')}</button>
          <div class="menu" hidden>
            ${status.configured ? `<button type="button" data-act="toggle-auto">${ic(status.automation ? 'pause' : 'play')}${status.automation ? 'Pause automation' : 'Resume automation'}</button><button type="button" data-act="test-conn">${ic('pulse')}Test connection</button>` : ''}
            <a href="#settings">${ic('settings')}Settings</a></div></div>
        <a class="icon-btn" href="#activity" title="${status.failed24h ? `${status.failed24h} failed in 24 hours` : 'Activity'}" aria-label="Activity">${ic('bell')}${status.failed24h ? '<span class="ping"></span>' : ''}</a>
        ${av}`;
    }
    if (!status) return;
    const b = $('#badge');
    b.hidden = !status.awaiting;
    b.textContent = status.awaiting;
    $('#acct').innerHTML = `<span class="lbl">Connected account</span>
      <div class="who"><span class="ic">${ic('phone')}</span><span class="tx"><b>${esc(status.configured ? numLabel() : 'Not connected')}</b><span>${esc(status.display?.phone || 'Add your number in Settings')}</span></span></div>
      <div class="foot">${status.configured ? (status.automation ? '<span class="tag ok"><span class="d"></span>Active</span>' : '<span class="tag warn"><span class="d"></span>Paused</span>') : '<span class="tag warn"><span class="d"></span>Setup needed</span>'}
        <div class="menu-wrap"><button type="button" class="icon-btn sm" data-menu aria-label="Account options">${ic('dots')}</button><div class="menu up" hidden>
          ${status.configured ? `<button type="button" data-act="toggle-auto">${ic(status.automation ? 'pause' : 'play')}${status.automation ? 'Pause automation' : 'Resume automation'}</button><button type="button" data-act="test-conn">${ic('pulse')}Test connection</button>` : ''}
          <a href="#settings">${ic('settings')}Settings</a></div></div></div>`;
  }
  document.addEventListener('click', run(async (e) => {
    const a = e.target.closest('[data-act]');
    if (!a) return;
    if (a.dataset.act === 'toggle-auto') {
      await api('/settings', { method: 'PUT', body: { automation: !status.automation } });
      toast(status.automation ? 'Automation paused' : 'Automation resumed');
      await loadStatus();
      if (tab() === 'overview' || tab() === 'settings') route();
    } else if (a.dataset.act === 'test-conn') {
      const r = await api('/settings/test', { method: 'POST' });
      toast(`Connected: ${r.info.display_phone_number || ''} ${r.info.verified_name || ''}`);
      loadStatus();
    }
  }));
  async function loadStatus() {
    status = await api('/status');
    renderConn();
    return status;
  }

  // ---------------- overview ----------------
  let ovDays = 7;
  function usageCard(u) {
    if (!u) return '';
    const p = u.service.percent;
    const color = p >= 90 ? 'linear-gradient(90deg,#f43f5e,#be123c)' : p >= 70 ? 'linear-gradient(90deg,#f59e0b,#d97706)' : '';
    const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const cat = (k, label, tile) => { const c = u.byCategory[k]; return `<div class="hr"><span class="tile sm ${tile}">${ic(k === 'marketing' ? 'megaphone' : k === 'service' ? 'msg' : k === 'utility' ? 'file' : 'key')}</span><span class="txt"><b>${num(c.delivered + c.sent)}</b><span>${label}${u.billable[k] ? ` · ${inr(u.cost[k])}` : ''}</span></span></div>`; };
    return `<div class="panel"><div class="panel-head"><div><h2>Free messages this month</h2><p class="sub">${esc(u.month)}${u.testNumber ? ' · test number, nothing billed' : ''}</p></div>
        <span class="tile g">${ic('msg')}</span></div>
      <div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap"><b style="font:800 30px/1 'Plus Jakarta Sans',var(--font)">${num(u.service.used)}</b><span class="muted">/ ${num(u.free)} used</span></div>
      <div class="meter" style="margin:12px 0 6px" role="progressbar" aria-valuenow="${p}" aria-valuemin="0" aria-valuemax="100" aria-label="Free service messages used"><div style="width:${Math.max(p, 1)}%;${color ? `background:${color}` : ''}"></div></div>
      <p class="hint" style="margin:0 0 14px"><b style="color:var(--text)">${num(u.service.remaining)} left</b>${u.service.used ? ` · on pace for ~${num(u.service.projected)}` : ''}. Replies inside the 24-hour window are free up to ${num(u.free)}; customer messages are always free.</p>
      <div class="health">${cat('service', 'Service replies', 'g')}${cat('utility', 'Utility templates', 'b')}${cat('marketing', 'Marketing templates', 'a')}</div>
      <p class="hint" style="margin:14px 0 0">Estimated cost: <b style="color:var(--text)">${inr(u.totalCost)}</b> + GST · marketing ${inr(u.rates.marketing)}, utility ${inr(u.rates.utility)} per message.</p></div>`;
  }

  async function overview() {
    head('Overview', 'Monitor your WhatsApp automations and performance.', `<select class="sm" id="ov-days" aria-label="Period"><option value="7">Last 7 days</option><option value="14">Last 14 days</option><option value="30">Last 30 days</option></select>
      <button class="btn wa-btn" type="button" id="ov-create">${ic('plus')}Create automation</button>`);
    $('#ov-days').value = String(ovDays);
    $('#ov-days').onchange = (e) => { ovDays = Number(e.target.value); overview(); };
    $('#ov-create').onclick = () => ruleForm();
    const [s, u, st, contacts] = await Promise.all([loadStatus(), api('/usage').catch(() => null), api(`/stats?days=${ovDays}`), api('/contacts').catch(() => [])]);
    const sum = (k) => st.series.reduce((a, d) => a + d[k], 0);
    const half = (k) => { const n = st.series.length, h = Math.floor(n / 2); const a = st.series.slice(0, h).reduce((x, d) => x + d[k], 0), b = st.series.slice(n - h).reduce((x, d) => x + d[k], 0); return [b, a]; };
    const [inNow, inPrev] = half('incoming');
    const [ctNow, ctPrev] = half('contacts');
    const setup = !s.configured
      ? `<div class="panel"><div class="card-head"><span class="tile g">${ic('link')}</span><h2>Connect your WhatsApp number</h2></div>
          <p class="hint">Uses Meta's official WhatsApp Cloud API, so there's no risk of the number getting banned for automation.</p>
          <ol class="steps" style="margin-top:12px">
            <li>In your Meta app, add the <b>WhatsApp</b> product and a phone number.</li>
            <li>Create a <b>System User</b> in Business Settings with <b>whatsapp_business_messaging</b> and <b>whatsapp_business_management</b>, and generate a permanent token.</li>
            <li>Paste the phone number ID, WhatsApp Business Account ID and token in <b>Settings</b>.</li>
            <li>Set the webhook URL and verify token shown in Settings, and subscribe to <b>messages</b>.</li>
          </ol>
          <div class="acts" style="margin-top:14px"><a class="btn wa-btn" href="#settings">Open settings</a></div></div>`
      : '';
    const hookOk = s.lastWebhookAt && Date.now() - s.lastWebhookAt < 7 * 86400_000;
    const recent = contacts.slice(0, 5);
    main.innerHTML = `<div class="stack">
      ${setup}
      <div class="strip">
        <div><span class="tile g">${ic('check')}</span><span class="tx"><b>${s.configured ? 'WhatsApp connected' : 'Not connected'}</b><span>${s.configured ? (s.automation ? 'Automation is running' : 'Automation paused') : 'Finish setup in Settings'}</span></span></div>
        <div><span class="tile b">${ic('phone')}</span><span class="tx"><b>${esc(s.display?.phone || '—')}</b><span>${esc(s.configured ? numLabel() : 'No number yet')}${s.display?.quality ? ` · quality ${esc(s.display.quality.toLowerCase())}` : ''}</span></span></div>
        <div><span class="tile ${hookOk ? 'p' : 'a'}">${ic('pulse')}</span><span class="tx"><b>${hookOk ? 'Webhook healthy' : s.lastWebhookAt ? 'Webhook quiet' : 'No webhook yet'}</b><span>${s.lastWebhookAt ? `Last event ${esc(ago(s.lastWebhookAt))}` : 'Waiting for the first message'}</span></span></div>
        <div><span class="tile a">${ic('refresh')}</span><span class="tx"><b>Last synced</b><span>${esc(time(Date.now()))} · ${num(s.pending)} in queue</span></span></div>
      </div>
      <div class="kpis">
        ${kpi('g', 'msg', 'Messages received', num(sum('incoming')), delta(inNow, inPrev, 'vs first half'), spark(st.series.map((d) => d.incoming), '#25d366'))}
        ${kpi('p', 'bot', 'Auto-replies sent', num(sum('automated')), delta(st.rules.autoSentPeriod, st.rules.autoSentPrevious), spark(st.series.map((d) => d.automated), '#8b5cf6'))}
        ${kpi('a', 'clock', 'Awaiting reply', num(s.awaiting), `<span class="delta">${s.awaiting ? 'in the last 24 hours' : 'all caught up'}</span>`, spark(st.series.map((d) => d.incoming - Math.min(d.incoming, d.sent)), '#f59e0b'))}
        ${kpi('b', 'users', 'Contacts', num(s.contacts), delta(ctNow, ctPrev, 'new vs first half'), spark(st.series.map((d) => d.contacts), '#38bdf8'))}
      </div>
      <div class="grid-main">
        <div class="panel"><div class="panel-head"><div><h2>Message activity</h2><p class="sub">Incoming messages vs automated replies</p></div>
          <div class="legend"><span><i style="background:#25d366"></i>Incoming</span><span><i style="background:#8b5cf6"></i>Automated</span></div></div>
          ${areaChart(st.series, [{ key: 'incoming', label: 'Incoming', color: '#25d366' }, { key: 'automated', label: 'Automated', color: '#8b5cf6' }])}</div>
        <div class="panel"><div class="panel-head"><h2>Automation health</h2><a class="link" href="#rules">Manage ${ic('right')}</a></div>
          <div style="display:flex;gap:18px;align-items:center;margin-bottom:16px">${ring(st.rules.successRate)}
            <div class="health" style="flex:1">
              <div class="hr"><span class="tile sm g">${ic('zap')}</span><span class="txt"><b>${num(s.rulesOn)} rule${s.rulesOn === 1 ? '' : 's'} active</b><span>${num(st.rules.triggeredToday)} triggered today</span></span></div>
              <div class="hr"><span class="tile sm ${hookOk ? 'p' : 'a'}">${ic('link')}</span><span class="txt"><b>Webhook</b><span>${hookOk ? 'Receiving events' : 'No recent events'}</span></span></div>
            </div></div>
          <div class="hr" style="display:flex;align-items:center;gap:12px;padding:12px;border-radius:12px;border:1px solid ${s.failed24h ? 'rgba(244,63,94,.3)' : 'var(--card-line)'};background:${s.failed24h ? 'rgba(244,63,94,.06)' : 'rgba(255,255,255,.015)'}">
            <span class="tile sm ${s.failed24h ? 'r' : 'g'}">${ic(s.failed24h ? 'alert' : 'shield')}</span><span class="txt" style="flex:1"><b style="display:block;font-size:13.5px">${s.failed24h ? `${num(s.failed24h)} delivery failure${s.failed24h === 1 ? '' : 's'}` : 'No delivery failures'}</b><span class="muted small">In the last 24 hours</span></span>
            ${s.failed24h ? `<a class="link" href="#activity">Review errors ${ic('right')}</a>` : ''}</div>
          <label class="inline" style="margin-top:14px"><span class="switch"><input type="checkbox" id="toggle-auto" ${s.automation ? 'checked' : ''} ${s.configured ? '' : 'disabled'}><span></span></span>Automatic replies ${s.automation ? 'on' : 'paused'}</label>
        </div>
      </div>
      <div class="grid-3">
        <div class="panel"><div class="panel-head"><h2>Recent conversations</h2><a class="link" href="#inbox">View all ${ic('right')}</a></div>
          ${recent.length ? recent.map((c) => `<a class="conv" href="#inbox/${esc(c.wa_id)}">${avatar(c.name, c.wa_id, 38)}<span class="txt"><b>${esc(c.name || '+' + c.wa_id)}</b><span>${c.last_direction === 'out' ? 'You: ' : ''}${esc(c.last_text || '')}</span></span>
              <span class="r"><small>${esc(short(c.last_at))}</small>${c.awaiting ? '<span class="tag warn">Awaiting</span>' : '<span class="tag ok">Replied</span>'}</span></a>`).join('')
            : '<div class="empty">No conversations yet</div>'}</div>
        <div class="panel"><div class="panel-head"><h2>Quick actions</h2></div><div class="qa">
          <a href="#rules"><span class="tile g">${ic('zap')}</span><span class="tx"><b style="display:block">Auto-replies</b><span>Welcome and keyword replies</span></span></a>
          <a href="#broadcasts"><span class="tile p">${ic('megaphone')}</span><span class="tx"><b style="display:block">Broadcast</b><span>${s.nextBroadcast ? `Next: ${esc(s.nextBroadcast.name)}` : 'Send a template to a list'}</span></span></a>
          <a href="#templates"><span class="tile b">${ic('layers')}</span><span class="tx"><b style="display:block">Templates</b><span>Create and sync</span></span></a>
          <a href="#ai"><span class="tile a">${ic('sparkles')}</span><span class="tx"><b style="display:block">AI assistant</b><span>Answers what rules miss</span></span></a>
        </div></div>
        ${s.configured ? usageCard(u) : ''}
      </div></div>`;
    $('#toggle-auto').onchange = run(async (e) => {
      await api('/settings', { method: 'PUT', body: { automation: e.target.checked } });
      toast(e.target.checked ? 'Automation resumed' : 'Automation paused');
      overview();
    });
  }

  // ---------------- inbox ----------------
  let current = null;
  let threadTimer;
  let inboxFilter = 'all';
  let inboxSort = 'new';
  let contactsCache = [];
  async function inbox(waId) {
    clearInterval(threadTimer);
    if (waId) current = waId;
    head('Inbox', 'Chat with customers. Replying by hand pauses the bot for that chat.', `<button class="btn wa-btn" id="new-chat" type="button">${ic('plus')}New chat</button>`);
    $('#new-chat').onclick = () => newChat();
    main.innerHTML = `<div class="inbox">
      <div class="clist">
        <div class="acts" style="flex-wrap:nowrap"><div class="search grow">${ic('search')}<input type="search" id="q" placeholder="Search name or number" aria-label="Search contacts"><kbd>Ctrl K</kbd></div>
          <div class="menu-wrap"><button class="icon-btn" type="button" data-menu aria-label="Sort" title="Sort">${ic('filter')}</button><div class="menu" hidden>
            <button type="button" data-sort="new">${ic('clock')}Newest first</button><button type="button" data-sort="unread">${ic('msg')}Unread first</button><button type="button" data-sort="name">${ic('users')}By name</button></div></div></div>
        <div class="chips" id="chips"></div>
        <div class="items" id="items"><div class="skeleton"></div></div>
      </div>
      <div class="thread" id="thread"><div class="empty-state"><span class="tile g">${ic('msg')}</span><b style="color:var(--text)">Pick a conversation</b><span>Messages from your WhatsApp number show up here.</span></div></div>
    </div>`;
    let qTimer;
    $('#q').oninput = () => { clearTimeout(qTimer); qTimer = setTimeout(run(loadContacts), 250); };
    $$('[data-sort]').forEach((b) => (b.onclick = () => { inboxSort = b.dataset.sort; drawContacts(); }));
    await loadContacts();
    if (current) await openThread(current);
    threadTimer = setInterval(() => {
      if (document.visibilityState !== 'visible' || tab() !== 'inbox') return;
      run(loadContacts)();
      if (current) run(() => openThread(current, true))();
    }, 8000);
  }
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && $('#q')) { e.preventDefault(); $('#q').focus(); }
  });
  async function loadContacts() {
    const q = $('#q')?.value || '';
    contactsCache = await api('/contacts' + (q ? `?q=${encodeURIComponent(q)}` : ''));
    drawContacts();
  }
  function drawContacts() {
    const box = $('#items');
    if (!box) return;
    const all = contactsCache;
    const isAuto = (c) => c.last_direction === 'out' && ['auto', 'ai'].includes(c.last_source);
    const counts = { all: all.length, unread: all.filter((c) => c.unread > 0).length, auto: all.filter(isAuto).length, needs: all.filter((c) => c.awaiting).length };
    $('#chips').innerHTML = [['all', 'All'], ['unread', 'Unread'], ['auto', 'Auto-replied'], ['needs', 'Needs reply']]
      .map(([k, l]) => `<button type="button" class="chip${inboxFilter === k ? ' on' : ''}" data-f="${k}">${l}${k !== 'all' && counts[k] ? ` <span class="n">${counts[k]}</span>` : ''}</button>`).join('');
    $$('#chips [data-f]').forEach((b) => (b.onclick = () => { inboxFilter = b.dataset.f; drawContacts(); }));
    let list = all.filter((c) => inboxFilter === 'all' || (inboxFilter === 'unread' ? c.unread > 0 : inboxFilter === 'auto' ? isAuto(c) : c.awaiting));
    if (inboxSort === 'unread') list = [...list].sort((a, b) => (b.unread > 0) - (a.unread > 0) || b.last_at - a.last_at);
    if (inboxSort === 'name') list = [...list].sort((a, b) => String(a.name || a.wa_id).localeCompare(String(b.name || b.wa_id)));
    box.innerHTML = list.length
      ? list.map((c) => `<button type="button" class="citem${c.wa_id === current ? ' on' : ''}" data-wa="${esc(c.wa_id)}">
          ${avatar(c.name, c.wa_id)}
          <span class="txt"><b>${esc(c.name || '+' + c.wa_id)}</b><span>${c.last_direction === 'out' ? (isAuto(c) ? '🤖 ' : 'You: ') : ''}${esc(c.last_text || '')}</span></span>
          <span class="side-r"><small>${esc(short(c.last_at))}</small>${c.unread > 0 ? `<span class="cnt" title="Unread">${c.unread > 99 ? '99+' : c.unread}</span>` : c.paused ? `<span class="muted" title="Bot paused">${ic('pause')}</span>` : ''}</span></button>`).join('')
      : `<div class="empty">${all.length ? 'Nothing here.' : 'No conversations yet. When someone messages your WhatsApp number, they show up here.'}</div>`;
    $$('.citem', box).forEach((b) => (b.onclick = run(() => { current = b.dataset.wa; history.replaceState(null, '', `#inbox/${current}`); $$('.citem').forEach((x) => x.classList.toggle('on', x === b)); return openThread(current); })));
  }
  function bubble(m) {
    const out = m.direction === 'out';
    const tick = out ? ({ sent: `<span class="tk">${ic('check')}</span>`, delivered: `<span class="tk">${ic('checks')}</span>`, read: `<span class="tk read">${ic('checks')}</span>`, failed: '<span>✕ failed</span>' }[m.status] || `<span class="tk">${ic('clock')}</span>`) : '';
    const src = out && m.source && m.source !== 'manual' ? `<span class="src">${m.source === 'auto' ? 'Auto-reply' : m.source === 'ai' ? 'AI' : esc(m.source)} ·</span>` : '';
    return `<div class="bubble ${out ? 'out' : 'in'}">${esc(m.text || `[${m.type}]`)}<small>${src}<span>${esc(time(m.created_at))}</span>${tick}</small>${m.error ? `<small class="err">${esc(m.error)}</small>` : ''}</div>`;
  }
  let lastThread = null;
  async function openThread(waId, refresh = false) {
    const box = $('#thread');
    if (!box) return;
    const d = await api(`/contacts/${encodeURIComponent(waId)}/messages`);
    lastThread = d;
    const c = d.contact;
    const sig = JSON.stringify([waId, d.messages.length, d.queued.map((q) => q.status), d.messages.map((m) => m.status), c.window_open, c.paused]);
    if (refresh && box.dataset.sig === sig) return;
    const msgs = $('#msgs');
    const atBottom = !msgs || msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 40;
    const draft = $('#reply')?.value || '';
    box.dataset.sig = sig;
    let lastDay = '';
    const body = d.messages.map((m) => {
      const day = new Date(m.created_at).toDateString();
      const sep = day !== lastDay ? `<div class="day-sep">${esc(dayLabel(m.created_at))}</div>` : '';
      lastDay = day;
      return sep + bubble(m);
    }).join('');
    const queued = d.queued.map((q) => `<div class="bubble q">${esc(q.preview || q.kind)}<small>${esc(q.status === 'pending' || q.status === 'sending' ? 'sending…' : q.status)}</small>${q.error ? `<small class="err">${esc(q.error)}</small>` : ''}</div>`).join('');
    box.innerHTML = `<div class="thread-head">
        <div class="who">${avatar(c.name, c.wa_id)}<div style="min-width:0"><b>${esc(c.name || '+' + c.wa_id)}</b><span>+${esc(c.wa_id)}</span></div>
          ${c.window_open ? `<span class="tag ok">${ic('clock')}24h window open</span>` : `<span class="tag warn">${ic('clock')}Window closed · template only</span>`}${c.opted_out ? '<span class="tag bad">Opted out</span>' : ''}</div>
        <div class="acts"><label class="inline small" title="Stop automatic replies for this chat"><span class="switch"><input type="checkbox" id="pause" ${c.paused ? 'checked' : ''}><span></span></span>Bot paused</label>
          <div class="menu-wrap"><button class="icon-btn" type="button" data-menu aria-label="More">${ic('more')}</button><div class="menu" hidden>
            <button type="button" id="m-tpl">${ic('layers')}Send a template</button><button type="button" id="m-rule">${ic('zap')}Auto-reply from last message</button><button type="button" data-copy="+${esc(c.wa_id)}">${ic('copy')}Copy number</button></div></div></div>
      </div>
      <div class="msgs" id="msgs">${body || '<div class="empty">No messages yet</div>'}${queued}</div>
      <div class="composer">
        ${c.window_open
          ? `<div class="line"><div class="menu-wrap"><button class="round-btn" type="button" data-menu aria-label="More options">${ic('plus')}</button><div class="menu up" hidden style="left:0;right:auto">
                <button type="button" id="c-tpl">${ic('layers')}Send a template</button><button type="button" id="c-rule">${ic('zap')}Create auto-reply</button></div></div>
              <textarea id="reply" placeholder="Type a message…" maxlength="4096" aria-label="Reply" rows="1"></textarea><button class="send-btn" id="send" type="button" aria-label="Send">${ic('send')}</button></div>
             <div class="acts"><button class="btn small" id="send-tpl" type="button">${ic('layers')}Send a template</button><button class="btn small" id="mk-rule" type="button">${ic('zap')}Auto-reply</button><span class="hint grow" style="margin:0;text-align:right">Ctrl + Enter to send</span></div>`
          : `<div class="acts"><span class="hint grow" style="margin:0">It's been more than 24 hours since they wrote, so WhatsApp only allows an approved template.</span><button class="btn wa-btn" id="send-tpl" type="button">${ic('layers')}Send template</button></div>`}
      </div>`;
    if ($('#reply')) $('#reply').value = draft;
    const m2 = $('#msgs');
    if (atBottom || !refresh) m2.scrollTop = m2.scrollHeight;
    $('#pause').onchange = run(async (e) => { await api(`/contacts/${encodeURIComponent(waId)}`, { method: 'PUT', body: { paused: e.target.checked } }); toast(e.target.checked ? 'Bot paused for this chat' : 'Bot back on for this chat'); });
    const send = run(async () => {
      const text = $('#reply').value.trim();
      if (!text) return;
      $('#send').disabled = true;
      try { await api(`/contacts/${encodeURIComponent(waId)}/send`, { method: 'POST', body: { text } }); $('#reply').value = ''; } finally { $('#send').disabled = false; }
      await openThread(waId);
      setTimeout(run(() => openThread(waId, true)), 2500);
    });
    if ($('#send')) {
      $('#send').onclick = send;
      $('#reply').onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); };
    }
    const tplSend = () => templateSender(waId);
    const fromLast = () => {
      const lastIn = [...d.messages].reverse().find((m) => m.direction === 'in' && m.text);
      const kw = lastIn ? lastIn.text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter((w) => w.length > 2).slice(0, 3) : [];
      ruleForm(null, { name: lastIn ? `Reply to "${lastIn.text.slice(0, 30)}"` : '', keywords: kw });
    };
    $('#send-tpl').onclick = tplSend;
    $('#m-tpl').onclick = tplSend;
    $('#m-rule').onclick = fromLast;
    if ($('#c-tpl')) { $('#c-tpl').onclick = tplSend; $('#c-rule').onclick = fromLast; $('#mk-rule').onclick = fromLast; }
  }
  async function templateSender(waId, preselect) {
    const { templates } = await api('/templates');
    const ok = templates.filter((t) => t.status === 'APPROVED' && (!t.header_type || t.header_type === 'TEXT'));
    if (!ok.length) return toast('No approved templates. Sync them on the Templates tab first.', true);
    modal(`<h2>Send a template</h2><form class="f" id="tf">
      ${waId ? '' : '<label>Phone number (with country code)<input type="text" name="to" required placeholder="919876543210"></label>'}
      <label>Template<select name="t">${ok.map((t, i) => `<option value="${i}">${esc(t.name)} (${esc(t.language)})</option>`).join('')}</select></label>
      <div class="info" id="tbody"></div><div id="tparams" class="f"></div>
      <div class="acts"><button class="btn wa-btn" type="submit">${ic('send')}Send</button><button class="btn ghost" type="button" data-close>Cancel</button></div></form>`, (root, close) => {
      const f = $('#tf', root);
      const pre = preselect ? ok.findIndex((t) => t.name === preselect) : -1;
      if (pre >= 0) f.t.value = String(pre);
      const draw = () => {
        const t = ok[Number(f.t.value)];
        $('#tbody', root).textContent = t.body;
        $('#tparams', root).innerHTML = Array.from({ length: t.params }, (_, i) => `<label>Variable {{${i + 1}}}<input type="text" name="p${i}" required maxlength="1000"></label>`).join('');
      };
      f.t.onchange = draw;
      draw();
      f.onsubmit = run(async (e) => {
        e.preventDefault();
        const t = ok[Number(f.t.value)];
        const params = Array.from({ length: t.params }, (_, i) => f[`p${i}`].value.trim());
        const to = waId || f.to.value.trim();
        const r = await api(`/contacts/${encodeURIComponent(to)}/send`, { method: 'POST', body: { template: t.name, language: t.language, params } });
        close();
        toast('Template queued');
        current = r.wa_id;
        if (tab() === 'inbox') { history.replaceState(null, '', `#inbox/${current}`); inbox(current); }
      });
    });
  }
  const newChat = run(() => templateSender(null));

  // ---------------- rules ----------------
  let ruleQ = '';
  let ruleF = 'all';
  async function rules() {
    head('Auto-replies', 'Reply instantly with keyword and welcome rules.', `<button class="btn wa-btn" id="add-top" type="button">${ic('plus')}Add rule</button>`);
    $('#add-top').onclick = () => ruleForm();
    const [list, st] = await Promise.all([api('/rules'), api('/stats?days=7')]);
    const on = list.filter((r) => r.enabled).length;
    const r7 = st.rules;
    const ruleIcon = (r) => (r.trigger_type === 'welcome' ? ['g', 'hand'] : r.match_mode === 'any' ? ['a', 'msg'] : r.buttons.length ? ['b', 'layers'] : ['p', 'zap']);
    main.innerHTML = `<div class="stack">
      <div class="kpis">
        ${kpi('g', 'zap', 'Active rules', `${num(on)}<span class="muted" style="font-size:15px;font-weight:600"> / ${num(list.length)}</span>`, `<span class="delta">${list.length - on ? `${list.length - on} switched off` : 'all switched on'}</span>`)}
        ${kpi('p', 'target', 'Triggered today', num(r7.triggeredToday), delta(r7.triggeredToday, r7.triggeredYesterday, 'vs yesterday'))}
        ${kpi('b', 'send', 'Auto-replies sent', num(r7.autoSent), delta(r7.autoSentPeriod, r7.autoSentPrevious, '7 days vs previous'))}
        ${kpi('a', 'shield', 'Success rate', r7.successRate == null ? '—' : `${r7.successRate}%`, `<span class="delta">delivered without errors</span>`)}
      </div>
      <div class="panel"><div class="panel-head"><div><h2>Rules</h2><p class="sub">One reply per message: the welcome rule for a first message, otherwise the highest-priority match. STOP and START are handled for you.</p></div>
        <div class="acts"><div class="search">${ic('search')}<input type="search" id="rq" placeholder="Search rules" aria-label="Search rules" value="${esc(ruleQ)}"></div>
          <select class="sm" id="rf-filter" aria-label="Filter rules"><option value="all">All rules</option><option value="on">Enabled</option><option value="off">Disabled</option><option value="welcome">Welcome</option><option value="keyword">Keyword</option></select>
          <button class="btn wa-btn" id="add" type="button">${ic('plus')}Add rule</button></div></div>
      <div class="list" id="rlist"></div></div></div>`;
    $('#rf-filter').value = ruleF;
    const draw = () => {
      const q = ruleQ.trim().toLowerCase();
      const shown = list.filter((r) => (ruleF === 'all' || (ruleF === 'on' ? r.enabled : ruleF === 'off' ? !r.enabled : ruleF === 'welcome' ? r.trigger_type === 'welcome' : r.trigger_type !== 'welcome'))
        && (!q || [r.name, r.reply_text, ...r.keywords].join(' ').toLowerCase().includes(q)));
      $('#rlist').innerHTML = shown.length ? shown.map((r) => { const [t, i] = ruleIcon(r); return `<div class="row rule">
          <label class="switch" title="On / off"><input type="checkbox" data-toggle="${r.id}" ${r.enabled ? 'checked' : ''} aria-label="Enable ${esc(r.name)}"><span></span></label>
          <span class="tile ${t}">${ic(i)}</span>
          <div class="body"><b>${esc(r.name)}</b>
            <div style="margin-top:6px">${r.trigger_type === 'welcome' ? '<span class="tag ok">First message</span>' : r.match_mode === 'any' ? '<span class="tag warn">Any message</span>' : r.keywords.map((k) => `<span class="tag pu">${esc(r.match_mode === 'exact' ? `= ${k}` : k)}</span>`).join('')}
              ${r.buttons.map((b) => `<span class="tag bl">▢ ${esc(b)}</span>`).join('')}${r.cooldown_minutes ? `<span class="tag">${ic('clock')}${r.cooldown_minutes}m cooldown</span>` : ''}</div>
            <p title="${esc(r.reply_text)}">${esc(r.reply_text)}</p></div>
          <div class="meta"><b>${r.priority}</b><span>Priority</span></div>
          <div class="meta"><b>${num(r.hits)}</b><span>Sent</span></div>
          <div class="acts" style="flex-wrap:nowrap"><button class="icon-btn sm" data-edit="${r.id}" type="button" title="Edit" aria-label="Edit">${ic('edit')}</button><button class="icon-btn sm" data-dup="${r.id}" type="button" title="Duplicate" aria-label="Duplicate">${ic('copy')}</button><button class="icon-btn sm danger" data-del="${r.id}" type="button" title="Delete" aria-label="Delete">${ic('trash')}</button></div>
        </div>`; }).join('') : `<div class="empty">${list.length ? 'No rules match.' : 'No rules yet. Start with a welcome message and a few keyword replies (e.g. "price", "hours", "location").'}</div>`;
      $$('[data-toggle]').forEach((el) => (el.onchange = run(async () => { await api(`/rules/${el.dataset.toggle}`, { method: 'PUT', body: { enabled: el.checked } }); const r = list.find((x) => x.id === Number(el.dataset.toggle)); if (r) r.enabled = el.checked ? 1 : 0; toast(el.checked ? 'Rule on' : 'Rule off'); })));
      $$('[data-edit]').forEach((el) => (el.onclick = () => ruleForm(list.find((r) => r.id === Number(el.dataset.edit)))));
      $$('[data-dup]').forEach((el) => (el.onclick = run(async () => {
        const r = list.find((x) => x.id === Number(el.dataset.dup));
        await api('/rules', { method: 'POST', body: { name: `${r.name} (copy)`.slice(0, 80), trigger_type: r.trigger_type, match_mode: r.match_mode, keywords: r.keywords, reply_text: r.reply_text, buttons: r.buttons, cooldown_minutes: r.cooldown_minutes, priority: r.priority, enabled: false } });
        toast('Duplicated (switched off)');
        rules();
      })));
      $$('[data-del]').forEach((el) => (el.onclick = run(async () => {
        if (!confirm('Delete this rule?')) return;
        await api(`/rules/${el.dataset.del}`, { method: 'DELETE' });
        rules();
      })));
    };
    $('#rq').oninput = (e) => { ruleQ = e.target.value; draw(); };
    $('#rf-filter').onchange = (e) => { ruleF = e.target.value; draw(); };
    $('#add').onclick = () => ruleForm();
    draw();
  }
  function ruleForm(r, prefill = {}) {
    const v = r || { name: '', trigger_type: 'message', match_mode: 'contains', keywords: [], reply_text: '', buttons: [], cooldown_minutes: 0, priority: 0, enabled: 1, ...prefill };
    modal(`<div class="card-head"><span class="tile g">${ic('zap')}</span><h2 style="margin:0">${r ? 'Edit rule' : 'New auto-reply'}</h2></div><form class="f" id="rf" style="margin-top:14px">
      <label>Name<input type="text" name="name" required maxlength="80" value="${esc(v.name)}" placeholder="Price enquiry"></label>
      <div class="two"><label>When<select name="trigger_type"><option value="message">A message matches</option><option value="welcome">Someone writes for the first time</option></select></label>
        <label id="mode-l">Match<select name="match_mode"><option value="contains">Contains a keyword</option><option value="exact">Is exactly a keyword</option><option value="any">Any message (fallback)</option></select></label></div>
      <label id="kw-l"><span>Keywords <span class="muted small">(comma separated)</span></span><input type="text" name="keywords" value="${esc(v.keywords.join(', '))}" placeholder="price, cost, rate"></label>
      <label>Reply<textarea name="reply_text" required maxlength="4096" placeholder="Hi {{first_name}}! Our plans start at ₹999/month.">${esc(v.reply_text)}</textarea>
        <span class="hint">Use {{first_name}}, {{name}} or {{phone}}. *bold*, _italic_ work as in WhatsApp.</span></label>
      <label><span>Quick-reply buttons <span class="muted small">(optional, up to 3, max 20 characters each)</span></span>
        <div class="three">${[0, 1, 2].map((i) => `<input type="text" name="b${i}" maxlength="20" value="${esc(v.buttons[i] || '')}" placeholder="Button ${i + 1}">`).join('')}</div>
        <span class="hint">Tapping a button sends its title back as a message, so you can add a rule for each button title.</span></label>
      <div class="two"><label>Cooldown per person (minutes)<input type="number" name="cooldown_minutes" min="0" max="10080" value="${Number(v.cooldown_minutes)}"></label>
        <label>Priority<input type="number" name="priority" min="-100" max="100" value="${Number(v.priority)}"></label></div>
      <div class="acts"><button class="btn wa-btn" type="submit">Save</button><button class="btn ghost" type="button" data-close>Cancel</button></div></form>`, (root, close) => {
      const f = $('#rf', root);
      f.trigger_type.value = v.trigger_type;
      f.match_mode.value = v.match_mode;
      const sync = () => {
        const welcome = f.trigger_type.value === 'welcome';
        $('#mode-l', root).hidden = welcome;
        $('#kw-l', root).hidden = welcome || f.match_mode.value === 'any';
      };
      f.trigger_type.onchange = sync;
      f.match_mode.onchange = sync;
      sync();
      f.onsubmit = run(async (e) => {
        e.preventDefault();
        const body = {
          name: f.name.value, trigger_type: f.trigger_type.value, match_mode: f.match_mode.value,
          keywords: f.keywords.value.split(',').map((s) => s.trim()).filter(Boolean), reply_text: f.reply_text.value,
          buttons: [f.b0.value, f.b1.value, f.b2.value].map((s) => s.trim()).filter(Boolean),
          cooldown_minutes: Number(f.cooldown_minutes.value), priority: Number(f.priority.value), enabled: r ? !!r.enabled : true,
        };
        await api(r ? `/rules/${r.id}` : '/rules', { method: r ? 'PUT' : 'POST', body });
        close();
        toast('Saved');
        if (tab() === 'rules') rules(); else location.hash = '#rules';
      });
    });
  }

  // ---------------- phone preview ----------------
  function phone(t, params = []) {
    if (!t) return `<div class="phone"><div class="ph-top"><span class="av">${WA_LOGO}</span><span>Your business<small>Template preview</small></span></div><div class="ph-body"><div class="empty">Pick a template</div></div></div>`;
    const fill = (s) => esc(s).replace(/\{\{(\d+)\}\}/g, (m, n) => (params[n - 1] ? `<b>${esc(params[n - 1])}</b>` : `<span style="color:#53bdeb">{{${n}}}</span>`))
      .replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/_([^_\n]+)_/g, '<i>$1</i>');
    return `<div class="phone"><div class="ph-top"><span class="av">${WA_LOGO}</span><span>${esc(status?.display?.name || 'Your business')}<small>Business account</small></span></div>
      <div class="ph-body"><div class="ph-msg">${t.header_text ? `<div class="hd">${fill(t.header_text)}</div>` : t.header_type && t.header_type !== 'TEXT' ? `<div class="hd muted">[${esc(t.header_type.toLowerCase())}]</div>` : ''}${fill(t.body || '')}${t.footer ? `<div class="ft">${esc(t.footer)}</div>` : ''}<div class="tm">${esc(time(Date.now()))}</div></div>
      ${(t.buttons || []).map((b) => `<div class="ph-btn">${esc(b.text || b)}</div>`).join('')}</div></div>`;
  }

  // ---------------- broadcasts ----------------
  let bcFilter = 'all';
  async function broadcasts() {
    head('Broadcasts', 'Send approved templates to a list of customers.', `<button class="btn" id="refresh" type="button">${ic('refresh')}Refresh</button>`);
    $('#refresh').onclick = run(broadcasts);
    const [list, { templates }] = await Promise.all([api('/broadcasts'), api('/templates')]);
    const ok = templates.filter((t) => t.status === 'APPROVED' && (!t.header_type || t.header_type === 'TEXT'));
    const statusTag = (s) => `<span class="tag ${{ done: 'ok', running: 'bl', scheduled: 'pu', cancelled: 'bad' }[s] ?? ''}"><span class="d"></span>${esc({ done: 'Completed', running: 'Sending', scheduled: 'Scheduled', cancelled: 'Cancelled' }[s] || s)}</span>`;
    main.innerHTML = `<div class="stack">
      <div class="grid-main">
        <div class="panel"><div class="card-head"><span class="tile g">${ic('megaphone')}</span><div style="flex:1"><h2>Create broadcast</h2><p>People who replied STOP are skipped automatically.</p></div></div>
        ${ok.length ? `<form class="f" id="bf" style="margin-top:14px">
          <div class="two"><label>Broadcast name<input type="text" name="name" maxlength="80" placeholder="Diwali offer" required></label>
            <label>Template<select name="t">${ok.map((t, i) => `<option value="${i}">${esc(t.name)} (${esc(t.language)})</option>`).join('')}</select></label></div>
          <div class="info" id="bbody"></div>
          <label><span>Recipients <span class="muted small" id="fmt"></span></span>
            <div class="recips" id="recips"><input type="text" id="rin" placeholder="Type a number and press Enter, or paste a list" aria-label="Add recipient"></div>
            <span class="acts" style="justify-content:space-between"><span class="hint" id="bcheck" style="margin:0">Numbers need a country code.</span>
              <span class="acts"><label class="btn small" style="display:inline-flex;font-weight:600">${ic('upload')}Import CSV<input type="file" id="csv" accept=".csv,.txt,text/csv,text/plain" hidden></label><button class="btn small ghost" type="button" id="rclear">Clear</button></span></span></label>
          <div class="radios">
            <label class="radio-card"><input type="radio" name="when" value="now" checked><span class="tile sm g">${ic('send')}</span><span><b>Send now</b><span>Starts right away</span></span></label>
            <label class="radio-card"><input type="radio" name="when" value="later"><span class="tile sm p">${ic('cal')}</span><span><b>Schedule for later</b><span>Pick a date and time</span></span></label></div>
          <label id="at-l" hidden>Date and time<input type="datetime-local" name="at"></label>
          <div class="acts"><button class="btn wa-btn" type="submit">${ic('send')}Create broadcast</button></div></form>`
          : '<div class="empty">No approved templates yet. Create one on the Templates tab, wait for approval, then sync.</div>'}</div>
        <div class="panel"><div class="panel-head"><h2>Preview</h2><span class="tag ok">${ic('eye')}Live</span></div><div id="bprev">${phone(ok[0])}</div></div>
      </div>
      <div class="panel"><div class="panel-head"><div><h2>Broadcast history</h2><p class="sub">${num(list.length)} broadcast${list.length === 1 ? '' : 's'}</p></div>
        <select class="sm" id="bc-filter" aria-label="Filter by status"><option value="all">All statuses</option><option value="scheduled">Scheduled</option><option value="running">Sending</option><option value="done">Completed</option><option value="cancelled">Cancelled</option></select></div>
        <div id="bc-table"></div></div></div>`;
    $('#bc-filter').value = bcFilter;
    const drawTable = () => {
      const rows = list.filter((b) => bcFilter === 'all' || b.status === bcFilter);
      $('#bc-table').innerHTML = rows.length ? `<div class="tbl"><table><thead><tr><th>Broadcast</th><th>Status</th><th>Recipients</th><th>Delivered</th><th>Read</th><th>Failed</th><th>Scheduled / sent</th><th></th></tr></thead><tbody>
          ${rows.map((b) => `<tr><td><div class="nm"><span class="tile sm p">${ic('megaphone')}</span><span><b>${esc(b.name)}</b><span class="muted small">${esc(b.template)}</span></span></div></td><td>${statusTag(b.status)}</td>
            <td>${num(b.total)}${b.skipped ? `<div class="muted small">${num(b.skipped)} skipped</div>` : ''}</td><td>${num(b.delivered)}${b.sent ? `<div class="muted small">${Math.round((b.delivered / b.sent) * 100)}%</div>` : ''}</td><td>${num(b.read)}</td><td>${b.failed ? `<span style="color:#fb7185">${num(b.failed)}</span>` : '0'}</td>
            <td class="small">${esc(when(b.started_at || b.scheduled_at || b.created_at))}</td>
            <td><div class="acts" style="flex-wrap:nowrap;justify-content:flex-end"><button class="btn small" type="button" data-view="${b.id}">${ic('eye')}View</button>
              <div class="menu-wrap"><button class="icon-btn sm" type="button" data-menu aria-label="More">${ic('dots')}</button><div class="menu" hidden>
                ${b.status === 'scheduled' || b.status === 'running' ? `<button type="button" class="danger" data-cancel="${b.id}">${ic('x')}Cancel</button>` : `<button type="button" class="danger" data-bdel="${b.id}">${ic('trash')}Remove</button>`}</div></div></div></td></tr>`).join('')}
          </tbody></table></div>` : '<div class="empty">No broadcasts yet</div>';
      $$('[data-view]').forEach((b) => (b.onclick = () => {
        const x = list.find((y) => y.id === Number(b.dataset.view));
        const t = templates.find((y) => y.name === x.template);
        modal(`<div class="card-head"><span class="tile p">${ic('megaphone')}</span><h2 style="margin:0">${esc(x.name)}</h2>${statusTag(x.status)}</div>
          <div class="kpis" style="margin:16px 0">${[['Recipients', x.total], ['Sent', x.sent], ['Delivered', x.delivered], ['Read', x.read]].map(([l, v]) => `<div class="kpi"><span class="lbl">${l}</span><b>${num(v)}</b></div>`).join('')}</div>
          <p class="hint">Template <code>${esc(x.template)}</code> · ${num(x.failed)} failed · ${num(x.skipped)} skipped (opted out or invalid)<br>Created ${esc(when(x.created_at))}${x.scheduled_at ? ` · scheduled ${esc(when(x.scheduled_at))}` : ''}${x.finished_at ? ` · finished ${esc(when(x.finished_at))}` : ''}</p>
          ${t ? `<div style="margin-top:14px">${phone(t)}</div>` : ''}
          <div class="acts" style="margin-top:16px"><button class="btn ghost" type="button" data-close>Close</button></div>`);
      }));
      $$('[data-cancel]').forEach((b) => (b.onclick = run(async () => { if (!confirm('Cancel this broadcast? Messages already sent stay sent.')) return; await api(`/broadcasts/${b.dataset.cancel}/cancel`, { method: 'POST' }); broadcasts(); })));
      $$('[data-bdel]').forEach((b) => (b.onclick = run(async () => { await api(`/broadcasts/${b.dataset.bdel}`, { method: 'DELETE' }); broadcasts(); })));
    };
    $('#bc-filter').onchange = (e) => { bcFilter = e.target.value; drawTable(); };
    drawTable();
    const f = $('#bf');
    if (!f) return;
    const tpl = () => ok[Number(f.t.value)];
    let recips = [];
    const recipText = () => recips.join('\n');
    const drawRecips = () => {
      const shown = recips.slice(0, 40);
      $$('.rc', $('#recips')).forEach((x) => x.remove());
      $('#rin').insertAdjacentHTML('beforebegin', shown.map((r, i) => `<span class="rc">${esc(r)}<button type="button" data-rm="${i}" aria-label="Remove">×</button></span>`).join('') + (recips.length > 40 ? `<span class="rc">+${num(recips.length - 40)} more</span>` : ''));
      $$('[data-rm]').forEach((b) => (b.onclick = () => { recips.splice(Number(b.dataset.rm), 1); drawRecips(); check(); }));
    };
    const addLines = (text) => {
      const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const t = tpl();
      for (const l of lines) {
        if (!t.params && l.includes(',') && !/\d/.test(l.split(',')[1] || '')) { recips.push(l.split(',')[0].trim()); continue; }
        if (!t.params && /[,;]/.test(l)) l.split(/[,;]/).map((x) => x.trim()).filter(Boolean).forEach((x) => recips.push(x));
        else recips.push(l);
      }
      drawRecips();
      check();
    };
    const draw = () => {
      const t = tpl();
      $('#bbody').innerHTML = `${ic('info')}<span>${esc(t.body)}</span>`;
      $('#fmt').textContent = t.params ? `(one per line: number, ${Array.from({ length: t.params }, (_, i) => `{{${i + 1}}}`).join(', ')})` : '';
      $('#rin').placeholder = t.params ? `919876543210, ${Array.from({ length: t.params }, (_, i) => `value${i + 1}`).join(', ')} then Enter` : 'Type a number and press Enter, or paste a list';
      $('#bprev').innerHTML = phone(t);
    };
    let checkTimer;
    const check = () => {
      clearTimeout(checkTimer);
      checkTimer = setTimeout(run(async () => {
        if (!recips.length) return ($('#bcheck').textContent = 'Numbers need a country code.');
        const t = tpl();
        const r = await api('/broadcasts/preview', { method: 'POST', body: { template: t.name, language: t.language, recipients: recipText() } });
        $('#bcheck').textContent = `${num(r.valid)} valid recipient${r.valid === 1 ? '' : 's'}` + (r.invalidCount ? ` · ${num(r.invalidCount)} line${r.invalidCount === 1 ? '' : 's'} skipped (e.g. "${r.invalid[0]}")` : '');
      }), 400);
    };
    $('#recips').onclick = (e) => { if (e.target.id === 'recips') $('#rin').focus(); };
    $('#rin').onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); if (e.target.value.trim()) { addLines(e.target.value); e.target.value = ''; } }
      else if (e.key === 'Backspace' && !e.target.value && recips.length) { recips.pop(); drawRecips(); check(); }
    };
    $('#rin').onpaste = (e) => { const t = e.clipboardData?.getData('text') || ''; if (/\n/.test(t)) { e.preventDefault(); addLines(t); } };
    $('#rin').onblur = (e) => { if (e.target.value.trim()) { addLines(e.target.value); e.target.value = ''; } };
    $('#csv').onchange = run(async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length && !/\d{6,}/.test(lines[0])) lines.shift(); // header row
      addLines(lines.map((l) => l.split(',').map((x) => x.trim().replace(/^"|"$/g, '')).filter(Boolean).slice(0, 1 + tpl().params).join(', ')).join('\n'));
      toast(`Imported ${num(lines.length)} line${lines.length === 1 ? '' : 's'}`);
      e.target.value = '';
    });
    $('#rclear').onclick = () => { recips = []; drawRecips(); check(); };
    f.t.onchange = () => { draw(); check(); };
    $$('input[name=when]', f).forEach((r) => (r.onchange = () => ($('#at-l').hidden = f.when.value !== 'later')));
    draw();
    f.onsubmit = run(async (e) => {
      e.preventDefault();
      if ($('#rin').value.trim()) { addLines($('#rin').value); $('#rin').value = ''; }
      if (!recips.length) throw new Error('Add at least one recipient');
      const t = tpl();
      if (f.when.value === 'later' && !f.at.value) throw new Error('Pick a date and time');
      const body = { name: f.name.value, template: t.name, language: t.language, recipients: recipText(), scheduled_at: f.when.value === 'later' ? new Date(f.at.value).toISOString() : null };
      const r = await api('/broadcasts', { method: 'POST', body });
      toast(`Broadcast created for ${num(r.total)} recipient${r.total === 1 ? '' : 's'}${r.invalid ? ` (${r.invalid} skipped)` : ''}`);
      broadcasts();
    });
  }

  // ---------------- templates ----------------
  let tplQ = '';
  let tplStatus = 'all';
  let tplCat = 'all';
  let tplSel = null;
  async function templates() {
    head('Templates', 'Approved messages for starting chats, updates and offers.', `<button class="btn" id="demo" type="button">${ic('sparkles')}Demo templates</button><button class="btn wa-btn" id="tnew" type="button">${ic('plus')}Create template</button>`);
    const [{ templates: list, syncedAt }, demo] = await Promise.all([api('/templates'), api('/templates/demo').catch(() => [])]);
    const group = (s) => (s === 'APPROVED' ? 'approved' : s === 'REJECTED' || s === 'DISABLED' || s === 'PAUSED' ? 'rejected' : 'review');
    const count = (g) => list.filter((t) => group(t.status) === g).length;
    const stTag = (s) => { const g = group(s); return `<span class="tag ${g === 'approved' ? 'ok' : g === 'rejected' ? 'bad' : 'warn'}"><span class="d"></span>${g === 'approved' ? 'Approved' : g === 'rejected' ? esc(s.charAt(0) + s.slice(1).toLowerCase()) : 'In review'}</span>`; };
    const catTag = (c) => `<span class="tag ${c === 'MARKETING' ? 'warn' : c === 'UTILITY' ? 'bl' : 'pu'}">${esc((c || 'other').charAt(0) + (c || 'other').slice(1).toLowerCase())}</span>`;
    if (!tplSel || !list.find((t) => t.name === tplSel)) tplSel = list[0]?.name || null;
    main.innerHTML = `<div class="stack">
      <div class="kpis">
        ${kpi('g', 'layers', 'Total templates', num(list.length), `<span class="delta">${syncedAt ? `synced ${esc(ago(syncedAt))}` : 'not synced yet'}</span>`)}
        ${kpi('b', 'check', 'Approved', num(count('approved')), '<span class="delta">ready to send</span>')}
        ${kpi('a', 'clock', 'In review', num(count('review')), '<span class="delta">usually minutes</span>')}
        ${kpi('r', 'x', 'Rejected', num(count('rejected')), '<span class="delta">edit and resubmit</span>')}
      </div>
      <div class="grid-main">
        <div class="panel"><div class="panel-head" style="margin-bottom:12px"><h2>Message templates</h2>
          <div class="acts"><div class="search">${ic('search')}<input type="search" id="tq" placeholder="Search templates" aria-label="Search templates" value="${esc(tplQ)}"></div>
            <select class="sm" id="tcat" aria-label="Category"><option value="all">All categories</option><option value="UTILITY">Utility</option><option value="MARKETING">Marketing</option><option value="AUTHENTICATION">Authentication</option></select>
            <button class="btn" id="sync" type="button">${ic('refresh')}Sync</button></div></div>
          <div class="chips" id="tchips" style="margin-bottom:12px"></div>
          <div id="ttable"></div></div>
        <div class="stack">
          <div class="panel"><div class="panel-head"><h2>Preview</h2><button class="btn small" id="tsend" type="button">${ic('send')}Send to a number</button></div><div id="tprev"></div></div>
          <div class="panel"><div class="panel-head"><h2>Message types &amp; cost</h2></div><div class="health">
            <div class="hr"><span class="tile sm g">${ic('msg')}</span><span class="txt"><b>Free chat (service)</b><span>Replies within 24 hours. First 1,000 a month free.</span></span></div>
            <div class="hr"><span class="tile sm b">${ic('file')}</span><span class="txt"><b>Utility</b><span>Order, booking and payment updates · ~₹0.12</span></span></div>
            <div class="hr"><span class="tile sm a">${ic('megaphone')}</span><span class="txt"><b>Marketing</b><span>Offers and launches, opted-in only · ~₹0.86</span></span></div>
          </div></div>
        </div>
      </div></div>`;
    $('#tcat').value = tplCat;
    const draw = () => {
      const q = tplQ.trim().toLowerCase();
      const rows = list.filter((t) => (tplStatus === 'all' || group(t.status) === tplStatus) && (tplCat === 'all' || t.category === tplCat) && (!q || `${t.name} ${t.body}`.toLowerCase().includes(q)));
      $('#tchips').innerHTML = [['all', 'All', list.length], ['approved', 'Approved', count('approved')], ['review', 'In review', count('review')], ['rejected', 'Rejected', count('rejected')]]
        .map(([k, l, n]) => `<button type="button" class="chip${tplStatus === k ? ' on' : ''}" data-ts="${k}">${l} <span class="muted">${n}</span></button>`).join('');
      $$('[data-ts]').forEach((b) => (b.onclick = () => { tplStatus = b.dataset.ts; draw(); }));
      $('#ttable').innerHTML = rows.length ? `<div class="tbl"><table><thead><tr><th>Template</th><th>Category</th><th>Preview</th><th>Status</th><th></th></tr></thead><tbody>
        ${rows.map((t) => `<tr data-pick="${esc(t.name)}" style="cursor:pointer${t.name === tplSel ? ';background:rgba(37,211,102,.06)' : ''}"><td><div class="nm"><span class="tile sm ${t.category === 'MARKETING' ? 'a' : 'b'}">${ic(t.category === 'MARKETING' ? 'megaphone' : 'file')}</span><span><b>${esc(t.name)}</b><span class="muted small">${esc(t.language)} · ${t.params} var${t.params === 1 ? '' : 's'}</span></span></div></td>
          <td>${catTag(t.category)}</td><td><div class="clip" title="${esc(t.body)}">${esc(t.body)}</div></td><td>${stTag(t.status)}</td>
          <td><div class="acts" style="flex-wrap:nowrap;justify-content:flex-end">${t.status === 'APPROVED' ? `<button class="icon-btn sm" type="button" data-tsend="${esc(t.name)}" title="Send" aria-label="Send">${ic('send')}</button>` : ''}<button class="icon-btn sm" type="button" data-copy="${esc(t.name)}" title="Copy name" aria-label="Copy name">${ic('copy')}</button>${t.name === 'hello_world' ? '' : `<button class="icon-btn sm danger" type="button" data-tdel="${esc(t.name)}" title="Delete" aria-label="Delete">${ic('trash')}</button>`}</div></td></tr>`).join('')}
      </tbody></table></div>` : `<div class="empty">${list.length ? 'No templates match.' : 'No templates synced yet. Press Sync, or add the demo templates.'}</div>`;
      $('#tprev').innerHTML = phone(list.find((t) => t.name === tplSel));
      $$('[data-pick]').forEach((tr) => (tr.onclick = (e) => { if (e.target.closest('button')) return; tplSel = tr.dataset.pick; draw(); }));
      $$('[data-tsend]').forEach((b) => (b.onclick = () => templateSender(null, b.dataset.tsend)));
      $$('[data-tdel]').forEach((b) => (b.onclick = run(async () => {
        if (!confirm(`Delete template "${b.dataset.tdel}" from WhatsApp? Meta does not let you reuse the name for 30 days.`)) return;
        await api(`/templates/${encodeURIComponent(b.dataset.tdel)}`, { method: 'DELETE' });
        toast('Template deleted');
        templates();
      })));
    };
    $('#tq').oninput = (e) => { tplQ = e.target.value; draw(); };
    $('#tcat').onchange = (e) => { tplCat = e.target.value; draw(); };
    draw();
    $('#sync').onclick = run(async () => {
      $('#sync').disabled = true;
      try { const r = await api('/templates/sync', { method: 'POST' }); toast(`Synced ${r.count} template${r.count === 1 ? '' : 's'}`); } finally { $('#sync').disabled = false; }
      templates();
    });
    $('#tsend').onclick = () => templateSender(null, tplSel);
    const missing = demo.filter((d) => !d.exists).length;
    $('#demo').onclick = () => modal(`<div class="card-head"><span class="tile a">${ic('sparkles')}</span><div style="flex:1"><h2 style="margin:0">Demo templates</h2><p>One click submits these to Meta for review (usually approved in minutes). Their buttons lead into your auto-replies.</p></div></div>
      <div class="list" style="margin:16px 0">${demo.map((d) => `<div class="row" style="align-items:flex-start"><span class="tile sm ${d.category === 'MARKETING' ? 'a' : 'b'}">${ic(d.category === 'MARKETING' ? 'megaphone' : 'file')}</span><span class="txt"><b style="white-space:normal">${esc(d.use)}</b><span style="white-space:normal">${esc(d.body)}${d.buttons.length ? ' · ' + d.buttons.map((b) => '▢ ' + esc(b)).join(' ') : ''}</span><span>Broadcast line: <code>${esc(d.sample)}</code></span></span>${d.exists ? '<span class="tag ok">Added</span>' : ''}</div>`).join('')}</div>
      <div class="acts"><button class="btn wa-btn" id="demo-go" type="button" ${missing ? '' : 'disabled'}>${missing ? `Submit ${missing} demo template${missing === 1 ? '' : 's'}` : 'All demo templates added'}</button><button class="btn ghost" type="button" data-close>Close</button></div>`, (root, close) => {
      $('#demo-go', root).onclick = run(async () => {
        const b = $('#demo-go', root);
        b.disabled = true;
        b.textContent = 'Submitting to Meta…';
        try {
          const r = await api('/templates/demo', { method: 'POST' });
          toast(r.failed.length ? `${r.created.length} submitted, ${r.failed.length} failed: ${r.failed[0].name}: ${r.failed[0].error}` : `${r.created.length} demo template${r.created.length === 1 ? '' : 's'} submitted for review`, !!r.failed.length);
        } finally {
          close();
          templates();
        }
      });
    });
    $('#tnew').onclick = () => modal(`<div class="card-head"><span class="tile g">${ic('layers')}</span><h2 style="margin:0">New template</h2></div>
      <div class="grid2" style="margin-top:14px;align-items:start"><form class="f" id="tf">
        <div class="two"><label>Name<input type="text" name="name" required maxlength="512" placeholder="order_update" pattern="[a-z0-9_]+"><span class="hint">lowercase, numbers, _</span></label>
          <label>Category<select name="category"><option value="UTILITY">Utility</option><option value="MARKETING">Marketing</option></select></label></div>
        <div class="two"><label>Language<select name="language"><option value="en_US">English (US)</option><option value="en">English</option><option value="en_GB">English (UK)</option><option value="hi">Hindi</option></select></label>
          <label>Header <span class="muted small">(optional)</span><input type="text" name="header" maxlength="60" placeholder="Order update"></label></div>
        <label>Body<textarea name="body" required maxlength="1024" placeholder="Hi {{1}}, your order {{2}} is on its way!"></textarea><span class="hint">Use {{1}}, {{2}}… for parts that change per customer.</span></label>
        <label>Sample values <span class="muted small">(comma separated, for Meta's review)</span><input type="text" name="examples" placeholder="Asha, #1042"></label>
        <label>Footer <span class="muted small">(optional)</span><input type="text" name="footer" maxlength="60" placeholder="Reply STOP to unsubscribe"></label>
        <label><span>Quick-reply buttons <span class="muted small">(optional, up to 3)</span></span><div class="three">${[0, 1, 2].map((i) => `<input type="text" name="b${i}" maxlength="25" placeholder="Button ${i + 1}">`).join('')}</div></label>
        <div class="acts"><button class="btn wa-btn" type="submit">Submit to Meta</button><button class="btn ghost" type="button" data-close>Cancel</button></div></form>
        <div id="nprev"></div></div>`, (root, close) => {
      root.querySelector('.modal').style.width = 'min(980px, 100%)';
      const f = $('#tf', root);
      const live = () => {
        const ex = f.examples.value.split(',').map((x) => x.trim());
        $('#nprev', root).innerHTML = phone({ header_text: f.header.value, body: f.body.value || 'Your message appears here', footer: f.footer.value, buttons: [f.b0.value, f.b1.value, f.b2.value].filter((x) => x.trim()).map((text) => ({ text })) }, ex);
      };
      f.oninput = live;
      live();
      f.onsubmit = run(async (e) => {
        e.preventDefault();
        const r = await api('/templates', { method: 'POST', body: {
          name: f.name.value, category: f.category.value, language: f.language.value, header: f.header.value, body: f.body.value,
          examples: f.examples.value, footer: f.footer.value, buttons: [f.b0.value, f.b1.value, f.b2.value].map((x) => x.trim()).filter(Boolean),
        } });
        close();
        toast(`Submitted for review (${String(r.status).toLowerCase()})`);
        tplSel = f.name.value;
        templates();
      });
    });
  }

  // ---------------- activity ----------------
  let actDays = 7;
  let logQ = '';
  let logF = 'all';
  const logType = (m) => {
    const s = m.toLowerCase();
    if (/broadcast/.test(s)) return ['Broadcast', 'pu'];
    if (/template/.test(s)) return ['Template', 'bl'];
    if (/n8n|webhook|hook/.test(s)) return ['Webhook', 'warn'];
    if (/\bai\b|assistant|learn/.test(s)) return ['AI', 'pu'];
    if (/rule|auto-?repl|welcome/.test(s)) return ['Auto-reply', 'ok'];
    if (/message|sent|send|repl|received/.test(s)) return ['Message', 'ok'];
    return ['System', ''];
  };
  async function activity() {
    head('Activity', 'Delivery results, failures and everything the automation did.', `<select class="sm" id="act-days" aria-label="Period"><option value="7">Last 7 days</option><option value="14">Last 14 days</option><option value="30">Last 30 days</option></select>
      <button class="btn" id="export" type="button">${ic('download')}Export</button>`);
    $('#act-days').value = String(actDays);
    $('#act-days').onchange = (e) => { actDays = Number(e.target.value); activity(); };
    const [d, st] = await Promise.all([api('/activity'), api(`/stats?days=${actDays}`)]);
    const c = st.current, p = st.previous;
    main.innerHTML = `<div class="stack">
      <div class="kpis">
        ${kpi('g', 'pulse', 'Total events', num(c.events), delta(c.events, p.events))}
        ${kpi('b', 'check', 'Successful', num(c.successful), delta(c.successful, p.successful))}
        ${kpi('r', 'alert', 'Failed', num(c.failed), delta(c.failed, p.failed, 'vs previous period', true))}
        ${kpi('p', 'checks', 'Delivery rate', c.deliveryRate == null ? '—' : `${c.deliveryRate}%`, p.deliveryRate == null ? '<span class="delta">no earlier data</span>' : `<span class="delta ${c.deliveryRate >= p.deliveryRate ? 'up' : 'down'}">${c.deliveryRate >= p.deliveryRate ? '↑' : '↓'} ${Math.abs(Math.round((c.deliveryRate - p.deliveryRate) * 10) / 10)} pts <span class="muted">vs previous</span></span>`)}
      </div>
      <div class="grid-main">
        <div class="panel"><div class="panel-head"><div><h2>Messages sent</h2><p class="sub">Successful vs failed per day</p></div>
          <div class="legend"><span><i style="background:#25d366"></i>Successful</span><span><i style="background:#f43f5e"></i>Failed</span></div></div>
          ${barChart(st.series, [{ key: 'sent', label: 'Successful', color: '#25d366' }, { key: 'failed', label: 'Failed', color: '#f43f5e' }])}</div>
        <div class="panel"><div class="panel-head"><div><h2>Failed messages</h2><p class="sub">${num(d.failed.length)} need attention</p></div>${d.failed.length ? '<button class="btn small" id="clear-failed" type="button">Clear all</button>' : ''}</div>
          <div class="list" style="max-height:380px;overflow-y:auto">${d.failed.length ? d.failed.map((f) => `<div class="fcard"><span class="tile sm r">${ic('alert')}</span><span class="txt"><b>+${esc(f.wa_id)} · ${esc(f.source)}</b><span class="err" title="${esc(f.error)}">${esc(f.error || '')}</span><span>${esc(f.preview || '')}</span><span class="small" style="color:var(--faint)">${esc(ago(f.created_at))}</span></span>
              <span class="acts" style="flex-direction:column;align-items:stretch"><button class="btn small" data-retry="${f.id}" type="button">${ic('refresh')}Retry</button><button class="btn small ghost" data-dismiss="${f.id}" type="button" title="Remove from this list">Clear</button></span></div>`).join('')
            : `<div class="empty-state"><span class="tile g">${ic('shield')}</span><b style="color:var(--text)">Nothing failed</b><span>All messages went through.</span></div>`}</div></div>
      </div>
      <div class="panel"><div class="panel-head"><h2>Activity log</h2>
        <div class="acts"><div class="search">${ic('search')}<input type="search" id="lq" placeholder="Search events" aria-label="Search events" value="${esc(logQ)}"></div>
          <select class="sm" id="lf" aria-label="Filter by status"><option value="all">All statuses</option><option value="info">Success</option><option value="warn">Warning</option><option value="error">Failed</option></select></div></div>
        <div id="ltable"></div></div></div>`;
    $('#lf').value = logF;
    const filtered = () => d.logs.filter((l) => (logF === 'all' || l.level === logF || (logF === 'info' && !['warn', 'error'].includes(l.level))) && (!logQ || l.message.toLowerCase().includes(logQ.toLowerCase())));
    const drawLogs = () => {
      const rows = filtered();
      $('#ltable').innerHTML = rows.length ? `<div class="tbl"><table><thead><tr><th>Event</th><th>Type</th><th>Status</th><th>Time</th></tr></thead><tbody>
        ${rows.map((l) => { const [t, cls] = logType(l.message); const lv = l.level === 'error' ? ['Failed', 'bad'] : l.level === 'warn' ? ['Warning', 'warn'] : ['Success', 'ok']; return `<tr><td style="white-space:normal">${esc(l.message.replace(/^WhatsApp:\s*/, ''))}</td><td><span class="tag ${cls}">${t}</span></td><td><span class="tag ${lv[1]}"><span class="d"></span>${lv[0]}</span></td><td class="small muted" style="white-space:nowrap" title="${esc(when(l.created_at))}">${esc(ago(l.created_at))}</td></tr>`; }).join('')}
        </tbody></table></div>` : '<div class="empty">No events</div>';
    };
    $('#lq').oninput = (e) => { logQ = e.target.value; drawLogs(); };
    $('#lf').onchange = (e) => { logF = e.target.value; drawLogs(); };
    drawLogs();
    $('#export').onclick = () => {
      const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = ['Time,Event,Type,Status', ...filtered().map((l) => [new Date(l.created_at).toISOString(), l.message.replace(/^WhatsApp:\s*/, ''), logType(l.message)[0], l.level].map(q).join(','))].join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = `whatsapp-activity-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    $$('[data-retry]').forEach((b) => (b.onclick = run(async () => { await api(`/outbox/${b.dataset.retry}/retry`, { method: 'POST' }); toast('Queued again'); activity(); })));
    $$('[data-dismiss]').forEach((b) => (b.onclick = run(async () => { await api(`/outbox/${b.dataset.dismiss}/dismiss`, { method: 'POST' }); activity(); })));
    const clearAll = $('#clear-failed');
    if (clearAll) clearAll.onclick = run(async () => { const r = await api('/outbox/dismiss-failed', { method: 'POST' }); toast(`Cleared ${r.cleared}`); activity(); });
  }

  // ---------------- settings ----------------
  async function settings() {
    head('Settings', 'Connection, automation limits, webhook and n8n.');
    const [s, nx] = await Promise.all([api('/settings'), api('/n8n').catch(() => null)]);
    const copyRow = (v) => `<div class="copyrow"><span class="copy">${esc(v)}</span><button class="icon-btn" type="button" data-copy="${esc(v)}" title="Copy" aria-label="Copy">${ic('copy')}</button></div>`;
    const connected = !!s.display.phone;
    main.innerHTML = `<div class="stack">
      <div class="banner ${connected ? '' : 'warn'}"><span class="tile ${connected ? 'g' : 'a'}">${ic(connected ? 'check' : 'alert')}</span>
        <div class="txt"><b>${connected ? `Connected · ${esc(s.display.phone)}` : 'WhatsApp not connected yet'}</b><span>${connected ? `${esc(s.display.name || '')}${s.display.quality ? ` · quality ${esc(s.display.quality.toLowerCase())}` : ''}${s.display.tier ? ` · limit ${esc(s.display.tier)}` : ''} · All systems operational` : 'Add the phone number ID, account ID and token below.'}</span></div>
        <button class="btn" type="button" id="test">${ic('pulse')}Test connection</button></div>
      <div class="grid2">
        <form class="panel f" id="conn-f"><div class="card-head"><span class="tile g">${ic('cloud')}</span><div style="flex:1"><h2>WhatsApp Cloud API</h2><p>From your Meta app's WhatsApp &gt; API Setup page.</p></div>${s.tokenSet ? '<span class="tag ok">Connected</span>' : ''}</div>
          <div class="two"><label>Phone number ID<input type="text" name="phoneId" value="${esc(s.phoneId)}" inputmode="numeric" placeholder="1234567890123456"></label>
            <label>Business Account ID<input type="text" name="wabaId" value="${esc(s.wabaId)}" inputmode="numeric" placeholder="1029384756123456"></label></div>
          <label><span>Permanent access token ${s.tokenSet ? '<span class="tag ok">saved</span>' : ''}</span><input type="password" name="token" autocomplete="off" placeholder="${s.tokenSet ? 'Leave empty to keep the saved token' : 'EAAG… (System User token)'}"></label>
          <label><span>App secret ${s.appSecretSet ? '<span class="tag ok">saved</span>' : s.appSecretFromEnv ? '<span class="tag">using META_APP_SECRET</span>' : '<span class="tag bad">missing</span>'}</span><input type="password" name="appSecret" autocomplete="off" placeholder="Only if WhatsApp is in a different Meta app than Instagram"></label>
          <div class="acts"><button class="btn wa-btn" type="submit">Save</button><button class="btn" type="button" id="sub" title="Makes WhatsApp send this account's webhooks to your Meta app">Subscribe app to WABA</button></div>
        </form>
        <form class="panel f" id="auto-f"><div class="card-head"><span class="tile p">${ic('bot')}</span><div style="flex:1"><h2>Automation</h2><p>How and how often the bot replies.</p></div></div>
          <label class="inline"><span class="switch"><input type="checkbox" name="automation" ${s.automation ? 'checked' : ''}><span></span></span>Automatic replies on</label>
          <label class="inline"><span class="switch"><input type="checkbox" name="markRead" ${s.markRead ? 'checked' : ''}><span></span></span>Mark incoming messages as read (blue ticks)</label>
          <div class="two"><label>Pause after a manual reply (min)<input type="number" name="humanPauseMin" min="0" max="10080" value="${s.humanPauseMin}"></label>
            <label>Auto-replies per contact / hour<input type="number" name="contactHourlyLimit" min="1" max="100" value="${s.contactHourlyLimit}"></label></div>
          <div class="two"><label>Messages per hour (all)<input type="number" name="hourlyLimit" min="1" max="100000" value="${s.hourlyLimit}"></label>
            <label>Default country code<input type="text" name="defaultCc" maxlength="4" value="${esc(s.defaultCc)}" placeholder="91"></label></div>
          <label><span>Reply when someone sends STOP <span class="muted small">(empty = no reply)</span></span><textarea name="stopReply" rows="2" maxlength="1000" style="min-height:64px">${esc(s.stopReply)}</textarea></label>
          <div class="acts"><button class="btn wa-btn" type="submit">Save</button></div>
        </form>
        <div class="panel f"><div class="card-head"><span class="tile b">${ic('link')}</span><div style="flex:1"><h2>Webhook</h2><p>Meta app: WhatsApp &gt; Configuration &gt; Webhook.</p></div>${status?.lastWebhookAt ? `<span class="tag ok">Last event ${esc(ago(status.lastWebhookAt))}</span>` : '<span class="tag warn">No events yet</span>'}</div>
          <label>Callback URL${copyRow(s.webhookUrl)}</label>
          <label>Verify token${copyRow(s.verifyToken)}</label>
          <div><span style="font-weight:600;font-size:13px">Subscribed fields</span><div style="margin-top:8px"><span class="tag ok">${ic('check')}messages</span></div>
            <p class="hint">Paste both values, click Verify and save, then subscribe to the <b>messages</b> field.</p></div>
        </div>
        <form class="panel f" id="n8n-f"><div class="card-head"><span class="tile a">${ic('flow')}</span><div style="flex:1"><h2>n8n integration</h2><p>Send events to n8n, or send WhatsApp messages from n8n.</p></div>${nx?.workflowId ? '<span class="tag ok">Connected</span>' : ''}</div>
          ${nx ? `<div class="f" style="gap:10px">
            <p class="hint" style="margin:0"><b>One-click setup</b> creates the <b>WhatsApp Autopilot → Leads Sheet</b> workflow in your n8n, publishes it and connects it here. The sheet needs a tab named <code>WhatsApp</code> with headers Time | Name | Phone | New contact | Text.</p>
            <label>n8n address<input type="url" id="nx-base" placeholder="https://n8n.example.com" value="${esc(nx.baseUrl)}"></label>
            <label>n8n API key <span class="hint">${nx.hasApiKey ? 'Saved (encrypted, shared with Instagram). Leave empty to keep it.' : 'Stored encrypted.'}</span><input type="password" id="nx-key" autocomplete="off" placeholder="${nx.hasApiKey ? '••••••••' : 'eyJ…'}"></label>
            <label>Google Sheet link<input type="url" id="nx-sheet" placeholder="https://docs.google.com/spreadsheets/d/…" value="${esc(nx.sheetUrl)}"></label>
            ${nx.workflowId ? `<p class="hint" style="margin:0">Connected workflow: <a href="${esc(nx.workflowUrl)}" target="_blank" rel="noopener">open in n8n</a>${nx.credential ? ` · Google: ${esc(nx.credential.name)}` : ' · <span style="color:var(--bad)">no Google Sheets credential in n8n yet</span>'}</p>` : ''}
            <div class="acts"><button class="btn wa-btn" type="button" id="nx-go">${nx.workflowId ? 'Update n8n setup' : 'Connect n8n'}</button>${nx.workflowId ? '<button class="btn ghost" type="button" id="nx-forget">Forget</button>' : ''}</div>
          </div>
          <hr class="sep">` : ''}
          <label>n8n webhook URL<input type="url" name="hookUrl" value="${esc(s.hookUrl)}" placeholder="https://n8n.example.com/webhook/whatsapp"></label>
          <div class="evs">${(s.hookEventsAvailable || []).map((ev) => `<label class="inline"><input type="checkbox" name="ev" value="${esc(ev)}" ${(s.hookEvents || []).includes(ev) ? 'checked' : ''}> <code>${esc(ev)}</code> <span class="hint">${esc(({ 'whatsapp.message.received': 'someone sent you a message', 'whatsapp.reply.sent': 'a reply went out', 'whatsapp.reply.failed': 'a reply could not be sent', 'whatsapp.opt_out': 'someone sent STOP or START' })[ev] || '')}</span></label>`).join('')}</div>
          ${s.hookSecret ? `<label><span>Signing secret <span class="muted small">(X-Autopilot-Signature = sha256 HMAC of the body)</span></span>${copyRow(s.hookSecret)}</label>` : ''}
          ${s.hookLast ? `<p class="hint" style="margin:0">Last delivery: ${esc(s.hookLast.event)} · ${s.hookLast.ok ? 'OK' : esc(s.hookLast.error || 'failed')} · ${esc(ago(s.hookLast.at))}</p>` : ''}
          <div class="acts"><button class="btn wa-btn" type="submit">Save</button><button class="btn" type="button" id="hook-test" ${s.hookUrl ? '' : 'disabled'}>Send test event</button>${s.hookSecret ? '<button class="btn ghost" type="button" id="hook-rot">New secret</button>' : ''}</div>
          <hr class="sep">
          <p class="hint" style="margin:0"><b>Send from n8n:</b> POST to the URL below with <code>Authorization: Bearer &lt;API key&gt;</code> and JSON <code>{"to":"919876543210","text":"Hi"}</code> or <code>{"to":"…","template":"order_update","language":"en_US","params":["Asha","#1042"]}</code>.</p>
          <label>Send URL${copyRow(s.sendUrl)}</label>
          <div class="acts"><button class="btn" type="button" id="key">${ic('key')}${s.apiKeySet ? 'Create a new API key' : 'Create API key'}</button>${s.apiKeySet ? '<span class="tag ok">key active</span>' : ''}</div>
          <div id="keybox"></div>
        </form>
      </div></div>`;

    const save = async (body) => { await api('/settings', { method: 'PUT', body }); toast('Saved'); };
    $('#conn-f').onsubmit = run(async (e) => {
      e.preventDefault();
      const f = e.target;
      const body = { phoneId: f.phoneId.value.trim(), wabaId: f.wabaId.value.trim() };
      if (f.token.value.trim()) body.token = f.token.value.trim();
      if (f.appSecret.value.trim()) body.appSecret = f.appSecret.value.trim();
      await save(body);
      if (body.token && body.phoneId) await api('/settings/test', { method: 'POST' }).then(() => toast('Connected')).catch((er) => toast(er.message, true));
      settings();
      loadStatus();
    });
    $('#test').onclick = run(async () => { const r = await api('/settings/test', { method: 'POST' }); toast(`Connected: ${r.info.display_phone_number || ''} ${r.info.verified_name || ''}`); settings(); loadStatus(); });
    $('#sub').onclick = run(async () => { await api('/settings/subscribe', { method: 'POST' }); toast('App subscribed to the WhatsApp Business Account'); });
    $('#auto-f').onsubmit = run(async (e) => {
      e.preventDefault();
      const f = e.target;
      await save({ automation: f.automation.checked, markRead: f.markRead.checked, humanPauseMin: Number(f.humanPauseMin.value), contactHourlyLimit: Number(f.contactHourlyLimit.value), hourlyLimit: Number(f.hourlyLimit.value), defaultCc: f.defaultCc.value.trim(), stopReply: f.stopReply.value });
      loadStatus();
    });
    $('#n8n-f').onsubmit = run(async (e) => {
      e.preventDefault();
      await save({ hookUrl: e.target.hookUrl.value.trim(), hookEvents: [...e.target.querySelectorAll('input[name=ev]:checked')].map((i) => i.value) });
      settings();
    });
    if ($('#nx-go')) $('#nx-go').onclick = run(async () => {
      const btn = $('#nx-go');
      btn.disabled = true;
      btn.textContent = 'Setting up n8n…';
      try {
        const r = await api('/n8n/connect', { method: 'POST', body: { baseUrl: $('#nx-base').value.trim(), apiKey: $('#nx-key').value.trim() || undefined, sheetUrl: $('#nx-sheet').value.trim() } });
        if (r.needs === 'google') toast('Workflow created. Connect Google Sheets once in n8n (Credentials), then press Update n8n setup.', true);
        else toast(r.tested ? 'n8n connected: workflow published and test event delivered' : `Workflow published, but the test event failed: ${r.testError}`, !r.tested);
      } finally {
        settings();
      }
    });
    if ($('#nx-forget')) $('#nx-forget').onclick = run(async () => {
      if (!confirm('Forget the link to the WhatsApp workflow? The workflow in n8n stays as it is.')) return;
      await api('/n8n/disconnect', { method: 'POST' });
      settings();
    });
    $('#hook-test').onclick = run(async () => { const r = await api('/settings/hook-test', { method: 'POST' }); toast(r.ok ? 'n8n got the test event' : `n8n did not accept it: ${r.error}`, !r.ok); });
    if ($('#hook-rot')) $('#hook-rot').onclick = run(async () => { if (!confirm('Make a new signing secret? Update it in n8n afterwards.')) return; await api('/settings/hook-secret', { method: 'POST' }); settings(); });
    $('#key').onclick = run(async () => {
      if (s.apiKeySet && !confirm('Create a new key? The old one stops working right away.')) return;
      const r = await api('/settings/api-key', { method: 'POST' });
      $('#keybox').innerHTML = `<label><span>Your API key <span class="muted small">(shown once, store it in n8n credentials)</span></span>${copyRow(r.key)}</label>`;
    });
  }

  // ---------------- AI assistant ----------------
  async function ai() {
    head('AI Assistant', 'Answers what your rules miss, and learns from your replies.');
    const [a, kn, un] = await Promise.all([api('/ai'), api('/knowledge'), api('/ai/unanswered')]);
    const keyNote = a.keySource === 'own' ? 'Saved (encrypted). Leave empty to keep it.' : a.keySource === 'env' ? 'Using ANTHROPIC_API_KEY from the server.' : a.keySource === 'linkedin' ? 'Using the key saved in the LinkedIn section.' : 'Needed to turn the assistant on.';
    main.innerHTML = `<div class="stack">
      <div class="kpis">
        ${kpi('g', 'sparkles', 'Assistant', a.enabled ? 'On' : 'Off', `<span class="delta">${a.learn ? 'learning from your replies' : 'not learning'}</span>`)}
        ${kpi('p', 'bot', 'AI replies (7 days)', num(a.answered7d))}
        ${kpi('b', 'layers', 'Learned answers', num(a.knowledge))}
        ${kpi('a', 'info', 'Unanswered', num(un.length), `<span class="delta">${un.length ? 'waiting for you' : 'all caught up'}</span>`)}
      </div>
      <div class="grid2">
        <form class="panel f" id="ai-f"><div class="card-head"><span class="tile g">${ic('sparkles')}</span><div style="flex:1"><h2>AI assistant</h2><p>Replies in the customer's language. Never invents prices or promises.</p></div></div>
          <label class="inline"><span class="switch"><input type="checkbox" name="enabled" ${a.enabled ? 'checked' : ''}><span></span></span>Assistant on</label>
          <label class="inline"><span class="switch"><input type="checkbox" name="learn" ${a.learn ? 'checked' : ''}><span></span></span>Learn from my replies in the Inbox</label>
          <label><span>About your business <span class="muted small">(what you sell, prices, hours, location, delivery, policies)</span></span><textarea name="business" rows="8" maxlength="8000" placeholder="Zeal Coder sets up WhatsApp, Instagram and n8n automations for small businesses in India.&#10;Setup starts at ₹… Monthly support ₹…&#10;Working hours: Mon–Sat 10am–7pm IST.&#10;Demo calls: 15 minutes on Google Meet.">${esc(a.business)}</textarea></label>
          <label>Anthropic API key <span class="hint">${esc(keyNote)}</span><input type="password" name="key" autocomplete="off" placeholder="${a.keySource === 'own' ? '••••••••' : 'sk-ant-…'}"></label>
          <div class="acts"><button class="btn wa-btn" type="submit">Save</button></div>
        </form>
        <div class="panel f"><div class="card-head"><span class="tile p">${ic('msg')}</span><div style="flex:1"><h2>Try it</h2><p>Nothing is sent to WhatsApp.</p></div></div>
          <label>Customer message<textarea id="ai-q" rows="3" placeholder="Aap log Instagram automation bhi karte ho?"></textarea></label>
          <div class="acts"><button class="btn wa-btn" type="button" id="ai-try">${ic('sparkles')}Ask the assistant</button></div>
          <div id="ai-out" style="display:flex;flex-direction:column"></div>
        </div>
      </div>
      <div class="panel"><div class="panel-head"><div><h2>Unanswered</h2><p class="sub">Answer one here (or reply in the Inbox) and it learns it for next time.</p></div></div>
        <div class="list">${un.length ? un.map((u) => `<div class="row" style="align-items:flex-start"><span class="tile sm a">${ic('info')}</span><span class="txt" style="flex:1"><b style="white-space:normal">${esc(u.question)}</b><span>+${esc(u.wa_id)} · ${esc(ago(u.created_at))}${u.error ? ` · <span style="color:var(--bad)">${esc(u.error)}</span>` : ''}</span>
            <span class="line" style="display:flex;gap:8px;margin-top:8px"><input type="text" data-ans="${u.id}" placeholder="Type the right answer…" style="flex:1"><button class="btn small wa-btn" type="button" data-teach="${u.id}">Teach</button><button class="btn small ghost" type="button" data-skip="${u.id}">Skip</button></span></span></div>`).join('') : `<div class="empty-state"><span class="tile g">${ic('check')}</span><b style="color:var(--text)">Nothing waiting</b></div>`}</div></div>
      <div class="panel"><div class="panel-head"><div><h2>Learned answers</h2><p class="sub">Edit or switch off anything that is wrong.</p></div><button class="btn wa-btn" id="kn-add" type="button">${ic('plus')}Add answer</button></div>
        <div class="list">${kn.length ? kn.map((k) => `<div class="row rule">
            <label class="switch" title="On / off"><input type="checkbox" data-kon="${k.id}" ${k.enabled ? 'checked' : ''}><span></span></label>
            <div class="body"><b>${esc(k.question)}</b><div style="margin-top:6px"><span class="tag ${k.source === 'learned' ? 'ok' : 'pu'}">${k.source === 'learned' ? 'From a reply' : 'Added by you'}</span><span class="tag">used ${num(k.uses)}×</span></div><p title="${esc(k.answer)}">${esc(k.answer)}</p></div>
            <div class="acts" style="flex-wrap:nowrap"><button class="icon-btn sm" data-kedit="${k.id}" type="button" title="Edit" aria-label="Edit">${ic('edit')}</button><button class="icon-btn sm danger" data-kdel="${k.id}" type="button" title="Delete" aria-label="Delete">${ic('trash')}</button></div></div>`).join('') : '<div class="empty">Nothing learned yet. Add a few common questions, or just reply to customers in the Inbox.</div>'}</div></div>
    </div>`;
    $('#ai-f').onsubmit = run(async (e) => {
      e.preventDefault();
      const f = e.target;
      const body = { business: f.business.value, learn: f.learn.checked };
      if (f.key.value.trim()) body.key = f.key.value.trim();
      await api('/ai', { method: 'PUT', body });
      await api('/ai', { method: 'PUT', body: { enabled: f.enabled.checked } });
      toast(f.enabled.checked ? 'AI assistant is on' : 'Saved');
      ai();
    });
    $('#ai-try').onclick = run(async () => {
      const q = $('#ai-q').value.trim();
      if (!q) return;
      $('#ai-try').disabled = true;
      $('#ai-out').innerHTML = '<p class="hint">Thinking…</p>';
      try {
        const r = await api('/ai/test', { method: 'POST', body: { text: q } });
        $('#ai-out').innerHTML = r.confident
          ? `<div class="bubble out" style="max-width:100%">${esc(r.reply)}${r.buttons.length ? `<small>${r.buttons.map((b) => '▢ ' + esc(b)).join(' ')}</small>` : ''}</div>`
          : '<p class="hint">Not sure: on WhatsApp your fallback rule would go out and this question would appear under Unanswered. Teach it with <b>Add answer</b>.</p>';
      } finally {
        $('#ai-try').disabled = false;
      }
    });
    $$('[data-teach]').forEach((b) => (b.onclick = run(async () => {
      const ans = $(`[data-ans="${b.dataset.teach}"]`).value.trim();
      if (!ans) return toast('Type the answer first', true);
      await api(`/ai/unanswered/${b.dataset.teach}/teach`, { method: 'POST', body: { answer: ans } });
      toast('Learned');
      ai();
    })));
    $$('[data-skip]').forEach((b) => (b.onclick = run(async () => { await api(`/ai/unanswered/${b.dataset.skip}/dismiss`, { method: 'POST' }); ai(); })));
    $$('[data-kon]').forEach((el) => (el.onchange = run(async () => { await api(`/knowledge/${el.dataset.kon}`, { method: 'PUT', body: { enabled: el.checked } }); })));
    $$('[data-kdel]').forEach((el) => (el.onclick = run(async () => { if (!confirm('Delete this answer?')) return; await api(`/knowledge/${el.dataset.kdel}`, { method: 'DELETE' }); ai(); })));
    const form = (k) => modal(`<h2>${k ? 'Edit answer' : 'Teach an answer'}</h2><form class="f" id="kf">
        <label>When a customer asks<input type="text" name="q" required maxlength="500" value="${esc(k?.question || '')}" placeholder="Do you work with clinics?"></label>
        <label>Answer with<textarea name="a" required maxlength="2000" placeholder="Yes! We automate appointment reminders and enquiries for clinics…">${esc(k?.answer || '')}</textarea></label>
        <div class="acts"><button class="btn wa-btn" type="submit">Save</button><button class="btn ghost" type="button" data-close>Cancel</button></div></form>`, (root, close) => {
      $('#kf', root).onsubmit = run(async (e) => {
        e.preventDefault();
        const body = { question: e.target.q.value, answer: e.target.a.value };
        await api(k ? `/knowledge/${k.id}` : '/knowledge', { method: k ? 'PUT' : 'POST', body });
        close();
        ai();
      });
    });
    $('#kn-add').onclick = () => form(null);
    $$('[data-kedit]').forEach((el) => (el.onclick = () => form(kn.find((k) => k.id === Number(el.dataset.kedit)))));
  }

  // ---------------- router ----------------
  const views = { overview, inbox, rules, ai, broadcasts, templates, activity, settings };
  const tab = () => (location.hash.slice(1).split('/')[0] || 'overview');
  async function route() {
    clearInterval(threadTimer);
    const t = views[tab()] ? tab() : 'overview';
    $$('#tabs a, #subtabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === t));
    $('#subtabs').hidden = ['overview', 'inbox', 'ai'].includes(t);
    window.scrollTo(0, 0);
    try {
      if (t === 'inbox') await inbox(decodeURIComponent(location.hash.split('/')[1] || '') || null);
      else await views[t]();
      if (location.hash === '#rules/new') { history.replaceState(null, '', '#rules'); ruleForm(); } // "Create rule" on the home page
    } catch (e) {
      main.innerHTML = `<div class="panel empty">${esc(e.message)}</div>`;
    }
  }
  addEventListener('hashchange', route);
  setInterval(() => { if (document.visibilityState === 'visible') loadStatus().catch(() => {}); }, 30000);
  loadStatus().then(route).catch((e) => { main.innerHTML = `<div class="panel empty">${esc(e.message)}</div>`; });
})();

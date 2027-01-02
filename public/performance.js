/* Performance: Instagram, the Facebook Page and the LinkedIn profile side by side, drawn when its tab is opened. */
window.Perf = (() => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  const NAME = { instagram: 'Instagram', facebook: 'Facebook Page', linkedin: 'LinkedIn profile' };
  const date = (d, o = { day: 'numeric', month: 'short' }) => new Date(typeof d === 'string' ? `${d}T12:00` : d).toLocaleDateString('en-GB', o);
  let days = 30, page = 0, root, api, mark, owner;

  const NOTES = {
    ig_permission: 'Views are missing. Add <code>instagram_manage_insights</code> to your Meta login configuration, then <a href="/dm/#settings">reconnect Instagram</a>.',
    fb_permission: 'Views are missing. Add <code>read_insights</code> to your Facebook login configuration, then <a href="/facebook/#settings">reconnect the Page</a>.',
    fb_small: 'Facebook sent no view counts. It only gives them for Pages with 100 or more likes. Engagements here are counted from your posts.',
  };
  const CONNECT = {
    instagram: ['Connect your Instagram account to see followers, views and engagement.', '/dm/#settings', 'Connect Instagram'],
    facebook: ['Connect your Facebook Page to see followers, views and engagement.', '/facebook/#settings', 'Connect Page'],
  };

  function delta(v) {
    if (!v || v.prev === null) return '';
    if (!v.prev) return v.value ? '<small>None in the period before</small>' : '';
    const p = Math.round(((v.value - v.prev) / v.prev) * 100);
    return `<small class="${p > 0 ? 'up' : p < 0 ? 'down' : ''}">${p > 0 ? '▲' : p < 0 ? '▼' : ''} ${p ? `${Math.abs(p).toLocaleString('en-IN')}%` : 'Same'} vs previous ${days} days</small>`;
  }
  const row = (label, value, note = '') => `<div><dt>${label}</dt><dd><b>${value}</b>${note}</dd></div>`;

  /** One column a day, or a week when there are too many days to tell apart. Each platform has its own scale. */
  function chart(d, name) {
    const step = d.dates.length > 31 ? 7 : 1, out = [];
    for (let i = d.dates.length; i > 0; i -= step) {
      const a = Math.max(0, i - step);
      out.unshift({ n: d.values.slice(a, i).reduce((x, y) => x + y, 0), label: i - a === 1 ? date(d.dates[a], { weekday: 'short', day: 'numeric', month: 'short' }) : `${date(d.dates[a])} to ${date(d.dates[i - 1])}` });
    }
    // Reach counts people, and the same person can be there on several days: it cannot be added up into weeks.
    const people = d.label === 'Accounts reached';
    if (people && step > 1) out.forEach((c, i) => { const b = d.values.length - (out.length - 1 - i) * 7, v = d.values.slice(Math.max(0, b - 7), b); c.n = Math.round(c.n / v.length); });
    const title = `${d.label} per ${step === 1 ? 'day' : people ? 'day, weekly average' : 'week'}`;
    const max = Math.max(...out.map((c) => c.n)), pow = 10 ** Math.floor(Math.log10(Math.max(1, max)));
    const top = Math.max(2, [1, 2, 4, 5, 10].map((m) => m * pow).find((m) => m >= max));
    return `<h3>${title}</h3>
      <div class="rp-plot pf-plot" role="img" aria-label="${esc(`${name}: ${title}, highest ${max}`)}">
        <div class="rp-grid">${[top, top / 2, 0].map((k) => `<span>${k >= 1000 ? `${+(k / 1000).toFixed(1)}k` : num(k)}</span>`).join('')}</div>
        <div class="rp-cols">${out.map((c) => `<div data-tip="${esc(`${c.label}: ${num(c.n)}`)}"><u style="height:${(c.n / top) * 100}%"></u></div>`).join('')}</div>
      </div>
      <div class="pf-x"><span>${date(d.dates[0])}</span><span>${date(d.dates.at(-1))}</span></div>
      <details class="rp-table"><summary>Show as a table</summary><table><thead><tr><th>${step === 1 ? 'Day' : 'Week'}</th><th>${esc(d.label)}</th></tr></thead><tbody>${out.map((c) => `<tr><td>${esc(c.label)}</td><td>${num(c.n)}</td></tr>`).join('')}</tbody></table></details>`;
  }

  function card(p) {
    const head = `<header>${mark(p.id)}<div><h2>${NAME[p.id]}</h2>${p.pages?.length > 1
      ? `<select id="pf-page" aria-label="Facebook Page">${p.pages.map((x) => `<option value="${x.id}" ${x.id === p.page ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`
      : `<span>${esc(p.name || (p.id === 'linkedin' ? 'No numbers yet' : 'Not connected'))}</span>`}</div></header>`;
    if (!p.connected) {
      const c = CONNECT[p.id];
      return `<section class="ov-card pf-card">${head}${c ? `<p class="rp-none">${c[0]}</p>${owner ? `<a class="ov-btn line" href="${c[1]}">${c[2]}</a>` : ''}`
        : `<p class="rp-none">LinkedIn does not hand out profile numbers automatically. Import its analytics file instead, about once a week.</p>${owner ? '<a class="ov-btn line" href="#performance" data-import>Import LinkedIn file</a>' : ''}`}</section>`;
    }
    const g = p.gained;
    const rate = p.views?.value && p.engagements ? (p.engagements.value / p.views.value) * 100 : null;
    const old = p.until && Date.now() - Date.parse(p.until) > 9 * 864e5;
    return `<section class="ov-card pf-card">${head}
      ${p.error ? `<p class="pf-note bad">Could not read everything: ${esc(p.error)}</p>` : ''}
      ${p.followers != null || !p.error ? `<div class="pf-big"><b>${p.followers == null ? '–' : num(p.followers)}</b><span>followers</span></div>
      <p class="pf-gain">${g ? `${g.value > 0 ? '+' : g.value < 0 ? '−' : ''}${num(Math.abs(g.value))} ${g.since ? `since ${date(g.since)}` : `in ${days} days`}` : p.id === 'linkedin' ? '&nbsp;' : 'Growth shows from tomorrow'}</p>
      <dl>
        ${row(p.id === 'linkedin' ? 'Impressions' : 'Views', p.views ? num(p.views.value) : '–', delta(p.views))}
        ${row('Engagements', p.engagements ? num(p.engagements.value) : '–', delta(p.engagements))}
        ${row('Engagement rate', rate === null ? '–' : `${rate.toFixed(1)}%`)}
        ${p.posts == null ? '' : row('Posts', num(p.posts))}
      </dl>` : ''}
      ${p.note ? `<p class="pf-note">${NOTES[p.note] || ''}</p>` : ''}
      ${p.daily?.values.length ? chart(p.daily, NAME[p.id]) : ''}
      ${p.until ? `<p class="pf-until ${old ? 'old' : ''}">${days} days up to ${date(p.until, { day: 'numeric', month: 'short', year: 'numeric' })}.${old ? ' Import a new file to bring it up to date.' : ''}</p>` : ''}
    </section>`;
  }

  const clip = (s) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > 90 ? `${s.slice(0, 89)}…` : s; };
  const safeUrl = (u) => (/^https:\/\//.test(u) ? u : '');
  function posts(list) {
    if (!list.length) return '<p class="rp-none">No posts in this period.</p>';
    return `<table class="pf-posts"><thead><tr><th>Post</th><th>Date</th><th>Views</th><th>Engagements</th></tr></thead><tbody>${list.map((p) => {
      const t = esc(clip(p.text) || `${NAME[p.platform].split(' ')[0]} post`), u = safeUrl(p.url);
      return `<tr><td><div>${mark(p.platform)}${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${t}</a>` : `<span>${t}</span>`}</div></td><td>${date(p.at)}</td><td data-l="Views">${p.views === null ? '–' : num(p.views)}</td><td data-l="Engagements">${num(p.engagements)}</td></tr>`;
    }).join('')}</tbody></table>`;
  }

  const importer = (li) => `<section class="ov-card rp-panel pf-import" id="pf-import"><h2>LinkedIn numbers</h2>
      <p class="rp-none">LinkedIn shares a personal profile's analytics only with apps it has approved. The file below is its own export and has the same numbers.</p>
      <ol><li><a href="https://www.linkedin.com/analytics/creator/content/" target="_blank" rel="noopener">Open your LinkedIn analytics</a> on a computer and choose 365 days the first time.</li><li>Press <b>Export</b>. LinkedIn downloads an Excel file.</li><li>Choose that file here. Repeat about once a week; days you already have are updated, not counted twice.</li></ol>
      <div class="pf-acts"><label class="ov-btn solid">Choose file<input type="file" id="pf-file" accept=".xlsx"></label>${li.connected ? '<button class="ov-btn plain" type="button" id="pf-clear">Remove imported numbers</button>' : ''}<span id="pf-msg" role="status">${li.importedAt ? `Last import ${date(li.importedAt)}` : ''}</span></div></section>`;

  function hover(plot) {
    const tip = document.createElement('div');
    tip.className = 'rp-tip'; tip.hidden = true;
    plot.append(tip);
    const cols = [...plot.querySelectorAll('[data-tip]')];
    const at = (x) => {
      const c = cols.find((el) => { const b = el.getBoundingClientRect(); return x >= b.left && x <= b.right; });
      cols.forEach((el) => el.classList.toggle('on', el === c));
      tip.hidden = !c;
      if (!c) return;
      tip.textContent = c.dataset.tip;
      const p = plot.getBoundingClientRect(), b = c.getBoundingClientRect();
      tip.style.left = `${Math.max(0, Math.min(p.width - tip.offsetWidth, b.left - p.left + b.width / 2 - tip.offsetWidth / 2))}px`;
    };
    plot.onpointermove = plot.onpointerdown = (e) => at(e.clientX);
    plot.onpointerleave = () => at(-1);
  }

  async function load(fresh = false) {
    const want = `${days}:${page}`, box = root.querySelector('#pf-body');
    box.setAttribute('aria-busy', 'true');
    try {
      const r = await api(`/performance?days=${days}&page=${page}${fresh ? '&fresh=1' : ''}`);
      if (want !== `${days}:${page}`) return;
      const li = r.platforms.find((p) => p.id === 'linkedin');
      box.innerHTML = `<div class="pf-grid">${r.platforms.map(card).join('')}</div>
        <section class="ov-card rp-panel pf-top"><h2>Best posts</h2>${posts(r.top)}</section>${li && owner ? importer(li) : ''}`;
      box.querySelectorAll('.pf-plot').forEach(hover);
      const sel = box.querySelector('#pf-page'), file = box.querySelector('#pf-file'), clear = box.querySelector('#pf-clear'), go = box.querySelector('[data-import]');
      if (sel) sel.onchange = () => { page = Number(sel.value); load(); };
      if (go) go.onclick = (e) => { e.preventDefault(); box.querySelector('#pf-import').scrollIntoView({ behavior: 'smooth' }); };
      if (file) file.onchange = () => file.files[0] && send(file.files[0]);
      if (clear) clear.onclick = async () => {
        if (clear.dataset.sure !== '1') { clear.dataset.sure = '1'; clear.textContent = 'Press again to remove'; return; }
        try { await api('/performance/linkedin', { method: 'DELETE' }); await load(); } catch (e) { say(e.message, true); }
      };
    } catch (e) {
      if (want === `${days}:${page}`) box.innerHTML = `<p>${esc(e.message)}</p>`;
    } finally { box.removeAttribute('aria-busy'); }
  }
  const say = (t, bad = false) => { const m = root.querySelector('#pf-msg'); if (m) { m.textContent = t; m.className = bad ? 'bad' : ''; } };
  async function send(f) {
    say('Importing…');
    try {
      const r = await fetch('/api/performance/linkedin', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'The file could not be imported');
      await load();
      say(`Imported ${j.days} day${j.days === 1 ? '' : 's'} and ${j.posts} post${j.posts === 1 ? '' : 's'}, ${date(j.from)} to ${date(j.to)}`);
    } catch (e) { say(e.message, true); root.querySelector('#pf-file').value = ''; }
  }

  async function show(el, o) {
    [root, api, mark, owner] = [el, o.api, o.mark, o.owner];
    root.innerHTML = `<div class="ov-hello"><h1>Performance</h1><div class="pf-tools"><button class="ov-btn line" type="button" id="pf-fresh">Refresh</button><div class="rp-range" role="group" aria-label="Period">${[7, 30, 90].map((d) => `<button type="button" data-days="${d}" aria-pressed="${d === days}">${d} days</button>`).join('')}</div></div></div><div id="pf-body"><div class="skeleton" style="height:420px"></div></div>`;
    const fresh = root.querySelector('#pf-fresh');
    fresh.onclick = async () => { fresh.disabled = true; await load(true); fresh.disabled = false; };
    root.querySelectorAll('[data-days]').forEach((b) => (b.onclick = () => {
      days = Number(b.dataset.days);
      root.querySelectorAll('[data-days]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      load();
    }));
    await load();
  }
  return { show };
})();

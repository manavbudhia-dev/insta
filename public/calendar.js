/* Monthly content calendar (the list stays as a tab).
   - In the Instagram Scheduler (window.DMA) it shows Instagram posts only.
   - On the home page (window.CALHOST) it shows every scheduler together; creating or editing an Instagram post
     opens the Instagram Scheduler, the others open their own composer. */
(() => {
  const D = window.DMA || window.CALHOST;
  if (!D) return;
  const { $, $$, esc, ic, api, toast, run, views, main, POST_TYPES, popover } = D;
  const CFG = D.calendar || {};
  const PLATS = CFG.platforms || ['instagram'];
  const multi = PLATS.length > 1;
  const HASH = CFG.hashBase || 'posts';
  const igNew = (k, at) => (CFG.igNew ? CFG.igNew(k, at) : D.postForm(null, { at }));
  const igEdit = (post) => (CFG.igEdit ? CFG.igEdit(post) : D.postForm(post));
  const modalOpen = () => !!document.querySelector('#modal:not([hidden])');
  const changed = () => CFG.onChange?.(); // lets the home page refresh its other panels after an edit here

  const pad = (n) => String(n).padStart(2, '0');
  const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const dayOf = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const STATUS = {
    scheduled: { label: 'Scheduled', icon: 'calendar' },
    publishing: { label: 'Publishing', icon: 'refresh' },
    published: { label: 'Published', icon: 'check' },
    failed: { label: 'Failed', icon: 'x' },
    draft: { label: 'Needs approval', icon: 'edit' }, // AI-written LinkedIn post waiting for your OK
    review: { label: 'Waiting for approval', icon: 'edit' }, // written by a team member
    ready: { label: 'Ready to post', icon: 'alert' }, // Reddit post waiting for you to send it
    instagram: { label: 'On Instagram', icon: 'image' },
  };
  const LI_TYPES = { text: 'Text', image: 'Image', video: 'Video', poll: 'Poll' };
  const NAMES = { instagram: 'Instagram', linkedin: 'LinkedIn', facebook: 'Facebook', reddit: 'Reddit' };
  const ICONS = { instagram: 'image', linkedin: 'linkedin', facebook: 'facebook', reddit: 'reddit' };
  // Brand logos (paths from simple-icons, CC0). Instagram's gradient tile comes from calendar.css; the others bring their own white backing.
  const LOGOS = {
    instagram: '<path d="M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077"/>',
    linkedin: '<rect x="1" y="1" width="22" height="22" fill="#fff"/><path fill="#0a66c2" d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/>',
    facebook: '<circle cx="12" cy="12" r="11" fill="#fff"/><path fill="#1877f2" d="M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z"/>',
    reddit: '<circle cx="12" cy="12" r="11" fill="#fff"/><path fill="#ff4500" d="M12 0C5.373 0 0 5.373 0 12c0 3.314 1.343 6.314 3.515 8.485l-2.286 2.286C.775 23.225 1.097 24 1.738 24H12c6.627 0 12-5.373 12-12S18.627 0 12 0Zm4.388 3.199c1.104 0 1.999.895 1.999 1.999 0 1.105-.895 2-1.999 2-.946 0-1.739-.657-1.947-1.539v.002c-1.147.162-2.032 1.15-2.032 2.341v.007c1.776.067 3.4.567 4.686 1.363.473-.363 1.064-.58 1.707-.58 1.547 0 2.802 1.254 2.802 2.802 0 1.117-.655 2.081-1.601 2.531-.088 3.256-3.637 5.876-7.997 5.876-4.361 0-7.905-2.617-7.998-5.87-.954-.447-1.614-1.415-1.614-2.538 0-1.548 1.255-2.802 2.803-2.802.645 0 1.239.218 1.712.585 1.275-.79 2.881-1.291 4.64-1.365v-.01c0-1.663 1.263-3.034 2.88-3.207.188-.911.993-1.595 1.959-1.595Zm-8.085 8.376c-.784 0-1.459.78-1.506 1.797-.047 1.016.64 1.429 1.426 1.429.786 0 1.371-.369 1.418-1.385.047-1.017-.553-1.841-1.338-1.841Zm7.406 0c-.786 0-1.385.824-1.338 1.841.047 1.017.634 1.385 1.418 1.385.785 0 1.473-.413 1.426-1.429-.046-1.017-.721-1.797-1.506-1.797Zm-3.703 4.013c-.974 0-1.907.048-2.77.135-.147.015-.241.168-.183.305.483 1.154 1.622 1.964 2.953 1.964 1.33 0 2.47-.81 2.953-1.964.057-.137-.037-.29-.184-.305-.863-.087-1.795-.135-2.769-.135Z"/>',
  };
  /** A platform's logo. Without a title it is decoration next to the platform's name. */
  const logo = (p, title = '') => `<span class="cal-pf pf-${p}" ${title ? `role="img" aria-label="${title}" title="${title}"` : 'aria-hidden="true"'}><svg viewBox="0 0 24 24" aria-hidden="true">${LOGOS[p]}</svg></span>`;
  const PLATFORMS = { all: 'All', ...Object.fromEntries(PLATS.map((p) => [p, NAMES[p]])) };
  const SOCIAL = ['facebook', 'reddit']; // these two share one API
  const SO_TYPES = { text: 'Text', link: 'Link', image: 'Image', video: 'Video' };
  const typeLabel = (it) => (it.kind === 'so' ? SO_TYPES[it.type] : it.platform === 'linkedin' ? LI_TYPES[it.type] : POST_TYPES[it.type]) || it.type || 'Post';
  const store = {
    get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  };

  // The other schedulers live at /linkedin, /facebook and /reddit; the platform login signs you in there too.
  async function other(platform, path, opts = {}) {
    const res = await fetch(`/${platform}/api${path}`, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || `${NAMES[platform]} answered ${res.status}`);
    return j;
  }
  const li = (path, opts) => other('linkedin', path, opts);
  /** Posts of every shown Facebook/Reddit scheduler, plus what could not be loaded. */
  async function loadSocial(path) {
    const got = await Promise.all(SOCIAL.filter(shows).map((p) => other(p, path).then((list) => ({ list }), (e) => ({ list: [], error: `${NAMES[p]} posts could not be loaded: ${e.message}` }))));
    return { list: got.flatMap((g) => g.list), errors: got.map((g) => g.error).filter(Boolean) };
  }
  const socialErrors = () => (data.soErrors || []).map((e) => `<p class="small muted">${esc(e)}</p>`).join('');
  const liUrl = (urn) => (urn ? `https://www.linkedin.com/feed/update/${encodeURIComponent(urn)}/` : '');
  const liThumb = (p) => {
    if (p.status === 'published' || p.type !== 'image') return ''; // media is deleted from the server once LinkedIn has it
    try { const m = JSON.parse(p.media_json || '[]')[0]; return m ? `/linkedin/api/media/${Number(m.id)}` : ''; } catch { return ''; }
  };

  const today = () => keyOf(new Date());
  let month = null; // first day of the month on screen
  let selected = today();
  let mode = store.get('cal_mode', 'month');
  let plat = multi ? store.get('cal_platform', 'all') : PLATS[0];
  if (plat !== 'all' && !PLATS.includes(plat)) plat = 'all';
  let data = { posts: [], instagram: [], linkedin: [], social: [] };

  /** "#calendar/linkedin" (e.g. from the LinkedIn app) opens the home calendar filtered to that platform. */
  function readHashPlatform() {
    if (!multi) return;
    const [base, p] = location.hash.slice(1).split('/');
    if (base === HASH && PLATFORMS[p]) plat = p;
  }
  function setPlatform(p) {
    plat = p;
    store.set('cal_platform', p);
    history.replaceState(null, '', `#${HASH}/${p}`);
    views.posts();
  }
  const shows = (p) => PLATS.includes(p) && (plat === 'all' || plat === p);

  /** A sensible default time for a new post on a given day: 10:00, or the next full hour if that has passed. */
  function defaultTime(k) {
    const d = dayOf(k);
    d.setHours(10, 0, 0, 0);
    if (d.getTime() > Date.now() + 10 * 60_000) return d.getTime();
    const n = new Date();
    n.setMinutes(0, 0, 0);
    n.setHours(n.getHours() + 1);
    return keyOf(n) === k ? n.getTime() : null;
  }
  const isPast = (k) => k < today();

  const fromIg = (p) => ({
    platform: 'instagram', kind: 'post', id: p.id, at: p.status === 'published' && p.published_at ? p.published_at : p.scheduled_at, status: p.status, type: p.type,
    caption: p.caption, thumb: p.media[0]?.kind === 'image' ? p.media[0].url : '', video: p.media[0]?.kind === 'video' ? p.media[0].url : '',
    error: p.error, post: p, permalink: p.instagram?.permalink || '', likes: p.instagram?.likes, comments: p.instagram?.comments,
  });
  const fromLi = (p) => ({
    platform: 'linkedin', kind: 'li', id: p.id, at: p.status === 'published' && p.published_at ? p.published_at : p.when_at, status: p.status, type: p.type,
    caption: p.text, thumb: liThumb(p), error: p.error, post: p, permalink: liUrl(p.urn), account: p.account_name,
  });

  const fromSo = (p) => ({
    platform: p.platform, kind: 'so', id: p.id, at: p.status === 'published' && p.published_at ? p.published_at : p.scheduled_at, status: p.status, type: p.type,
    caption: p.title || p.text || p.link, thumb: p.media[0]?.kind === 'image' ? p.media[0].url : '', video: p.media[0]?.kind === 'video' ? p.media[0].url : '',
    error: p.error, post: p, permalink: p.permalink || '', account: p.target,
  });

  /** Everything shown on the calendar, as one list: posts made here, posts made directly on Instagram, and the other platforms' posts. */
  function items() {
    const out = [];
    if (shows('instagram')) {
      out.push(...data.posts.map(fromIg));
      for (const m of data.instagram) out.push({ platform: 'instagram', kind: 'ig', id: m.id, at: m.at, status: 'instagram', type: m.type, caption: m.caption, thumb: m.thumb, permalink: m.permalink, likes: m.likes, comments: m.comments });
    }
    if (shows('linkedin')) out.push(...data.linkedin.map(fromLi));
    out.push(...data.social.map(fromSo));
    return out.sort((a, b) => a.at - b.at);
  }
  const byDay = () => {
    const map = new Map();
    for (const it of items()) {
      const k = keyOf(new Date(it.at));
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(it);
    }
    return map;
  };
  const find = (kind, id) => items().find((it) => it.kind === kind && String(it.id) === String(id));

  function gridDays() {
    const first = new Date(month);
    const start = new Date(first);
    start.setDate(1 - ((first.getDay() + 6) % 7)); // weeks start on Monday
    return Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  }

  /** The home calendar sends "#posts/new/2026-11-20" or "#posts/edit/12" here: open that day, then the post form. */
  function takeDeepLink() {
    if (multi) return null;
    const [base, act, arg] = location.hash.slice(1).split('/');
    if (base !== 'posts' || (act !== 'new' && act !== 'edit')) return null;
    history.replaceState(null, '', '#posts');
    if (act === 'new' && /^\d{4}-\d{2}-\d{2}$/.test(arg || '')) {
      selected = arg;
      const d = dayOf(arg);
      month = new Date(d.getFullYear(), d.getMonth(), 1);
    }
    return { act, arg };
  }
  async function followDeepLink(link) {
    if (!link) return;
    if (link.act === 'new') return igNew(selected, (!isPast(selected) && defaultTime(selected)) || undefined);
    const p = data.posts.find((x) => String(x.id) === link.arg) || (await api('/posts')).find((x) => String(x.id) === link.arg);
    if (p && ['scheduled', 'failed', 'review'].includes(p.status)) igEdit(p);
  }

  views.posts = async () => {
    const g = D.gen();
    readHashPlatform();
    const link = takeDeepLink();
    if (!month) { const n = new Date(); month = new Date(n.getFullYear(), n.getMonth(), 1); }
    if (mode === 'list') { await renderList(g); return followDeepLink(link); }
    const days = gridDays();
    const from = days[0].getTime();
    const to = new Date(days[41].getFullYear(), days[41].getMonth(), days[41].getDate() + 1).getTime();
    const [ig, lin, so] = await Promise.all([
      shows('instagram') ? api(`/calendar?from=${from}&to=${to}`) : { posts: [], instagram: [] },
      shows('linkedin') ? li(`/calendar?from=${from}&to=${to}`).then((r) => ({ list: r }), (e) => ({ list: [], error: e.message })) : { list: [] },
      loadSocial(`/calendar?from=${from}&to=${to}`),
    ]);
    if (g !== D.gen()) return;
    data = { ...ig, linkedin: lin.list, liError: lin.error, social: so.list, soErrors: so.errors };
    renderMonth(days);
    D.setRefresh(setInterval(() => D.visible() && !modalOpen() && !$('.cal-chip.dragging') && run(views.posts)(), 60000));
    await followDeepLink(link);
  };

  /** New post on a day: straight to the right composer, or ask which platform when showing both. */
  function newPost(k, anchor) {
    const at = defaultTime(k) ?? undefined;
    const ig = () => igNew(k, at);
    const go = { instagram: ig, linkedin: () => location.assign(`/linkedin/?date=${encodeURIComponent(k)}`) };
    for (const p of SOCIAL) go[p] = () => location.assign(`/${p}/#new/${k}`);
    const list = PLATS.filter(shows);
    if (list.length === 1) return go[list[0]]();
    popover(anchor, [{ cap: 'Schedule a post on' }, ...list.map((p) => ({ icon: ICONS[p], svg: logo(p), label: NAMES[p], onClick: go[p] }))]);
  }

  function header(extra = '') {
    return `<div class="cal-head">
      ${mode === 'month' ? `<div class="cal-nav">
        <button class="icon-btn" type="button" id="cal-prev" aria-label="Previous month">${ic('right')}</button>
        <h2 id="cal-title">${month.toLocaleDateString([], { month: 'long', year: 'numeric' })}</h2>
        <button class="icon-btn" type="button" id="cal-next" aria-label="Next month">${ic('right')}</button>
        <button class="btn small" type="button" id="cal-today">Today</button>
      </div>` : '<div class="cal-nav"><h2>All posts</h2></div>'}
      ${multi ? `<div class="seg" role="tablist" aria-label="Platform">
        ${Object.entries(PLATFORMS).map(([k, l]) => `<button type="button" role="tab" data-plat="${k}" aria-selected="${plat === k}" class="${plat === k ? 'on' : ''}">${k === 'all' ? '' : logo(k)}${l}</button>`).join('')}
      </div>` : ''}
      <div class="seg" role="tablist" aria-label="View">
        <button type="button" role="tab" data-mode="month" aria-selected="${mode === 'month'}" class="${mode === 'month' ? 'on' : ''}">${ic('calendar')}Month</button>
        <button type="button" role="tab" data-mode="list" aria-selected="${mode === 'list'}" class="${mode === 'list' ? 'on' : ''}">${ic('activity')}List</button>
      </div>
      ${extra}
      <button class="btn primary" id="cal-new" type="button">${ic('plus')}Schedule post</button>
    </div>`;
  }
  function bindHeader() {
    $$('[data-mode]').forEach((b) => (b.onclick = () => { mode = b.dataset.mode; store.set('cal_mode', mode); views.posts(); }));
    $$('[data-plat]').forEach((b) => (b.onclick = () => setPlatform(b.dataset.plat)));
    $('#cal-new').onclick = (e) => newPost(isPast(selected) || !defaultTime(selected) ? today() : selected, e.currentTarget);
    if ($('#cal-prev')) {
      $('#cal-prev').onclick = () => { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); views.posts(); };
      $('#cal-next').onclick = () => { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); views.posts(); };
      $('#cal-today').onclick = () => { const n = new Date(); month = new Date(n.getFullYear(), n.getMonth(), 1); selected = today(); views.posts(); };
    }
  }

  const movable = (it) => (it.kind === 'post' || it.kind === 'li' || it.kind === 'so') && (it.status === 'scheduled' || it.status === 'failed' || it.status === 'review');
  const pf = (it) => (multi ? logo(it.platform, NAMES[it.platform]) : '');
  const chip = (it) => {
    const st = STATUS[it.status];
    return `<div class="cal-chip st-${it.status}" ${movable(it) ? 'draggable="true"' : ''} data-kind="${it.kind}" data-id="${esc(it.id)}"
      title="${esc(`${multi ? PLATFORMS[it.platform] + ' · ' : ''}${st.label} · ${time(it.at)} · ${typeLabel(it)}${it.account ? ' · ' + it.account : ''}${it.caption ? ' · ' + it.caption.slice(0, 80) : ''}`)}" tabindex="0">
      ${pf(it)}<span class="cal-st">${ic(st.icon)}</span><span class="cal-time">${time(it.at)}</span><span class="cal-cap">${esc((it.caption || typeLabel(it)).split('\n')[0])}</span></div>`;
  };

  function renderMonth(days) {
    const map = byDay();
    const m = month.getMonth();
    const inMonth = items().filter((it) => new Date(it.at).getMonth() === m && new Date(it.at).getFullYear() === month.getFullYear());
    const count = (s) => inMonth.filter((it) => it.status === s).length;
    const perPlat = (p) => inMonth.filter((it) => it.platform === p).length;
    const dows = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString([], { weekday: 'short' }));
    if (keyOf(dayOf(selected)).slice(0, 7) !== keyOf(month).slice(0, 7) && !days.some((d) => keyOf(d) === selected)) selected = keyOf(month);
    const sum = [
      ...(multi && plat === 'all' ? PLATS.map((p) => perPlat(p) ? `<span class="cal-key">${logo(p)}${perPlat(p)} ${PLATFORMS[p]}</span>` : '') : []),
      ...['scheduled', 'ready', 'draft', 'published', 'instagram', 'failed'].map((s) => count(s) ? `<span class="cal-key st-${s}"><span class="cal-st">${ic(STATUS[s].icon)}</span>${count(s)} ${s === 'instagram' ? 'on Instagram' : STATUS[s].label.toLowerCase()}</span>` : ''),
    ].join('');
    main.innerHTML = `
      <div class="stack">
        <section class="card cal">
          ${header(`<div class="cal-sum">${sum}</div>`)}
          ${data.error ? `<p class="small muted">Posts made directly on Instagram could not be loaded: ${esc(data.error)}</p>` : ''}
          ${data.liError ? `<p class="small muted">LinkedIn posts could not be loaded: ${esc(data.liError)}</p>` : ''}
          ${socialErrors()}
          <div class="cal-grid" role="grid" aria-labelledby="cal-title">
            ${dows.map((d) => `<div class="cal-dow" role="columnheader">${esc(d)}</div>`).join('')}
            ${days.map((d) => {
              const k = keyOf(d);
              const list = map.get(k) || [];
              const cls = [d.getMonth() !== m && 'other', k === today() && 'today', isPast(k) && 'past', k === selected && 'sel'].filter(Boolean).join(' ');
              return `<div class="cal-day ${cls}" role="gridcell" data-day="${k}" aria-label="${esc(d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }))}, ${list.length} post${list.length === 1 ? '' : 's'}">
                <div class="cal-dhead"><button type="button" class="cal-dnum" data-select="${k}">${d.getDate()}</button>
                  ${!isPast(k) && defaultTime(k) ? `<button type="button" class="cal-add" data-add="${k}" aria-label="Schedule a post on ${esc(d.toLocaleDateString([], { day: 'numeric', month: 'long' }))}">${ic('plus')}</button>` : ''}</div>
                <div class="cal-items">${list.slice(0, 3).map(chip).join('')}${list.length > 3 ? `<button type="button" class="cal-more" data-select="${k}">+${list.length - 3} more</button>` : ''}</div>
                <div class="cal-dots" aria-hidden="true">${list.slice(0, 4).map((it) => (multi ? `<span class="cal-mark st-${it.status}">${logo(it.platform)}</span>` : `<i class="st-${it.status}"></i>`)).join('')}</div>
              </div>`;
            }).join('')}
          </div>
          <p class="cal-tip small muted">Click a day to see its posts, or <b>+</b> to schedule one. Drag a scheduled post to another day to move it (it keeps its time).${multi ? '' : ''}</p>
        </section>
        <section class="card" id="cal-agenda"></section>
      </div>`;
    bindHeader();
    renderAgenda(map);
    bindGrid(map);
  }

  const editBtn = (it) => {
    if (it.kind === 'li' && it.status === 'draft') return `<button class="btn small primary" type="button" data-approve="${Number(it.id)}">Approve</button><a class="btn small" href="/linkedin/?edit=${Number(it.id)}">Edit</a>`;
    if (it.kind === 'so' && it.status === 'ready') return `<a class="btn small primary" href="/${it.platform}/#ready">Post it</a>`;
    if (!movable(it)) return '';
    const label = it.status === 'failed' ? 'Retry / edit' : 'Edit';
    if (it.kind === 'so') return `<a class="btn small" href="/${it.platform}/#edit/${Number(it.id)}">${label}</a>`;
    return it.kind === 'li' ? `<a class="btn small" href="/linkedin/?edit=${Number(it.id)}">${label}</a>` : `<button class="btn small" type="button" data-edit="${it.id}">${label}</button>`;
  };

  function renderAgenda(map) {
    const box = $('#cal-agenda');
    const list = map.get(selected) || [];
    const d = dayOf(selected);
    box.innerHTML = `
      <div class="card-head"><div><h2>${esc(d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }))}</h2><p>${list.length ? `${list.length} post${list.length === 1 ? '' : 's'}` : 'Nothing planned on this day.'}</p></div>
        ${!isPast(selected) && defaultTime(selected) ? `<button class="btn" type="button" id="ag-new">${ic('plus')}Schedule on this day</button>` : ''}</div>
      ${list.map((it) => `
        <div class="ag-row">
          <span class="ag-thumb">${it.thumb ? `<img src="${esc(it.thumb)}" alt="" loading="lazy">` : it.video ? `<video src="${esc(it.video)}" muted preload="metadata"></video>` : multi ? logo(it.platform) : ic(ICONS[it.platform])}</span>
          <div class="grow">
            <div class="ag-top"><b>${time(it.at)}</b>${multi ? `<span class="cal-key">${logo(it.platform)}${PLATFORMS[it.platform]}</span>` : ''}<span class="muted">${esc(typeLabel(it))}${it.account ? ` · ${esc(it.account)}` : ''}</span><span class="cal-key st-${it.status}"><span class="cal-st">${ic(STATUS[it.status].icon)}</span>${STATUS[it.status].label}</span>
              ${it.likes !== undefined && it.likes !== null ? `<span class="muted small">${D.num(it.likes)} likes · ${D.num(it.comments)} comments</span>` : ''}</div>
            <div class="ag-cap">${esc(it.caption || 'No caption')}</div>
            ${it.error ? `<div class="small error">${esc(it.error)}</div>` : ''}
          </div>
          <div class="cal-actions">
            ${editBtn(it)}
            ${it.permalink ? `<a class="btn small" href="${esc(it.permalink)}" target="_blank" rel="noopener noreferrer">View ↗</a>` : ''}
            ${it.kind !== 'ig' && it.status !== 'publishing' ? `<button class="btn small danger" type="button" data-del="${it.kind}:${it.id}:${it.platform}" aria-label="Delete">${ic('trash')}</button>` : ''}
          </div>
        </div>`).join('')}`;
    if ($('#ag-new')) $('#ag-new').onclick = (e) => newPost(selected, e.currentTarget);
    bindPostActions(box);
  }

  function bindPostActions(box) {
    $$('[data-edit]', box).forEach((b) => (b.onclick = () => igEdit(data.posts.find((p) => p.id == b.dataset.edit))));
    $$('[data-approve]', box).forEach((b) => (b.onclick = run(async () => {
      const r = await li(`/auto/drafts/${b.dataset.approve}/approve`, { method: 'POST' });
      toast(`Approved. It will post ${new Date(r.when_at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`);
      await views.posts();
      changed();
    })));
    $$('[data-del]', box).forEach((b) => (b.onclick = run(async () => {
      const [kind, id, platform] = b.dataset.del.split(':');
      const where = NAMES[platform];
      if (!confirm(`Remove this post from the calendar? A post that is already published stays on ${where}.`)) return;
      if (kind !== 'post') await other(platform, `/posts/${id}`, { method: 'DELETE' });
      else await api(`/posts/${id}`, { method: 'DELETE' });
      toast('Post removed');
      await views.posts();
      changed();
    })));
  }

  function bindGrid(map) {
    const grid = $('.cal-grid');
    const select = (k) => {
      selected = k;
      $$('.cal-day', grid).forEach((c) => c.classList.toggle('sel', c.dataset.day === k));
      renderAgenda(map);
      if (innerWidth <= 700) $('#cal-agenda').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    grid.addEventListener('click', (e) => {
      const add = e.target.closest('[data-add]');
      if (add) return newPost(add.dataset.add, add);
      const c = e.target.closest('.cal-chip');
      if (c) {
        const it = find(c.dataset.kind, c.dataset.id);
        if (it && movable(it)) {
          if (it.kind === 'so') return location.assign(`/${it.platform}/#edit/${Number(it.id)}`);
          if (it.kind === 'li') return location.assign(`/linkedin/?edit=${Number(it.id)}`);
          return igEdit(it.post);
        }
      }
      const day = e.target.closest('[data-day]');
      if (day) select(day.dataset.day);
    });
    grid.addEventListener('keydown', (e) => {
      const c = e.target.closest('.cal-chip');
      if (c && e.key === 'Enter') c.click();
    });
    // Drag a scheduled post onto another day: same time of day, new date.
    let drag = null;
    grid.addEventListener('dragstart', (e) => {
      const c = e.target.closest('.cal-chip[draggable]');
      if (!c) return;
      drag = find(c.dataset.kind, c.dataset.id);
      c.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `${c.dataset.kind}:${c.dataset.id}`);
    });
    grid.addEventListener('dragend', () => { drag = null; $$('.cal-chip.dragging, .cal-day.drop', grid).forEach((x) => x.classList.remove('dragging', 'drop')); });
    grid.addEventListener('dragover', (e) => {
      const day = e.target.closest('.cal-day');
      if (!drag || !day || isPast(day.dataset.day)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      $$('.cal-day.drop', grid).forEach((x) => x !== day && x.classList.remove('drop'));
      day.classList.add('drop');
    });
    grid.addEventListener('drop', (e) => {
      const day = e.target.closest('.cal-day');
      const it = drag;
      if (!day || !it || isPast(day.dataset.day)) return;
      e.preventDefault();
      const old = new Date(it.at);
      const next = dayOf(day.dataset.day);
      next.setHours(old.getHours(), old.getMinutes(), 0, 0);
      let at = next.getTime();
      let note = '';
      if (at < Date.now() + 2 * 60_000) {
        const n = new Date(Date.now() + 15 * 60_000);
        n.setMinutes(Math.ceil(n.getMinutes() / 15) * 15, 0, 0);
        at = n.getTime();
        note = ` at ${time(at)} (that time had already passed)`;
      }
      if (keyOf(new Date(at)) === keyOf(old) && Math.abs(at - it.at) < 60_000) return;
      run(async () => {
        if (it.kind === 'li') await li(`/posts/${it.id}/reschedule`, { method: 'POST', body: { whenAt: at } });
        else if (it.kind === 'so') await other(it.platform, `/posts/${it.id}/reschedule`, { method: 'POST', body: { scheduled_at: at } });
        else await api(`/posts/${it.id}/reschedule`, { method: 'POST', body: { scheduled_at: at } });
        toast(`Moved to ${new Date(at).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}${note}`);
        selected = keyOf(new Date(at));
        await views.posts();
        changed();
      })();
    });
  }

  async function renderList(g) {
    const [igPosts, lin, so] = await Promise.all([
      shows('instagram') ? api('/posts') : [],
      shows('linkedin') ? li('/posts').then((r) => ({ list: r.filter((p) => p.status !== 'draft') }), (e) => ({ list: [], error: e.message })) : { list: [] },
      loadSocial('/posts'),
    ]);
    if (g !== D.gen()) return;
    data = { posts: igPosts, instagram: [], linkedin: lin.list, liError: lin.error, social: so.list, soErrors: so.errors };
    const upcoming = (it) => it.status === 'scheduled' || it.status === 'review' || it.status === 'ready' || it.status === 'publishing';
    const rows = [...igPosts.map(fromIg), ...lin.list.map(fromLi), ...so.list.map(fromSo)]
      .sort((a, b) => (upcoming(a) !== upcoming(b) ? (upcoming(a) ? -1 : 1) : upcoming(a) ? a.at - b.at : b.at - a.at));
    const pill = (it) => `<span class="cal-key st-${it.status}"><span class="cal-st">${ic(STATUS[it.status].icon)}</span>${STATUS[it.status].label}</span>`;
    main.innerHTML = `
      <section class="card cal">
        ${header()}
        ${lin.error ? `<p class="small muted">LinkedIn posts could not be loaded: ${esc(lin.error)}</p>` : ''}
        ${socialErrors()}
        ${rows.length ? `<div class="table-wrap"><table>
          <tr><th>Media</th>${multi ? '<th>Platform</th>' : ''}<th>Type</th><th>Caption</th><th>When</th><th>Status</th><th></th></tr>
          ${rows.map((it) => `<tr>
            <td><span class="ag-thumb">${it.thumb ? `<img src="${esc(it.thumb)}" alt="" loading="lazy">` : it.video ? `<video src="${esc(it.video)}" muted preload="metadata"></video>` : multi ? logo(it.platform) : ic(ICONS[it.platform])}</span></td>
            ${multi ? `<td><span class="cal-key">${logo(it.platform)}${PLATFORMS[it.platform]}</span>${it.account ? `<div class="small muted">${esc(it.account)}</div>` : ''}</td>` : ''}
            <td>${esc(typeLabel(it))}${it.platform === 'instagram' && it.post.media.length > 1 ? ` · ${it.post.media.length}` : ''}</td>
            <td class="clip">${esc(String(it.caption || '').slice(0, 140))}${String(it.caption || '').length > 140 ? '…' : ''}</td>
            <td style="white-space:nowrap">${D.when(it.at)}</td>
            <td>${pill(it)}${it.error ? `<div class="small error">${esc(it.error)}</div>` : ''}</td>
            <td><div class="cal-actions">${editBtn(it)}${it.status !== 'publishing' ? `<button class="btn small danger" data-del="${it.kind}:${it.id}:${it.platform}" type="button" aria-label="Delete">${ic('trash')}</button>` : ''}</div></td>
          </tr>`).join('')}</table></div>` : '<div class="empty">Nothing scheduled yet.</div>'}
      </section>`;
    bindHeader();
    bindPostActions(main);
    D.setRefresh(setInterval(() => D.visible() && !modalOpen() && run(views.posts)(), 30000));
  }
})();

/* Autopilot launcher: login, then one card per mini app with live numbers, plus what needs attention and what is coming up. */
(() => {
  // Old bookmarks like "/#inbox" or "/#posts" pointed at the single Instagram dashboard: send them to the right mini app.
  const h = location.hash.slice(1).split('/')[0];
  if (h === 'posts') return location.replace('/scheduler/' + location.hash);
  if (['overview', 'rules', 'flows', 'flow', 'inbox', 'insights', 'activity', 'settings'].includes(h)) return location.replace('/dm/' + location.hash);

  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString();
  const P = {
    chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    whatsapp: '<path d="M3 21l1.7-4.6A8.5 8.5 0 1 1 8 19.6z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1.2-1.4-2-1-1 .8a4 4 0 0 1-2.1-2.1l.8-1-1-2z"/>',
    linkedin: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 10v7M8 7v.01M12 17v-4a2 2 0 0 1 4 0v4M12 10v7"/>',
    facebook: '<path d="M14 21v-7h3l.5-4H14V8a1.5 1.5 0 0 1 1.5-1.5H18V3h-3a5 5 0 0 0-5 5v2H7v4h3v7z"/>',
    reddit: '<path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 21l2.1-5.4A8.5 8.5 0 1 1 21 11.5z"/><path d="M12.5 15.5v-7m-3 3 3-3 3 3"/>',
    arrow: '<path d="M5 12h14m-7-7 7 7-7 7"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>', users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 4.3a4 4 0 0 1 0 7.4M18.5 14.6A7 7 0 0 1 22 21"/>', grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>', logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    swap: '<path d="M7 4 3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7"/>',
    refresh: '<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16m0 5v-5h5M3 12a9 9 0 0 1 15.5-6.2L21 8m0-5v5h-5"/>',
    check: '<path d="M20 6 9 17l-5-5"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>', right: '<path d="m9 18 6-6-6-6"/>', plus: '<path d="M5 12h14M12 5v14"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3-3-9 9"/>',
    activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>', trash: '<path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    spark: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 17l.8 2.2L22 20l-2.2.8L19 23l-.8-2.2L16 20l2.2-.8z"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    pen: '<path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/><path d="M2 2l7.6 7.6"/><circle cx="11" cy="11" r="2"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/>',
  };
  const ic = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${P[n] || ''}</svg>`;
  const LOGO = '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M13.5 1.5 4 13.2h6.2L9 22.5l10-12.4h-6.3z" fill="url(#g-bolt)" stroke="url(#g-bolt)" stroke-width="1.2" stroke-linejoin="round"/></svg>';
  document.querySelectorAll('[data-logo]').forEach((el) => (el.innerHTML = LOGO));
  document.querySelectorAll('[data-ic]').forEach((el) => (el.innerHTML = ic(el.dataset.ic)));

  async function get(url) {
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  }
  const safe = (p) => p.catch(() => null); // one app being down must not blank the whole home page

  const relDay = (ms) => {
    const d = new Date(ms), now = new Date();
    const day = (x) => Math.floor((x - x.getTimezoneOffset() * 60000) / 864e5);
    const diff = day(d) - day(now);
    const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return diff === 0 ? `Today, ${t}` : diff === 1 ? `Tomorrow, ${t}` : `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}, ${t}`;
  };
  const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

  // ---------- calendar host ----------
  // calendar.js runs on the Instagram dashboard's helpers; these are the few it needs, for the home page.
  let toastTimer;
  function toast(msg, bad = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (bad ? ' bad' : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 3500);
  }
  let pop = null;
  const closePop = () => { pop?.remove(); pop = null; };
  function popover(anchor, items) {
    closePop();
    pop = document.createElement('div');
    pop.className = 'pop';
    pop.setAttribute('role', 'menu');
    pop.innerHTML = items.map((it, i) => (it.cap ? `<div class="cap">${esc(it.cap)}</div>` : `<button role="menuitem" type="button" data-i="${i}">${it.svg || (it.icon ? ic(it.icon) : '')}${esc(it.label)}</button>`)).join('');
    document.body.appendChild(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.right - pop.offsetWidth)) + 'px';
    pop.style.top = Math.min(r.bottom + 8, innerHeight - pop.offsetHeight - 8) + 'px';
    pop.querySelectorAll('button[data-i]').forEach((b) => (b.onclick = () => { const it = items[Number(b.dataset.i)]; closePop(); it.onClick(); }));
    pop.querySelector('button')?.focus();
  }
  document.addEventListener('mousedown', (e) => { if (pop && !pop.contains(e.target)) closePop(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePop(); });
  addEventListener('resize', closePop);
  async function api(path, opts = {}) {
    const r = await fetch('/api' + path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) showLogin();
    if (!r.ok) throw new Error(j.error || 'Something went wrong');
    return j;
  }
  let calTimer;
  const calViews = {};
  window.CALHOST = {
    $, $$: (sel, root = document) => [...root.querySelectorAll(sel)], esc, ic, api, toast, popover, views: calViews,
    run: (fn) => (...a) => Promise.resolve().then(() => fn(...a)).catch((e) => toast(e.message, true)),
    main: document.getElementById('calendar'),
    POST_TYPES: { IMAGE: 'Photo', CAROUSEL: 'Carousel', REELS: 'Reel', STORIES: 'Story' },
    gen: () => 0, setRefresh: (t) => { clearInterval(calTimer); calTimer = t; }, visible: () => document.visibilityState === 'visible',
    num, when: (ms) => (ms ? new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—'),
    calendar: {
      platforms: ['instagram', 'linkedin'],
      hashBase: 'calendar',
      // Instagram posts are created and edited in the Instagram Scheduler, which opens its form from these links.
      igNew: (day) => location.assign(`/scheduler/#posts/new/${day}`),
      igEdit: (post) => location.assign(`/scheduler/#posts/edit/${post.id}`),
      onChange: () => { render(); renderStudio(); },
    },
  };
  async function loadCalendar() {
    if (!calViews.posts) return lockedCalendar();
    try { await calViews.posts(); } catch (e) { $('#calendar').innerHTML = `<div class="panel empty">${esc(e.message)}</div>`; }
  }


  // ---------- AI content studio (LinkedIn) ----------
  async function li(path, opts = {}) {
    const r = await fetch('/linkedin/api' + path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Something went wrong (${r.status})`);
    return j;
  }
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const slotLabel = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const localInput = (ms) => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
  let studio = null;       // GET /linkedin/api/auto
  let written = [];        // posts written from an idea, not saved yet: [{ text }]
  let nextSlot = null;
  let busy = '';           // 'write' | 'plan' | ''
  let planNote = null;     // [cls, text]

  async function refreshAfterChange() {
    await Promise.all([renderStudio(), calViews.posts?.().catch(() => {}), render()]);
  }

  async function renderStudio() {
    if (!on('linkedin')) return;
    const body = $('#studio-body');
    let accounts;
    try {
      [studio, accounts] = await Promise.all([li('/auto'), li('/accounts')]);
    } catch (e) {
      $('#studio-tools').innerHTML = '';
      body.innerHTML = `<div class="empty">The AI studio could not load: ${esc(e.message)}</div>`;
      return;
    }
    const cfg = studio.config;
    const account = accounts.find((a) => a.id === cfg.accountId);
    const live = accounts.filter((a) => !a.expired);
    const writeReady = studio.keySet && !!account;
    const planReady = writeReady && cfg.days.length && cfg.times.length;
    const autoReady = planReady && !!cfg.topics;

    $('#studio-tools').innerHTML = `
      <label class="switch" title="${autoReady ? '' : 'Finish the setup to turn on Autopilot'}"><input type="checkbox" id="ap-on" ${cfg.enabled ? 'checked' : ''} ${autoReady ? '' : 'disabled'}><span class="track"></span>Autopilot</label>
      <select id="ap-mode" aria-label="Before posting" style="width:auto" ${planReady ? '' : 'disabled'}>
        <option value="approve" ${cfg.mode !== 'auto' ? 'selected' : ''}>Ask me before posting</option>
        <option value="auto" ${cfg.mode === 'auto' ? 'selected' : ''}>Post automatically</option>
      </select>
      <a class="btn ghost small" href="/linkedin/auto.html#setup">${ic('settings')}Settings</a>`;

    // What is still missing, in order.
    const steps = [
      [live.length > 0, 'Connect a LinkedIn account', '/linkedin/accounts.html'],
      [studio.keySet, 'Add your Anthropic API key', '/linkedin/auto.html#setup'],
      [!!account, 'Choose which account the AI posts as', '/linkedin/auto.html#setup'],
      [!!(cfg.days.length && cfg.times.length), 'Pick your posting days and times', '/linkedin/auto.html#setup'],
      [!!cfg.topics, 'Describe your topics, audience and voice', '/linkedin/auto.html#setup'],
    ];
    const setup = steps.some(([done]) => !done) ? `
      <div class="box">
        <h3>${ic('settings')}Finish setting up (${steps.filter(([d]) => d).length} of ${steps.length} done)</h3>
        <div class="setup">${steps.map(([done, label, href]) => `<a class="row" href="${href}"><span class="dot ${done ? 'done' : 'warn'}">${ic(done ? 'check' : 'alert')}</span><span class="txt"><b>${esc(label)}</b></span>${done ? '' : ic('arrow')}</a>`).join('')}</div>
      </div>` : '';

    const slots = cfg.days.length && cfg.times.length
      ? `${cfg.days.map((d) => DAYS[d]).join(', ')} at ${cfg.times.join(', ')} (${esc(cfg.tz)})` : 'no posting days yet';
    const drafts = studio.drafts || [];

    body.innerHTML = `
      ${setup}
      <div class="studio-grid" ${setup ? 'style="margin-top:16px"' : ''}>
        <div class="box">
          <h3>${ic('pen')}Write a post</h3>
          <label class="field">What do you want to post about?
            <textarea id="idea" placeholder="e.g. 3 lessons from launching my side project in 30 days" ${writeReady ? '' : 'disabled'}></textarea></label>
          <div class="acts">
            <button class="btn ai" type="button" id="write" ${writeReady && !busy ? '' : 'disabled'}>${busy === 'write' ? '<span class="spin"></span>Writing…' : `${ic('spark')}Write with AI`}</button>
            <select id="versions" aria-label="How many versions" style="width:auto" ${writeReady ? '' : 'disabled'}>
              <option value="1">1 version</option><option value="2">2 versions</option><option value="3">3 versions</option>
            </select>
          </div>
          ${busy === 'write' ? '<p class="note">Claude is writing in your voice. This can take up to a minute.</p>' : ''}
          <div id="written">${written.map((w, i) => `
            <div class="draft-card" data-w="${i}">
              <textarea aria-label="Post text ${i + 1}" data-text="${i}">${esc(w.text)}</textarea>
              <div class="draft-meta"><span>${written.length > 1 ? `Version ${i + 1}` : 'Edit anything before saving'}</span><span data-count="${i}">${w.text.length} / 3000</span></div>
              <div class="acts">
                ${nextSlot ? `<button class="btn primary small" type="button" data-next="${i}">${ic('calendar')}Schedule · ${esc(slotLabel(nextSlot))}</button>` : ''}
                <button class="btn small" type="button" data-pickopen="${i}">${ic('calendar')}Pick a time</button>
                <button class="btn small" type="button" data-draft="${i}">Save as draft</button>
                <button class="btn small ghost" type="button" data-drop="${i}">Discard</button>
              </div>
              <div class="pick" data-pick="${i}" hidden>
                <input type="datetime-local" data-when="${i}" value="${localInput(Date.now() + 2 * 3600e3)}" min="${localInput(Date.now() + 5 * 60e3)}">
                <button class="btn primary small" type="button" data-at="${i}">Schedule</button>
              </div>
            </div>`).join('')}</div>
        </div>

        <div class="box">
          <h3>${ic('calendar')}Plan ahead</h3>
          <p class="note">Fills your empty slots (${slots}) with posts and adds them to the calendar. ${cfg.mode === 'auto' ? '<b>They will publish by themselves.</b>' : '<b>You approve each one before it posts.</b>'}</p>
          <label class="field">Theme for this period <span class="muted small" style="font-weight:400">(optional)</span>
            <input id="brief" placeholder="e.g. Hiring for our new team, product launch on the 25th" ${planReady ? '' : 'disabled'}></label>
          <div class="acts">
            <select id="horizon" aria-label="How far ahead" style="width:auto" ${planReady ? '' : 'disabled'}>
              <option value="7">Next 7 days</option><option value="14">Next 14 days</option><option value="30">Next 30 days</option>
            </select>
            <button class="btn ai" type="button" id="plan" ${planReady && !busy ? '' : 'disabled'}>${busy === 'plan' ? '<span class="spin"></span>Planning…' : `${ic('spark')}Plan &amp; add to calendar`}</button>
          </div>
          ${busy === 'plan' ? '<p class="note">Writing a post for every empty slot. This can take a minute or two.</p>' : ''}
          ${planNote ? `<p class="note ${planNote[0]}">${esc(planNote[1])}</p>` : ''}
          <p class="note">${cfg.enabled ? `Autopilot is <b>on</b>: every 30 minutes it fills empty slots in the next ${cfg.horizonDays} days.` : 'Autopilot is off: posts are only written when you ask.'}
            ${studio.last ? ` Last run ${esc(new Date(studio.last.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}: ${studio.last.ok ? `${studio.last.created || 0} added${studio.last.note ? ` (${esc(studio.last.note)})` : ''}` : `<span style="color:var(--bad)">${esc(studio.last.error)}</span>`}.` : ''}</p>
        </div>
      </div>

      ${drafts.length ? `
      <div class="box" style="margin-top:16px">
        <div class="acts" style="justify-content:space-between"><h3>${ic('edit')}Waiting for your approval (${drafts.length})</h3>
          <button class="btn primary small" type="button" id="approve-all">${ic('check')}Approve all</button></div>
        <div class="queue">${drafts.slice(0, 6).map((d) => `
          <div class="qrow"><span class="when">${esc(slotLabel(d.when_at))}</span><span class="txt">${esc(clip(d.text, 160))}</span>
            <span class="acts"><button class="btn small primary" type="button" data-approve="${Number(d.id)}">Approve</button><a class="btn small" href="/linkedin/?edit=${Number(d.id)}">Edit</a></span></div>`).join('')}
          ${drafts.length > 6 ? `<a class="note" href="/linkedin/auto.html">+${drafts.length - 6} more in Auto content</a>` : ''}
        </div>
      </div>` : ''}`;
    bindStudio(cfg);
  }

  function bindStudio(cfg) {
    const act = (fn) => async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try { await fn(b); } catch (err) { toast(err.message, true); } finally { b.disabled = false; }
    };
    const saveCfg = async (patch) => {
      await li('/auto', { method: 'PUT', body: { config: { ...cfg, ...patch } } });
      await renderStudio();
    };
    $('#ap-on')?.addEventListener('change', async (e) => {
      try { await saveCfg({ enabled: e.target.checked }); toast(e.target.checked ? 'Autopilot is on' : 'Autopilot is off'); }
      catch (err) { e.target.checked = !e.target.checked; toast(err.message, true); }
    });
    $('#ap-mode')?.addEventListener('change', async (e) => {
      try { await saveCfg({ mode: e.target.value }); toast(e.target.value === 'auto' ? 'AI posts will publish by themselves' : 'AI posts will wait for your approval'); }
      catch (err) { toast(err.message, true); renderStudio(); }
    });

    const write = $('#write');
    if (write) write.onclick = async () => {
      const idea = $('#idea').value.trim();
      if (!idea) { $('#idea').focus(); return toast('Say what the post should be about', true); }
      busy = 'write';
      const count = $('#versions').value;
      await renderStudio();
      $('#idea').value = idea;
      try {
        const r = await li('/auto/compose', { method: 'POST', body: { idea, count } });
        written = r.posts.map((text) => ({ text }));
        nextSlot = r.nextSlot;
      } catch (err) { toast(err.message, true); }
      busy = '';
      await renderStudio();
      $('#idea').value = idea;
    };
    document.querySelectorAll('[data-text]').forEach((t) => t.addEventListener('input', () => {
      written[+t.dataset.text].text = t.value;
      document.querySelector(`[data-count="${t.dataset.text}"]`).textContent = `${t.value.length} / 3000`;
    }));
    const save = async (i, body, msg) => {
      const text = written[i].text.trim();
      const r = await li('/auto/add', { method: 'POST', body: { text, ...body } });
      written.splice(i, 1);
      toast(msg(r.posts[0]));
      await refreshAfterChange();
    };
    document.querySelectorAll('[data-next]').forEach((b) => (b.onclick = act(() => save(+b.dataset.next, { status: 'scheduled' }, (p) => `Scheduled for ${slotLabel(p.when_at)}. It will post by itself.`))));
    document.querySelectorAll('[data-draft]').forEach((b) => (b.onclick = act(() => save(+b.dataset.draft, { status: 'draft' }, (p) => `Saved as a draft for ${slotLabel(p.when_at)}. Approve it to post.`))));
    document.querySelectorAll('[data-pickopen]').forEach((b) => (b.onclick = () => { const p = document.querySelector(`[data-pick="${b.dataset.pickopen}"]`); p.hidden = !p.hidden; }));
    document.querySelectorAll('[data-at]').forEach((b) => (b.onclick = act(async () => {
      const i = +b.dataset.at, v = document.querySelector(`[data-when="${i}"]`).value;
      const at = v ? new Date(v).getTime() : NaN;
      if (!Number.isFinite(at) || at < Date.now() + 2 * 60e3) throw new Error('Pick a time in the future');
      await save(i, { status: 'scheduled', whenAt: at }, (p) => `Scheduled for ${slotLabel(p.when_at)}. It will post by itself.`);
    })));
    document.querySelectorAll('[data-drop]').forEach((b) => (b.onclick = () => { written.splice(+b.dataset.drop, 1); renderStudio(); }));

    const plan = $('#plan');
    if (plan) plan.onclick = async () => {
      const brief = $('#brief').value.trim(), days = $('#horizon').value;
      busy = 'plan'; planNote = null;
      await renderStudio();
      $('#brief').value = brief; $('#horizon').value = days;
      try {
        const r = await li('/auto/plan', { method: 'POST', body: { brief, days } });
        if (r.busy) planNote = ['', 'Autopilot is writing right now. Try again in a minute.'];
        else if (!r.created) planNote = ['', 'Every slot in that period already has a post. Pick a longer period or add posting times in settings.'];
        else planNote = ['ok', `Added ${r.created} post${r.created === 1 ? '' : 's'} to the calendar${r.posts?.[0]?.status === 'draft' ? '. Approve them below so they can post.' : '. They will publish by themselves.'}`];
      } catch (err) { planNote = ['bad', err.message]; }
      busy = '';
      await refreshAfterChange();
    };
    document.querySelectorAll('#studio [data-approve]').forEach((b) => (b.onclick = act(async () => {
      const r = await li(`/auto/drafts/${b.dataset.approve}/approve`, { method: 'POST' });
      toast(`Approved. It will post ${slotLabel(r.when_at)}.`);
      await refreshAfterChange();
    })));
    const all = $('#approve-all');
    if (all) all.onclick = act(async () => {
      const r = await li('/auto/approve-all', { method: 'POST' });
      toast(`Approved ${r.approved} post${r.approved === 1 ? '' : 's'}. They will post on schedule.`);
      await refreshAfterChange();
    });
  }

  // ---------- login ----------
  async function showLogin(s) {
    if (!s) s = await safe(get('/api/session'));
    $('#hub').hidden = true;
    $('#login').hidden = false;
    // Offer whichever sign-in methods the server has: Google, the password, or both.
    const google = !!s?.google, password = s?.password !== false;
    const next = new URLSearchParams(location.search).get('next');
    const g = $('#google-login');
    g.hidden = !google;
    g.href = '/auth/google' + (next ? '?next=' + encodeURIComponent(next) : '');
    $('#pw-login').hidden = !password;
    $('#login-trial').hidden = !s?.trial;
    $('#login-team').hidden = !s?.team;
    $('#login-form').password.required = password;
    $('#login-or').hidden = !(google && password);
    const q = new URLSearchParams(location.search);
    const loginError = q.get('login_error');
    if (loginError) {
      const err = $('#login-error');
      err.textContent = loginError;
      err.hidden = false;
      q.delete('login_error');
      history.replaceState(null, '', location.pathname + (q.size ? '?' + q : '') + location.hash);
    }
  }
  $('#login-team-form button').onclick = async (e) => {
    const box = $('#login-team-form'), email = $('input', box);
    if (!email.value.trim() || !email.checkValidity()) return email.focus();
    e.target.disabled = true;
    const r = await fetch('/api/team/link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.value.trim() }) }).catch(() => null);
    const j = await r?.json().catch(() => ({}));
    box.textContent = r?.ok ? 'If this address is on the team, a link is on its way.' : j?.error || 'No connection. Please try again.';
  };
  /** Arrived from an invite: one button, so that a mail scanner opening the link does not use it up. */
  function showJoin(token) {
    $('#hub').hidden = true;
    $('#login').hidden = false;
    const f = $('#login-form');
    f.querySelector('.muted').textContent = 'You have been invited to work on this team.';
    for (const el of [...f.children].slice(2)) el.hidden = el.id !== 'login-error' || !el.textContent;
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn primary'; b.textContent = 'Join the team';
    b.onclick = async () => {
      b.disabled = true;
      const r = await fetch('/api/team/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }).catch(() => null);
      const j = await r?.json().catch(() => ({}));
      if (r?.ok) return location.replace('/');
      const err = $('#login-error');
      err.textContent = j?.error || 'No connection. Please try again.'; err.hidden = false;
      b.disabled = false;
    };
    f.append(b);
  }
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#login-error');
    err.hidden = true;
    const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: e.target.password.value }) });
    if (!r.ok) {
      err.textContent = (await r.json().catch(() => ({}))).error || 'Could not sign in';
      err.hidden = false;
      return;
    }
    e.target.reset();
    start();
  });
  async function signOut() {
    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
    showLogin();
  }

  // ---------- hub ----------
  // Which apps this workspace has. A client's owner switches them on the main dashboard; locked ones are shown as upgrades.
  let appsInfo = { apps: { dm: true, scheduler: true, linkedin: true, whatsapp: true, facebook: true, reddit: true }, upsell: {}, clients: false };
  const on = (id) => appsInfo.apps[id] !== false;
  let ownerOnly = false; // hide the owner's tools: client workspaces and team members
  // Platform marks come from Simple Icons (CC0).
  const MARK = {
    instagram: 'M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077', whatsapp: 'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z', linkedin: 'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z', facebook: 'M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z', reddit: 'M12 0C5.373 0 0 5.373 0 12c0 3.314 1.343 6.314 3.515 8.485l-2.286 2.286C.775 23.225 1.097 24 1.738 24H12c6.627 0 12-5.373 12-12S18.627 0 12 0Zm4.388 3.199c1.104 0 1.999.895 1.999 1.999 0 1.105-.895 2-1.999 2-.946 0-1.739-.657-1.947-1.539v.002c-1.147.162-2.032 1.15-2.032 2.341v.007c1.776.067 3.4.567 4.686 1.363.473-.363 1.064-.58 1.707-.58 1.547 0 2.802 1.254 2.802 2.802 0 1.117-.655 2.081-1.601 2.531-.088 3.256-3.637 5.876-7.997 5.876-4.361 0-7.905-2.617-7.998-5.87-.954-.447-1.614-1.415-1.614-2.538 0-1.548 1.255-2.802 2.803-2.802.645 0 1.239.218 1.712.585 1.275-.79 2.881-1.291 4.64-1.365v-.01c0-1.663 1.263-3.034 2.88-3.207.188-.911.993-1.595 1.959-1.595Zm-8.085 8.376c-.784 0-1.459.78-1.506 1.797-.047 1.016.64 1.429 1.426 1.429.786 0 1.371-.369 1.418-1.385.047-1.017-.553-1.841-1.338-1.841Zm7.406 0c-.786 0-1.385.824-1.338 1.841.047 1.017.634 1.385 1.418 1.385.785 0 1.473-.413 1.426-1.429-.046-1.017-.721-1.797-1.506-1.797Zm-3.703 4.013c-.974 0-1.907.048-2.77.135-.147.015-.241.168-.183.305.483 1.154 1.622 1.964 2.953 1.964 1.33 0 2.47-.81 2.953-1.964.057-.137-.037-.29-.184-.305-.863-.087-1.795-.135-2.769-.135Z',
  };
  const mark = (p) => `<span class="ov-mark ${p}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${MARK[p]}"/></svg></span>`;
  const OUT = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18 19 5M9 5h10v10"/></svg>';
  const LOCK = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14.5v2"/></svg>';
  const CLOCK = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>';
  const ART = {
    dm: `<svg class="ov-art" viewBox="0 0 160 110" aria-hidden="true"><path class="dash" d="M4 104c10-24 30-32 58-27 12 2 4 14 18 21 22 10 68 0 72-26 2-14-14-14-22-2-8 11 0 24 26 21"/><path class="a3" d="m52 38 70-24-46 38z"/><path class="a2" d="m122 14-52 40-2 20z"/><path class="a1" d="m122 14-28 53-20-10z"/><path class="tick" d="m124 9-1-8M130 12l9-8M132 19l9 1"/></svg>`,
    whatsapp: `<svg class="ov-art" viewBox="0 0 160 110" aria-hidden="true"><path class="b2" d="M88 50h36a17 17 0 0 1 17 17v16a17 17 0 0 1-2 8l3 14-15-6H88a17 17 0 0 1-17-17V67a17 17 0 0 1 17-17z"/><path class="b1" d="M46 28h47a17 17 0 0 1 17 17v13a17 17 0 0 1-17 17H52l-20 9 4-14a17 17 0 0 1-7-12V45a17 17 0 0 1 17-17z"/><g class="dot"><circle cx="54" cy="52" r="4"/><circle cx="69" cy="52" r="4"/><circle cx="84" cy="52" r="4"/></g><path class="tick" d="m110 18-4-13M118 22l12-14M121 32l14-2"/></svg>`,
  };
  const pill = ([cls, label]) => `<span class="ov-pill ${cls}">${esc(label)}</span>`;
  const stat = ([v, l]) => `<div><b>${v == null ? '–' : num(v)}</b><span>${esc(l)}</span></div>`;

  /** DM and WhatsApp automation: the big cards. */
  const feature = (a) => `
    <section class="ov-card ov-feature ${a.id}">
      <div class="ov-fhead">${mark(a.mark)}<div class="ov-ftext"><h2>${esc(a.name)} ${pill(a.state)}</h2><p>${esc(a.sub)}</p></div><a class="ov-link" href="${a.href}">Open app${OUT}</a></div>
      ${a.stats.length ? `<div class="ov-stats">${a.stats.map(stat).join('')}</div>` : ''}
      <div class="ov-banner">${ART[a.id]}<div><h3>${esc(a.tip[0])}</h3><p>${esc(a.tip[1])}</p></div><a class="ov-btn solid" href="${a.tip[3]}">${a.tip[4] ? ic(a.tip[4]) : ''}${esc(a.tip[2])}</a></div>
    </section>`;
  const schedCard = (a) => `
    <section class="ov-card ov-app">
      <div class="ov-atop">${mark(a.mark)}${pill(a.state)}</div>
      <h3>${esc(a.name)}</h3>
      <div class="ov-stats two">${a.stats.map(stat).join('')}</div>
      <div class="ov-afoot"><a class="ov-btn line" href="${a.create}">${ic('plus')}Create post</a><a class="ov-link" href="${a.href}">Open app${OUT}</a></div>
    </section>`;
  const lockedCard = (a) => `
    <section class="ov-card ov-app">
      <div class="ov-atop">${mark(a.mark)}<span class="ov-lock" title="Not in your plan">${LOCK}</span></div>
      <h3>${esc(a.name)}</h3><p>${esc(a.desc)}</p>
      ${appsInfo.deleteAt ? '' : `<a class="ov-link" href="/locked?app=${a.id}">View plans ${ic('arrow')}</a>`}
    </section>`;
  const appCard = (a) => `
    <section class="ov-card ov-app">
      <div class="ov-atop">${mark(a.mark)}${pill(a.state)}</div>
      <h3>${esc(a.name)}</h3><p>${esc(a.desc)}</p>
      <a class="ov-link" href="${a.href}">Open app${OUT}</a>
    </section>`;
  const grid = (cards, n) => `<div class="ov-grid" style="--n:${n}">${cards.join('')}</div>`;

  /** A row of "Workspace activity": says how many there are, and opens the list. */
  const opened = new Set(); // stays open across the refresh every minute
  const activity = (id, icon, cls, title, none, rows) => `
    <div class="ov-act"><span class="ov-dot ${cls}">${ic(icon)}</span><div><h3>${title}</h3>${rows.length
      ? `<button type="button" class="ov-more" data-open="${id}" aria-expanded="${opened.has(id)}">${esc(none)} ${ic('right')}</button>` : `<p>${esc(none)}</p>`}</div></div>`;

  const contact = () => String(appsInfo.upsell?.contact || '').trim();
  /** The plan contact can be a phone number (opens WhatsApp), an email or a link. */
  function contactHref(subject) {
    const c = contact(), digits = c.replace(/[\s()+.-]/g, '');
    return /^\d{8,15}$/.test(digits) ? `https://wa.me/${digits}` : /^[^\s@]+@[^\s@]+$/.test(c) ? `mailto:${c}?subject=${encodeURIComponent(subject)}` : /^https?:\/\//i.test(c) ? c : '';
  }
  const day = (ms, month = 'short') => new Date(ms).toLocaleDateString('en-US', { month, day: 'numeric' });

  function showStatus(apps) {
    const t = appsInfo.trial, box = $('#ov-status');
    if (appsInfo.deleteAt) {
      box.innerHTML = `<span class="ov-dot small bad">${ic('alert')}</span><b>Account will be deleted on ${day(appsInfo.deleteAt)}</b><a class="ov-btn plain" href="#account">Keep my account</a>`;
      return;
    }
    if (t) {
      box.innerHTML = `${CLOCK}<span>${t.ended ? `Trial ended · ${day(t.endsAt)}` : `${t.daysLeft} day${t.daysLeft === 1 ? '' : 's'} left in trial · Ends ${day(t.endsAt)}`}</span><a class="ov-btn plain" href="#billing">View plans</a>`;
      return;
    }
    const mine = apps.filter((a) => on(a.id)), ok = mine.filter((a) => a.state[0] === 'ok');
    const all = ok.length === mine.length;
    box.innerHTML = !mine.length ? '' : `<span class="ov-dot small ${all ? 'ok' : 'warn'}">${ic(all ? 'check' : 'alert')}</span><b>${all ? `All ${mine.length} apps active` : `${ok.length} of ${mine.length} apps active`}</b>`;
  }

  function showBilling(apps) {
    const t = appsInfo.trial, mine = apps.filter((a) => on(a.id)), locked = apps.filter((a) => !on(a.id));
    const href = contactHref('Autopilot plan');
    $('#ov-billing').innerHTML = `
      <section class="ov-card ov-plan"><div>
        <h2>${t ? 'Free trial' : 'Your plan'} ${pill(t?.ended ? ['bad', 'Ended'] : ['ok', 'Active'])}</h2>
        <p>${t ? (t.ended ? `Your trial ended on ${day(t.endsAt, 'long')}. Automatic replies have stopped. Your rules and messages are saved.` : `${t.daysLeft} day${t.daysLeft === 1 ? '' : 's'} left. It ends on ${day(t.endsAt, 'long')}.`) : mine.length ? `Includes ${esc(mine.map((a) => a.name).join(', '))}.` : 'No apps are switched on yet.'}</p>
        <p>Payments are non-refundable except as our <a href="/refund" target="_blank" rel="noopener">Refund Policy</a> says. <a href="/terms" target="_blank" rel="noopener">Terms and Conditions</a></p>
        ${contact() ? `<p>To ${t ? 'continue with a plan' : 'change your plan'}, contact us${href ? '.' : `: <b>${esc(contact())}</b>`}</p>` : ''}</div>
        ${href ? `<a class="ov-btn solid" href="${esc(href)}" target="_blank" rel="noopener">Contact us</a>` : ''}
      </section>
      ${locked.length ? `<div class="ov-sec"><h2>Apps you can add</h2></div>${grid(locked.map(lockedCard), 3)}` : ''}`;
  }

  // The signed-in person: Google photo, or the first letter of their name.
  let person = null;
  function showMe(u) {
    person = u || null;
    const letter = (u?.name || appsInfo.profileName || u?.email || shellName || 'A').trim().charAt(0).toUpperCase();
    const img = $('#me-photo');
    $('#me-initial').textContent = u?.picture ? '' : letter;
    img.hidden = !u?.picture;
    if (u?.picture && img.getAttribute('src') !== u.picture) {
      img.src = u.picture;
      img.onerror = () => { img.hidden = true; $('#me-initial').textContent = letter; };
    }
    $('#me').title = u?.email || 'Account';
  }
  let shellName = ''; // the connected Instagram username, when the login itself has no name
  // One person can have their own account and be on a team: both are in the menu.
  let places = { list: [], signIn: null };
  async function openOther() {
    try { location.assign((await api('/workspaces/open', { method: 'POST', body: {} })).url); } catch (e) { toast(e.message, true); }
  }
  function pickAccount() {
    history.replaceState(null, '', '/');
    if (places.list.length < 2) return;
    const box = $('#accounts');
    $('#accounts-list').innerHTML = places.list.map((p, i) => `<button type="button" data-i="${i}"><span class="ov-av">${esc(p.name.replace('@', '').charAt(0).toUpperCase())}</span><span><b>${esc(p.name)}</b><small>${esc(p.role)}</small></span>${ic('right')}</button>`).join('');
    box.querySelectorAll('button').forEach((b) => (b.onclick = () => { if (places.list[b.dataset.i].current) box.close(); else openOther(); }));
    if (!box.open) box.showModal();
  }
  $('#me').onclick = (e) => popover(e.currentTarget, [
    ...(person?.email || person?.name ? [{ cap: person.email || person.name }] : []),
    ...places.list.map((p) => ({ label: `${p.name} · ${p.role}`, icon: p.current ? 'check' : 'swap', onClick: p.current ? () => {} : openOther })),
    ...(places.signIn ? [{ label: 'Open my own account', icon: 'swap', onClick: () => location.assign(places.signIn) }] : []),
    ...(appsInfo.team ? [{ label: appsInfo.waiting ? `Team (${appsInfo.waiting} to approve)` : 'Team', icon: 'users', onClick: () => location.assign('/team') }] : []),
    ...(appsInfo.clients ? [{ label: 'Clients', icon: 'grid', onClick: () => location.assign('/clients') }] : []),
    ...(appsInfo.member?.telegram ? [{ label: 'Connect Telegram', icon: 'chat', onClick: async () => { try { location.assign((await api('/telegram/link', { method: 'POST', body: {} })).link); } catch (e) { toast(e.message, true); } } }] : []),
    { label: 'Account', icon: 'user', onClick: () => { location.hash = '#account'; } },
    { label: 'Sign out', icon: 'logout', onClick: signOut },
  ]);

  // ---------- account ----------
  const longDay = (ms) => new Date(ms).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  const rows = (list) => `<dl class="ac-list">${list.filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  async function showAccount() {
    const box = $('#ov-account');
    const u = person || {};
    const face = (name) => `<span class="ov-av big">${u.picture ? `<img src="${esc(u.picture)}" alt="" referrerpolicy="no-referrer">` : esc((name || 'A').trim().charAt(0).toUpperCase())}</span>`;
    if (!appsInfo.managed) {
      // The main dashboard: whoever is signed in. It belongs to the server, so it is not deleted from here.
      const m = appsInfo.member, name = m?.name || u.name || 'Owner';
      box.innerHTML = `<section class="ov-card ac-card"><div class="ac-who">${face(name)}<div><h2>${esc(name)}</h2><p>${esc(u.email || '')}</p></div></div>
        ${rows([['Role', m ? 'Team member' : 'Owner'], ['Signed in with', { google: 'Google', password: 'Password', link: 'A link from your email' }[u.method]], ['Address', esc(location.host)]])}
        ${m ? '<p class="ac-note">To change your access or leave the team, ask the owner of this workspace.</p>' : ''}</section>`;
      return;
    }
    const a = await api('/profile');
    const t = a.trial, by = contactHref('My Autopilot account');
    box.innerHTML = `
      ${a.deleteAt ? `<section class="ov-card ac-card ac-going"><h2>This account will be deleted on ${longDay(a.deleteAt)}</h2><p>Everything has stopped. Keep your account to carry on where you left off.</p><button class="ov-btn solid" type="button" id="ac-keep">Keep my account</button></section>` : ''}
      <section class="ov-card ac-card"><div class="ac-who">${face(a.name || shellName)}<div><h2>${esc(a.name || 'Your profile')}</h2><p>${esc(a.email || '')}</p></div></div>
        <form id="ac-form"><label>Name<input name="name" maxlength="50" required autocomplete="name" value="${esc(a.name)}"></label><label>Business<input name="business" maxlength="120" autocomplete="organization" value="${esc(a.business)}"></label><label>Phone<input name="phone" type="tel" maxlength="24" autocomplete="tel" value="${esc(a.phone)}"></label>
          <button class="ov-btn plain" type="submit">Save</button></form></section>
      <section class="ov-card ac-card"><h2>Details</h2>
        ${rows([['Email', `${esc(a.email || 'Not set')}${by ? ` <a class="ov-link" href="${esc(by)}" target="_blank" rel="noopener">Ask us to change it</a>` : ''}`], ['Instagram', a.instagram ? `@${esc(a.instagram)}` : `${a.instagramAllowed ? `@${esc(a.instagramAllowed)}, ` : ''}not connected`], ['Your address', esc(a.address.replace(/^https?:\/\//, ''))], ['Plan', `${t ? (t.ended ? `Free trial, ended ${longDay(t.endsAt)}` : `Free trial, until ${longDay(t.endsAt)}`) : 'Active'} <a class="ov-link" href="#billing">Billing</a>`], ['With us since', longDay(a.since)]])}</section>
      ${a.deleteAt ? '' : `<section class="ov-card ac-card"><h2>Delete account</h2>
        <p>Automatic replies and scheduled posts stop at once. After ${a.deleteDays} days your messages, contacts, orders, rules and files are deleted for good. Until then you can sign in and keep your account. Your Instagram account itself is not touched.</p>
        <button class="ov-btn danger" type="button" id="ac-del">Delete account</button>
        <form id="ac-confirm" hidden><label>Type DELETE to confirm<input name="confirm" autocomplete="off" autocapitalize="characters" spellcheck="false" required></label><button class="ov-btn danger" type="submit">Delete my account</button><button class="ov-btn plain" type="button" id="ac-no">Cancel</button></form></section>`}`;
    const act = (el, ev, fn) => el?.addEventListener(ev, async (e) => {
      e.preventDefault();
      const b = e.submitter || e.currentTarget;
      b.disabled = true;
      try { await fn(e.currentTarget || el); } catch (x) { toast(x.message, true); } finally { b.disabled = false; }
    });
    act($('#ac-form'), 'submit', async () => { const f = $('#ac-form'); await api('/profile', { method: 'PUT', body: { name: f.elements.name.value, business: f.business.value, phone: f.phone.value } }); appsInfo.profileName = f.elements.name.value; showMe(person); toast('Saved'); await showAccount(); });
    act($('#ac-keep'), 'click', async () => { await api('/profile/keep', { method: 'POST', body: {} }); toast('Your account stays. Everything is running again.'); await start(); });
    $('#ac-del')?.addEventListener('click', () => { $('#ac-del').hidden = true; $('#ac-confirm').hidden = false; $('#ac-confirm input').focus(); });
    $('#ac-no')?.addEventListener('click', () => { $('#ac-del').hidden = false; $('#ac-confirm').hidden = true; });
    act($('#ac-confirm'), 'submit', async () => { await api('/profile/delete', { method: 'POST', body: { confirm: $('#ac-confirm').confirm.value } }); toast('Your account will be deleted. Everything has stopped.'); await start(); });
  }

  // ---------- how-to guide ----------
  const guide = $('#guide');
  function openGuide() {
    const list = window.GUIDE.filter((g) => (g.app ? (Array.isArray(g.app) ? g.app : [g.app]).some(on) : true) && (g.who ? { owner: !ownerOnly, client: appsInfo.managed, member: !!appsInfo.member }[g.who] : true) && !(g.setup && appsInfo.member));
    const by = contactHref('Help with Autopilot');
    $('#guide-body').innerHTML = `${list.map((g, i) => `<details name="guide" ${i ? '' : 'open'}><summary>${esc(g.title)}</summary><ol>${g.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>${g.tip ? `<p>${esc(g.tip)}</p>` : ''}${g.href ? `<a class="ov-btn plain" href="${esc(g.href)}">${esc(g.go)}</a>` : ''}</details>`).join('')}
      ${appsInfo.managed && by ? `<div class="gd-help"><p>Still stuck?</p><a class="ov-btn solid" href="${esc(by)}" target="_blank" rel="noopener">Contact us</a></div>` : ''}`;
    if (!guide.open) guide.showModal();
  }
  $('#guide-btn').onclick = openGuide;
  $('#guide-x').onclick = () => guide.close();
  guide.addEventListener('click', (e) => { if (e.target === guide || e.target.closest('a')) guide.close(); }); // outside the panel, or on its way to a page

  /** No scheduler in this workspace yet: this month's calendar, and how to start planning on it. */
  function lockedCalendar() {
    const d = new Date(), y = d.getFullYear(), m = d.getMonth();
    const lead = (new Date(y, m, 1).getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate();
    const cells = Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => i - lead + 1);
    const plan = appsInfo.member ? '' : '<a class="ov-btn solid" href="#billing">View plans</a>';
    $('#cal-sub').textContent = '';
    $('#calendar').innerHTML = `
      <section class="ov-card ov-cal">
        <div class="ov-calhead"><span class="ov-dot cal">${ic('calendar')}</span><div><h3>Plan your posts on this calendar</h3><p>${appsInfo.member ? 'Ask the owner of this workspace for access to a scheduler.' : 'Scheduling needs a scheduler app, which is not in your plan yet. Add one and your posts show up here.'}</p></div>${plan}</div>
        <h2>${d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</h2>
        <div class="ov-days">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x) => `<b>${x}</b>`).join('')}${cells.map((n) => `<span class="${n === d.getDate() ? 'now' : ''}">${n > 0 && n <= days ? n : ''}</span>`).join('')}</div>
      </section>`;
  }

  // ---------- views ----------
  const VIEWS = { '': 'overview', apps: 'apps', billing: 'billing', calendar: 'calendar', tools: 'tools', reminders: 'tools', account: 'account', reports: 'reports', performance: 'performance' };
  const canView = { overview: () => true, apps: () => true, billing: () => !!appsInfo.managed, calendar: () => true, tools: () => !ownerOnly, account: () => true, reports: () => canReport(), performance: () => canPerf() };
  const canReport = () => on('dm') && (!appsInfo.member || appsInfo.member.perms.insights);
  const canPerf = () => ['dm', 'scheduler', 'facebook', 'linkedin'].some(on) && (!appsInfo.member || appsInfo.member.perms.insights);
  function showView() {
    const name = location.hash.slice(1).split('/')[0];
    const v = VIEWS[name] && canView[VIEWS[name]]() ? VIEWS[name] : 'overview';
    document.querySelectorAll('[data-view]').forEach((el) => (el.hidden = el.dataset.view !== v));
    document.querySelectorAll('[data-nav]').forEach((a) => (a.dataset.nav === v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
    if (v === 'reports') window.Report.show($('#ov-reports'), api);
    if (v === 'performance') window.Perf.show($('#ov-performance'), { api, mark, owner: !appsInfo.member });
    if (v === 'account') showAccount().catch((e) => { $('#ov-account').innerHTML = `<p>${esc(e.message)}</p>`; });
    if (name === 'accounts') pickAccount();
    if (name === 'guide') { history.replaceState(null, '', '/'); openGuide(); }
    if (name === 'reminders' && v === 'tools') $('#reminders').scrollIntoView(); else scrollTo(0, 0);
    return v;
  }
  addEventListener('hashchange', () => { if (!$('#hub').hidden && showView() === 'calendar') loadCalendar(); });
  $('#ov-body').addEventListener('click', (e) => {
    const b = e.target.closest('[data-open]');
    if (!b) return;
    const id = b.dataset.open, open = !opened.has(id);
    opened.clear();
    if (open) opened.add(id);
    document.querySelectorAll('[data-open]').forEach((x) => x.setAttribute('aria-expanded', String(opened.has(x.dataset.open))));
    document.querySelectorAll('[data-list]').forEach((x) => (x.hidden = !opened.has(x.dataset.list)));
  });

  async function render() {
    const hr = new Date().getHours();
    const user = (await safe(get('/api/session')))?.user;
    $('#hello').textContent = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
    const tz = -new Date().getTimezoneOffset();
    const when = (id, p) => (on(id) ? safe(get(p)) : Promise.resolve(null));
    const [shell, ov, igPosts, liPosts, liAcc, liStatus, wa, fbState, fbPosts, rdState, rdPosts] = await Promise.all([
      on('dm') || on('scheduler') ? safe(get('/api/shell')) : safe(get('/api/session')).then((s) => (s?.loggedIn ? {} : null)),
      when('dm', `/api/overview?days=7&tz=${tz}`), when('scheduler', '/api/posts'),
      when('linkedin', '/linkedin/api/posts'), when('linkedin', '/linkedin/api/accounts'), when('linkedin', '/linkedin/api/status'),
      when('whatsapp', '/whatsapp/api/status'),
      when('facebook', '/facebook/api/state'), when('facebook', '/facebook/api/posts'), when('reddit', '/reddit/api/state'), when('reddit', '/reddit/api/posts'),
    ]);
    if (shell === null && ov === null && igPosts === null) {
      // The session ended (or the server is down): check before showing an empty page.
      const s = await safe(get('/api/session'));
      if (!s?.loggedIn) return showLogin(s);
    }

    const now = Date.now();
    const igConnected = !!shell?.account;
    const igUsed = on('dm') || on('scheduler');
    const igSched = (igPosts || []).filter((p) => p.status === 'scheduled' || p.status === 'publishing');
    const igFailed = (igPosts || []).filter((p) => p.status === 'failed');
    const igPublished = (igPosts || []).filter((p) => p.status === 'published' && p.published_at > now - 30 * 864e5);
    const liSched = (liPosts || []).filter((p) => p.status === 'scheduled' || p.status === 'publishing');
    const liDrafts = (liPosts || []).filter((p) => p.status === 'draft');
    const liFailed = (liPosts || []).filter((p) => p.status === 'failed');
    const liLive = (liAcc || []).filter((a) => !a.expired);
    const rulesOn = (ov?.rules || []).filter((r) => r.enabled).length;
    const nextIg = [...igSched].sort((a, b) => a.scheduled_at - b.scheduled_at)[0];
    const nextLi = [...liSched].sort((a, b) => a.when_at - b.when_at)[0];
    const pick = (list, ...s) => (list || []).filter((p) => s.includes(p.status));
    const fbSched = pick(fbPosts, 'scheduled', 'publishing'), fbFailed = pick(fbPosts, 'failed');
    const rdSched = pick(rdPosts, 'scheduled', 'publishing'), rdFailed = pick(rdPosts, 'failed'), rdWaiting = pick(rdPosts, 'ready');
    const count = (list, part) => (list ? part.length : null);
    const acct = igConnected ? `@${shell.account.username}` : '';
    shellName = shell?.account?.username || '';
    showMe(user);
    // Posts that do not go out yet: drafts, and posts still waiting for approval.
    const drafts = (list) => count(list, pick(list, 'draft', 'review'));
    const off = appsInfo.member ? 'Not connected yet' : null;

    const waRules = wa?.rulesOn || 0;
    const may = (k) => !appsInfo.member || appsInfo.member.perms[k];
    // A team member sees only the numbers they have access to.
    const seen = (list) => (appsInfo.member ? list.filter(([v]) => v != null) : list);
    const apps = [
      {
        id: 'dm', mark: 'instagram', name: 'Instagram DM Automation', href: '/dm/', sub: acct || off || 'No account connected', desc: 'Automate replies to DMs and comments.',
        state: !igConnected ? ['warn', 'Not connected'] : shell.automationEnabled ? ['ok', 'Active'] : ['warn', 'Paused'],
        stats: seen([[ov?.received?.value, 'DMs (7 days)'], [may('inbox') ? shell?.badge : null, 'Awaiting reply'], [ov ? rulesOn : null, 'Active rules']]),
        tip: !igConnected && !appsInfo.member ? ['Connect your Instagram', 'Link your account to start replying automatically.', 'Connect', '/dm/#overview']
          : !may('automations') ? ['Your Instagram inbox', 'Read messages and see how replies are doing.', 'Open', '/dm/']
          : igConnected && !shell.automationEnabled ? ['Automations are paused', 'Nobody gets automatic replies until you resume.', 'Resume', '/dm/#settings']
          : ov && !rulesOn ? ['Set up your first auto-reply', 'Automatically reply to Instagram comments or DMs.', 'Create rule', '/dm/#rules/new', 'plus']
          : ['Add another auto-reply', 'Automatically reply to Instagram comments or DMs.', 'Create rule', '/dm/#rules/new', 'plus'],
      },
      {
        id: 'whatsapp', mark: 'whatsapp', name: 'WhatsApp Automation', href: '/whatsapp/', sub: wa?.display?.phone || 'WhatsApp Business', desc: 'Automate replies and broadcasts.',
        state: !wa ? ['', 'Unavailable'] : !wa.configured ? ['warn', 'Not connected'] : wa.failed24h ? ['bad', `${wa.failed24h} failed`] : wa.automation ? ['ok', 'Active'] : ['warn', 'Paused'],
        stats: [[wa?.received7d, 'Messages (7 days)'], [wa?.awaiting, 'Awaiting reply'], [wa?.rulesOn, 'Active rules']],
        tip: wa && !wa.configured ? ['Connect your WhatsApp', 'Add your business number to start replying.', 'Connect', '/whatsapp/#settings']
          : wa && !wa.automation ? ['Automations are paused', 'Nobody gets automatic replies until you resume.', 'Resume', '/whatsapp/#settings']
          : !waRules ? ['Create a welcome message', 'Greet new WhatsApp contacts automatically.', 'Create rule', '/whatsapp/#rules/new', 'plus']
          : ['Add another auto-reply', 'Answer common WhatsApp questions automatically.', 'Create rule', '/whatsapp/#rules/new', 'plus'],
      },
      {
        id: 'scheduler', mark: 'instagram', name: 'Instagram Scheduler', href: '/scheduler/', create: `/scheduler/#posts/new/${localInput(now).slice(0, 10)}`, desc: 'Plan posts, reels and stories.',
        state: !igConnected ? ['warn', 'Not connected'] : igFailed.length ? ['bad', `${igFailed.length} failed`] : ['ok', 'Active'],
        stats: [[count(igPosts, igSched), 'Scheduled'], [drafts(igPosts), 'Drafts']],
      },
      {
        id: 'linkedin', mark: 'linkedin', name: 'LinkedIn Scheduler', href: '/linkedin/', create: '/linkedin/', desc: 'Schedule profile and page posts.',
        state: liStatus && !liStatus.linkedinReady ? ['warn', 'Needs setup'] : liAcc && !liLive.length ? ['warn', 'Not connected'] : liFailed.length ? ['bad', `${liFailed.length} failed`] : liPosts ? ['ok', 'Active'] : ['', 'Unavailable'],
        stats: [[count(liPosts, liSched), 'Scheduled'], [drafts(liPosts), 'Drafts']],
      },
      {
        id: 'facebook', mark: 'facebook', name: 'Facebook Scheduler', href: '/facebook/', create: '/facebook/#new', desc: 'Plan posts for your Pages.',
        state: !fbState ? ['', 'Unavailable'] : !fbState.accounts.length ? ['warn', 'Not connected'] : fbFailed.length ? ['bad', `${fbFailed.length} failed`] : ['ok', 'Active'],
        stats: [[count(fbPosts, fbSched), 'Scheduled'], [drafts(fbPosts), 'Drafts']],
      },
      {
        id: 'reddit', mark: 'reddit', name: 'Reddit Scheduler', href: '/reddit/', create: '/reddit/#new', desc: 'Plan posts by community.',
        state: !rdState ? ['', 'Unavailable'] : rdFailed.length ? ['bad', `${rdFailed.length} failed`] : rdWaiting.length ? ['warn', `${rdWaiting.length} to post`] : ['ok', 'Active'],
        stats: [[count(rdPosts, rdSched), 'Scheduled'], [drafts(rdPosts), 'Drafts']],
      },
    ];

    // Needs attention: the same things each app warns about, gathered in one place.
    const att = [];
    if (appsInfo.waiting) att.push(['warn', `${appsInfo.waiting} post${appsInfo.waiting === 1 ? '' : 's'} waiting for your approval`, 'Written by your team.', '/team']);
    for (const r of (ownerOnly ? null : await safe(get('/api/reminders')))?.reminders.filter((x) => !x.done_at && x.due_at <= Date.now()) || []) att.push(['warn', r.title, r.note || `Due ${relDay(r.due_at)}`, '#reminders']);
    const inbox = on('dm') && may('inbox') ? await safe(get(`/api/inbox?tz=${tz}`)) : null;
    for (const d of inbox?.due || []) att.push(['warn', `Follow up with ${d.who}`, d.text || `Due ${relDay(d.at)}`, `/dm/#inbox/${encodeURIComponent(d.id)}`]);
    if (inbox?.waiting) att.push(['warn', `${inbox.waiting} important chat${inbox.waiting === 1 ? '' : 's'} waiting for your reply`, 'Prices, orders, bookings, dates or contact details.', '/dm/#inbox']);
    if (inbox?.newOrders) att.push(['warn', `${inbox.newOrders} new order${inbox.newOrders === 1 ? '' : 's'} to confirm`, 'Written from your Instagram chats.', '/dm/#orders']);
    if (inbox?.dueOrders) att.push(['warn', `${inbox.dueOrders} order${inbox.dueOrders === 1 ? ' is' : 's are'} due by tomorrow and not ready`, 'Mark each one ready when it is done.', '/dm/#orders']);
    if (igUsed && shell && !igConnected) att.push(['warn', 'Instagram account not connected', 'DM automation and the Instagram scheduler need it.', '/dm/#overview']);
    if (on('dm') && igConnected && !shell.automationEnabled) att.push(['warn', 'Instagram automations are paused', 'Nobody gets automatic replies until you resume.', '/dm/#settings']);
    if (on('dm') && shell?.alerts) att.push(['bad', `${shell.alerts} Instagram problem${shell.alerts === 1 ? '' : 's'} in the last 24 hours`, 'Failed replies or comment checks.', '/dm/#activity']);
    if (igFailed.length) att.push(['bad', `${igFailed.length} Instagram post${igFailed.length === 1 ? '' : 's'} failed to publish`, clip(igFailed[0].error, 80), '/scheduler/#posts']);
    if (liStatus && !liStatus.linkedinReady) att.push(['warn', 'LinkedIn app not set up', 'Add your Client ID and Secret in LinkedIn settings.', '/linkedin/settings.html']);
    else if (liAcc && !liAcc.length) att.push(['warn', 'No LinkedIn account connected', 'Connect a profile to start publishing.', '/linkedin/accounts.html']);
    for (const t of liStatus?.tokens || []) att.push([t.expired ? 'bad' : 'warn', t.expired ? `LinkedIn connection for ${t.name} expired` : `LinkedIn connection for ${t.name} expires in ${t.days_left} day${t.days_left === 1 ? '' : 's'}`, 'Reconnect it so scheduled posts keep publishing.', '/linkedin/accounts.html']);
    if (liFailed.length) att.push(['bad', `${liFailed.length} LinkedIn post${liFailed.length === 1 ? '' : 's'} failed`, clip(liFailed[0].error, 80), '/linkedin/queue.html']);
    if (rdWaiting.length) att.push(['warn', `${rdWaiting.length} Reddit post${rdWaiting.length === 1 ? ' is' : 's are'} ready to post`, clip(rdWaiting[0].title, 80), '/reddit/#ready']);
    for (const [n, list, href] of [['Facebook', fbFailed, '/facebook/#queue'], ['Reddit', rdFailed, '/reddit/#queue']]) if (list.length) att.push(['bad', `${list.length} ${n} post${list.length === 1 ? '' : 's'} failed`, clip(list[0].error, 80), href]);
    for (const a of [...(fbState?.accounts || []), ...(rdState?.accounts || [])].filter((x) => x.error)) att.push(['bad', `Connection for ${a.name} stopped working`, clip(a.error, 80), fbState?.accounts.includes(a) ? '/facebook/#settings' : '/reddit/#settings']);
    if (wa && !wa.configured) att.push(['warn', 'WhatsApp not connected', 'Add your Cloud API number and token in WhatsApp settings.', '/whatsapp/#settings']);
    if (wa?.failed24h) att.push(['bad', `${wa.failed24h} WhatsApp message${wa.failed24h === 1 ? '' : 's'} failed in the last 24 hours`, 'See what went wrong in Activity.', '/whatsapp/#activity']);
    if (wa?.awaiting) att.push(['warn', `${wa.awaiting} WhatsApp chat${wa.awaiting === 1 ? '' : 's'} awaiting a reply`, 'Reply within 24 hours, after that only templates are allowed.', '/whatsapp/#inbox']);
    if (liDrafts.some((p) => p.ai)) att.push(['warn', 'AI drafts are waiting for your approval', 'Review them in Auto content.', '/linkedin/auto.html']);
    // A team member cannot fix connections or settings, so they only see what they can act on.
    if (appsInfo.member) att.splice(0, att.length, ...att.filter(([, , , href]) => /queue|#ready|#posts|#inbox|#orders/.test(href)));
    const attRows = att.map(([lvl, t, d, href]) => `<a class="row" href="${href}"><span class="dot ${lvl}">${ic('alert')}</span><span class="txt"><b>${esc(t)}</b><span>${esc(d || '')}</span></span>${ic('arrow')}</a>`);

    window.dispatchEvent(new Event('hub:render'));

    // Coming up: the next posts from both schedulers on one timeline.
    const up = [
      ...igSched.map((p) => ({ at: p.scheduled_at, cls: 'sched', icon: 'calendar', title: clip(p.caption, 70) || 'No caption', sub: `Instagram · ${String(p.type || '').toLowerCase()}`, href: '/scheduler/#posts' })),
      ...liSched.map((p) => ({ at: p.when_at, cls: 'li', icon: 'linkedin', title: clip(p.text, 70), sub: `LinkedIn · ${p.account_name || 'account'}`, href: '/linkedin/queue.html' })),
      ...[...fbSched, ...rdSched].map((p) => ({ at: p.scheduled_at, cls: p.platform === 'facebook' ? 'fb' : 'rd', icon: p.platform, title: clip(p.title || p.text || p.link, 70) || 'No text', sub: `${p.platform === 'facebook' ? 'Facebook' : 'Reddit'} · ${p.target}`, href: `/${p.platform}/#queue` })),
    ].sort((a, b) => a.at - b.at);
    const upRows = up.slice(0, 6).map((u) => `<a class="row" href="${u.href}"><span class="dot ${u.cls}">${ic(u.icon)}</span><span class="txt"><b>${esc(u.title)}</b><span>${esc(u.sub)}</span></span><span class="when">${esc(relDay(u.at))}</span></a>`);

    // The page: automation apps on top, then what is going on, then schedulers, then what can still be added.
    const mine = apps.filter((a) => on(a.id)), big = mine.filter((a) => a.tip), sched = mine.filter((a) => !a.tip);
    const order = ['dm', 'scheduler', 'linkedin', 'whatsapp', 'facebook', 'reddit'];
    const locked = appsInfo.member ? [] : order.map((id) => apps.find((a) => a.id === id)).filter((a) => !on(a.id));
    const worst = att.some(([lvl]) => lvl === 'bad') ? 'bad' : 'warn';
    const act = `<section class="ov-card ov-activity"><h2>Workspace activity</h2>
      ${activity('att', att.length ? 'alert' : 'check', att.length ? worst : 'ok', 'Needs attention', att.length ? `${att.length} thing${att.length === 1 ? '' : 's'} to look at` : 'You’re all caught up.', attRows)}
      ${activity('up', 'calendar', 'cal', 'Upcoming posts', up.length ? `${up.length} scheduled` : 'No posts scheduled.', upRows)}</section>`;
    const lists = [['att', attRows], ['up', upRows]].filter(([, rows]) => rows.length).map(([id, rows]) => `<section class="ov-card ov-list" data-list="${id}" ${opened.has(id) ? '' : 'hidden'}><div class="list">${rows.join('')}</div></section>`).join('');
    const html = `
      <div class="ov-lead n${big.length}">${big.map(feature).join('')}${act}</div>${lists}
      ${sched.length ? `<div class="ov-sec"><h2>Post scheduling</h2><a class="ov-link" href="#calendar">${ic('calendar')}View calendar ${ic('arrow')}</a></div>${grid(sched.map(schedCard), Math.max(4, sched.length))}` : ''}
      ${locked.length ? `<div class="ov-sec"><h2>${appsInfo.deleteAt ? 'Your apps' : 'Explore more apps'}</h2><span>${LOCK}${appsInfo.deleteAt ? 'Stopped' : appsInfo.trial?.ended ? 'Your trial has ended' : 'Requires a plan upgrade'}</span></div>${grid(locked.map(lockedCard), locked.length > 5 ? 3 : Math.max(4, locked.length))}` : ''}`;
    if (html !== drawn) $('#ov-body').innerHTML = drawn = html; // unchanged: keep focus and scroll as they are
    $('#ov-apps').innerHTML = apps.filter((a) => on(a.id) || !appsInfo.member).map((a) => (on(a.id) ? appCard(a) : lockedCard(a))).join('') || '<p>You do not have access to anything yet. Ask the owner of this workspace.</p>';
    showStatus(apps);
    if (appsInfo.managed) showBilling(apps);
  }
  let drawn = '';

  // ---------- LeadFinder connection ----------
  function paintLf(v) {
    const f = $('#lf-form');
    f.url.value = v.url || '';
    f.token.value = '';
    f.token.placeholder = v.hasToken ? 'Saved (encrypted). Leave empty to keep it.' : 'lf_…';
    f.instagram.checked = v.channels.includes('instagram');
    f.whatsapp.checked = v.channels.includes('whatsapp');
    $('#lf-state').textContent = v.connected ? 'Connected' : 'Not connected';
    $('#lf-state').className = 'lf-state' + (v.connected ? ' ok' : '');
    $('#lf-save').textContent = v.connected ? 'Save' : 'Connect';
    $('#lf-backfill').hidden = $('#lf-off').hidden = !v.connected;
    const last = v.last ? ` Last: ${v.last.ok ? esc(v.last.info) : '<span style="color:var(--bad)">' + esc(v.last.info) + '</span>'}, ${new Date(v.last.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : '';
    $('#lf-last').innerHTML = !v.connected ? '' : v.mode === 'n8n' ? 'Leads now go through your n8n Lead Router (below).' : `${num(v.people)} people sent so far.${last}${v.pending ? ` ${v.pending} sending now…` : ''}`;
    $('#lf-backfill').hidden = !v.connected || v.mode === 'n8n';
  }
  async function loadLf() { if (ownerOnly) return; try { const v = await api('/leadfinder'); paintLf(v); await loadRouter(v); } catch { $('#lf').hidden = true; } }

  // ---------- Lead Router (n8n) ----------
  let rtCols = [];
  function paintRouter(r) {
    const f = $('#rt-form');
    if (!f.baseUrl.value) f.baseUrl.value = r.n8nBase || '';
    if (!f.sheetUrl.value) f.sheetUrl.value = r.sheetUrl || '';
    f.apiKey.placeholder = r.hasN8nKey ? 'Saved (encrypted). Leave empty to keep it.' : 'eyJ…';
    f.telegramToken.placeholder = r.telegram.hasToken ? 'Saved (encrypted). Leave empty to keep it.' : '123456789:AA…';
    $('#rt-bot').textContent = r.telegram.bot ? '@' + r.telegram.bot : '';
    $('#rt-chatname').textContent = r.telegram.chatName ? `Alerts go to: ${r.telegram.chatName}` : 'No chat yet';
    $('#rt-state').textContent = r.active ? 'Running' : 'Off';
    $('#rt-state').className = 'lf-state' + (r.active ? ' ok' : '');
    $('#rt-go').textContent = r.workflowId ? 'Update Lead Router' : 'Build Lead Router';
    $('#rt-open').hidden = !r.workflowUrl; if (r.workflowUrl) $('#rt-open').href = r.workflowUrl;
    $('#rt-off').hidden = !r.active;
    rtCols = r.columns || [];
    $('#rt-zm').hidden = !(r.active && r.webhookUrl);
    $('#rt-zm-copy').onclick = async () => {
      try { await navigator.clipboard.writeText(r.webhookUrl); toast('Copied. Paste it in Zealmail → Webhooks.'); }
      catch { prompt('Copy this address:', r.webhookUrl); }
    };
  }
  async function loadRouter(v) {
    $('#rt').hidden = !v.connected;
    if (!v.connected) return;
    try { paintRouter(await api('/leadfinder/router')); } catch { $('#rt').hidden = true; }
  }
  $('#rt-headers').onclick = async () => {
    const text = rtCols.join('\t');
    try { await navigator.clipboard.writeText(text); toast('Header row copied. Paste it in cell A1 of the All Leads tab.'); }
    catch { prompt('Copy this header row:', text); }
  };
  $('#rt-chat').onclick = async () => {
    const b = $('#rt-chat'); b.disabled = true;
    try {
      const r = await api('/leadfinder/router/find-chat', { method: 'POST', body: { token: $('#rt-form').telegramToken.value.trim() } });
      if (r.found) { $('#rt-chatname').textContent = `Alerts go to: ${r.chatName}`; toast(`Found your chat with @${r.bot}`); }
      else toast(`Open @${r.bot} in Telegram, send it any message, then press Find my chat again.`, true);
    } catch (err) { toast(err.message, true); } finally { b.disabled = false; }
  };
  $('#rt-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, b = $('#rt-go'), label = b.textContent;
    b.disabled = true; b.textContent = 'Building in n8n…';
    try {
      const r = await api('/leadfinder/router', { method: 'POST', body: { baseUrl: f.baseUrl.value.trim(), apiKey: f.apiKey.value.trim() || undefined, sheetUrl: f.sheetUrl.value.trim(), telegramToken: f.telegramToken.value.trim() || undefined } });
      f.apiKey.value = ''; f.telegramToken.value = '';
      paintRouter(r); loadLf();
      if (r.needsGoogle) toast('Router built. Connect Google Sheets once in n8n (Credentials), then press Update Lead Router.', true);
      else toast(r.tested ? 'Lead Router is live. Check Telegram for the test message.' : `Router built, but the test failed: ${r.testError}`, !r.tested);
    } catch (err) { toast(err.message, true); b.textContent = label; } finally { b.disabled = false; }
  };
  $('#rt-off').onclick = async () => {
    if (!confirm('Turn off the Lead Router? Leads will go straight to LeadFinder again (no sheet, no Telegram). The workflow stays in n8n.')) return;
    try { paintRouter(await api('/leadfinder/router', { method: 'DELETE' })); loadLf(); toast('Lead Router off'); } catch (err) { toast(err.message, true); }
  };
  $('#lf-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, b = $('#lf-save');
    b.disabled = true; b.textContent = 'Checking…';
    try {
      const v = await api('/leadfinder', { method: 'PUT', body: { url: f.url.value.trim(), token: f.token.value.trim() || undefined, channels: ['instagram', 'whatsapp'].filter((c) => f[c].checked) } });
      paintLf(v);
      toast(v.connected ? 'LeadFinder connected. New contacts will show up there as leads.' : 'LeadFinder disconnected');
    } catch (err) { toast(err.message, true); b.textContent = 'Connect'; } finally { b.disabled = false; }
  };
  $('#lf-backfill').onclick = async () => {
    try { const r = await api('/leadfinder/backfill', { method: 'POST', body: { days: 90 } }); toast(r.queued ? `Sending ${num(r.queued)} people to LeadFinder…` : 'Nobody new to send'); setTimeout(loadLf, 3000); }
    catch (err) { toast(err.message, true); }
  };
  $('#lf-off').onclick = async () => {
    if (!confirm('Stop sending new contacts to LeadFinder? Leads already there stay.')) return;
    try { paintLf(await api('/leadfinder', { method: 'PUT', body: { url: '' } })); toast('LeadFinder disconnected'); } catch (err) { toast(err.message, true); }
  };

  async function start() {
    const invite = /^#join=([\w-]{43})$/.exec(location.hash)?.[1];
    if (invite) { history.replaceState(null, '', '/'); return showJoin(invite); }
    const s = await safe(get('/api/session'));
    if (!s?.loggedIn) return showLogin(s);
    // Sent here to sign in from another page (e.g. the LinkedIn login): go back once signed in. Same-site paths only.
    const next = new URLSearchParams(location.search).get('next');
    if (next && /^\/(dm|scheduler|linkedin|whatsapp|facebook|reddit|locked|clients|team)[\w./?=&#-]*$/.test(next)) return location.replace(next);
    appsInfo = (await safe(get('/api/apps'))) || appsInfo;
    // Reminders, Telegram, LeadFinder and n8n are the owner's tools: clients and people on a trial never see them.
    ownerOnly = !!(appsInfo.managed || appsInfo.member);
    $('#reminders').hidden = $('#lf').hidden = ownerOnly;
    $('[data-nav=reports]').hidden = !canReport();
    $('[data-nav=performance]').hidden = !canPerf();
    $('[data-nav=billing]').hidden = !appsInfo.managed;
    $('[data-nav=tools]').hidden = ownerOnly;
    if (next && /^\/(dm|scheduler|linkedin|whatsapp|facebook|reddit)\/[\w./?=&#-]*$/.test(next)) return location.replace(next);
    $('#login').hidden = true;
    $('#hub').hidden = false;
    // The calendar shows only the schedulers this workspace has; it is loaded once that is known.
    const plats = [on('scheduler') && 'instagram', on('linkedin') && 'linkedin', on('facebook') && 'facebook', on('reddit') && 'reddit'].filter(Boolean);
    if (plats.length === 1) $('#cal-sub').textContent = `Your ${{ instagram: 'Instagram', linkedin: 'LinkedIn', facebook: 'Facebook', reddit: 'Reddit' }[plats[0]]} posts`;
    $('#studio').hidden = !on('linkedin') || !!appsInfo.member;
    if (plats.length && !calViews.posts) {
      window.CALHOST.calendar.platforms = plats;
      await new Promise((res) => { const s = document.createElement('script'); s.src = '/calendar.js'; s.onload = s.onerror = res; document.body.appendChild(s); });
    }
    showMe(s.user);
    places = (await safe(get('/api/workspaces'))) || places;
    const view = showView();
    await Promise.all([render(), view === 'calendar' ? loadCalendar() : null, on('linkedin') && !appsInfo.member ? renderStudio() : null, loadLf()]);
  }
  setInterval(() => { if (!$('#hub').hidden && document.visibilityState === 'visible') render(); }, 60000);
  start();
})();

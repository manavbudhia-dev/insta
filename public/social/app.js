/* Facebook and Reddit schedulers. The same page serves both; the address decides which one it is. */
(() => {
  const P = location.pathname.startsWith('/reddit') ? 'reddit' : 'facebook';
  const FB = P === 'facebook';
  const NAME = FB ? 'Facebook' : 'Reddit';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const main = $('#main');
  const when = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const localInput = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const STATUS = { scheduled: ['', 'Scheduled'], publishing: ['warn', 'Publishing'], ready: ['warn', 'Ready to post'], published: ['ok', 'Published'], failed: ['bad', 'Failed'], review: ['warn', 'Waiting for approval'] };

  document.title = `${NAME} Scheduler · Autopilot`;
  const ICON = FB ? '<path d="M14 21v-7h3l.5-4H14V8a1.5 1.5 0 0 1 1.5-1.5H18V3h-3a5 5 0 0 0-5 5v2H7v4h3v7z"/>' : '<path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.4L3 21l2.1-5.4A8.5 8.5 0 1 1 21 11.5z"/><path d="M12.5 15.5v-7m-3 3 3-3 3 3"/>';
  $('#brand').innerHTML = `<span class="app-ico ${FB ? 'fb' : 'rd'}"><svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICON}</svg></span>${NAME} Scheduler`;

  let timer;
  function toast(msg, bad = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (bad ? ' bad' : '');
    t.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => (t.hidden = true), bad ? 7000 : 3500);
  }
  async function call(url, opts = {}) {
    const form = opts.body instanceof FormData;
    const r = await fetch(url, {
      method: opts.method || 'GET',
      headers: opts.body && !form ? { 'Content-Type': 'application/json' } : {},
      body: form ? opts.body : opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (r.status === 401) { location.replace(`/?next=/${P}/`); return new Promise(() => {}); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Something went wrong (${r.status})`);
    return j;
  }
  const api = (path, opts) => call(`/${P}/api${path}`, opts);
  /** Runs a button's action once at a time and shows any error. */
  const act = (btn, fn) => btn && (btn.onclick = async () => {
    btn.disabled = true;
    try { await fn(btn); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
  });

  let state, posts = [];
  async function refresh() {
    [state, posts] = await Promise.all([api('/state'), api('/posts')]);
    if (state.member) $$('[data-tab=settings]').forEach((a) => a.remove());
    const n = posts.filter((p) => p.status === 'ready' || p.status === 'failed').length;
    $('#count').hidden = !n;
    $('#count').textContent = n;
  }

  // ---------- composer ----------
  let editing = null, media = [], uploading = false;
  const kindOf = (p) => (p.type === 'video' ? 'image' : p.type);

  /** Text as the site shows it: addresses, and on Facebook hashtags, stand out. */
  const rich = (t) => esc(t).replace(FB ? /(https?:\/\/[^\s<]+)|(^|\s)(#[\p{L}\p{N}_]+)/gu : /(https?:\/\/[^\s<]+)/g, (m, url, gap = '', tag = '') => (url ? `<i>${url}</i>` : `${gap}<i>${tag}</i>`));
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const pvMedia = (m) => (m.kind === 'video' ? `<video src="${esc(m.url)}#t=0.1" muted playsinline controls preload="metadata"></video>` : `<img src="${esc(m.url)}" alt="">`);
  let openText = false; // "See more" was pressed
  /** How the post will look, from what is in the form right now. */
  function preview(f) {
    const box = $('#pv');
    if (!box) return;
    const k = f.kind.value, text = !FB && k === 'link' ? '' : f.text.value.trim(), link = k === 'link' ? f.link.value.trim() : '', files = k === 'image' ? media : [];
    const at = new Date(f.at.value);
    const face = (a, name) => `<span class="pv-face">${esc((name || '?').charAt(0).toUpperCase())}${a?.picture ? `<img src="${esc(a.picture)}" alt="" referrerpolicy="no-referrer">` : ''}</span>`;
    const more = `<button type="button" class="pv-more" hidden>${FB ? 'See more' : 'Read more'}</button>`;
    const card = link ? `<div class="pv-link"><div class="pv-pic">${esc(NAME)} adds the picture from the page here</div><div><small>${esc(host(link) || 'your link')}</small><b>Title of the page</b></div></div>` : '';
    if (FB) {
      const picked = f.account ? +f.account.value : +($('[name=pages]:checked', f)?.value || state.accounts[0].id);
      const a = state.accounts.find((x) => x.id === picked) || state.accounts[0];
      const when = Number.isNaN(at.getTime()) ? '' : `${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })} at ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
      const shown = files.slice(0, 5), extra = files.length - shown.length;
      const big = text && text.length <= 85 && !text.includes('\n') && !files.length && !link; // Facebook shows short texts larger
      box.innerHTML = `<div class="pv-top">${face(a, a.name)}<div><b>${esc(a.name)}</b><small>${esc(when)} · <svg viewBox="0 0 16 16" aria-label="Public"><circle cx="8" cy="8" r="6.6"/><path d="M1.5 8h13M8 1.4c4 4 4 9.200 0 13.200M8 1.400c-4 4-4 9.200 0 13.200"/></svg></small></div><span class="pv-dots">···</span></div>
        <div class="pv-text ${big ? 'big' : ''} ${openText ? 'open' : ''}">${text ? rich(text) : `<span class="pv-ghost">${files.length || link ? '' : 'Your text appears here'}</span>`}</div>${more}
        ${k === 'image' && !files.length ? '<div class="pv-pic tall">Your photo or video appears here</div>' : ''}
        ${files.length ? `<div class="pv-media n${shown.length}">${shown.map((m, i) => `<div>${pvMedia(m)}${extra && i === 4 ? `<span>+${extra}</span>` : ''}</div>`).join('')}</div>` : ''}${card}
        <div class="pv-acts"><span><svg viewBox="0 0 24 24"><path d="M7 11v9H4v-9zM7 11l4-7c1.500 0 2.500 1 2.200 2.500L12.500 10H18c1.500 0 2.300 1.200 2 2.500l-1.500 6c-.3 1-1 1.500-2 1.500H7"/></svg>Like</span><span><svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 0 1-11.600 7.100L4 20l1-4.200A8 8 0 1 1 20 12z"/></svg>Comment</span><span><svg viewBox="0 0 24 24"><path d="M14 5l7 7-7 7v-4c-6 0-9 1.500-11 4.500C3.500 13 7 9 14 9z"/></svg>Share</span></div>`;
    } else {
      const sub = f.subreddit.value.trim().replace(/^\/+/, '') || 'r/community', me = state.accounts?.[0]?.name;
      box.innerHTML = `<div class="pv-top">${face(null, sub.replace(/^(r|u)\//i, ''))}<div><b>${esc(/^(r|u)\//i.test(sub) ? sub : `r/${sub}`)}</b><small>${me ? `u/${esc(me)}` : 'Your Reddit name'}</small></div><span class="pv-dots">···</span></div>
        <h3>${esc(f.title.value.trim()) || '<span class="pv-ghost">Your title appears here</span>'}</h3>${f.nsfw.checked ? '<span class="pv-tag">NSFW</span>' : ''}
        ${text ? `<div class="pv-text ${openText ? 'open' : ''}">${rich(text)}</div>${more}` : ''}
        ${k === 'image' ? (files.length ? `<div class="pv-media n1"><div>${pvMedia(files[0])}</div></div>` : '<div class="pv-pic tall">Your image appears here</div>') : ''}${card}
        <div class="pv-acts left"><span>↑ Vote ↓</span><span>Comment</span><span>Share</span></div>`;
    }
    box.querySelectorAll('.pv-face img').forEach((i) => (i.onerror = () => i.remove()));
    const t = $('.pv-text', box), b = $('.pv-more', box);
    if (t && b) { b.hidden = openText || t.scrollHeight <= t.clientHeight + 2; b.onclick = () => { openText = true; preview(f); }; }
  }

  function composer(day) {
    if (FB && !state.accounts.length) {
      main.innerHTML = `<section class="panel so-stack"><h2>Connect your Facebook Page first</h2><p class="so-hint">${state.member ? 'The owner of this workspace has to connect a Page before anyone can post.' : 'Posts go to a Facebook Page. Facebook does not let any app post to personal profiles or groups.'}</p>${state.member ? '' : '<div><a class="btn primary" href="#settings">Connect a Page</a></div>'}</section>`;
      return;
    }
    const e = editing;
    media = e ? [...e.media] : [];
    let at = Date.now() + 3600e3;
    if (/^\d{4}-\d{2}-\d{2}$/.test(day || '')) { const d = new Date(`${day}T10:00`).getTime(); if (d > Date.now()) at = d; }
    if (e && e.scheduled_at > Date.now()) at = e.scheduled_at;
    const kind = e ? kindOf(e) : 'text';
    const sub = e?.subreddit ? (e.subreddit.startsWith('u_') ? `u/${e.subreddit.slice(2)}` : `r/${e.subreddit}`) : '';
    openText = false;
    main.innerHTML = `<div class="so-compose">
      <form class="panel so-form" id="f" autocomplete="off">
        <h2>${e ? 'Edit post' : 'New post'}</h2>
        ${FB ? (e ? `<label class="field">Page<select name="account">${state.accounts.map((a) => `<option value="${a.id}" ${a.id === e.account_id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>`
          : state.accounts.length === 1 ? `<p class="so-hint">Posting to <b>${esc(state.accounts[0].name)}</b></p>`
          : `<fieldset><legend>Post to</legend>${state.accounts.map((a, i) => `<label class="so-check"><input type="checkbox" name="pages" value="${a.id}" ${i ? '' : 'checked'}>${esc(a.name)}</label>`).join('')}</fieldset>`)
        : `<label class="field">Community<input name="subreddit" placeholder="r/smallbusiness" value="${esc(sub)}" required><small>Read its rules first: many communities remove promotional posts. Use u/yourname for your own profile.</small></label>
          <label class="field">Title<input name="title" maxlength="300" value="${esc(e?.title)}" required></label>`}
        <fieldset><legend>Type</legend><div class="so-kind">${[['text', 'Text'], ['link', 'Link'], ['image', FB ? 'Photos or video' : 'Image']].map(([k, l]) => `<label><input type="radio" name="kind" value="${k}" ${k === kind ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></fieldset>
        <label class="field" data-for="link">Link<input name="link" type="url" placeholder="https://" value="${esc(e?.link)}"></label>
        <div class="field" data-for="image"><span>${FB ? 'Photos (up to 10) or one video' : 'Image'}</span><div class="so-media" id="media"></div>
          <div><button class="btn" type="button" id="pick">Add ${FB ? 'files' : 'image'}</button><input type="file" id="file" hidden ${FB ? 'multiple' : ''} accept="image/*${FB ? ',video/mp4,video/quicktime' : ''}"></div>
          ${FB ? '' : '<small>Image posts open in Reddit\'s form at the scheduled time; you add the image there.</small>'}</div>
        <label class="field" data-for="body">Text<textarea name="text" placeholder="${FB ? 'What do you want to say?' : 'Body text (Markdown works)'}">${esc(e?.text)}</textarea></label>
        ${FB ? '' : `<div id="flairs" class="field" hidden></div><label class="so-check" id="nsfw"><input type="checkbox" name="nsfw" ${e?.nsfw ? 'checked' : ''}>Mark as NSFW (18+)</label>`}
        <div class="so-two"><label class="field">Date and time<input type="datetime-local" name="at" value="${localInput(at)}" required><small>${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}</small></label></div>
        ${FB ? '' : `<p class="so-hint" id="how"></p>`}
        <div class="acts"><button class="btn primary" type="submit" id="save">${state.review ? 'Send for approval' : e ? 'Save and schedule' : 'Schedule post'}</button><button class="btn" type="button" id="now">${FB ? 'Post now' : 'Send now'}</button>${e ? '<a class="btn ghost" href="#queue">Cancel</a>' : ''}</div>
      </form>
      <aside class="so-side" aria-label="Preview"><h2>Preview</h2><article class="pv ${P}" id="pv"></article><p class="so-hint">${NAME} may show it a little differently.</p></aside></div>`;
    const f = $('#f');
    const type = () => f.kind.value;
    function sync() {
      const k = type();
      $('[data-for=link]').hidden = k !== 'link';
      $('[data-for=image]').hidden = k !== 'image';
      $('[data-for=body]').hidden = !FB && k === 'link';
      if (!FB) {
        const auto = state.automatic && k !== 'image';
        $('#how').textContent = auto ? `Publishes by itself as u/${state.accounts[0].name}.`
          : `At this time the post waits under Posts, ready to open in Reddit with everything filled in${state.email ? ', and you get an email' : ''}. You press Post there.`;
        $('#nsfw').hidden = !auto; // Reddit's own form has its own switch
        $('#now').hidden = !auto && !!e;
        $('#now').textContent = auto ? 'Post now' : 'Prepare now';
      }
    }
    f.addEventListener('input', () => preview(f));
    f.addEventListener('change', () => preview(f));
    $$('[name=kind]', f).forEach((r) => (r.onchange = sync));
    sync();

    function paintMedia() {
      $('#media').innerHTML = media.map((m, i) => `<div class="so-thumb">${m.kind === 'video' ? `<video src="${esc(m.url)}" muted preload="metadata"></video>` : `<img src="${esc(m.url)}" alt="File ${i + 1}">`}<button type="button" data-rm="${i}" aria-label="Remove file ${i + 1}">×</button></div>`).join('');
      $$('[data-rm]').forEach((b) => (b.onclick = () => { media.splice(+b.dataset.rm, 1); paintMedia(); }));
      preview(f);
    }
    paintMedia();
    $('#pick').onclick = () => $('#file').click();
    $('#file').onchange = async (ev) => {
      const files = [...ev.target.files];
      ev.target.value = '';
      if (!files.length) return;
      const fd = new FormData();
      files.forEach((x) => fd.append('files', x));
      const b = $('#pick'), label = b.textContent;
      uploading = b.disabled = true;
      b.textContent = 'Uploading…';
      try {
        const up = await call('/api/upload', { method: 'POST', body: fd });
        media = FB ? [...media, ...up] : up;
        if ($('#media')) paintMedia();
      } catch (err) { toast(err.message, true); }
      uploading = b.disabled = false;
      b.textContent = label;
    };

    // Flairs are only known through the API, so only with automatic posting.
    if (!FB && state.automatic) {
      let last = '';
      const load = async () => {
        const s = f.subreddit.value.trim();
        if (!s || s === last) return;
        last = s;
        const list = await api(`/flairs?subreddit=${encodeURIComponent(s)}`).catch(() => []);
        const box = $('#flairs');
        if (!box || last !== s) return;
        box.hidden = !list.length;
        box.innerHTML = list.length ? `<label class="field">Flair<select name="flair"><option value="">None</option>${list.map((x) => `<option value="${esc(x.id)}" ${x.id === e?.flair_id ? 'selected' : ''}>${esc(x.text)}</option>`).join('')}</select></label>` : '';
      };
      f.subreddit.addEventListener('change', load);
      load();
    }

    async function save(at) {
      if (uploading) throw new Error('Wait for the upload to finish');
      const k = type();
      if (k === 'image' && !media.length) throw new Error(FB ? 'Add a photo or video' : 'Add an image');
      if (k === 'link' && !f.link.value.trim()) throw new Error('Add the link');
      if (!Number.isFinite(at)) throw new Error('Pick a date and time');
      const flair = f.flair;
      const body = {
        text: !FB && k === 'link' ? '' : f.text.value, link: k === 'link' ? f.link.value : '', media: k === 'image' ? media : [], scheduled_at: at,
        ...(FB ? {} : { subreddit: f.subreddit.value, title: f.title.value, nsfw: f.nsfw.checked, flair_id: flair ? flair.value || null : e?.flair_id, flair_text: flair ? flair.selectedOptions[0]?.textContent : e?.flair_text }),
      };
      if (e) await api(`/posts/${e.id}`, { method: 'PUT', body: { ...body, ...(FB ? { account_id: +f.account.value } : {}) } });
      else if (FB) {
        const ids = state.accounts.length === 1 ? [state.accounts[0].id] : $$('[name=pages]:checked', f).map((x) => +x.value);
        if (!ids.length) throw new Error('Choose at least one Page');
        for (const account_id of ids) await api('/posts', { method: 'POST', body: { ...body, account_id } });
      } else await api('/posts', { method: 'POST', body });
      editing = null;
      toast(state.review ? 'Sent for approval' : at <= Date.now() ? 'On its way. This can take up to half a minute.' : `Scheduled for ${when(at)}`);
      location.hash = '#queue';
    }
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const b = $('#save');
      b.disabled = true;
      try {
        const at = new Date(f.at.value).getTime();
        if (at < Date.now()) throw new Error('Pick a time in the future');
        await save(at);
      } catch (err) { toast(err.message, true); } finally { b.disabled = false; }
    };
    if (state.review) $('#now').hidden = true;
    act($('#now'), async () => { if (f.reportValidity()) await save(Date.now()); });
  }

  // ---------- posts ----------
  const row = (p) => {
    const [cls, label] = STATUS[p.status];
    const m = p.media[0];
    const busy = p.status === 'publishing';
    return `<article class="so-post">
      ${m ? `<span class="pic">${m.kind === 'video' ? `<video src="${esc(m.url)}" muted preload="metadata"></video>` : `<img src="${esc(m.url)}" alt="" loading="lazy">`}</span>` : ''}
      <div class="grow">
        <div class="meta"><span class="pill ${cls}">${label}</span><span>${esc(when(p.published_at || p.scheduled_at))}</span><b>${esc(p.target)}</b></div>
        ${p.title ? `<b>${esc(p.title)}</b>` : ''}
        ${p.text || p.link ? `<div class="body ${p.title ? 'muted' : ''}">${esc([p.text, p.link].filter(Boolean).join('\n'))}</div>` : ''}
        ${p.error ? `<p class="error small">${esc(p.error)}${p.status === 'scheduled' ? ` Trying again ${esc(when(p.next_attempt_at))}.` : ''}</p>` : ''}
        <div class="acts">
          ${p.status === 'ready' ? `<a class="btn small primary" href="${esc(p.submit_url)}" target="_blank" rel="noopener noreferrer">Open in Reddit</a>
            <button class="btn small" type="button" data-copy="${p.id}">Copy text</button>${m ? `<a class="btn small" href="${esc(m.url)}" download>Download image</a>` : ''}
            <button class="btn small" type="button" data-posted="${p.id}">Mark as posted</button>` : ''}
          ${['scheduled', 'failed', 'ready', 'review'].includes(p.status) ? `<a class="btn small" href="#edit/${p.id}">${p.status === 'failed' ? 'Edit and retry' : 'Edit'}</a>` : ''}
          ${p.permalink ? `<a class="btn small" href="${esc(p.permalink)}" target="_blank" rel="noopener noreferrer">View on ${NAME}</a>` : ''}
          ${busy ? '' : `<button class="btn small ghost danger" type="button" data-del="${p.id}">Delete</button>`}
        </div>
      </div></article>`;
  };
  function queue() {
    const group = (title, list, empty) => (list.length || empty ? `<section class="panel"><div class="panel-head"><h2>${title}</h2></div>${list.map(row).join('') || `<p class="empty">${empty}</p>`}</section>` : '');
    const by = (...s) => posts.filter((p) => s.includes(p.status));
    main.innerHTML = `<div class="so-stack">
      ${group('Waiting for approval', by('review'))}${group('Ready to post', by('ready'))}${group('Failed', by('failed'))}
      ${group('Scheduled', by('scheduled', 'publishing'), 'Nothing scheduled. <a href="#new">Write a post</a>')}
      ${group('Published', by('published'))}</div>`;
    const get = (id) => posts.find((p) => p.id === +id);
    const again = async () => { await refresh(); if (tab() === 'queue') queue(); };
    $$('[data-copy]').forEach((b) => act(b, async () => {
      const p = get(b.dataset.copy);
      await navigator.clipboard.writeText([p.title, p.text || p.link].filter(Boolean).join('\n\n'));
      toast('Copied');
    }));
    $$('[data-posted]').forEach((b) => act(b, async () => {
      const url = prompt('Paste the address of the Reddit post (optional):', '');
      if (url === null) return;
      await api(`/posts/${b.dataset.posted}/posted`, { method: 'POST', body: { url } });
      toast('Marked as posted');
      await again();
    }));
    $$('[data-del]').forEach((b) => act(b, async () => {
      const live = get(b.dataset.del).status === 'published';
      if (!confirm(live ? `Remove this post from the list? It stays on ${NAME}.` : 'Delete this post? It will not be published.')) return;
      await api(`/posts/${b.dataset.del}`, { method: 'DELETE' });
      await again();
    }));
  }

  // ---------- settings ----------
  function settings() {
    const accts = state.accounts.map((a) => `<div class="so-acct">${a.picture ? `<img src="${esc(a.picture)}" alt="" referrerpolicy="no-referrer">` : ''}<div class="grow"><b>${FB ? '' : 'u/'}${esc(a.name)}</b>${a.error ? `<div class="error small">${esc(a.error)}</div>` : ''}</div>
      <span class="pill ${a.error ? 'bad' : 'ok'}">${a.error ? 'Reconnect' : 'Connected'}</span><button class="btn small ghost danger" type="button" data-off="${a.id}">Disconnect</button></div>`).join('');
    const uri = `<code>${esc(state.redirectUri)}</code>`;
    main.innerHTML = `<div class="so-stack">${FB ? `
      <section class="panel so-stack"><h2>Facebook Pages</h2>
        <div>${accts || '<p class="so-hint">No Page connected yet.</p>'}</div>
        ${state.loginReady ? `<div><a class="btn primary" href="/facebook/auth/connect">${accts ? 'Connect or refresh Pages' : 'Connect with Facebook'}</a></div>` : ''}
        <form class="so-form" id="tok" autocomplete="off"><label class="field">${state.loginReady ? 'Or paste an access token' : 'Access token'}<input name="token" type="password" placeholder="EAA…" required>
          <small>A system user or Page token with ${state.permissions.map((x) => `<code>${x}</code>`).join(' ')}. Meta Business Settings → System users → Generate token.</small></label>
          <div id="choose"></div><div><button class="btn ${state.loginReady ? '' : 'primary'}" type="submit">Connect</button></div></form>
        <div class="so-note"><p><b>Keep your Meta app in Live mode.</b></p><p class="so-hint">Posts made while the app is in Development mode are only visible to people with a role on the app. Pages owned by other businesses need App Review for these permissions.</p></div>
      </section>
      <section class="panel"><details ${state.loginReady ? '' : 'open'}><summary>Set up the “Connect with Facebook” button</summary>
        <ol><li>${state.metaApp ? 'Your Meta app ID and secret are already on this server.' : 'Set <b>META_APP_ID</b> and <b>META_APP_SECRET</b> in .env first.'}</li>
          <li>In the Meta app, open <b>Facebook Login for Business → Configurations</b> and create one with the three permissions above.</li>
          <li>Add ${uri} to <b>Valid OAuth Redirect URIs</b>.</li><li>Paste the configuration ID here.</li></ol>
        <form class="so-form" id="cfg"><label class="field">Configuration ID<input name="config_id" inputmode="numeric" value="${esc(state.configId)}"></label><div><button class="btn" type="submit">Save</button></div></form></details></section>`
    : `
      <section class="panel so-stack"><h2>How posts go out</h2>
        <div class="so-note"><p><b>${state.automatic ? `Text and link posts publish by themselves as u/${esc(state.accounts[0].name)}` : 'Reminder mode: you press Post in Reddit'}</b></p>
          <p class="so-hint">${state.automatic ? 'Image posts still open in Reddit\'s form for you to send.' : `At the scheduled time the post is ready under Posts and opens in Reddit filled in.${state.email ? ' You also get an email with the link.' : ' Set RESEND_API_KEY, MAIL_FROM and ALERT_EMAIL in .env to get an email too.'}`}</p></div>
      </section>
      <section class="panel"><details ${state.appReady ? 'open' : ''}><summary>Automatic posting (only with an existing Reddit app)</summary>
        <div class="so-note warn"><p>Reddit stopped accepting new API apps on 31 October 2026 and plans to end public API access in March 2027.</p><p class="so-hint">Fill this in only if Reddit already approved an app of yours. When access ends, disconnect here to go back to reminder mode.</p></div>
        ${accts}
        <form class="so-form" id="cfg" autocomplete="off"><p class="so-hint">Redirect URI for the app: ${uri}</p>
          <div class="so-two"><label class="field">Client ID<input name="client_id" value="${esc(state.clientId)}"></label><label class="field">Client secret<input name="client_secret" type="password" placeholder="${state.appReady ? 'Saved (encrypted). Leave empty to keep it.' : ''}"></label></div>
          <div class="acts"><button class="btn" type="submit">Save</button>${state.appReady ? `<a class="btn primary" href="/reddit/auth/connect">${accts ? 'Reconnect' : 'Connect'} Reddit account</a>` : ''}</div></form></details></section>`}</div>`;
    const again = async () => { await refresh(); if (tab() === 'settings') settings(); };
    const submit = (id, fn) => { const f = $(id); if (f) f.onsubmit = async (ev) => {
      ev.preventDefault();
      const b = $('[type=submit]', f);
      b.disabled = true;
      try { await fn(f); } catch (e) { toast(e.message, true); } finally { b.disabled = false; }
    }; };
    submit('#cfg', async (f) => { await api('/settings', { method: 'PUT', body: Object.fromEntries(new FormData(f)) }); toast('Saved'); await again(); });
    submit('#tok', async (f) => {
      const picks = $$('[name=pick]', f);
      const r = await api('/token', { method: 'POST', body: { token: f.token.value.trim(), ...(picks.length ? { pages: picks.filter((x) => x.checked).map((x) => x.value) } : {}) } });
      if (r.choose) {
        $('#choose').innerHTML = `<fieldset><legend>This token reaches ${r.choose.length} Pages. Which ones do you want here?</legend>${r.choose.map((p) => `<label class="so-check"><input type="checkbox" name="pick" value="${esc(p.id)}">${esc(p.name)}</label>`).join('')}</fieldset>`;
        return;
      }
      toast(`Connected ${r.connected.join(', ')}`);
      await again();
    });
    const tok = $('#tok');
    if (tok) tok.token.oninput = () => ($('#choose').innerHTML = '');
    $$('[data-off]').forEach((b) => act(b, async () => {
      if (!confirm(FB ? 'Disconnect this Page? Posts scheduled for it will fail until you pick another Page.' : 'Disconnect? Scheduled posts switch to reminder mode.')) return;
      await api(`/accounts/${b.dataset.off}`, { method: 'DELETE' });
      await again();
    }));
  }

  // ---------- navigation ----------
  const tab = () => ({ new: 'new', edit: 'new', settings: 'settings' }[location.hash.slice(1).split('/')[0]] || (location.hash ? 'queue' : 'new'));
  async function route() {
    const [name, arg] = location.hash.slice(1).split('/');
    $$('[data-tab]').forEach((a) => { const on = a.dataset.tab === tab(); a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    try {
      await refresh();
    } catch (e) {
      main.innerHTML = `<div class="panel empty">${esc(e.message)}</div>`;
      return;
    }
    if (tab() === 'settings') return settings();
    if (tab() === 'queue') return queue();
    editing = name === 'edit' ? posts.find((p) => p.id === +arg && ['scheduled', 'failed', 'ready', 'review'].includes(p.status)) || null : null;
    if (name === 'edit' && !editing) { toast('That post can no longer be edited', true); location.hash = '#queue'; return; }
    composer(name === 'new' ? arg : '');
  }
  addEventListener('hashchange', route);
  setInterval(async () => { if (document.visibilityState === 'visible' && tab() === 'queue') { try { const old = JSON.stringify(posts); await refresh(); if (tab() === 'queue' && JSON.stringify(posts) !== old) queue(); } catch { /* next time */ } } }, 10000);

  const q = new URLSearchParams(location.search);
  if (q.get('error')) toast(q.get('error'), true);
  else if (q.get('connected')) toast(`${NAME} connected`);
  if (q.size) history.replaceState(null, '', location.pathname + location.hash);
  route();
})();

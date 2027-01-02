/* Owner's Team page: people, what each may do, and posts waiting for approval. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const APPS = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', reddit: 'Reddit' };
  const LEVELS = ['No access', 'Needs my approval', 'Can publish'];
  const EXTRAS = {
    others: ['Change other people\'s posts', 'Edit, move or delete posts they did not write'],
    inbox: ['Instagram inbox', 'Read and answer DMs and comments'],
    automations: ['Instagram automations', 'Create and change auto-replies and flows'],
    insights: ['Insights and performance', 'See results, without changing anything'],
    telegram: ['Telegram bot', 'Schedule posts by messaging your bot, within the posting levels above'],
  };
  const PRESETS = {
    writer: ['Writer', { instagram: 1, facebook: 1, linkedin: 1, reddit: 1 }],
    publisher: ['Publisher', { instagram: 2, facebook: 2, linkedin: 2, reddit: 2, insights: true }],
    manager: ['Manager', { instagram: 2, facebook: 2, linkedin: 2, reddit: 2, others: true, inbox: true, automations: true, insights: true }],
  };
  const when = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  let data, timer, tele = null;
  function toast(msg, bad) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
    clearTimeout(timer); timer = setTimeout(() => (t.hidden = true), bad ? 7000 : 3500);
  }
  async function api(path = '', method = 'GET', body) {
    const r = await fetch('/api/team' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401) { location.replace('/?next=/team'); return new Promise(() => {}); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong');
    return j;
  }
  const summary = (p) => {
    const out = [];
    for (const l of [2, 1]) { const a = Object.keys(APPS).filter((k) => p[k] === l).map((k) => APPS[k]); if (a.length) out.push(`${l === 2 ? 'Publishes on' : 'Writes for approval on'} ${a.join(', ')}`); }
    for (const [k, v] of Object.entries(EXTRAS)) if (p[k]) out.push(v[0]);
    return out;
  };

  function render() {
    $('#list').innerHTML = data.members.length ? `<div class="cl-grid">${data.members.map((m) => `<article class="panel tm" data-id="${m.id}">
        <div class="tm-who"><h3>${esc(m.name)} <span class="pill ${!m.active ? 'bad' : m.joined ? 'ok' : 'warn'}">${!m.active ? 'Paused' : m.joined ? 'Active' : 'Invited'}</span></h3>
          <p class="muted small">${esc(m.email)}${m.seenAt ? ` · last seen ${esc(when(m.seenAt))}` : ''}</p>
          <ul class="tm-can">${summary(m.perms).map((x) => `<li>${esc(x)}${x === 'Telegram bot' && tele ? ` <span class="muted">(${tele.members[m.id] ? `connected: ${esc(tele.members[m.id])}` : tele.on ? 'not connected yet' : 'switched off for everyone'})</span>` : ''}</li>`).join('')}</ul></div>
        <div class="tm-acts"><button class="btn small" type="button" data-act="edit">Edit access</button>${m.active ? '<button class="btn small" type="button" data-act="link">New sign-in link</button>' : ''}${m.active && m.perms.telegram && tele?.on ? `<button class="btn small" type="button" data-act="tg">${tele.members[m.id] ? 'New Telegram link' : 'Telegram link'}</button>` : ''}
          <button class="btn small ghost" type="button" data-act="toggle">${m.active ? 'Pause' : 'Restore'}</button><button class="btn small ghost" type="button" data-act="remove">Remove</button></div>
      </article>`).join('')}</div>` : '<div class="panel empty">Nobody else has access yet.</div>';
    const w = data.waiting;
    $('#waiting').hidden = !w.length;
    $('#waiting').innerHTML = w.length ? `<div class="panel-head"><h2>Waiting for your approval</h2><span class="pill warn">${w.length}</span></div>${w.map((p) => `<div class="tm-post" data-app="${p.app}" data-id="${p.id}">
        ${p.media[0] ? (p.media[0].kind === 'video' ? `<video src="${esc(p.media[0].url)}" muted preload="metadata"></video>` : `<img src="${esc(p.media[0].url)}" alt="" loading="lazy">`) : ''}
        <div class="tm-txt"><p class="muted small"><b>${APPS[p.app]}</b>${p.target ? ` · ${esc(p.target)}` : ''} · ${esc(p.type)}${p.media.length > 1 ? ` · ${p.media.length} files` : ''} · by ${esc(p.author)}</p>
          <p class="tm-body">${esc(p.text) || '<span class="muted">No text</span>'}</p>
          <p class="small ${p.at < Date.now() ? 'error' : 'muted'}">${p.at < Date.now() ? `Its time has passed (${esc(when(p.at))}). Approving publishes it now.` : `Goes out ${esc(when(p.at))}`}</p></div>
        <div class="tm-acts"><button class="btn small primary" type="button" data-review="1">Approve</button><button class="btn small" type="button" data-review="0">Send back</button><a class="btn small ghost" href="${esc(p.edit)}">Open</a></div>
      </div>`).join('')}` : '';
  }

  function form(m) {
    const p = m ? m.perms : PRESETS.writer[1];
    const box = $('#edit');
    box.hidden = false;
    box.innerHTML = `<form id="tf" autocomplete="off"><h2>${m ? `Access for ${esc(m.name)}` : 'Add team member'}</h2>
      <div class="tm-two"><label>Name<input name="name" maxlength="60" required value="${esc(m?.name || '')}"></label>
        ${m ? '' : `<label>Email<input name="email" type="email" maxlength="200" required></label>`}</div>
      <div class="tm-presets"><span class="muted small">Start from</span>${Object.entries(PRESETS).map(([k, v]) => `<button class="btn small" type="button" data-preset="${k}">${v[0]}</button>`).join('')}</div>
      <fieldset><legend>Posting</legend>${Object.entries(APPS).map(([k, n]) => `<div class="tm-row"><span>${n}</span><select name="${k}" aria-label="${n}">${LEVELS.map((l, i) => `<option value="${i}">${l}</option>`).join('')}</select></div>`).join('')}</fieldset>
      <fieldset><legend>Also allow</legend>${Object.entries(EXTRAS).map(([k, [t, d]]) => `<label class="tm-check"><input type="checkbox" name="${k}"><span><b>${t}</b><small class="muted">${d}</small></span></label>`).join('')}</fieldset>
      <div class="tm-acts"><button class="btn primary" type="submit">${m ? 'Save access' : 'Send invite'}</button><button class="btn ghost" type="button" id="cancel">Cancel</button></div></form>`;
    const f = $('#tf');
    const fill = (x) => { for (const k of Object.keys(APPS)) f[k].value = String(x[k] || 0); for (const k of Object.keys(EXTRAS)) f[k].checked = !!x[k]; };
    fill(p);
    $$('[data-preset]', f).forEach((b) => (b.onclick = () => fill(PRESETS[b.dataset.preset][1])));
    $('#cancel').onclick = () => (box.hidden = true);
    f.onsubmit = async (e) => {
      e.preventDefault();
      const b = $('[type=submit]', f);
      b.disabled = true;
      const perms = Object.fromEntries([...Object.keys(APPS).map((k) => [k, Number(f[k].value)]), ...Object.keys(EXTRAS).map((k) => [k, f[k].checked])]);
      try {
        const r = await api(m ? `/${m.id}` : '', m ? 'PUT' : 'POST', { name: f.elements.name.value, ...(m ? {} : { email: f.email.value }), perms });
        done(r);
        box.hidden = true;
        if (m) toast('Access saved. It applies right away.');
      } catch (x) { toast(x.message, true); } finally { b.disabled = false; }
    };
    box.scrollIntoView({ block: 'nearest' });
    f.elements.name.focus();
  }
  function done(r) {
    data = r;
    render();
    const i = r.invite;
    if (!i) return;
    showLink(i.emailed ? `Invite sent to ${i.email}` : `The invite email to ${i.email} was not sent`, `${i.emailed ? 'You can also send this link yourself.' : `${i.emailError}. Send this link yourself.`} It works once, for 7 days, for whoever opens it first.`, i.link);
  }
  function showLink(title, text, link) {
    const box = $('#invite');
    box.hidden = false;
    box.innerHTML = `<div><b>${esc(title)}</b><p class="muted small">${esc(text)}</p></div>
      <div class="tm-link"><input readonly aria-label="Link" value="${esc(link)}"><button class="btn" type="button" id="copy">Copy</button><button class="btn ghost" type="button" id="hide">Done</button></div>`;
    $('#copy').onclick = async () => { try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch { $('input', box).select(); } };
    $('#hide').onclick = () => { box.hidden = true; box.innerHTML = ''; };
    box.scrollIntoView({ block: 'nearest' });
  }

  async function tgApi(path = '', method = 'GET', body) {
    const r = await fetch('/api/telegram' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong');
    return j;
  }
  function paintTg() {
    const box = $('#tg');
    box.hidden = !tele;
    if (!tele) return;
    box.innerHTML = `<div class="panel-head"><h2>Post from Telegram</h2><span class="pill ${tele.problem ? 'bad' : tele.on ? 'ok' : ''}">${tele.problem ? 'Problem' : tele.on ? 'On' : 'Off'}</span></div>
      <p class="muted">Send your bot a photo with the caption, hashtags and a line like “kal 6 pm”, “reel kal 6 pm” or “story kal 6 pm”. It is scheduled and shows on your calendar. Team members can do the same once you switch on “Telegram bot” in their access.</p>
      ${tele.problem ? `<p class="error">${esc(tele.problem)}</p>` : ''}
      ${tele.hasToken ? `<p>Bot: <b>@${esc(tele.bot)}</b>${tele.on ? `. Your Telegram: ${tele.owner ? `<b>${esc(tele.owner)}</b>` : 'not connected'}` : ''}</p>
        <div class="tm-acts"><button class="btn small ${tele.on ? '' : 'primary'}" type="button" id="tg-toggle">${tele.on ? 'Switch off' : 'Switch on'}</button>${tele.on && !tele.owner ? '<button class="btn small primary" type="button" id="tg-me">Connect my Telegram</button>' : ''}${tele.on ? `<a class="btn small ghost" href="https://t.me/${encodeURIComponent(tele.bot)}" target="_blank" rel="noopener">Open the bot</a>` : ''}</div>`
      : '<p>First connect a bot: make one with @BotFather in Telegram and paste its token.</p><div class="tm-acts"><a class="btn small primary" href="/#reminders">Connect a bot</a></div>'}`;
    const act = (id, fn) => { const b = $(id); if (b) b.onclick = async () => { b.disabled = true; try { await fn(); } catch (e) { toast(e.message, true); b.disabled = false; } }; };
    act('#tg-toggle', async () => { tele = await tgApi('', 'PUT', { on: !tele.on }); paintTg(); render(); });
    act('#tg-me', async () => location.assign((await tgApi('/link', 'POST', {})).link));
  }
  $('#add').onclick = () => form(null);
  $('#list').onclick = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const m = data.members.find((x) => x.id === Number(b.closest('[data-id]').dataset.id));
    const act = b.dataset.act;
    if (act === 'edit') return form(m);
    if (act === 'remove' && !confirm(`Remove ${m.name}? They are signed out right away. Posts they wrote stay.`)) return;
    b.disabled = true;
    try {
      if (act === 'tg') { showLink(`Telegram link for ${m.name}`, `Send it to ${m.name}. Opening it connects their Telegram account to your bot. It works once, for 7 days, for whoever opens it first.`, (await tgApi('/link', 'POST', { member_id: m.id })).link); b.disabled = false; }
      else if (act === 'link') done(await api(`/${m.id}/link`, 'POST', {}));
      else if (act === 'remove') { done(await api(`/${m.id}`, 'DELETE')); toast(`${m.name} removed`); }
      else { done(await api(`/${m.id}`, 'PUT', { active: !m.active })); toast(m.active ? `${m.name} is paused and signed out` : `${m.name} has access again`); }
    } catch (x) { b.disabled = false; toast(x.message, true); }
  };
  $('#waiting').onclick = async (e) => {
    const b = e.target.closest('[data-review]');
    if (!b) return;
    const row = b.closest('.tm-post'), approve = b.dataset.review === '1';
    let note;
    if (!approve) { note = prompt('What should they change?', ''); if (note === null) return; }
    b.disabled = true;
    try {
      done(await api(`/review/${row.dataset.app}/${row.dataset.id}`, 'POST', { approve, note }));
      toast(approve ? 'Approved' : 'Sent back');
    } catch (x) { b.disabled = false; toast(x.message, true); }
  };
  const load = async () => { tele = await tgApi().catch(() => null); data = await api(); render(); paintTg(); };
  load().catch((e) => { $('#list').innerHTML = `<div class="panel empty">${esc(e.message)}</div>`; $('#add').hidden = true; });
})();

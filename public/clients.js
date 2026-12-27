/* Owner's Clients page: one row per client instance, with a switch per tool. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NAMES = { dm: 'IG DMs', scheduler: 'IG Scheduler', linkedin: 'LinkedIn', whatsapp: 'WhatsApp', facebook: 'Facebook', reddit: 'Reddit' };
  const ago = (ms) => {
    if (!ms) return 'no activity yet';
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 3600) return `active ${Math.max(1, Math.floor(s / 60))}m ago`;
    if (s < 86400) return `active ${Math.floor(s / 3600)}h ago`;
    return `active ${Math.floor(s / 86400)}d ago`;
  };
  let timer;
  function toast(msg, bad = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (bad ? ' bad' : '');
    t.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => (t.hidden = true), 3500);
  }
  async function api(path, opts = {}, base = '/api/clients') {
    const r = await fetch(base + path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (r.status === 401) { location.replace('/?next=/clients'); throw new Error('Not signed in'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Something went wrong (${r.status})`);
    return j;
  }

  const day = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  function trialRow(c) {
    if (c.online && c.deleteAt) return `<div class="cl-trial"><span class="pill bad">Deleted by its owner, data goes on ${day(c.deleteAt)}</span></div>`;
    if (!c.online || !c.trial) return '';
    const t = c.trial;
    return `<div class="cl-trial"><span class="pill ${t.ended ? 'bad' : t.daysLeft <= 2 ? 'warn' : ''}">${t.ended ? `Trial ended ${day(t.endsAt)}` : `Trial: ${plural(t.daysLeft, 'day')} left`}</span>
      <button class="btn" type="button" data-extend>Extend</button><button class="btn" type="button" data-permanent>Make permanent</button></div>`;
  }

  // ---------- trial requests ----------
  const STATUS = { pending: ['warn', 'New'], approved: ['', 'Setting up'], ready: ['ok', 'Ready'], customer: ['ok', 'Customer'], failed: ['bad', 'Setup failed'], declined: ['', 'Declined'] };
  const tick = (ok) => (ok ? ' <span title="Confirmed" style="color:var(--ok)">✓</span>' : ' <span title="Not confirmed">(not confirmed)</span>');
  function requestRow(r) {
    const [cls, label] = STATUS[r.status] || ['', r.status];
    const info = [`<a href="https://www.instagram.com/${encodeURIComponent(r.ig)}/" target="_blank" rel="noopener">@${esc(r.ig)}</a>${tick(r.ig_ok)}`, `${esc(r.email)}${tick(r.email_ok)}`, r.phone ? `${esc(r.phone)}${tick(r.phone_ok)}` : '', day(r.created_at)].filter(Boolean).join(' · ');
    const extra = r.status === 'failed' ? esc(r.error)
      : r.status === 'ready' ? (r.mailed ? 'Login details emailed' : `Email not sent. Password: <code>scripts/client.sh password ${esc(r.client)}</code>`) : '';
    const acts = r.status === 'pending' ? `<label>Address <input name="name" value="${esc(r.suggested)}" maxlength="31" spellcheck="false" aria-label="Subdomain for ${esc(r.name)}"></label><button class="btn primary" type="button" data-act="approve">Approve</button><button class="btn" type="button" data-act="decline">Decline</button>`
      : r.status === 'failed' ? '<button class="btn primary" type="button" data-act="approve">Try again</button><button class="btn" type="button" data-act="decline">Decline</button>'
        : r.status === 'approved' ? '' : '<button class="btn ghost" type="button" data-act="remove">Remove from list</button>';
    return `<div class="tr" data-id="${r.id}"><div class="tr-who"><b>${esc(r.name)}</b>${r.business ? `, ${esc(r.business)}` : ''} <span class="pill ${cls}">${label}</span><div class="meta">${info}</div>${extra ? `<div class="meta">${extra}</div>` : ''}</div><div class="tr-acts">${acts}</div></div>`;
  }
  let poll;
  function showTrials(d) {
    const box = $('#trials');
    box.hidden = !d.open && !d.requests.length;
    const waiting = d.requests.some((r) => r.status === 'approved');
    const auto = d.checkedAt && Date.now() - d.checkedAt < 5 * 60_000;
    box.innerHTML = `<div class="panel-head"><h2>Free trial requests</h2><span class="muted small">${d.open ? `${d.days} days · ${d.auto ? `${d.active} of ${d.maxActive} places used` : 'you approve each one'}${d.unfinished ? ` · ${d.unfinished} not finished signing up` : ''} · <a href="/register" target="_blank" style="color:var(--accent-2)">open the form</a>` : 'The form is closed'}</span></div>
      ${waiting && !auto ? '<p class="hint" style="margin:0 0 12px">Approved trials are waiting. On the server run <code>scripts/client.sh trials</code>, or once <code>scripts/client.sh trials --install</code> to make it automatic.</p>' : ''}
      ${d.requests.length ? d.requests.map(requestRow).join('') : '<p class="muted" style="margin:0">No trials yet. Share the form link and they appear here.</p>'}`;
    clearTimeout(poll);
    // While one is being set up, keep looking, unless you are typing a name.
    if (waiting) poll = setTimeout(() => { if (box.contains(document.activeElement)) return showTrials(d); loadTrials().then((n) => { if (!n.requests.some((r) => r.status === 'approved')) load(); }).catch(() => {}); }, 10_000);
  }
  async function loadTrials() {
    const d = await api('', {}, '/api/trials');
    showTrials(d);
    return d;
  }
  $('#trials').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const row = b.closest('[data-id]');
    const act = b.dataset.act;
    if (act === 'decline' && !confirm('Decline this request? They are not told automatically.')) return;
    b.disabled = true;
    try {
      const path = '/' + row.dataset.id;
      showTrials(act === 'remove' ? await api(path, { method: 'DELETE' }, '/api/trials')
        : await api(`${path}/${act}`, { method: 'POST', body: act === 'approve' ? { name: row.querySelector('input')?.value } : {} }, '/api/trials'));
      toast({ approve: 'Approved', decline: 'Declined', remove: 'Removed from the list' }[act]);
    } catch (err) { b.disabled = false; toast(err.message, true); }
  });

  let apps = ['dm', 'scheduler', 'linkedin', 'whatsapp', 'facebook', 'reddit'];
  function row(c) {
    const meta = c.online
      ? [c.account?.instagram ? `Instagram @${c.account.instagram}` : `Instagram @${c.ig} · not connected yet`, c.account?.whatsapp ? `WhatsApp ${c.account.whatsapp}` : '', ago(c.lastActivityAt)].filter(Boolean)
      : [`Offline: ${c.error}`];
    const allOff = c.online && apps.every((a) => !c.apps?.[a]);
    return `<div class="panel cl${c.online ? '' : ' off'}" data-name="${esc(c.name)}">
      <div class="cl-name"><b>${esc(c.name)}</b> ${c.online ? (allOff ? '<span class="pill warn">Everything off</span>' : '<span class="pill ok">Online</span>') : '<span class="pill bad">Offline</span>'}
        <div><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.url.replace(/^https?:\/\//, ''))}</a></div>
        <div class="meta">${meta.map((m) => `<span>${esc(m)}</span>`).join('')}</div>${trialRow(c)}</div>
      <div class="cl-toggles">${apps.map((a) => `<label class="tg${c.apps?.[a] ? ' on' : ''}"><span class="sw"><input type="checkbox" data-app="${a}" ${c.apps?.[a] ? 'checked' : ''} ${c.online ? '' : 'disabled'} aria-label="${esc(NAMES[a])} for ${esc(c.name)}"><i></i></span><span class="t">${esc(NAMES[a])}</span></label>`).join('')}</div>
    </div>`;
  }

  async function load() {
    const d = await api('/');
    apps = d.apps;
    const f = $('#upsell');
    if (document.activeElement?.form !== f) { f.message.value = d.upsell.message || ''; f.contact.value = d.upsell.contact || ''; }
    $('#list').innerHTML = d.clients.length
      ? d.clients.map(row).join('')
      : '<div class="panel empty">No clients yet. On the server run <code>scripts/client.sh add &lt;name&gt; &lt;instagram_username&gt;</code> and they appear here.</div>';
  }

  $('#list').addEventListener('change', async (e) => {
    const input = e.target.closest('input[data-app]');
    if (!input) return;
    const card = input.closest('[data-name]');
    const name = card.dataset.name;
    input.disabled = true;
    try {
      await api('/' + encodeURIComponent(name), { method: 'PUT', body: { apps: { [input.dataset.app]: input.checked } } });
      input.closest('.tg').classList.toggle('on', input.checked);
      toast(`${NAMES[input.dataset.app]} ${input.checked ? 'unlocked' : 'locked'} for ${name}`);
    } catch (err) {
      input.checked = !input.checked;
      toast(err.message, true);
    } finally {
      input.disabled = false;
    }
  });
  $('#list').addEventListener('click', async (e) => {
    const ext = e.target.closest('[data-extend]');
    const perm = e.target.closest('[data-permanent]');
    if (!ext && !perm) return;
    const name = e.target.closest('[data-name]').dataset.name;
    let body = { permanent: true };
    if (ext) {
      const v = prompt(`Extend the trial of ${name} by how many days?`, '7');
      if (v === null) return;
      body = { extendDays: Number(v) };
    } else if (!confirm(`Make ${name} permanent? The account will have no end date.`)) return;
    try {
      await api(`/${encodeURIComponent(name)}/trial`, { method: 'PUT', body });
      toast(ext ? `Trial of ${name} extended` : `${name} is permanent`);
      await load();
    } catch (err) { toast(err.message, true); }
  });
  $('#upsell').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/upsell', { method: 'PUT', body: { message: e.target.message.value, contact: e.target.contact.value } });
      const bad = r.results.filter((x) => !x.ok);
      toast(bad.length ? `Saved; ${bad.length} client(s) offline will get it next time you save` : 'Saved for all clients', !!bad.length);
    } catch (err) { toast(err.message, true); }
  };
  loadTrials().catch(() => { /* the client list shows its own error */ });
  $('#refresh').onclick = () => Promise.all([load(), loadTrials()]).catch((err) => toast(err.message, true));
  load().catch((err) => { $('#list').innerHTML = `<div class="panel empty">${esc(err.message)}</div>`; });
})();

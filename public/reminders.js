/* Reminders and Telegram alerts panel on the home page. */
(() => {
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  let data = null, editing = null, changing = false, timer;

  function toast(msg, bad) {
    const t = $('#toast');
    t.textContent = msg; t.className = 'toast' + (bad ? ' bad' : ''); t.hidden = false;
    clearTimeout(timer); timer = setTimeout(() => (t.hidden = true), 4500);
  }
  async function api(url, method = 'GET', body) {
    const r = await fetch('/api/reminders' + url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong');
    return j;
  }
  const act = (fn, ok) => async () => { try { data = await fn(); paint(); if (ok) toast(ok); } catch (e) { toast(e.message, true); } };
  const when = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const local = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  function button(label, name, fn, cls = '') {
    const b = el('button', 'btn small ' + cls, label);
    b.type = 'button'; b.setAttribute('aria-label', `${label}: ${name}`); b.onclick = fn;
    return b;
  }
  function paint() {
    const t = data.telegram, list = $('#rem-list');
    list.replaceChildren(...data.reminders.map((r) => {
      const row = el('div', 'row rem-row' + (r.done_at ? ' done' : ''));
      const txt = el('span', 'txt');
      const late = !r.done_at && r.due_at <= Date.now();
      txt.append(el('b', '', r.title), el('span', late ? 'late' : '', when(r.due_at) + (r.done_at ? ', done' : r.notified_at ? ', sent' : late ? ', due' : '')));
      if (r.note) txt.append(el('span', '', r.note));
      const acts = el('span', 'rem-acts');
      acts.append(button(r.done_at ? 'Undo' : 'Done', r.title, act(() => api(`/${r.id}/done`, 'POST', { done: !r.done_at }))));
      if (!r.done_at) acts.append(button('Edit', r.title, () => edit(r), 'ghost'));
      acts.append(button('Delete', r.title, act(() => api(`/${r.id}`, 'DELETE'), 'Reminder deleted'), 'ghost'));
      row.append(txt, acts);
      return row;
    }));
    if (!data.reminders.length) list.append(el('div', 'empty', 'No reminders yet.'));
    $('#rem-state').textContent = t.ready ? (t.alerts ? 'Telegram on' : 'Telegram paused') : 'Telegram not connected';
    $('#rem-state').className = 'lf-state' + (t.ready && t.alerts ? ' ok' : '');
    $('#tg-on').hidden = !t.ready || changing;
    $('#tg-form').hidden = t.ready && !changing;
    $('#tg-who').textContent = t.ready ? `Alerts go to ${t.chatName} from @${t.bot}` : '';
    $('#tg-alerts').checked = t.alerts;
    $('#tg-form').token.placeholder = t.hasToken ? 'Saved (encrypted). Leave empty to keep it.' : '123456789:AA…';
  }
  function edit(r) {
    editing = r?.id ?? null;
    const f = $('#rem-form');
    f.title.value = r?.title ?? ''; f.note.value = r?.note ?? ''; f.when.value = r ? local(r.due_at) : '';
    $('#rem-save').textContent = r ? 'Save reminder' : 'Add reminder';
    $('#rem-cancel').hidden = !r;
    if (r) f.title.focus();
  }
  $('#rem-cancel').onclick = () => edit(null);
  $('#rem-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, b = $('#rem-save'); b.disabled = true;
    try {
      data = await api(editing ? `/${editing}` : '', editing ? 'PUT' : 'POST', { title: f.title.value, note: f.note.value, due_at: new Date(f.when.value).getTime() });
      toast(editing ? 'Reminder saved' : 'Reminder added'); edit(null); paint();
    } catch (err) { toast(err.message, true); } finally { b.disabled = false; }
  };
  $('#tg-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, b = $('#tg-connect'); b.disabled = true;
    try {
      const r = await api('/telegram', 'POST', { token: f.token.value.trim() });
      data = r; f.token.value = '';
      if (!r.found) { paint(); return toast(`Open @${r.bot} in Telegram, send it any message, then press Connect again.`, true); }
      changing = false;
      data = await api('/telegram/test', 'POST', {});
      paint(); toast(`Connected to ${r.chatName}. Check Telegram for the test message.`);
    } catch (err) { toast(err.message, true); } finally { b.disabled = false; }
  };
  $('#tg-test').onclick = act(() => api('/telegram/test', 'POST', {}), 'Test sent. Check Telegram.');
  $('#tg-alerts').onchange = (e) => act(() => api('/telegram', 'PUT', { alerts: e.target.checked }))();
  $('#tg-change').onclick = () => { changing = true; paint(); $('#tg-form').token.focus(); };

  // The home page fires this after sign-in and every minute, so "due" and "sent" stay current.
  window.addEventListener('hub:render', async () => {
    if ($('#reminders').hidden) return;
    const first = !data;
    try { data = await api(''); paint(); } catch { return; }
    if (first && location.hash === '#reminders') $('#reminders').scrollIntoView();
  });
})();

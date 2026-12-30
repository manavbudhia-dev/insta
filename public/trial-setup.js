/* The trial page. The emailed link brings a token after the #, only ever sent in a request body; after that a cookie knows this browser. */
(() => {
  const $ = (s) => document.querySelector(s);
  let token = location.hash.slice(1);
  const PAGES = ['loading', 'setup', 'working', 'ready', 'waiting', 'expired'];
  const show = (id) => { for (const x of PAGES) $('#' + x).hidden = x !== id; };
  const say = (el, msg) => { el.textContent = msg; el.hidden = !msg; };
  async function api(path, body = {}) {
    let r;
    try {
      r = await fetch('/api/trial' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, ...body }) });
    } catch { throw new Error('No connection. Please try again.'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong. Please try again.'), { status: r.status });
    return j;
  }

  let timer;
  let code = '';
  const again = (ms) => { clearTimeout(timer); timer = setTimeout(poll, ms); };
  function render(s) {
    if (s.status === 'new') {
      show('setup');
      code = s.code;
      $('#email').textContent = s.email;
      $('#code').textContent = s.code;
      $('#ig-chat').hidden = !s.igChat || s.igVerified;
      if (s.igChat) { $('#ig-user').textContent = '@' + s.igChat.user; $('#ig-link').href = s.igChat.url; }
      $('#ig-field').hidden = s.igVerified;
      say($('#ig-done'), s.igVerified ? `@${s.ig} is confirmed` : '');
      $('#wa-link').hidden = !s.waChat || s.phoneVerified;
      if (s.waChat) $('#wa-link').href = s.waChat;
      $('#phone-field').hidden = s.phoneVerified || !!s.waChat;
      say($('#phone-done'), s.phoneVerified ? `${s.phone} is confirmed` : '');
      // Only worth asking while a code could still arrive.
      if ((s.igChat && !s.igVerified) || (s.waChat && !s.phoneVerified)) again(4000);
    } else if (s.status === 'approved') { show('working'); again(5000); }
    else if (s.status === 'ready' || s.status === 'customer') show('ready');
    else {
      show('waiting');
      $('#waiting-text').textContent = s.status === 'failed'
        ? `Something went wrong while setting up. We have been told and will fix it. The login details then arrive at ${s.email}.`
        : `All trial places are taken right now. When yours opens, the login details arrive at ${s.email}.`;
      again(30000);
    }
  }
  async function poll() {
    try {
      const s = await api('/state');
      if (token) { token = ''; history.replaceState(null, '', '/trial'); } // signed in now: a refresh or bookmark works too
      $('#who').textContent = s.email;
      $('#account').hidden = false;
      render(s);
    } catch (e) {
      if (e.status === 401) return location.replace('/register');
      if (e.status === 410 || e.status === 404) { if (e.status === 404) $('#expired-text').textContent = e.message; return show('expired'); }
      if (!$('#loading').hidden) $('#loading p').textContent = e.message;
      again(8000);
    }
  }
  const copy = () => navigator.clipboard?.writeText(code).then(() => { $('#copy').textContent = 'Copied'; setTimeout(() => ($('#copy').textContent = 'Copy'), 2000); }).catch(() => {});
  $('#copy').onclick = copy;
  // Opens in this tab: links to a new tab often do nothing inside the browser of a mail app.
  $('#ig-link').onclick = () => {
    copy();
    say($('#ig-wait'), 'Waiting for your message. If Instagram did not open or nothing changes here, type your username above instead.');
  };
  // Back from Instagram or WhatsApp: look right away.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('#setup').hidden) poll(); });

  $('#form').onsubmit = async (e) => {
    e.preventDefault();
    say($('#error'), '');
    $('#go').disabled = true;
    clearTimeout(timer);
    try { render(await api('/start', { ig: e.target.ig.value, phone: e.target.phone.value, agree: e.target.agree.checked })); } catch (x) { say($('#error'), x.message); again(4000); } finally { $('#go').disabled = false; }
  };
  $('#open-app').onclick = async () => {
    say($('#open-error'), '');
    $('#open-app').disabled = true;
    try { location.href = (await api('/open')).url; } catch (x) { say($('#open-error'), x.message); $('#open-app').disabled = false; }
  };
  $('#signout').onclick = async () => {
    try { await api('/signout'); location.replace('/register'); } catch { /* still signed in */ }
  };
  poll();
})();

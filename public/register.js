/* Register for a free trial, or ask for a link to one that exists. Both end at "check your email". */
(() => {
  const $ = (s) => document.querySelector(s);
  const form = $('#form');
  const show = (id) => { for (const x of ['open', 'done', 'closed']) $('#' + x).hidden = x !== id; };
  fetch('/api/trial').then((r) => r.json()).then((d) => {
    if (d.days) $('#days').textContent = d.days;
    $('#google').hidden = $('#or').hidden = !(d.open && d.google);
    if (d.open) return;
    const a = $('#closed-contact');
    a.textContent = d.contact;
    if (d.contact.includes('@')) a.href = 'mailto:' + d.contact;
    show('closed');
  }).catch(() => { /* the form still works */ });

  // Sent back here when Google sign-in could not go on.
  const failed = new URLSearchParams(location.search).get('error');
  if (failed) { $('#error').textContent = failed; $('#error').hidden = false; history.replaceState(null, '', '/register'); }

  let signin = false;
  function mode(on) {
    signin = on;
    for (const el of document.querySelectorAll('[data-new]')) el.hidden = on;
    form.name.required = !on;
    $('#title').textContent = on ? 'Sign in' : 'Create your account';
    $('#intro').hidden = on;
    $('#go').textContent = on ? 'Email me a link' : 'Register';
    $('#switch-text').textContent = on ? 'New here?' : 'Already registered?';
    $('#switch').textContent = on ? 'Create an account' : 'Sign in';
    $('#error').hidden = true;
  }
  $('#switch').onclick = () => { mode(!signin); (signin ? form.email : form.name).focus(); };

  /** Returns what went wrong, or ''. */
  async function send() {
    try {
      const r = await fetch(signin ? '/api/trial/signin' : '/api/trial', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      const j = await r.json().catch(() => ({}));
      return r.ok ? '' : j.error || 'Something went wrong. Please try again.';
    } catch { return 'No connection. Please try again.'; }
  }
  let timer;
  function cooldown() {
    const b = $('#resend');
    let left = 60;
    clearInterval(timer);
    b.disabled = true;
    const tick = () => {
      b.textContent = left > 0 ? `Send again in ${left}s` : 'Send again';
      if (left-- <= 0) { b.disabled = false; clearInterval(timer); }
    };
    tick();
    timer = setInterval(tick, 1000);
  }
  const say = (el, msg) => { el.textContent = msg; el.hidden = !msg; };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    say($('#error'), '');
    const err = await send();
    btn.disabled = false;
    if (err) return say($('#error'), err);
    $('#done-text').textContent = signin ? 'If this address is registered, a link is on its way to' : 'We sent a link to';
    $('#done-email').textContent = form.email.value.trim();
    say($('#resend-error'), '');
    show('done');
    cooldown();
  };
  $('#resend').onclick = async () => {
    $('#resend').disabled = true;
    const err = await send();
    say($('#resend-error'), err);
    cooldown();
  };
  $('#change').onclick = () => { show('open'); form.email.focus(); };
})();

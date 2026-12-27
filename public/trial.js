/* Public free trial form: name and email, then "check your email". */
(() => {
  const $ = (s) => document.querySelector(s);
  const form = $('#form');
  const show = (id) => { for (const x of ['open', 'done', 'closed']) $('#' + x).hidden = x !== id; };
  fetch('/api/trial').then((r) => r.json()).then((d) => {
    if (d.days) $('#days').textContent = d.days;
    if (d.open) return;
    const a = $('#closed-contact');
    a.textContent = d.contact;
    if (d.contact.includes('@')) a.href = 'mailto:' + d.contact;
    show('closed');
  }).catch(() => { /* the form still works */ });

  /** Returns what went wrong, or ''. */
  async function send() {
    try {
      const r = await fetch('/api/trial', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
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

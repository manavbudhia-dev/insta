/* Public free trial form. */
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
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    const err = $('#error');
    err.hidden = true;
    btn.disabled = true;
    try {
      const r = await fetch('/api/trial', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
      $('#done-email').textContent = form.email.value.trim();
      show('done');
    } catch (x) {
      err.textContent = x instanceof TypeError ? 'No connection. Please try again.' : x.message;
      err.hidden = false;
    } finally {
      btn.disabled = false;
    }
  };
})();

/* Reports: a small dashboard on the home page, drawn when its tab is opened. */
window.Report = (() => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  const STATUS = { new: 'New', confirmed: 'Preparing', ready: 'Ready', dispatched: 'On the way', delivered: 'Delivered', cancelled: 'Cancelled' };
  const WEEK = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];
  let days = 30;
  const hour = (h) => new Date(2000, 0, 1, h).toLocaleTimeString('en-US', { hour: 'numeric' });
  const span = (ms) => (ms < 60_000 ? 'under a minute' : ms < 3600_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 360_000) / 10} hour${Math.round(ms / 360_000) === 10 ? '' : 's'}`);
  const date = (iso, o = { day: 'numeric', month: 'short' }) => new Date(`${iso}T12:00`).toLocaleDateString('en-US', o);
  /** Against the same number of days before. No percentage when there was nothing to compare with. */
  function delta(v, prev) {
    if (!prev) return `<small>${v ? 'None in the period before' : 'No change'}</small>`;
    const p = Math.round(((v - prev) / prev) * 100);
    return `<small class="${p > 0 ? 'up' : p < 0 ? 'down' : ''}">${p > 0 ? '▲' : p < 0 ? '▼' : ''} ${p ? `${Math.abs(p)}%` : 'Same'} vs previous ${days} days</small>`;
  }
  const tile = (label, value, note) => `<div class="ov-card rp-tile"><span>${label}</span><b>${value}</b>${note}</div>`;
  const bars = (list, unit) => {
    const max = Math.max(1, ...list.map((x) => x.n));
    return `<ul class="rp-bars">${list.map((x) => `<li><div><span>${esc(x.name)}</span><b>${num(x.n)}${unit ? ` ${unit}${x.n === 1 ? '' : 's'}` : ''}</b></div><i><u style="width:${x.n ? Math.max(1.5, (x.n / max) * 100) : 0}%"></u></i>${x.note ? `<small>${esc(x.note)}</small>` : ''}</li>`).join('')}</ul>`;
  };
  const panel = (title, body, cls = '') => `<section class="ov-card rp-panel ${cls}"><h2>${title}</h2>${body}</section>`;
  const none = (t) => `<p class="rp-none">${t}</p>`;

  /** Orders over time: one column a day, or a week when there are too many days to tell apart. */
  function columns(r) {
    const step = r.days > 31 ? 7 : 1, out = [];
    for (let i = r.dates.length; i > 0; i -= step) {
      const a = Math.max(0, i - step);
      out.unshift({ n: r.orders.perDay.slice(a, i).reduce((x, y) => x + y, 0), label: step === 1 ? date(r.dates[a], { weekday: 'short', day: 'numeric', month: 'short' }) : `${date(r.dates[a])} to ${date(r.dates[i - 1])}`, tick: date(r.dates[a]) });
    }
    const max = Math.max(...out.map((c) => c.n)), top = max <= 4 ? 4 : Math.ceil(max / 4) * 4;
    const every = Math.ceil(out.length / 6);
    return `<div class="rp-plot" role="img" aria-label="Orders per ${step === 1 ? 'day' : 'week'}, highest ${max}">
        <div class="rp-grid">${[4, 3, 2, 1, 0].map((k) => `<span>${(top / 4) * k}</span>`).join('')}</div>
        <div class="rp-cols">${out.map((c) => `<div data-tip="${esc(c.label)}: ${c.n} order${c.n === 1 ? '' : 's'}"><u style="height:${(c.n / top) * 100}%"></u></div>`).join('')}</div></div>
      <div class="rp-x">${out.map((c, i) => `<span>${(out.length - 1 - i) % every === 0 ? c.tick : ''}</span>`).join('')}</div>
      <details class="rp-table"><summary>Show as a table</summary><table><thead><tr><th>${step === 1 ? 'Day' : 'Week'}</th><th>Orders</th></tr></thead><tbody>${out.map((c) => `<tr><td>${esc(c.label)}</td><td>${c.n}</td></tr>`).join('')}</tbody></table></details>`;
  }

  function draw(box, r) {
    const replies = r.replies.auto + r.replies.manual, share = replies ? Math.round((r.replies.auto / replies) * 100) : 0;
    const best = r.items[0];
    // The few things worth knowing, in words. Only what the numbers really show.
    const facts = [
      best && r.orders.value > 1 && `<b>${esc(best.name)}</b> is ordered most: ${best.orders} of ${r.orders.value} orders.`,
      r.orders.toConfirm && `<a href="/dm/#orders">${r.orders.toConfirm} order${r.orders.toConfirm === 1 ? '' : 's'}</a> still need${r.orders.toConfirm === 1 ? 's' : ''} your confirmation.`,
      r.busy.weekday !== null && r.messages.value >= 10 && `Most messages come on <b>${WEEK[r.busy.weekday]}</b> and around <b>${hour(r.busy.hour)}</b>.`,
      r.customers.repeat && `<b>${r.customers.repeat}</b> customer${r.customers.repeat === 1 ? '' : 's'} ordered more than once.`,
      r.sales.without && r.orders.value && `${r.sales.without} order${r.sales.without === 1 ? ' has' : 's have'} no clear total, so ${r.sales.without === 1 ? 'it is' : 'they are'} not in the order value.`,
    ].filter(Boolean);
    box.innerHTML = `
      <div class="rp-tiles">
        ${tile('Orders', num(r.orders.value), delta(r.orders.value, r.orders.prev))}
        ${tile('Order value', `₹${num(r.sales.value)}`, delta(r.sales.value, r.sales.prev))}
        ${tile('Messages received', num(r.messages.value), delta(r.messages.value, r.messages.prev))}
        ${tile('New people', num(r.newContacts.value), delta(r.newContacts.value, r.newContacts.prev))}
        ${tile('Answered automatically', replies ? `${share}%` : '–', `<small>${replies ? `${num(r.replies.auto)} of ${num(replies)} replies` : 'No replies yet'}</small>`)}
        ${tile('Usual reply time', r.replies.medianMs === null ? '–' : span(r.replies.medianMs), `<small>${r.replies.medianMs === null ? 'No replies yet' : 'Half are answered faster'}</small>`)}
      </div>
      ${facts.length ? `<section class="ov-card rp-facts"><h2>Worth knowing</h2><ul>${facts.map((f) => `<li>${f}</li>`).join('')}</ul></section>` : ''}
      <div class="rp-two">
        ${panel('Most ordered items', r.items.length ? bars(r.items.map((i) => ({ name: i.name, n: i.orders, note: [i.amounts, i.value ? `₹${num(i.value)}` : ''].filter(Boolean).join(' · ') })), 'order') + (r.unnamed ? `<p class="rp-none">${r.unnamed} order${r.unnamed === 1 ? ' has' : 's have'} no item written.</p>` : '') : none('No orders in this period. They are written from your chats when a customer asks for something.'))}
        ${panel(r.days > 31 ? 'Orders per week' : 'Orders per day', r.orders.value ? columns(r) : none('Nothing to show yet.'))}
        ${panel('What people ask about', r.asks.length ? bars(r.asks.map((a) => ({ name: a.name, n: a.n })), 'chat') : none('No questions about prices, orders or bookings yet.'))}
        ${panel('Where the orders are', r.status.some((s) => s.n) ? bars(r.status.map((s) => ({ name: STATUS[s.status], n: s.n }))) : none('Nothing to show yet.'))}
        ${panel('Best customers', r.customers.top.length ? bars(r.customers.top.map((c) => ({ name: c.who, n: c.orders, note: c.value ? `₹${num(c.value)}` : '' })), 'order') : none(r.customers.ordered ? 'You do not have access to customer names.' : 'Nobody has ordered in this period.'))}
        ${panel('Auto-replies used most', r.automations.length ? bars(r.automations.map((a) => ({ name: a.name, n: a.n }))) : none('No automatic replies sent in this period.'))}
      </div>`;
    const tip = document.createElement('div');
    tip.className = 'rp-tip'; tip.hidden = true;
    const plot = box.querySelector('.rp-plot');
    if (!plot) return;
    plot.append(tip);
    const at = (x) => {
      const cols = [...plot.querySelectorAll('[data-tip]')], c = cols.find((el) => { const b = el.getBoundingClientRect(); return x >= b.left && x <= b.right; });
      cols.forEach((el) => el.classList.toggle('on', el === c));
      tip.hidden = !c;
      if (!c) return;
      tip.textContent = c.dataset.tip;
      const p = plot.getBoundingClientRect(), b = c.getBoundingClientRect();
      tip.style.left = `${Math.max(0, Math.min(p.width - tip.offsetWidth, b.left - p.left + b.width / 2 - tip.offsetWidth / 2))}px`;
    };
    plot.onpointermove = plot.onpointerdown = (e) => at(e.clientX);
    plot.onpointerleave = () => at(-1);
  }

  async function show(root, api) {
    root.innerHTML = `<div class="ov-hello"><h1>Reports</h1><div class="rp-range" role="group" aria-label="Period">${[7, 30, 90].map((d) => `<button type="button" data-days="${d}" aria-pressed="${d === days}">${d} days</button>`).join('')}</div></div><div id="rp-body"><div class="skeleton" style="height:240px"></div></div>`;
    const load = async () => {
      const want = days, box = root.querySelector('#rp-body');
      try {
        const r = await api(`/report?days=${want}&tz=${-new Date().getTimezoneOffset()}`);
        if (want === days) draw(box, r);
      } catch (e) { box.innerHTML = `<p>${esc(e.message)}</p>`; }
    };
    root.querySelectorAll('[data-days]').forEach((b) => (b.onclick = () => {
      days = Number(b.dataset.days);
      root.querySelectorAll('[data-days]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      load();
    }));
    await load();
  }
  return { show };
})();

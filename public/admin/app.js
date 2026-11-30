(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => '\u2066' + Number(n || 0).toLocaleString('en-US').replace(/,/g, ' ') + '\u2069 دج';
  const ST = { new: ['جديد', '#2563eb'], no_answer: ['لا يرد', '#d97706'], postponed: ['مؤجل', '#7c3aed'], confirmed: ['مؤكد', '#15803d'], cancelled: ['ملغى', '#b91c1c'], shipped: ['في التوصيل', '#0e7490'], delivered: ['تم التسليم', '#166534'], returned: ['مرتجع', '#6b7280'] };
  const CONF_ST = ['new', 'no_answer', 'postponed', 'confirmed', 'cancelled'];
  const when = (d) => { if (!d) return ''; const t = new Date(d.replace(' ', 'T') + 'Z'); const p = (n) => String(n).padStart(2, '0'); return `${p(t.getDate())}/${p(t.getMonth() + 1)} ${p(t.getHours())}:${p(t.getMinutes())}`; };
  const waLink = (ph) => 'https://wa.me/213' + String(ph).replace(/^0/, '');

  const roleName = (r) => ({ admin: 'سوبر أدمن', manager: 'أدمن', confirmer: 'مؤكّد' }[r] || r);
  let me = null, cfg = null, view = 'orders', stats = null, lastNew = null, agents = [];
  const F = { status: 'all', q: '', page: 1, assigned: '', from: '', to: '' };

  async function api(path, opt = {}) {
    const r = await fetch('/api/' + path, { method: opt.method || 'GET', headers: opt.body ? { 'Content-Type': 'application/json' } : {}, body: opt.body ? JSON.stringify(opt.body) : undefined });
    if (r.status === 401) { showLogin(); throw new Error('auth'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'خطأ');
    return j;
  }
  function toast(m, bad) { const t = document.createElement('div'); t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = m; document.body.appendChild(t); setTimeout(() => t.remove(), 2600); }
  const fail = (e) => { if (e.message !== 'auth') toast(e.message, true); };
  function modal(html, mount) {
    const d = document.createElement('div'); d.className = 'mask'; d.innerHTML = '<div class="sheet">' + html + '</div>';
    document.body.appendChild(d);
    const close = () => d.remove();
    d.addEventListener('mousedown', (e) => { if (e.target === d) close(); });
    const x = $('.x', d); if (x) x.onclick = close;
    mount && mount(d.firstChild, close);
    return close;
  }
  function beep() { try { const a = new (window.AudioContext || window.webkitAudioContext)(); const o = a.createOscillator(), g = a.createGain(); o.connect(g); g.connect(a.destination); o.frequency.value = 880; g.gain.value = .15; o.start(); setTimeout(() => { o.stop(); a.close(); }, 250); } catch (e) {} }

  /* ---------- login ---------- */
  function showLogin() {
    $('#app').innerHTML = `<div class="login"><form id="lf"><h1>لوحة التحكم</h1><p>سجّل الدخول (مدير أو مؤكّد)</p>
      <div class="f"><label>اسم المستخدم</label><input name="u" autocomplete="username" autocapitalize="off" required></div>
      <div class="f"><label>كلمة المرور</label><input name="p" type="password" autocomplete="current-password" required></div>
      <div class="err" id="le"></div><button class="btn" style="width:100%">دخول</button></form></div>`;
    $('#lf').onsubmit = async (e) => {
      e.preventDefault(); const f = e.target;
      try { await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: f.u.value, password: f.p.value }) }).then(async (r) => { if (!r.ok) throw new Error((await r.json()).error); }); init(); }
      catch (er) { $('#le').textContent = er.message; }
    };
  }

  /* ---------- shell ---------- */
  async function init() {
    try { me = await api('me'); } catch (e) { return; }
    cfg = await (await fetch('/api/config')).json();
    agents = await api('admin/agents').catch(() => []);
    const tabs = [['orders', 'الطلبات'], ['abandoned', 'السلات المتروكة'], ['stats', 'الإحصائيات']];
    if (me.role !== 'confirmer') tabs.push(['users', 'المستخدمون'], ['settings', 'الإعدادات']);
    $('#app').innerHTML = `<div class="top"><div><b>🪑 لوحة التحكم</b><small>${esc(me.name)} · ${roleName(me.role)}</small></div><button id="out">خروج</button></div>
      <nav>${tabs.map(([k, l]) => `<button data-v="${k}">${l}<span class="n" id="n-${k}" hidden></span></button>`).join('')}</nav><main id="main"></main>`;
    $$('nav button').forEach((b) => (b.onclick = () => go(b.dataset.v)));
    $('#out').onclick = async () => { await fetch('/api/logout', { method: 'POST' }); showLogin(); };
    await refreshStats(true);
    go('orders');
    setInterval(() => refreshStats(false).catch(() => {}), 20000);
  }
  function go(v) { view = v; $$('nav button').forEach((b) => b.classList.toggle('on', b.dataset.v === v)); ({ orders: pOrders, abandoned: pAband, stats: pStats, users: pUsers, settings: pSettings })[v](); window.scrollTo(0, 0); }

  async function refreshStats(first) {
    stats = await api('admin/stats');
    const n = stats.newCount, a = stats.abandoned;
    const set = (id, v) => { const e = $('#n-' + id); if (e) { e.textContent = v; e.hidden = !v; } };
    set('orders', n); set('abandoned', a);
    document.title = (n ? `(${n}) ` : '') + 'لوحة التحكم';
    if (!first && lastNew !== null && n > lastNew) { beep(); toast('🔔 طلب جديد!'); if (view === 'orders') loadOrders(true); }
    lastNew = n;
    if (view === 'orders' && $('#chips')) drawChips();
  }

  /* ---------- orders ---------- */
  function pOrders() {
    const admin = me.role !== 'confirmer';
    $('#main').innerHTML = `<div class="chips" id="chips"></div>
      <div class="bar"><input id="q" type="search" placeholder="بحث: اسم / هاتف / رقم الطلب" value="${esc(F.q)}">
      ${admin ? `<select id="ag"><option value="">كل الموظفين</option><option value="none">غير مُسند</option>${agents.map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select>
      <input id="df" type="date" title="من" value="${F.from}"><input id="dt" type="date" title="إلى" value="${F.to}">
      <a class="btn ghost" id="csv" href="#">⬇ CSV</a><a class="btn gold" id="eco" href="#" title="ملف جاهز للرفع على Ecotrack">⬇ Ecotrack</a>` : ''}</div>
      <div id="list"></div><div style="text-align:center"><button class="btn ghost" id="more" hidden>تحميل المزيد</button></div>`;
    drawChips();
    let t; $('#q').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { F.q = e.target.value; loadOrders(true); }, 350); };
    if (admin) {
      $('#ag').value = F.assigned; $('#ag').onchange = (e) => { F.assigned = e.target.value; loadOrders(true); };
      $('#df').onchange = (e) => { F.from = e.target.value; loadOrders(true); }; $('#dt').onchange = (e) => { F.to = e.target.value; loadOrders(true); };
      $('#csv').onclick = (e) => { e.preventDefault(); location.href = '/api/admin/export.csv?' + qs({ page: undefined }); };
      $('#eco').onclick = (e) => { e.preventDefault(); location.href = '/api/admin/export-ecotrack.csv?' + qs({ page: undefined, status: F.status === 'all' ? 'confirmed' : F.status }); };
    }
    $('#more').onclick = () => { F.page++; loadOrders(false); };
    loadOrders(true);
  }
  const qs = (extra) => new URLSearchParams(Object.entries({ status: F.status, q: F.q, assigned: F.assigned, from: F.from, to: F.to, page: F.page, ...extra }).filter(([, v]) => v !== '' && v !== undefined && v !== null)).toString();
  function drawChips() {
    const cnt = {}; let all = 0; (stats?.by || []).forEach((x) => { cnt[x.status] = x.c; all += x.c; });
    const items = [['all', 'الكل', all], ...Object.entries(ST).map(([k, [l]]) => [k, l, cnt[k] || 0])];
    $('#chips').innerHTML = items.map(([k, l, c]) => `<button class="chip ${F.status === k ? 'on' : ''}" data-s="${k}">${l} (${c})</button>`).join('');
    $$('#chips .chip').forEach((b) => (b.onclick = () => { F.status = b.dataset.s; drawChips(); loadOrders(true); }));
  }
  async function loadOrders(reset) {
    if (reset) F.page = 1;
    try {
      const r = await api('admin/orders?' + qs());
      const list = $('#list'); if (!list) return;
      if (reset) list.innerHTML = '';
      if (!r.rows.length && reset) list.innerHTML = '<div class="empty">لا توجد طلبات</div>';
      r.rows.forEach((o) => list.appendChild(orderCard(o)));
      $('#more').hidden = r.page >= r.pages;
    } catch (e) { fail(e); }
  }
  function orderCard(o) {
    const [lab, col] = ST[o.status] || [o.status, '#444'];
    const d = document.createElement('div'); d.className = 'card oc';
    const colorName = (cfg.colors.find((c) => c.id === o.color) || {}).name || o.color;
    d.innerHTML = `<div class="t"><b>${esc(o.name)}${o.dup ? `<span class="dupb">مكرر ×${o.dup}</span>` : ''}</b><span class="badge" style="background:${col}">${lab}</span></div>
      <div class="m" dir="ltr" style="text-align:right">📞 ${esc(o.phone)}</div>
      <div class="m">📍 ${esc(o.wilaya)} - ${esc(o.commune)} · ${o.delivery_type === 'desk' ? 'مكتب' : 'منزل'}</div>
      <div class="m">${esc(colorName)} × ${o.qty} · <span class="tot">${money(o.total)}</span> · ${esc(o.ref)} · ${when(o.created_at)}${o.agent ? ' · 👤 ' + esc(o.agent) : ''}${o.call_attempts ? ' · 📵×' + o.call_attempts : ''}</div>
      <div class="acts"><a href="tel:${esc(o.phone)}">📞 اتصال</a><a class="wa" href="${waLink(o.phone)}" target="_blank" rel="noopener">واتساب</a>
      ${['new', 'no_answer', 'postponed'].includes(o.status) ? `<button class="ok" data-q="confirmed">✅ تأكيد</button><button data-q="no_answer">📵 لا يرد</button><button class="no" data-q="cancelled">❌ إلغاء</button>` : ''}
      <button data-open>تفاصيل</button></div>`;
    $$('[data-q]', d).forEach((b) => (b.onclick = async () => { try { await api('admin/orders/' + o.id, { method: 'PATCH', body: { status: b.dataset.q } }); toast('تم'); await refreshStats(true); loadOrders(true); } catch (e) { fail(e); } }));
    $('[data-open]', d).onclick = () => openOrder(o.id);
    return d;
  }
  async function openOrder(id) {
    let o; try { o = await api('admin/orders/' + id); } catch (e) { return fail(e); }
    const admin = me.role !== 'confirmer', locked = ['shipped', 'delivered', 'returned'].includes(o.status) && !admin;
    const stOpts = (admin ? Object.keys(ST) : CONF_ST).map((k) => `<option value="${k}" ${o.status === k ? 'selected' : ''}>${ST[k][0]}</option>`).join('');
    modal(`<h3><span>طلب ${esc(o.ref)}</span><button class="x">×</button></h3>
      <div class="acts" style="margin:0 0 12px"><a href="tel:${esc(o.phone)}">📞 اتصال</a><a class="wa" href="${waLink(o.phone)}" target="_blank" rel="noopener">واتساب</a></div>
      <div class="r2"><div class="f"><label>الاسم</label><input id="m-name" value="${esc(o.name)}"></div><div class="f"><label>الهاتف</label><input id="m-phone" dir="ltr" value="${esc(o.phone)}"></div></div>
      <div class="r2"><div class="f"><label>الولاية</label><select id="m-wil">${cfg.wilayas.map((w) => `<option value="${w.code}" ${w.code === o.wilaya_code ? 'selected' : ''}>${w.code} - ${w.name}</option>`).join('')}</select></div>
      <div class="f"><label>البلدية</label><input id="m-com" value="${esc(o.commune)}"></div></div>
      <div class="f"><label>العنوان</label><input id="m-addr" value="${esc(o.address)}"></div>
      <div class="r2"><div class="f"><label>التوصيل</label><select id="m-dt"><option value="home" ${o.delivery_type === 'home' ? 'selected' : ''}>منزل</option><option value="desk" ${o.delivery_type === 'desk' ? 'selected' : ''}>مكتب</option></select></div>
      <div class="f"><label>اللون</label><select id="m-col">${cfg.colors.map((c) => `<option value="${c.id}" ${c.id === o.color ? 'selected' : ''}>${c.name}</option>`).join('')}</select></div></div>
      <div class="r2"><div class="f"><label>الكمية</label><input id="m-qty" type="number" min="1" max="20" value="${o.qty}"></div>
      <div class="f"><label>المجموع (دج) — توصيل ${o.delivery_fee}</label><input id="m-total" type="number" value="${o.total}" ${admin ? '' : 'disabled'}></div></div>
      <div class="r2"><div class="f"><label>الحالة</label><select id="m-st">${stOpts}</select></div>
      ${admin ? `<div class="f"><label>الموظف</label><select id="m-ag"><option value="">— غير مُسند —</option>${agents.map((a) => `<option value="${a.id}" ${a.id === o.assigned_to ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>` : '<div></div>'}</div>
      <div class="f"><label>ملاحظات</label><textarea id="m-notes" rows="2">${esc(o.notes)}</textarea></div>
      ${o.tracking ? `<p class="hint">رقم التتبع: <b>${esc(o.tracking)}</b> (${esc(o.provider)})</p>` : ''}${o.ship_error ? `<p class="err">خطأ الشحن: ${esc(o.ship_error)}</p>` : ''}
      ${locked ? '<p class="err">الطلب أُرسل لشركة التوصيل — للمدير فقط.</p>' : ''}
      <div class="acts"><button class="btn" id="m-save" ${locked ? 'disabled' : ''}>حفظ</button>
      ${admin && o.status === 'confirmed' ? '<button class="btn gold" id="m-ship">🚚 إرسال لشركة التوصيل</button>' : ''}${admin ? '<button class="btn red" id="m-del" type="button">🗑 حذف الطلب</button>' : ''}</div>
      <div style="margin-top:14px">${o.logs.map((l) => `<div class="log">${when(l.created_at)} · ${esc(l.who || 'العميل')} · ${esc(l.note || l.action)}</div>`).join('')}</div>`,
    (el, close) => {
      const orig = o.total;
      $('#m-save', el).onclick = async () => {
        const body = { name: $('#m-name', el).value, phone: $('#m-phone', el).value, wilaya_code: +$('#m-wil', el).value, commune: $('#m-com', el).value, address: $('#m-addr', el).value, delivery_type: $('#m-dt', el).value, color: $('#m-col', el).value, qty: +$('#m-qty', el).value, status: $('#m-st', el).value, notes: $('#m-notes', el).value };
        if (admin) { body.assigned_to = $('#m-ag', el).value || null; if (+$('#m-total', el).value !== orig) body.total = +$('#m-total', el).value; }
        try { await api('admin/orders/' + id, { method: 'PATCH', body }); toast('تم الحفظ'); close(); await refreshStats(true); loadOrders(true); } catch (e) { fail(e); }
      };
      const dl = $('#m-del', el);
      if (dl) dl.onclick = async () => {
        if (!confirm('حذف الطلب ' + o.ref + ' نهائياً؟ لا يمكن التراجع.' + (['shipped', 'delivered'].includes(o.status) ? '\n⚠️ هذا الطلب أُرسل لشركة التوصيل — الحذف هنا لا يلغيه عندهم.' : ''))) return;
        try { await api('admin/orders/' + id, { method: 'DELETE' }); toast('تم حذف الطلب'); close(); await refreshStats(true); loadOrders(true); } catch (e) { fail(e); }
      };
      const sh = $('#m-ship', el);
      if (sh) sh.onclick = async () => { sh.disabled = true; try { const r = await api('admin/orders/ship', { method: 'POST', body: { ids: [id] } }); if (r[0].ok) { toast('تم الإرسال'); close(); loadOrders(true); } else { toast(r[0].error, true); sh.disabled = false; } } catch (e) { fail(e); sh.disabled = false; } };
    });
  }

  /* ---------- abandoned ---------- */
  let abTab = 'open';
  async function pAband() {
    $('#main').innerHTML = `<div class="chips"><button class="chip ${abTab === 'open' ? 'on' : ''}" data-t="open">للاتصال</button><button class="chip ${abTab === 'done' ? 'on' : ''}" data-t="done">منتهية</button></div>
      <p class="hint" style="margin-bottom:8px">زوار كتبوا هاتفهم ولم يُكملوا الطلب. اتصل بهم وحوّلهم إلى طلب.</p><div id="ab"></div>`;
    $$('.chip').forEach((b) => (b.onclick = () => { abTab = b.dataset.t; pAband(); }));
    let rows; try { rows = await api('admin/abandoned?status=' + abTab); } catch (e) { return fail(e); }
    $('#ab').innerHTML = rows.length ? '' : '<div class="empty">لا توجد سلات</div>';
    rows.forEach((c) => {
      const d = document.createElement('div'); d.className = 'card oc';
      const cn = (cfg.colors.find((x) => x.id === c.color) || {}).name || '';
      d.innerHTML = `<div class="t"><b>${esc(c.name || 'بدون اسم')}</b><span class="badge" style="background:${c.status === 'recovered' ? '#15803d' : c.status === 'dismissed' ? '#6b7280' : '#d97706'}">${c.status === 'recovered' ? 'تم استرجاعه' : c.status === 'dismissed' ? 'مُهمل' : 'متروكة'}</span></div>
        <div class="m" dir="ltr" style="text-align:right">📞 ${esc(c.phone)}</div>
        <div class="m">${esc(c.wilaya || '—')} · ${esc(cn)} × ${c.qty} · ${when(c.updated_at)}${c.agent ? ' · 👤 ' + esc(c.agent) : ''}${c.call_attempts ? ' · 📞×' + c.call_attempts : ''}</div>
        ${c.notes ? `<div class="m">📝 ${esc(c.notes)}</div>` : ''}
        ${c.status === 'open' ? `<div class="acts"><a href="tel:${esc(c.phone)}" data-call>📞 اتصال</a><a class="wa" href="${waLink(c.phone)}" target="_blank" rel="noopener" data-call>واتساب</a>
        <button class="ok" data-conv>➕ تحويل لطلب</button><button data-note>📝 ملاحظة</button><button class="no" data-dis>إهمال</button></div>` : ''}`;
      $$('[data-call]', d).forEach((a) => a.addEventListener('click', () => api('admin/abandoned/' + c.id, { method: 'PATCH', body: { call: true } }).catch(() => {})));
      const conv = $('[data-conv]', d); if (conv) conv.onclick = () => convertModal(c);
      const nt = $('[data-note]', d); if (nt) nt.onclick = async () => { const v = prompt('ملاحظة', c.notes || ''); if (v === null) return; try { await api('admin/abandoned/' + c.id, { method: 'PATCH', body: { notes: v } }); pAband(); } catch (e) { fail(e); } };
      const ds = $('[data-dis]', d); if (ds) ds.onclick = async () => { try { await api('admin/abandoned/' + c.id, { method: 'PATCH', body: { status: 'dismissed' } }); await refreshStats(true); pAband(); } catch (e) { fail(e); } };
      $('#ab').appendChild(d);
    });
  }
  function convertModal(c) {
    modal(`<h3><span>تحويل إلى طلب مؤكّد</span><button class="x">×</button></h3>
      <div class="r2"><div class="f"><label>الاسم</label><input id="c-name" value="${esc(c.name)}"></div><div class="f"><label>الهاتف</label><input id="c-phone" dir="ltr" value="${esc(c.phone)}"></div></div>
      <div class="r2"><div class="f"><label>الولاية</label><select id="c-wil">${cfg.wilayas.map((w) => `<option value="${w.code}" ${w.code === c.wilaya_code ? 'selected' : ''}>${w.code} - ${w.name}</option>`).join('')}</select></div><div class="f"><label>البلدية</label><input id="c-com"></div></div>
      <div class="f"><label>العنوان</label><input id="c-addr"></div>
      <div class="r2"><div class="f"><label>التوصيل</label><select id="c-dt"><option value="home">منزل</option><option value="desk">مكتب</option></select></div>
      <div class="f"><label>اللون</label><select id="c-col">${cfg.colors.map((x) => `<option value="${x.id}" ${x.id === c.color ? 'selected' : ''}>${x.name}</option>`).join('')}</select></div></div>
      <div class="f"><label>الكمية</label><input id="c-qty" type="number" min="1" value="${c.qty || 1}"></div>
      <button class="btn" id="c-ok" style="width:100%">إنشاء الطلب (مؤكّد)</button>`,
    (el, close) => {
      $('#c-ok', el).onclick = async () => {
        try { const r = await api('admin/abandoned/' + c.id + '/convert', { method: 'POST', body: { name: $('#c-name', el).value, phone: $('#c-phone', el).value, wilaya_code: +$('#c-wil', el).value, commune: $('#c-com', el).value, address: $('#c-addr', el).value, delivery_type: $('#c-dt', el).value, color: $('#c-col', el).value, qty: +$('#c-qty', el).value } }); toast('تم إنشاء الطلب ' + r.ref); close(); await refreshStats(true); pAband(); } catch (e) { fail(e); }
      };
    });
  }

  /* ---------- stats ---------- */
  function pStats() {
    const s = stats, by = {}; s.by.forEach((x) => (by[x.status] = x));
    const days = []; for (let i = 13; i >= 0; i--) { const d = new Date(Date.now() + 3600e3 - i * 864e5).toISOString().slice(0, 10); days.push([d, (s.last14.find((x) => x.d === d) || {}).c || 0]); }
    const mx = Math.max(1, ...days.map((d) => d[1]));
    const conf = (by.confirmed?.c || 0) + (by.shipped?.c || 0) + (by.delivered?.c || 0);
    const total = s.by.reduce((a, x) => a + x.c, 0);
    $('#main').innerHTML = `<div class="grid g4"><div class="stat"><small>طلبات اليوم</small><b>${s.today.c}</b></div><div class="stat"><small>مؤكدة اليوم</small><b>${s.todayConfirmed}</b></div>
      <div class="stat"><small>قيمة طلبات اليوم</small><b style="font-size:20px">${money(s.today.t)}</b></div><div class="stat"><small>سلات متروكة</small><b>${s.abandoned}</b></div>
      <div class="stat"><small>جديدة (بانتظار الاتصال)</small><b>${s.newCount}</b></div><div class="stat"><small>نسبة التأكيد</small><b>${total ? Math.round((conf / total) * 100) : 0}%</b></div>
      <div class="stat"><small>مُسلَّمة</small><b>${by.delivered?.c || 0}</b></div><div class="stat"><small>مرتجعة</small><b>${by.returned?.c || 0}</b></div></div>
      <div class="card" style="margin-top:12px"><b>الطلبات — آخر 14 يوم</b><div class="bars" style="margin-top:26px">${days.map((d) => `<div style="height:${(d[1] / mx) * 100}%"><span>${d[1] || ''}</span></div>`).join('')}</div><div class="lbls">${days.map((d) => `<span>${d[0].slice(8)}</span>`).join('')}</div></div>
      ${me.role !== 'confirmer' ? `<div class="card"><b>أداء المؤكّدين</b><table><tr><th>الموظف</th><th>بانتظار</th><th>مؤكدة</th><th>ملغاة</th><th>المجموع</th></tr>${s.agents.map((a) => `<tr><td>${esc(a.name)}</td><td>${a.pending || 0}</td><td>${a.confirmed || 0}</td><td>${a.cancelled || 0}</td><td>${a.total || 0}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">لا يوجد مؤكّدون — أضفهم من "المستخدمون"</td></tr>'}</table></div>` : ''}`;
  }

  /* ---------- users ---------- */
  async function pUsers() {
    let us; try { us = await api('admin/users'); } catch (e) { return fail(e); }
    $('#main').innerHTML = `<div class="card"><b>إضافة مستخدم</b><div class="r2" style="margin-top:8px"><div class="f"><label>الاسم</label><input id="u-name"></div><div class="f"><label>اسم الدخول (لاتيني)</label><input id="u-user" dir="ltr" autocapitalize="off"></div>
      <div class="f"><label>كلمة المرور</label><input id="u-pass" dir="ltr"></div><div class="f"><label>الدور</label><select id="u-role"><option value="confirmer">مؤكّد</option><option value="manager">أدمن</option>${me.role === 'admin' ? '<option value="admin">سوبر أدمن</option>' : ''}</select></div></div><button class="btn" id="u-add">إضافة</button></div>
      <div class="card"><table><tr><th>الاسم</th><th>الدخول</th><th>الدور</th><th></th></tr>${us.map((u) => `<tr><td>${esc(u.name)}</td><td dir="ltr">${esc(u.username)}</td><td>${u.id === me.id ? roleName(u.role) : `<select data-role="${u.id}">${['confirmer', 'manager', ...(me.role === 'admin' ? ['admin'] : [])].map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${roleName(r)}</option>`).join('')}</select>`}</td>
      <td style="white-space:nowrap"><button class="btn sm ghost" data-pw="${u.id}">كلمة المرور</button> <button class="btn sm ${u.active ? 'red' : ''}" data-act="${u.id}" data-v="${u.active ? 0 : 1}">${u.active ? 'تعطيل' : 'تفعيل'}</button>${u.id === me.id ? '' : ` <button class="btn sm red" data-del="${u.id}">حذف</button>`}</td></tr>`).join('')}</table></div>`;
    $('#u-add').onclick = async () => { try { await api('admin/users', { method: 'POST', body: { name: $('#u-name').value, username: $('#u-user').value, password: $('#u-pass').value, role: $('#u-role').value } }); toast('تمت الإضافة'); agents = await api('admin/agents'); pUsers(); } catch (e) { fail(e); } };
    $$('[data-pw]').forEach((b) => (b.onclick = async () => { const p = prompt('كلمة المرور الجديدة (6 أحرف على الأقل)'); if (!p) return; try { await api('admin/users/' + b.dataset.pw, { method: 'PATCH', body: { password: p } }); toast('تم التغيير'); } catch (e) { fail(e); } }));
    $$('[data-role]').forEach((sel) => (sel.onchange = async () => { try { await api('admin/users/' + sel.dataset.role, { method: 'PATCH', body: { role: sel.value } }); toast('تم تغيير الدور'); agents = await api('admin/agents'); pUsers(); } catch (e) { fail(e); pUsers(); } }));
    $$('[data-del]').forEach((b) => (b.onclick = async () => { if (!confirm('حذف هذا المستخدم نهائياً؟ ستبقى طلباته لكن بدون موظف مُسند.')) return; try { await api('admin/users/' + b.dataset.del, { method: 'DELETE' }); toast('تم الحذف'); agents = await api('admin/agents'); pUsers(); } catch (e) { fail(e); } }));
    $$('[data-act]').forEach((b) => (b.onclick = async () => { try { await api('admin/users/' + b.dataset.act, { method: 'PATCH', body: { active: +b.dataset.v } }); agents = await api('admin/agents'); pUsers(); } catch (e) { fail(e); } }));
  }

  /* ---------- settings ---------- */
  async function pSettings() {
    let s; try { s = await api('admin/settings'); } catch (e) { return fail(e); }
    const A = me.role === 'admin';   // only the owner sees pixel / sheets / delivery API / fees
    if (!A) s = { whatsapp: '', phone_display: '', pixel_id: '', tiktok_pixel_id: '', abandoned_after_min: 5, sheets_url: '', sheets_secret: '', delivery_provider: 'none', auto_ship: false, delivery_config: {}, providers: [], wilayas: [], fees: {}, ...s };
    const inp = (id, label, val, type = 'text', extra = '') => `<div class="f"><label>${label}</label>${type === 'number' ? `<input id="s-${id}" type="text" inputmode="numeric" dir="ltr" data-num="1" style="text-align:right" value="${esc(val)}" ${extra}>` : `<input id="s-${id}" type="${type}" value="${esc(val)}" ${extra}>`}</div>`;
    $('#main').innerHTML = `
      <details open><summary>المنتج والأسعار</summary><div>${inp('product_name', 'اسم المنتج', s.product_name)}
        <div class="r2">${inp('price', 'السعر (دج)', s.price, 'number')}${inp('old_price', 'السعر القديم (اختياري، 0 = مخفي)', s.old_price, 'number')}</div>
        ${inp('free_delivery_qty', 'توصيل مجاني من كمية (0 = معطّل)', s.free_delivery_qty, 'number')}
        ${s.colors.map((c) => `<div class="r2">${inp('cn-' + c.id, 'اسم اللون', c.name)}${inp('cf-' + c.id, 'وصف الهيكل', c.frame)}</div>`).join('')}
        <div class="f sw"><input type="checkbox" id="s-store_open" ${s.store_open ? 'checked' : ''}><label style="margin:0">استقبال الطلبات مفتوح</label></div></div></details>
      <details><summary>التواصل والتتبع (Pixel)</summary><div>${inp('whatsapp', 'واتساب (بصيغة دولية، مثال 213555123456)', s.whatsapp, 'text', 'dir="ltr"')}${inp('phone_display', 'رقم الهاتف المعروض', s.phone_display)}
        ${inp('pixel_id', 'Meta Pixel ID', s.pixel_id, 'text', 'dir="ltr"')}${inp('tiktok_pixel_id', 'TikTok Pixel ID', s.tiktok_pixel_id, 'text', 'dir="ltr"')}${inp('abandoned_after_min', 'تُعتبر السلة متروكة بعد (دقائق)', s.abandoned_after_min, 'number')}</div></details>
      <details><summary>Google Sheets</summary><div><p class="hint" style="margin-bottom:8px">الطلبات تبقى في لوحة التحكم، ونسخة منها تُرسل تلقائياً لجدول Google Sheets (سطر لكل طلب، يتحدّث مع تغيّر الحالة). الخطوات في ملف README.</p>
        ${inp('sheets_url', 'رابط Web app (من Apps Script)', s.sheets_url, 'text', 'dir="ltr"')}${inp('sheets_secret', 'الرمز السري (نفس SECRET في السكربت)', s.sheets_secret, 'text', 'dir="ltr"')}
        <div class="acts"><button class="btn ghost sm" id="sh-test">اختبار الاتصال</button><button class="btn ghost sm" id="sh-all">مزامنة كل الطلبات الآن</button></div><p class="hint">اضغط "حفظ" أولاً قبل الاختبار.</p></div></details>
      <details><summary>شركة التوصيل (API)</summary><div><div class="f"><label>الشركة</label><select id="s-delivery_provider"><option value="none">— غير مربوطة —</option>${s.providers.map((p) => `<option value="${p}" ${s.delivery_provider === p ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
        <div class="f sw"><input type="checkbox" id="s-auto_ship" ${s.auto_ship ? 'checked' : ''}><label style="margin:0">إرسال تلقائي عند التأكيد</label></div>
        <div class="f"><label>إعدادات API (JSON: token, ...)</label><textarea id="s-delivery_config" rows="3" dir="ltr">${esc(JSON.stringify(s.delivery_config || {}, null, 1))}</textarea></div></div></details>
      <details><summary>أسعار التوصيل حسب الولاية</summary><div>
        <div class="f sw" style="margin-bottom:10px"><input type="checkbox" id="s-fees_from_api" ${s.fees_from_api ? 'checked' : ''}><label style="margin:0">استخدام أسعار شركة التوصيل (API) — عند التفعيل تُقفل الأسعار ويمكن جلبها من الـ API</label></div>
        <div class="acts" style="margin-bottom:10px;flex-wrap:wrap;gap:6px">
          <button class="btn ghost sm" id="fees-zero">🎉 توصيل مجاني لكل الولايات (0)</button>
          <span style="display:flex;gap:4px;align-items:center"><label style="font-size:12px">منزل</label><input id="bulk-home" type="number" min="0" style="width:70px" placeholder="دج"><button class="btn ghost sm" id="fill-home">تطبيق الكل</button></span>
          <span style="display:flex;gap:4px;align-items:center"><label style="font-size:12px">مكتب</label><input id="bulk-desk" type="number" min="0" style="width:70px" placeholder="دج"><button class="btn ghost sm" id="fill-desk">تطبيق الكل</button></span>
        </div>
        <div class="acts" style="margin-bottom:10px;flex-wrap:wrap;gap:6px">
          <button class="btn ghost sm" id="fees-tpl">⬇ نموذج CSV</button>
          <label class="btn ghost sm" style="cursor:pointer;margin:0">⬆ استيراد ملف CSV<input type="file" id="fees-file" accept=".csv,.txt" hidden></label>
          <button class="btn ghost sm" id="fetch-fees">🔄 جلب من API الشركة</button>
        </div>
        <div id="fees-status" style="font-size:12px;color:var(--m);margin-bottom:6px"></div>
        <table><tr><th>الولاية</th><th>منزل</th><th>مكتب</th></tr>${s.wilayas.map((n, i) => `<tr><td>${i + 1} - ${n}</td><td><input class="fee" data-c="${i + 1}" data-t="home" type="number" value="${s.fees[i + 1].home}" style="width:80px"></td><td><input class="fee" data-c="${i + 1}" data-t="desk" type="number" value="${s.fees[i + 1].desk}" style="width:80px"></td></tr>`).join('')}</table>
      </div></details>
      <button class="btn" id="s-save" style="width:100%;margin-top:6px">حفظ الإعدادات</button>`;
    if (!A) $$('#main details').forEach((d) => { if (!d.querySelector('summary').textContent.includes('المنتج')) d.remove(); });
    const g = (id) => { const e = $('#s-' + id); return e.dataset.num ? e.value.replace(/[\s,،٬]/g, '') : e.value; };
    $('#s-save').onclick = async () => {
      const colors = {}; s.colors.forEach((c) => (colors[c.id] = { name: g('cn-' + c.id), frame: g('cf-' + c.id) }));
      if (!A) { try { await api('admin/settings', { method: 'PUT', body: { product_name: g('product_name'), price: +g('price'), old_price: +g('old_price'), free_delivery_qty: +g('free_delivery_qty'), store_open: $('#s-store_open').checked, colors } }); cfg = await (await fetch('/api/config')).json(); toast('تم الحفظ'); } catch (e) { fail(e); } return; }
      let dc = {}; try { dc = JSON.parse(g('delivery_config') || '{}'); } catch { return toast('JSON غير صالح في إعدادات API', true); }
      const fees = {}; $$('.fee').forEach((i) => { (fees[i.dataset.c] = fees[i.dataset.c] || {})[i.dataset.t] = +i.value; });
      const body = { product_name: g('product_name'), price: +g('price'), old_price: +g('old_price'), free_delivery_qty: +g('free_delivery_qty'), whatsapp: g('whatsapp'), phone_display: g('phone_display'), pixel_id: g('pixel_id'), tiktok_pixel_id: g('tiktok_pixel_id'), abandoned_after_min: +g('abandoned_after_min'), sheets_url: g('sheets_url'), sheets_secret: g('sheets_secret'), delivery_provider: g('delivery_provider'), delivery_config: dc, store_open: $('#s-store_open').checked, auto_ship: $('#s-auto_ship').checked, fees_from_api: $('#s-fees_from_api').checked, fees, colors };
      try { await api('admin/settings', { method: 'PUT', body }); cfg = await (await fetch('/api/config')).json(); toast('تم الحفظ'); } catch (e) { fail(e); }
    };
    if (A) {
    const feeInputs = () => $$('.fee');
    const setAll = (t, v) => $$(`.fee[data-t="${t}"]`).forEach((i) => (i.value = v));
    const applyLock = () => { const on = $('#s-fees_from_api').checked; feeInputs().forEach((i) => (i.disabled = on)); ['fees-zero', 'fill-home', 'fill-desk', 'bulk-home', 'bulk-desk', 'fees-file'].forEach((id) => ($('#' + id).disabled = on)); $('#fetch-fees').disabled = !on; };
    $('#s-fees_from_api').onchange = applyLock; applyLock();
    $('#fees-zero').onclick = () => { setAll('home', 0); setAll('desk', 0); $('#fees-status').textContent = 'تم وضع كل الأسعار 0 — اضغط "حفظ الإعدادات" لتطبيقها'; };
    $('#fill-home').onclick = () => { const v = $('#bulk-home').value; if (v === '') return; setAll('home', Math.max(0, +v)); };
    $('#fill-desk').onclick = () => { const v = $('#bulk-desk').value; if (v === '') return; setAll('desk', Math.max(0, +v)); };
    $('#fees-tpl').onclick = () => {
      const rows = ['code;wilaya;home;desk', ...s.wilayas.map((n, i) => `${i + 1};${n};${s.fees[i + 1].home};${s.fees[i + 1].desk}`)];
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' })); a.download = 'delivery_fees.csv'; a.click();
    };
    $('#fees-file').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      const st = $('#fees-status'); let n = 0;
      (await f.text()).replace(/^\ufeff/, '').split(/\r?\n/).forEach((line) => {
        const c = line.split(/[;,\t]/).map((x) => x.trim().replace(/^"|"$/g, ''));
        const code = parseInt(c[0], 10); if (!(code >= 1 && code <= 58)) return;   // skips the header and blank lines
        const hv = c.length >= 4 ? c[2] : c[1], dv = c.length >= 4 ? c[3] : c[2];
        const h = $(`.fee[data-c="${code}"][data-t="home"]`), d = $(`.fee[data-c="${code}"][data-t="desk"]`);
        if (h && hv !== undefined && hv !== '' && !isNaN(+hv)) h.value = Math.max(0, Math.round(+hv));
        if (d && dv !== undefined && dv !== '' && !isNaN(+dv)) d.value = Math.max(0, Math.round(+dv));
        n++;
      });
      e.target.value = '';
      st.textContent = n ? `✅ تم استيراد ${n} ولاية — راجع الجدول ثم اضغط "حفظ الإعدادات"` : '❌ لم يتم العثور على أسطر صالحة (الأعمدة: code;wilaya;home;desk)';
    };
    $('#fetch-fees').onclick = async () => {
      const provider = $('#s-delivery_provider') ? $('#s-delivery_provider').value : '';
      if (!provider || provider === 'none') { toast('اختر شركة التوصيل واضغط "حفظ الإعدادات" أولاً (قسم شركة التوصيل)', true); return; }
      const st = $('#fees-status'); st.textContent = '⏳ جارٍ الجلب...';
      try {
        const r = await api('admin/delivery/fees');
        if (r && r.fees) {
          Object.keys(r.fees).forEach((code) => {
            const hInp = $(`.fee[data-c="${code}"][data-t="home"]`);
            const dInp = $(`.fee[data-c="${code}"][data-t="desk"]`);
            if (hInp && r.fees[code].home != null) hInp.value = r.fees[code].home;
            if (dInp && r.fees[code].desk != null) dInp.value = r.fees[code].desk;
          });
          st.textContent = `✅ تم جلب ${Object.keys(r.fees).length} ولاية — اضغط "حفظ الإعدادات" لتطبيق التغييرات`;
        } else { st.textContent = '⚠️ لم يتم استقبال بيانات'; }
      } catch (e) { st.textContent = '❌ فشل الجلب: ' + (e.message || 'خطأ'); }
    };
    $('#sh-test').onclick = async () => { try { await api('admin/sheets/test', { method: 'POST' }); toast('✅ الاتصال ناجح'); } catch (e) { fail(e); } };
    $('#sh-all').onclick = async (e) => { e.target.disabled = true; try { const r = await api('admin/sheets/sync-all', { method: 'POST' }); toast('تمت مزامنة ' + r.count + ' طلب'); } catch (er) { fail(er); } e.target.disabled = false; };
    }
  }

  init();
})();

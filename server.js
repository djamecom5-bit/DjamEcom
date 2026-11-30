const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const path = require('path');
const { db, WILAYAS, WILAYAS_FR, getSetting, setSetting, allSettings, ready } = require('./src/db');
const { sendOrder, fetchProviderFees, providerKeys } = require('./src/delivery');
const sheets = require('./src/sheets');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

/* keep-alive / uptime monitors: no database access */
app.get('/health', (req, res) => res.type('text').send('ok'));

/* tables + first admin + signing secret are prepared once per process (Express 5 forwards async errors) */
let SECRET;
app.use('/api', async (req, res, next) => { SECRET = await ready(); next(); });

/* ---------- helpers ---------- */
const hits = new Map();
function limit(name, max, windowMs) {
  return (req, res, next) => {
    const k = name + ':' + req.ip, now = Date.now();
    const arr = (hits.get(k) || []).filter((t) => now - t < windowMs);
    if (arr.length >= max) return res.status(429).json({ error: 'محاولات كثيرة، أعد المحاولة لاحقاً' });
    arr.push(now); hits.set(k, arr); next();
  };
}
const clean = (s, n = 200) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, n);
function normPhone(p) {
  let d = String(p || '').replace(/[\s\-().]/g, '').replace(/[٠-٩]/g, (c) => c.charCodeAt(0) - 0x660);
  if (d.startsWith('+213')) d = '0' + d.slice(4);
  else if (d.startsWith('00213')) d = '0' + d.slice(5);
  else if (d.startsWith('213') && d.length === 12) d = '0' + d.slice(3);
  return d;
}
const validPhone = (p) => /^0[567]\d{8}$/.test(p);
const int = (v) => parseInt(v, 10) || 0;

async function pricing(wilayaCode, type, qty) {
  const s = await allSettings();
  const f = (s.fees[wilayaCode] || { home: 600, desk: 400 })[type === 'desk' ? 'desk' : 'home'];
  const free = s.free_delivery_qty > 0 && qty >= s.free_delivery_qty;
  const fee = free ? 0 : f;
  return { unit: s.price, fee, total: s.price * qty + fee };
}
const STATUSES = ['new', 'no_answer', 'postponed', 'confirmed', 'cancelled', 'shipped', 'delivered', 'returned'];
const CONFIRMER_STATUSES = ['new', 'no_answer', 'postponed', 'confirmed', 'cancelled'];
const newRef = () => 'K' + Date.now().toString(36).toUpperCase().slice(-5) + crypto.randomBytes(1).toString('hex').toUpperCase();

async function pickConfirmer() {
  const r = await db.get(`SELECT u.id FROM users u WHERE u.role='confirmer' AND u.active=1
    ORDER BY (SELECT COUNT(*) FROM orders o WHERE o.assigned_to=u.id AND o.status IN ('new','no_answer','postponed')) ASC, u.id ASC LIMIT 1`);
  return r ? r.id : null;
}
const log = (orderId, userId, action, note = '') => db.run('INSERT INTO order_logs(order_id,user_id,action,note) VALUES(?,?,?,?)', orderId, userId || null, action, note);

/* ---------- auth ---------- */
function auth(...roles) {
  return async (req, res, next) => {
    let t;
    try { t = jwt.verify(req.cookies.tk || '', SECRET); } catch { return res.status(401).json({ error: 'unauthorized' }); }
    const u = await db.get('SELECT id,username,name,role,active FROM users WHERE id=?', t.id);
    if (!u || !u.active) return res.status(401).json({ error: 'unauthorized' });
    if (roles.length && !roles.includes(u.role)) return res.status(403).json({ error: 'غير مسموح' });
    req.user = u; next();
  };
}
app.post('/api/login', limit('login', 10, 15 * 60e3), async (req, res) => {
  const u = await db.get('SELECT * FROM users WHERE username=?', clean(req.body.username, 50).toLowerCase());
  if (!u || !u.active || !bcrypt.compareSync(String(req.body.password || ''), u.password_hash))
    return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
  res.cookie('tk', jwt.sign({ id: u.id }, SECRET, { expiresIn: '14d' }), { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 14 * 864e5 });
  res.json({ id: u.id, name: u.name, role: u.role, username: u.username });
});
app.post('/api/logout', (req, res) => { res.clearCookie('tk'); res.json({ ok: true }); });
app.get('/api/me', auth(), (req, res) => res.json(req.user));

/* ---------- public API (landing) ---------- */
app.get('/api/config', async (req, res) => {
  const s = await allSettings();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    product_name: s.product_name, price: s.price, old_price: s.old_price, colors: s.colors,
    free_delivery_qty: s.free_delivery_qty, whatsapp: s.whatsapp, phone_display: s.phone_display,
    pixel_id: s.pixel_id, tiktok_pixel_id: s.tiktok_pixel_id, store_open: s.store_open,
    wilayas: WILAYAS.map((n, i) => ({ code: i + 1, name: n, home: s.fees[i + 1]?.home ?? 600, desk: s.fees[i + 1]?.desk ?? 400 })),
  });
});

// abandoned-cart tracking: called while the visitor types in the form
app.post('/api/cart', limit('cart', 60, 10 * 60e3), async (req, res) => {
  const b = req.body || {};
  const sid = clean(b.sid, 64);
  if (!sid) return res.json({ ok: false });
  const phone = normPhone(b.phone), name = clean(b.name, 80);
  if (!name && !phone) return res.json({ ok: false });
  const wc = int(b.wilaya_code) || null, wname = wc ? WILAYAS[wc - 1] || '' : '';
  const color = clean(b.color, 20), qty = Math.min(Math.max(int(b.qty) || 1, 1), 20);
  const ex = await db.get('SELECT id,status FROM carts WHERE sid=?', sid);
  if (ex) {
    if (ex.status === 'converted') return res.json({ ok: true });
    await db.run(`UPDATE carts SET name=?, phone=?, wilaya_code=?, wilaya=?, color=?, qty=?, updated_at=now(),
      status=CASE WHEN status='dismissed' THEN 'dismissed' ELSE 'open' END WHERE id=?`, name, phone, wc, wname, color, qty, ex.id);
  } else {
    await db.run('INSERT INTO carts(sid,name,phone,wilaya_code,wilaya,color,qty,ip) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT (sid) DO NOTHING', sid, name, phone, wc, wname, color, qty, req.ip);
  }
  res.json({ ok: true });
});

app.post('/api/orders', limit('order', 6, 10 * 60e3), async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true, ref: 'K00000' }); // honeypot
  if (!(await getSetting('store_open'))) return res.status(400).json({ error: 'المتجر مغلق مؤقتاً' });
  const name = clean(b.name, 80), phone = normPhone(b.phone), wc = int(b.wilaya_code);
  const commune = clean(b.commune, 80), address = clean(b.address, 200);
  const type = b.delivery_type === 'desk' ? 'desk' : 'home';
  const qty = Math.min(Math.max(int(b.qty) || 1, 1), 20);
  const color = (await getSetting('colors')).find((c) => c.id === b.color);
  if (name.length < 3) return res.status(400).json({ error: 'الرجاء إدخال الاسم الكامل' });
  if (!validPhone(phone)) return res.status(400).json({ error: 'رقم الهاتف غير صحيح (مثال: 0555123456)' });
  if (!wc || wc < 1 || wc > 58) return res.status(400).json({ error: 'اختر الولاية' });
  if (commune.length < 2) return res.status(400).json({ error: 'أدخل البلدية' });
  if (!color) return res.status(400).json({ error: 'اختر اللون' });

  const dup = await db.get(`SELECT ref FROM orders WHERE phone=? AND color=? AND qty=? AND created_at > now() - interval '10 minutes' ORDER BY id DESC LIMIT 1`, phone, color.id, qty);
  if (dup) return res.json({ ok: true, ref: dup.ref });

  const p = await pricing(wc, type, qty), ref = newRef(), assigned = await pickConfirmer(), sid = clean(b.sid, 64);
  const id = await db.insert(`INSERT INTO orders(ref,sid,name,phone,wilaya_code,wilaya,commune,address,delivery_type,color,qty,unit_price,delivery_fee,total,assigned_to,utm,ip)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, ref, sid, name, phone, wc, WILAYAS[wc - 1], commune, address, type, color.id, qty, p.unit, p.fee, p.total, assigned, clean(b.utm, 200), req.ip);
  await log(id, null, 'created', 'طلب جديد من الصفحة');
  if (sid) await db.run(`UPDATE carts SET status='converted', order_id=?, phone=?, name=?, updated_at=now() WHERE sid=?`, id, phone, name, sid);
  sheets.kick();
  res.json({ ok: true, ref, total: p.total });
});

/* ---------- admin / confirmer API ---------- */
const adm = express.Router();
adm.use(auth('admin', 'manager', 'confirmer'));
const isAdmin = (req) => ['admin', 'manager'].includes(req.user.role);   // Superadmin + Admin: full order powers
const isOwner = (req) => req.user.role === 'admin';                      // Superadmin only: pixel, sheets, delivery API, fees
const ALG = "AT TIME ZONE 'Africa/Algiers'";

function orderWhere(req, q) {
  const w = [], a = [];
  if (!isAdmin(req)) { w.push('o.assigned_to=?'); a.push(req.user.id); }
  else if (q.assigned) { if (q.assigned === 'none') w.push('o.assigned_to IS NULL'); else { w.push('o.assigned_to=?'); a.push(int(q.assigned)); } }
  if (q.status && q.status !== 'all') { w.push('o.status=?'); a.push(String(q.status)); }
  if (q.q) { w.push('(o.name ILIKE ? OR o.phone ILIKE ? OR o.ref ILIKE ? OR o.commune ILIKE ?)'); const s = `%${clean(q.q, 40)}%`; a.push(s, s, s, s); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.from || '')) { w.push(`(o.created_at ${ALG})::date >= ?::date`); a.push(q.from); }
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.to || '')) { w.push(`(o.created_at ${ALG})::date <= ?::date`); a.push(q.to); }
  return { sql: w.length ? 'WHERE ' + w.join(' AND ') : '', args: a };
}
const ORDER_SELECT = `SELECT o.*, u.name AS agent,
  (SELECT COUNT(*) FROM orders o2 WHERE o2.phone=o.phone AND o2.id<>o.id AND o2.status<>'cancelled') AS dup
  FROM orders o LEFT JOIN users u ON u.id=o.assigned_to`;

adm.get('/orders', async (req, res) => {
  const { sql, args } = orderWhere(req, req.query);
  const page = Math.max(int(req.query.page) || 1, 1), size = 30;
  const total = (await db.get(`SELECT COUNT(*) c FROM orders o ${sql}`, ...args)).c;
  const rows = await db.all(`${ORDER_SELECT} ${sql} ORDER BY o.id DESC LIMIT ? OFFSET ?`, ...args, size, (page - 1) * size);
  res.json({ rows, total, page, pages: Math.ceil(total / size) });
});

adm.get('/orders/:id', async (req, res) => {
  const o = await db.get(`${ORDER_SELECT} WHERE o.id=?`, int(req.params.id));
  if (!o || (!isAdmin(req) && o.assigned_to !== req.user.id)) return res.status(404).json({ error: 'غير موجود' });
  o.logs = await db.all('SELECT l.*, u.name AS who FROM order_logs l LEFT JOIN users u ON u.id=l.user_id WHERE order_id=? ORDER BY l.id DESC', o.id);
  res.json(o);
});

adm.delete('/orders/:id', auth('admin', 'manager'), async (req, res) => {   // Superadmin + Admin only (logs are removed with the order)
  const o = await db.get('SELECT id,ref,name,status FROM orders WHERE id=?', int(req.params.id));
  if (!o) return res.status(404).json({ error: 'غير موجود' });
  await db.run('DELETE FROM orders WHERE id=?', o.id);
  console.log(`[order deleted] ${o.ref} (${o.status}) by user ${req.user.id}`);
  res.json({ ok: true });
});
adm.patch('/orders/:id', async (req, res) => {
  const o = await db.get('SELECT * FROM orders WHERE id=?', int(req.params.id));
  if (!o || (!isAdmin(req) && o.assigned_to !== req.user.id)) return res.status(404).json({ error: 'غير موجود' });
  const b = req.body || {};
  if (['shipped', 'delivered', 'returned'].includes(o.status) && !isAdmin(req)) return res.status(403).json({ error: 'الطلب أُرسل إلى شركة التوصيل' });
  const n = { ...o }, changes = [];

  if (b.status !== undefined && b.status !== o.status) {
    if (!(isAdmin(req) ? STATUSES : CONFIRMER_STATUSES).includes(b.status)) return res.status(400).json({ error: 'حالة غير صالحة' });
    n.status = b.status; changes.push(`الحالة: ${o.status} → ${b.status}`);
    if (b.status === 'no_answer') { n.call_attempts = o.call_attempts + 1; n.last_call_at = new Date().toISOString(); }
  }
  for (const f of ['name', 'commune', 'address']) if (b[f] !== undefined && clean(b[f]) !== o[f]) { n[f] = clean(b[f], f === 'address' ? 200 : 80); changes.push(`تعديل ${f}`); }
  if (b.phone !== undefined) { const p = normPhone(b.phone); if (!validPhone(p)) return res.status(400).json({ error: 'رقم هاتف غير صحيح' }); if (p !== o.phone) { n.phone = p; changes.push('تعديل الهاتف'); } }
  if (b.notes !== undefined) n.notes = clean(b.notes, 1000);
  if (b.color !== undefined && b.color !== o.color) { if (!(await getSetting('colors')).some((c) => c.id === b.color)) return res.status(400).json({ error: 'لون غير صالح' }); n.color = b.color; changes.push('تغيير اللون'); }
  if (b.assigned_to !== undefined && isAdmin(req)) { n.assigned_to = b.assigned_to ? int(b.assigned_to) : null; if (n.assigned_to !== o.assigned_to) changes.push('إعادة تعيين'); }

  const wc = b.wilaya_code !== undefined ? int(b.wilaya_code) : o.wilaya_code;
  const qty = b.qty !== undefined ? Math.min(Math.max(int(b.qty) || 1, 1), 20) : o.qty;
  const type = b.delivery_type !== undefined ? (b.delivery_type === 'desk' ? 'desk' : 'home') : o.delivery_type;
  if (wc !== o.wilaya_code || qty !== o.qty || type !== o.delivery_type) {
    if (!(wc >= 1 && wc <= 58)) return res.status(400).json({ error: 'ولاية غير صالحة' });
    const p = await pricing(wc, type, qty);
    Object.assign(n, { wilaya_code: wc, wilaya: WILAYAS[wc - 1], qty, delivery_type: type, delivery_fee: p.fee, total: o.unit_price * qty + p.fee });
    changes.push('تعديل الكمية/الولاية/التوصيل');
  }
  if (b.total !== undefined && isAdmin(req) && +b.total >= 0 && Math.round(+b.total) !== n.total) { n.total = Math.round(+b.total); changes.push(`المبلغ → ${n.total}`); }

  await db.run(`UPDATE orders SET name=?,phone=?,wilaya_code=?,wilaya=?,commune=?,address=?,delivery_type=?,color=?,qty=?,delivery_fee=?,total=?,
    status=?,assigned_to=?,notes=?,call_attempts=?,last_call_at=?,rev=rev+1,updated_at=now() WHERE id=?`,
  n.name, n.phone, n.wilaya_code, n.wilaya, n.commune, n.address, n.delivery_type, n.color, n.qty, n.delivery_fee, n.total,
  n.status, n.assigned_to, n.notes, n.call_attempts, n.last_call_at, o.id);
  if (changes.length) await log(o.id, req.user.id, 'update', changes.join(' · '));

  if (n.status === 'confirmed' && o.status !== 'confirmed' && (await getSetting('auto_ship')) && (await getSetting('delivery_provider')) !== 'none') await shipOne(o.id, req.user.id).catch(() => {});
  sheets.kick();
  res.json({ ok: true });
});

async function shipOne(id, userId) {
  const o = await db.get('SELECT * FROM orders WHERE id=?', id);
  if (!o) throw new Error('غير موجود');
  if (o.status !== 'confirmed') throw new Error('يجب تأكيد الطلب أولاً');
  const provider = await getSetting('delivery_provider');
  try {
    const r = await sendOrder(o, provider, await getSetting('delivery_config'));
    await db.run(`UPDATE orders SET status='shipped', provider=?, tracking=?, ship_error='', rev=rev+1, updated_at=now() WHERE id=?`, provider, r.tracking || '', id);
    await log(id, userId, 'shipped', `${provider} · ${r.tracking || ''}`);
    return r;
  } catch (e) {
    await db.run(`UPDATE orders SET ship_error=?, rev=rev+1, updated_at=now() WHERE id=?`, String(e.message).slice(0, 300), id);
    await log(id, userId, 'ship_failed', e.message);
    throw e;
  }
}
adm.post('/orders/ship', auth('admin', 'manager'), async (req, res) => {
  const out = [];
  for (const id of (req.body.ids || []).map(int).filter(Boolean)) {
    try { await shipOne(id, req.user.id); out.push({ id, ok: true }); } catch (e) { out.push({ id, ok: false, error: e.message }); }
  }
  await sheets.kick();
  res.json(out);
});

adm.get('/stats', async (req, res) => {
  const mine = isAdmin(req) ? '' : 'AND assigned_to=' + Number(req.user.id);
  const today = `(created_at ${ALG})::date = (now() ${ALG})::date`;
  const by = await db.all(`SELECT status, COUNT(*) c, COALESCE(SUM(total),0) t FROM orders WHERE 1=1 ${mine} GROUP BY status`);
  const todayRow = await db.get(`SELECT COUNT(*) c, COALESCE(SUM(total),0) t FROM orders WHERE ${today} ${mine}`);
  const todayConfirmed = (await db.get(`SELECT COUNT(*) c FROM orders WHERE ${today} AND status IN ('confirmed','shipped','delivered') ${mine}`)).c;
  const mins = int(await getSetting('abandoned_after_min')) || 5;
  const ab = (await db.get(`SELECT COUNT(*) c FROM carts WHERE status='open' AND phone<>'' AND updated_at < now() - make_interval(mins => ?::int)`, mins)).c;
  const last14 = await db.all(`SELECT to_char(created_at ${ALG}, 'YYYY-MM-DD') d, COUNT(*) c FROM orders WHERE created_at > now() - interval '14 days' ${mine} GROUP BY d ORDER BY d`);
  const agents = isAdmin(req) ? await db.all(`SELECT u.id,u.name,
      SUM(CASE WHEN o.status IN ('new','no_answer','postponed') THEN 1 ELSE 0 END) pending,
      SUM(CASE WHEN o.status IN ('confirmed','shipped','delivered') THEN 1 ELSE 0 END) confirmed,
      SUM(CASE WHEN o.status='cancelled' THEN 1 ELSE 0 END) cancelled, COUNT(o.id) total
      FROM users u LEFT JOIN orders o ON o.assigned_to=u.id WHERE u.role='confirmer' GROUP BY u.id, u.name`) : [];
  if (isAdmin(req)) sheets.kick();   // retries any rows not yet copied to Google Sheets
  res.json({ by, today: todayRow, todayConfirmed, abandoned: ab, last14, agents, newCount: by.find((x) => x.status === 'new')?.c || 0 });
});

/* abandoned carts */
adm.get('/abandoned', async (req, res) => {
  const mins = int(await getSetting('abandoned_after_min')) || 5;
  const status = req.query.status === 'done' ? "c.status IN ('recovered','dismissed')" : "c.status='open'";
  res.json(await db.all(`SELECT c.*, u.name AS agent FROM carts c LEFT JOIN users u ON u.id=c.assigned_to
    WHERE ${status} AND c.phone<>'' AND c.updated_at < now() - make_interval(mins => ?::int)
    AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.phone=c.phone AND o.created_at >= c.created_at)
    ORDER BY c.updated_at DESC LIMIT 300`, mins));
});
adm.patch('/abandoned/:id', async (req, res) => {
  const c = await db.get('SELECT * FROM carts WHERE id=?', int(req.params.id));
  if (!c) return res.status(404).json({ error: 'غير موجود' });
  if (c.assigned_to && c.assigned_to !== req.user.id && !isAdmin(req)) return res.status(403).json({ error: 'سلة مُسندة لموظف آخر' });
  const b = req.body || {};
  const status = ['open', 'dismissed'].includes(b.status) ? b.status : c.status;
  await db.run('UPDATE carts SET notes=?, call_attempts=?, status=?, assigned_to=? WHERE id=?',
    b.notes !== undefined ? clean(b.notes, 500) : c.notes, b.call ? c.call_attempts + 1 : c.call_attempts, status, c.assigned_to || req.user.id, c.id);
  res.json({ ok: true });
});
adm.post('/abandoned/:id/convert', async (req, res) => {
  const c = await db.get('SELECT * FROM carts WHERE id=?', int(req.params.id));
  if (!c) return res.status(404).json({ error: 'غير موجود' });
  const b = req.body || {};
  const name = clean(b.name || c.name, 80), phone = normPhone(b.phone || c.phone);
  const wc = int(b.wilaya_code || c.wilaya_code), commune = clean(b.commune, 80), address = clean(b.address, 200);
  const type = b.delivery_type === 'desk' ? 'desk' : 'home';
  const qty = Math.min(Math.max(int(b.qty || c.qty) || 1, 1), 20);
  const colors = await getSetting('colors');
  const color = colors.find((x) => x.id === (b.color || c.color)) || colors[0];
  if (name.length < 3 || !validPhone(phone) || !(wc >= 1 && wc <= 58) || commune.length < 2) return res.status(400).json({ error: 'أكمل: الاسم، الهاتف، الولاية، البلدية' });
  const p = await pricing(wc, type, qty), ref = newRef();
  const id = await db.insert(`INSERT INTO orders(ref,name,phone,wilaya_code,wilaya,commune,address,delivery_type,color,qty,unit_price,delivery_fee,total,assigned_to,source,status)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, ref, name, phone, wc, WILAYAS[wc - 1], commune, address, type, color.id, qty, p.unit, p.fee, p.total, isAdmin(req) ? (c.assigned_to || null) : req.user.id, 'abandoned', 'confirmed');
  await log(id, req.user.id, 'created', 'تم استرجاعه من السلة المتروكة وتأكيده');
  await db.run("UPDATE carts SET status='recovered', order_id=?, assigned_to=COALESCE(assigned_to,?) WHERE id=?", id, req.user.id, c.id);
  sheets.kick();
  res.json({ ok: true, id, ref });
});

/* users (admin) */
adm.get('/users', auth('admin', 'manager'), async (req, res) => res.json(await db.all(`SELECT id,username,name,role,active,created_at FROM users ${isOwner(req) ? '' : "WHERE role<>'admin'"} ORDER BY id`)));
adm.post('/users', auth('admin', 'manager'), async (req, res) => {
  const username = clean(req.body.username, 40).toLowerCase(), name = clean(req.body.name, 60), pw = String(req.body.password || '');
  const role = ['admin', 'manager'].includes(req.body.role) ? req.body.role : 'confirmer';
  if (role === 'admin' && !isOwner(req)) return res.status(403).json({ error: 'غير مسموح' });
  if (!/^[a-z0-9_.-]{3,}$/.test(username)) return res.status(400).json({ error: 'اسم المستخدم: أحرف لاتينية/أرقام (3 على الأقل)' });
  if (pw.length < 6) return res.status(400).json({ error: 'كلمة المرور 6 أحرف على الأقل' });
  if (!name) return res.status(400).json({ error: 'الاسم مطلوب' });
  try { await db.run('INSERT INTO users(username,password_hash,name,role) VALUES(?,?,?,?)', username, bcrypt.hashSync(pw, 10), name, role); }
  catch (e) { if (e.code === '23505') return res.status(400).json({ error: 'اسم المستخدم مستعمل' }); throw e; }
  res.json({ ok: true });
});
adm.patch('/users/:id', auth('admin', 'manager'), async (req, res) => {
  const u = await db.get('SELECT * FROM users WHERE id=?', int(req.params.id));
  if (!u || (u.role === 'admin' && !isOwner(req))) return res.status(404).json({ error: 'غير موجود' });
  const b = req.body || {};
  if (b.password) { if (String(b.password).length < 6) return res.status(400).json({ error: 'كلمة المرور 6 أحرف على الأقل' }); await db.run('UPDATE users SET password_hash=? WHERE id=?', bcrypt.hashSync(String(b.password), 10), u.id); }
  if (b.name) await db.run('UPDATE users SET name=? WHERE id=?', clean(b.name, 60), u.id);
  if (b.role !== undefined) {
    if (!['admin', 'manager', 'confirmer'].includes(b.role)) return res.status(400).json({ error: 'دور غير صالح' });
    if (b.role === 'admin' && !isOwner(req)) return res.status(403).json({ error: 'غير مسموح' });
    if (u.id === req.user.id && b.role !== u.role) return res.status(400).json({ error: 'لا يمكنك تغيير دورك' });
    await db.run('UPDATE users SET role=? WHERE id=?', b.role, u.id);
  }
  if (b.active !== undefined) {
    if (u.id === req.user.id && !b.active) return res.status(400).json({ error: 'لا يمكنك تعطيل حسابك' });
    await db.run('UPDATE users SET active=? WHERE id=?', b.active ? 1 : 0, u.id);
  }
  res.json({ ok: true });
});
adm.delete('/users/:id', auth('admin', 'manager'), async (req, res) => {
  const u = await db.get('SELECT * FROM users WHERE id=?', int(req.params.id));
  if (!u || (u.role === 'admin' && !isOwner(req))) return res.status(404).json({ error: 'غير موجود' });
  if (u.id === req.user.id) return res.status(400).json({ error: 'لا يمكنك حذف حسابك' });
  if (u.role === 'admin' && (await db.get("SELECT COUNT(*) c FROM users WHERE role='admin'")).c < 2) return res.status(400).json({ error: 'لا يمكن حذف آخر سوبر أدمن' });
  await db.run('UPDATE orders SET assigned_to=NULL WHERE assigned_to=?', u.id);
  await db.run('UPDATE carts SET assigned_to=NULL WHERE assigned_to=?', u.id);
  await db.run('UPDATE order_logs SET user_id=NULL WHERE user_id=?', u.id);
  await db.run('DELETE FROM users WHERE id=?', u.id);
  res.json({ ok: true });
});
adm.get('/agents', async (req, res) => res.json(await db.all("SELECT id,name FROM users WHERE role='confirmer' AND active=1 ORDER BY id")));

/* settings (admin) */
const PRODUCT_KEYS = ['product_name', 'price', 'old_price', 'free_delivery_qty', 'colors', 'store_open'];
adm.get('/settings', auth('admin', 'manager'), async (req, res) => {
  const all = await allSettings();
  if (isOwner(req)) return res.json({ ...all, wilayas: WILAYAS, providers: providerKeys() });
  const out = {}; PRODUCT_KEYS.forEach((k) => (out[k] = all[k]));   // confirmers never receive tokens/secrets/fees
  res.json(out);
});
adm.put('/settings', auth('admin', 'manager'), async (req, res) => {
  let b = req.body || {};
  if (!isOwner(req)) { const only = {}; PRODUCT_KEYS.forEach((k) => { if (b[k] !== undefined) only[k] = b[k]; }); b = only; }
  const num = async (k, min = 0) => { if (b[k] !== undefined) await setSetting(k, Math.max(min, Math.round(+b[k] || 0))); };
  await num('price', 1); await num('old_price'); await num('free_delivery_qty'); await num('abandoned_after_min', 1);
  for (const k of ['product_name', 'whatsapp', 'phone_display', 'pixel_id', 'tiktok_pixel_id', 'delivery_provider']) if (b[k] !== undefined) await setSetting(k, clean(b[k], 100));
  for (const k of ['sheets_url', 'sheets_secret']) if (b[k] !== undefined) await setSetting(k, clean(b[k], 400));
  for (const k of ['store_open', 'auto_ship', 'fees_from_api']) if (b[k] !== undefined) await setSetting(k, !!b[k]);
  if (b.fees) {
    const f = {};
    for (let c = 1; c <= 58; c++) f[c] = { home: Math.max(0, Math.round(+b.fees[c]?.home || 0)), desk: Math.max(0, Math.round(+b.fees[c]?.desk || 0)) };
    await setSetting('fees', f);
  }
  if (b.colors) await setSetting('colors', (await getSetting('colors')).map((c) => ({ ...c, name: clean(b.colors[c.id]?.name, 30) || c.name, frame: clean(b.colors[c.id]?.frame, 30) || c.frame })));
  if (b.delivery_config && typeof b.delivery_config === 'object') await setSetting('delivery_config', b.delivery_config);
  res.json({ ok: true });
});
adm.get('/delivery/fees', auth('admin'), async (req, res) => {
  try {
    const provider = await getSetting('delivery_provider');
    if (!provider || provider === 'none') return res.status(400).json({ error: 'لم يتم اختيار شركة توصيل' });
    const config = await getSetting('delivery_config') || {};
    const fees = await fetchProviderFees(provider, config);
    res.json({ fees });
  } catch (e) { res.status(400).json({ error: e.message }); }
});
adm.post('/sheets/test', auth('admin'), async (req, res) => {
  try { await sheets.ping(); res.json({ ok: true }); } catch (e) { res.status(400).json({ error: e.message }); }
});
adm.post('/sheets/sync-all', auth('admin'), async (req, res) => {
  try { res.json({ ok: true, count: await sheets.syncAll() }); } catch (e) { res.status(400).json({ error: e.message }); }
});

adm.get('/export.csv', auth('admin', 'manager'), async (req, res) => {
  const { sql, args } = orderWhere(req, req.query);
  const rows = await db.all(`${ORDER_SELECT} ${sql} ORDER BY o.id DESC`, ...args);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['ref', 'date', 'name', 'phone', 'wilaya', 'commune', 'address', 'delivery', 'color', 'qty', 'delivery_fee', 'total', 'status', 'agent', 'tracking', 'notes'];
  const csv = '﻿' + head.join(',') + '\n' + rows.map((r) => [r.ref, r.created_at, r.name, r.phone, r.wilaya, r.commune, r.address, r.delivery_type, r.color, r.qty, r.delivery_fee, r.total, r.status, r.agent, r.tracking, r.notes].map(esc).join(',')).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="orders.csv"');
  res.send(csv);
});

/* Ecotrack bulk-upload file (same columns as their template) */
adm.get('/export-ecotrack.csv', auth('admin', 'manager'), async (req, res) => {
  const q = { ...req.query, status: req.query.status || 'confirmed' };   // by default: confirmed orders, ready to ship
  const { sql, args } = orderWhere(req, q);
  const rows = await db.all(`${ORDER_SELECT} ${sql} ORDER BY o.id ASC`, ...args);
  const colors = (await getSetting('colors')) || [], product = (await getSetting('product_name')) || 'Chaise de priere';
  const cell = (v) => { const t = String(v ?? ''); return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const YN = '\n( si oui mettez OUI sinon laissez vide )';
  const head = ['reference commande', 'nom et prenom du destinataire*', 'telephone*', 'telephone 2', 'code wilaya*', 'wilaya de livraison', 'commune de livraison*', 'adresse de livraison*', 'produit*', 'poids (kg)', 'montant du colis*', 'remarque', 'FRAGILE' + YN, 'ECHANGE' + YN, 'PICK UP' + YN, 'RECOUVREMENT' + YN, 'STOP DESK' + YN, 'Lien map'];
  const lines = rows.map((r) => {
    const wfr = WILAYAS_FR[r.wilaya_code - 1] || r.wilaya || '';
    const cname = (colors.find((c) => c.id === r.color) || {}).name || '';
    return [r.ref, r.name, r.phone, '', r.wilaya_code, wfr, r.commune, r.address || `${r.commune}, ${wfr}`, `${product}${cname ? ' ' + cname : ''} x${r.qty}`, '', r.total, r.notes || '', '', '', '', '', r.delivery_type === 'desk' ? 'OUI' : '', ''].map(cell).join(';');
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ecotrack_orders.csv"');
  res.send([head.map(cell).join(';'), ...lines].join('\r\n') + '\r\n');
});

app.use('/api/admin', adm);
app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));

/* ---------- static (on Vercel the platform serves /public itself) ---------- */
app.use('/admin', express.static(path.join(__dirname, 'public', 'admin')));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '7d', setHeaders: (r, p) => { if (/\.(html|js|css)$/.test(p)) r.setHeader('Cache-Control', 'no-cache'); } }));

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'خطأ في الخادم، أعد المحاولة' });
});

module.exports = app;
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`Landing: http://localhost:${PORT}   Admin: http://localhost:${PORT}/admin`));
}

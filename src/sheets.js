/**
 * Google Sheets mirror (Google Apps Script web app — no Google Cloud setup).
 * The database stays the source of truth. Every order change bumps orders.rev;
 * rows where rev <> sheet_rev are "dirty" and get pushed (upsert by ref). Nothing is lost if Google is slow or
 * down: dirty rows are retried on the next trigger (new order, admin panel polling every 20 s, manual sync).
 */
const { db, getSetting } = require('./db');

const LABEL = { new: 'جديد', no_answer: 'لا يرد', postponed: 'مؤجل', confirmed: 'مؤكد', cancelled: 'ملغى', shipped: 'في التوصيل', delivered: 'تم التسليم', returned: 'مرتجع' };
const COLOR = { green: 'أخضر زمردي', beige: 'بيج وردي' };
function localTime(s) { return new Date(new Date(s.replace(' ', 'T') + 'Z').getTime() + 3600e3).toISOString().slice(0, 16).replace('T', ' '); }
function toRow(o) {
  return [o.ref, localTime(o.created_at), o.name, o.phone, o.wilaya, o.commune, o.address || '',
    o.delivery_type === 'desk' ? 'مكتب' : 'منزل', COLOR[o.color] || o.color, o.qty, o.delivery_fee, o.total,
    LABEL[o.status] || o.status, o.agent || '', o.tracking || '', o.notes || ''];
}
const SELECT = 'SELECT o.*, u.name AS agent FROM orders o LEFT JOIN users u ON u.id=o.assigned_to';
let lastError = '';

async function post(payload) {
  const url = await getSetting('sheets_url');
  if (!url) throw new Error('رابط Google Sheets غير مضبوط');
  const res = await fetch(url, {
    method: 'POST', redirect: 'follow', signal: AbortSignal.timeout(25000),
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ secret: await getSetting('sheets_secret'), ...payload }),
  });
  const text = await res.text();
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('رد غير متوقع: تأكد أن السكربت منشور كـ Web app والوصول "Anyone"'); }
  if (!j.ok) throw new Error(j.error === 'secret' ? 'الرمز السري غير مطابق للسكربت' : (j.error || 'فشل'));
  return j;
}

let flushing = false;
/** push all dirty rows (in batches). Safe to call any time. */
async function flush() {
  if (flushing) return 0;
  flushing = true;
  let n = 0;
  try {
    if (!(await getSetting('sheets_url'))) return 0;
    for (let i = 0; i < 6; i++) {
      const rows = await db.all(`${SELECT} WHERE o.rev <> o.sheet_rev ORDER BY o.id LIMIT 50`);
      if (!rows.length) break;
      await post({ action: 'upsert', rows: rows.map(toRow) });
      for (const o of rows) await db.run('UPDATE orders SET sheet_rev=? WHERE id=? AND rev=?', o.rev, o.id, o.rev);
      n += rows.length;
    }
    lastError = '';
  } catch (e) { lastError = e.message; console.error('[sheets]', e.message); }
  finally { flushing = false; }
  return n;
}
/** call after any order change: pushes in the background */
const kick = () => flush().catch(() => {});
async function syncAll() {
  await db.run('UPDATE orders SET sheet_rev=0');
  let total = 0, n;
  do { n = await flush(); total += n; } while (n >= 50);
  if (lastError) throw new Error(lastError);
  return total;
}
const ping = () => post({ action: 'ping' });

module.exports = { kick, flush, syncAll, ping };

/**
 * Postgres layer (Supabase, Neon, Railway Postgres, or any Postgres).
 * Set DATABASE_URL. On Vercel/serverless use Supabase's "Transaction pooler" connection string.
 * SQL below is written with `?` placeholders; they are converted to $1,$2... automatically.
 */
const { Pool, types } = require('pg');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

types.setTypeParser(20, (v) => parseInt(v, 10));       // bigint  (COUNT)
types.setTypeParser(1700, (v) => parseFloat(v));       // numeric (SUM)
types.setTypeParser(1082, (v) => v);                   // date as 'YYYY-MM-DD'
types.setTypeParser(1184, (v) => new Date(v).toISOString().slice(0, 19).replace('T', ' ')); // timestamptz -> 'YYYY-MM-DD HH:MM:SS' (UTC)

const url = process.env.DATABASE_URL;
if (!url) console.error('\n[!] DATABASE_URL is not set. Put your Supabase/Postgres connection string in the environment.\n');
const serverless = !!(process.env.VERCEL || process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME);
const local = /@(localhost|127\.0\.0\.1|db)(:|\/)/.test(url || '');
const pool = new Pool({
  connectionString: url,
  max: +process.env.DB_POOL_MAX || (serverless ? 1 : 5),
  ssl: process.env.DATABASE_SSL === 'off' || local ? false : { rejectUnauthorized: false },
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 10000,
});
pool.on('error', (e) => console.error('[pg]', e.message));

const conv = (sql) => { let i = 0; return sql.replace(/\?/g, () => '$' + ++i); };
const all = async (sql, ...a) => (await pool.query(conv(sql), a)).rows;
const get = async (sql, ...a) => (await all(sql, ...a))[0];
const run = (sql, ...a) => pool.query(conv(sql), a);
const insert = async (sql, ...a) => (await pool.query(conv(sql) + ' RETURNING id', a)).rows[0].id;
const db = { all, get, run, insert, pool };

/* ---------- schema (also available as schema.sql) ---------- */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(
  id SERIAL PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','confirmer')),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS orders(
  id SERIAL PRIMARY KEY,
  ref TEXT UNIQUE NOT NULL,
  sid TEXT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  wilaya_code INTEGER NOT NULL,
  wilaya TEXT NOT NULL,
  commune TEXT NOT NULL,
  address TEXT DEFAULT '',
  delivery_type TEXT NOT NULL DEFAULT 'home',
  color TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1,
  unit_price INTEGER NOT NULL,
  delivery_fee INTEGER NOT NULL,
  total INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  assigned_to INTEGER REFERENCES users(id),
  notes TEXT DEFAULT '',
  call_attempts INTEGER NOT NULL DEFAULT 0,
  last_call_at TIMESTAMPTZ,
  source TEXT DEFAULT 'landing',
  utm TEXT DEFAULT '',
  ip TEXT DEFAULT '',
  provider TEXT DEFAULT '',
  tracking TEXT DEFAULT '',
  ship_error TEXT DEFAULT '',
  rev INTEGER NOT NULL DEFAULT 1,
  sheet_rev INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders(phone);
CREATE INDEX IF NOT EXISTS idx_orders_assigned ON orders(assigned_to);
CREATE TABLE IF NOT EXISTS order_logs(
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  user_id INTEGER,
  action TEXT NOT NULL,
  note TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_logs_order ON order_logs(order_id);
CREATE TABLE IF NOT EXISTS carts(
  id SERIAL PRIMARY KEY,
  sid TEXT UNIQUE NOT NULL,
  name TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  wilaya_code INTEGER,
  wilaya TEXT DEFAULT '',
  color TEXT DEFAULT '',
  qty INTEGER DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open',
  assigned_to INTEGER REFERENCES users(id),
  call_attempts INTEGER NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  order_id INTEGER,
  ip TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

/* ---------- Wilayas / default settings ---------- */
const WILAYAS = ['أدرار','الشلف','الأغواط','أم البواقي','باتنة','بجاية','بسكرة','بشار','البليدة','البويرة','تمنراست','تبسة','تلمسان','تيارت','تيزي وزو','الجزائر','الجلفة','جيجل','سطيف','سعيدة','سكيكدة','سيدي بلعباس','عنابة','قالمة','قسنطينة','المدية','مستغانم','المسيلة','معسكر','ورقلة','وهران','البيض','إليزي','برج بوعريريج','بومرداس','الطارف','تندوف','تيسمسيلت','الوادي','خنشلة','سوق أهراس','تيبازة','ميلة','عين الدفلى','النعامة','عين تموشنت','غرداية','غليزان','تيميمون','برج باجي مختار','أولاد جلال','بني عباس','عين صالح','عين قزام','تقرت','جانت','المغير','المنيعة'];
const WILAYAS_FR = ['Adrar', 'Chlef', 'Laghouat', 'Oum El Bouaghi', 'Batna', 'Béjaïa', 'Biskra', 'Béchar', 'Blida', 'Bouira', 'Tamanrasset', 'Tébessa', 'Tlemcen', 'Tiaret', 'Tizi Ouzou', 'Alger', 'Djelfa', 'Jijel', 'Sétif', 'Saïda', 'Skikda', 'Sidi Bel Abbès', 'Annaba', 'Guelma', 'Constantine', 'Médéa', 'Mostaganem', "M'Sila", 'Mascara', 'Ouargla', 'Oran', 'El Bayadh', 'Illizi', 'Bordj Bou Arreridj', 'Boumerdès', 'El Tarf', 'Tindouf', 'Tissemsilt', 'El Oued', 'Khenchela', 'Souk Ahras', 'Tipaza', 'Mila', 'Aïn Defla', 'Naâma', 'Aïn Témouchent', 'Ghardaïa', 'Relizane', 'Timimoun', 'Bordj Badji Mokhtar', 'Ouled Djellal', 'Beni Abbes', 'In Salah', 'In Guezzam', 'Touggourt', 'Djanet', "El M'Ghair", 'El Meniaa'];   // Ecotrack names (same codes 1-58)
const SOUTH = new Set([1, 8, 11, 30, 33, 37, 45, 47, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 39, 32, 3, 7, 17]);
function defaultFees() {
  const f = {};
  WILAYAS.forEach((_, i) => { const c = i + 1, far = SOUTH.has(c); f[c] = { home: far ? 1200 : 600, desk: far ? 800 : 400 }; });
  return f;
}
const DEFAULTS = {
  product_name: 'كرسي الصلاة المريح',
  price: 4500,
  old_price: 0,
  colors: [
    { id: 'green', name: 'أخضر زمردي', hex: '#14463c', frame: 'هيكل ذهبي', img: '/img/green.webp', thumb: '/img/green-thumb.webp' },
    { id: 'beige', name: 'بيج وردي', hex: '#c9b2ad', frame: 'هيكل ذهبي', img: '/img/beige.webp', thumb: '/img/beige-thumb.webp' },
  ],
  fees: defaultFees(),
  fees_from_api: false,
  free_delivery_qty: 0,
  whatsapp: '',
  phone_display: '',
  pixel_id: '',
  tiktok_pixel_id: '',
  store_open: true,
  auto_ship: false,
  delivery_provider: 'none',
  delivery_config: {},
  abandoned_after_min: 5,
  sheets_url: '',
  sheets_secret: '',
};

/* settings are cached for a few seconds (one DB read serves many requests) */
let cache = null, cacheAt = 0;
async function loadSettings() {
  if (cache && Date.now() - cacheAt < 5000) return cache;
  const o = {};
  (await all('SELECT key,value FROM settings')).forEach((r) => { try { o[r.key] = JSON.parse(r.value); } catch { o[r.key] = r.value; } });
  cache = o; cacheAt = Date.now();
  return o;
}
async function getSetting(k) { const s = await loadSettings(); return k in s ? s[k] : DEFAULTS[k]; }
async function allSettings() { const s = await loadSettings(); const o = {}; for (const k of Object.keys(DEFAULTS)) o[k] = k in s ? s[k] : DEFAULTS[k]; return o; }
async function setSetting(k, v) {
  await run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value', k, JSON.stringify(v));
  cache = null;
}

/* ---------- first start: create tables + first admin (idempotent, safe if two instances start together) ---------- */
async function ensureAdmin() {
  const n = (await get("SELECT COUNT(*) c FROM users WHERE role='admin'")).c;
  if (n) return;
  const username = process.env.ADMIN_USER || 'admin';
  const pass = process.env.ADMIN_PASSWORD || crypto.randomBytes(5).toString('hex');
  try {
    await run('INSERT INTO users(username,password_hash,name,role) VALUES(?,?,?,?)', username, bcrypt.hashSync(pass, 10), 'المدير', 'admin');
    console.log(`\n== First admin created: username=${username} password=${pass} (change it in the admin panel) ==\n`);
  } catch (e) { if (e.code !== '23505') throw e; }
}
let readyP;
function ready() {
  return (readyP ||= (async () => {
    const t = await get("SELECT to_regclass('public.orders') AS t");
    if (!t.t) { try { await pool.query(SCHEMA); } catch (e) { console.error('[schema]', e.message); } }
    await ensureAdmin();
    let s = process.env.SECRET;
    if (!s) {
      const r = await get("SELECT value FROM settings WHERE key='_secret'");
      if (r) s = r.value;
      else { s = crypto.randomBytes(32).toString('hex'); await run("INSERT INTO settings(key,value) VALUES('_secret',?) ON CONFLICT(key) DO NOTHING", s); s = (await get("SELECT value FROM settings WHERE key='_secret'")).value; }
    }
    return s;
  })().catch((e) => { readyP = null; throw e; }));
}

module.exports = { db, SCHEMA, WILAYAS, WILAYAS_FR, DEFAULTS, getSetting, setSetting, allSettings, ready };

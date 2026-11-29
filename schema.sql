-- Run once in Supabase > SQL editor (optional: the app also creates these tables by itself on first request)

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

# Prayer chair store — landing + orders + admin panel (Node + Postgres/Supabase)

- Landing (Arabic): `/`      - Admin panel (admin + confirmers, one login): `/admin`
- Orders, abandoned carts, users, stats, settings, CSV, Google Sheets mirror, delivery-API adapter.
- Database: any Postgres. Recommended: **Supabase** (free plan). The app creates its tables by itself on first start
  (`schema.sql` is there if you prefer to run it manually in Supabase > SQL editor).

## 1. Supabase (database)
1. supabase.com > New project (save the database password).
2. Click **Connect** > copy the **Session pooler** connection string (use the pooler one, not "Direct connection" which is IPv6-only).
   Replace `[YOUR-PASSWORD]` inside it. This is your `DATABASE_URL`.

## 2. Host the app (pick one) — all take the same 3 variables: DATABASE_URL, ADMIN_PASSWORD, SECRET
### A) Render (Vercel-like: connect GitHub, click deploy)
New + > **Blueprint** > select your GitHub repo (it reads `render.yaml`) > fill `DATABASE_URL` and `ADMIN_PASSWORD` > Apply.
Free plan sleeps after 15 min without visits (first visitor waits ~1 min). For a real store use a paid always-on instance.
### B) Railway
New project > Deploy from GitHub repo. Variables tab: add the 3 variables. Settings > Networking > Generate domain.
(Start command is auto-detected: `npm start`.) Hobby plan is always-on.
### C) VPS + Docker (own server, own Postgres, auto-HTTPS)
Edit `Caddyfile` (your domain), copy `.env.example` to `.env` and fill it, then `docker compose up -d --build`.
Back up the `pgdata` volume (or use Supabase and skip the `db` service).
### Run locally
`npm install` then `DATABASE_URL=... ADMIN_PASSWORD=... node server.js` -> http://localhost:3000

Then open `https://YOUR-URL/admin` (user `admin`). Add your domain later in the host's dashboard.

## 3. Google Sheets (orders mirror)
Orders live in the database and are shown in the admin panel. Each order (new + every change) is also copied to a Google Sheet.
If Google is slow/down nothing is lost: pending rows are retried automatically (every 20 s while the panel is open) or press
"مزامنة كل الطلبات الآن".
1. New Google Sheet > **Extensions > Apps Script** > paste `google-sheets/Code.gs`, change `SECRET`.
2. **Deploy > New deployment > Web app** — Execute as *Me*, access *Anyone* > copy the Web app URL.
3. Admin > **الإعدادات > Google Sheets**: URL + same secret > حفظ > اختبار الاتصال > مزامنة كل الطلبات.

## 4. Pixels
Admin > **الإعدادات > التواصل والتتبع**: Meta Pixel ID / TikTok Pixel ID. Events: PageView, ViewContent, InitiateCheckout, Purchase (DZD).

## 5. Delivery company API (later)
Fill a provider in `src/delivery.js` (example inside), pick it in Admin > الإعدادات > شركة التوصيل. Confirmed orders get a
"إرسال لشركة التوصيل" button; optional auto-send on confirmation.

## Roles
admin: everything. confirmer: only orders assigned to them (auto round-robin), abandoned carts, confirm / no-answer / postpone / cancel.

## Change before launch
Price (4500 DA) and delivery fees are placeholders; set WhatsApp/phone; strong admin password.

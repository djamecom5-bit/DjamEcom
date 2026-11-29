/**
 * Delivery-company adapter.
 * --------------------------------------------------------------
 * The delivery company API isn't known yet. When you get it, fill in the
 * matching function in `providers` below (or add a new key) and set
 * "شركة التوصيل" in the admin settings to that key.
 *
 * Contract: every provider exposes
 *   send(order, config) -> Promise<{ tracking: string, raw?: any }>
 * and must THROW an Error with a readable message on failure.
 * `order` is the full row from the `orders` table (name, phone, wilaya,
 * wilaya_code, commune, address, delivery_type 'home'|'desk', qty, total, ref...).
 */

const providers = {
  // Placeholder so the whole flow (confirm -> send -> tracking) can be tested.
  demo: {
    async send(order) {
      return { tracking: 'DEMO-' + order.ref };
    },
    async fetchFees(config) {
      // Returns synthetic fees for demo purposes
      const fees = {};
      for (let i = 1; i <= 58; i++) fees[i] = { home: 400, desk: 200 };
      return fees;
    },
  },

  // Yalidine — the most common Algerian delivery company.
  // Set token + id in delivery_config: { "token": "...", "id": "..." }
  yalidine: {
    async send(order, cfg) {
      const res = await fetch('https://api.yalidine.app/v1/parcels/', {
        method: 'POST',
        headers: { 'X-API-ID': cfg.id, 'X-API-TOKEN': cfg.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_id: order.ref,
          firstname: order.name,
          familyname: '',
          contact_phone: order.phone,
          address: order.address || order.commune,
          to_wilaya_id: order.wilaya_code,
          to_commune_name: order.commune,
          delivery_fee_paid_by: 0,
          has_exchange: 0,
          product_list: 'كرسي الصلاة ×' + order.qty,
          price: order.total,
          do_insurance: 0,
          declared_value: 0,
          height: 60, width: 50, length: 70, weight: 8,
          freeshipping: order.delivery_fee === 0 ? 1 : 0,
          is_stopdesk: order.delivery_type === 'desk' ? 1 : 0,
          stopdesk_id: order.delivery_type === 'desk' ? order.wilaya_code : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error((data.message || data.detail || JSON.stringify(data)).slice(0, 200));
      const tracking = (data.data && data.data[0] && data.data[0].tracking) || data.tracking || data.order_id;
      return { tracking, raw: data };
    },
    async fetchFees(cfg) {
      const res = await fetch('https://api.yalidine.app/v1/fees/', {
        headers: { 'X-API-ID': cfg.id, 'X-API-TOKEN': cfg.token },
      });
      if (!res.ok) throw new Error('Yalidine fees HTTP ' + res.status);
      const data = await res.json();
      // data.data is array of { wilaya_id, home_fee, desk_fee }
      const fees = {};
      (data.data || []).forEach((r) => {
        fees[r.wilaya_id] = { home: r.home_fee, desk: r.desk_fee };
      });
      return fees;
    },
  },

  // Example skeleton -- replace with the real company's endpoints/fields:
  //
  // company_x: {
  //   async send(order, cfg) { ... },
  //   async fetchFees(cfg) {
  //     // return { 1: { home: 400, desk: 200 }, 2: { home: 450, desk: 250 }, ... }
  //   },
  // },
};

async function sendOrder(order, providerKey, config) {
  const p = providers[providerKey];
  if (!p) throw new Error('لم يتم ربط شركة توصيل بعد (الإعدادات)');
  return p.send(order, config || {});
}

async function fetchProviderFees(providerKey, config) {
  const p = providers[providerKey];
  if (!p) throw new Error('شركة التوصيل غير مدعومة: ' + providerKey);
  if (!p.fetchFees) throw new Error('شركة التوصيل لا توفر API لأسعار التوصيل');
  return p.fetchFees(config || {});
}

module.exports = { sendOrder, fetchProviderFees, providerKeys: () => Object.keys(providers) };

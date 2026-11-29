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
  },

  // Example skeleton -- replace with the real company's endpoints/fields:
  //
  // company_x: {
  //   async send(order, cfg) {
  //     const res = await fetch('https://api.company-x.dz/v1/parcels', {
  //       method: 'POST',
  //       headers: { 'Authorization': 'Bearer ' + cfg.token, 'Content-Type': 'application/json' },
  //       body: JSON.stringify({
  //         reference: order.ref,
  //         client: order.name,
  //         phone: order.phone,
  //         wilaya_id: order.wilaya_code,
  //         commune: order.commune,
  //         address: order.address,
  //         stopdesk: order.delivery_type === 'desk',
  //         amount: order.total,          // cash on delivery amount
  //         product: 'كرسي الصلاة x' + order.qty,
  //       }),
  //     });
  //     const data = await res.json();
  //     if (!res.ok) throw new Error(data.message || 'HTTP ' + res.status);
  //     return { tracking: data.tracking, raw: data };
  //   },
  // },
};

async function sendOrder(order, providerKey, config) {
  const p = providers[providerKey];
  if (!p) throw new Error('لم يتم ربط شركة توصيل بعد (الإعدادات)');
  return p.send(order, config || {});
}

module.exports = { sendOrder, providerKeys: () => Object.keys(providers) };

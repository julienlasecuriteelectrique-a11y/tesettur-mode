const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "orders.js"), "utf8"), { window });
const orders = window.StoreOrders;

const order = {
  id: 12,
  status: "preparing",
  created_at: "2026-12-22T12:00:00Z",
  updated_at: "2026-12-22T12:30:00Z",
  subtotal: 20,
  shipping_total: 5,
  total: 25,
  customer_email: "client@example.test",
  recipient_name: "<script>alert(1)</script>",
  phone: "0102030405",
  delivery_address: "1 rue de l'Été",
  delivery_method: "home",
  tracking_carrier: "Transporteur",
  tracking_number: "<img src=x>",
  order_items: [{ product_name: "<robe>", size: "M", color: "", quantity: 1, unit_price: 20 }]
};

test("les commandes affichent le suivi sans injecter de HTML ni exposer les coordonnées au client", () => {
  const customerHtml = orders.renderCustomer(order);
  const adminHtml = orders.renderAdmin(order);
  assert.match(customerHtml, /En préparation/);
  assert.match(customerHtml, /&lt;robe&gt;/);
  assert.match(customerHtml, /&lt;img src=x&gt;/);
  assert.doesNotMatch(customerHtml, /client@example\.test|<img src=x>/);
  assert.match(adminHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(adminHtml, /<script>/);
});

test("l’administration distingue la livraison en point relais sans injecter de HTML", () => {
  const html = orders.renderAdmin({ ...order, delivery_method: "pickup", pickup_carrier: "Relais", pickup_location_id: "<123>" });
  assert.match(html, /Point relais · Relais · &lt;123&gt;/);
  assert.throws(() => orders.renderAdmin({ ...order, delivery_method: "autre" }), /mode de livraison/);
  assert.throws(() => orders.renderAdmin({ ...order, delivery_method: "pickup" }), /point relais/);
});

test("la pagination filtre le client et demande une page supplémentaire", async () => {
  const calls = [];
  const rows = Array.from({ length: 21 }, (_, index) => ({ id: 50 - index }));
  const query = {
    select(value) { calls.push(["select", value]); return this; },
    eq(field, value) { calls.push(["eq", field, value]); return this; },
    lt(field, value) { calls.push(["lt", field, value]); return this; },
    order(field, options) { calls.push(["order", field, options.ascending]); return this; },
    async limit(value) { calls.push(["limit", value]); return { data: rows, error: null }; }
  };
  const client = { from(table) { calls.push(["from", table]); return query; } };
  const page = await orders.fetchPage(client, { customerId: "client-1", beforeId: 51 });
  assert.equal(page.orders.length, 20);
  assert.equal(page.hasMore, true);
  assert.ok(calls.some((call) => call[0] === "eq" && call[1] === "customer_id" && call[2] === "client-1"));
  assert.ok(calls.some((call) => call[0] === "lt" && call[1] === "id" && call[2] === 51));
  assert.ok(calls.some((call) => call[0] === "limit" && call[1] === 21));
});

test("l’administrateur ne modifie que le suivi et détecte une commande modifiée ailleurs", async () => {
  const calls = [];
  let result = { data: { id: 12 }, error: null };
  const query = {
    update(value) { calls.push(["update", value]); return this; },
    eq(field, value) { calls.push(["eq", field, value]); return this; },
    select(value) { calls.push(["select", value]); return this; },
    async maybeSingle() { return result; }
  };
  const client = { from() { return query; } };
  await orders.updateFulfillment(client, order, {
    status: "shipped",
    tracking_carrier: " Poste ",
    tracking_number: " 123 "
  });
  const update = calls.find((call) => call[0] === "update")[1];
  assert.equal(Object.keys(update).sort().join(","), "status,tracking_carrier,tracking_number");
  assert.equal(update.tracking_carrier, "Poste");
  assert.equal(update.tracking_number, "123");
  assert.ok(calls.some((call) => call[0] === "eq" && call[1] === "updated_at" && call[2] === order.updated_at));
  result = { data: null, error: null };
  await assert.rejects(orders.updateFulfillment(client, order, {
    status: "shipped", tracking_carrier: "", tracking_number: ""
  }), /commande a changé/);
});

test("les erreurs de chargement et statuts inconnus ne sont pas masqués", async () => {
  const query = {
    select() { return this; },
    order() { return this; },
    async limit() { return { data: null, error: new Error("base indisponible") }; }
  };
  await assert.rejects(orders.fetchPage({ from: () => query }), /base indisponible/);
  assert.throws(() => orders.renderCustomer({ ...order, status: "autre" }), /statut de commande est inconnu/);
});

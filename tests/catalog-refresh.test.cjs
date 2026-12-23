const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");

async function setup({ cart = null } = {}) {
  const elements = new Map();
  const handlers = {};
  const storage = new Map(cart ? [["tesettur-mode-cart", JSON.stringify(cart)]] : []);
  const state = { products: [], error: null, queries: 0 };
  function element(selector) {
    if (!elements.has(selector)) {
      elements.set(selector, {
        value: "", innerHTML: "", textContent: "", hidden: false, open: false, children: [],
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        addEventListener() {}, setAttribute() {}, contains() { return false; },
        querySelectorAll() { return []; }
      });
    }
    return elements.get(selector);
  }
  const document = {
    hidden: false,
    activeElement: null,
    body: element("body"),
    querySelector: element,
    querySelectorAll() { return []; },
    addEventListener(name, callback) { handlers[name] = callback; }
  };
  const query = {
    select() { return this; },
    eq() { return this; },
    order() { return this; },
    then(resolve, reject) {
      state.queries += 1;
      return Promise.resolve({ data: state.products, error: state.error }).then(resolve, reject);
    }
  };
  const window = {
    STORE_SUPABASE_CONFIG: { catalogEnabled: true, url: "https://example.test", publishableKey: "test" },
    supabase: { createClient: () => ({ from: () => query }) },
    location: { href: "https://example.test/" },
    setInterval(callback, delay) { handlers.interval = callback; state.interval = delay; },
    addEventListener(name, callback) { handlers[name] = callback; },
    setTimeout() {}, clearTimeout() {}
  };
  const localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value)
  };
  const context = vm.createContext({ window, document, localStorage, URL, console: { error() {} } });
  return {
    element, handlers, state, storage,
    async start(products) {
      state.products = products;
      vm.runInContext(source, context);
      await new Promise(setImmediate);
    },
    async refresh() {
      handlers.interval();
      await new Promise(setImmediate);
    }
  };
}

function product(id, name) {
  return { id, name, category: "Robe", price: 20, sizes: ["M"], images: [], is_published: true };
}

test("actualise les articles et conserve le panier si un article disparaît", async () => {
  const shop = await setup({ cart: [["1||M", 1]] });
  await shop.start([product(1, "Robe initiale")]);
  assert.equal(shop.state.interval, 15000);
  assert.match(shop.element("#product-grid").innerHTML, /Robe initiale/);
  assert.match(shop.element("#cart-items").innerHTML, /Robe initiale/);

  shop.state.products = [product(2, "Robe ajoutée")];
  await shop.refresh();
  assert.match(shop.element("#product-grid").innerHTML, /Robe ajoutée/);
  assert.doesNotMatch(shop.element("#product-grid").innerHTML, /Robe initiale/);
  assert.match(shop.element("#cart-items").innerHTML, /Article indisponible/);
  assert.equal(shop.storage.get("tesettur-mode-cart"), '[["1||M",1]]');
});

test("diffère l’actualisation pendant une fiche ouverte puis reprend", async () => {
  const shop = await setup();
  await shop.start([product(1, "Robe initiale")]);
  shop.element("#product-detail").open = true;
  shop.state.products = [product(2, "Robe ajoutée")];
  await shop.refresh();
  assert.equal(shop.state.queries, 1);
  assert.match(shop.element("#product-grid").innerHTML, /Robe initiale/);
  shop.element("#product-detail").open = false;
  await shop.refresh();
  assert.match(shop.element("#product-grid").innerHTML, /Robe ajoutée/);
});

test("signale une erreur de mise à jour et reprend sans effacer le catalogue", async () => {
  const shop = await setup();
  await shop.start([product(1, "Robe initiale")]);
  shop.state.error = new Error("réseau");
  await shop.refresh();
  assert.match(shop.element("#product-grid").innerHTML, /Robe initiale/);
  assert.equal(shop.element("#catalog-update-status").hidden, false);
  shop.state.error = null;
  shop.state.products = [product(2, "Robe ajoutée")];
  await shop.refresh();
  assert.match(shop.element("#product-grid").innerHTML, /Robe ajoutée/);
  assert.equal(shop.element("#catalog-update-status").hidden, true);
});

test("récupère le panier après un échec du premier chargement", async () => {
  const shop = await setup({ cart: [["1||M", 1]] });
  shop.state.error = new Error("réseau");
  await shop.start([product(1, "Robe initiale")]);
  assert.match(shop.element("#empty-results").textContent, /indisponible/);
  shop.state.error = null;
  await shop.refresh();
  assert.match(shop.element("#cart-items").innerHTML, /Robe initiale/);
  assert.equal(shop.element("#drawer-count").textContent, "(1)");
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const window = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "inventory.js"), "utf8"), { window });
const inventory = window.StoreInventory;

test("les quantités sont affichées par taille sans inventer de stock manquant", () => {
  const sizes = inventory.sizesFor({ sizes: ["S", "M", "M"] });
  const rendered = inventory.renderFields(sizes, { quantities: { S: 1 } });
  assert.equal(sizes.join(","), "S,M");
  assert.match(rendered.html, /inventory-size-0[^]*value="1"/);
  assert.match(rendered.html, /inventory-size-1[^]*value=""/);
  assert.equal(inventory.sizesFor({ sizes: [] })[0], "Taille unique");
});

test("l’affichage échappe les tailles et signale les tailles retirées", () => {
  const rendered = inventory.renderFields(["<taille>"], { quantities: { ancienne: 2 } });
  assert.match(rendered.html, /&lt;taille&gt;/);
  assert.doesNotMatch(rendered.html, /<taille>/);
  assert.equal(rendered.removedSizes, true);
  assert.throws(() => inventory.renderFields(["M"], { quantities: { M: -1 } }), /quantités enregistrées sont invalides/);
});

test("l’enregistrement utilise une révision et signale les conflits", async () => {
  const calls = [];
  let result = { data: { quantities: { M: 2 }, revision: 3 }, error: null };
  const query = {
    update(value) { calls.push(["update", value]); return this; },
    eq(field, value) { calls.push(["eq", field, value]); return this; },
    select() { return this; },
    async maybeSingle() { return result; }
  };
  const client = { from: () => query };
  const saved = await inventory.save(client, 12, { M: 2 }, { revision: 2 });
  assert.equal(saved.revision, 3);
  assert.ok(calls.some((call) => call[0] === "eq" && call[1] === "revision" && call[2] === 2));
  result = { data: null, error: null };
  await assert.rejects(inventory.save(client, 12, { M: 2 }, { revision: 2 }), /stock a changé/);
});

test("un nouvel article peut enregistrer les quantités choisies sans valeur implicite", async () => {
  let inserted;
  const query = {
    insert(value) { inserted = value; return this; },
    select() { return this; },
    async maybeSingle() { return { data: { quantities: inserted.quantities, revision: 1 }, error: null }; }
  };
  await inventory.save({ from: () => query }, 7, {}, null);
  assert.equal(inserted.product_id, 7);
  assert.equal(Object.keys(inserted.quantities).length, 0);
});

test("décompte une unité dans la taille choisie sans toucher aux autres tailles", () => {
  const record = { quantities: { S: 2, M: 1 }, revision: 1 };
  const quantities = inventory.quantitiesAfterSale(["S", "M"], record, ["2", "1"], 1);
  assert.equal(quantities.S, 2);
  assert.equal(quantities.M, 0);
  assert.equal(record.quantities.M, 1);
});

test("refuse un décompte sans stock ou avec des modifications non enregistrées", () => {
  const sizes = ["S", "M"];
  const record = { quantities: { S: 0 }, revision: 1 };
  assert.throws(() => inventory.quantitiesAfterSale(sizes, record, ["0", ""], 0), /vide ou non renseigné/);
  assert.throws(() => inventory.quantitiesAfterSale(sizes, record, ["0", ""], 1), /vide ou non renseigné/);
  assert.throws(() => inventory.quantitiesAfterSale(sizes, record, ["1", ""], 0), /modifications/);
  assert.throws(() => inventory.quantitiesAfterSale(sizes, null, ["", ""], 0), /Enregistrez/);
  assert.throws(() => inventory.quantitiesAfterSale(sizes, { quantities: { S: 1, ancienne: 2 } }, ["1", ""], 0), /modifications/);
});

function setupManualSale() {
  const elements = new Map();
  function element(selector) {
    if (!elements.has(selector)) {
      elements.set(selector, {
        disabled: false, textContent: "", handlers: {},
        addEventListener(name, callback) { this.handlers[name] = callback; },
        querySelector() { return element(`${selector} button`); }
      });
    }
    return elements.get(selector);
  }
  const input = { value: "2", disabled: false };
  const button = { dataset: { sellIndex: "0" }, disabled: false, closest() { return this; } };
  const fields = element("#inventory-fields");
  fields.querySelectorAll = (selector) => selector === "[data-stock-index]" ? [input] : [input, button];
  const calls = [];
  let resolveSave;
  const query = {
    update(value) { calls.push(["update", value]); return this; },
    eq(field, value) { calls.push([field, value]); return this; },
    select() { return this; },
    maybeSingle() { return new Promise((resolve) => { resolveSave = resolve; }); }
  };
  const window = { StoreInventory: inventory, confirm: () => true };
  const context = vm.createContext({ window, document: { querySelector: element }, mockClient: { from: () => query } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "admin.js"), "utf8"), context);
  vm.runInContext("client = mockClient; selectedInventory = { productId: 7, sizes: ['M'], record: { quantities: { M: 2 }, revision: 3 } };", context);
  return {
    element, input, button, calls,
    click: () => fields.handlers.click({ target: button }),
    finish: (result) => resolveSave(result)
  };
}

test("le bouton décompte une fois et bloque un second clic pendant l’enregistrement", async () => {
  const app = setupManualSale();
  const pending = app.click();
  await app.click();
  assert.equal(app.calls.filter(([name]) => name === "update").length, 1);
  assert.equal(app.calls[0][1].quantities.M, 1);
  assert.ok(app.calls.some(([name, value]) => name === "revision" && value === 3));
  assert.equal(app.button.disabled, true);
  app.finish({ data: { quantities: { M: 1 }, revision: 4 }, error: null });
  await pending;
  assert.equal(app.input.value, "1");
  assert.equal(app.button.disabled, false);
  assert.match(app.element("#inventory-message").textContent, /diminué de 1/);
});

test("un décompte incertain bloque les nouvelles actions jusqu’à la relecture", async () => {
  const app = setupManualSale();
  const pending = app.click();
  app.finish({ data: null, error: new Error("connexion interrompue") });
  await pending;
  assert.equal(app.button.disabled, true);
  assert.equal(app.element("#save-inventory").disabled, true);
  assert.match(app.element("#inventory-message").textContent, /Sélectionnez à nouveau/);
  await app.click();
  assert.equal(app.calls.filter(([name]) => name === "update").length, 1);
});

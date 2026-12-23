import test from "node:test";
import assert from "node:assert/strict";
import { calculateCheckout } from "../supabase/functions/_shared/checkout-pricing.mjs";

function input() {
  return {
    cart: [{ productId: 1, size: "M", quantity: 2 }],
    products: [{ id: 1, name: "Robe", price: "19.95", sizes: ["S", "M"], is_published: true }],
    inventory: [{ product_id: 1, quantities: { M: 3 } }],
    standardShippingCents: 500
  };
}

test("calcule le total en centimes avec les prix du catalogue et non ceux du panier", () => {
  const data = input();
  data.cart[0].price = 0.01;
  const quote = calculateCheckout(data);
  assert.equal(quote.items[0].unitAmountCents, 1995);
  assert.equal(quote.subtotalCents, 3990);
  assert.equal(quote.shippingCents, 500);
  assert.equal(quote.totalCents, 4490);
  assert.equal(quote.currency, "eur");
});

test("accepte une taille unique uniquement lorsqu’aucune taille n’est définie", () => {
  const data = input();
  data.products[0].sizes = [];
  data.cart[0].size = "Taille unique";
  data.inventory[0].quantities = { "Taille unique": 3 };
  assert.equal(calculateCheckout(data).items[0].size, "Taille unique");
  data.cart[0].size = "M";
  assert.throws(() => calculateCheckout(data), /taille/);
});

test("offre la livraison dès 40 € d’articles, sans inclure les frais dans le seuil", () => {
  const data = input();
  data.cart[0].quantity = 1;
  data.products[0].price = "39.99";
  assert.equal(calculateCheckout(data).shippingCents, 500);
  data.products[0].price = "40.00";
  assert.equal(calculateCheckout(data).shippingCents, 0);
  data.products[0].price = "40.01";
  assert.equal(calculateCheckout(data).totalCents, 4001);
  data.standardShippingCents = undefined;
  assert.throws(() => calculateCheckout(data), /livraison ne sont pas configurés/);
});

test("refuse les stocks non renseignés ou insuffisants et les frais non configurés", () => {
  const data = input();
  data.inventory = [];
  assert.throws(() => calculateCheckout(data), /stock.*pas renseigné/);
  data.inventory = [{ product_id: 1, quantities: { M: 1 } }];
  assert.throws(() => calculateCheckout(data), /stock disponible est insuffisant/);
  data.inventory[0].quantities.M = 2;
  data.standardShippingCents = undefined;
  assert.throws(() => calculateCheckout(data), /livraison ne sont pas configurés/);
});

test("refuse les articles masqués, les variantes inconnues et les lignes dupliquées", () => {
  const data = input();
  data.products[0].is_published = false;
  assert.throws(() => calculateCheckout(data), /plus disponible/);
  data.products[0].is_published = true;
  data.cart[0].size = "XL";
  assert.throws(() => calculateCheckout(data), /taille/);
  data.cart[0].size = "M";
  data.cart.push({ ...data.cart[0] });
  assert.throws(() => calculateCheckout(data), /ligne en double/);
});

test("refuse les quantités, couleurs et prix non pris en charge", () => {
  const data = input();
  data.cart[0].quantity = 1.5;
  assert.throws(() => calculateCheckout(data), /panier est invalide/);
  data.cart[0].quantity = 1;
  data.cart[0].color = "rouge";
  assert.throws(() => calculateCheckout(data), /panier est invalide/);
  data.cart[0].color = "";
  data.products[0].price = "1.999";
  assert.throws(() => calculateCheckout(data), /Prix du catalogue invalide/);
});

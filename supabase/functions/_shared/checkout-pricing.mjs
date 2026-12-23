function amountInCents(value) {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new Error("Prix du catalogue invalide.");
  }
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match) throw new Error("Prix du catalogue invalide.");
  const cents = BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Prix du catalogue trop élevé.");
  return Number(cents);
}

function validId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

export function calculateCheckout({ cart, products, inventory, standardShippingCents }) {
  if (!Array.isArray(cart) || cart.length === 0 || cart.length > 50) {
    throw new Error("Le panier doit contenir entre 1 et 50 lignes.");
  }
  if (!Array.isArray(products) || !Array.isArray(inventory)) {
    throw new Error("Le catalogue ou les stocks sont indisponibles.");
  }
  if (!Number.isSafeInteger(standardShippingCents) || standardShippingCents < 0) {
    throw new Error("Les frais de livraison ne sont pas configurés.");
  }

  const seen = new Map();
  const items = [];
  let subtotalCents = 0;
  for (const line of cart) {
    if (!line || !validId(line.productId) || typeof line.size !== "string" ||
        !line.size || line.size.length > 100 || !Number.isSafeInteger(line.quantity) ||
        line.quantity < 1 || line.quantity > 100 ||
        (line.color !== undefined && line.color !== "")) {
      throw new Error("Un article du panier est invalide.");
    }

    if (!seen.has(line.productId)) seen.set(line.productId, new Set());
    const sizesSeen = seen.get(line.productId);
    if (sizesSeen.has(line.size)) throw new Error("Le panier contient une ligne en double.");
    sizesSeen.add(line.size);

    const matches = products.filter((product) => product?.id === line.productId);
    if (matches.length !== 1 || matches[0].is_published !== true) {
      throw new Error("Un article du panier n’est plus disponible.");
    }
    const product = matches[0];
    if (typeof product.name !== "string" || !product.name.trim() || !Array.isArray(product.sizes)) {
      throw new Error("Un article du catalogue est invalide.");
    }
    const sizes = product.sizes.length ? product.sizes : ["Taille unique"];
    if (!sizes.includes(line.size)) throw new Error("Une taille du panier n’est plus disponible.");

    const stockMatches = inventory.filter((entry) => entry?.product_id === line.productId);
    const quantities = stockMatches[0]?.quantities;
    if (stockMatches.length !== 1 || !quantities || typeof quantities !== "object" ||
        Array.isArray(quantities) || !Object.hasOwn(quantities, line.size) ||
        !Number.isSafeInteger(quantities[line.size]) || quantities[line.size] < 0) {
      throw new Error("Le stock d’un article n’est pas renseigné.");
    }
    if (line.quantity > quantities[line.size]) throw new Error("Le stock disponible est insuffisant.");

    const unitAmountCents = amountInCents(product.price);
    const lineTotalCents = unitAmountCents * line.quantity;
    if (!Number.isSafeInteger(lineTotalCents) || !Number.isSafeInteger(subtotalCents + lineTotalCents)) {
      throw new Error("Le montant du panier est trop élevé.");
    }
    subtotalCents += lineTotalCents;
    items.push({
      productId: product.id,
      name: product.name,
      size: line.size,
      quantity: line.quantity,
      unitAmountCents
    });
  }

  const shippingCents = subtotalCents >= 4000 ? 0 : standardShippingCents;
  const totalCents = subtotalCents + shippingCents;
  if (!Number.isSafeInteger(totalCents)) throw new Error("Le montant total est trop élevé.");
  return { currency: "eur", items, subtotalCents, shippingCents, totalCents };
}

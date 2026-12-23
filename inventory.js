window.StoreInventory = (() => {
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  }

  function sizesFor(product) {
    if (!Array.isArray(product.sizes) ||
        product.sizes.some((size) => typeof size !== "string" || !size)) {
      throw new Error("Les tailles de cet article sont invalides.");
    }
    return [...new Set(product.sizes.length ? product.sizes : ["Taille unique"])];
  }

  function renderFields(sizes, record) {
    const quantities = record ? record.quantities : {};
    if (!quantities || typeof quantities !== "object" || Array.isArray(quantities) ||
        Object.values(quantities).some((value) => !Number.isSafeInteger(value) || value < 0 || value > 1000000)) {
      throw new Error("Les quantités enregistrées sont invalides.");
    }
    const removedSizes = Object.keys(quantities).some((size) => !sizes.includes(size));
    const html = sizes.map((size, index) => {
      const value = Object.hasOwn(quantities, size) ? quantities[size] : "";
      return `<label for="inventory-size-${index}">${escapeHtml(size)}</label>
        <input id="inventory-size-${index}" data-stock-index="${index}" type="number" inputmode="numeric" min="0" max="1000000" step="1" value="${value}">
        <button class="button button-light inventory-sale" type="button" data-sell-index="${index}" aria-label="Décompter une vente, taille ${escapeHtml(size)}">Décompter une vente</button>`;
    }).join("");
    return { html, removedSizes };
  }

  function quantitiesAfterSale(sizes, record, values, index) {
    if (!record || !record.quantities || values.length !== sizes.length ||
        !Number.isInteger(index) || index < 0 || index >= sizes.length) {
      throw new Error("Enregistrez d’abord le stock de cet article.");
    }
    if (Object.keys(record.quantities).some((size) => !sizes.includes(size)) ||
        sizes.some((size, i) => values[i].trim() !==
          (Object.hasOwn(record.quantities, size) ? String(record.quantities[size]) : ""))) {
      throw new Error("Enregistrez d’abord les modifications du stock.");
    }
    const size = sizes[index];
    const quantity = Object.hasOwn(record.quantities, size) ? record.quantities[size] : undefined;
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw new Error("Le stock de cette taille est vide ou non renseigné.");
    }
    const quantities = Object.assign(Object.create(null), record.quantities);
    quantities[size] = quantity - 1;
    return quantities;
  }

  async function load(client, productId) {
    const { data, error } = await client.from("product_inventory")
      .select("quantities,revision").eq("product_id", productId).maybeSingle();
    if (error) throw error;
    return data;
  }

  async function save(client, productId, quantities, record) {
    const query = record
      ? client.from("product_inventory").update({ quantities }).eq("product_id", productId).eq("revision", record.revision)
      : client.from("product_inventory").insert({ product_id: productId, quantities });
    const { data, error } = await query.select("quantities,revision").maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Le stock a changé. Sélectionnez à nouveau l’article avant de réessayer.");
    return data;
  }

  return { sizesFor, renderFields, quantitiesAfterSale, load, save };
})();

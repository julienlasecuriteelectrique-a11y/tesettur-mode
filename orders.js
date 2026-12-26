window.StoreOrders = (() => {
  const pageSize = 20;
  const statuses = {
    to_prepare: "À préparer",
    preparing: "En préparation",
    shipped: "Expédiée"
  };
  const fields = "id,customer_id,customer_email,recipient_name,phone,delivery_address,delivery_method,pickup_carrier,pickup_location_id,subtotal,shipping_total,total,paid_at,status,tracking_carrier,tracking_number,created_at,updated_at,order_items(product_name,size,color,quantity,unit_price)";

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[character]);
  }

  function money(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) throw new Error("Un montant de commande est invalide.");
    return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(amount);
  }

  function summary(order) {
    if (!Object.hasOwn(statuses, order.status)) throw new Error("Un statut de commande est inconnu.");
    if (!Array.isArray(order.order_items)) throw new Error("Les articles d’une commande sont indisponibles.");
    const date = new Date(order.created_at);
    if (Number.isNaN(date.getTime())) throw new Error("Une date de commande est invalide.");
    const items = order.order_items.map((item) => {
      const variants = [item.size, item.color].filter(Boolean).join(" · ");
      return `<li>${escapeHtml(item.product_name)}${variants ? ` (${escapeHtml(variants)})` : ""} · ${escapeHtml(item.quantity)} × ${escapeHtml(money(item.unit_price))}</li>`;
    }).join("");
    return `
      <h3>Commande n° ${escapeHtml(order.id)}</h3>
      <p>${escapeHtml(new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(date))} · ${escapeHtml(statuses[order.status])}</p>
      ${items ? `<ul>${items}</ul>` : "<p>Aucun article enregistré pour cette commande.</p>"}
      <p>Sous-total : ${escapeHtml(money(order.subtotal))} · Livraison : ${escapeHtml(money(order.shipping_total))}</p>
      <p><strong>Total : ${escapeHtml(money(order.total))}</strong></p>
    `;
  }

  function renderCustomer(order) {
    const tracking = order.tracking_carrier || order.tracking_number
      ? `<p>Suivi : ${escapeHtml([order.tracking_carrier, order.tracking_number].filter(Boolean).join(" · "))}</p>`
      : "";
    return `<article class="order-card">${summary(order)}${tracking}</article>`;
  }

  function renderAdmin(order) {
    const options = Object.entries(statuses).map(([value, label]) =>
      `<option value="${value}"${value === order.status ? " selected" : ""}>${escapeHtml(label)}</option>`
    ).join("");
    if (!["home", "pickup"].includes(order.delivery_method)) throw new Error("Un mode de livraison est inconnu.");
    if (order.delivery_method === "pickup" && (!order.pickup_carrier || !order.pickup_location_id)) {
      throw new Error("Les informations du point relais sont indisponibles.");
    }
    const delivery = order.delivery_method === "pickup"
      ? `Point relais · ${escapeHtml(order.pickup_carrier)} · ${escapeHtml(order.pickup_location_id)}`
      : "À domicile";
    return `<article class="order-card">
      ${summary(order)}
      <p><strong>Livraison :</strong> ${escapeHtml(order.recipient_name)} · ${escapeHtml(order.customer_email)} · ${escapeHtml(order.phone)}</p>
      <p>${delivery}</p>
      <p>${escapeHtml(order.delivery_address)}</p>
      <form data-order-id="${escapeHtml(order.id)}">
        <label>Statut<select name="status">${options}</select></label>
        <label>Transporteur<input name="tracking_carrier" maxlength="100" value="${escapeHtml(order.tracking_carrier)}"></label>
        <label>Numéro de suivi<input name="tracking_number" maxlength="100" value="${escapeHtml(order.tracking_number)}"></label>
        <button class="button button-dark" type="submit">Enregistrer le suivi</button>
      </form>
    </article>`;
  }

  async function fetchPage(client, { customerId = null, beforeId = null } = {}) {
    let query = client.from("orders").select(fields);
    if (customerId !== null) query = query.eq("customer_id", customerId);
    if (beforeId !== null) query = query.lt("id", beforeId);
    const { data, error } = await query.order("id", { ascending: false }).limit(pageSize + 1);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error("La liste des commandes est indisponible.");
    return { orders: data.slice(0, pageSize), hasMore: data.length > pageSize };
  }

  async function updateFulfillment(client, order, values) {
    if (!Object.hasOwn(statuses, values.status)) throw new Error("Statut de commande invalide.");
    const { data, error } = await client.from("orders").update({
      status: values.status,
      tracking_carrier: values.tracking_carrier.trim(),
      tracking_number: values.tracking_number.trim()
    }).eq("id", order.id).eq("updated_at", order.updated_at).select("id").maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Cette commande a changé. Rechargez la liste avant de réessayer.");
  }

  return { fetchPage, renderCustomer, renderAdmin, updateFulfillment };
})();

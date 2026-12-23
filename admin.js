const config = window.STORE_SUPABASE_CONFIG;
const loginPanel = document.querySelector("#login-panel");
const managerPanel = document.querySelector("#manager-panel");
const loginForm = document.querySelector("#login-form");
const loginMessage = document.querySelector("#login-message");
const managerMessage = document.querySelector("#manager-message");
const productForm = document.querySelector("#product-form");
const productList = document.querySelector("#managed-products");
const currentImages = document.querySelector("#current-images");
const saveButton = document.querySelector("#save-product");
const deleteButton = document.querySelector("#delete-product");
const adminOrders = document.querySelector("#admin-orders");
const adminOrdersMessage = document.querySelector("#admin-orders-message");
const moreAdminOrders = document.querySelector("#more-admin-orders");
const refreshAdminOrders = document.querySelector("#refresh-admin-orders");
const inventoryForm = document.querySelector("#inventory-form");
const inventoryMessage = document.querySelector("#inventory-message");
const inventoryFields = document.querySelector("#inventory-fields");
const saveInventory = document.querySelector("#save-inventory");
let client;
let products = [];
let orders = [];
let ordersRevision = 0;
let ordersLoading = false;
let ordersSaving = false;
let signedInUserId = null;
let authRevision = 0;
let inventoryRevision = 0;
let selectedInventory = null;

function setMessage(element, message) {
  element.textContent = message;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function setSignedIn(user) {
  signedInUserId = user.id;
  loginPanel.hidden = true;
  managerPanel.hidden = false;
  document.querySelector("#signed-in-user").textContent = `Connecté : ${user.email}`;
  resetInventory();
}

function resetInventory() {
  inventoryRevision += 1;
  selectedInventory = null;
  inventoryForm.hidden = true;
  inventoryFields.replaceChildren();
  document.querySelector("#inventory-product-name").textContent = "";
  saveInventory.disabled = false;
  inventoryMessage.textContent = config?.inventoryEnabled
    ? "Sélectionnez un article pour renseigner son stock."
    : "La gestion du stock est en préparation.";
}

function setInventoryBusy(busy) {
  saveInventory.disabled = busy;
  inventoryFields.querySelectorAll("input, button").forEach((element) => { element.disabled = busy; });
}

async function openInventory(product) {
  resetInventory();
  if (!config?.inventoryEnabled) return;
  const revision = inventoryRevision;
  inventoryMessage.textContent = "Chargement du stock…";
  try {
    const sizes = window.StoreInventory.sizesFor(product);
    const record = await window.StoreInventory.load(client, product.id);
    if (revision !== inventoryRevision) return;
    const rendered = window.StoreInventory.renderFields(sizes, record);
    selectedInventory = { productId: product.id, sizes, record };
    document.querySelector("#inventory-product-name").textContent = product.name;
    inventoryFields.innerHTML = rendered.html;
    inventoryForm.hidden = false;
    inventoryMessage.textContent = rendered.removedSizes
      ? "Certaines tailles ont été retirées ; leur stock sera supprimé à l’enregistrement."
      : "";
  } catch (error) {
    if (revision === inventoryRevision) inventoryMessage.textContent = `Impossible de charger le stock : ${error.message}`;
  }
}

function resetForm() {
  productForm.reset();
  document.querySelector("#product-id").value = "";
  document.querySelector("#form-title").textContent = "Ajouter un article";
  document.querySelector("#product-published").checked = true;
  currentImages.replaceChildren();
  deleteButton.hidden = true;
  setMessage(managerMessage, "");
  resetInventory();
}

function renderProducts() {
  productList.innerHTML = products.map((product) => {
    const image = product.images?.[0] ?? "";
    return `<article class="managed-product">
      ${image ? `<img src="${escapeHtml(image)}" alt="">` : "<span></span>"}
      <div><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.category)} · ${Number(product.price).toFixed(2)} € · ${product.is_published ? "En ligne" : "Masqué"}</small></div>
      <button type="button" data-edit-product="${product.id}">Modifier</button>
    </article>`;
  }).join("");
}

function editProduct(product) {
  document.querySelector("#product-id").value = product.id;
  document.querySelector("#product-name").value = product.name;
  document.querySelector("#product-category").value = product.category;
  document.querySelector("#product-price").value = product.price;
  document.querySelector("#product-sizes").value = (product.sizes ?? []).join(", ");
  document.querySelector("#product-description").value = product.description ?? "";
  document.querySelector("#product-published").checked = product.is_published;
  document.querySelector("#product-images").value = "";
  document.querySelector("#replace-images").checked = false;
  document.querySelector("#form-title").textContent = "Modifier un article";
  deleteButton.hidden = false;
  currentImages.innerHTML = (product.images ?? []).map((image) =>
    `<img src="${escapeHtml(image)}" alt="Photo actuelle de ${escapeHtml(product.name)}">`
  ).join("");
  setMessage(managerMessage, "");
  document.querySelector("#product-name").focus();
  void openInventory(product);
}

async function loadProducts() {
  const { data, error } = await client.from("products")
    .select("id,name,category,price,sizes,images,description,is_published")
    .order("id", { ascending: false });
  if (error) throw error;
  products = data ?? [];
  renderProducts();
}

async function loadAdminOrders(append = false) {
  if (!config?.ordersEnabled || ordersLoading || ordersSaving) return false;
  const revision = ordersRevision;
  ordersLoading = true;
  moreAdminOrders.disabled = true;
  refreshAdminOrders.disabled = true;
  adminOrdersMessage.textContent = "Chargement des commandes…";
  try {
    const page = await window.StoreOrders.fetchPage(client, {
      beforeId: append && orders.length ? orders[orders.length - 1].id : null
    });
    if (revision !== ordersRevision) return false;
    const html = page.orders.map(window.StoreOrders.renderAdmin).join("");
    if (append) {
      orders.push(...page.orders);
      adminOrders.insertAdjacentHTML("beforeend", html);
    } else {
      orders = page.orders;
      adminOrders.innerHTML = html;
    }
    moreAdminOrders.hidden = !page.hasMore;
    adminOrdersMessage.textContent = !orders.length ? "Aucune commande enregistrée." : "";
    return true;
  } catch (error) {
    if (revision === ordersRevision) adminOrdersMessage.textContent = `Impossible de charger les commandes : ${error.message}`;
    return false;
  } finally {
    if (revision === ordersRevision) {
      ordersLoading = false;
      moreAdminOrders.disabled = false;
      refreshAdminOrders.disabled = false;
    }
  }
}

function startAdminOrders() {
  if (!config?.ordersEnabled) return;
  refreshAdminOrders.hidden = false;
  void loadAdminOrders();
}

function clearAdminOrders() {
  ordersRevision += 1;
  orders = [];
  ordersLoading = false;
  ordersSaving = false;
  adminOrders.replaceChildren();
  moreAdminOrders.hidden = true;
  refreshAdminOrders.hidden = true;
  adminOrdersMessage.textContent = config?.ordersEnabled ? "" : "La gestion des commandes est en préparation.";
}

async function verifySession() {
  const revision = authRevision;
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  if (!data.session || revision !== authRevision) return;

  const { data: isAdmin, error: accessError } = await client.rpc("is_store_admin");
  if (accessError) throw accessError;
  if (revision !== authRevision) return;
  if (!isAdmin) {
    await client.auth.signOut();
    setMessage(loginMessage, "Ce compte n’a pas l’autorisation d’administrer la boutique.");
    return;
  }

  setSignedIn(data.session.user);
  startAdminOrders();
  await loadProducts();
}

if (!window.supabase?.createClient || !config?.url || !config?.publishableKey) {
  setMessage(loginMessage, "La connexion Supabase n’est pas configurée. Demandez à la personne qui gère le site de terminer l’installation.");
  loginForm.querySelector("button").disabled = true;
} else {
  client = window.supabase.createClient(config.url, config.publishableKey);
  client.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT" || (
      event === "SIGNED_IN" && signedInUserId && session?.user?.id !== signedInUserId
    )) {
      authRevision += 1;
      signedInUserId = null;
      clearAdminOrders();
      products = [];
      productList.replaceChildren();
      resetForm();
      managerPanel.hidden = true;
      loginPanel.hidden = false;
      setMessage(loginMessage, "La session a changé. Veuillez vous reconnecter.");
    }
  });
  verifySession().catch((error) => {
    const message = `Connexion impossible : ${error.message}`;
    setMessage(managerPanel.hidden ? loginMessage : managerMessage, message);
  });
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!client) return;
  const button = loginForm.querySelector("button");
  button.disabled = true;
  setMessage(loginMessage, "");
  try {
    const { data, error } = await client.auth.signInWithPassword({
      email: document.querySelector("#login-email").value.trim(),
      password: document.querySelector("#login-password").value
    });
    if (error) throw error;
    const revision = authRevision;
    const { data: isAdmin, error: accessError } = await client.rpc("is_store_admin");
    if (accessError) throw accessError;
    if (revision !== authRevision) throw new Error("La session a changé. Veuillez vous reconnecter.");
    if (!isAdmin) {
      await client.auth.signOut();
      throw new Error("Ce compte n’a pas l’autorisation d’administrer la boutique.");
    }
    setSignedIn(data.user);
    startAdminOrders();
    await loadProducts();
    resetForm();
  } catch (error) {
    const message = `Connexion impossible : ${error.message}`;
    setMessage(managerPanel.hidden ? loginMessage : managerMessage, message);
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#sign-out").addEventListener("click", async () => {
  const { error } = await client.auth.signOut();
  if (error) {
    setMessage(managerMessage, `Déconnexion impossible : ${error.message}`);
    return;
  }
  managerPanel.hidden = true;
  loginPanel.hidden = false;
  signedInUserId = null;
  clearAdminOrders();
  resetForm();
});

refreshAdminOrders.addEventListener("click", () => loadAdminOrders());
moreAdminOrders.addEventListener("click", () => loadAdminOrders(true));
inventoryForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!selectedInventory || saveInventory.disabled) return;
  const revision = inventoryRevision;
  const inventory = selectedInventory;
  const inputs = inventoryFields.querySelectorAll("[data-stock-index]");
  const quantities = Object.create(null);
  if (inputs.length !== inventory.sizes.length) {
    inventoryMessage.textContent = "Les tailles affichées sont invalides. Sélectionnez à nouveau l’article.";
    return;
  }
  for (let index = 0; index < inventory.sizes.length; index += 1) {
    const value = inputs[index].value.trim();
    if (!value) continue;
    if (!/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > 1000000) {
      inventoryMessage.textContent = "Indiquez un nombre entier entre 0 et 1 000 000, ou laissez la case vide.";
      return;
    }
    quantities[inventory.sizes[index]] = Number(value);
  }
  setInventoryBusy(true);
  inventoryMessage.textContent = "Enregistrement du stock…";
  try {
    const record = await window.StoreInventory.save(client, inventory.productId, quantities, inventory.record);
    if (revision !== inventoryRevision) return;
    inventory.record = record;
    inventoryMessage.textContent = "Stock enregistré.";
  } catch (error) {
    if (revision === inventoryRevision) inventoryMessage.textContent = `Enregistrement non confirmé : ${error.message}`;
  } finally {
    if (revision === inventoryRevision) setInventoryBusy(false);
  }
});

inventoryFields.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-sell-index]");
  if (!button || !selectedInventory || saveInventory.disabled) return;
  const inventory = selectedInventory;
  const revision = inventoryRevision;
  const index = Number(button.dataset.sellIndex);
  const inputs = [...inventoryFields.querySelectorAll("[data-stock-index]")];
  let quantities;
  try {
    quantities = window.StoreInventory.quantitiesAfterSale(
      inventory.sizes, inventory.record, inputs.map((input) => input.value), index
    );
  } catch (error) {
    inventoryMessage.textContent = error.message;
    return;
  }
  if (!window.confirm(`Décompter une vente en taille ${inventory.sizes[index]} ?`)) return;
  setInventoryBusy(true);
  inventoryMessage.textContent = "Décompte en cours…";
  let confirmed = false;
  try {
    const record = await window.StoreInventory.save(client, inventory.productId, quantities, inventory.record);
    if (revision !== inventoryRevision) return;
    inventory.record = record;
    inputs[index].value = String(record.quantities[inventory.sizes[index]]);
    inventoryMessage.textContent = "Vente décomptée : le stock a diminué de 1.";
    confirmed = true;
  } catch (error) {
    if (revision === inventoryRevision) {
      inventoryMessage.textContent = `Décompte non confirmé : ${error.message} Sélectionnez à nouveau l’article avant de réessayer.`;
    }
  } finally {
    if (revision === inventoryRevision && confirmed) setInventoryBusy(false);
  }
});

adminOrders.addEventListener("submit", async (event) => {
  const form = event.target.closest("form[data-order-id]");
  if (!form) return;
  event.preventDefault();
  if (ordersLoading || ordersSaving) {
    adminOrdersMessage.textContent = "Une opération sur les commandes est déjà en cours.";
    return;
  }
  const order = orders.find((item) => String(item.id) === form.dataset.orderId);
  if (!order) {
    adminOrdersMessage.textContent = "Commande introuvable. Actualisez la liste.";
    return;
  }
  const revision = ordersRevision;
  const button = form.querySelector("button");
  ordersSaving = true;
  button.disabled = true;
  adminOrdersMessage.textContent = "Enregistrement du suivi…";
  let saved = false;
  try {
    await window.StoreOrders.updateFulfillment(client, order, {
      status: form.elements.status.value,
      tracking_carrier: form.elements.tracking_carrier.value,
      tracking_number: form.elements.tracking_number.value
    });
    saved = true;
  } catch (error) {
    if (revision === ordersRevision) adminOrdersMessage.textContent = `Enregistrement non confirmé : ${error.message}`;
  } finally {
    if (revision === ordersRevision) {
      ordersSaving = false;
      button.disabled = false;
    }
  }
  if (saved && revision === ordersRevision) {
    const refreshed = await loadAdminOrders();
    if (revision === ordersRevision) {
      adminOrdersMessage.textContent = refreshed
        ? "Suivi enregistré."
        : `Suivi enregistré, mais la liste n’a pas pu être actualisée. ${adminOrdersMessage.textContent}`;
    }
  }
});

document.querySelector("#new-product").addEventListener("click", resetForm);
productList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-edit-product]");
  if (!button) return;
  const product = products.find((item) => String(item.id) === button.dataset.editProduct);
  if (product) editProduct(product);
});

productForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!client) return;
  saveButton.disabled = true;
  setMessage(managerMessage, "Enregistrement en cours…");
  let uploadedCount = 0;
  let saved = false;
  try {
    const id = document.querySelector("#product-id").value;
    const existingProduct = products.find((item) => String(item.id) === id);
    let images = existingProduct?.images ?? [];
    const files = [...document.querySelector("#product-images").files];
    const replaceImages = document.querySelector("#replace-images").checked;
    const sizes = document.querySelector("#product-sizes").value.split(",").map((size) => size.trim()).filter(Boolean);

    if (sizes.some((size) => size.includes("|"))) {
      throw new Error("Le caractère | ne peut pas être utilisé dans une taille.");
    }

    if (files.length > 5 || files.some((file) => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024)) {
      throw new Error("Choisissez au maximum 5 photos JPEG, PNG ou WebP de 5 Mo maximum chacune.");
    }
    if (files.length && !replaceImages && images.length + files.length > 5) {
      throw new Error("Un article peut avoir 5 photos maximum. Cochez « Remplacer les photos actuelles » ou retirez des fichiers.");
    }
    if (files.length) {
      const uploadFolder = crypto.randomUUID();
      const uploadedImages = [];
      for (const file of files) {
        const extension = file.type === "image/jpeg" ? "jpg" : file.type === "image/png" ? "png" : "webp";
        const path = `${uploadFolder}/${crypto.randomUUID()}.${extension}`;
        const { error } = await client.storage.from("product-images").upload(path, file, {
          cacheControl: "3600",
          contentType: file.type,
          upsert: false
        });
        if (error) throw error;
        uploadedCount += 1;
        uploadedImages.push(client.storage.from("product-images").getPublicUrl(path).data.publicUrl);
      }
      images = replaceImages ? uploadedImages : [...images, ...uploadedImages];
    }
    if (!id && images.length === 0) throw new Error("Ajoutez au moins une photo à l’article.");

    const payload = {
      name: document.querySelector("#product-name").value.trim(),
      category: document.querySelector("#product-category").value,
      price: Number(document.querySelector("#product-price").value),
      sizes,
      description: document.querySelector("#product-description").value.trim(),
      images,
      is_published: document.querySelector("#product-published").checked
    };
    const { error } = id
      ? await client.from("products").update(payload).eq("id", id).select("id").single()
      : await client.from("products").insert(payload).select("id").single();
    if (error) throw error;
    saved = true;
    await loadProducts();
    resetForm();
    setMessage(managerMessage, "Article enregistré.");
  } catch (error) {
    const message = saved
      ? `Article enregistré, mais la liste n’a pas pu être actualisée : ${error.message}. Rechargez la page.`
      : `Enregistrement non confirmé : ${error.message}. Vérifiez la liste avant de réessayer.${uploadedCount ? " Des photos ont pu rester dans le stockage." : ""}`;
    setMessage(managerMessage, message);
  } finally {
    saveButton.disabled = false;
  }
});

deleteButton.addEventListener("click", async () => {
  const id = document.querySelector("#product-id").value;
  if (!id || !window.confirm("Supprimer définitivement cet article du catalogue ?")) return;
  deleteButton.disabled = true;
  setMessage(managerMessage, "Suppression en cours…");
  let deleted = false;
  try {
    const { error } = await client.from("products").delete().eq("id", id).select("id").single();
    if (error) throw error;
    deleted = true;
    await loadProducts();
    resetForm();
    setMessage(managerMessage, "Article supprimé.");
  } catch (error) {
    const message = deleted
      ? `Article supprimé, mais la liste n’a pas pu être actualisée : ${error.message}. Rechargez la page.`
      : `Suppression non confirmée : ${error.message}. Vérifiez la liste avant de réessayer.`;
    setMessage(managerMessage, message);
  } finally {
    deleteButton.disabled = false;
  }
});

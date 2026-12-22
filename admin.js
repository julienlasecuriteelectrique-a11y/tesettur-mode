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
let client;
let products = [];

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
  loginPanel.hidden = true;
  managerPanel.hidden = false;
  document.querySelector("#signed-in-user").textContent = `Connecté : ${user.email}`;
}

function resetForm() {
  productForm.reset();
  document.querySelector("#product-id").value = "";
  document.querySelector("#form-title").textContent = "Ajouter un article";
  document.querySelector("#product-published").checked = true;
  currentImages.replaceChildren();
  deleteButton.hidden = true;
  setMessage(managerMessage, "");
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
}

async function loadProducts() {
  const { data, error } = await client.from("products")
    .select("id,name,category,price,sizes,images,description,is_published")
    .order("id", { ascending: false });
  if (error) throw error;
  products = data ?? [];
  renderProducts();
}

async function verifySession() {
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  if (!data.session) return;

  const { data: isAdmin, error: accessError } = await client.rpc("is_store_admin");
  if (accessError) throw accessError;
  if (!isAdmin) {
    await client.auth.signOut();
    setMessage(loginMessage, "Ce compte n’a pas l’autorisation d’administrer la boutique.");
    return;
  }

  setSignedIn(data.session.user);
  await loadProducts();
}

if (!window.supabase?.createClient || !config?.url || !config?.publishableKey) {
  setMessage(loginMessage, "La connexion Supabase n’est pas configurée. Demandez à la personne qui gère le site de terminer l’installation.");
  loginForm.querySelector("button").disabled = true;
} else {
  client = window.supabase.createClient(config.url, config.publishableKey);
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
    const { data: isAdmin, error: accessError } = await client.rpc("is_store_admin");
    if (accessError) throw accessError;
    if (!isAdmin) {
      await client.auth.signOut();
      throw new Error("Ce compte n’a pas l’autorisation d’administrer la boutique.");
    }
    setSignedIn(data.user);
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
  resetForm();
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

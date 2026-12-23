const config = window.STORE_SUPABASE_CONFIG;
const authPanel = document.querySelector("#auth-panel");
const recoveryPanel = document.querySelector("#recovery-panel");
const customerPanel = document.querySelector("#customer-panel");
const authForm = document.querySelector("#auth-form");
const profileForm = document.querySelector("#profile-form");
const recoveryForm = document.querySelector("#recovery-form");
const authMessage = document.querySelector("#auth-message");
const accountMessage = document.querySelector("#account-message");
const recoveryMessage = document.querySelector("#recovery-message");
const emailInput = document.querySelector("#auth-email");
const passwordInput = document.querySelector("#auth-password");
const saveProfileButton = document.querySelector("#save-profile");
const customerOrders = document.querySelector("#customer-orders");
const customerOrdersMessage = document.querySelector("#customer-orders-message");
const moreCustomerOrders = document.querySelector("#more-customer-orders");
const refreshCustomerOrders = document.querySelector("#refresh-customer-orders");
const customerAccountsEnabled = config?.customerAccountsEnabled === true;
document.querySelector("#customer-accounts-pending").hidden = customerAccountsEnabled;
const profileFields = {
  first_name: "#first-name",
  last_name: "#last-name",
  phone: "#phone",
  address: "#address",
  address_complement: "#address-complement",
  postal_code: "#postal-code",
  city: "#city",
  country: "#country"
};
let client;
let currentUser = null;
let recoveringPassword = false;
let sessionRevision = 0;
let sessionUserId = null;
let customerOrdersBefore = null;
let customerOrdersLoading = false;

function showPanel(panel) {
  authPanel.hidden = panel !== authPanel;
  recoveryPanel.hidden = panel !== recoveryPanel;
  customerPanel.hidden = panel !== customerPanel;
}

function setAuthBusy(busy) {
  document.querySelector("#login-button").disabled = busy;
  document.querySelector("#signup-button").disabled = busy || !customerAccountsEnabled;
  document.querySelector("#forgot-password").disabled = busy;
}

function clearCustomer() {
  sessionRevision += 1;
  currentUser = null;
  profileForm.reset();
  document.querySelector("#account-email").textContent = "";
  accountMessage.textContent = "";
  saveProfileButton.disabled = true;
  customerOrders.replaceChildren();
  customerOrdersBefore = null;
  customerOrdersLoading = false;
  moreCustomerOrders.hidden = true;
  refreshCustomerOrders.hidden = true;
  customerOrdersMessage.textContent = config?.ordersEnabled
    ? ""
    : "Les commandes en ligne ne sont pas encore disponibles. Vous retrouverez leur suivi ici après la mise en service.";
}

function accountUrl() {
  return new URL("account.html", window.location.href).href;
}

async function loadCustomerOrders(append = false) {
  if (!config?.ordersEnabled || !currentUser || customerOrdersLoading) return;
  const revision = sessionRevision;
  const userId = currentUser.id;
  customerOrdersLoading = true;
  moreCustomerOrders.disabled = true;
  refreshCustomerOrders.disabled = true;
  customerOrdersMessage.textContent = "Chargement des commandes…";
  try {
    const page = await window.StoreOrders.fetchPage(client, {
      customerId: userId,
      beforeId: append ? customerOrdersBefore : null
    });
    if (revision !== sessionRevision || currentUser?.id !== userId) return;
    const html = page.orders.map(window.StoreOrders.renderCustomer).join("");
    if (append) customerOrders.insertAdjacentHTML("beforeend", html);
    else customerOrders.innerHTML = html;
    if (page.orders.length) customerOrdersBefore = page.orders[page.orders.length - 1].id;
    moreCustomerOrders.hidden = !page.hasMore;
    customerOrdersMessage.textContent = !append && !page.orders.length ? "Aucune commande enregistrée." : "";
  } catch (error) {
    if (revision === sessionRevision) customerOrdersMessage.textContent = `Impossible de charger les commandes : ${error.message}`;
  } finally {
    if (revision === sessionRevision) {
      customerOrdersLoading = false;
      moreCustomerOrders.disabled = false;
      refreshCustomerOrders.disabled = false;
    }
  }
}

async function openAccount() {
  const revision = sessionRevision;
  const { data: userData, error: userError } = await client.auth.getUser();
  if (userError) throw userError;
  if (revision !== sessionRevision) return;
  if (!userData.user) throw new Error("Session expirée. Veuillez vous reconnecter.");
  if (userData.user.is_anonymous) {
    clearCustomer();
    showPanel(authPanel);
    authMessage.textContent = "Vous naviguez en invité. Connectez-vous ou créez un compte pour accéder à votre profil.";
    return;
  }

  const { data: isAdmin, error: accessError } = await client.rpc("is_store_admin");
  if (accessError) throw accessError;
  if (revision !== sessionRevision || recoveringPassword) return;
  if (isAdmin) {
    window.location.replace("admin.html");
    return;
  }

  if (!customerAccountsEnabled) {
    throw new Error("Les comptes clients ne sont pas encore ouverts.");
  }

  currentUser = userData.user;
  const userId = currentUser.id;
  document.querySelector("#account-email").textContent = currentUser.email;
  accountMessage.textContent = "Chargement de vos informations…";
  saveProfileButton.disabled = true;
  showPanel(customerPanel);
  refreshCustomerOrders.hidden = !config?.ordersEnabled;
  void loadCustomerOrders();

  const { data: profile, error: profileError } = await client.from("customer_profiles")
    .select("first_name,last_name,phone,address,address_complement,postal_code,city,country")
    .eq("user_id", userId)
    .maybeSingle();
  if (profileError) throw profileError;
  if (revision !== sessionRevision || currentUser?.id !== userId) return;
  for (const [field, selector] of Object.entries(profileFields)) {
    document.querySelector(selector).value = profile?.[field] ?? "";
  }
  saveProfileButton.disabled = false;
  accountMessage.textContent = "";
}

function showError(message) {
  const target = !recoveryPanel.hidden ? recoveryMessage : !customerPanel.hidden ? accountMessage : authMessage;
  target.textContent = message;
}

async function initialize() {
  if (!window.supabase?.createClient || !config?.url || !config?.publishableKey) {
    throw new Error("La connexion au compte n’est pas configurée.");
  }
  client = window.supabase.createClient(config.url, config.publishableKey);
  client.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") {
      recoveringPassword = true;
      clearCustomer();
      recoveryMessage.textContent = "";
      showPanel(recoveryPanel);
    } else if (event === "SIGNED_OUT") {
      recoveringPassword = false;
      sessionUserId = null;
      clearCustomer();
      passwordInput.value = "";
      showPanel(authPanel);
    } else if (event === "INITIAL_SESSION" || event === "SIGNED_IN") {
      const newUserId = session?.user?.id ?? null;
      if (event === "SIGNED_IN" && newUserId && (
        (sessionUserId && sessionUserId !== newUserId) ||
        (currentUser && currentUser.id !== newUserId)
      )) {
        clearCustomer();
        showPanel(authPanel);
        authMessage.textContent = "Le compte connecté a changé. Veuillez vous reconnecter.";
      }
      sessionUserId = newUserId;
    }
  });
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  if (data.session && !recoveringPassword) await openAccount();
}

setAuthBusy(true);
initialize()
  .catch((error) => showError(`Impossible de charger le compte : ${error.message}`))
  .finally(() => setAuthBusy(!client));

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!client) return;
  setAuthBusy(true);
  authMessage.textContent = "";
  try {
    const { error } = await client.auth.signInWithPassword({
      email: emailInput.value.trim(),
      password: passwordInput.value
    });
    if (error) throw error;
    passwordInput.value = "";
    await openAccount();
  } catch (error) {
    showError(`Connexion impossible : ${error.message}`);
  } finally {
    setAuthBusy(false);
  }
});

document.querySelector("#signup-button").addEventListener("click", async () => {
  if (!customerAccountsEnabled) {
    authMessage.textContent = "Les comptes clients ne sont pas encore ouverts.";
    return;
  }
  if (!client || !emailInput.reportValidity() || !passwordInput.reportValidity()) return;
  if (passwordInput.value.length < 8) {
    authMessage.textContent = "Choisissez un mot de passe d’au moins 8 caractères.";
    return;
  }
  setAuthBusy(true);
  authMessage.textContent = "";
  try {
    const { data, error } = await client.auth.signUp({
      email: emailInput.value.trim(),
      password: passwordInput.value,
      options: { emailRedirectTo: accountUrl() }
    });
    if (error) throw error;
    passwordInput.value = "";
    if (data.session) {
      await openAccount();
    } else {
      authMessage.textContent = "Si cette adresse peut être inscrite, un e-mail de confirmation vous sera envoyé. Suivez son lien avant de vous connecter.";
    }
  } catch (error) {
    showError(`Inscription impossible : ${error.message}`);
  } finally {
    setAuthBusy(false);
  }
});

document.querySelector("#forgot-password").addEventListener("click", async () => {
  if (!client || !emailInput.reportValidity()) return;
  setAuthBusy(true);
  authMessage.textContent = "";
  try {
    const { error } = await client.auth.resetPasswordForEmail(emailInput.value.trim(), {
      redirectTo: accountUrl()
    });
    if (error) throw error;
    authMessage.textContent = "Si un compte existe pour cette adresse, un e-mail de réinitialisation vous sera envoyé.";
  } catch (error) {
    authMessage.textContent = `Envoi impossible : ${error.message}`;
  } finally {
    setAuthBusy(false);
  }
});

recoveryForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!client) return;
  const button = recoveryForm.querySelector("button");
  button.disabled = true;
  recoveryMessage.textContent = "";
  try {
    const { error } = await client.auth.updateUser({
      password: document.querySelector("#new-password").value
    });
    if (error) throw error;
    recoveryForm.reset();
    recoveringPassword = false;
    await openAccount();
    if (!customerPanel.hidden) accountMessage.textContent = "Mot de passe mis à jour.";
  } catch (error) {
    showError(`Modification impossible : ${error.message}`);
  } finally {
    button.disabled = false;
  }
});

profileForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!client || !currentUser) return;
  saveProfileButton.disabled = true;
  accountMessage.textContent = "Enregistrement en cours…";
  const profile = { user_id: currentUser.id };
  for (const [field, selector] of Object.entries(profileFields)) {
    profile[field] = document.querySelector(selector).value.trim();
  }
  try {
    const { error } = await client.from("customer_profiles").upsert(profile);
    if (error) throw error;
    accountMessage.textContent = "Vos informations ont été enregistrées.";
  } catch (error) {
    accountMessage.textContent = `Enregistrement impossible : ${error.message}`;
  } finally {
    saveProfileButton.disabled = false;
  }
});

document.querySelector("#account-sign-out").addEventListener("click", async () => {
  const button = document.querySelector("#account-sign-out");
  button.disabled = true;
  try {
    const { error } = await client.auth.signOut();
    if (error) throw error;
    clearCustomer();
    showPanel(authPanel);
    authMessage.textContent = "Vous êtes déconnecté(e).";
  } catch (error) {
    accountMessage.textContent = `Déconnexion impossible : ${error.message}`;
  } finally {
    button.disabled = false;
  }
});

moreCustomerOrders.addEventListener("click", () => loadCustomerOrders(true));
refreshCustomerOrders.addEventListener("click", () => loadCustomerOrders());

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "account.js"), "utf8");

async function setup({ admin = false, profileError = null, session = false, accessError = null, anonymous = false, customerAccountsEnabled = true } = {}) {
  const elements = new Map();
  function element(selector) {
    if (!elements.has(selector)) {
      elements.set(selector, {
        hidden: selector !== "#auth-panel",
        disabled: false,
        value: "",
        textContent: "",
        handlers: {},
        addEventListener(event, callback) { this.handlers[event] = callback; },
        reportValidity() { return Boolean(this.value); },
        reset() {},
        replaceChildren() { this.innerHTML = ""; },
        querySelector() { return element(`${selector} button`); }
      });
    }
    return elements.get(selector);
  }
  const calls = { redirects: [], profiles: [], reads: 0, signups: [], authCallback: null };
  const user = { id: "client-1", email: "client@example.test", is_anonymous: anonymous };
  const client = {
    auth: {
      onAuthStateChange(callback) { calls.authCallback = callback; },
      getSession: async () => ({ data: { session: session ? { user } : null }, error: null }),
      getUser: async () => ({ data: { user }, error: null }),
      signInWithPassword: async () => ({ error: null }),
      signUp: async (value) => { calls.signups.push(value); return { data: { session: null }, error: null }; },
      signOut: async () => ({ error: null })
    },
    rpc: async () => ({ data: admin, error: accessError }),
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            calls.reads += 1;
            return { data: { first_name: "Marie", city: "Alès" }, error: profileError };
          }
        })
      }),
      upsert: async (profile) => { calls.profiles.push(profile); return { error: null }; }
    })
  };
  const window = {
    STORE_SUPABASE_CONFIG: { url: "https://example.test", publishableKey: "test", customerAccountsEnabled },
    supabase: { createClient: () => client },
    location: {
      href: "https://example.test/account.html",
      replace: (target) => calls.redirects.push(target)
    }
  };
  vm.runInNewContext(source, { window, document: { querySelector: element }, URL });
  await new Promise(setImmediate);
  const submit = (selector) => element(selector).handlers.submit({ preventDefault() {} });
  const click = (selector) => element(selector).handlers.click();
  return { element, calls, submit, click };
}

test("un administrateur est dirigé vers la gestion sans charger un profil client", async () => {
  const { calls, submit } = await setup({ admin: true });
  await submit("#auth-form");
  assert.deepEqual(calls.redirects, ["admin.html"]);
  assert.equal(calls.reads, 0);
});

test("une session cliente existante rouvre le profil", async () => {
  const { element, calls } = await setup({ session: true });
  assert.equal(element("#customer-panel").hidden, false);
  assert.equal(element("#first-name").value, "Marie");
  assert.equal(calls.reads, 1);
});

test("une session invitée n’est pas présentée comme un compte client", async () => {
  const { element, calls } = await setup({ session: true, anonymous: true });
  assert.equal(element("#auth-panel").hidden, false);
  assert.equal(element("#customer-panel").hidden, true);
  assert.equal(calls.reads, 0);
  assert.match(element("#auth-message").textContent, /invité/);
});

test("une vérification des droits en échec ne donne accès à aucun espace", async () => {
  const { element, calls, submit } = await setup({ accessError: new Error("droits indisponibles") });
  await submit("#auth-form");
  assert.equal(element("#customer-panel").hidden, true);
  assert.equal(calls.redirects.length, 0);
  assert.match(element("#auth-message").textContent, /droits indisponibles/);
});

test("un client charge et enregistre uniquement son profil", async () => {
  const { element, calls, submit } = await setup();
  await submit("#auth-form");
  assert.equal(element("#customer-panel").hidden, false);
  assert.equal(element("#first-name").value, "Marie");
  element("#first-name").value = "  Julie  ";
  await submit("#profile-form");
  assert.equal(calls.profiles[0].user_id, "client-1");
  assert.equal(calls.profiles[0].first_name, "Julie");
  assert.equal(element("#account-message").textContent, "Vos informations ont été enregistrées.");
});

test("une déconnexion ou un changement de compte efface les données affichées", async () => {
  const { element, calls, submit } = await setup();
  await submit("#auth-form");
  element("#customer-orders").innerHTML = "Données privées";
  calls.authCallback("SIGNED_IN", { user: { id: "client-2" } });
  assert.equal(element("#customer-panel").hidden, true);
  assert.equal(element("#customer-orders").innerHTML, "");
  assert.match(element("#auth-message").textContent, /compte connecté a changé/);
});

test("un échec de lecture du profil est visible et bloque son enregistrement", async () => {
  const { element, submit } = await setup({ profileError: new Error("lecture impossible") });
  await submit("#auth-form");
  assert.match(element("#account-message").textContent, /lecture impossible/);
  assert.equal(element("#save-profile").disabled, true);
});

test("l’inscription demande un mot de passe assez long et attend la confirmation", async () => {
  const { element, calls, click } = await setup();
  element("#auth-email").value = "client@example.test";
  element("#auth-password").value = "court";
  await click("#signup-button");
  assert.equal(calls.signups.length, 0);
  element("#auth-password").value = "motdepasse";
  await click("#signup-button");
  assert.equal(calls.signups[0].options.emailRedirectTo, "https://example.test/account.html");
  assert.match(element("#auth-message").textContent, /confirmation/);
  assert.equal(element("#auth-password").value, "");
});

test("les comptes clients fermés bloquent inscription et profil sans bloquer les administrateurs", async () => {
  const customer = await setup({ session: true, customerAccountsEnabled: false });
  assert.equal(customer.element("#signup-button").disabled, true);
  assert.equal(customer.element("#customer-panel").hidden, true);
  assert.equal(customer.calls.reads, 0);
  assert.match(customer.element("#auth-message").textContent, /pas encore ouverts/);
  await customer.click("#signup-button");
  assert.equal(customer.calls.signups.length, 0);

  const admin = await setup({ admin: true, session: true, customerAccountsEnabled: false });
  assert.deepEqual(admin.calls.redirects, ["admin.html"]);
});

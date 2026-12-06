"use strict";

const backendSetting = document.querySelector('meta[name="nexora-backend-url"]')?.content.trim() || "";
const backend = (() => {
  if (!backendSetting) return { url: "", error: "Das NEXORA-Backend ist noch nicht eingerichtet." };
  try {
    const url = new URL(backendSetting, window.location.href);
    const localDevelopment = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if ((!localDevelopment && url.protocol !== "https:") || (localDevelopment && !["http:", "https:"].includes(url.protocol)) || url.username || url.password || url.search || url.hash) {
      return { url: "", error: "Die Backend-Adresse muss eine sichere HTTPS-Adresse ohne Zugangsdaten sein." };
    }
    return { url: `${url.origin}${url.pathname.replace(/\/+$/, "")}`, error: "" };
  } catch {
    return { url: "", error: "Die konfigurierte Backend-Adresse ist ungültig." };
  }
})();

const teamDefaults = {
  heroTitle: "Bring deine Community auf das nächste Level.",
  heroLead: "Verwalte, schütze und erweitere deine Discord-Community mit NEXORA – dem All-in-One Bot für Sicherheit, Automatisierung und ein besseres Community-Erlebnis.",
  ctaText: "Lade NEXORA kostenlos auf deinen Discord-Server ein und entdecke alle Möglichkeiten.",
  moduleTitle: "10 leistungsstarke Module für deine Discord-Community",
  accent: "#845cff",
  accentTwo: "#4da5ff",
  density: "normal",
  showPricing: true,
  showChangelog: true,
  showSupport: true
};
let teamLoginReady = false;

async function request(path, { method = "GET", body, csrfToken } = {}) {
  if (!backend.url) throw new Error(backend.error);
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (csrfToken) headers["X-CSRF-Token"] = csrfToken;

  const response = await fetch(`${backend.url}${path}`, {
    method,
    credentials: "include",
    cache: "no-store",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let result = null;
  if (text) {
    try {
      result = JSON.parse(text);
    } catch {
      throw new Error("Das Backend hat keine gültige JSON-Antwort geliefert.");
    }
  }
  if (!response.ok) {
    throw new Error(typeof result?.error === "string" ? result.error : `Backend-Anfrage fehlgeschlagen (HTTP ${response.status}).`);
  }
  return result;
}

async function getCsrfToken(scope) {
  const result = await request(`/api/csrf?scope=${encodeURIComponent(scope)}`);
  if (typeof result?.csrfToken !== "string" || !result.csrfToken) {
    throw new Error("Das Backend hat kein gültiges CSRF-Token geliefert.");
  }
  return result.csrfToken;
}

function toast(message, isError = false) {
  const container = document.getElementById("toast");
  if (!container) return;
  const item = document.createElement("div");
  item.className = isError ? "bad" : "";
  item.textContent = message;
  container.append(item);
  window.setTimeout(() => item.remove(), 5000);
}

function setTeamMessage(message, isError = false) {
  const status = document.getElementById("team-status");
  const loginMessage = document.getElementById("team-login-message");
  if (status) {
    status.textContent = message;
    status.classList.toggle("team-status-error", isError);
  }
  if (loginMessage) loginMessage.textContent = message;
}

function openModal(modal) {
  modal.hidden = false;
  document.body.style.overflow = "hidden";
}

function closeModal(modal) {
  modal.hidden = true;
  if (!document.querySelector(".modal-backdrop:not([hidden])")) document.body.style.overflow = "";
}

function applyTeamSettings(settings) {
  const heroTitle = document.querySelector(".cta h2");
  const heroLead = document.querySelector(".lead");
  const ctaText = document.querySelector(".cta > p:not(.eyebrow)");
  const moduleTitle = document.querySelector(".module-heading h2");
  if (heroTitle) heroTitle.textContent = settings.heroTitle;
  if (heroLead) heroLead.textContent = settings.heroLead;
  if (ctaText) ctaText.textContent = settings.ctaText;
  if (moduleTitle) moduleTitle.textContent = settings.moduleTitle;
  document.documentElement.style.setProperty("--violet", settings.accent);
  document.documentElement.style.setProperty("--blue", settings.accentTwo);
  document.body.classList.toggle("team-compact", settings.density === "compact");
  const visibility = [
    ["#prices", settings.showPricing],
    ["#changelog", settings.showChangelog],
    ["#support", settings.showSupport]
  ];
  for (const [selector, visible] of visibility) {
    const section = document.querySelector(selector);
    if (section) section.hidden = !visible;
  }
}

function validateTeamSettings(value) {
  if (!value || typeof value !== "object") throw new Error("Die gespeicherten TEAM-Einstellungen sind ungültig.");
  for (const [key, limit] of [["heroTitle", 120], ["heroLead", 1000], ["ctaText", 500], ["moduleTitle", 160]]) {
    if (typeof value[key] !== "string" || !value[key].trim() || value[key].length > limit) {
      throw new Error(`Die Einstellung „${key}“ fehlt, ist leer oder überschreitet ${limit} Zeichen.`);
    }
  }
  for (const key of ["accent", "accentTwo"]) {
    if (typeof value[key] !== "string" || !/^#[0-9a-f]{6}$/i.test(value[key])) {
      throw new Error(`Die Farbeinstellung „${key}“ ist ungültig.`);
    }
  }
  if (!["normal", "compact"].includes(value.density)) throw new Error("Die Dashboard-Dichte ist ungültig.");
  for (const key of ["showPricing", "showChangelog", "showSupport"]) {
    if (typeof value[key] !== "boolean") throw new Error(`Die Bereichseinstellung „${key}“ ist ungültig.`);
  }
  return value;
}

function fillTeamForm(settings) {
  const fields = {
    heroTitle: "team-hero-title",
    heroLead: "team-hero-lead",
    ctaText: "team-cta-text",
    moduleTitle: "team-module-title",
    accent: "team-accent",
    accentTwo: "team-accent-two",
    density: "team-density"
  };
  for (const [key, id] of Object.entries(fields)) {
    const field = document.getElementById(id);
    if (!field) throw new Error(`Das TEAM-Feld „${id}“ fehlt.`);
    field.value = settings[key];
  }
  for (const key of ["showPricing", "showChangelog", "showSupport"]) {
    const field = document.getElementById(`team-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`);
    if (!field) throw new Error(`Das TEAM-Feld „${key}“ fehlt.`);
    field.checked = settings[key];
  }
}

function readTeamForm() {
  const value = {
    heroTitle: document.getElementById("team-hero-title").value.trim(),
    heroLead: document.getElementById("team-hero-lead").value.trim(),
    ctaText: document.getElementById("team-cta-text").value.trim(),
    moduleTitle: document.getElementById("team-module-title").value.trim(),
    accent: document.getElementById("team-accent").value,
    accentTwo: document.getElementById("team-accent-two").value,
    density: document.getElementById("team-density").value,
    showPricing: document.getElementById("team-show-pricing").checked,
    showChangelog: document.getElementById("team-show-changelog").checked,
    showSupport: document.getElementById("team-show-support").checked
  };
  for (const [key, limit] of [["heroTitle", 120], ["heroLead", 1000], ["ctaText", 500], ["moduleTitle", 160]]) {
    if (!value[key] || value[key].length > limit) throw new Error(`Bitte prüfe das Feld „${key}“ (maximal ${limit} Zeichen).`);
  }
  return validateTeamSettings(value);
}

async function initializePublicSiteSettings() {
  if (!backend.url || !document.querySelector(".cta")) return;
  try {
    const result = await request("/api/site-settings");
    applyTeamSettings(validateTeamSettings(result?.settings));
  } catch (error) {
    toast(`Veröffentlichte Seiteneinstellungen konnten nicht geladen werden: ${error.message}`, true);
  }
}

async function showTeamEditor() {
  const result = await request("/api/team/settings");
  const settings = validateTeamSettings(result?.settings);
  fillTeamForm(settings);
  applyTeamSettings(settings);
  document.getElementById("team-login").hidden = true;
  document.getElementById("team-editor").hidden = false;
  document.getElementById("team-tabs").hidden = false;
  document.getElementById("team-logout").hidden = false;
  setTeamMessage("TEAM-Sitzung aktiv");
}

async function initializeTeamBoard() {
  const loginButton = document.getElementById("team-login-submit");
  const loginForm = document.getElementById("team-login-form");
  const editor = document.getElementById("team-editor");
  const logoutButton = document.getElementById("team-logout");
  if (!loginButton || !loginForm || !editor || !logoutButton) return;
  document.getElementById("team-login").hidden = false;
  editor.hidden = true;
  logoutButton.hidden = true;
  document.getElementById("team-tabs").hidden = true;
  loginButton.disabled = true;
  if (!backend.url) {
    setTeamMessage(backend.error, true);
    return;
  }

  try {
    const health = await request("/api/health");
    teamLoginReady = health?.teamLoginReady === true;
    if (!teamLoginReady) {
      setTeamMessage("Der TEAM-Passworthash ist auf dem Backend noch nicht eingerichtet.", true);
      return;
    }
    loginButton.disabled = false;
    setTeamMessage("TEAM-Zugriff wird geprüft …");
    const session = await request("/api/team/session");
    if (session?.authenticated === true) await showTeamEditor();
    else setTeamMessage("Melde dich mit dem TEAM-Passwort an.");
  } catch (error) {
    setTeamMessage(error.message, true);
  }
}

async function saveTeamSettings(settings) {
  const csrfToken = await getCsrfToken("team");
  const result = await request("/api/team/settings", {
    method: "PUT",
    body: { settings },
    csrfToken
  });
  const saved = validateTeamSettings(result?.settings);
  fillTeamForm(saved);
  applyTeamSettings(saved);
  setTeamMessage("Änderungen wurden vom Backend gespeichert.");
}

const menuButton = document.querySelector(".menu-toggle");
const navLinks = document.querySelector(".nav-links");
menuButton?.addEventListener("click", () => {
  const isOpen = navLinks.classList.toggle("open");
  menuButton.setAttribute("aria-expanded", String(isOpen));
});

navLinks?.querySelectorAll("a").forEach((link) => {
  link.addEventListener("click", () => {
    navLinks.classList.remove("open");
    menuButton?.setAttribute("aria-expanded", "false");
  });
});

document.querySelectorAll("[data-modal]").forEach((trigger) => {
  trigger.addEventListener("click", () => {
    const modal = document.getElementById(trigger.dataset.modal);
    if (!modal) return;
    openModal(modal);
    if (modal.id === "team-modal") void initializeTeamBoard();
  });
});

document.querySelectorAll(".modal-backdrop").forEach((modal) => {
  modal.querySelector(".modal-close")?.addEventListener("click", () => closeModal(modal));
  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeModal(modal);
  });
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") document.querySelectorAll(".modal-backdrop:not([hidden])").forEach(closeModal);
});

document.querySelectorAll("[data-team-tab]").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll("[data-team-tab]").forEach((item) => item.classList.toggle("active", item.dataset.teamTab === tab.dataset.teamTab));
    document.querySelectorAll("[data-team-panel]").forEach((panel) => panel.classList.toggle("active", panel.dataset.teamPanel === tab.dataset.teamTab));
  });
});

document.querySelectorAll("[data-action='discord-invite']").forEach((button) => {
  button.addEventListener("click", async () => {
    if (!backend.url) {
      toast(backend.error, true);
      return;
    }
    try {
      const health = await request("/api/health");
      if (health?.botInviteReady !== true) throw new Error("Die Discord-Bot-Anwendung ist auf dem Backend noch nicht eingerichtet.");
      window.location.assign(`${backend.url}/auth/discord/invite`);
    } catch (error) {
      toast(error.message, true);
    }
  });
});

document.getElementById("team-login-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const password = document.getElementById("team-password");
  const submit = document.getElementById("team-login-submit");
  submit.disabled = true;
  setTeamMessage("Anmeldung wird geprüft …");
  try {
    const csrfToken = await getCsrfToken("team");
    await request("/api/team/login", {
      method: "POST",
      body: { password: password.value },
      csrfToken
    });
    password.value = "";
    const session = await request("/api/team/session");
    if (session?.authenticated !== true) throw new Error("Das Backend hat keine aktive TEAM-Sitzung bestätigt.");
    await showTeamEditor();
  } catch (error) {
    password.value = "";
    setTeamMessage(error.message, true);
  } finally {
    submit.disabled = !teamLoginReady;
  }
});

document.getElementById("team-save")?.addEventListener("click", async () => {
  try {
    await saveTeamSettings(readTeamForm());
  } catch (error) {
    setTeamMessage(error.message, true);
  }
});

document.getElementById("team-reset")?.addEventListener("click", async () => {
  try {
    await saveTeamSettings({ ...teamDefaults });
  } catch (error) {
    setTeamMessage(error.message, true);
  }
});

document.getElementById("team-logout")?.addEventListener("click", async () => {
  const button = document.getElementById("team-logout");
  button.disabled = true;
  try {
    const csrfToken = await getCsrfToken("team");
    await request("/api/team/logout", { method: "POST", csrfToken });
    document.getElementById("team-editor").hidden = true;
    document.getElementById("team-login").hidden = false;
    document.getElementById("team-tabs").hidden = true;
    document.getElementById("team-password").value = "";
    button.hidden = true;
    setTeamMessage("Du wurdest abgemeldet.");
  } catch (error) {
    setTeamMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
});

void initializePublicSiteSettings();

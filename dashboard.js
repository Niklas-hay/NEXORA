"use strict";

const backendSetting = document.querySelector('meta[name="nexora-backend-url"]')?.content.trim() || "";
const backend = (() => {
  if (!backendSetting) return { url: "", error: "Backend-Adresse nicht konfiguriert." };
  try {
    const url = new URL(backendSetting, window.location.href);
    const localDevelopment = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if ((!localDevelopment && url.protocol !== "https:") ||
        (localDevelopment && !["http:", "https:"].includes(url.protocol)) ||
        url.username || url.password || url.search || url.hash) {
      return { url: "", error: "Backend-Adresse ist keine sichere HTTPS-Adresse." };
    }
    return { url: `${url.origin}${url.pathname.replace(/\/+$/, "")}`, error: "" };
  } catch {
    return { url: "", error: "Backend-Adresse ist ungültig." };
  }
})();

function updateDot(element, state) {
  if (!element) return;
  element.classList.toggle("ready", state === "ready");
  element.classList.toggle("error", state === "error");
}

function setApiStatus(state, label, detail) {
  const dot = document.querySelector("#api-state .status-dot");
  updateDot(dot, state);
  const chipLabel = document.querySelector("#api-state span:last-child");
  if (chipLabel) chipLabel.textContent = label;
  const sidebarDot = document.getElementById("sidebar-api-dot");
  updateDot(sidebarDot, state);
  const sidebarLabel = document.getElementById("sidebar-api-label");
  if (sidebarLabel) sidebarLabel.textContent = state === "ready" ? "Erreichbar" : state === "error" ? "Nicht erreichbar" : "Nicht verbunden";
  const apiDetail = document.getElementById("api-detail");
  const apiRowState = document.getElementById("api-row-state");
  const settingsApiDetail = document.getElementById("settings-api-detail");
  const settingsApiValue = document.getElementById("settings-api-value");
  const settingsChip = document.querySelector("#settings-api-state .status-dot");
  const settingsChipLabel = document.querySelector("#settings-api-state span:last-child");
  if (apiDetail) apiDetail.textContent = detail;
  if (apiRowState) apiRowState.textContent = state === "ready" ? "Erreichbar" : state === "error" ? "Nicht erreichbar" : "Nicht verbunden";
  if (settingsApiDetail) settingsApiDetail.textContent = detail;
  if (settingsApiValue) settingsApiValue.textContent = state === "ready" ? "Erreichbar" : state === "error" ? "Nicht erreichbar" : "Nicht verbunden";
  updateDot(settingsChip, state);
  if (settingsChipLabel) settingsChipLabel.textContent = label;
}

async function refreshStatus() {
  const buttons = document.querySelectorAll("#refresh-status, [data-refresh-status]");
  buttons.forEach((button) => { button.disabled = true; });
  if (!backend.url) {
    setApiStatus("idle", "Backend nicht konfiguriert", backend.error);
    document.getElementById("connection-notice").querySelector("p").textContent =
      "Öffentliche Vorschau ohne Anmeldung. Das Backend ist nicht konfiguriert; es werden keine Discord-Server oder Live-Daten geladen.";
    buttons.forEach((button) => { button.disabled = false; });
    return;
  }

  try {
    const response = await fetch(`${backend.url}/api/health`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(8000)
    });
    const text = await response.text();
    let health;
    try {
      health = JSON.parse(text);
    } catch {
      throw new Error("Backend-Antwort ist kein gültiges JSON.");
    }
    if (!response.ok) throw new Error(typeof health?.error === "string" ? health.error : `Backend-Anfrage fehlgeschlagen (HTTP ${response.status}).`);
    if (health?.status !== "ok" || typeof health.discordOAuthReady !== "boolean" ||
        typeof health.botInviteReady !== "boolean" || typeof health.botStatusReady !== "boolean") {
      throw new Error("Backend hat einen ungültigen Status geliefert.");
    }

    setApiStatus("ready", "Backend erreichbar", "Health-Endpunkt antwortet erfolgreich.");
    if (health.bridge === "NEXORA") {
      // Live-Modus über die NEXORA-Bridge (live.js übernimmt Anmeldung und Serverdaten)
      const live = health.online;
      const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
      set("oauth-row-state", live ? "Bereit" : "Offline");
      set("oauth-detail", "Anmeldung mit Discord direkt im Dashboard (oben rechts).");
      set("bot-row-state", live ? "Online" : "Offline");
      set("bot-detail", live ? "NEXORA ist über die Bridge verbunden." : "Die Bridge läuft, aber NEXORA ist nicht verbunden.");
      if (!document.body.dataset.liveUser) {
        set("bot-overview-status", live ? "Online" : "Offline");
        set("bot-overview-detail", live ? "Bot über die Bridge verbunden" : "Bot nicht verbunden");
        document.getElementById("connection-notice").querySelector("p").textContent = live
          ? "Live-Modus: Melde dich oben rechts mit Discord an, um deine Server zu verwalten."
          : "Die NEXORA-Bridge ist erreichbar, aber der Bot ist gerade nicht verbunden.";
      }
      return;
    }
    const oauthLabel = document.getElementById("oauth-row-state");
    const oauthDetail = document.getElementById("oauth-detail");
    if (oauthLabel) oauthLabel.textContent = health.discordOAuthReady ? "Konfiguriert" : "Nicht konfiguriert";
    if (oauthDetail) oauthDetail.textContent = health.discordOAuthReady
      ? "OAuth ist konfiguriert; diese Vorschau meldet sich nicht an."
      : "Discord OAuth ist auf dem Backend noch nicht eingerichtet.";
    const botLabel = document.getElementById("bot-row-state");
    const botDetail = document.getElementById("bot-detail");
    if (botLabel) botLabel.textContent = health.botStatusReady ? "Prüfung konfiguriert" : "Nicht konfiguriert";
    if (botDetail) botDetail.textContent = health.botStatusReady
      ? "Bot-Prüfung ist konfiguriert; Live-Serverdaten werden nicht geladen."
      : "Für die Bot-Statusprüfung fehlt die Backend-Konfiguration.";
    const overviewStatus = document.getElementById("bot-overview-status");
    const overviewDetail = document.getElementById("bot-overview-detail");
    if (overviewStatus) overviewStatus.textContent = health.botStatusReady ? "Prüfung bereit" : "Nicht verbunden";
    if (overviewDetail) overviewDetail.textContent = health.botStatusReady ? "Keine Serverdaten angefordert" : "Bot-Verbindung nicht eingerichtet";
    document.getElementById("connection-notice").querySelector("p").textContent =
      "Backend erreichbar. Diese Vorschau nutzt absichtlich keine Anmeldung; private Serverdaten und Änderungen bleiben daher deaktiviert.";
  } catch (error) {
    setApiStatus("error", "Backend nicht erreichbar", error.message);
    document.getElementById("connection-notice").querySelector("p").textContent =
      `Backendstatus konnte nicht geladen werden: ${error.message} Keine Serverdaten oder Änderungen werden simuliert.`;
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
  }
}

function showView(name) {
  const view = document.querySelector(`[data-view="${name}"]`);
  if (!view) return;
  document.querySelectorAll("[data-view]").forEach((section) => { section.hidden = section !== view; });
  document.querySelectorAll("[data-view-target]").forEach((button) => {
    const active = button.dataset.viewTarget === name;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  const label = document.querySelector(`.nav-item[data-view-target="${name}"]`)?.textContent.trim() || "Dashboard";
  document.getElementById("current-breadcrumb").textContent = label;
  document.getElementById("sidebar").classList.remove("open");
  document.getElementById("menu-toggle").setAttribute("aria-expanded", "false");
}

document.querySelectorAll("[data-view-target]").forEach((button) => {
  button.addEventListener("click", () => showView(button.dataset.viewTarget));
});

document.getElementById("menu-toggle").addEventListener("click", (event) => {
  const sidebar = document.getElementById("sidebar");
  const open = sidebar.classList.toggle("open");
  event.currentTarget.setAttribute("aria-expanded", String(open));
});

const moduleSearch = document.getElementById("module-search");
const moduleCards = [...document.querySelectorAll(".module-card")];
const moduleEmpty = document.getElementById("module-empty");
const moduleCount = document.getElementById("module-count");
let moduleFilter = "all";

function filterModules() {
  const search = moduleSearch.value.trim().toLocaleLowerCase("de");
  let visible = 0;
  for (const card of moduleCards) {
    const matchesSearch = card.dataset.search.includes(search);
    const matchesFilter = moduleFilter === "all" || card.dataset.category === moduleFilter;
    card.hidden = !matchesSearch || !matchesFilter;
    if (!card.hidden) visible += 1;
  }
  moduleEmpty.hidden = visible !== 0;
  moduleCount.textContent = `${visible} ${visible === 1 ? "geplantes Modul" : "geplante Module"}`;
}

moduleSearch.addEventListener("input", filterModules);
document.querySelectorAll("[data-module-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    moduleFilter = button.dataset.moduleFilter;
    document.querySelectorAll("[data-module-filter]").forEach((filter) => filter.classList.toggle("active", filter === button));
    filterModules();
  });
});

document.querySelectorAll("#refresh-status, [data-refresh-status]").forEach((button) => {
  button.addEventListener("click", refreshStatus);
});

void refreshStatus();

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
    modal.hidden = false;
    document.body.style.overflow = "hidden";
  });
});

document.querySelectorAll(".modal-backdrop").forEach((modal) => {
  const close = () => {
    modal.hidden = true;
    document.body.style.overflow = "";
  };
  modal.querySelector(".modal-close")?.addEventListener("click", close);
  modal.addEventListener("click", (event) => {
    if (event.target === modal) close();
  });
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  document.querySelectorAll(".modal-backdrop").forEach((modal) => {
    modal.hidden = true;
  });
  document.body.style.overflow = "";
});

document.querySelectorAll("[data-team-tab]").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll("[data-team-tab]").forEach((item) => item.classList.remove("active"));
    document.querySelectorAll("[data-team-panel]").forEach((panel) => panel.classList.remove("active"));
    tab.classList.add("active");
    document.querySelector(`[data-team-panel="${tab.dataset.teamTab}"]`)?.classList.add("active");
  });
});

const teamFields = {
  heroTitle: "team-hero-title",
  heroLead: "team-hero-lead",
  ctaText: "team-cta-text",
  moduleTitle: "team-module-title",
  accent: "team-accent",
  accentTwo: "team-accent-two",
  density: "team-density",
  showPricing: "team-show-pricing",
  showChangelog: "team-show-changelog",
  showSupport: "team-show-support"
};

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

function readTeamSettings() {
  try {
    return { ...teamDefaults, ...JSON.parse(localStorage.getItem("nexora-team-settings") || "{}") };
  } catch {
    return { ...teamDefaults };
  }
}

function applyTeamSettings(settings) {
  const ctaHeading = document.querySelector(".cta h2");
  const lead = document.querySelector(".lead");
  const ctaText = document.querySelector(".cta > p:not(.eyebrow)");
  const moduleTitle = document.querySelector(".module-heading h2");
  if (ctaHeading) ctaHeading.textContent = settings.heroTitle;
  if (lead) lead.textContent = settings.heroLead;
  if (ctaText) ctaText.textContent = settings.ctaText;
  if (moduleTitle) moduleTitle.innerHTML = settings.moduleTitle.replace(/(.+?) (für deine)/, "$1<br>$2");
  document.documentElement.style.setProperty("--violet", settings.accent);
  document.documentElement.style.setProperty("--blue", settings.accentTwo);
  document.body.classList.toggle("team-compact", settings.density === "compact");
  document.querySelector("#prices").hidden = !settings.showPricing;
  document.querySelector("#changelog").hidden = !settings.showChangelog;
  document.querySelector("#support").hidden = !settings.showSupport;
}

function loadTeamFields() {
  const settings = readTeamSettings();
  document.getElementById(teamFields.heroTitle).value = settings.heroTitle;
  document.getElementById(teamFields.heroLead).value = settings.heroLead;
  document.getElementById(teamFields.ctaText).value = settings.ctaText;
  document.getElementById(teamFields.moduleTitle).value = settings.moduleTitle;
  document.getElementById(teamFields.accent).value = settings.accent;
  document.getElementById(teamFields.accentTwo).value = settings.accentTwo;
  document.getElementById(teamFields.density).value = settings.density;
  document.getElementById(teamFields.showPricing).checked = settings.showPricing;
  document.getElementById(teamFields.showChangelog).checked = settings.showChangelog;
  document.getElementById(teamFields.showSupport).checked = settings.showSupport;
  applyTeamSettings(settings);
}

loadTeamFields();

document.getElementById("team-save")?.addEventListener("click", () => {
  const settings = {
    heroTitle: document.getElementById(teamFields.heroTitle).value,
    heroLead: document.getElementById(teamFields.heroLead).value,
    ctaText: document.getElementById(teamFields.ctaText).value,
    moduleTitle: document.getElementById(teamFields.moduleTitle).value,
    accent: document.getElementById(teamFields.accent).value,
    accentTwo: document.getElementById(teamFields.accentTwo).value,
    density: document.getElementById(teamFields.density).value,
    showPricing: document.getElementById(teamFields.showPricing).checked,
    showChangelog: document.getElementById(teamFields.showChangelog).checked,
    showSupport: document.getElementById(teamFields.showSupport).checked
  };
  localStorage.setItem("nexora-team-settings", JSON.stringify(settings));
  applyTeamSettings(settings);
  document.querySelector("#team-modal").hidden = true;
  document.body.style.overflow = "";
});

document.getElementById("team-reset")?.addEventListener("click", () => {
  localStorage.removeItem("nexora-team-settings");
  loadTeamFields();
});

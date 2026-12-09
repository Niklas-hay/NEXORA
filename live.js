"use strict";
/* NEXORA Live-Modus: Anmeldung mit Discord + echte Serverdaten über die NEXORA-Bridge.
   Die Bridge-Adresse steht in dashboard.html im <meta name="nexora-backend-url">.
   Es werden keine Passwörter oder Bot-Token im Browser gespeichert. */
(() => {
  const API = (() => {
    const raw = document.querySelector('meta[name="nexora-backend-url"]')?.content.trim() || "";
    try { const u = new URL(raw); const local = ["localhost", "127.0.0.1"].includes(u.hostname);
      return (u.protocol === "https:" || (local && u.protocol === "http:")) ? (u.origin + u.pathname).replace(/\/+$/, "") : ""; } catch { return ""; }
  })();
  if (!API) return; // ohne Bridge bleibt die öffentliche Vorschau

  const $ = (s, r = document) => r.querySelector(s);
  const S = { token: null, user: null, status: null, guilds: [], guild: null, modules: [] };

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "class") el.className = v;
      else if (k === "value") el.value = v;
      else if (k === "checked") el.checked = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
    return el;
  }
  const toast = (msg, bad) => { const t = h("div", { class: "live-toast" + (bad ? " bad" : "") }, msg); document.body.append(t); setTimeout(() => t.remove(), 3500); };
  const ss = { get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
               set: (k, v) => { try { sessionStorage.setItem(k, v); } catch {} }, del: (k) => { try { sessionStorage.removeItem(k); } catch {} } };
  const fmtDate = (ts) => ts ? new Date(ts > 1e12 ? ts : ts * 1000).toLocaleString("de-DE") : "–";
  const empty = (title, text) => h("div", { class: "empty-state compact" }, h("div", { class: "empty-symbol" }, "⌁"), h("strong", {}, title), h("p", {}, text || ""));
  const table = (head, rows) => h("div", { class: "live-wrap" }, h("table", { class: "live-table" }, h("tr", {}, head.map((x) => h("th", {}, x))), rows));

  async function api(path, opt = {}) {
    const headers = { "Content-Type": "application/json" };
    if (S.token) headers["X-Discord-Token"] = S.token;
    let r;
    try { r = await fetch(API + path, { method: opt.method || "GET", headers, body: opt.body ? JSON.stringify(opt.body) : undefined, cache: "no-store", credentials: "omit" }); }
    catch { return { ok: false, status: 0, error: "NEXORA-Bridge nicht erreichbar." }; }
    let data = null;
    try { data = await r.json(); } catch { data = { error: "Keine gültige Antwort." }; }
    if (r.status === 401 && S.token) { logout(); return { ok: false, status: 401, error: "Anmeldung abgelaufen – bitte neu anmelden." }; }
    if (r.status === 503) return { ok: false, status: 503, error: "NEXORA ist gerade offline." };
    return { ok: r.ok, status: r.status, data, error: (data && data.error) || (r.ok ? null : "Fehler " + r.status) };
  }

  /* ---------- Discord-Anmeldung ---------- */
  function readLoginFromUrl() {
    if (!location.hash.includes("access_token")) return;
    const p = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, "", location.pathname + location.search);
    if (!p.get("state") || p.get("state") !== ss.get("nx_state")) return toast("Anmeldung abgebrochen (Sicherheitsprüfung).", true);
    ss.del("nx_state");
    ss.set("nx_token", p.get("access_token"));
    ss.set("nx_expires", String(Date.now() + (Number(p.get("expires_in")) || 3600) * 1000));
  }
  function login() {
    const clientId = S.status?.bot?.id;
    if (!clientId) return toast("NEXORA ist gerade offline – Anmeldung nicht möglich.", true);
    const state = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
    ss.set("nx_state", state);
    location.href = "https://discord.com/oauth2/authorize?" + new URLSearchParams({
      client_id: clientId, response_type: "token", scope: "identify guilds",
      redirect_uri: location.origin + location.pathname.replace(/\/dashboard$/, "/dashboard.html"), state, prompt: "none" });
  }
  function logout() { ss.del("nx_token"); ss.del("nx_expires"); location.reload(); }

  /* ---------- Kopfzeile ---------- */
  const right = $(".topbar-right");
  const badge = $(".preview-badge");
  const userSlot = h("span", {});
  right.prepend(userSlot);
  function drawUser() {
    if (S.user) {
      const av = S.user.avatar ? `https://cdn.discordapp.com/avatars/${S.user.id}/${S.user.avatar}.png?size=64` : "https://cdn.discordapp.com/embed/avatars/0.png";
      userSlot.replaceChildren(h("span", { class: "live-user" }, h("img", { src: av, alt: "" }), S.user.global_name || S.user.username,
        h("button", { type: "button", onclick: logout }, "Abmelden")));
    } else {
      userSlot.replaceChildren(h("button", { class: "live-login", type: "button", onclick: login, disabled: !S.status?.online }, "Mit Discord anmelden"));
    }
    if (badge) badge.lastChild.textContent = S.user ? "Live · Angemeldet" : (S.status?.online ? "Live · Nicht angemeldet" : "NEXORA offline");
    const foot = $(".content-footer span:last-child");
    if (foot) foot.textContent = S.user ? "Live-Daten über die NEXORA-Bridge" : "Live-Modus · Bitte anmelden";
    const label = $(".workspace-label span"); if (label) label.textContent = S.user ? "LIVE" : "PREVIEW";
  }

  /* ---------- zusätzliche Bereiche in der Navigation ---------- */
  const EXTRA = [["tickets", "✉", "Tickets"], ["applications", "☰", "Bewerbungen"], ["events", "◷", "Events"],
    ["leaderboard", "★", "Rangliste"], ["announce", "➤", "Ankündigung"]];
  function addViews() {
    const nav = $(".side-nav"), content = $(".content");
    for (const [key, glyph, label] of EXTRA) {
      const btn = h("button", { class: "nav-item", type: "button", "data-view-target": key }, h("span", { class: "nav-glyph" }, glyph), label);
      btn.addEventListener("click", () => window.showView(key));
      nav.append(btn);
      content.append(h("section", { class: "dashboard-view", "data-view": key, hidden: true },
        h("div", { class: "page-heading" }, h("div", {}, h("p", { class: "eyebrow" }, "LIVE"), h("h1", {}, label + "."))),
        h("div", { class: "live-body" })));
    }
  }
  const body = (view) => {
    const sec = $(`[data-view="${view}"]`);
    let b = $(".live-body", sec);
    if (!b) { b = h("div", { class: "live-body" }); sec.append(b); }
    return b;
  };
  const base = () => "/api/guilds/" + S.guild.id;
  const err = (r) => empty("Fehler", r.error || "Unbekannter Fehler");
  const needGuild = () => empty("Kein Server gewählt", "Wähle oben in der Übersicht einen Server aus.");

  /* ---------- Serverauswahl ---------- */
  async function loadGuilds() {
    const r = await api("/api/guilds");
    const title = $("#server-title"), desc = $("#server-description"), state = $("#server-state");
    const oldBtn = $(".server-card .server-button, .server-card .live-select");
    if (!r.ok) { title.textContent = "Server konnten nicht geladen werden"; desc.textContent = r.error; return; }
    S.guilds = Array.isArray(r.data) ? r.data : [];
    if (!S.guilds.length) {
      title.textContent = "Kein verwaltbarer Server";
      desc.textContent = "NEXORA ist auf keinem Server, auf dem du „Server verwalten“ oder Admin hast.";
      state.textContent = "Keine Server";
      return;
    }
    const sel = h("select", { class: "live-select", "aria-label": "Server auswählen", onchange: () => selectGuild(sel.value) },
      S.guilds.map((g) => h("option", { value: g.id }, g.name)));
    oldBtn.replaceWith(sel);
    $("#stat-guilds").textContent = S.guilds.length;
    $("#stat-guilds").parentElement.querySelector("small").textContent = "Server, die du verwalten darfst";
    const last = ss.get("nx_guild");
    selectGuild(S.guilds.some((g) => g.id === last) ? last : S.guilds[0].id);
    sel.value = S.guild.id;
  }

  async function selectGuild(id) {
    S.guild = S.guilds.find((g) => g.id === id);
    if (!S.guild) return;
    ss.set("nx_guild", id);
    $("#server-title").textContent = S.guild.name;
    $("#server-description").textContent = `${S.guild.members ?? "?"} Mitglieder${S.guild.premium ? " · ⭐ Premium" : ""}`;
    $("#server-state").textContent = "Verbunden";
    const emblem = $(".server-emblem");
    emblem.replaceChildren(S.guild.icon ? h("img", { src: S.guild.icon, alt: "", style: "width:100%;height:100%;border-radius:12px" }) : S.guild.name.slice(0, 1).toUpperCase());
    await Promise.all([loadOverview(), loadModules(), loadAnalytics(), loadActivity(), loadSettings(),
      loadList("tickets"), loadList("applications"), loadEvents(), loadLeaderboard(), loadAnnounce()]);
  }

  /* ---------- Übersicht ---------- */
  async function loadOverview() {
    const [st, mods, logs] = await Promise.all([api(base() + "/stats"), api(base() + "/modules"), api(base() + "/modlogs?limit=5")]);
    const cards = document.querySelectorAll(".stats-grid .stat-card");
    const set = (i, val, small) => { const c = cards[i]; if (!c) return; const s = c.querySelector("strong"); s.replaceChildren(String(val)); c.querySelector("small").textContent = small; };
    if (st.ok) {
      set(1, st.data.members ?? "–", `${st.data.bots ?? 0} Bots · ${st.data.open_tickets ?? 0} offene Tickets`);
    }
    if (mods.ok && Array.isArray(mods.data)) {
      const on = mods.data.filter((m) => m.enabled).length;
      cards[2].querySelector("strong").replaceChildren(String(on), " ", h("em", {}, "/ " + mods.data.length));
      cards[2].querySelector("small").textContent = "Live aus dem Bot";
      const mini = $(".mini-module-grid");
      if (mini) mini.replaceChildren(...mods.data.slice(0, 8).map((m) => h("article", {},
        h("span", { class: "module-mark" }, (m.name || "?").slice(0, 1)),
        h("div", {}, h("strong", {}, m.name), h("small", {}, m.description || "")),
        h("b", {}, m.enabled ? "Aktiv" : "Aus"))));
    }
    set(3, "Online", `${S.status?.latency_ms ?? "?"} ms Ping`);
    const act = $(".activity-panel");
    const old = act.querySelector(".empty-state, .live-wrap");
    if (logs.ok && logs.data.length) old.replaceWith(table(["Aktion", "Nutzer", "Zeit"], logs.data.map((x) =>
      h("tr", {}, h("td", {}, h("span", { class: "live-pill" }, x.action)), h("td", {}, x.user_id), h("td", {}, fmtDate(x.created_at))))));
    else old.replaceWith(empty("Noch keine Aktivitäten", "Hier erscheinen die letzten Moderationsaktionen."));
  }

  /* ---------- Module ---------- */
  async function loadModules() {
    const sec = $('[data-view="modules"]');
    sec.querySelectorAll(".notice, .module-toolbar, .result-count, #module-empty").forEach((e) => (e.hidden = true));
    const lead = $(".page-lead", sec); if (lead) lead.textContent = "Schalte die Module von NEXORA für diesen Server an oder aus.";
    const grid = $("#module-grid");
    const r = await api(base() + "/modules");
    if (!r.ok) return grid.replaceChildren(err(r));
    S.modules = r.data;
    $(".phase-badge", sec) && ($(".phase-badge", sec).textContent = "Live");
    grid.replaceChildren(...r.data.map((m) => {
      const status = h("span", { class: "module-status" + (m.enabled ? " on" : "") }, m.enabled ? "Aktiv" : "Aus");
      const input = h("input", { type: "checkbox", checked: !!m.enabled, "aria-label": m.name + " an/aus", onchange: async () => {
        const res = await api(base() + "/modules/" + encodeURIComponent(m.id), { method: "PUT", body: { enabled: input.checked } });
        if (!res.ok) { input.checked = !input.checked; return toast(res.error, true); }
        status.textContent = input.checked ? "Aktiv" : "Aus"; status.classList.toggle("on", input.checked);
        toast(`${m.name}: ${input.checked ? "an" : "aus"}`); loadOverview();
      } });
      return h("article", { class: "module-card" },
        h("div", { class: "module-card-top" }, h("span", { class: "module-mark" }, (m.name || "?").slice(0, 1)), status),
        h("h2", {}, m.name), h("p", {}, m.description || ""),
        h("div", { class: "module-card-foot" }, h("span", {}, m.id), h("label", { class: "live-switch" }, input, h("span", {}))));
    }));
    const navCount = $('.nav-item[data-view-target="modules"] .nav-count'); if (navCount) navCount.textContent = r.data.length;
  }

  /* ---------- Statistiken ---------- */
  const STAT_LABELS = { members: "Mitglieder", bots: "Bots", open_tickets: "Offene Tickets", avg_ticket_rating: "Ø Ticket-Bewertung",
    pending_applications: "Offene Bewerbungen", warnings: "Verwarnungen", upcoming_events: "Kommende Events", backups: "Backups",
    personnel: "Personal (RP)", on_duty: "Im Dienst", security_events_7d: "Sicherheit (7 Tage)" };
  async function loadAnalytics() {
    const sec = $('[data-view="analytics"]');
    const r = await api(base() + "/stats");
    const box = h("div", { class: "stats-grid" });
    if (r.ok) Object.entries(r.data).forEach(([k, v]) => box.append(h("article", { class: "stat-card" },
      h("div", { class: "stat-top" }, h("span", {}, STAT_LABELS[k] || k), h("i", { class: "stat-icon purple" }, "◫")),
      h("strong", {}, v === null ? "–" : (typeof v === "number" && !Number.isInteger(v) ? v.toFixed(1) : String(v))), h("small", {}, "Live"))));
    sec.querySelector(".empty-panel, .stats-grid, .empty-state")?.replaceWith(r.ok ? box : err(r));
    const b = $(".phase-badge", sec); if (b) b.textContent = "Live";
  }

  /* ---------- Aktivität & Logs ---------- */
  async function loadActivity() {
    const sec = $('[data-view="activity"]');
    const r = await api(base() + "/modlogs?limit=100");
    const node = !r.ok ? err(r) : r.data.length
      ? h("div", { class: "panel", style: "margin-top:18px" }, table(["Aktion", "Nutzer", "Moderator", "Grund", "Zeit"], r.data.map((x) =>
          h("tr", {}, h("td", {}, h("span", { class: "live-pill" }, x.action)), h("td", {}, x.user_id), h("td", {}, x.mod_id), h("td", {}, x.reason || "–"), h("td", {}, fmtDate(x.created_at))))))
      : empty("Noch keine Protokolle", "Es gibt noch keine Moderationsaktionen.");
    (sec.querySelector(".empty-panel") || sec.querySelector(".live-body") || body("activity")).replaceWith(h("div", { class: "live-body" }, node));
    const b = $(".phase-badge", sec); if (b) b.textContent = "Live";
  }

  /* ---------- Einstellungen ---------- */
  async function loadSettings() {
    const box = body("settings");
    const r = await api(base() + "/settings");
    if (!r.ok) return box.replaceChildren(err(r));
    const parse = (x) => { try { return JSON.parse(x); } catch { return x; } };
    const save = async (key, val) => {
      const res = await api(base() + "/settings", { method: "PATCH", body: { [key]: parse(val) } });
      if (!res.ok) return toast(res.error, true);
      if (res.data.rejected?.length) toast("Geschützt, nicht geändert: " + res.data.rejected.join(", "), true); else toast("Gespeichert ✓");
      loadSettings();
    };
    const k = h("input", { class: "live-input", placeholder: "Name, z. B. welcome.text" }), v = h("input", { class: "live-input", placeholder: "Wert" });
    const rows = Object.entries(r.data).map(([key, val]) => {
      const inp = h("input", { class: "live-input", value: typeof val === "string" ? val : JSON.stringify(val) });
      return h("tr", {}, h("td", {}, h("code", {}, key)), h("td", {}, inp), h("td", { style: "white-space:nowrap" },
        h("button", { class: "live-btn", type: "button", onclick: () => save(key, inp.value) }, "Speichern"), " ",
        h("button", { class: "live-btn danger", type: "button", onclick: async () => {
          if (!confirm(`„${key}“ zurücksetzen?`)) return;
          const res = await api(base() + "/settings/" + encodeURIComponent(key), { method: "DELETE" });
          res.ok ? (toast("Zurückgesetzt"), loadSettings()) : toast(res.error, true);
        } }, "Löschen")));
    });
    box.replaceChildren(h("article", { class: "panel settings-panel" },
      h("div", { class: "panel-heading" }, h("div", {}, h("p", { class: "eyebrow" }, "SERVER"), h("h2", {}, "Bot-Einstellungen für " + S.guild.name))),
      h("div", { class: "live-row", style: "margin-top:12px;flex-wrap:nowrap" }, k, v,
        h("button", { class: "live-btn primary", type: "button", onclick: () => k.value.trim() && save(k.value.trim(), v.value) }, "Hinzufügen")),
      rows.length ? table(["Name", "Wert", ""], rows) : empty("Noch keine Einstellungen", "Füge oben eine Einstellung hinzu.")));
  }

  /* ---------- Tickets & Bewerbungen ---------- */
  async function loadList(kind) {
    const box = body(kind);
    const opts = kind === "tickets" ? [["open", "Offen"], ["closed", "Geschlossen"]]
      : [["pending", "Offen"], ["interview", "Gespräch"], ["accepted", "Angenommen"], ["rejected", "Abgelehnt"]];
    const sel = h("select", { class: "live-select", style: "width:auto", onchange: () => fill() }, opts.map(([v, l]) => h("option", { value: v }, l)));
    const out = h("div", {});
    box.replaceChildren(h("div", { class: "live-row" }, h("span", { class: "page-lead" }, "Status:"), sel), out);
    async function fill() {
      const r = await api(`${base()}/${kind}?status=${sel.value}&limit=100`);
      if (!r.ok) return out.replaceChildren(err(r));
      if (!r.data.length) return out.replaceChildren(empty("Nichts gefunden", ""));
      out.replaceChildren(kind === "tickets"
        ? h("div", { class: "panel", style: "margin-top:12px" }, table(["#", "Nutzer", "Kategorie", "Betreff", "Priorität", "Erstellt", "Bewertung"],
            r.data.map((x) => h("tr", {}, h("td", {}, x.id), h("td", {}, x.user_id), h("td", {}, x.category || "–"), h("td", {}, x.subject || "–"),
              h("td", {}, x.priority || "–"), h("td", {}, fmtDate(x.created_at)), h("td", {}, x.rating ? "⭐".repeat(x.rating) : "–")))))
        : h("div", { class: "live-card-list" }, r.data.map((x) => h("article", { class: "panel" },
            h("div", { class: "live-row", style: "justify-content:space-between" }, h("strong", {}, x.position || "Bewerbung"), h("span", { class: "live-pill" }, x.status)),
            h("p", {}, "Nutzer ", x.user_id, " · ", fmtDate(x.created_at)),
            (x.answers || []).map((a) => h("p", {}, typeof a === "object" ? [h("b", {}, (a.question || a.q || "") + ": "), a.answer || a.a || ""] : String(a)))))));
    }
    fill();
  }

  async function loadEvents() {
    const box = body("events");
    const r = await api(base() + "/events");
    if (!r.ok) return box.replaceChildren(err(r));
    box.replaceChildren(r.data.length ? h("div", { class: "live-card-list" }, r.data.map((e) => h("article", { class: "panel" },
      h("strong", {}, e.title), h("p", {}, fmtDate(e.start_ts)), e.description ? h("p", {}, e.description) : null,
      h("p", {}, h("span", { class: "live-pill" }, `${e.participants}${e.max_participants ? " / " + e.max_participants : ""} Teilnehmer`)))))
      : empty("Keine kommenden Events", ""));
  }

  async function loadLeaderboard() {
    const box = body("leaderboard");
    const r = await api(base() + "/leaderboard?limit=25");
    if (!r.ok) return box.replaceChildren(err(r));
    box.replaceChildren(r.data.length ? h("div", { class: "panel" }, table(["#", "Mitglied", "Level", "XP", "Nachrichten"],
      r.data.map((x, i) => h("tr", {}, h("td", {}, i + 1), h("td", {}, x.name || x.user_id), h("td", {}, x.level), h("td", {}, x.xp), h("td", {}, x.messages)))))
      : empty("Noch keine Level-Daten", ""));
  }

  async function loadAnnounce() {
    const box = body("announce");
    const r = await api(base());
    if (!r.ok) return box.replaceChildren(err(r));
    const chans = (r.data.channels || []).filter((c) => String(c.type).includes("text"));
    const ch = h("select", { class: "live-select" }, chans.map((c) => h("option", { value: c.id }, "#" + c.name + (c.category ? "  (" + c.category + ")" : ""))));
    const title = h("input", { class: "live-input", placeholder: "Titel (optional)", maxlength: 256 });
    const msg = h("textarea", { class: "live-textarea", placeholder: "Deine Nachricht …", maxlength: 4000 });
    const send = h("button", { class: "live-btn primary", type: "button", onclick: async () => {
      if (!msg.value.trim()) return toast("Bitte eine Nachricht eingeben.", true);
      send.disabled = true;
      const res = await api(base() + "/announce", { method: "POST", body: { channel_id: ch.value, title: title.value, message: msg.value } });
      send.disabled = false;
      res.ok ? (toast("Gesendet ✓"), (msg.value = ""), (title.value = "")) : toast(res.error, true);
    } }, "Als NEXORA senden");
    box.replaceChildren(h("article", { class: "panel", style: "max-width:680px" },
      h("div", { class: "live-field" }, h("label", {}, "Kanal"), ch),
      h("div", { class: "live-field" }, h("label", {}, "Titel"), title),
      h("div", { class: "live-field" }, h("label", {}, "Nachricht"), msg), send));
  }

  /* ---------- Start ---------- */
  (async () => {
    readLoginFromUrl();
    if (ss.get("nx_token") && Date.now() < Number(ss.get("nx_expires") || 0)) S.token = ss.get("nx_token");
    const firstStat = document.querySelector(".stats-grid .stat-card strong"); if (firstStat) firstStat.id = "stat-guilds";
    const st = await api("/api/status");
    S.status = st.ok ? st.data : { online: false };
    if (S.token) {
      const me = await api("/api/me");
      if (me.ok) { S.user = me.data.user; document.body.dataset.liveUser = "1"; }
    }
    drawUser();
    if (!S.user) {
      $("#server-description").textContent = S.status.online
        ? "Melde dich oben rechts mit Discord an, um deine Server zu verwalten."
        : "NEXORA ist gerade offline. Sobald der Bot läuft, kannst du dich anmelden.";
      return;
    }
    $("#connection-notice p").textContent = "Live-Modus: Du bist mit Discord angemeldet. Du siehst nur Server, die du verwalten darfst.";
    addViews();
    EXTRA.forEach(([k]) => (body(k).replaceChildren(needGuild())));
    await loadGuilds();
  })();
})();

"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { promisify } = require("node:util");

const scrypt = promisify(crypto.scrypt);
const DATA_DIR = path.join(__dirname, "data");
const DISCORD_API = "https://discord.com/api/v10";
const DISCORD_OAUTH = "https://discord.com/oauth2";
const BODY_LIMIT = 32 * 1024;
const SETTINGS_DEFAULTS = Object.freeze({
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
});
const PUBLIC_FILES = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/dashboard.html", ["dashboard.html", "text/html; charset=utf-8"]],
  ["/dashboard.css", ["dashboard.css", "text/css; charset=utf-8"]],
  ["/dashboard.js", ["dashboard.js", "text/javascript; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/script.js", ["script.js", "text/javascript; charset=utf-8"]],
  ["/SECURITY_AND_DEPLOYMENT.md", ["SECURITY_AND_DEPLOYMENT.md", "text/markdown; charset=utf-8"]]
]);

function randomToken() {
  return crypto.randomBytes(32).toString("hex");
}

function parsePasswordHash(encoded) {
  const parts = typeof encoded === "string" ? encoded.split("$") : [];
  if (parts.length !== 6 || parts[0] !== "scrypt") throw new Error("TEAM_PASSWORD_HASH muss ein gültiger scrypt-Hash sein.");
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = Buffer.from(parts[4], "base64url");
  const expected = Buffer.from(parts[5], "base64url");
  if (!Number.isInteger(N) || N < 16384 || N > 131072 || (N & (N - 1)) !== 0 || r !== 8 || p !== 1 || salt.length !== 16 || expected.length !== 64) {
    throw new Error("TEAM_PASSWORD_HASH verwendet ungültige oder unsichere Parameter.");
  }
  return { N, r, p, salt, expected };
}

function validatePassword(password) {
  if (typeof password !== "string" || [...password].length < 12 || Buffer.byteLength(password, "utf8") > 200) {
    throw new Error("Das TEAM-Passwort muss mindestens 12 Zeichen und höchstens 200 UTF-8-Bytes umfassen.");
  }
}

async function createTeamPasswordHash(password) {
  validatePassword(password);
  const N = 32768;
  const r = 8;
  const p = 1;
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(password, salt, 64, { N, r, p, maxmem: 128 * 1024 * 1024 });
  return `scrypt$${N}$${r}$${p}$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

async function verifyTeamPassword(password, hash) {
  if (typeof password !== "string" || Buffer.byteLength(password, "utf8") > 200) return false;
  const { N, r, p, salt, expected } = parsePasswordHash(hash);
  const actual = await scrypt(password, salt, expected.length, { N, r, p, maxmem: 256 * 1024 * 1024 });
  return crypto.timingSafeEqual(actual, expected);
}

function validateSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Ungültige Einstellungen.");
  const expectedKeys = Object.keys(SETTINGS_DEFAULTS);
  if (Object.keys(value).some((key) => !expectedKeys.includes(key))) throw new Error("Unbekannte Einstellung.");
  const result = {};
  for (const [key, limit] of [["heroTitle", 120], ["heroLead", 1000], ["ctaText", 500], ["moduleTitle", 160]]) {
    if (typeof value[key] !== "string" || !value[key].trim() || value[key].length > limit) {
      throw new Error(`„${key}“ muss ausgefüllt sein und darf höchstens ${limit} Zeichen lang sein.`);
    }
    result[key] = value[key].trim();
  }
  for (const key of ["accent", "accentTwo"]) {
    if (typeof value[key] !== "string" || !/^#[0-9a-f]{6}$/i.test(value[key])) throw new Error(`„${key}“ muss eine Hex-Farbe im Format #RRGGBB sein.`);
    result[key] = value[key].toLowerCase();
  }
  if (!["normal", "compact"].includes(value.density)) throw new Error("Ungültige Website-Dichte.");
  result.density = value.density;
  for (const key of ["showPricing", "showChangelog", "showSupport"]) {
    if (typeof value[key] !== "boolean") throw new Error(`„${key}“ muss ein Boolean-Wert sein.`);
    result[key] = value[key];
  }
  return result;
}

function loadConfig(env) {
  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("PORT ist ungültig.");
  const nodeEnv = env.NODE_ENV || "development";
  if (nodeEnv === "production" && !env.PUBLIC_ORIGIN) throw new Error("PUBLIC_ORIGIN ist in Produktion erforderlich.");
  const publicUrl = new URL(env.PUBLIC_ORIGIN || `http://localhost:${port}`);
  const loopback = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(publicUrl.hostname);
  if (publicUrl.username || publicUrl.password || publicUrl.pathname !== "/" || publicUrl.search || publicUrl.hash ||
      (publicUrl.protocol !== "https:" && !(loopback && publicUrl.protocol === "http:")) ||
      (nodeEnv === "production" && publicUrl.protocol !== "https:")) {
    throw new Error("PUBLIC_ORIGIN muss eine HTTPS-Origin ohne Pfad oder Zugangsdaten sein; HTTP ist nur für localhost erlaubt.");
  }
  const publicOrigin = publicUrl.origin;
  const clientId = env.DISCORD_CLIENT_ID || "";
  const clientSecret = env.DISCORD_CLIENT_SECRET || "";
  if (!!clientId !== !!clientSecret) throw new Error("DISCORD_CLIENT_ID und DISCORD_CLIENT_SECRET müssen gemeinsam gesetzt sein.");
  if (clientId && !/^\d{15,22}$/.test(clientId)) throw new Error("DISCORD_CLIENT_ID ist ungültig.");
  const redirectUri = env.DISCORD_REDIRECT_URI || `${publicOrigin}/auth/discord/callback`;
  const redirectUrl = new URL(redirectUri);
  if (redirectUrl.origin !== publicOrigin || redirectUrl.pathname !== "/auth/discord/callback" || redirectUrl.search || redirectUrl.hash) {
    throw new Error("DISCORD_REDIRECT_URI muss exakt auf /auth/discord/callback derselben Origin zeigen.");
  }
  const botClientId = env.DISCORD_BOT_CLIENT_ID || clientId;
  if (botClientId && !/^\d{15,22}$/.test(botClientId)) throw new Error("DISCORD_BOT_CLIENT_ID ist ungültig.");
  const permissions = env.DISCORD_BOT_PERMISSIONS || "0";
  if (!/^\d{1,16}$/.test(permissions) || BigInt(permissions) > 9007199254740991n || (BigInt(permissions) & 8n) !== 0n) {
    throw new Error("DISCORD_BOT_PERMISSIONS muss eine Zahl ohne Administrator-Berechtigung sein.");
  }
  const teamPasswordHash = env.TEAM_PASSWORD_HASH || "";
  if (teamPasswordHash) parsePasswordHash(teamPasswordHash);
  return {
    host: env.HOST || "127.0.0.1",
    port,
    nodeEnv,
    publicOrigin,
    secureCookies: publicUrl.protocol === "https:",
    clientId,
    clientSecret,
    redirectUri,
    botClientId,
    botToken: env.DISCORD_BOT_TOKEN || "",
    botPermissions: permissions,
    teamPasswordHash,
    trustedProxyIps: new Set((env.TRUSTED_PROXY_IPS || "").split(",").map((ip) => ip.trim()).filter(Boolean))
  };
}

function parseCookies(req) {
  const result = new Map();
  for (const part of (req.headers.cookie || "").split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    result.set(part.slice(0, index).trim(), part.slice(index + 1).trim());
  }
  return result;
}

function safeCookieValue(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value) ? value : "";
}

function appendCookie(res, cookie) {
  const existing = res.getHeader("Set-Cookie");
  res.setHeader("Set-Cookie", existing ? [...existing, cookie] : [cookie]);
}

function makeCookie(config, name, value, maxAge) {
  const flags = ["Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAge}`];
  if (config.secureCookies) flags.push("Secure");
  return `${name}=${value}; ${flags.join("; ")}`;
}

function clearCookie(config, res, name) {
  appendCookie(res, makeCookie(config, name, "", 0));
}

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function applySecurityHeaders(res, secure) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Content-Security-Policy", "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'");
  if (secure) res.setHeader("Strict-Transport-Security", "max-age=31536000");
}

function sendJson(res, status, value) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  const body = value == null ? "" : JSON.stringify(value);
  res.setHeader("Content-Length", Buffer.byteLength(body));
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

function redirect(res, target, status = 303) {
  res.statusCode = status;
  res.setHeader("Location", target);
  res.setHeader("Cache-Control", "no-store");
  res.end();
}

async function readJson(req) {
  const contentType = req.headers["content-type"] || "";
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) throw Object.assign(new Error("Content-Type muss application/json sein."), { status: 415 });
  const declaredLength = Number(req.headers["content-length"] || 0);
  if (declaredLength > BODY_LIMIT) throw Object.assign(new Error("Anfrage ist zu groß."), { status: 413 });
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > BODY_LIMIT) throw Object.assign(new Error("Anfrage ist zu groß."), { status: 413 });
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("JSON muss ein Objekt sein.");
    return value;
  } catch {
    throw Object.assign(new Error("Ungültiger JSON-Anfrageinhalt."), { status: 400 });
  }
}

function getClientIp(req, trustedProxyIps) {
  const remoteAddress = req.socket.remoteAddress || "";
  if (trustedProxyIps.has(remoteAddress)) {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string") return forwarded.split(",")[0].trim();
  }
  return remoteAddress;
}

function createRateLimiter({ limit, windowMs }) {
  const attempts = new Map();
  return {
    check(key) {
      const now = Date.now();
      const entry = attempts.get(key);
      if (!entry || entry.expiresAt <= now) {
        attempts.set(key, { count: 1, expiresAt: now + windowMs });
        return { allowed: true, retryAfter: 0 };
      }
      if (entry.count >= limit) return { allowed: false, retryAfter: Math.ceil((entry.expiresAt - now) / 1000) };
      entry.count += 1;
      return { allowed: true, retryAfter: 0 };
    },
    clear(key) {
      attempts.delete(key);
    },
    prune(now) {
      for (const [key, value] of attempts) if (value.expiresAt <= now) attempts.delete(key);
    }
  };
}

async function parseDiscordResponse(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error("Discord hat eine ungültige Antwort geliefert."), { status: 502 });
  }
}

function createNexoraServer({ env = process.env, dataDir = DATA_DIR, fetchImpl = globalThis.fetch } = {}) {
  return (async () => {
    const config = loadConfig(env);
    if (typeof fetchImpl !== "function") throw new Error("Diese Node-Version benötigt eine globale fetch-Unterstützung.");
    await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
    let settings;
    try {
      settings = validateSettings(JSON.parse(await fs.readFile(path.join(dataDir, "site-settings.json"), "utf8")));
    } catch (error) {
      if (error.code !== "ENOENT") throw new Error(`Seiteneinstellungen konnten nicht geladen werden: ${error.message}`);
      settings = { ...SETTINGS_DEFAULTS };
      await fs.writeFile(path.join(dataDir, "site-settings.json"), `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    }

    const discordSessions = new Map();
    const teamSessions = new Map();
    const preSessions = new Map();
    const pendingOAuth = new Map();
    const botGuildCache = new Map();
    const teamLoginLimiter = createRateLimiter({ limit: 6, windowMs: 15 * 60 * 1000 });
    const oauthStartLimiter = createRateLimiter({ limit: 30, windowMs: 15 * 60 * 1000 });
    const preSessionLimiter = createRateLimiter({ limit: 40, windowMs: 15 * 60 * 1000 });
    const guildListLimiter = createRateLimiter({ limit: 10, windowMs: 60 * 1000 });
    const productionPrefix = config.secureCookies ? "__Host-nexora-" : "nexora_";
    const cookieNames = {
      discord: `${productionPrefix}session`,
      team: `${productionPrefix}team`,
      pre: `${productionPrefix}pre`
    };
    let writeQueue = Promise.resolve();

    function findSession(store, id) {
      const safeId = safeCookieValue(id);
      if (!safeId) return null;
      const session = store.get(safeId);
      if (!session) return null;
      if (session.expiresAt <= Date.now()) {
        store.delete(safeId);
        return null;
      }
      return { id: safeId, session };
    }

    function getPreSession(req, res) {
      const cookies = parseCookies(req);
      const existing = findSession(preSessions, cookies.get(cookieNames.pre));
      if (existing) return existing;
      const limit = preSessionLimiter.check(getClientIp(req, config.trustedProxyIps));
      if (!limit.allowed) {
        throw Object.assign(new Error("Zu viele Anfragen. Bitte versuche es später erneut."), { status: 429 });
      }
      if (preSessions.size >= 10000) {
        throw Object.assign(new Error("Derzeit sind zu viele Anmeldungen offen."), { status: 503 });
      }
      const id = randomToken();
      const session = { csrfToken: randomToken(), expiresAt: Date.now() + 10 * 60 * 1000 };
      preSessions.set(id, session);
      appendCookie(res, makeCookie(config, cookieNames.pre, id, 600));
      return { id, session };
    }

    function getScopedSession(req, scope) {
      const cookies = parseCookies(req);
      if (scope === "discord") return findSession(discordSessions, cookies.get(cookieNames.discord));
      if (scope === "team") return findSession(teamSessions, cookies.get(cookieNames.team));
      return null;
    }

    function getCsrfSession(req, res, scope) {
      const session = getScopedSession(req, scope);
      return session || getPreSession(req, res);
    }

    function requireOrigin(req) {
      if (req.headers.origin !== config.publicOrigin) throw Object.assign(new Error("Origin der Anfrage ist nicht erlaubt."), { status: 403 });
    }

    function requireCsrf(req, res, scope) {
      requireOrigin(req);
      const csrfSession = getCsrfSession(req, res, scope);
      if (!constantTimeEqual(req.headers["x-csrf-token"], csrfSession.session.csrfToken)) {
        throw Object.assign(new Error("CSRF-Prüfung fehlgeschlagen."), { status: 403 });
      }
      return csrfSession;
    }

    function createSession(store, details, lifetimeMs) {
      if (store.size >= 50000) throw Object.assign(new Error("Derzeit sind zu viele Sitzungen aktiv."), { status: 503 });
      const id = randomToken();
      const session = { ...details, csrfToken: randomToken(), expiresAt: Date.now() + lifetimeMs };
      store.set(id, session);
      return { id, session };
    }

    async function persistSettings(nextSettings) {
      const operation = writeQueue.then(async () => {
        const tempPath = path.join(dataDir, `site-settings-${randomToken()}.tmp`);
        await fs.writeFile(tempPath, `${JSON.stringify(nextSettings, null, 2)}\n`, { mode: 0o600, flag: "wx" });
        await fs.rename(tempPath, path.join(dataDir, "site-settings.json"));
        settings = nextSettings;
        return settings;
      });
      writeQueue = operation.then(() => undefined, () => undefined);
      return operation;
    }

    async function discordRequest(accessToken, apiPath, { bot = false } = {}) {
      const token = bot ? config.botToken : accessToken;
      try {
        return await fetchImpl(`${DISCORD_API}${apiPath}`, {
          headers: { Authorization: `${bot ? "Bot" : "Bearer"} ${token}`, Accept: "application/json" },
          signal: AbortSignal.timeout(10000)
        });
      } catch {
        throw Object.assign(new Error("Discord-API ist derzeit nicht erreichbar."), { status: 502 });
      }
    }

    async function exchangeOAuth(formValues) {
      const parameters = new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        ...formValues
      });
      if (formValues.grant_type === "authorization_code") parameters.set("redirect_uri", config.redirectUri);
      let response;
      try {
        response = await fetchImpl("https://discord.com/api/oauth2/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
          body: parameters,
          signal: AbortSignal.timeout(10000)
        });
      } catch {
        throw Object.assign(new Error("Discord OAuth ist derzeit nicht erreichbar."), { status: 502 });
      }
      const result = await parseDiscordResponse(response);
      if (!response.ok || !result || typeof result.access_token !== "string" || typeof result.expires_in !== "number" || result.expires_in <= 0) {
        throw Object.assign(new Error("Discord hat den OAuth-Code nicht akzeptiert."), { discordStatus: response.status });
      }
      return result;
    }

    async function refreshDiscordSession(session) {
      if (session.refreshPromise) return session.refreshPromise;
      if (!session.refreshToken) {
        throw Object.assign(new Error("Discord-Sitzung abgelaufen. Bitte melde dich erneut an."), { code: "DISCORD_SESSION_EXPIRED" });
      }
      session.refreshPromise = (async () => {
        let refreshed;
        try {
          refreshed = await exchangeOAuth({ grant_type: "refresh_token", refresh_token: session.refreshToken });
        } catch (error) {
          if (error.discordStatus === 400 || error.discordStatus === 401) {
            throw Object.assign(new Error("Discord-Sitzung abgelaufen. Bitte melde dich erneut an."), { code: "DISCORD_SESSION_EXPIRED" });
          }
          throw Object.assign(new Error("Discord-Token konnte nicht erneuert werden. Bitte versuche es erneut."), { status: 502 });
        }
        session.accessToken = refreshed.access_token;
        session.refreshToken = refreshed.refresh_token || session.refreshToken;
        session.accessExpiresAt = Date.now() + refreshed.expires_in * 1000;
      })();
      try {
        await session.refreshPromise;
      } finally {
        session.refreshPromise = null;
      }
    }

    async function getDiscordAccessToken(session) {
      if (session.accessExpiresAt <= Date.now() + 30000) await refreshDiscordSession(session);
      return session.accessToken;
    }

    async function getDiscordJson(session, apiPath) {
      let accessToken = await getDiscordAccessToken(session);
      let response = await discordRequest(accessToken, apiPath);
      if (response.status === 401 && session.refreshToken) {
        await refreshDiscordSession(session);
        accessToken = session.accessToken;
        response = await discordRequest(accessToken, apiPath);
      }
      if (response.status === 401) {
        throw Object.assign(new Error("Discord-Sitzung abgelaufen. Bitte melde dich erneut an."), { code: "DISCORD_SESSION_EXPIRED" });
      }
      const result = await parseDiscordResponse(response);
      if (!response.ok) throw Object.assign(new Error("Discord-Serverdaten konnten nicht geladen werden."), { status: 502 });
      return result;
    }

    async function isBotInGuild(guildId) {
      const cached = botGuildCache.get(guildId);
      if (cached && cached.expiresAt > Date.now()) return cached.value;
      const response = await discordRequest("", `/guilds/${guildId}?with_counts=false`, { bot: true });
      await response.arrayBuffer();
      let value;
      if (response.status === 404) value = false;
      else if (response.ok) value = true;
      else throw Object.assign(new Error("Die Bot-Installation konnte bei Discord nicht verifiziert werden."), { status: 502 });
      if (botGuildCache.size >= 10000) botGuildCache.delete(botGuildCache.keys().next().value);
      botGuildCache.set(guildId, { value, expiresAt: Date.now() + 60 * 1000 });
      return value;
    }

    async function getGuilds(session) {
      const guilds = await getDiscordJson(session, "/users/@me/guilds?limit=200");
      if (!Array.isArray(guilds)) throw new Error("Discord hat eine ungültige Serverliste geliefert.");
      const manageable = guilds.filter((guild) => {
        if (!guild || typeof guild.id !== "string" || !/^\d{15,22}$/.test(guild.id) || typeof guild.name !== "string") return false;
        if (guild.owner === true) return true;
        if (typeof guild.permissions !== "string" || !/^\d+$/.test(guild.permissions)) return false;
        const permissions = BigInt(guild.permissions);
        return (permissions & 8n) !== 0n || (permissions & 32n) !== 0n;
      });
      let index = 0;
      const results = new Array(manageable.length);
      const workers = Array.from({ length: Math.min(4, manageable.length) }, async () => {
        while (index < manageable.length) {
          const current = index++;
          const guild = manageable[current];
          results[current] = {
            id: guild.id,
            name: guild.name,
            botInstalled: config.botToken ? await isBotInGuild(guild.id) : null
          };
        }
      });
      await Promise.all(workers);
      return results;
    }

    async function revokeDiscordToken(session) {
      if (!config.clientId || !session.refreshToken) return;
      try {
        const response = await fetchImpl("https://discord.com/api/oauth2/token/revoke", {
          method: "POST",
          headers: {
            Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")}`,
            "Content-Type": "application/x-www-form-urlencoded"
          },
          body: new URLSearchParams({ token: session.refreshToken, token_type_hint: "refresh_token" }),
          signal: AbortSignal.timeout(5000)
        });
        await response.arrayBuffer();
        if (!response.ok) console.error(`Discord token revocation failed with HTTP ${response.status}.`);
      } catch {
        console.error("Discord token revocation could not reach Discord; the local session is already closed.");
      }
    }

    async function serveStatic(req, res, url) {
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.setHeader("Allow", "GET, HEAD");
        sendError(res, 405, "Methode nicht erlaubt.");
        return;
      }
      const entry = PUBLIC_FILES.get(url.pathname);
      if (!entry) {
        sendError(res, 404, "Seite nicht gefunden.");
        return;
      }
      const [filename, contentType] = entry;
      let body = await fs.readFile(path.join(__dirname, filename));
      if (contentType.startsWith("text/html")) {
        const html = body.toString("utf8").replace(
          /(<meta name="nexora-backend-url" content=")[^"]*(" \/>)/,
          `$1${config.publicOrigin}$2`
        );
        body = Buffer.from(html);
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", contentType.startsWith("text/html") ? "no-store" : "no-cache");
      res.setHeader("Content-Length", body.length);
      res.end(req.method === "HEAD" ? undefined : body);
    }

    async function handleRequest(req, res) {
      applySecurityHeaders(res, config.secureCookies);
      const url = new URL(req.url, config.publicOrigin);
      if (url.pathname === "/auth/discord" && req.method === "GET") {
        if (!config.clientId || !config.clientSecret) {
          sendError(res, 503, "Discord OAuth ist auf diesem Server noch nicht eingerichtet.");
          return;
        }
        const ip = getClientIp(req, config.trustedProxyIps);
        const rateLimit = oauthStartLimiter.check(ip);
        if (!rateLimit.allowed) {
          res.setHeader("Retry-After", String(rateLimit.retryAfter));
          sendError(res, 429, "Zu viele OAuth-Anfragen. Bitte versuche es später erneut.");
          return;
        }
        if (pendingOAuth.size >= 10000) {
          sendError(res, 503, "Derzeit sind zu viele Anmeldungen offen. Bitte versuche es später erneut.");
          return;
        }
        const preSession = getPreSession(req, res);
        const state = crypto.randomBytes(32).toString("base64url");
        pendingOAuth.set(state, { preSessionId: preSession.id, expiresAt: Date.now() + 5 * 60 * 1000 });
        const authorization = new URL(`${DISCORD_OAUTH}/authorize`);
        authorization.search = new URLSearchParams({
          client_id: config.clientId,
          redirect_uri: config.redirectUri,
          response_type: "code",
          scope: "identify guilds",
          state
        });
        redirect(res, authorization.toString(), 302);
        return;
      }

      if (url.pathname === "/auth/discord/callback" && req.method === "GET") {
        if (url.searchParams.has("error")) {
          const deniedState = url.searchParams.get("state") || "";
          const pending = pendingOAuth.get(deniedState);
          const preSession = findSession(preSessions, parseCookies(req).get(cookieNames.pre));
          if (pending && preSession && pending.preSessionId === preSession.id) pendingOAuth.delete(deniedState);
          clearCookie(config, res, cookieNames.pre);
          redirect(res, "/?auth=failed");
          return;
        }
        const state = url.searchParams.get("state") || "";
        const code = url.searchParams.get("code") || "";
        const pending = pendingOAuth.get(state);
        const preSession = findSession(preSessions, parseCookies(req).get(cookieNames.pre));
        if (!pending || pending.expiresAt <= Date.now() || !preSession || pending.preSessionId !== preSession.id ||
            !/^[A-Za-z0-9_-]{43}$/.test(state) || code.length < 1 || code.length > 2048 || /[\u0000-\u0020]/.test(code) ||
            !config.clientId || !config.clientSecret) {
          clearCookie(config, res, cookieNames.pre);
          redirect(res, "/?auth=failed");
          return;
        }
        pendingOAuth.delete(state);
        try {
          const token = await exchangeOAuth({ grant_type: "authorization_code", code });
          const profileResponse = await fetchImpl(`${DISCORD_API}/users/@me`, {
            headers: { Authorization: `Bearer ${token.access_token}`, Accept: "application/json" },
            signal: AbortSignal.timeout(10000)
          });
          const profile = await parseDiscordResponse(profileResponse);
          if (!profileResponse.ok || typeof profile?.id !== "string" || typeof profile?.username !== "string") {
            throw new Error("Discord-Profil konnte nicht bestätigt werden.");
          }
          const created = createSession(discordSessions, {
            csrfToken: randomToken(),
            user: { id: profile.id, username: profile.global_name || profile.username },
            accessToken: token.access_token,
            refreshToken: typeof token.refresh_token === "string" ? token.refresh_token : "",
            accessExpiresAt: Date.now() + token.expires_in * 1000
          }, 8 * 60 * 60 * 1000);
          const previousSession = getScopedSession(req, "discord");
          if (previousSession) {
            discordSessions.delete(previousSession.id);
            void revokeDiscordToken(previousSession.session);
          }
          preSessions.delete(preSession.id);
          clearCookie(config, res, cookieNames.pre);
          appendCookie(res, makeCookie(config, cookieNames.discord, created.id, 8 * 60 * 60));
          redirect(res, "/");
        } catch (error) {
          console.error("Discord OAuth callback failed:", error.message);
          clearCookie(config, res, cookieNames.pre);
          redirect(res, "/?auth=failed");
        }
        return;
      }

      if (url.pathname === "/auth/discord/invite" && req.method === "GET") {
        if (!config.botClientId) {
          sendError(res, 503, "Die Discord-Bot-Anwendung ist auf diesem Server noch nicht eingerichtet.");
          return;
        }
        const invite = new URL(`${DISCORD_OAUTH}/authorize`);
        invite.search = new URLSearchParams({
          client_id: config.botClientId,
          scope: "bot applications.commands",
          permissions: config.botPermissions,
          integration_type: "0"
        });
        redirect(res, invite.toString(), 302);
        return;
      }

      if (url.pathname === "/api/health" && req.method === "GET") {
        sendJson(res, 200, {
          status: "ok",
          discordOAuthReady: Boolean(config.clientId && config.clientSecret),
          teamLoginReady: Boolean(config.teamPasswordHash),
          botInviteReady: Boolean(config.botClientId),
          botStatusReady: Boolean(config.botToken)
        });
        return;
      }

      if (url.pathname === "/api/csrf" && req.method === "GET") {
        const scope = url.searchParams.get("scope");
        if (!["discord", "team"].includes(scope)) {
          sendError(res, 400, "CSRF-Bereich muss discord oder team sein.");
          return;
        }
        const session = getCsrfSession(req, res, scope);
        sendJson(res, 200, { csrfToken: session.session.csrfToken });
        return;
      }

      if (url.pathname === "/api/session" && req.method === "GET") {
        const cookies = parseCookies(req);
        const entry = findSession(discordSessions, cookies.get(cookieNames.discord));
        if (!entry) {
          if (cookies.has(cookieNames.discord)) clearCookie(config, res, cookieNames.discord);
          sendJson(res, 200, { authenticated: false });
          return;
        }
        sendJson(res, 200, { authenticated: true, user: entry.session.user });
        return;
      }

      if (url.pathname === "/api/guilds" && req.method === "GET") {
        const entry = findSession(discordSessions, parseCookies(req).get(cookieNames.discord));
        if (!entry) {
          sendError(res, 401, "Bitte melde dich mit Discord an.");
          return;
        }
        const limit = guildListLimiter.check(entry.id);
        if (!limit.allowed) {
          res.setHeader("Retry-After", String(limit.retryAfter));
          sendError(res, 429, "Serverliste wird zu häufig aktualisiert. Bitte warte kurz.");
          return;
        }
        try {
          sendJson(res, 200, { guilds: await getGuilds(entry.session) });
        } catch (error) {
          if (error.code === "DISCORD_SESSION_EXPIRED") {
            discordSessions.delete(entry.id);
            clearCookie(config, res, cookieNames.discord);
            sendError(res, 401, error.message);
          } else {
            throw error;
          }
        }
        return;
      }

      if (url.pathname === "/api/site-settings" && req.method === "GET") {
        sendJson(res, 200, { settings });
        return;
      }

      if (url.pathname === "/api/team/session" && req.method === "GET") {
        const entry = findSession(teamSessions, parseCookies(req).get(cookieNames.team));
        if (!entry && parseCookies(req).has(cookieNames.team)) clearCookie(config, res, cookieNames.team);
        sendJson(res, 200, { authenticated: !!entry });
        return;
      }

      if (url.pathname === "/api/team/login" && req.method === "POST") {
        const csrfSession = requireCsrf(req, res, "team");
        if (!config.teamPasswordHash) {
          sendError(res, 503, "Der TEAM-Passworthash ist auf diesem Server nicht eingerichtet.");
          return;
        }
        const ip = getClientIp(req, config.trustedProxyIps);
        const limit = teamLoginLimiter.check(ip);
        if (!limit.allowed) {
          res.setHeader("Retry-After", String(limit.retryAfter));
          sendError(res, 429, "Zu viele Anmeldeversuche. Bitte warte und versuche es später erneut.");
          return;
        }
        const body = await readJson(req);
        let valid = await verifyTeamPassword(body.password, config.teamPasswordHash);
        valid = valid && [...body.password].length >= 12;
        if (!valid) {
          sendError(res, 401, "TEAM-Anmeldung fehlgeschlagen.");
          return;
        }
        teamLoginLimiter.clear(ip);
        preSessions.delete(csrfSession.id);
        const previousSession = getScopedSession(req, "team");
        if (previousSession) teamSessions.delete(previousSession.id);
        clearCookie(config, res, cookieNames.pre);
        const created = createSession(teamSessions, {}, 4 * 60 * 60 * 1000);
        appendCookie(res, makeCookie(config, cookieNames.team, created.id, 4 * 60 * 60));
        sendJson(res, 200, { authenticated: true });
        return;
      }

      if (url.pathname === "/api/team/settings" && req.method === "GET") {
        const entry = findSession(teamSessions, parseCookies(req).get(cookieNames.team));
        if (!entry) {
          sendError(res, 401, "TEAM-Anmeldung erforderlich.");
          return;
        }
        sendJson(res, 200, { settings });
        return;
      }

      if (url.pathname === "/api/team/settings" && req.method === "PUT") {
        requireOrigin(req);
        const entry = findSession(teamSessions, parseCookies(req).get(cookieNames.team));
        if (!entry) {
          sendError(res, 401, "TEAM-Anmeldung erforderlich.");
          return;
        }
        requireCsrf(req, res, "team");
        const body = await readJson(req);
        let nextSettings;
        try {
          nextSettings = validateSettings(body.settings);
        } catch (error) {
          sendError(res, 400, error.message);
          return;
        }
        await persistSettings(nextSettings);
        sendJson(res, 200, { settings: nextSettings });
        return;
      }

      if (url.pathname === "/api/team/logout" && req.method === "POST") {
        requireOrigin(req);
        const entry = findSession(teamSessions, parseCookies(req).get(cookieNames.team));
        if (!entry) {
          sendError(res, 401, "TEAM-Anmeldung erforderlich.");
          return;
        }
        requireCsrf(req, res, "team");
        teamSessions.delete(entry.id);
        clearCookie(config, res, cookieNames.team);
        sendJson(res, 200, { authenticated: false });
        return;
      }

      if (url.pathname === "/api/logout" && req.method === "POST") {
        requireOrigin(req);
        const entry = findSession(discordSessions, parseCookies(req).get(cookieNames.discord));
        if (!entry) {
          sendError(res, 401, "Discord-Anmeldung erforderlich.");
          return;
        }
        requireCsrf(req, res, "discord");
        discordSessions.delete(entry.id);
        clearCookie(config, res, cookieNames.discord);
        sendJson(res, 200, { authenticated: false });
        void revokeDiscordToken(entry.session);
        return;
      }

      if (url.pathname.startsWith("/api/")) {
        if (req.method !== "GET" && req.method !== "POST" && req.method !== "PUT") {
          res.setHeader("Allow", "GET, POST, PUT");
          sendError(res, 405, "Methode nicht erlaubt.");
        } else {
          sendError(res, 404, "API-Endpunkt nicht gefunden.");
        }
        return;
      }

      await serveStatic(req, res, url);
    }

    const server = http.createServer((req, res) => {
      void handleRequest(req, res).catch((error) => {
        const status = error.status || 500;
        if (status >= 500) console.error("NEXORA request failed:", error.message);
        if (!res.headersSent) sendError(res, status, error.status ? error.message : "Interner Serverfehler.");
        else res.destroy();
      });
    });

    const cleanup = setInterval(() => {
      const now = Date.now();
      for (const store of [discordSessions, teamSessions, preSessions, pendingOAuth]) {
        for (const [key, value] of store) if (value.expiresAt <= now) store.delete(key);
      }
      teamLoginLimiter.prune(now);
      oauthStartLimiter.prune(now);
      preSessionLimiter.prune(now);
      guildListLimiter.prune(now);
      for (const [key, value] of botGuildCache) if (value.expiresAt <= now) botGuildCache.delete(key);
    }, 60 * 1000);
    cleanup.unref();
    server.on("close", () => clearInterval(cleanup));
    server.requestTimeout = 30 * 1000;
    server.headersTimeout = 10 * 1000;
    server.keepAliveTimeout = 5 * 1000;
    server.maxHeadersCount = 100;
    server.nexoraConfig = config;
    return server;
  })();
}

if (require.main === module) {
  createNexoraServer().then((server) => {
    server.listen(server.nexoraConfig.port, server.nexoraConfig.host, () => {
      console.log(`NEXORA server listening at ${server.nexoraConfig.publicOrigin}`);
      if (!server.nexoraConfig.clientId) console.warn("Discord OAuth is not configured.");
      if (!server.nexoraConfig.teamPasswordHash) console.warn("TEAM login is not configured.");
      if (!server.nexoraConfig.botToken) console.warn("Bot installation status is not configured.");
    });
  }).catch((error) => {
    console.error("NEXORA server could not start:", error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  createNexoraServer,
  createTeamPasswordHash,
  validateSettings,
  verifyTeamPassword
};

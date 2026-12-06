"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { after, test } = require("node:test");
const {
  createNexoraServer,
  createTeamPasswordHash,
  validateSettings,
  verifyTeamPassword
} = require("../server");

const testDataDir = path.join(__dirname, ".test-data");
const testPassword = "test-only-passphrase-2026";
const publicOrigin = "http://127.0.0.1";

after(async () => {
  await fs.rm(testDataDir, { recursive: true, force: true });
});

function cookiesFrom(response) {
  if (typeof response.headers.getSetCookie === "function") return response.headers.getSetCookie();
  const cookie = response.headers.get("set-cookie");
  return cookie ? [cookie] : [];
}

function cookiePair(setCookie, name) {
  const pair = setCookie.split(";")[0];
  assert.ok(pair.startsWith(`${name}=`), `expected cookie ${name}`);
  return pair;
}

test("settings validation rejects unsafe or incomplete editor payloads", () => {
  const defaults = {
    heroTitle: "NEXORA",
    heroLead: "Community",
    ctaText: "Start",
    moduleTitle: "Modules",
    accent: "#845cff",
    accentTwo: "#4da5ff",
    density: "normal",
    showPricing: true,
    showChangelog: true,
    showSupport: true
  };
  assert.equal(validateSettings(defaults).heroTitle, "NEXORA");
  assert.throws(() => validateSettings({ ...defaults, accent: "red" }), /Hex-Farbe/);
  assert.throws(() => validateSettings({ ...defaults, showSupport: "yes" }), /Boolean/);
  assert.throws(() => validateSettings(JSON.parse(JSON.stringify({ ...defaults, unexpected: true }))), /Unbekannte Einstellung/);
});

test("TEAM password hashes use scrypt and compare without storing the password", async () => {
  const hash = await createTeamPasswordHash(testPassword);
  assert.match(hash, /^scrypt\$32768\$8\$1\$/);
  assert.equal(await verifyTeamPassword(testPassword, hash), true);
  assert.equal(await verifyTeamPassword("incorrect-test-passphrase", hash), false);
  await assert.rejects(createTeamPasswordHash("short"), { message: /mindestens 12 Zeichen/ });
});

test("OAuth, isolated sessions, guild permissions, and published TEAM settings work end to end", async (t) => {
  const passwordHash = await createTeamPasswordHash(testPassword);
  const discordCalls = [];
  const mockDiscordFetch = async (input, options = {}) => {
    const url = new URL(input);
    discordCalls.push({ url, options });
    if (url.pathname.endsWith("/api/oauth2/token/revoke")) return new Response("", { status: 200 });
    if (url.pathname.endsWith("/api/oauth2/token")) {
      return Response.json({
        access_token: "mock-discord-access-token",
        refresh_token: "mock-discord-refresh-token",
        token_type: "Bearer",
        expires_in: 3600
      });
    }
    if (url.pathname.endsWith("/users/@me")) return Response.json({ id: "123456789012345678", username: "Nexora Tester" });
    if (url.pathname.endsWith("/users/@me/guilds")) {
      return Response.json([
        { id: "123456789012345678", name: "Managed server", owner: false, permissions: "32" },
        { id: "223456789012345678", name: "Read-only server", owner: false, permissions: "1024" }
      ]);
    }
    if (url.pathname === "/api/v10/guilds/123456789012345678") return Response.json({ id: "123456789012345678" });
    throw new Error(`Unexpected mock Discord request: ${url.pathname}`);
  };
  const server = await createNexoraServer({
    env: {
      NODE_ENV: "test",
      HOST: "127.0.0.1",
      PORT: "0",
      PUBLIC_ORIGIN: publicOrigin,
      DISCORD_CLIENT_ID: "123456789012345678",
      DISCORD_CLIENT_SECRET: "test-only-client-secret",
      DISCORD_BOT_TOKEN: "test-only-bot-token",
      TEAM_PASSWORD_HASH: passwordHash
    },
    dataDir: testDataDir,
    fetchImpl: mockDiscordFetch
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const home = await fetch(baseUrl);
  assert.equal(home.status, 200);
  const homeHtml = await home.text();
  assert.match(homeHtml, /name="nexora-backend-url" content="http:\/\/127\.0\.0\.1"/);
  assert.match(homeHtml, /href="dashboard\.html"/);
  assert.match(homeHtml, /class="team-dashboard-link" href="dashboard\.html"/);
  assert.equal(home.headers.get("content-security-policy")?.includes("frame-ancestors 'none'"), true);
  const dashboard = await fetch(`${baseUrl}/dashboard.html`);
  assert.equal(dashboard.status, 200);
  const dashboardHtml = await dashboard.text();
  assert.match(dashboardHtml, /Öffentliche Vorschau/);
  assert.doesNotMatch(dashboardHtml, /discord-login|<form/i);
  assert.equal((await fetch(`${baseUrl}/dashboard.css`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/dashboard.js`)).status, 200);

  const oauthStart = await fetch(`${baseUrl}/auth/discord`, { redirect: "manual" });
  assert.equal(oauthStart.status, 302);
  const authorization = new URL(oauthStart.headers.get("location"));
  assert.equal(authorization.hostname, "discord.com");
  assert.equal(authorization.searchParams.get("scope"), "identify guilds");
  const preCookie = cookiePair(cookiesFrom(oauthStart)[0], "nexora_pre");
  const state = authorization.searchParams.get("state");

  const callback = await fetch(`${baseUrl}/auth/discord/callback?${new URLSearchParams({ state, code: "mock-code" })}`, {
    headers: { cookie: preCookie },
    redirect: "manual"
  });
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get("location"), "/");
  const discordCookie = cookiePair(cookiesFrom(callback).find((cookie) => cookie.startsWith("nexora_session=")), "nexora_session");

  const discordSession = await fetch(`${baseUrl}/api/session`, { headers: { cookie: discordCookie } });
  assert.deepEqual(await discordSession.json(), {
    authenticated: true,
    user: { id: "123456789012345678", username: "Nexora Tester" }
  });
  const guildResponse = await fetch(`${baseUrl}/api/guilds`, { headers: { cookie: discordCookie } });
  assert.deepEqual(await guildResponse.json(), {
    guilds: [{ id: "123456789012345678", name: "Managed server", botInstalled: true }]
  });

  const csrfResponse = await fetch(`${baseUrl}/api/csrf?scope=team`);
  const preTeamCookie = cookiePair(cookiesFrom(csrfResponse)[0], "nexora_pre");
  const csrfToken = (await csrfResponse.json()).csrfToken;
  const noCsrf = await fetch(`${baseUrl}/api/team/login`, {
    method: "POST",
    headers: {
      cookie: preTeamCookie,
      origin: publicOrigin,
      "content-type": "application/json"
    },
    body: JSON.stringify({ password: testPassword })
  });
  assert.equal(noCsrf.status, 403);
  const wrongOrigin = await fetch(`${baseUrl}/api/team/login`, {
    method: "POST",
    headers: {
      cookie: preTeamCookie,
      origin: "https://attacker.example",
      "content-type": "application/json",
      "x-csrf-token": csrfToken
    },
    body: JSON.stringify({ password: testPassword })
  });
  assert.equal(wrongOrigin.status, 403);

  const wrongPassword = await fetch(`${baseUrl}/api/team/login`, {
    method: "POST",
    headers: {
      cookie: preTeamCookie,
      origin: publicOrigin,
      "content-type": "application/json",
      "x-csrf-token": csrfToken
    },
    body: JSON.stringify({ password: "incorrect-test-passphrase" })
  });
  assert.equal(wrongPassword.status, 401);

  const teamLogin = await fetch(`${baseUrl}/api/team/login`, {
    method: "POST",
    headers: {
      cookie: preTeamCookie,
      origin: publicOrigin,
      "content-type": "application/json",
      "x-csrf-token": csrfToken
    },
    body: JSON.stringify({ password: testPassword })
  });
  assert.equal(teamLogin.status, 200);
  const teamCookie = cookiePair(cookiesFrom(teamLogin).find((cookie) => cookie.startsWith("nexora_team=")), "nexora_team");
  assert.deepEqual(await (await fetch(`${baseUrl}/api/team/session`, { headers: { cookie: teamCookie } })).json(), { authenticated: true });

  const teamCsrfResponse = await fetch(`${baseUrl}/api/csrf?scope=team`, { headers: { cookie: teamCookie } });
  const teamCsrfToken = (await teamCsrfResponse.json()).csrfToken;
  const existingSettings = await (await fetch(`${baseUrl}/api/team/settings`, { headers: { cookie: teamCookie } })).json();
  const updatedSettings = { ...existingSettings.settings, heroTitle: "NEXORA Team Update" };
  const noSaveCsrf = await fetch(`${baseUrl}/api/team/settings`, {
    method: "PUT",
    headers: { cookie: teamCookie, origin: publicOrigin, "content-type": "application/json" },
    body: JSON.stringify({ settings: updatedSettings })
  });
  assert.equal(noSaveCsrf.status, 403);
  const saveResponse = await fetch(`${baseUrl}/api/team/settings`, {
    method: "PUT",
    headers: {
      cookie: teamCookie,
      origin: publicOrigin,
      "content-type": "application/json",
      "x-csrf-token": teamCsrfToken
    },
    body: JSON.stringify({ settings: updatedSettings })
  });
  assert.equal(saveResponse.status, 200);
  assert.equal((await saveResponse.json()).settings.heroTitle, "NEXORA Team Update");
  assert.equal((await (await fetch(`${baseUrl}/api/site-settings`)).json()).settings.heroTitle, "NEXORA Team Update");

  const savedFile = await fs.readFile(path.join(testDataDir, "site-settings.json"), "utf8");
  assert.match(savedFile, /NEXORA Team Update/);
  assert.equal(savedFile.includes(testPassword), false);
  assert.equal(savedFile.includes(passwordHash), false);
  assert.equal(savedFile.includes("mock-discord-access-token"), false);
  const logoutCsrfResponse = await fetch(`${baseUrl}/api/csrf?scope=team`, { headers: { cookie: teamCookie } });
  const logoutCsrfToken = (await logoutCsrfResponse.json()).csrfToken;
  const logout = await fetch(`${baseUrl}/api/team/logout`, {
    method: "POST",
    headers: { cookie: teamCookie, origin: publicOrigin, "x-csrf-token": logoutCsrfToken }
  });
  assert.equal(logout.status, 200);
  assert.deepEqual(await (await fetch(`${baseUrl}/api/team/session`, { headers: { cookie: teamCookie } })).json(), { authenticated: false });

  const discordCsrfResponse = await fetch(`${baseUrl}/api/csrf?scope=discord`, { headers: { cookie: discordCookie } });
  const discordCsrfToken = (await discordCsrfResponse.json()).csrfToken;
  const discordLogout = await fetch(`${baseUrl}/api/logout`, {
    method: "POST",
    headers: { cookie: discordCookie, origin: publicOrigin, "x-csrf-token": discordCsrfToken }
  });
  assert.equal(discordLogout.status, 200);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(discordCalls.some(({ url }) => url.pathname.endsWith("/api/oauth2/token/revoke")));
});

test("backend fails closed when credentials or CSRF protections are absent", async (t) => {
  const server = await createNexoraServer({
    env: {
      NODE_ENV: "test",
      HOST: "127.0.0.1",
      PORT: "0",
      PUBLIC_ORIGIN: publicOrigin
    },
    dataDir: testDataDir
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const oauth = await fetch(`${baseUrl}/auth/discord`);
  assert.equal(oauth.status, 503);
  const health = await (await fetch(`${baseUrl}/api/health`)).json();
  assert.deepEqual(health, {
    status: "ok",
    discordOAuthReady: false,
    teamLoginReady: false,
    botInviteReady: false,
    botStatusReady: false
  });
  const teamSettings = await fetch(`${baseUrl}/api/team/settings`);
  assert.equal(teamSettings.status, 401);
});

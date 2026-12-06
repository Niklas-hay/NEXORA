# NEXORA Backend und Deployment

Dieses Repository enthält einen eigenständigen Node.js-Backendserver ohne externe Laufzeit-Abhängigkeiten. Er liefert die NEXORA-Seite unter derselben Origin aus, stellt Discord-OAuth- und Serverlisten-Endpunkte bereit, verwaltet getrennte Discord- und TEAM-Sitzungen und speichert TEAM-Webseiteneinstellungen serverseitig. `/dashboard.html` ist eine öffentliche Vorschau ohne Anmeldung. Sie zeigt keine privaten Discord-Daten; Serververwaltung, Live-Statistiken, Logs, Modulsteuerung und Abrechnung bleiben deaktiviert, bis dafür echte Backend- und Bot-Endpunkte vorhanden sind. **Bot-Moderation, Nachrichten und andere Bot-Kommandos sind weiterhin nicht implementiert.** Die Oberfläche erfindet dafür keine Aktionen.

## Lokal starten

Voraussetzung ist Node.js 22 oder neuer. Im NEXORA-Ordner:

1. `.env.example` nach `.env` kopieren. Auf Windows PowerShell: `Copy-Item .env.example .env`.
2. Für einen TEAM-Zugang `npm run hash-password` aus einem interaktiven Terminal starten. Das Tool liest das Passwort ohne Echo ein und gibt einen `TEAM_PASSWORD_HASH` aus. Den Hash in die lokale `.env` übertragen; niemals das Klartextpasswort oder den Hash in Git einchecken.
3. Für Discord OAuth `DISCORD_CLIENT_ID` und `DISCORD_CLIENT_SECRET` in der Server-Umgebung setzen. Im Discord Developer Portal als Redirect URI exakt `http://localhost:3000/auth/discord/callback` registrieren.
4. `node --env-file=.env server.js` starten und `http://localhost:3000` öffnen.

`npm test` führt die integrierten Backend- und End-to-End-Tests aus. `.env`, Laufzeitdaten und Testdaten sind per `.gitignore` ausgeschlossen. Seiteneinstellungen werden in `data/site-settings.json` gespeichert; Tokens und Sitzungen werden nicht dort gespeichert.

## Produktion

Webseite und API müssen dieselbe HTTPS-Origin haben. Der Node-Server kann die Seite direkt ausliefern; alternativ kann ein eigener Reverse Proxy unter derselben Origin HTTPS terminieren und `/auth/*` sowie `/api/*` an Node weiterleiten. GitHub Pages allein kann weder diese API noch sichere Sitzungen bereitstellen. Auf GitHub Pages funktioniert daher nur die öffentliche Dashboard-Vorschau; Backend-Status, Serverdaten und Änderungen sind dort nicht verbunden. Bei getrennter Frontend-/API-Origin muss die Integration über einen Same-Origin-Proxy erfolgen; offene Cross-Origin-Cookies oder pauschales CORS werden nicht unterstützt.

Setze `NODE_ENV=production`, `PUBLIC_ORIGIN=https://deine-domain.example` und alle benötigten Secrets nur im Secret Store des Hosts. Hinter einem selbst betriebenen Reverse Proxy muss `TRUSTED_PROXY_IPS` die exakten Proxy-IP-Adressen enthalten, damit IP-basierte TEAM-Limits die geprüfte Client-IP verwenden; ohne vertrauenswürdigen Proxy bleibt die direkte Socket-IP maßgeblich. Setze `HOST=0.0.0.0` nur, wenn der Server durch Firewall/Reverse Proxy geschützt ist.

Discord-Anwendungs-ID, Client-Secret, Bot-Token und TEAM-Passworthash gehören **ausschließlich** in die Backend-Umgebung. Der Server verwendet scrypt mit zufälligem Salt und serverseitiger Prüfung; er speichert nie das TEAM-Klartextpasswort. OAuth-Zugriffstokens bleiben ausschließlich in serverseitigem Arbeitsspeicher. OAuth-`state`, kurzlebige Tokens, Eingabegrenzen, Same-Origin-Prüfungen, CSRF-Token, `HttpOnly`-Cookies, Security-Header und ein Login-Limit sind implementiert. In Produktion werden `Secure`-Cookies und HSTS gesetzt.

Sitzungen und OAuth-Tokens liegen im Arbeitsspeicher und verfallen spätestens nach acht Stunden (TEAM nach vier Stunden); ein Serverneustart meldet alle Nutzer ab. Das JSON-Dateisystem ist für einen einzelnen Serverprozess gedacht. Mehrere Replikate benötigen eine gemeinsame transaktionale Datenbank und einen geteilten Session-Store; diese werden hier absichtlich nicht vorgetäuscht.

`DISCORD_BOT_CLIENT_ID` steuert den Einladungslink und fällt standardmäßig auf die Discord-Anwendungs-ID zurück. `DISCORD_BOT_PERMISSIONS` ist standardmäßig `0`; der Server lehnt das Administrator-Bit ab. Gewähre nur die Rechte, die dein Bot tatsächlich benötigt. `DISCORD_BOT_TOKEN` ist optional und wird nur zur Prüfung verwendet, ob der Bot einem Server beigetreten ist. Ohne Token zeigt die Serverliste diesen Status ausdrücklich als unbekannt.

## API-Vertrag

Alle erfolgreichen JSON-Endpunkte antworten mit `Content-Type: application/json`. Fehler liefern einen HTTP-Fehlerstatus und `{ "error": "..." }`. Schreibzugriffe müssen sowohl eine passende `Origin` als auch das CSRF-Token der jeweiligen Sitzung enthalten.

| Methode und Pfad | Verhalten |
|---|---|
| `GET /auth/discord` | Startet Discord OAuth mit `identify guilds` und kurzlebigem, sitzungsgebundenem `state`. |
| `GET /auth/discord/callback` | Prüft `state`, tauscht den Code serverseitig ein und setzt das HttpOnly-Sitzungs-Cookie. |
| `GET /auth/discord/invite` | Leitet zum Bot-Einladevorgang mit den serverseitig konfigurierten Berechtigungen weiter; kein Administratorrecht. |
| `GET /api/health` | Zeigt Status und ob OAuth, TEAM-Login, Bot-Einladung und Bot-Statusprüfung konfiguriert sind; keine Secret-Werte. |
| `GET /api/csrf?scope=discord` oder `?scope=team` | Gibt ein sitzungsgebundenes `{ "csrfToken": "..." }` zurück; für noch nicht angemeldete TEAM-Nutzer wird eine kurzlebige Voranmeldung verwendet. |
| `GET /api/session` | Gibt `{ "authenticated": true, "user": { "id": "...", "username": "..." } }` oder `{ "authenticated": false }` zurück. |
| `GET /api/guilds` | Gibt Server zurück, bei denen der Nutzer Owner oder zum Verwalten berechtigt ist: `{ "guilds": [{ "id": "...", "name": "...", "botInstalled": true }] }`. `botInstalled` ist `null`, wenn keine Bot-Prüfung konfiguriert ist. |
| `POST /api/logout` | Prüft Discord-Sitzung, Origin und CSRF, beendet die Sitzung und widerruft den OAuth-Refresh-Token bei Discord. |
| `GET /api/team/session` | Gibt `{ "authenticated": true/false }` für die separate TEAM-Sitzung zurück. |
| `POST /api/team/login` | Prüft `{ "password": "..." }` gegen `TEAM_PASSWORD_HASH`, Origin, CSRF und ein Limit von sechs Versuchen je IP in 15 Minuten. |
| `GET /api/team/settings` | Gibt `{ "settings": { ... } }` nur für eine gültige TEAM-Sitzung zurück. |
| `PUT /api/team/settings` | Prüft TEAM-Sitzung, Origin, CSRF, Feldtypen und Längen; schreibt die Einstellungen atomar auf den Server und gibt sie zurück. |
| `POST /api/team/logout` | Prüft TEAM-Sitzung, Origin und CSRF und beendet die TEAM-Sitzung. |
| `GET /api/site-settings` | Gibt die veröffentlichten Seiteneinstellungen ohne private Daten zurück. |

`settings` enthält `heroTitle`, `heroLead`, `ctaText`, `moduleTitle`, `accent`, `accentTwo`, `density`, `showPricing`, `showChangelog` und `showSupport`. Farben müssen `#RRGGBB`, `density` muss `normal` oder `compact`, Abschnittsschalter müssen Boolean-Werte sein. Textlängen werden im Backend unabhängig validiert. `data/site-settings.json` enthält nur veröffentlichte Website-Einstellungen.

## Funktionsgrenze

OAuth und TEAM-Persistenz sind implementiert, müssen aber vor öffentlichem Betrieb mit den eigenen Discord-/Hosting-Einstellungen konfiguriert werden. Bot-Einladung und Serverlisten funktionieren nur mit passenden Anwendungsdaten; der Installationsstatus braucht zusätzlich den Bot-Token. Im Projekt existieren weiterhin keine geprüften Moderations-, Nachrichten- oder sonstigen Bot-Steuerungs-Endpunkte. Eine sichere Ende-zu-Ende-Botsteuerung kann erst ergänzt werden, wenn diese Funktionen und deren Berechtigungen konkret festgelegt und serverseitig implementiert sind.

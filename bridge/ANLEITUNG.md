# NEXORA-Bridge – Anleitung für den Bot-Besitzer

Damit funktioniert das Live-Dashboard auf **https://niklas-hay.github.io/NEXORA/dashboard.html**:
Anmelden mit Discord, Module an/aus, Einstellungen, Tickets, Bewerbungen, Events, Mod-Logs, Rangliste und Ankündigungen.

Der Bot braucht **keinen offenen Port** und **keine eigene Domain**. Er verbindet sich selbst nach draußen zur Bridge.
Es werden **keine Token** in die Webseite oder ins Repo geschrieben.

## 1. Datei hinzufügen

`nexora_bridge.py` in den Bot-Ordner legen (neben `dashboard.py`).
Sie braucht nur `aiohttp` – das ist durch discord.py schon installiert.

## 2. Beim Start laden

In der Main-Datei – dort, wo auch `dashboard.py` gestartet wird – **eine** dieser Möglichkeiten:

```python
# a) als Erweiterung (z. B. in setup_hook):
await bot.load_extension("nexora_bridge")

# b) oder direkt:
import nexora_bridge
nexora_bridge.start()   # in einer laufenden asyncio-Schleife aufrufen
```

## 3. Zeilen in der `.env` ergänzen

Die genauen Werte zeigt die App **CORE Host** (Karte „Dashboard-Backend“ → NEXORA → „.env-Zeilen“).
Es sind diese Zeilen:

```
API_ENABLED=true
API_HOST=127.0.0.1
API_PORT=8080
API_KEY=...
BRIDGE_URL=https://nexora-api.<name>.workers.dev
BRIDGE_AGENT_TOKEN=...
```

Gibt es `API_ENABLED`, `API_HOST`, `API_PORT` oder `API_KEY` schon, die bestehenden Zeilen **ersetzen** statt doppelt eintragen.
`API_HOST=127.0.0.1` sorgt dafür, dass die API von außen nicht erreichbar ist – nur die Bridge spricht mit ihr.

## 4. Discord-Redirect eintragen

Discord Developer Portal → NEXORA-Anwendung → **OAuth2** → **Redirects** → hinzufügen:

```
https://niklas-hay.github.io/NEXORA/dashboard.html
```

## 5. Bot neu starten

In der Konsole erscheint `[NEXORA-BRIDGE] Verbunden.` – fertig.

## Sicherheit

- Jeder sieht im Dashboard nur Server, auf denen er **Server verwalten** oder **Administrator** hat.
- Das prüft der Bot selbst bei jeder Anfrage (über `can-manage` aus `dashboard.py`).
- `API_KEY` und `BRIDGE_AGENT_TOKEN` bleiben in der `.env`. Niemals ins Repo oder in Chats kopieren.
- Neue Befehle mit eigenen Endpunkten unter `/api/guilds/<id>/...` in `dashboard.py` funktionieren automatisch über die Bridge.

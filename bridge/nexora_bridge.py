"""
NEXORA Bridge – macht die Webseiten-Steuerung (dashboard.py) sicher über das Internet erreichbar.
=================================================================================================

Wie es funktioniert:
    NEXORA-Webseite ──HTTPS──▶ Cloudflare-Bridge ◀── dieser Teil holt Anfragen ab ──▶ dashboard.py (lokal, mit API_KEY)

- Der Bot braucht KEINEN offenen Port beim Hoster. Diese Datei fragt die Bridge selbst ab.
- Der geheime API_KEY verlässt den Bot nie. Besucher melden sich mit Discord an.
- Jeder sieht und ändert NUR Server, auf denen er "Server verwalten" (oder Admin) hat.
  Das prüft der Bot selbst über /api/guilds/{id}/can-manage/{user_id}.
- Neue Endpunkte, die unter /api/guilds/{id}/… dazukommen, funktionieren automatisch –
  immer mit Rechte-Prüfung für genau diesen Server.

Einschalten (in der .env, zusätzlich zu den Zeilen für dashboard.py):
    API_ENABLED=true
    API_HOST=127.0.0.1
    API_PORT=8080
    API_KEY=<mindestens 16 Zeichen>
    BRIDGE_URL=https://nexora-api.<name>.workers.dev
    BRIDGE_AGENT_TOKEN=<derselbe Schlüssel wie bei Cloudflare, mind. 32 Zeichen>

Starten – EINE der beiden Möglichkeiten:
    a) Als Erweiterung (empfohlen), z. B. in setup_hook():
           await self.load_extension("nexora_bridge")
    b) Ohne Erweiterungen, ebenfalls in setup_hook():
           import nexora_bridge
           nexora_bridge.start()
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import time

import aiohttp

try:  # .env laden, falls python-dotenv installiert ist (dashboard.py nutzt es auch)
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:  # pragma: no cover
    pass

log = logging.getLogger("nexora.bridge")
VERSION = "1.0"

DISCORD_API = os.getenv("NEXORA_DISCORD_API", "https://discord.com/api/v10").rstrip("/")
MANAGE_GUILD = 0x20
ADMINISTRATOR = 0x8

GUILD_PATH = re.compile(r"^/api/guilds/(\d{15,21})(/[A-Za-z0-9_.:\-/]{0,200})?$")


def _cfg():
    return {
        "bridge_url": os.getenv("BRIDGE_URL", "").strip().rstrip("/"),
        "secret": os.getenv("BRIDGE_AGENT_TOKEN", "").strip(),
        "api_key": os.getenv("API_KEY", ""),
        "api_port": int(os.getenv("API_PORT", "8080") or 8080),
    }


# ---------------------------------------------------------------- kleine Zwischenspeicher
class _Cache:
    def __init__(self, ttl: float):
        self.ttl = ttl
        self.data: dict = {}

    def get(self, key):
        hit = self.data.get(key)
        if hit and hit[1] > time.time():
            return hit[0]
        self.data.pop(key, None)
        return None

    def put(self, key, value):
        if len(self.data) > 5000:
            self.data.clear()
        self.data[key] = (value, time.time() + self.ttl)


_users = _Cache(300)        # Token -> Discord-Nutzer
_user_guilds = _Cache(60)   # Token -> Server des Nutzers (mit Rechten)
_manage = _Cache(60)        # (Server, Nutzer) -> darf verwalten?


def _tkey(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# ---------------------------------------------------------------- Discord-Anmeldung prüfen
async def _discord_get(session, token, path):
    async with session.get(DISCORD_API + path, headers={"Authorization": f"Bearer {token}"},
                           timeout=aiohttp.ClientTimeout(total=12)) as r:
        if r.status == 401:
            return None
        if r.status != 200:
            raise RuntimeError(f"Discord antwortet mit {r.status}")
        return await r.json()


async def auth_user(session, token: str):
    if not token or len(token) > 4096:
        return None
    k = _tkey(token)
    user = _users.get(k)
    if user is None:
        user = await _discord_get(session, token, "/users/@me")
        if not user or not user.get("id"):
            return None
        _users.put(k, user)
    return user


async def manageable_guild_ids(session, token: str) -> set[str]:
    """Server, auf denen der Nutzer laut Discord Besitzer, Admin oder 'Server verwalten' ist."""
    k = _tkey(token)
    ids = _user_guilds.get(k)
    if ids is None:
        guilds = await _discord_get(session, token, "/users/@me/guilds") or []
        ids = set()
        for g in guilds:
            perms = int(g.get("permissions", 0) or 0)
            if g.get("owner") or perms & ADMINISTRATOR or perms & MANAGE_GUILD:
                ids.add(str(g.get("id")))
        _user_guilds.put(k, ids)
    return ids


# ---------------------------------------------------------------- lokale dashboard.py-API
async def _local(session, cfg, method, path, query="", body=None):
    url = f"http://127.0.0.1:{cfg['api_port']}{path}" + (f"?{query}" if query else "")
    headers = {"X-API-Key": cfg["api_key"], "Accept": "application/json"}
    async with session.request(method, url, headers=headers, json=body if body is not None else None,
                               timeout=aiohttp.ClientTimeout(total=60), allow_redirects=False) as r:
        try:
            data = await r.json(content_type=None)
        except (ValueError, aiohttp.ContentTypeError):
            data = {"error": f"NEXORA lieferte keine JSON-Antwort ({r.status})"}
        return r.status, data


async def can_manage(session, cfg, guild_id: str, user_id: str) -> bool:
    key = (guild_id, user_id)
    hit = _manage.get(key)
    if hit is not None:
        return hit
    status, data = await _local(session, cfg, "GET", f"/api/guilds/{guild_id}/can-manage/{user_id}")
    allowed = status == 200 and isinstance(data, dict) and bool(data.get("allowed") or data.get("administrator"))
    _manage.put(key, allowed)
    return allowed


# ---------------------------------------------------------------- eine Anfrage bearbeiten
async def handle(session, cfg, job: dict):
    """Gibt (status, body) zurück. body ist ein dict oder eine Liste."""
    method = str(job.get("method", "")).upper()
    path = str(job.get("path", ""))
    query = str(job.get("query", ""))[:1024]
    token = str(job.get("discord_token", "")).strip()
    body = job.get("body")

    if method not in ("GET", "POST", "PUT", "PATCH", "DELETE") or ".." in path:
        return 400, {"error": "Ungültige Anfrage."}

    # Öffentlich: Bot-Status (die Webseite braucht daraus die Client-ID für den Login)
    if path == "/api/status" and method == "GET":
        return await _local(session, cfg, "GET", "/api/status")
    # Öffentlich: Health-Check im Format der NEXORA-Webseite (dashboard.js)
    if path == "/api/health" and method == "GET":
        st, data = await _local(session, cfg, "GET", "/api/status")
        online = st == 200 and isinstance(data, dict) and bool(data.get("online", True))
        return 200, {"status": "ok", "online": online, "discordOAuthReady": online,
                     "botInviteReady": online, "botStatusReady": online, "bridge": "NEXORA", "version": VERSION}
    if path == "/api/bridge" and method == "GET":
        return 200, {"ok": True, "bridge": "NEXORA", "version": VERSION}

    # Ab hier: Discord-Anmeldung nötig
    user = await auth_user(session, token)
    if not user:
        return 401, {"error": "Bitte mit Discord anmelden (Anmeldung fehlt oder ist abgelaufen)."}
    uid = str(user["id"])

    if path == "/api/me" and method == "GET":
        return 200, {"ok": True, "user": {"id": uid, "username": user.get("username"),
                                          "global_name": user.get("global_name"), "avatar": user.get("avatar")}}

    if path == "/api/guilds" and method == "GET":
        status, data = await _local(session, cfg, "GET", "/api/guilds")
        if status != 200 or not isinstance(data, list):
            return status, data
        allowed = await manageable_guild_ids(session, token)
        return 200, [g for g in data if isinstance(g, dict) and str(g.get("id")) in allowed]

    m = GUILD_PATH.match(path)
    if not m:
        return 404, {"error": "Diese Anfrage gibt es nicht."}
    guild_id = m.group(1)
    if not await can_manage(session, cfg, guild_id, uid):
        return 403, {"error": "Du darfst diesen Server nicht verwalten."}
    if method in ("POST", "PUT", "PATCH") and not isinstance(body, (dict, list)):
        body = {}
    return await _local(session, cfg, method, path, query if method == "GET" else "",
                        body if method in ("POST", "PUT", "PATCH") else None)


# ---------------------------------------------------------------- Verbindung zur Bridge
async def _execute(session, cfg, job, auth, sem, send=None):
    request_id = str(job.get("id", ""))
    if not request_id:
        return
    try:
        async with sem:
            status, data = await handle(session, cfg, job)
    except asyncio.CancelledError:
        raise
    except Exception as e:  # noqa: BLE001
        log.warning("Anfrage fehlgeschlagen: %s", type(e).__name__)
        status, data = 503, {"error": "NEXORA ist gerade nicht erreichbar."}
    if send is not None:  # Antwort über den WebSocket
        try:
            await send({"id": request_id, "status": status, "body": data})
        except asyncio.CancelledError:
            raise
        except Exception as e:  # noqa: BLE001
            log.warning("Antwort konnte nicht zugestellt werden: %s", type(e).__name__)
        return
    try:
        async with session.post(cfg["bridge_url"] + "/agent/result", headers=auth,
                                json={"id": request_id, "status": status, "body": data},
                                timeout=aiohttp.ClientTimeout(total=15), allow_redirects=False) as r:
            if r.status not in (200, 404):
                log.warning("Antwort konnte nicht zugestellt werden (HTTP %s)", r.status)
    except asyncio.CancelledError:
        raise
    except Exception as e:  # noqa: BLE001
        log.warning("Antwort konnte nicht zugestellt werden: %s", type(e).__name__)


async def ws_agent_loop(session, base, auth, on_job, tag):
    """Dauerverbindung zur Bridge per WebSocket. Cloudflare legt die Verbindung dazwischen schlafen –
    das kostet im Gratis-Tarif keine Laufzeit. Gibt False zurück, wenn der Worker noch kein WebSocket
    kann (alte Bridge) – dann wird das alte Long-Polling benutzt."""
    url = ("wss://" + base[8:] if base.startswith("https://") else "ws://" + base[7:]) + "/agent/ws"
    try:
        ws = await session.ws_connect(url, headers=auth, heartbeat=None, autoping=True, max_msg_size=4 * 1024 * 1024)
    except aiohttp.WSServerHandshakeError as e:
        if e.status in (400, 404, 426):
            return False
        raise
    state = {"seen": time.monotonic()}
    lock = asyncio.Lock()

    async def send(obj):
        async with lock:
            await ws.send_str(json.dumps(obj, ensure_ascii=False, default=str))

    async def pinger():
        # „ping“ beantwortet Cloudflare selbst, ohne den Worker aufzuwecken
        while not ws.closed:
            await asyncio.sleep(30)
            if time.monotonic() - state["seen"] > 75:
                await ws.close()
                return
            try:
                await ws.send_str("ping")
            except Exception:  # noqa: BLE001
                return

    print(f"[{tag}] Verbunden.")
    ping_task = asyncio.create_task(pinger())
    try:
        async for msg in ws:
            if msg.type == aiohttp.WSMsgType.TEXT:
                state["seen"] = time.monotonic()
                if msg.data == "pong":
                    continue
                try:
                    job = json.loads(msg.data)
                except ValueError:
                    continue
                if isinstance(job, dict):
                    on_job(job, send)
            elif msg.type in (aiohttp.WSMsgType.CLOSED, aiohttp.WSMsgType.ERROR):
                break
    finally:
        ping_task.cancel()
        if not ws.closed:
            await ws.close()
    return True


async def run():
    cfg = _cfg()
    if not cfg["bridge_url"] and not cfg["secret"]:
        print("[NEXORA-BRIDGE] aus (BRIDGE_URL fehlt).")
        return
    if not cfg["bridge_url"].startswith("https://") and not cfg["bridge_url"].startswith("http://127.0.0.1"):
        print("[NEXORA-BRIDGE] BRIDGE_URL muss mit https:// beginnen.")
        return
    if len(cfg["secret"]) < 32:
        print("[NEXORA-BRIDGE] BRIDGE_AGENT_TOKEN fehlt oder ist kürzer als 32 Zeichen.")
        return
    if len(cfg["api_key"]) < 16 or os.getenv("API_ENABLED", "false").lower() != "true":
        print("[NEXORA-BRIDGE] Bitte API_ENABLED=true und API_KEY (mind. 16 Zeichen) in der .env setzen.")
        return

    auth = {"Authorization": "Bearer " + cfg["secret"]}
    sem = asyncio.Semaphore(8)
    tasks: set[asyncio.Task] = set()
    connected, last_error = False, ""
    use_ws = True

    def on_job(job, send):
        t = asyncio.create_task(_execute(session, cfg, job, auth, sem, send))
        tasks.add(t)
        t.add_done_callback(tasks.discard)

    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=None)) as session:
        while True:
            if use_ws:
                try:
                    if await ws_agent_loop(session, cfg["bridge_url"], auth, on_job, "NEXORA-BRIDGE"):
                        connected, last_error = False, ""
                        print("[NEXORA-BRIDGE] Verbindung getrennt – verbinde neu …")
                        await asyncio.sleep(2)
                    else:
                        use_ws = False
                        print("[NEXORA-BRIDGE] Alte Bridge ohne WebSocket – nutze Long-Polling. "
                              "Tipp: Bridge in CORE Host „Erneut einrichten“, das spart Cloudflare-Laufzeit.")
                    continue
                except asyncio.CancelledError:
                    for t in tasks:
                        t.cancel()
                    raise
                except aiohttp.WSServerHandshakeError as e:
                    msg = f"HTTP {e.status}"
                    if msg != last_error:
                        print(f"[NEXORA-BRIDGE] Verbindung fehlgeschlagen: {msg}"
                              + (" – BRIDGE_AGENT_TOKEN stimmt nicht mit Cloudflare überein." if e.status == 401 else ""))
                        last_error = msg
                    await asyncio.sleep(10)
                    continue
                except Exception as e:  # noqa: BLE001
                    kind = type(e).__name__
                    if kind != last_error:
                        print(f"[NEXORA-BRIDGE] Verbindung unterbrochen: {kind}")
                        last_error = kind
                    await asyncio.sleep(5)
                    continue
            try:
                async with session.get(cfg["bridge_url"] + "/agent/next", headers=auth, params={"wait": "25"},
                                       timeout=aiohttp.ClientTimeout(total=32), allow_redirects=False) as r:
                    if r.status == 204:
                        if not connected:
                            print("[NEXORA-BRIDGE] Verbunden.")
                            connected, last_error = True, ""
                        continue
                    if r.status != 200:
                        msg = f"HTTP {r.status}"
                        if msg != last_error:
                            print(f"[NEXORA-BRIDGE] Verbindung fehlgeschlagen: {msg}"
                                  + (" – BRIDGE_AGENT_TOKEN stimmt nicht mit Cloudflare überein." if r.status == 401 else ""))
                            last_error = msg
                        connected = False
                        await asyncio.sleep(5)
                        continue
                    job = await r.json()
                if not connected:
                    print("[NEXORA-BRIDGE] Verbunden.")
                    connected, last_error = True, ""
                if isinstance(job, dict):
                    t = asyncio.create_task(_execute(session, cfg, job, auth, sem))
                    tasks.add(t)
                    t.add_done_callback(tasks.discard)
            except asyncio.CancelledError:
                for t in tasks:
                    t.cancel()
                raise
            except Exception as e:  # noqa: BLE001
                kind = type(e).__name__
                if connected or kind != last_error:
                    print(f"[NEXORA-BRIDGE] Verbindung unterbrochen: {kind}")
                    last_error = kind
                connected = False
                await asyncio.sleep(5)


_task: asyncio.Task | None = None


def start():
    """Startet die Bridge im laufenden Bot (z. B. aus setup_hook aufrufen)."""
    global _task
    if _task is None or _task.done():
        _task = asyncio.get_running_loop().create_task(run())
    return _task


async def setup(bot):  # für: await bot.load_extension("nexora_bridge")
    start()


async def teardown(bot):  # beim Entladen der Erweiterung
    if _task and not _task.done():
        _task.cancel()


if __name__ == "__main__":  # Eigenständig: python nexora_bridge.py (Bot mit API muss auf demselben Rechner laufen)
    asyncio.run(run())

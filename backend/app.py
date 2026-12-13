"""
Sandbox Platform - noyau Python (FastAPI)
- Authentification JWT (inscription / connexion)
- Sandbox personnelle : import de fichiers, chargement de web apps
- Proxy Copilot (endpoint configurable)
- Panneau administrateur : utilisateurs, stats, journaux
- Sécurité : hachage de mots de passe (PBKDF2), validation des uploads,
  isolation des fichiers par utilisateur, rate limiting simple, CORS.
"""

import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

import jwt
from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, EmailStr, Field

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("SANDBOX_DATA_DIR", BASE_DIR / "data"))
UPLOADS_DIR = DATA_DIR / "uploads"
DB_PATH = DATA_DIR / "sandbox.db"
STATIC_DIR = BASE_DIR / "static"

JWT_SECRET = os.environ.get("SANDBOX_JWT_SECRET") or secrets.token_hex(32)
JWT_ALGO = "HS256"
TOKEN_TTL_MIN = int(os.environ.get("SANDBOX_TOKEN_TTL_MIN", "720"))

# Taille max d'upload : 20 Mo
MAX_UPLOAD_BYTES = 20 * 1024 * 1024
ALLOWED_EXTENSIONS = {
    ".html", ".htm", ".css", ".js", ".json", ".svg", ".png", ".jpg",
    ".jpeg", ".gif", ".webp", ".woff", ".woff2", ".txt", ".md", ".csv",
}

# Proxy Copilot : endpoint compatible OpenAI (GitHub Copilot / Azure / etc.)
COPILOT_ENDPOINT = os.environ.get(
    "COPILOT_ENDPOINT", "https://api.githubcopilot.com/chat/completions"
)
COPILOT_MODEL = os.environ.get("COPILOT_MODEL", "gpt-4o")
COPILOT_API_KEY = os.environ.get("COPILOT_API_KEY", "")

DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="Sandbox Platform", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.environ.get("SANDBOX_ALLOWED_ORIGIN", "*")],
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------------------
# Base de données
# ---------------------------------------------------------------------------


def db() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    last_login TEXT
);
CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    size INTEGER NOT NULL,
    mime TEXT,
    is_app INTEGER NOT NULL DEFAULT 0,
    uploaded_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT,
    action TEXT NOT NULL,
    detail TEXT,
    created_at TEXT NOT NULL
);
"""

with db() as conn:
    conn.executescript(SCHEMA)


def log_action(user_id: Optional[str], action: str, detail: str = ""):
    with db() as conn:
        conn.execute(
            "INSERT INTO logs (user_id, action, detail, created_at) VALUES (?,?,?,?)",
            (user_id, action, detail, datetime.now(timezone.utc).isoformat()),
        )


# ---------------------------------------------------------------------------
# Sécurité : mots de passe, JWT, rate limiting
# ---------------------------------------------------------------------------


def hash_password(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode(), bytes.fromhex(salt), 120_000
    ).hex()


def make_user(email: str, name: str, password: str, role: str = "user") -> dict:
    salt = secrets.token_hex(16)
    uid = str(uuid.uuid4())
    with db() as conn:
        conn.execute(
            "INSERT INTO users (id, email, name, role, password_hash, salt, created_at) "
            "VALUES (?,?,?,?,?,?,?)",
            (uid, email.lower(), name, role, hash_password(password, salt), salt,
             datetime.now(timezone.utc).isoformat()),
        )
    # isolation : un dossier par utilisateur
    (UPLOADS_DIR / uid).mkdir(parents=True, exist_ok=True)
    return {"id": uid, "email": email.lower(), "name": name, "role": role}


def verify_user(email: str, password: str) -> Optional[dict]:
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE email = ?", (email.lower(),)
        ).fetchone()
    if not row or not row["is_active"]:
        return None
    if not hmac.compare_digest(row["password_hash"], hash_password(password, row["salt"])):
        return None
    with db() as conn:
        conn.execute("UPDATE users SET last_login=? WHERE id=?",
                     (datetime.now(timezone.utc).isoformat(), row["id"]))
    return dict(row)


def make_token(user: dict) -> str:
    payload = {
        "sub": user["id"],
        "email": user["email"],
        "role": user["role"],
        "exp": datetime.now(timezone.utc) + timedelta(minutes=TOKEN_TTL_MIN),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGO)


@app.middleware("http")
async def auth_middleware(request, call_next):
    request.state.user = None
    auth = request.headers.get("authorization", "")
    token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
    if token:
        try:
            payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGO])
            with db() as conn:
                row = conn.execute(
                    "SELECT id, email, name, role, is_active FROM users WHERE id=?",
                    (payload["sub"],),
                ).fetchone()
            if row and row["is_active"]:
                request.state.user = dict(row)
        except jwt.PyJWTError:
            pass
    return await call_next(request)


def require_user(request) -> dict:
    if not request.state.user:
        raise HTTPException(401, "Authentification requise")
    return request.state.user


def require_admin(request) -> dict:
    user = require_user(request)
    if user["role"] != "admin":
        raise HTTPException(403, "Réservé aux administrateurs")
    return user


# Rate limiting simple en mémoire (par IP)
RATE_LIMIT = int(os.environ.get("SANDBOX_RATE_LIMIT", "60"))
RATE_WINDOW = 60
_hits: dict = {}


@app.middleware("http")
async def rate_limit_middleware(request, call_next):
    ip = request.client.host if request.client else "?"
    now = time.time()
    bucket = [t for t in _hits.get(ip, []) if now - t < RATE_WINDOW]
    if request.url.path.startswith("/api/") and len(bucket) >= RATE_LIMIT:
        return JSONResponse({"detail": "Trop de requêtes, réessayez plus tard."}, 429)
    bucket.append(now)
    _hits[ip] = bucket
    return await call_next(request)


# ---------------------------------------------------------------------------
# Modèles
# ---------------------------------------------------------------------------


class AuthIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    name: str = Field(default="", max_length=80)


class CopilotIn(BaseModel):
    messages: list
    max_tokens: int = Field(default=800, ge=50, le=4000)


def safe_name(name: str) -> str:
    name = os.path.basename(name)
    name = re.sub(r"[^A-Za-z0-9._-]", "_", name)
    return name[:120] or "fichier"


# ---------------------------------------------------------------------------
# Routes : authentification
# ---------------------------------------------------------------------------


@app.post("/api/auth/register")
def register(data: AuthIn, request: Request):
    with db() as conn:
        if conn.execute("SELECT 1 FROM users WHERE email=?", (data.email.lower(),)).fetchone():
            raise HTTPException(409, "Cet email est déjà utilisé.")
    user = make_user(data.email, data.name or data.email.split("@")[0], data.password)
    # le premier compte créé devient admin
    with db() as conn:
        count = conn.execute("SELECT COUNT(*) c FROM users").fetchone()["c"]
        if count == 1:
            conn.execute("UPDATE users SET role='admin' WHERE id=?", (user["id"],))
            user["role"] = "admin"
    log_action(user["id"], "register", user["email"])
    return {"token": make_token(user), "user": user}


@app.post("/api/auth/login")
def login(data: AuthIn, request: Request):
    user = verify_user(data.email, data.password)
    if not user:
        raise HTTPException(401, "Email ou mot de passe incorrect.")
    log_action(user["id"], "login", user["email"])
    return {
        "token": make_token(user),
        "user": {k: user[k] for k in ("id", "email", "name", "role")},
    }


@app.get("/api/me")
def me(request: Request):
    return require_user(request)


# ---------------------------------------------------------------------------
# Sandbox : fichiers et web apps
# ---------------------------------------------------------------------------


@app.get("/api/sandbox/files")
def list_files(request: Request):
    user = require_user(request)
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM files WHERE user_id=? ORDER BY uploaded_at DESC", (user["id"],)
        ).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/sandbox/upload")
async def upload(request: Request, file: UploadFile = File(...), is_app: bool = False):
    user = require_user(request)
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(400, f"Extension non autorisée : {ext}")
    content = await file.read()
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Fichier trop volumineux (max 20 Mo).")
    stored = f"{uuid.uuid4().hex}{ext}"
    dest = UPLOADS_DIR / user["id"] / stored
    dest.write_bytes(content)
    fid = str(uuid.uuid4())
    with db() as conn:
        conn.execute(
            "INSERT INTO files (id, user_id, filename, stored_name, size, mime, is_app, uploaded_at) "
            "VALUES (?,?,?,?,?,?,?,?)",
            (fid, user["id"], safe_name(file.filename), stored, len(content),
             file.content_type, int(is_app or ext in (".html", ".htm")),
             datetime.now(timezone.utc).isoformat()),
        )
    log_action(user["id"], "upload", file.filename)
    return {"id": fid, "filename": safe_name(file.filename), "size": len(content)}


@app.delete("/api/sandbox/files/{file_id}")
def delete_file(file_id: str, request: Request):
    user = require_user(request)
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM files WHERE id=? AND user_id=?", (file_id, user["id"])
        ).fetchone()
        if not row:
            raise HTTPException(404, "Fichier introuvable.")
        conn.execute("DELETE FROM files WHERE id=?", (file_id,))
    f = UPLOADS_DIR / user["id"] / row["stored_name"]
    if f.exists():
        f.unlink()
    log_action(user["id"], "delete_file", row["filename"])
    return {"ok": True}


def get_app_response(file_id: str, request: Request) -> FileResponse:
    user = require_user(request)
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM files WHERE id=? AND user_id=?", (file_id, user["id"])
        ).fetchone()
    if not row:
        raise HTTPException(404, "Application introuvable.")
    f = UPLOADS_DIR / user["id"] / row["stored_name"]
    if not f.exists():
        raise HTTPException(410, "Le fichier a été supprimé du serveur.")
    log_action(user["id"], "run_app", row["filename"])
    return FileResponse(f, media_type="text/html")


# ---------------------------------------------------------------------------
# Copilot : proxy vers l'endpoint configuré
# ---------------------------------------------------------------------------


@app.post("/api/copilot/chat")
async def copilot_chat(data: CopilotIn, request: Request):
    user = require_user(request)
    if not COPILOT_API_KEY:
        return {
            "reply": "Copilot n'est pas configuré. Définissez COPILOT_API_KEY "
                     "et COPILOT_ENDPOINT dans l'environnement du serveur.",
            "configured": False,
        }
    import httpx
    headers = {
        "Authorization": f"Bearer {COPILOT_API_KEY}",
        "Content-Type": "application/json",
        "Copilot-Integration-Id": "vscode-chat",
    }
    payload = {"model": COPILOT_MODEL, "messages": data.messages, "max_tokens": data.max_tokens}
    try:
        async with httpx.AsyncClient(timeout=60) as client:
            r = await client.post(COPILOT_ENDPOINT, headers=headers, json=payload)
            r.raise_for_status()
            out = r.json()
            reply = out["choices"][0]["message"]["content"]
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f"Erreur Copilot : {exc}")
    log_action(user["id"], "copilot_chat")
    return {"reply": reply, "configured": True}


# ---------------------------------------------------------------------------
# Administration
# ---------------------------------------------------------------------------


@app.get("/api/admin/stats")
def admin_stats(request: Request):
    require_admin(request)
    with db() as conn:
        users = conn.execute("SELECT COUNT(*) c FROM users").fetchone()["c"]
        files = conn.execute("SELECT COUNT(*) c, COALESCE(SUM(size),0) s FROM files").fetchone()
        logs = conn.execute("SELECT COUNT(*) c FROM logs").fetchone()["c"]
        disk = sum(f.stat().st_size for f in UPLOADS_DIR.rglob("*") if f.is_file())
        return {
            "users": users, "files": files["c"], "storage_bytes": files["s"],
            "log_entries": logs, "disk_bytes": disk,
            "uptime_since": datetime.now(timezone.utc).isoformat(),
        }


@app.get("/api/admin/users")
def admin_users(request: Request):
    require_admin(request)
    with db() as conn:
        rows = conn.execute(
            "SELECT u.id, u.email, u.name, u.role, u.is_active, u.created_at, u.last_login, "
            "(SELECT COUNT(*) FROM files f WHERE f.user_id=u.id) file_count "
            "FROM users u ORDER BY u.created_at DESC"
        ).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/admin/users/{user_id}/toggle")
def admin_toggle_user(user_id: str, request: Request):
    admin = require_admin(request)
    if user_id == admin["id"]:
        raise HTTPException(400, "Impossible de désactiver votre propre compte.")
    with db() as conn:
        conn.execute("UPDATE users SET is_active = 1 - is_active WHERE id=?", (user_id,))
    log_action(admin["id"], "toggle_user", user_id)
    return {"ok": True}


@app.post("/api/admin/users/{user_id}/role")
def admin_set_role(user_id: str, role: str, request: Request):
    admin = require_admin(request)
    if role not in ("user", "admin"):
        raise HTTPException(400, "Rôle invalide.")
    with db() as conn:
        conn.execute("UPDATE users SET role=? WHERE id=?", (role, user_id))
    log_action(admin["id"], "set_role", f"{user_id}:{role}")
    return {"ok": True}


@app.get("/api/admin/logs")
def admin_logs(request: Request, limit: int = 100):
    require_admin(request)
    with db() as conn:
        rows = conn.execute(
            "SELECT l.*, u.email FROM logs l LEFT JOIN users u ON u.id=l.user_id "
            "ORDER BY l.id DESC LIMIT ?", (min(limit, 500),)
        ).fetchall()
    return [dict(r) for r in rows]


@app.delete("/api/admin/logs")
def admin_clear_logs(request: Request):
    admin = require_admin(request)
    with db() as conn:
        conn.execute("DELETE FROM logs")
    log_action(admin["id"], "clear_logs")
    return {"ok": True}


# ---------------------------------------------------------------------------
# Frontend
# ---------------------------------------------------------------------------


@app.get("/")
def index():
    return FileResponse(STATIC_DIR / "index.html")


# Les web apps personnelles sont servies après authentification via l'API :
# /api/sandbox/apps/{file_id} renvoie le HTML (utilisé dans un iframe authentifié).
@app.get("/api/sandbox/apps/{file_id}")
def run_app(file_id: str, request: Request):
    return get_app_response(file_id, request)


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

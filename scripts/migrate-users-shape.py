#!/usr/bin/env python3
"""ONE-OFF guarded migration (2026-11-28, AUTH retrofit brief §3.3.1-2):
swap `users` from the legacy shape (email PK, created_at) to the
@dawn-studio/auth shape (id TEXT PK, email UNIQUE, created_at retained),
backfilling id = email, then apply worker/schema.sql's additive lib
tables (magic_tokens / sessions / rate_limits).

Why this is NOT in worker/schema.sql: deploy-api.py re-applies schema.sql
on EVERY deploy, and a table swap is not idempotent — run there, the
second run would corrupt or fail. This script is guarded instead:
  - users already has an `id` column  -> swap skipped (pure no-op rerun)
  - a leftover `users_new` exists     -> abort for manual inspection
  - row counts are asserted equal before/after the swap

Run once, before the retrofit deploy-api.py run:
  python3 scripts/migrate-users-shape.py
Safe to re-run any number of times after that (it just verifies shape).
"""
import json, os, sys, urllib.request, urllib.error

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def cf(method, path, data=None):
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request("https://api.cloudflare.com" + path, data=body, method=method)
    req.add_header("Accept", "application/json")
    req.add_header("User-Agent", "muse-openmovies-migrate")
    if data is not None: req.add_header("Content-Type", "application/json")
    add_surrogate_to_request(req, "custom.cloudflare", allowed_hosts=["api.cloudflare.com"])
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return read_json_response(resp)
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"HTTP {e.code} {method} {path}: {e.read()[:500]!r}")

zones = cf("GET", "/client/v4/zones?name=dawnstudio.app")["result"]
assert zones, "dawnstudio.app zone not found"
ACCOUNT = zones[0]["account"]["id"]
dbs = cf("GET", f"/client/v4/accounts/{ACCOUNT}/d1/database?name=openmovies-db")["result"]
assert dbs, "openmovies-db not found — run deploy-api.py once first"
DB_ID = dbs[0]["uuid"]
print("D1:", DB_ID)

def q(sql):
    r = cf("POST", f"/client/v4/accounts/{ACCOUNT}/d1/database/{DB_ID}/query", {"sql": sql})
    return r["result"][0]["results"]

cols = [row["name"] for row in q("PRAGMA table_info(users)")]
print("users columns before:", cols)
tables = [row["name"] for row in q("SELECT name FROM sqlite_master WHERE type='table'")]

if "id" in cols:
    print("users is already in @dawn-studio/auth shape — swap skipped")
else:
    assert "email" in cols, f"unexpected users shape: {cols}"
    if "users_new" in tables:
        raise SystemExit("ABORT: a leftover users_new table exists — inspect manually before re-running")
    before = q("SELECT COUNT(*) AS n FROM users")[0]["n"]
    print("users rows to backfill:", before)
    q("CREATE TABLE users_new (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, created_at INTEGER)")
    q("INSERT INTO users_new (id, email, created_at) SELECT email, email, created_at FROM users")
    q("DROP TABLE users")
    q("ALTER TABLE users_new RENAME TO users")
    after = q("SELECT COUNT(*) AS n FROM users")[0]["n"]
    assert after == before, f"row count changed across swap: {before} -> {after}"
    cols = [row["name"] for row in q("PRAGMA table_info(users)")]
    assert "id" in cols and "email" in cols, f"unexpected post-swap shape: {cols}"
    print(f"users swapped: {before} rows, id = email backfill, new shape {cols}")

# Additive lib tables + the rest of the current schema (all IF NOT EXISTS).
schema = open(os.path.join(ROOT, "worker", "schema.sql")).read()
stmts = []
for chunk in schema.split(";"):
    lines = [ln for ln in chunk.splitlines() if not ln.strip().startswith("--")]
    s = "\n".join(lines).strip()
    if s: stmts.append(s)
for s in stmts:
    q(s)
print("schema applied:", len(stmts), "statements")
tables = sorted(row["name"] for row in q("SELECT name FROM sqlite_master WHERE type='table'"))
print("tables now:", tables)
for t in ("magic_tokens", "sessions", "rate_limits"):
    assert t in tables, f"missing lib table {t}"
print("MIGRATION DONE — users in lib shape, lib tables present")

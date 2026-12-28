-- OpenMovies API — D1 schema (applied by scripts/deploy-api.py)
-- users: @dawn-studio/auth shape (id PK, email UNIQUE) since the
-- 2026-11-28 AUTH retrofit — created_at retained from the legacy shape.
-- Existing DBs were shape-swapped once by scripts/migrate-users-shape.py
-- (id = email backfill) — this CREATE is a no-op there (IF NOT EXISTS).
-- deleted_at (epoch ms, NULL = live): soft delete by default (Dawn-App-Playbook
-- §A, conv-575). A closed account is UPDATE users SET deleted_at = ?, never a
-- DELETE; @dawn-studio/auth (0.4.0+) skips such rows on sign-in and session
-- reads. Signing in again opens a new account and renames the old row's email
-- to 'deleted:<id>:<email>'.
-- Existing DBs gain the column from worker/add-columns.json: the Worker adds it on
-- GET /health, which every deploy calls (scripts/deploy-api.py does the same).
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  created_at INTEGER,
  deleted_at INTEGER
);
-- codes: LEGACY hand-rolled auth table, dormant since the 2026-11-28
-- retrofit — nothing reads or writes it, left in place (no-delete rule).
CREATE TABLE IF NOT EXISTS codes (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER NOT NULL
);
-- states: one row per account. The key column holds users.id, despite its name;
-- rows written before 2026-12-27 may hold the address (see STATE_SELECT in index.ts).
CREATE TABLE IF NOT EXISTS states (
  email TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
-- Anonymous aggregate analytics: title + action + day bucket. No user id,
-- no IP, no user agent — analysis only, never sold (see /privacy).
CREATE TABLE IF NOT EXISTS events (
  day TEXT NOT NULL,
  action TEXT NOT NULL,
  title_id INTEGER,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, action, title_id)
);
-- @dawn-studio/auth tables (the lib's schema.sql): one login intent =
-- magic token + 6-digit code as two credentials on one row, sessions are
-- D1 rows (30d sliding, 180d cap, revocable), fixed-window rate-limit buckets.
CREATE TABLE IF NOT EXISTS magic_tokens (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  scheme TEXT,
  code_hash TEXT,
  code_attempts INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_magic_tokens_email ON magic_tokens(email);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL,
  created_at INTEGER -- sign-in time; the 180-day cap counts from it (existing DBs: add-columns.json)
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start INTEGER NOT NULL
);

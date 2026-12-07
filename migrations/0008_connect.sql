-- FitPilot Connect: optional access for external AI assistants.
-- ADDITIVE ONLY: new tables and indexes; no existing table or row is changed.
-- Nothing here is read or written unless CONNECT_ENABLED=true.

-- Personal assistant keys. Only the SHA-256 of a key is stored, never the key.
CREATE TABLE IF NOT EXISTS assistant_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                    -- label the user chose
  token_hash TEXT NOT NULL UNIQUE,       -- SHA-256 hex of the full key
  prefix TEXT NOT NULL,                  -- first characters, for recognition only
  scopes TEXT NOT NULL,                  -- JSON array of scope strings
  expires_at TEXT NOT NULL,              -- ISO 8601 UTC
  revoked_at TEXT,
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_assistant_tokens_user ON assistant_tokens (user_id, created_at);

-- Proposed new entries. Nothing is written to the diary until the user approves
-- inside FitPilot. Rejected/expired proposals are kept (status), never deleted by the API.
CREATE TABLE IF NOT EXISTS assistant_proposals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_id TEXT NOT NULL,
  kind TEXT NOT NULL,                    -- meal | water | weight | workout
  payload TEXT NOT NULL,                 -- validated input, re-validated on approval
  payload_hash TEXT NOT NULL,            -- SHA-256 of the canonical payload (idempotency)
  preview TEXT NOT NULL,                 -- server-computed summary shown on the approval screen
  duplicates TEXT,                       -- JSON: possible existing entries found at proposal time
  client_request_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',-- pending | approving | approved | rejected | expired | failed
  result_entity_id TEXT,
  error TEXT,
  push_status TEXT,                      -- sent | skipped:<reason> | failed
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (token_id, client_request_id)
);
CREATE INDEX IF NOT EXISTS idx_assistant_proposals_user ON assistant_proposals (user_id, status, created_at);

-- Audit log of assistant activity. Append-only through the API (no delete endpoint).
CREATE TABLE IF NOT EXISTS assistant_actions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_id TEXT,
  token_name TEXT,
  tool TEXT NOT NULL,
  kind TEXT NOT NULL,                    -- read | propose | approve | reject | token
  status TEXT NOT NULL,                  -- ok | error
  detail TEXT,                           -- short, no secrets, no personal values
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_assistant_actions_user ON assistant_actions (user_id, created_at);

-- Per-key request counter for rate limiting (one row per key per minute).
CREATE TABLE IF NOT EXISTS assistant_rate_limits (
  token_id TEXT NOT NULL,
  window_start INTEGER NOT NULL,         -- unix minute
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (token_id, window_start)
);

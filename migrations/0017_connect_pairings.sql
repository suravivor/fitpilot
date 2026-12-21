-- 0017 — One-click assistant connection (pairing codes). ADDITIVE ONLY: one new table, no existing row touched.
-- The signed-in user taps "connect" → FitPilot creates a short one-time code (stored only as a hash) → the user
-- sends it to their assistant (one tap: a prefilled WhatsApp message) → the assistant exchanges it ONCE at
-- POST /api/connect/v1/pair for a normal assistant key (assistant_tokens), which it keeps in its own Vault.
-- The user never copies a key. A code is single-use, expires after 10 minutes, and can be cancelled.
--   status is derived: redeemed_at set = connected; cancelled_at set = cancelled; expires_at passed = expired.
CREATE TABLE IF NOT EXISTS connect_pairings (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,     -- sha256 of the normalised code; the plain code is never stored
  name TEXT NOT NULL,                 -- connection label for the key it becomes (e.g. "Instinct")
  scopes TEXT NOT NULL,               -- JSON array; the minimal default unless the user chose otherwise
  token_days INTEGER NOT NULL,
  created_at TEXT NOT NULL,           -- ISO UTC
  expires_at TEXT NOT NULL,           -- ISO UTC
  redeemed_at TEXT,
  cancelled_at TEXT,
  token_id TEXT                       -- the assistant_tokens row created by the exchange
);
CREATE INDEX IF NOT EXISTS idx_connect_pairings_user ON connect_pairings(user_id, created_at);
-- One shared connection layer: every connection, however it was made, is the same assistant_tokens row
-- (same scopes, same immediate revoke, same audit log). This records only HOW it was made, for the user's
-- list and the audit trail: 'manual' (key copied by the user), 'pairing' (one-click code), later 'oauth'.
-- NULL on rows created before 0017 (= manual).
ALTER TABLE assistant_tokens ADD COLUMN channel TEXT;

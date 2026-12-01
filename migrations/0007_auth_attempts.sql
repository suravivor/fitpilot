-- FitPilot (Workers Free): failed sign-in / account-delete attempts for a
-- simple rate limit. Additive only. Rows older than a day are pruned by the app.
CREATE TABLE IF NOT EXISTS auth_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,            -- "email:<address>", "ip:<address>" or "del:<userId>"
  created_at INTEGER NOT NULL   -- unix seconds
);
CREATE INDEX IF NOT EXISTS idx_auth_attempts_key_time ON auth_attempts (key, created_at);

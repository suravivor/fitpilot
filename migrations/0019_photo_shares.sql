-- 0019 — Meal photo → connected assistant → proposal (item 1 of the four urgent items). ADDITIVE ONLY.
-- A share exists only after the user's EXPLICIT consent on the consent sheet (draft 2 text, approved 2026-12-24),
-- for ONE photo ('once') or, if they chose it, for every photo to that connection ('always', revocable).
-- The image is kept only until the assistant answers or the share expires (48 h), then the bytes are dropped
-- (image = NULL). Only the chosen connection can read it. What comes back is always a PENDING proposal.
CREATE TABLE IF NOT EXISTS photo_shares (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_id TEXT NOT NULL,             -- the one connection the user sent it to
  photo_id TEXT,                      -- meal_photos row of the in-app analysis, if any
  image BLOB,                         -- resized JPEG; NULL once answered / expired / cancelled
  content_type TEXT NOT NULL,
  local_date TEXT NOT NULL,           -- the meal's day (user's timezone)
  meal_slot TEXT,                     -- breakfast | lunch | dinner | snack
  serving TEXT NOT NULL,              -- personal | shared
  portion REAL NOT NULL,              -- eaten fraction: 1, 0.5, 1/3
  consent TEXT NOT NULL,              -- once | always
  status TEXT NOT NULL DEFAULT 'waiting', -- waiting | answered | expired | cancelled
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  fetched_at TEXT,
  proposal_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_photo_shares_token ON photo_shares(token_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_photo_shares_user ON photo_shares(user_id, created_at);
-- "Always send" per connection. Revoking stops future sends at once; it does not delete what was already sent.
CREATE TABLE IF NOT EXISTS photo_share_prefs (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_id TEXT NOT NULL,
  always INTEGER NOT NULL DEFAULT 0,
  decided_at TEXT NOT NULL,
  PRIMARY KEY (user_id, token_id)
);

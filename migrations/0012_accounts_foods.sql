-- 0012 — upgrade of 7.12.2026. Additive only: new tables and nullable columns, no data is changed or deleted.

-- 1. Weekly check-in time (the day is checkin_day from 0011). NULL = one hour after the morning time, as before.
ALTER TABLE user_settings ADD COLUMN checkin_time TEXT;

-- 2. Linked sign-in methods (Google / Apple) for an EXISTING account. Never matched by e-mail:
--    a provider identity (provider + subject) is linked only by a signed-in user, from Settings.
CREATE TABLE IF NOT EXISTS auth_identities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,                 -- 'google' | 'apple'
  subject TEXT NOT NULL,                  -- the provider's stable user id ("sub")
  email TEXT,                             -- as reported by the provider, display only
  email_is_private INTEGER NOT NULL DEFAULT 0, -- Apple "Hide My Email" relay address
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT,
  UNIQUE (provider, subject)
);
CREATE INDEX IF NOT EXISTS idx_auth_identities_user ON auth_identities(user_id);

-- One-time OAuth round-trip state (CSRF + PKCE + nonce). Single use, short-lived.
CREATE TABLE IF NOT EXISTS oauth_states (
  state TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  mode TEXT NOT NULL,                     -- 'link' | 'login'
  user_id TEXT,                           -- set for 'link' (the signed-in user who started it)
  verifier TEXT NOT NULL,
  nonce TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One-time sign-in tickets: the OAuth callback proves the identity, the ticket hands it to the normal session. Hash only.
CREATE TABLE IF NOT EXISTS oauth_tickets (
  ticket_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  used_at TEXT
);

-- 3. Food data provenance. Every imported value says where it came from and under which license.
ALTER TABLE food_items ADD COLUMN source_ref TEXT;         -- e.g. USDA FDC id
ALTER TABLE food_items ADD COLUMN source_updated_at TEXT;  -- the source's own release date
ALTER TABLE food_items ADD COLUMN brand TEXT;              -- for packaged products
ALTER TABLE food_items ADD COLUMN superseded_by TEXT;      -- an older generic row replaced in search by a sourced one (row kept: history intact)

CREATE TABLE IF NOT EXISTS food_sources (
  id TEXT PRIMARY KEY,                    -- 'USDA_SR_LEGACY', 'IL_LABEL', ...
  name TEXT NOT NULL,
  license TEXT NOT NULL,
  url TEXT,
  reliability TEXT NOT NULL,              -- 'verified' | 'external' | 'estimate'
  notes TEXT,
  imported_at TEXT
);
INSERT OR IGNORE INTO food_sources (id, name, license, url, reliability, notes) VALUES
  ('USDA_SR_LEGACY', 'USDA FoodData Central — SR Legacy (April 2018)', 'CC0 1.0 (public domain)', 'https://fdc.nal.usda.gov/download-datasets', 'verified', 'Laboratory/literature values per 100 g. Hebrew names, aliases and household units added by FitPilot.'),
  ('IL_LABEL', 'Israeli product label (manual entry)', 'Facts from the product''s nutrition label', NULL, 'verified', 'For Israeli packaged products: values copied from the label, with brand and barcode. Infrastructure only — no rows yet.');

-- 4. Hydration. water_goal_custom = 1 once the user set their own goal (then it is never replaced by a suggestion).
ALTER TABLE user_settings ADD COLUMN water_goal_custom INTEGER NOT NULL DEFAULT 0;
-- Sugar from imported sources (USDA "Sugars, total"), so sweet drinks show calories AND sugar. NULL = unknown, never guessed.
ALTER TABLE food_items ADD COLUMN sugar_per_100 REAL;

-- 5. The Israeli Ministry of Health national nutrient database (Tzameret), imported at install time for the owner's private use.
INSERT OR IGNORE INTO food_sources (id, name, license, url, reliability, notes) VALUES
  ('MOH_TZAMERET', 'משרד הבריאות — מאגר המזון הלאומי (צמרת)', 'data.gov.il — imported for the owner''s private use', 'https://data.gov.il/dataset/nutrition-database', 'verified', 'Per 100 g, Israeli foods and dishes, Hebrew names. Added rows only (ids moh_<code>).');
CREATE INDEX IF NOT EXISTS idx_food_items_source ON food_items(source);

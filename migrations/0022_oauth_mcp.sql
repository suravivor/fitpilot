-- 0022 — Connection phase 2: OAuth 2.1 (authorization code + PKCE S256, dynamic client registration) for the MCP
-- endpoint. ADDITIVE ONLY. The access token an OAuth client receives is an ordinary assistant_tokens key
-- (channel 'oauth'): same minimal scopes, same immediate disconnect, same audit log as every other channel.
CREATE TABLE IF NOT EXISTS oauth_clients (
  id TEXT PRIMARY KEY,                 -- client_id (public client, no secret)
  name TEXT NOT NULL,                  -- client_name shown on the consent screen
  redirect_uris TEXT NOT NULL,         -- JSON array, exact match required
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash TEXT PRIMARY KEY,          -- sha256 of the code; the code itself is never stored
  client_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  code_challenge TEXT NOT NULL,        -- PKCE S256
  scopes TEXT NOT NULL,                -- JSON array
  expires_at TEXT NOT NULL,            -- 10 minutes
  used_at TEXT,
  token_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oauth_codes_user ON oauth_codes(user_id, created_at);

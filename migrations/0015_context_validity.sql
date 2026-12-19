-- 0015 — Structured assistant context (validity window, domains, provenance). ADDITIVE ONLY:
-- seven nullable columns on coach_memory and one index. No existing row is changed.
-- Existing memories keep NULL in every new column, which means exactly what they meant before:
-- always in effect (no start, no expiry), no domain, approval status as recorded at the time.
ALTER TABLE coach_memory ADD COLUMN starts_at TEXT;        -- ISO UTC; NULL = in effect from creation
ALTER TABLE coach_memory ADD COLUMN expires_at TEXT;       -- ISO UTC, exclusive; NULL = no expiry
ALTER TABLE coach_memory ADD COLUMN domains TEXT;          -- JSON array, e.g. ["fitness","sleep"]; NULL = none given
ALTER TABLE coach_memory ADD COLUMN approval TEXT;         -- 'user' (approved in-app) | 'auto_policy' (saved by domain policy) | NULL = before 0015
ALTER TABLE coach_memory ADD COLUMN origin_token_id TEXT;  -- assistant connection that sent it (no secret: the key row id)
ALTER TABLE coach_memory ADD COLUMN proposal_id TEXT;      -- assistant_proposals.id it came from
ALTER TABLE coach_memory ADD COLUMN received_at TEXT;      -- ISO UTC when FitPilot received it
CREATE INDEX IF NOT EXISTS idx_coach_memory_validity ON coach_memory(user_id, active, expires_at);

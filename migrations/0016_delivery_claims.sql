-- 0016 — Atomic delivery claims. ADDITIVE ONLY: one new table, no existing row touched.
-- One row per (user, coach event), shared by EVERY delivery channel (push, the user's assistant):
-- a channel must win this row with a single atomic upsert before it sends, so the same logical
-- message can never be sent twice — not by two overlapping assistant pulls, not by a retry,
-- not by push and the assistant at the same moment.
--   status  'claimed'   = a channel holds it (assistant: until lease_until; push: until it finishes)
--           'delivered' = sent successfully; never offered again
CREATE TABLE IF NOT EXISTS delivery_claims (
  user_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  channel TEXT NOT NULL,              -- 'push' | 'assistant'
  claim_id TEXT NOT NULL,             -- who holds it (an assistant pull id, or a push notification id)
  status TEXT NOT NULL DEFAULT 'claimed',
  claimed_at TEXT NOT NULL,           -- ISO UTC
  lease_until TEXT NOT NULL,          -- ISO UTC; after it an unreported assistant claim may be taken again
  delivered_at TEXT,
  PRIMARY KEY (user_id, event_id)
);
CREATE INDEX IF NOT EXISTS idx_delivery_claims_user ON delivery_claims(user_id, claimed_at);

-- 0010: editable site content (landing page), managed by the owner in /admin/landing.
-- Additive only. A draft never affects the live page; "publish" copies draft -> published.
-- The previous published version is kept so a publish can be undone.
CREATE TABLE IF NOT EXISTS site_content (
  key                TEXT PRIMARY KEY,
  draft              TEXT,
  draft_updated_at   TEXT,
  draft_updated_by   TEXT,
  published          TEXT,
  published_at       TEXT,
  published_by       TEXT,
  previous_published TEXT,
  version            INTEGER NOT NULL DEFAULT 0
);

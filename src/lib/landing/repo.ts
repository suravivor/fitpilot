// Storage for the landing page content (table site_content, migration 0010).
// Every read is fail-soft: if the table is missing or a row is broken, the
// caller gets the built-in defaults and the page still renders.
import { CONTENT_KEY, DEFAULT_LANDING, normalizeLanding, type LandingContent } from "./schema";

interface Row {
  draft: string | null;
  draft_updated_at: string | null;
  published: string | null;
  published_at: string | null;
  previous_published: string | null;
  version: number;
}

function parse(s: string | null): unknown {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

async function row(db: D1Database): Promise<Row | null> {
  return db
    .prepare("SELECT draft, draft_updated_at, published, published_at, previous_published, version FROM site_content WHERE key = ?")
    .bind(CONTENT_KEY)
    .first<Row>();
}

/** Public: the last published content, or the defaults. One D1 query; never throws. */
export async function getPublishedLanding(db: D1Database | null): Promise<{ content: LandingContent; source: "published" | "default" }> {
  if (!db) return { content: DEFAULT_LANDING, source: "default" };
  try {
    const r = await row(db);
    const raw = parse(r?.published ?? null);
    return raw ? { content: normalizeLanding(raw), source: "published" } : { content: DEFAULT_LANDING, source: "default" };
  } catch (e) {
    console.error("[landing] load failed, using defaults", (e as Error)?.message);
    return { content: DEFAULT_LANDING, source: "default" };
  }
}

export interface AdminLandingState {
  draft: LandingContent;
  hasDraft: boolean;
  dirty: boolean;
  draftUpdatedAt: string | null;
  publishedAt: string | null;
  canUndoPublish: boolean;
  version: number;
  tableReady: boolean;
}

export async function getAdminLanding(db: D1Database): Promise<AdminLandingState> {
  try {
    const r = await row(db);
    const published = parse(r?.published ?? null);
    const draft = parse(r?.draft ?? null) ?? published;
    return {
      draft: normalizeLanding(draft ?? DEFAULT_LANDING),
      hasDraft: !!r?.draft,
      dirty: !!r?.draft && r.draft !== r.published,
      draftUpdatedAt: r?.draft_updated_at ?? null,
      publishedAt: r?.published_at ?? null,
      canUndoPublish: !!r?.previous_published,
      version: r?.version ?? 0,
      tableReady: true,
    };
  } catch {
    return { draft: DEFAULT_LANDING, hasDraft: false, dirty: false, draftUpdatedAt: null, publishedAt: null, canUndoPublish: false, version: 0, tableReady: false };
  }
}

const now = () => new Date().toISOString();

export async function saveLandingDraft(db: D1Database, userId: string, content: LandingContent): Promise<void> {
  await db
    .prepare(
      `INSERT INTO site_content (key, draft, draft_updated_at, draft_updated_by) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET draft = excluded.draft, draft_updated_at = excluded.draft_updated_at, draft_updated_by = excluded.draft_updated_by`
    )
    .bind(CONTENT_KEY, JSON.stringify(content), now(), userId)
    .run();
}

/** Copies the saved draft to the live page. Returns false if there is no draft. */
export async function publishLanding(db: D1Database, userId: string): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE site_content SET previous_published = COALESCE(published, '{}'), published = draft, published_at = ?, published_by = ?, version = version + 1
        WHERE key = ? AND draft IS NOT NULL`
    )
    .bind(now(), userId, CONTENT_KEY)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

/** Restores the previous published version (one step back) and resets the draft to it. */
export async function undoLandingPublish(db: D1Database, userId: string): Promise<boolean> {
  const r = await db
    .prepare(
      `UPDATE site_content SET published = previous_published, draft = previous_published, previous_published = NULL,
              published_at = ?, published_by = ?, draft_updated_at = ?, version = version + 1
        WHERE key = ? AND previous_published IS NOT NULL`
    )
    .bind(now(), userId, now(), CONTENT_KEY)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

/** Throws away unpublished draft changes (the editor then shows the live content). */
export async function discardLandingDraft(db: D1Database): Promise<void> {
  await db.prepare("UPDATE site_content SET draft = published WHERE key = ?").bind(CONTENT_KEY).run();
}

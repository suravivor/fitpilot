// Who is asking, in one query: id, locale, timezone and profile.
//
// Fixes a 1.x bug: the locale was copied into the JWT at login and never
// refreshed, so changing the language in Settings had no effect until the
// user logged out and back in. Locale (and timezone) are now read from the
// database on every request, so the setting applies immediately.
import { redirect } from "next/navigation";
import { getUserId } from "./session";
import { getDb } from "./cf";
import { getDictionary, type Locale } from "@/i18n";
import type { Dictionary } from "@/i18n/he";
import { safeTz } from "./time";
import type { UserProfile } from "./db";

export interface Viewer {
  userId: string;
  email: string;
  displayName: string | null;
  locale: Locale;
  tz: string;
  profile: UserProfile & {
    activity_level: string | null;
    training_days_per_week: number | null;
    dietary_prefs: string | null;
    allergies: string | null;
    equipment: string | null;
  };
  t: Dictionary;
}

interface Row extends Record<string, unknown> {
  id: string;
  email: string;
  display_name: string | null;
  locale: string;
}

export async function getViewer(): Promise<Viewer | null> {
  const userId = await getUserId();
  if (!userId) return null;
  return viewerFromUserId(getDb(), userId);
}

/**
 * The same viewer context, built from a user id that was already authenticated
 * elsewhere (FitPilot Connect resolves it from an assistant key). No session logic here.
 */
export async function viewerFromUserId(db: D1Database, userId: string): Promise<Viewer | null> {
  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.display_name, u.locale, p.*
         FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id
        WHERE u.id = ?`
    )
    .bind(userId)
    .first<Row>();
  // A valid JWT for a user that no longer exists (e.g. deleted account)
  // is treated exactly like no session.
  if (!row) return null;

  const locale: Locale = row.locale === "en" ? "en" : "he";
  const profile = { ...(row as unknown as Viewer["profile"]), user_id: row.id };
  return {
    userId: row.id,
    email: row.email,
    displayName: row.display_name,
    locale,
    tz: safeTz(profile.timezone as string | undefined),
    profile,
    t: getDictionary(locale),
  };
}

/** For server pages: redirect to /login (and /onboarding) when needed. */
export async function requirePageViewer(opts: { allowIncompleteOnboarding?: boolean } = {}): Promise<Viewer> {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  if (!opts.allowIncompleteOnboarding && !viewer.profile.onboarding_completed_at) redirect("/onboarding");
  return viewer;
}

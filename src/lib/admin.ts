// Owner-only area. Recovered on 7.12.2026 from the live build (0ed73af+release-202612061216): same queries, same rules.
// Access: the e-mail must be listed in the ADMIN_EMAILS variable (comma-separated). No health data is ever shown.
import { getVar } from "./cf";

export function isAdmin(email: string | null | undefined): boolean {
  const list = getVar("ADMIN_EMAILS");
  return (
    !!email &&
    (list ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.includes("@"))
      .includes(email.trim().toLowerCase())
  );
}

export interface SignupRow {
  email: string;
  display_name: string | null;
  created_at: string;
  onboarded: number;
  last_active: string | null;
}

/** Sign-ups and activity only (who registered, who is active). */
export async function signupReport(db: D1Database, limit = 500) {
  const [totals, rows] = await db.batch([
    db.prepare(`SELECT COUNT(*) AS total,
              SUM(CASE WHEN u.created_at >= datetime('now','-7 days') THEN 1 ELSE 0 END) AS last_week,
              SUM(CASE WHEN p.onboarding_completed_at IS NOT NULL THEN 1 ELSE 0 END) AS onboarded
         FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id`),
    db
      .prepare(
        `SELECT u.email, u.display_name, u.created_at,
                CASE WHEN p.onboarding_completed_at IS NOT NULL THEN 1 ELSE 0 END AS onboarded,
                MAX(COALESCE((SELECT MAX(m.created_at) FROM meals m WHERE m.user_id = u.id), ''),
                    COALESCE((SELECT MAX(w.created_at) FROM workouts w WHERE w.user_id = u.id), '')) AS last_active
           FROM users u LEFT JOIN user_profiles p ON p.user_id = u.id
          ORDER BY u.created_at DESC
          LIMIT ?`
      )
      .bind(limit),
  ]);
  const t = ((totals.results?.[0] ?? {}) as { total?: number; last_week?: number; onboarded?: number });
  const users = ((rows.results ?? []) as SignupRow[]).map((r) => ({ ...r, last_active: r.last_active || null }));
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString().replace("T", " ").slice(0, 19);
  return {
    total: Number(t.total ?? 0),
    lastWeek: Number(t.last_week ?? 0),
    onboarded: Number(t.onboarded ?? 0),
    activeLastWeek: users.filter((u) => u.last_active && u.last_active >= weekAgo).length,
    users,
  };
}

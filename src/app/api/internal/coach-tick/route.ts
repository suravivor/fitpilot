import { getDb, getVar } from "@/lib/cf";
import { fail, handleError, json } from "@/lib/api";
import { runForUser, type TickUser } from "@/lib/coach/engine";
import { safeTz } from "@/lib/time";
import { countQueries } from "@/lib/d1-count";

export const runtime = "edge";

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/**
 * One user per request. On Workers Free every request gets 10 ms CPU and 50
 * D1 queries; one user's tick uses roughly 15–35 queries, so batching
 * several users into one request would exceed the query limit.
 */
const BATCH = 1;
/** Workers Free: 50 D1 queries per invocation. Reported so Preview checks can assert headroom. */
const D1_QUERY_BUDGET = 50;

/**
 * Called by the scheduler Worker (workers/coach-cron) every 15 minutes.
 * Processes users in pages (`?after=<userId>`), so it scales without
 * hitting per-request limits; the Worker follows `next` until done.
 */
export async function POST(req: Request) {
  try {
    const secret = getVar("CRON_SECRET");
    const given = req.headers.get("x-cron-secret") ?? "";
    if (!secret || secret.length < 16 || !timingSafeEqual(given, secret)) return fail("FORBIDDEN", 403);

    const after = new URL(req.url).searchParams.get("after") ?? "";
    const counted = countQueries(getDb());
    const db = counted.db;
    const { results } = await db
      .prepare(
        `SELECT u.id, u.locale, u.display_name, p.timezone, p.age, p.height_cm, p.sex, p.activity_level, p.dietary_prefs, p.allergies,
                p.training_days_per_week
           FROM users u
           JOIN user_profiles p ON p.user_id = u.id
           LEFT JOIN user_settings s ON s.user_id = u.id
          WHERE p.onboarding_completed_at IS NOT NULL
            AND COALESCE(s.proactive_coaching_enabled, 1) = 1
            AND u.id > ?
          ORDER BY u.id ASC
          LIMIT ?`
      )
      .bind(after, BATCH)
      .all<Record<string, unknown>>();

    const now = new Date();
    const reports = [];
    let errors = 0;
    for (const r of results ?? []) {
      const u: TickUser = {
        userId: r.id as string,
        locale: r.locale === "en" ? "en" : "he",
        tz: safeTz(r.timezone as string),
        name: (r.display_name as string) ?? null,
        profile: {
          age: (r.age as number) ?? null,
          height_cm: (r.height_cm as number) ?? null,
          sex: (r.sex as string) ?? null,
          activity_level: (r.activity_level as string) ?? null,
          dietary_prefs: (r.dietary_prefs as string) ?? null,
          allergies: (r.allergies as string) ?? null,
          training_days_per_week: (r.training_days_per_week as number) ?? null,
        },
      };
      try {
        const rep = await runForUser(db, u, now, true);
        if (rep.generated.length || rep.pushed.length) reports.push(rep);
      } catch (e) {
        errors++;
        console.error("[coach-tick] user failed", u.userId, e);
      }
    }
    const list = results ?? [];
    if (counted.count() > D1_QUERY_BUDGET * 0.8) console.warn("[coach-tick] D1 queries near the Free limit", counted.count());
    return json({
      processed: list.length,
      errors,
      next: list.length === BATCH ? (list[list.length - 1].id as string) : null,
      d1Queries: counted.count(),
      d1QueryBudget: D1_QUERY_BUDGET,
      reports,
    });
  } catch (e) {
    return handleError(e);
  }
}

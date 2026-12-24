// "Why did my target change?" — the user-visible history (migration 0020).
export interface TargetChange {
  id: string;
  kind: "onboarding" | "weekly_approved" | "user_edit" | "other";
  from: { calories: number; protein: number; carbs: number; fat: number } | null;
  to: { calories: number; protein: number; carbs: number; fat: number };
  reason: string;
  basis: Record<string, unknown> | null;
  at: string;
}

export async function recentTargetChanges(db: D1Database, userId: string, limit = 10): Promise<TargetChange[]> {
  const { results } = await db
    .prepare(`SELECT id, kind, from_json, to_json, reason, basis_json, created_at FROM target_changes WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`)
    .bind(userId, limit)
    .all<{ id: string; kind: TargetChange["kind"]; from_json: string | null; to_json: string; reason: string; basis_json: string | null; created_at: string }>();
  return (results ?? []).map((r) => ({
    id: r.id,
    kind: r.kind,
    from: r.from_json ? JSON.parse(r.from_json) : null,
    to: JSON.parse(r.to_json),
    reason: r.reason,
    basis: r.basis_json ? JSON.parse(r.basis_json) : null,
    at: r.created_at,
  }));
}

export const CHANGE_KIND_HE: Record<TargetChange["kind"], string> = {
  onboarding: "יעד התחלתי",
  weekly_approved: "אישרת בבדיקה השבועית",
  user_edit: "שינית בעצמך",
  other: "עדכון",
};

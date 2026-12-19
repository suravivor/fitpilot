// The 14-day real-use observation of coach delivery (started 7.12.2026). Aggregates only — no message text,
// no health data. It never declares success before 14 real days have passed.
export const OBSERVATION_START = "2026-12-07";
export const OBSERVATION_DAYS = 14;

export interface DeliveryDay {
  date: string;
  coachMessages: number;
  pushReserved: number;
  pushSent: number;
  pushFailed: number;
  pushNoDevice: number;
  pushOpened: number;
  assistantDeliveries: number;
  /** Same event pushed AND reported delivered by the assistant (by event id, or by topic the same day). Goal: 0. */
  duplicates: number;
  recSuggested: number;
  recAccepted: number;
  recRejected: number;
  recDone: number;
}

export function observationProgress(today: string, start = OBSERVATION_START) {
  const days = Math.floor((Date.parse(today) - Date.parse(start)) / 86_400_000) + 1;
  const elapsed = Math.max(0, Math.min(OBSERVATION_DAYS, days));
  return { start, elapsed, complete: days > OBSERVATION_DAYS, label: days > OBSERVATION_DAYS ? `התצפית הושלמה (${OBSERVATION_DAYS} ימים)` : `יום ${elapsed} מתוך ${OBSERVATION_DAYS}. אין עדיין מסקנה.` };
}

const n = (x: unknown) => Number(x ?? 0);

/** Per UTC day, all users (admin only). Fails soft per part so an older schema still reports what it can. */
export async function deliveryReport(db: D1Database, from = OBSERVATION_START): Promise<DeliveryDay[]> {
  const q = async <T,>(sql: string): Promise<T[]> => {
    try { return ((await db.prepare(sql).bind(from).all<T>()).results ?? []) as T[]; } catch { return []; }
  };
  const [msgs, push, opened, asst, dup, recs] = await Promise.all([
    q<{ d: string; c: number }>(`SELECT substr(created_at,1,10) AS d, COUNT(*) AS c FROM coach_messages WHERE role = 'coach' AND kind <> 'chat' AND created_at >= ? GROUP BY d`),
    q<{ d: string; r: number; s: number; f: number; nd: number }>(
      `SELECT substr(created_at,1,10) AS d, COUNT(*) AS r, SUM(status='SENT') AS s, SUM(status='FAILED') AS f, SUM(status='NO_SUBSCRIPTION') AS nd FROM notifications WHERE kind <> 'test' AND created_at >= ? GROUP BY d`
    ),
    q<{ d: string; c: number }>(`SELECT substr(created_at,1,10) AS d, COUNT(*) AS c FROM notifications WHERE opened_at IS NOT NULL AND created_at >= ? GROUP BY d`),
    q<{ d: string; c: number }>(`SELECT substr(created_at,1,10) AS d, COUNT(*) AS c FROM assistant_actions WHERE kind = 'delivery' AND status = 'ok' AND created_at >= ? GROUP BY d`),
    q<{ d: string; c: number }>(
      `SELECT substr(n.created_at,1,10) AS d, COUNT(DISTINCT n.id) AS c FROM notifications n JOIN assistant_actions a
         ON a.user_id = n.user_id AND a.kind = 'delivery' AND a.status = 'ok' AND substr(a.created_at,1,10) = substr(n.created_at,1,10)
        AND (a.detail LIKE '% eid=' || n.dedupe_key)
       WHERE n.status = 'SENT' AND n.created_at >= ? GROUP BY d`
    ),
    q<{ d: string; s: number; a: number; r: number; dn: number }>(
      `SELECT substr(suggested_at,1,10) AS d, COUNT(*) AS s, SUM(responded_at IS NOT NULL AND status <> 'rejected') AS a, SUM(status='rejected') AS r, SUM(status='done') AS dn FROM coach_recommendations WHERE suggested_at >= ? GROUP BY d`
    ),
  ]);
  const days = new Set<string>([...msgs, ...push, ...asst, ...recs].map((x) => x.d));
  const by = <T extends { d: string }>(xs: T[], d: string) => xs.find((x) => x.d === d);
  return [...days].sort().map((d) => {
    const p = by(push, d);
    const r = by(recs, d);
    return {
      date: d,
      coachMessages: n(by(msgs, d)?.c),
      pushReserved: n(p?.r),
      pushSent: n(p?.s),
      pushFailed: n(p?.f),
      pushNoDevice: n(p?.nd),
      pushOpened: n(by(opened, d)?.c),
      assistantDeliveries: n(by(asst, d)?.c),
      duplicates: n(by(dup, d)?.c),
      recSuggested: n(r?.s),
      recAccepted: n(r?.a),
      recRejected: n(r?.r),
      recDone: n(r?.dn),
    };
  });
}

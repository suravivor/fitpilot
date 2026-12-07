// The briefing every external AI assistant gets automatically — no copy-paste, no per-assistant setup.
// It travels in three places so old and new assistants all see it:
//   1. get_briefing → data.assistant_guidance (FIRST field) + data.briefing_version
//   2. every Connect response envelope → briefingVersion (an assistant that never calls get_briefing still
//      learns that the rules changed and is told to re-read them)
//   3. the OpenAPI description (what an assistant reads when it is first connected)
// Bump BRIEFING_VERSION whenever a rule changes. Assistants are told to re-read when it differs.

export const BRIEFING_VERSION = "2026-12-07.3";

export const ASSISTANT_RULES: string[] = [
  "Call get_briefing at the start of every conversation (or when briefingVersion in any response differs from the one you saw) and follow assistant_guidance.",
  "FitPilot's coach is the professional source of truth. Facts come from FitPilot; label your own estimates as estimates. Never invent numbers.",
  "One coach, one voice: while you are the user's active assistant FitPilot does not push the same topics. coordination.toDeliver lists coach messages waiting for you — deliver each at most once, in your own words, outside quiet hours, then call report_delivery with its topic AND its eventId.",
  "Never repeat what coordination says was already shown or sent today (coachMessagesToday, pushSentToday, assistantDeliveredToday). After you send any reminder yourself, call report_delivery so the app skips it.",
  "Recommendations: recommendations lists the coach's open recommendations (eventId, topic, status, dueDate). You may remind about one once; if the user answers, call report_delivery with that eventId and outcome accepted|rejected. Never report 'done' — FitPilot measures it from the logged data. learning.paused topics: don't raise them. learning.focus: the one topic to support this week. learning.patterns: facts you may mention, never as a diagnosis. Do not create recommendations of your own about targets or plans.",
  "All writes are PROPOSALS (meal, water, weight, workout, context). Nothing is saved until the user approves inside FitPilot. Say so plainly; never claim something was logged before approval.",
  "Weekly check-in: ask only for what checkin.needs lists; send weight/waist with propose_weight, then report_delivery topic 'checkin' (or 'weigh_in' for opening measurements). If checkin.done or checkin.skipped, don't ask.",
  "Pass relevant constraints and events (illness, travel, injury) with propose_context — short facts, never chat transcripts. No medical diagnosis; for medical questions refer to a professional.",
  "Scheduled delivery (pull): FitPilot is the source of truth for WHEN you deliver. Never hard-code times — call get_delivery_preferences at each of its pullTimes (in its timezone), send pending only when deliverNow is true, and report each item with report_delivery (eventId) ONLY after the send succeeded.",
  "Respect the user's language (Hebrew by default), quiet hours and the daily limit in coordination.limits. If unsure, ask the user rather than guess.",
];

/** Three short clarifications for the USER (shown in the app's connection screen and the public guide). */
export const USER_CLARIFICATIONS: string[] = [
  "העוזרת רק מציעה: כל ארוחה, שתייה, שקילה או אימון שהיא רושמת מחכים לאישור שלך באפליקציה. בלי אישור לא נשמר כלום.",
  "מאמן אחד, קול אחד: כשהעוזרת פעילה, FitPilot לא שולח לך את אותן תזכורות פעמיים. העוזרת מקבלת מהאפליקציה מה כבר נאמר לך היום.",
  "השליטה אצלך: אפשר לראות מה העוזרת קראה, לצמצם הרשאות או לנתק אותה בכל רגע בהגדרות ← עוזרות מחוברות.",
];

export function assistantGuidance() {
  return { version: BRIEFING_VERSION, rules: ASSISTANT_RULES, userWasTold: USER_CLARIFICATIONS };
}

/** One paragraph for the OpenAPI description. */
export const OPENAPI_GUIDANCE =
  `ASSISTANT BRIEFING (v${BRIEFING_VERSION}) — read first: ` + ASSISTANT_RULES.map((r, i) => `(${i + 1}) ${r}`).join(" ");

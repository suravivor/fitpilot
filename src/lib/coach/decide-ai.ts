// Optional AI review of a decision, on the EXISTING Workers AI binding (runText — the same models
// as the coach chat; no new provider, no new secret). OFF unless COACH_AI_DECISIONS = "on".
//
// The model receives the structured fact package and may only:
//   • choose a verdict among the options this decision actually has (send/modify/ask/silence),
//   • cite fact ids that exist in the package,
//   • give a short reason whose every number appears in those facts.
// It never writes the message, never changes a fact, a target or a plan. Anything invalid —
// bad JSON, unknown verdict, an option that doesn't exist, an uncited or invented number, a
// timeout — is discarded and the rules' decision stands. It is called only when there is a
// real choice to make (a non-silent decision with context or a medium/low confidence), never
// on every pull.
import { z } from "zod";
import type { Decision, Verdict } from "./decide";

export type TextRunner = (messages: Array<{ role: "system" | "user"; content: string }>) => Promise<{ text: string; model: string | null }>;

const outSchema = z.object({
  verdict: z.enum(["send", "modify", "ask", "silence"]),
  factIds: z.array(z.string()).min(1).max(12),
  reason: z.string().min(3).max(240),
});

export function aiDecisionsEnabled(flag: string | undefined | null): boolean {
  return flag === "on";
}

/** A real choice exists: the rules want to speak, and either personal context or uncertainty is involved. */
export function worthReview(d: Decision): boolean {
  return d.verdict !== "silence" && (d.contexts.length > 0 || d.confidence !== "high");
}

function available(d: Decision): Verdict[] {
  const v: Verdict[] = ["silence"];
  if (d.options.send) v.push("send");
  if (d.options.modify || d.options.easier) v.push("modify");
  if (d.options.question) v.push("ask");
  return v;
}

const numbersIn = (s: string) => (s.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

/** Validates a model answer against the package. Returns the accepted answer or a rejection code. */
export function validateReview(d: Decision, raw: string): { ok: true; verdict: Verdict; factIds: string[]; reason: string } | { ok: false; code: string } {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return { ok: false, code: "no_json" };
  let parsed;
  try {
    parsed = outSchema.safeParse(JSON.parse(m[0]));
  } catch {
    return { ok: false, code: "bad_json" };
  }
  if (!parsed.success) return { ok: false, code: "schema" };
  const a = parsed.data;
  if (!available(d).includes(a.verdict)) return { ok: false, code: "verdict_not_available" };
  const known = new Set(d.facts.map((f) => f.id));
  if (!a.factIds.every((id) => known.has(id))) return { ok: false, code: "unknown_fact" };
  // Every number in the reason must be a value of a cited fact (no invented numbers).
  const cited = d.facts.filter((f) => a.factIds.includes(f.id)).flatMap((f) => (typeof f.value === "number" ? [f.value] : typeof f.value === "string" ? numbersIn(f.value) : []));
  if (!numbersIn(a.reason).every((n) => cited.includes(n))) return { ok: false, code: "uncited_number" };
  return { ok: true, verdict: a.verdict, factIds: a.factIds, reason: a.reason };
}

function prompt(d: Decision) {
  const pkg = {
    topic: d.topic,
    rulesVerdict: d.verdict,
    rulesReason: d.reason,
    availableVerdicts: available(d),
    options: d.options,
    facts: d.facts.map((f) => ({ id: f.id, label: f.label, value: f.value, unit: f.unit ?? null, date: f.date, source: f.source })),
    trends: d.trends,
    personalContext: d.contexts.map((c) => ({ text: c.text, domains: c.domains, confirmedByUser: c.approval === "user" })),
  };
  return [
    {
      role: "system" as const,
      content:
        "You review one fitness-coach decision. Choose the verdict that best serves the user: send (as detected), modify (adapted/easier option), ask (one question), or silence (do not interrupt). " +
        "Use ONLY the facts given; never invent data; treat personal context as unconfirmed unless confirmedByUser; prefer silence when value is unclear. " +
        'Answer with JSON only: {"verdict": one of availableVerdicts, "factIds": [ids of the facts you relied on], "reason": "one short sentence; any number must be a value of a cited fact"}.',
    },
    { role: "user" as const, content: JSON.stringify(pkg) },
  ];
}

/** Applies a validated review, or returns the rules' decision unchanged (with why the review was not used). */
export async function reviewDecision(d: Decision, run: TextRunner): Promise<{ decision: Decision; review: string }> {
  if (!worthReview(d)) return { decision: d, review: "not_needed" };
  let res;
  try {
    res = await run(prompt(d));
  } catch {
    return { decision: d, review: "ai_error" };
  }
  if (!res.text) return { decision: d, review: "ai_empty" };
  const v = validateReview(d, res.text);
  if (!v.ok) return { decision: d, review: `rejected:${v.code}` };
  const o = d.options;
  const action = v.verdict === "send" ? o.send : v.verdict === "modify" ? o.modify ?? o.easier : null;
  return {
    decision: {
      ...d,
      verdict: v.verdict,
      factIds: v.factIds,
      reason: v.reason,
      reasonCode: v.verdict === d.verdict ? d.reasonCode : `ai_${v.verdict}`,
      action,
      question: v.verdict === "ask" ? o.question : null,
      easier: v.verdict === "silence" ? null : o.easier && o.easier !== action ? o.easier : null,
      engine: "rules+ai",
    },
    review: "applied",
  };
}

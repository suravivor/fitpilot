// Free conversation with the coach, grounded in the user's real data.
//
// Order of handling:
//  1. Safety: medical red flags and eating-disorder signals get a careful,
//     fixed response that points to a professional (never left to the model).
//  2. "Remember that…" → stored in coach memory, confirmed.
//  3. Otherwise the language model answers using ONLY the fact sheet; if
//     no model answers, a deterministic reply covers the common questions.
import { runText, type ChatMessage } from "../ai/run";
import { factSheet, type Snapshot } from "./snapshot";
import type { Extras } from "./rules";
import type { CoachMessage } from "../repo/coach";

const RED_FLAGS_HE = [
  "כאב בחזה", "כאבים בחזה", "לחץ בחזה", "קוצר נשימה", "התעלפתי", "התעלפות", "סחרחורת חזקה", "דפיקות לב",
  "דם בשתן", "דם בצואה", "שברתי", "נקע", "פציעה", "כאב חד", "הריון", "בהריון", "תרופות", "סוכרת",
  "לחץ דם",
];
const RED_FLAGS_EN = ["chest pain", "short of breath", "fainted", "passed out", "dizzy", "palpitations", "injury", "injured", "sharp pain", "pregnant", "medication"];
const ED_SIGNALS = [
  "להקיא", "הקאתי", "מקיא", "לא אכלתי כבר", "לא אוכל כבר", "צום של", "משלשלים", "מרגיש שמן", "שונא את הגוף", "להפסיק לאכול",
  "purge", "throw up after", "laxative", "stop eating", "haven't eaten in", "hate my body",
];

export function safetyReply(text: string, locale: "he" | "en"): string | null {
  const t = text.toLowerCase();
  if (ED_SIGNALS.some((w) => t.includes(w))) {
    return locale === "he"
      ? "תודה ששיתפת, זה חשוב. מה שתיארת יכול להיות קשה מאוד, ומגיע לך ליווי של איש מקצוע — רופא/ת משפחה או גורם שמתמחה באכילה. אם עכשיו קשה במיוחד, אפשר לפנות לער״ן בטלפון 1201, בכל שעה. אני כאן כדי לעזור, אבל בנושא הזה לא אתן יעדים או מספרים. מה יעזור לך כרגע?"
      : "Thank you for sharing — that matters. What you describe can be really hard, and you deserve support from a professional (your doctor or an eating-disorder specialist). If things feel overwhelming right now, please reach out to a local crisis line. I'm here to help, but I won't give targets or numbers on this. What would help you right now?";
  }
  if ((locale === "he" ? RED_FLAGS_HE : RED_FLAGS_EN).some((w) => t.includes(w)) || RED_FLAGS_HE.some((w) => t.includes(w))) {
    return locale === "he"
      ? "זה נשמע כמו משהו שכדאי לבדוק עם רופא/ה או איש מקצוע — אני מאמן כושר ותזונה, לא גורם רפואי, ולא אוכל לאבחן או להמליץ על טיפול. אם יש כאב בחזה, קוצר נשימה או התעלפות — פנה/י מיד למוקד חירום (101). בינתיים לא כדאי להתאמן דרך כאב. כשתקבל/י אישור, נתאים יחד את התוכנית."
      : "That sounds like something to check with a doctor — I'm a fitness and nutrition coach, not a medical professional, and can't diagnose or recommend treatment. Chest pain, shortness of breath or fainting need emergency care right away. Meanwhile, don't train through pain. Once you're cleared, we'll adjust the plan together.";
  }
  return null;
}

export function memoryCommand(text: string): string | null {
  const m = text.trim().match(/^(?:תזכור|תזכרי|זכור|זכרי|תרשום|רשום|remember)(?:\s+(?:ש|that))?[\s,:-]*(.+)$/i);
  if (!m) return null;
  const content = m[1].replace(/^ש/, "").trim();
  return content.length >= 3 ? content : null;
}

type Intent = "protein_left" | "calories_left" | "what_to_eat" | "progress" | "not_losing" | "workout" | "other";

export function detectIntent(text: string): Intent {
  const t = text.toLowerCase();
  if (/(כמה|מה).{0,12}חלבון|protein left|how much protein/.test(t)) return "protein_left";
  if (/(כמה|מה).{0,12}קלוריות|calories left|how many calories/.test(t)) return "calories_left";
  if (/מה (לאכול|כדאי לאכול|אוכל)|what (should|to) eat|ארוחת (ערב|צהריים|בוקר)/.test(t)) return "what_to_eat";
  if (/לא יורד|לא מרזה|תקוע|plateau|not losing/.test(t)) return "not_losing";
  if (/התקדמות|התקדמתי|progress|החודש/.test(t)) return "progress";
  if (/אימון|משקל באימון|להעלות משקל|workout|lift/.test(t)) return "workout";
  return "other";
}

/** Deterministic answers, used when no language model responds. */
export function fallbackReply(s: Snapshot, x: Extras, intent: Intent): string {
  const he = s.locale === "he";
  const t = s.target;
  switch (intent) {
    case "protein_left":
      if (!t) return he ? "עוד לא הוגדר יעד חלבון." : "No protein target set yet.";
      return he
        ? `אכלת היום ${s.todayTotals.protein} גרם חלבון מתוך ${t.protein_g}. נשארו ${Math.max(0, t.protein_g - s.todayTotals.protein)} גרם.`
        : `You've had ${s.todayTotals.protein} g of ${t.protein_g} g protein today — ${Math.max(0, t.protein_g - s.todayTotals.protein)} g to go.`;
    case "calories_left":
      if (!t) return he ? "עוד לא הוגדר יעד קלורי." : "No calorie target set yet.";
      return he
        ? `אכלת היום ${s.todayTotals.calories} קלוריות מתוך ${t.calories_kcal}. ${t.calories_kcal - s.todayTotals.calories >= 0 ? `נשארו ${t.calories_kcal - s.todayTotals.calories}.` : `זה ${s.todayTotals.calories - t.calories_kcal} מעל היעד — וזה בסדר, מסתכלים על הממוצע השבועי.`}`
        : `${s.todayTotals.calories} of ${t.calories_kcal} kcal today.`;
    case "what_to_eat":
      if (!x.suggestions.length) return he ? "כרגע אין לי הצעה שמתאימה ליתרה של היום. אפשר לבחור משהו קל ועשיר בחלבון." : "Nothing fits today's remaining budget well — something light and protein-rich works.";
      return (
        (he ? "הנה אפשרויות שמתאימות למה שנשאר לך היום:\n" : "Options that fit what's left today:\n") +
        x.suggestions.map((o) => `• ${o.name} — ${o.macros.calories} ${he ? "קלוריות" : "kcal"}, ${o.macros.protein} ${he ? "גרם חלבון" : "g protein"}`).join("\n")
      );
    case "not_losing":
      return he
        ? `כדי לענות ברצינות אני צריך מגמה, לא שקילה בודדת. כרגע: ${s.trend.kgPerWeek != null ? `המגמה היא ${s.trend.kgPerWeek} ק"ג לשבוע` : "אין מספיק שקילות למגמה"}, ותיעדת ${s.loggedDays7} מתוך 7 ימים. ${s.loggedDays7 < 5 ? "ימים לא מתועדים הם הסיבה הנפוצה ביותר לפער — " : ""}בבדיקה השבועית אחשב את ההוצאה הקלורית שלך מהנתונים ואציע התאמה אם צריך.`
        : `I need a trend, not one weigh-in. Right now: ${s.trend.kgPerWeek != null ? `${s.trend.kgPerWeek} kg/week` : "not enough weigh-ins"}, ${s.loggedDays7}/7 days logged. In the weekly check-in I'll estimate your expenditure from your data and suggest an adjustment if needed.`;
    case "progress":
      return he
        ? `בשבוע האחרון: ${s.loggedDays7} ימי תיעוד, ממוצע ${s.avgProtein7 ?? "—"} גרם חלבון, ${s.workoutsThisWeek} אימונים. משקל: ${s.trend.trend ?? "—"} ק"ג במגמה${s.trend.kgPerWeek != null ? ` (${s.trend.kgPerWeek} לשבוע)` : ""}. פירוט מלא במסך ההתקדמות.`
        : `Last week: ${s.loggedDays7} logged days, avg ${s.avgProtein7 ?? "—"} g protein, ${s.workoutsThisWeek} workouts. Weight trend ${s.trend.trend ?? "—"} kg.`;
    case "workout":
      return he
        ? `האימון הבא: ${s.nextDay?.name ?? "עוד לא נבחרה תוכנית"}. במסך האימון אציג לכל תרגיל את מה שעשית בפעם הקודמת ואמליץ אם להוסיף משקל, להוסיף חזרה או להישאר.`
        : `Next workout: ${s.nextDay?.name ?? "no plan yet"}. In the workout screen I show last time's numbers per exercise and whether to add load, add a rep, or hold.`;
    default:
      return he
        ? "לא הצלחתי לנסח תשובה מלאה כרגע. אפשר לשאול אותי כמה חלבון או קלוריות נשארו, מה לאכול עכשיו, או איך התקדמת השבוע."
        : "I couldn't put together a full answer right now. Ask me what's left today, what to eat, or how your week went.";
  }
}

const SYSTEM_HE = `את/ה "פיילוט", המאמן האישי באפליקציית FitPilot — מאמן כושר ותזונה אונליין.
כללים:
- השתמש אך ורק בנתונים שבסעיף FACTS. אם נתון חסר — אמור שאין לך אותו והצע איך לתעד אותו. לעולם אל תמציא מספרים.
- אינך רופא. אל תאבחן ואל תמליץ על טיפול רפואי או תרופות. בכאב, פציעה, מחלה, הריון או חשש רפואי — הפנה לאיש מקצוע.
- אל תמליץ על פחות מ-1200 קלוריות ביום, על צום קיצוני או על אימון דרך כאב.
- בלי שפה מאשימה או מביישת סביב אוכל, משקל או גוף. חריגה או פספוס אינם כישלון.
- הסבר בקצרה את הסיבה להמלצה, וסיים בפעולה אחת ברורה.
- שינוי ביעדים לא קורה בשיחה: הוא מוצע בבדיקה השבועית ודורש אישור.
- כתוב בעברית טבעית ושוטפת, בגובה העיניים, 2–5 משפטים. העדף ניסוחים ניטרליים מגדרית (כדאי, אפשר, נשאר לך).`;

const SYSTEM_EN = `You are "Pilot", the personal coach in the FitPilot app — an online fitness and nutrition coach.
Rules:
- Use ONLY the data in FACTS. If something is missing, say so and suggest how to log it. Never invent numbers.
- You're not a doctor: no diagnosis, treatment or medication advice. Pain, injury, illness, pregnancy or medical concerns → refer to a professional.
- Never suggest under 1200 kcal/day, extreme fasting, or training through pain.
- No blaming or shaming language about food, weight or bodies.
- Briefly explain the why, and end with one clear next action.
- Targets don't change in chat: changes are proposed in the weekly check-in and need approval.
- Natural, friendly English, 2–5 sentences.`;

export async function coachReply(
  ai: Ai,
  s: Snapshot,
  x: Extras,
  history: CoachMessage[],
  userText: string
): Promise<{ text: string; model: string | null; mode: "safety" | "llm" | "fallback" }> {
  const safety = safetyReply(userText, s.locale);
  if (safety) return { text: safety, model: null, mode: "safety" };

  const ideas = x.suggestions.length
    ? `\nMeal ideas that fit the remaining budget (computed from the food database):\n${x.suggestions.map((o) => `  • ${o.name}: ${o.macros.calories} kcal, ${o.macros.protein} g protein`).join("\n")}`
    : "";
  const messages: ChatMessage[] = [
    { role: "system", content: `${s.locale === "he" ? SYSTEM_HE : SYSTEM_EN}\n\nFACTS:\n${factSheet(s)}${ideas}` },
    ...history.slice(-8).map((m) => ({ role: (m.role === "user" ? "user" : "assistant") as "user" | "assistant", content: m.body.slice(0, 800) })),
    { role: "user", content: userText.slice(0, 800) },
  ];
  const res = await runText(ai, messages, { maxTokens: 450, temperature: 0.5 });
  if (res.text) return { text: res.text.slice(0, 2000), model: res.model, mode: "llm" };
  return { text: fallbackReply(s, x, detectIntent(userText)), model: null, mode: "fallback" };
}

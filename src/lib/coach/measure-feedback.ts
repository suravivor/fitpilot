// Feedback after a weight / waist reading, in the coach's four parts:
// data → meaning → recommendation → why. Never a trend from a single reading,
// never a strong conclusion from one week, never a change to targets or plans.
export interface Reading {
  value: number;
  date: string; // YYYY-MM-DD
}

export interface MeasureFeedback {
  data: string;
  meaning: string;
  recommendation: string;
  why: string;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(r1(n))}`;

export function measureFeedback(kind: "weight" | "waist", last: Reading | null, previous: Reading | null, lang: "he" | "en"): MeasureFeedback | null {
  if (!last) return null;
  const he = lang === "he";
  const unit = kind === "weight" ? (he ? 'ק"ג' : "kg") : he ? 'ס"מ' : "cm";
  const label = kind === "weight" ? (he ? "משקל" : "Weight") : he ? "היקף מותניים" : "Waist";
  if (!previous) {
    return {
      data: he ? `${label}: ${r1(last.value)} ${unit}.` : `${label}: ${r1(last.value)} ${unit}.`,
      meaning: he ? "זו נקודת ההתחלה. מגמה אפשר לחשב רק משתי מדידות ומעלה." : "This is the starting point. A trend needs at least two readings.",
      recommendation: he ? "למדוד שוב בבדיקה השבועית, באותם תנאים (בוקר, לפני אוכל)." : "Measure again at the weekly check-in, same conditions (morning, before eating).",
      why: he ? "מדידות באותם תנאים מצמצמות רעש ומאפשרות לראות שינוי אמיתי." : "Same conditions reduce noise, so real change becomes visible.",
    };
  }
  const diff = last.value - previous.value;
  const small = kind === "weight" ? Math.abs(diff) < 0.5 : Math.abs(diff) < 1;
  return {
    data: he
      ? `${label}: ${r1(last.value)} ${unit} (במדידה הקודמת ${r1(previous.value)}, שינוי ${signed(diff)}).`
      : `${label}: ${r1(last.value)} ${unit} (previous ${r1(previous.value)}, change ${signed(diff)}).`,
    meaning: small
      ? he
        ? "שינוי קטן, בתחום התנודות הרגילות."
        : "A small change, within normal fluctuation."
      : he
        ? "שינוי מורגש, אבל מדידה שבועית אחת היא עדיין לא מגמה."
        : "A noticeable change, but one weekly reading is not yet a trend.",
    recommendation: he ? "ממשיכים כרגיל. היעדים והתוכנית לא משתנים בגלל מדידה אחת." : "Carry on as planned. Targets and the plan don't change on one reading.",
    why:
      kind === "weight"
        ? he
          ? "משקל משתנה מיום ליום בגלל מים, מלח ותכולת מעיים. המגמה של כמה שבועות היא שקובעת."
          : "Weight swings day to day with water, salt and digestion; the multi-week trend is what counts."
        : he
          ? "היקף מותניים משלים את המשקל: הוא מראה שינוי בהרכב הגוף גם כשהמשקל עומד."
          : "Waist complements weight: it shows body-composition change even when weight stalls.",
  };
}

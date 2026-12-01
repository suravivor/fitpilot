"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import { Pilot } from "../ui/Pilot";
import { Button } from "../ui/Button";
import { Stepper } from "../ui/Stepper";
import { toast } from "../ui/Toast";

type Goal = "weight_loss" | "muscle_gain" | "recomposition" | "maintenance";
type Activity = "sedentary" | "light" | "moderate" | "active" | "very_active";
interface Plan {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  steps: Array<{ he: string; en: string }>;
}

const STEPS = 8;

function Option({ on, onClick, title, body }: { on: boolean; onClick: () => void; title: string; body?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className={`flex w-full items-center gap-3 rounded-card p-4 text-start transition ${on ? "bg-ink text-paper" : "bg-surface shadow-lift"}`}>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        {body && <span className={`mt-0.5 block text-sm ${on ? "text-paper/75" : "text-muted"}`}>{body}</span>}
      </span>
      {on && <Check size={20} />}
    </button>
  );
}

export default function OnboardingFlow({ lang, initialName }: { lang: Lang; initialName: string }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(initialName);
  const [goal, setGoal] = useState<Goal | null>(null);
  const [age, setAge] = useState(30);
  const [height, setHeight] = useState(170);
  const [weight, setWeight] = useState(75);
  const [target, setTarget] = useState<number | null>(null);
  const [sex, setSex] = useState<"male" | "female" | "other">("other");
  const [consent, setConsent] = useState(false);
  const [activity, setActivity] = useState<Activity>("light");
  const [days, setDays] = useState(3);
  const [equipment, setEquipment] = useState<"gym" | "home" | "bodyweight">("gym");
  const [prefs, setPrefs] = useState("");
  const [allergies, setAllergies] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [edit, setEdit] = useState<{ calories: number; protein: number; carbs: number; fat: number } | null>(null);

  const payload = () => ({
    displayName: name.trim() || null,
    goalType: goal!,
    currentWeightKg: weight,
    targetWeightKg: target,
    heightCm: height,
    age,
    sex,
    sexConsent: consent && sex !== "other",
    activityLevel: activity,
    trainingDaysPerWeek: days,
    equipment,
    dietaryPrefs: prefs.trim() || null,
    allergies: allergies.trim() || null,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });

  async function preview() {
    setBusy(true);
    try {
      const res = await fetch("/api/onboarding", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...payload(), preview: true }) });
      if (!res.ok) throw new Error();
      const d = (await res.json()) as { plan: Plan };
      setPlan(d.plan);
      setEdit({ calories: d.plan.calories, protein: d.plan.protein, carbs: d.plan.carbs, fat: d.plan.fat });
      setStep(7);
    } catch {
      toast(L(lang, "משהו בנתונים לא תקין. בדוק ונסה שוב.", "Something in the details isn't valid. Check and retry."), "error");
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    setBusy(true);
    try {
      const res = await fetch("/api/onboarding", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload()) });
      if (!res.ok) throw new Error();
      if (plan && edit && (edit.calories !== plan.calories || edit.protein !== plan.protein || edit.carbs !== plan.carbs || edit.fat !== plan.fat)) {
        const r2 = await fetch("/api/targets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(edit) });
        if (!r2.ok) toast(L(lang, "היעדים שערכת לא מסתדרים — נשמרו היעדים המחושבים, אפשר לערוך בהגדרות.", "Your edited targets didn't add up — calculated targets were saved; edit them in Settings."), "error");
      }
      router.push("/");
      router.refresh();
    } catch {
      toast(L(lang, "השמירה נכשלה. נסה שוב.", "Saving failed. Try again."), "error");
      setBusy(false);
    }
  }

  const next = () => setStep((s) => Math.min(STEPS - 1, s + 1));
  const canNext = step !== 1 || goal != null;

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[480px] flex-col px-5 pb-8 pt-[max(env(safe-area-inset-top),20px)]">
      <div className="mb-6 flex items-center gap-3">
        {step > 0 && (
          <button onClick={() => setStep((s) => s - 1)} aria-label={L(lang, "חזרה", "Back")} className="grid h-10 w-10 place-items-center rounded-full bg-surface shadow-lift">
            <ArrowRight size={18} className="ltr:rotate-180" />
          </button>
        )}
        <div className="flex flex-1 gap-1" aria-label={L(lang, `שלב ${step + 1} מתוך ${STEPS}`, `Step ${step + 1} of ${STEPS}`)}>
          {Array.from({ length: STEPS }).map((_, i) => (
            <span key={i} className={`h-1.5 flex-1 rounded-pill ${i <= step ? "bg-coral" : "bg-line"}`} />
          ))}
        </div>
      </div>

      <div className="flex-1 animate-rise" key={step}>
        {step === 0 && (
          <div>
            <Pilot size={88} mood="cheer" />
            <h1 className="mt-5 text-[30px] font-extrabold leading-tight">{L(lang, "היי, אני פיילוט. המאמן האישי שלך.", "Hi, I'm Pilot. Your personal coach.")}</h1>
            <p className="mt-3 leading-relaxed text-muted">{L(lang, "שתי דקות של היכרות, ואבנה לך יעדי תזונה ותוכנית אימונים — ואסביר כל מספר.", "Two minutes to get to know you, and I'll build your nutrition targets and training plan — and explain every number.")}</p>
            <label className="mt-8 block">
              <span className="mb-1.5 block font-medium">{L(lang, "איך לקרוא לך?", "What should I call you?")}</span>
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className="h-14 w-full rounded-[16px] border border-line bg-surface px-4 text-lg" />
            </label>
          </div>
        )}
        {step === 1 && (
          <div>
            <h1 className="text-[26px] font-extrabold">{L(lang, "מה המטרה העיקרית?", "What's your main goal?")}</h1>
            <div className="mt-5 space-y-2.5">
              <Option on={goal === "weight_loss"} onClick={() => setGoal("weight_loss")} title={L(lang, "ירידה במשקל", "Lose weight")} body={L(lang, "בקצב בריא, בלי לאבד שריר", "At a healthy pace, keeping muscle")} />
              <Option on={goal === "muscle_gain"} onClick={() => setGoal("muscle_gain")} title={L(lang, "בניית שריר", "Build muscle")} body={L(lang, "עודף קטן וחלבון גבוה", "Small surplus, high protein")} />
              <Option on={goal === "recomposition"} onClick={() => setGoal("recomposition")} title={L(lang, "חיטוב", "Recomposition")} body={L(lang, "פחות שומן, יותר שריר", "Less fat, more muscle")} />
              <Option on={goal === "maintenance"} onClick={() => setGoal("maintenance")} title={L(lang, "שמירה ובריאות", "Maintain & stay healthy")} />
            </div>
          </div>
        )}
        {step === 2 && (
          <div className="space-y-5">
            <h1 className="text-[26px] font-extrabold">{L(lang, "כמה נתונים בסיסיים", "A few basics")}</h1>
            <div><div className="mb-1.5 font-medium">{L(lang, "גיל", "Age")}</div><Stepper value={age} onChange={(v) => setAge(Math.round(v))} min={14} max={100} unit={L(lang, "שנים", "yrs")} /></div>
            <div><div className="mb-1.5 font-medium">{L(lang, "גובה", "Height")}</div><Stepper value={height} onChange={(v) => setHeight(Math.round(v))} min={120} max={230} unit={L(lang, 'ס"מ', "cm")} /></div>
            <div><div className="mb-1.5 font-medium">{L(lang, "משקל נוכחי", "Current weight")}</div><Stepper value={weight} onChange={setWeight} step={0.5} decimals={1} min={30} max={350} unit={L(lang, 'ק"ג', "kg")} /></div>
            {(goal === "weight_loss" || goal === "muscle_gain" || goal === "recomposition") && (
              <div>
                <div className="mb-1.5 font-medium">{L(lang, "משקל יעד (לא חובה)", "Goal weight (optional)")}</div>
                {target == null ? (
                  <button onClick={() => setTarget(Math.round(weight + (goal === "muscle_gain" ? 3 : -5)))} className="h-11 rounded-pill border border-line bg-surface px-4 text-sm font-medium">{L(lang, "הוספת משקל יעד", "Add a goal weight")}</button>
                ) : (
                  <Stepper value={target} onChange={setTarget} step={0.5} decimals={1} min={30} max={350} unit={L(lang, 'ק"ג', "kg")} />
                )}
              </div>
            )}
          </div>
        )}
        {step === 3 && (
          <div>
            <h1 className="text-[26px] font-extrabold">{L(lang, "מין, לצורך החישוב", "Sex, for the calculation")}</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted">{L(lang, "נוסחת קצב חילוף החומרים שונה מעט בין גברים לנשים. אם לא תרצה לשתף, אשתמש בממוצע — ההבדל קטן, ואתאים לפי הנתונים בהמשך.", "The metabolic formula differs slightly by sex. If you'd rather not share, I'll use the midpoint — the difference is small, and I'll adjust from your data later.")}</p>
            <div className="mt-5 space-y-2.5">
              <Option on={sex === "male"} onClick={() => { setSex("male"); setConsent(true); }} title={L(lang, "זכר", "Male")} />
              <Option on={sex === "female"} onClick={() => { setSex("female"); setConsent(true); }} title={L(lang, "נקבה", "Female")} />
              <Option on={sex === "other"} onClick={() => { setSex("other"); setConsent(false); }} title={L(lang, "מעדיף/ה לא לציין", "Prefer not to say")} />
            </div>
          </div>
        )}
        {step === 4 && (
          <div>
            <h1 className="text-[26px] font-extrabold">{L(lang, "כמה את/ה זז/ה ביום רגיל?", "How active is a normal day?")}</h1>
            <p className="mt-2 text-sm text-muted">{L(lang, "לא כולל אימונים — רק העבודה והשגרה.", "Not counting workouts — just work and routine.")}</p>
            <div className="mt-5 space-y-2.5">
              <Option on={activity === "sedentary"} onClick={() => setActivity("sedentary")} title={L(lang, "בעיקר ישיבה", "Mostly sitting")} body={L(lang, "עבודה משרדית, מעט הליכה", "Desk job, little walking")} />
              <Option on={activity === "light"} onClick={() => setActivity("light")} title={L(lang, "קל", "Light")} body={L(lang, "קצת הליכה במהלך היום", "Some walking during the day")} />
              <Option on={activity === "moderate"} onClick={() => setActivity("moderate")} title={L(lang, "בינוני", "Moderate")} body={L(lang, "הרבה על הרגליים", "On your feet a lot")} />
              <Option on={activity === "active"} onClick={() => setActivity("active")} title={L(lang, "פעיל", "Active")} body={L(lang, "עבודה פיזית", "Physical work")} />
            </div>
          </div>
        )}
        {step === 5 && (
          <div>
            <h1 className="text-[26px] font-extrabold">{L(lang, "אימונים", "Training")}</h1>
            <div className="mb-2 mt-5 font-medium">{L(lang, "כמה אימונים בשבוע מתאים לך באמת?", "How many workouts a week really fit?")}</div>
            <div className="grid grid-cols-6 gap-1.5">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <button key={n} onClick={() => setDays(n)} aria-pressed={days === n} className={`h-12 rounded-[12px] font-bold ${days === n ? "bg-ink text-paper" : "bg-surface shadow-lift"}`}>{n}</button>
              ))}
            </div>
            <div className="mb-2 mt-6 font-medium">{L(lang, "איפה מתאמנים?", "Where do you train?")}</div>
            <div className="space-y-2.5">
              <Option on={equipment === "gym"} onClick={() => setEquipment("gym")} title={L(lang, "חדר כושר", "Gym")} />
              <Option on={equipment === "home"} onClick={() => setEquipment("home")} title={L(lang, "בבית, עם משקולות יד", "Home, with dumbbells")} />
              <Option on={equipment === "bodyweight"} onClick={() => setEquipment("bodyweight")} title={L(lang, "בלי ציוד", "No equipment")} />
            </div>
            <p className="mt-3 text-xs text-muted">{L(lang, "אבחר לך תוכנית מוכנה שמתאימה — אפשר להחליף בכל רגע.", "I'll pick a matching ready-made plan — switch anytime.")}</p>
          </div>
        )}
        {step === 6 && (
          <div className="space-y-5">
            <h1 className="text-[26px] font-extrabold">{L(lang, "אוכל", "Food")}</h1>
            <label className="block">
              <span className="mb-1.5 block font-medium">{L(lang, "העדפות (לא חובה)", "Preferences (optional)")}</span>
              <input value={prefs} onChange={(e) => setPrefs(e.target.value)} placeholder={L(lang, "למשל: צמחוני, כשר, לא אוהב דגים", "e.g. vegetarian, kosher, no fish")} className="h-14 w-full rounded-[16px] border border-line bg-surface px-4" />
            </label>
            <label className="block">
              <span className="mb-1.5 block font-medium">{L(lang, "אלרגיות או מאכלים להימנע מהם", "Allergies or foods to avoid")}</span>
              <input value={allergies} onChange={(e) => setAllergies(e.target.value)} placeholder={L(lang, "למשל: בוטנים, לקטוז", "e.g. peanuts, lactose")} className="h-14 w-full rounded-[16px] border border-line bg-surface px-4" />
            </label>
            <p className="text-xs text-muted">{L(lang, "אתחשב בזה בכל הצעת ארוחה.", "I'll respect this in every meal suggestion.")}</p>
          </div>
        )}
        {step === 7 && plan && edit && (
          <div>
            <div className="flex items-center gap-3">
              <Pilot size={52} mood="cheer" />
              <h1 className="text-[24px] font-extrabold leading-tight">{L(lang, "היעדים היומיים שלך", "Your daily targets")}</h1>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-2">
              {([
                ["calories", L(lang, "קלוריות", "Calories"), "text-coral-strong", 50],
                ["protein", L(lang, "חלבון (ג׳)", "Protein (g)"), "text-protein", 5],
                ["carbs", L(lang, "פחמימות (ג׳)", "Carbs (g)"), "text-carbs", 5],
                ["fat", L(lang, "שומן (ג׳)", "Fat (g)"), "text-fat", 5],
              ] as const).map(([k, label, color, stepBy]) => (
                <div key={k} className="rounded-card bg-surface p-3 shadow-lift">
                  <div className="text-xs text-muted">{label}</div>
                  <div className={`num ltr text-[40px] ${color}`}>{edit[k]}</div>
                  <div className="mt-1 flex gap-1" dir="ltr">
                    <button onClick={() => setEdit({ ...edit, [k]: edit[k] - stepBy })} className="h-8 flex-1 rounded-[10px] bg-surface-2 text-sm">−</button>
                    <button onClick={() => setEdit({ ...edit, [k]: edit[k] + stepBy })} className="h-8 flex-1 rounded-[10px] bg-surface-2 text-sm">+</button>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-5 rounded-card bg-sage-soft p-4">
              <h2 className="mb-2 font-bold">{L(lang, "איך חישבתי", "How I calculated this")}</h2>
              <ol className="list-decimal space-y-1.5 ps-5 text-sm leading-relaxed">
                {plan.steps.map((s, i) => (
                  <li key={i}>{s[lang]}</li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </div>

      <div className="mt-8">
        {step < 6 && (
          <Button size="lg" className="w-full" disabled={!canNext} onClick={next}>
            {L(lang, "המשך", "Continue")}
          </Button>
        )}
        {step === 6 && (
          <Button size="lg" className="w-full" disabled={busy || !goal} onClick={preview}>
            {busy ? L(lang, "מחשב…", "Calculating…") : L(lang, "לחישוב היעדים", "Calculate my targets")}
          </Button>
        )}
        {step === 7 && (
          <Button size="lg" className="w-full" disabled={busy} onClick={finish}>
            {busy ? L(lang, "שומר…", "Saving…") : L(lang, "מתחילים", "Let's start")}
          </Button>
        )}
      </div>
    </main>
  );
}

// Renders the landing page from content (published, draft preview or defaults).
// Every string is rendered as a text node; nothing here interprets HTML.
import Link from "next/link";
import { Bell, Camera, Check, Dumbbell, Egg, LineChart, MessageCircle, Sun, Utensils } from "lucide-react";
import { Pilot } from "@/components/ui/Pilot";
import GoogleMark from "@/components/auth/GoogleMark";
import { CalorieGauge, MacroLine, ProteinBar } from "@/components/ui/Rings";
import { publicView, STATUS_LABEL, type LandingContent, type SectionKey } from "@/lib/landing/schema";

const ICON = { coach: MessageCircle, food: Utensils, protein: Egg, workout: Dumbbell, today: Sun, camera: Camera, bell: Bell, chart: LineChart } as const;

function Cta({ href, label, primary }: { href: string; label: string; primary?: boolean }) {
  const cls = primary
    ? "inline-flex h-14 items-center justify-center rounded-[16px] bg-coral-strong px-7 text-lg font-semibold text-on-coral"
    : "inline-flex h-14 items-center justify-center rounded-[16px] border border-line bg-surface px-7 text-lg font-semibold";
  const external = /^https:|^mailto:/.test(href);
  return external ? (
    <a href={href} className={cls} rel="noopener noreferrer" target="_blank">
      {label}
    </a>
  ) : (
    <Link href={href} className={cls}>
      {label}
    </Link>
  );
}

function Badge({ status }: { status: "available" | "early" | "dev" }) {
  if (status === "available") return null;
  return <span className="rounded-pill bg-coral-soft px-2.5 py-0.5 text-xs font-semibold text-coral-strong">{STATUS_LABEL[status]}</span>;
}

/** Illustration of the real "today" screen (example values, labelled as such). */
function TodayFigure() {
  return (
    <figure aria-label="דוגמה למסך היומי באפליקציה" className="mx-auto w-full max-w-[360px] rounded-hero bg-paper p-5 shadow-lift ring-1 ring-line">
      <div className="mb-1 flex items-center justify-between text-sm">
        <span className="font-semibold">היום</span>
        <span className="rounded-pill bg-surface-2 px-2.5 py-0.5 text-xs text-muted">ערכים לדוגמה</span>
      </div>
      <CalorieGauge eaten={1240} target={2100} size={220} labels={{ left: "קלוריות נותרו", over: "מעל היעד היום", eaten: "נאכלו", target: "יעד יומי", unit: "kcal" }} />
      <div className="mt-3 rounded-card bg-surface p-4 shadow-lift">
        <ProteinBar eaten={92} target={150} label="חלבון" leftLabel="נותרו" doneLabel="היעד הושג" />
        <div className="mt-4 flex gap-4">
          <MacroLine label="פחמימות" eaten={130} target={210} color="bg-carbs" soft="bg-carbs-soft" leftLabel="נותרו" />
          <MacroLine label="שומן" eaten={41} target={70} color="bg-fat" soft="bg-fat-soft" leftLabel="נותרו" />
        </div>
      </div>
      <figcaption className="mt-3 flex items-start gap-2 text-sm">
        <Pilot size={28} mood="think" className="shrink-0" />
        <span>נשארו 58 גרם חלבון. ארוחת ערב עם חזה עוף ואורז תסגור את רוב הפער.</span>
      </figcaption>
    </figure>
  );
}

/** Illustration of the coach conversation with an approval card (example). */
function ChatFigure({ withInstinct }: { withInstinct: boolean }) {
  return (
    <figure aria-label="דוגמה לשיחה עם המאמן" className="rounded-hero bg-paper p-4 shadow-lift ring-1 ring-line">
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <Pilot size={28} mood="happy" /> המאמן שלי
        <span className="ms-auto rounded-pill bg-surface-2 px-2.5 py-0.5 text-xs font-normal text-muted">דוגמה</span>
      </div>
      <div className="space-y-2 text-sm">
        <p className="ms-auto w-fit max-w-[80%] rounded-[16px] rounded-se-[4px] bg-sage-soft px-3 py-2">ישנתי רע. לעשות את אימון הרגליים היום?</p>
        <p className="w-fit max-w-[85%] rounded-[16px] rounded-ss-[4px] bg-surface px-3 py-2 shadow-lift">
          <span className="block text-[11px] font-semibold text-muted">המאמן · 07:40</span>
          כן, בעומס קל יותר: אותם תרגילים, סט אחד פחות בכל תרגיל. את המשקלים נעלה בפעם הבאה.
        </p>
        {withInstinct && (
          <div className="w-full max-w-[85%] rounded-[16px] border border-line bg-surface p-3">
            <span className="block text-[11px] font-semibold text-muted">Instinct · 13:05 · הצעה לאישור</span>
            <span className="mt-1 block">ארוחת צהריים: שניצל, אורז וסלט · 720 קלוריות</span>
            <span className="mt-2 flex gap-2">
              <span className="inline-flex items-center gap-1 rounded-[10px] bg-coral-strong px-3 py-1 text-xs font-semibold text-on-coral">
                <Check size={12} aria-hidden /> אישור ושמירה
              </span>
              <span className="rounded-[10px] border border-line px-3 py-1 text-xs">דחייה</span>
            </span>
          </div>
        )}
      </div>
    </figure>
  );
}

/**
 * google: Google sign-in/sign-up is configured on the server. The button is code, not editable content, so it
 * appears whenever Google works and disappears if it is switched off — whatever text was published.
 */
export default function LandingView({ content, preview = false, google = false }: { content: LandingContent; preview?: boolean; google?: boolean }) {
  const v = publicView(content);
  const instinctShown = v.sections.includes("instinct");

  const render: Record<SectionKey, () => JSX.Element> = {
    notice: () => (
      <div key="notice" role="status" className="mt-6 rounded-[16px] bg-carbs-soft px-4 py-3 text-sm font-medium" data-testid="landing-notice">
        {v.notice.text}
        {v.notice.link && (
          <>
            {" "}
            <Link href={v.notice.link.href} className="font-semibold text-coral-strong underline">
              {v.notice.link.label}
            </Link>
          </>
        )}
      </div>
    ),
    hero: () => (
      <section key="hero" className="mt-10 grid items-center gap-10 md:mt-14 md:grid-cols-[1.5fr_1fr]">
        <div>
          <h1 className="font-display text-[44px] font-bold leading-[1.05] min-[400px]:text-[50px] md:text-[56px] lg:text-[62px]" data-testid="landing-title">
            {v.hero.title}
          </h1>
          <p className="mt-5 max-w-[40ch] text-xl leading-relaxed">{v.hero.subtitle}</p>
          {v.hero.intro && <p className="mt-3 max-w-[48ch] leading-relaxed text-muted">{v.hero.intro}</p>}
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <Cta href={v.hero.primaryCta.href} label={v.hero.primaryCta.label} primary />
            {v.hero.secondaryCta && <Cta href={v.hero.secondaryCta.href} label={v.hero.secondaryCta.label} />}
          </div>
          {google && (
            <div className="mt-4 max-w-[420px]" data-testid="landing-google">
              <a href="/api/oauth/google/start?mode=signup" className="flex h-14 w-full items-center justify-center rounded-[16px] border border-line bg-surface text-lg font-semibold">
                <GoogleMark />
                המשך עם Google
              </a>
              <p className="mt-2 text-sm text-muted">פתיחת חשבון בלחיצה אחת, בלי סיסמה. כבר חיברת את Google לחשבון קיים? אותו כפתור מכניס אותך.</p>
            </div>
          )}
        </div>
        <TodayFigure />
      </section>
    ),
    features: () => (
      <section key="features" aria-labelledby="features" className="mt-24">
        <h2 id="features" className="text-[28px] font-extrabold">
          {v.features.title}
        </h2>
        <ul className="mt-8 grid gap-x-10 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
          {v.features.items.map((f) => {
            const Icon = ICON[f.icon as keyof typeof ICON] ?? Check;
            return (
              <li key={f.id} className="flex gap-4">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-sage-soft text-sage">
                  <Icon size={22} aria-hidden />
                </span>
                <div>
                  <h3 className="flex flex-wrap items-center gap-2 text-lg font-bold">
                    {f.title} <Badge status={f.status} />
                  </h3>
                  <p className="mt-1.5 leading-relaxed text-muted">{f.text}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    ),
    unique: () => (
      <section key="unique" aria-labelledby="unique" className="mt-24 grid items-start gap-10 md:grid-cols-[1fr_1fr]">
        <div>
          <h2 id="unique" className="text-[28px] font-extrabold">
            {v.unique.title}
          </h2>
          <dl className="mt-6 space-y-6">
            {v.unique.items.map((u) => (
              <div key={u.id} className="border-s-4 border-coral ps-4">
                <dt className="text-lg font-bold">{u.title}</dt>
                <dd className="mt-1 leading-relaxed text-muted">{u.text}</dd>
              </div>
            ))}
          </dl>
        </div>
        <ChatFigure withInstinct={instinctShown} />
      </section>
    ),
    instinct: () => (
      <section key="instinct" aria-labelledby="instinct" className="mt-24 rounded-hero bg-sage-soft p-6 md:p-10" data-testid="landing-instinct">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-pill bg-surface px-3 py-1 text-sm font-semibold">אופציונלי</span>
          <Badge status={v.instinct.status} />
        </div>
        <h2 id="instinct" className="mt-3 max-w-[30ch] text-[28px] font-extrabold leading-tight">
          {v.instinct.title}
        </h2>
        <div className="mt-4 max-w-[62ch] space-y-3 leading-relaxed">
          {v.instinct.paragraphs.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
        {v.instinct.cta && (
          <div className="mt-6">
            <Cta href={v.instinct.cta.href} label={v.instinct.cta.label} />
          </div>
        )}
      </section>
    ),
    steps: () => (
      <section key="steps" aria-labelledby="steps" className="mt-24">
        <h2 id="steps" className="text-[28px] font-extrabold">
          {v.steps.title}
        </h2>
        <ol className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {v.steps.items.map((s, i) => (
            <li key={s.id} className="flex gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-coral text-sm font-bold text-on-coral">{i + 1}</span>
              <div>
                <div className="font-bold">{s.title}</div>
                <p className="mt-1 leading-relaxed text-muted">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
    ),
    faq: () => (
      <section key="faq" aria-labelledby="faq" className="mt-24 max-w-[72ch]">
        <h2 id="faq" className="text-[28px] font-extrabold">
          {v.faq.title}
        </h2>
        <div className="mt-6 divide-y divide-line border-y border-line">
          {v.faq.items.map((f) => (
            <details key={f.id} className="group py-4">
              <summary className="cursor-pointer list-none text-lg font-semibold marker:hidden">
                <span className="me-2 inline-block text-coral-strong transition-transform group-open:rotate-45">+</span>
                {f.q}
              </summary>
              <p className="mt-2 ps-6 leading-relaxed text-muted">{f.a}</p>
            </details>
          ))}
        </div>
      </section>
    ),
    trust: () => (
      <section key="trust" aria-labelledby="trust" className="mt-24 rounded-hero bg-surface p-6 shadow-lift md:p-8">
        <h2 id="trust" className="text-xl font-extrabold">
          {v.trust.title}
        </h2>
        <ul className="mt-3 space-y-1.5 leading-relaxed text-muted">
          {v.trust.items.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
      </section>
    ),
  };

  return (
    <main className="mx-auto w-full max-w-[1080px] px-5 pb-16 pt-8 md:pt-12">
      {preview && (
        <div className="sticky top-0 z-10 -mx-5 mb-4 bg-coral-strong px-5 py-2 text-center text-sm font-semibold text-on-coral" data-testid="landing-preview-banner">
          תצוגה מקדימה של הטיוטה. האתר החי לא השתנה.
        </div>
      )}
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Pilot size={36} />
          <span className="text-lg font-extrabold tracking-tight">FitPilot</span>
        </div>
        <Link href="/login" className="text-sm font-semibold text-coral-strong">
          כניסה
        </Link>
      </header>
      {v.sections.map((k) => render[k]())}
      <footer className="mt-20 border-t border-line pt-6 text-sm text-muted">
        {v.footer.lines.map((l, i) => (
          <p key={i} className={i ? "mt-1" : ""}>
            {l}
          </p>
        ))}
      </footer>
    </main>
  );
}

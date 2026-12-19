import Link from "next/link";
import type { ReactNode } from "react";
import { Camera, Dumbbell, Home, LineChart, Play, Plus, UtensilsCrossed } from "lucide-react";
import { Pilot } from "./ui/Pilot";
import { L, type Lang } from "@/lib/i18n-inline";

export type Tab = "home" | "nutrition" | "workout" | "progress" | "coach";

export interface Fab {
  href: string;
  label: string;
  icon: "camera" | "play" | "plus";
}

export default function AppShell({
  lang,
  active,
  children,
  fab,
  unread = 0,
  wide = false,
}: {
  lang: Lang;
  active: Tab | null;
  children: ReactNode;
  fab?: Fab | null;
  unread?: number;
  wide?: boolean;
}) {
  const tabs: Array<{ key: Tab; href: string; label: string; icon: ReactNode }> = [
    { key: "home", href: "/", label: L(lang, "בית", "Home"), icon: <Home size={22} strokeWidth={2.1} /> },
    { key: "nutrition", href: "/nutrition", label: L(lang, "תזונה", "Food"), icon: <UtensilsCrossed size={22} strokeWidth={2.1} /> },
    { key: "workout", href: "/workout", label: L(lang, "אימונים", "Training"), icon: <Dumbbell size={22} strokeWidth={2.1} /> },
    { key: "progress", href: "/progress", label: L(lang, "התקדמות", "Progress"), icon: <LineChart size={22} strokeWidth={2.1} /> },
    { key: "coach", href: "/coach", label: L(lang, "המאמן שלי", "My coach"), icon: <Pilot size={24} mood={active === "coach" ? "cheer" : "happy"} /> },
  ];
  const FabIcon = fab?.icon === "play" ? Play : fab?.icon === "plus" ? Plus : Camera;
  return (
    <>
      {/* The bottom padding always clears the whole bottom bar (with the action row when there is one). */}
      <main
        data-testid="app-main"
        className={`mx-auto w-full ${wide ? "max-w-[720px]" : "max-w-[520px]"} px-4 pt-[max(env(safe-area-inset-top),18px)] ${fab ? "pb-[calc(184px+env(safe-area-inset-bottom))]" : "pb-[calc(120px+env(safe-area-inset-bottom))]"}`}
      >
        {children}
      </main>

      {/* One bottom bar: the main action (e.g. snap a meal) is DOCKED in it, above the tabs — never a pill floating
          over cards, buttons or the end of the page, on phones or wide screens. */}
      <div data-testid="bottom-bar" className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 shadow-nav backdrop-blur safe-bottom">
      {fab && (
        <div className={`mx-auto w-full ${wide ? "max-w-[720px]" : "max-w-[520px]"} px-4 pt-2`}>
          <Link
            href={fab.href}
            aria-label={fab.label}
            data-testid="fab"
            className="flex h-12 w-full items-center justify-center gap-2 rounded-pill bg-coral-strong px-5 text-on-coral shadow-lift transition active:scale-95"
          >
            <FabIcon size={22} strokeWidth={2.4} />
            <span className="text-[15px] font-semibold">{fab.label}</span>
          </Link>
        </div>
      )}
      <nav aria-label={L(lang, "ניווט ראשי", "Main navigation")}>
        <ul className="mx-auto grid max-w-[560px] grid-cols-5">
          {tabs.map((t) => {
            const on = t.key === active;
            return (
              <li key={t.key}>
                <Link
                  href={t.href}
                  aria-current={on ? "page" : undefined}
                  className={`relative flex h-[68px] flex-col items-center justify-center gap-1 text-[11px] transition ${on ? "font-semibold text-coral-strong" : "text-muted"}`}
                >
                  <span className={`grid h-8 w-12 place-items-center rounded-pill transition ${on ? "bg-coral-soft" : ""}`}>{t.icon}</span>
                  {t.label}
                  {t.key === "coach" && unread > 0 && (
                    <span
                      className="absolute top-2 end-[calc(50%-22px)] grid h-[18px] min-w-[18px] place-items-center rounded-pill bg-coral px-1 text-[10px] font-bold text-white"
                      title={L(lang, `${unread} הודעות חדשות מהמאמן`, `${unread} new coach messages`)}
                      aria-label={L(lang, `${unread} הודעות חדשות מהמאמן`, `${unread} new coach messages`)}
                      data-testid="coach-unread-badge"
                    >
                      <span aria-hidden="true">{unread > 9 ? "9+" : unread}</span>
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      </div>
    </>
  );
}

export function PageHeader({ title, subtitle, action, back }: { title: string; subtitle?: ReactNode; action?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <header className="mb-5 flex items-end justify-between gap-3">
      <div className="min-w-0">
        {back && (
          <Link href={back.href} className="mb-1 inline-block text-sm font-medium text-muted">
            {back.label}
          </Link>
        )}
        <h1 className="text-[28px] font-extrabold leading-tight tracking-tight">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      </div>
      {action}
    </header>
  );
}

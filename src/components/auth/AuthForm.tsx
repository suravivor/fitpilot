"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { Pilot } from "../ui/Pilot";
import { Button } from "../ui/Button";

export default function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const signup = mode === "signup";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (signup) {
        const res = await fetch("/api/signup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          setError(data.error === "EMAIL_TAKEN" ? "כבר קיים חשבון עם המייל הזה. אפשר להתחבר." : "ההרשמה לא הצליחה. בדוק את הפרטים (סיסמה של 8 תווים לפחות).");
          return;
        }
      }
      const r = await signIn("credentials", { email, password, redirect: false });
      if (r?.error) {
        // Same message for a lockout, so it doesn't reveal which accounts exist.
        setError("המייל או הסיסמה לא נכונים. אחרי כמה ניסיונות שגויים, ההתחברות נחסמת ל־15 דקות.");
        return;
      }
      router.push(signup ? "/onboarding" : "/");
      router.refresh();
    } catch {
      setError("אין חיבור כרגע. נסה שוב.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[420px] flex-col justify-center px-5 py-10">
      <div className="mb-8 flex flex-col items-center text-center">
        <Pilot size={84} mood={signup ? "cheer" : "happy"} />
        <h1 className="mt-4 text-[34px] font-extrabold tracking-tight">FitPilot</h1>
        <p className="mt-1 text-muted">{signup ? "מאמן אישי בכיס: תזונה, אימונים ומישהו שמחזיק איתך את הקו." : "טוב לראות אותך שוב."}</p>
      </div>
      <form onSubmit={submit} className="space-y-4 rounded-hero bg-surface p-6 shadow-lift">
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">אימייל</span>
          <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="h-12 w-full rounded-[14px] border border-line bg-paper px-3 ltr" />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">סיסמה</span>
          <input type="password" required minLength={signup ? 8 : undefined} autoComplete={signup ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} className="h-12 w-full rounded-[14px] border border-line bg-paper px-3 ltr" />
          {signup && <span className="mt-1 block text-xs text-muted">לפחות 8 תווים</span>}
        </label>
        {error && <p role="alert" className="text-sm text-bad">{error}</p>}
        <Button type="submit" size="lg" className="w-full" disabled={loading}>
          {loading ? "רגע…" : signup ? "יצירת חשבון" : "התחברות"}
        </Button>
        <p className="text-center text-sm text-muted">
          {signup ? "כבר יש לך חשבון?" : "עוד אין לך חשבון?"}{" "}
          <Link href={signup ? "/login" : "/signup"} className="font-semibold text-coral-strong">
            {signup ? "להתחברות" : "להרשמה"}
          </Link>
        </p>
      </form>
    </main>
  );
}

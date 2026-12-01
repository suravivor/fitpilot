"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUp, Loader2 } from "lucide-react";
import { L, type Lang } from "@/lib/i18n-inline";
import type { CoachMessage } from "@/lib/repo/coach";
import { Pilot } from "../ui/Pilot";
import { toast } from "../ui/Toast";

const KIND_LABEL: Record<string, { he: string; en: string }> = {
  morning: { he: "פתיחת היום", en: "Morning brief" },
  evening: { he: "סיכום יום", en: "Daily summary" },
  nudge: { he: "תזכורת", en: "Reminder" },
  weekly: { he: "שבועי", en: "Weekly" },
  accountability: { he: "מעקב", en: "Check-in" },
  milestone: { he: "הישג", en: "Milestone" },
};

function time(iso: string, lang: Lang) {
  const d = new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z");
  return d.toLocaleString(lang === "he" ? "he-IL" : "en-US", { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

export default function ChatThread({ lang, initial }: { lang: Lang; initial: CoachMessage[] }) {
  const router = useRouter();
  const [messages, setMessages] = useState(initial);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Block body on purpose: newer browsers return a Promise from scrollIntoView,
    // and an effect must not return anything but a cleanup function.
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  const chips = lang === "he"
    ? ["מה לאכול עכשיו?", "כמה חלבון נשאר לי?", "איך התקדמתי השבוע?", "למה אני לא יורד במשקל?", "איך להתקדם באימון?"]
    : ["What should I eat now?", "How much protein is left?", "How was my week?", "Why am I not losing weight?", "How do I progress in training?"];

  async function send(msg: string) {
    const m = msg.trim();
    if (!m || sending) return;
    setSending(true);
    setText("");
    const optimistic: CoachMessage = { id: `tmp${Date.now()}`, role: "user", kind: "chat", body: m, data_json: null, read_at: null, created_at: new Date().toISOString() };
    setMessages((s) => [...s, optimistic]);
    try {
      const res = await fetch("/api/coach/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: m }) });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { messages: CoachMessage[] };
      setMessages((s) => [...s.filter((x) => x.id !== optimistic.id), ...data.messages]);
      router.refresh();
    } catch {
      setMessages((s) => s.filter((x) => x.id !== optimistic.id));
      setText(m);
      toast(L(lang, "ההודעה לא נשלחה. נסה שוב.", "Message not sent. Try again."), "error");
    } finally {
      setSending(false);
    }
  }

  return (
    <section aria-label={L(lang, "שיחה עם המאמן", "Chat with your coach")}>
      {messages.length === 0 && (
        <div className="mb-4 rounded-card bg-sage-soft p-4 text-[15px] leading-relaxed">
          {L(lang, "שלום! אני כאן כל יום — אפשר לשאול אותי מה לאכול, איך להתקדם באימון, או מה מצב ההתקדמות. אני עונה לפי מה שנרשם באפליקציה, בלי לנחש מספרים. אפשר גם לבקש שאזכור משהו: ״תזכור שאני לא אוכל בשר בצהריים״.", "Hi! I'm here every day — ask what to eat, how to progress in training, or how you're doing. I answer from what's logged, without guessing numbers. You can also ask me to remember things: \"remember I don't eat meat at lunch\".")}
        </div>
      )}
      <ol className="space-y-3">
        {messages.map((m) =>
          m.role === "user" ? (
            <li key={m.id} className="flex justify-end">
              <div className="max-w-[82%] whitespace-pre-line rounded-card rounded-se-[6px] bg-ink px-4 py-2.5 text-[15px] text-paper">{m.body}</div>
            </li>
          ) : (
            <li key={m.id} className="flex items-end gap-2">
              <Pilot size={30} mood={m.kind === "milestone" ? "cheer" : "happy"} className="shrink-0" />
              <div className="max-w-[84%] rounded-card rounded-es-[6px] bg-surface px-4 py-3 shadow-lift">
                {m.kind !== "chat" && (
                  <div className="mb-1 text-[11px] font-semibold text-sage">
                    {KIND_LABEL[m.kind]?.[lang] ?? ""} · <span className="font-normal text-muted">{time(m.created_at, lang)}</span>
                  </div>
                )}
                <div className="whitespace-pre-line text-[15px] leading-relaxed">{m.body}</div>
              </div>
            </li>
          )
        )}
        {sending && (
          <li className="flex items-center gap-2 text-sm text-muted">
            <Pilot size={30} mood="think" /> <Loader2 size={16} className="animate-spin" /> {L(lang, "חושב…", "Thinking…")}
          </li>
        )}
      </ol>
      <div ref={endRef} />

      <div className="sticky bottom-[calc(76px+env(safe-area-inset-bottom))] -mx-4 mt-4 bg-paper/95 px-4 pb-2 pt-2 backdrop-blur">
        <div className="mb-2 flex gap-2 overflow-x-auto no-scrollbar">
          {chips.map((c) => (
            <button key={c} onClick={() => send(c)} disabled={sending} className="h-9 shrink-0 rounded-pill border border-line bg-surface px-3 text-sm">
              {c}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
          className="flex items-end gap-2"
        >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(text);
              }
            }}
            rows={1}
            maxLength={800}
            placeholder={L(lang, "כתוב למאמן…", "Message your coach…")}
            aria-label={L(lang, "הודעה למאמן", "Message to coach")}
            className="max-h-32 min-h-[48px] flex-1 resize-none rounded-[16px] border border-line bg-surface px-4 py-3 outline-none"
          />
          <button type="submit" disabled={!text.trim() || sending} aria-label={L(lang, "שליחה", "Send")} className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-coral-strong text-on-coral disabled:opacity-40">
            <ArrowUp size={22} />
          </button>
        </form>
      </div>
    </section>
  );
}

"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Check, CheckCheck, Clock, Loader2, MessageCircle } from "lucide-react";
import type { AssistantItem } from "@/lib/connect/timeline";
import { ApprovalCard } from "../connect/ApprovalCard";
import { ProposalPreview, statusLine } from "../connect/ProposalPreview";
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

/** hh:mm inside each bubble, like WhatsApp. */
function clock(iso: string, lang: Lang) {
  return new Date(toIso(iso)).toLocaleTimeString(lang === "he" ? "he-IL" : "en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
}
/** Local calendar day of a timestamp (for day separators). */
const dayKey = (iso: string) => {
  const d = new Date(toIso(iso));
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};
export function dayLabel(iso: string, lang: Lang, now = new Date()) {
  const d = new Date(toIso(iso));
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86_400_000);
  if (diff === 0) return L(lang, "היום", "Today");
  if (diff === 1) return L(lang, "אתמול", "Yesterday");
  if (diff < 7) return d.toLocaleDateString(lang === "he" ? "he-IL" : "en-US", { weekday: "long" });
  return d.toLocaleDateString(lang === "he" ? "he-IL" : "en-US", { day: "numeric", month: "long", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
}
/** Only internal paths become buttons (a coach message never links out). */
export function actionOf(m: CoachMessage): string | null {
  try {
    const u = (JSON.parse(m.data_json ?? "{}") as { url?: unknown }).url;
    return typeof u === "string" && /^\/[a-z0-9/_?=&#-]*$/i.test(u) && !u.startsWith("//") ? u : null;
  } catch { return null; }
}

/** The coach's own explanation of a decision ("why am I seeing this"), if the message came from one. */
export function whyOf(m: CoachMessage): string | null {
  try {
    const w = (JSON.parse(m.data_json ?? "{}") as { decision?: { why?: unknown } }).decision?.why;
    return typeof w === "string" && w.trim() ? w.trim().slice(0, 600) : null;
  } catch { return null; }
}

const TOPIC_LABEL: Record<string, string> = { morning_brief: "תדריך בוקר", evening_summary: "סיכום ערב", protein: "תזכורת חלבון", water: "תזכורת מים", workout: "תזכורת אימון", weigh_in: "תזכורת שקילה", checkin: "צ'ק-אין", meal_log: "תזכורת רישום" };
const toIso = (s: string) => (s.includes("T") ? s : s.replace(" ", "T") + "Z");

function AssistantEntry({ item, lang }: { item: AssistantItem; lang: Lang }) {
  return (
    <li className="flex items-end gap-2" data-testid="assistant-entry">
      <span className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded-full bg-carbs-soft text-ink/70" aria-hidden="true">
        <MessageCircle size={16} />
      </span>
      <div className="min-w-0 max-w-[88%] flex-1 rounded-card rounded-es-[6px] border border-line bg-surface px-4 py-3">
        <div className="mb-1 text-[11px] font-semibold text-ink/70">
          {item.source} · <span className="font-normal text-muted">{time(item.at, lang)}</span>
        </div>
        {item.type === "delivery" ? (
          <p className="text-sm">
            {L(lang, `כבר נמסר לך: ${TOPIC_LABEL[item.topic] ?? item.topic}${item.channel === "whatsapp" ? " (בוואטסאפ)" : ""}. המאמן לא יחזור על זה היום.`, `Already delivered: ${item.topic}. The coach won't repeat it today.`)}
          </p>
        ) : item.proposal.status === "pending" || ((item.proposal.status === "approved" || item.proposal.status === "auto_saved") && item.proposal.canUndo) ? (
          // Pending: approve / reject. Saved (also by chat confirmation): undo / edit, right here.
          <ApprovalCard proposal={{ ...item.proposal, assistant: item.proposal.assistant ?? item.source }} />
        ) : (
          <div className="text-sm">
            <ProposalPreview p={item.proposal} />
            <p className="mt-2 text-xs font-semibold">
              {statusLine(item.proposal.status, item.proposal.saveMode)}
              {item.proposal.status === "failed" && item.proposal.error === "CONFLICT" ? L(lang, " · הרישום השתנה מאז ההצעה, ולכן לא נשמר", " · the entry changed since") : ""}
            </p>
          </div>
        )}
      </div>
    </li>
  );
}

const REC_DONE: Record<string, string> = {
  accepted: "סימנת שתעשה את זה. אבדוק לפי מה שיירשם.",
  rejected: "הבנתי. אעלה את זה פחות.",
  done: "בוצע, לפי מה שנרשם ✓",
  missed: "הפעם זה לא הסתדר. זה בסדר.",
};

/** Accept / not for me — on coach messages that carry a recommendation. */
function RecButtons({ id, status, lang }: { id: string; status: string; lang: Lang }) {
  const [st, setSt] = useState(status);
  const [busy, setBusy] = useState(false);
  async function act(action: "accept" | "reject") {
    setBusy(true);
    try {
      const r = await fetch(`/api/coach/recommendations/${encodeURIComponent(id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) });
      if (!r.ok) throw new Error();
      setSt(((await r.json()) as { status: string }).status);
    } catch {
      toast(L(lang, "לא נשמר. נסה שוב.", "Not saved. Try again."), "error");
    } finally {
      setBusy(false);
    }
  }
  if (st === "suggested")
    return (
      <div className="mt-2 flex gap-2" data-testid="rec-buttons">
        <button disabled={busy} onClick={() => act("accept")} className="h-9 rounded-pill bg-sage px-3 text-sm font-semibold text-paper disabled:opacity-50">{L(lang, "אעשה את זה", "I'll do it")}</button>
        <button disabled={busy} onClick={() => act("reject")} className="h-9 rounded-pill border border-line px-3 text-sm disabled:opacity-50">{L(lang, "לא מתאים לי", "Not for me")}</button>
      </div>
    );
  return REC_DONE[st] ? <p className="mt-2 text-xs font-semibold text-sage" data-testid="rec-status">{REC_DONE[st]}</p> : null;
}

export default function ChatThread({ lang, initial, assistant = [] }: { lang: Lang; initial: CoachMessage[]; assistant?: AssistantItem[] }) {
  const router = useRouter();
  const [messages, setMessages] = useState(initial);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  // Synchronous guard: React state updates are not immediate, so a fast double tap / Enter+click
  // could start two sends before `sending` re-renders. The ref closes that window.
  const inFlight = useRef(false);
  const endRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  // "N new messages" divider: coach messages that were unread when the page opened (the page marks them read after).
  const [firstUnread] = useState(() => initial.find((m) => m.role === "coach" && !m.read_at)?.id ?? null);
  const unreadCount = firstUnread ? initial.filter((m) => m.role === "coach" && !m.read_at).length : 0;
  useEffect(() => {
    // Block body on purpose: newer browsers return a Promise from scrollIntoView,
    // and an effect must not return anything but a cleanup function.
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);
  useEffect(() => {
    const el = endRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setAtBottom(e.isIntersecting), { rootMargin: "0px 0px 160px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // The box grows with the text (up to ~5 lines), like WhatsApp.
  useEffect(() => {
    const b = boxRef.current;
    if (!b) return;
    b.style.height = "auto";
    b.style.height = `${Math.min(b.scrollHeight, 128)}px`;
  }, [text]);
  // A coach reply after a user message = "seen" (✓✓).
  const lastCoachAt = messages.filter((m) => m.role === "coach").map((m) => toIso(m.created_at)).sort().pop() ?? "";

  const chips = lang === "he"
    ? ["מה לאכול עכשיו?", "כמה חלבון נשאר לי?", "איך התקדמתי השבוע?", "למה אני לא יורד במשקל?", "איך להתקדם באימון?"]
    : ["What should I eat now?", "How much protein is left?", "How was my week?", "Why am I not losing weight?", "How do I progress in training?"];

  async function send(msg: string) {
    const m = msg.trim();
    if (!m || sending || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    // One id per logical message: if the same request reaches the server twice (retry, replay), it is stored once.
    const clientRequestId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `c${Date.now()}${Math.random().toString(36).slice(2)}`;
    setText("");
    const optimistic: CoachMessage = { id: `tmp${Date.now()}`, role: "user", kind: "chat", body: m, data_json: null, read_at: null, created_at: new Date().toISOString() };
    setMessages((s) => [...s, optimistic]);
    try {
      const res = await fetch("/api/coach/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: m, clientRequestId }) });
      if (!res.ok) throw new Error();
      const data = (await res.json()) as { messages: CoachMessage[] };
      // Never show the same message twice, even if the server answers a repeated request.
      setMessages((s) => {
        const rest = s.filter((x) => x.id !== optimistic.id);
        return [...rest, ...data.messages.filter((n) => !rest.some((x) => x.id === n.id))];
      });
      router.refresh();
    } catch {
      setMessages((s) => s.filter((x) => x.id !== optimistic.id));
      setText(m);
      toast(L(lang, "ההודעה לא נשלחה. נסה שוב.", "Message not sent. Try again."), "error");
    } finally {
      inFlight.current = false;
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
        {[
          ...messages.map((m) => ({ at: toIso(m.created_at), m, item: null as AssistantItem | null })),
          ...assistant.map((a) => ({ at: toIso(a.at), m: null as CoachMessage | null, item: a })),
        ]
          .sort((x, y) => x.at.localeCompare(y.at))
          .map(({ at, m: msg, item }, i, all) => {
          const sep =
            i === 0 || dayKey(all[i - 1].at) !== dayKey(at) ? (
              <li className="flex justify-center py-1" data-testid="day-separator" aria-hidden="false">
                <span className="rounded-pill bg-surface-2 px-3 py-1 text-[11px] font-semibold text-muted">{dayLabel(at, lang)}</span>
              </li>
            ) : null;
          const unread =
            msg && msg.id === firstUnread ? (
              <li className="flex justify-center" data-testid="unread-divider">
                <span className="rounded-pill bg-coral-soft px-3 py-1 text-[11px] font-semibold text-coral-strong">{L(lang, unreadCount === 1 ? "הודעה חדשה" : `${unreadCount} הודעות חדשות`, unreadCount === 1 ? "1 new message" : `${unreadCount} new messages`)}</span>
              </li>
            ) : null;
          if (item) return <Fragment key={`a-${item.type}-${item.type === "proposal" ? item.proposal.proposalId : item.at}`}>{sep}<AssistantEntry item={item} lang={lang} /></Fragment>;
          const m = msg as CoachMessage;
          const pending = m.id.startsWith("tmp");
          const seen = !pending && lastCoachAt > toIso(m.created_at);
          const action = m.role === "coach" ? actionOf(m) : null;
          return <Fragment key={m.id}>{sep}{unread}{m.role === "user" ? (
            <li className="flex justify-end" data-testid="user-bubble">
              <div className="max-w-[82%] rounded-card rounded-se-[6px] bg-ink px-4 pb-1.5 pt-2.5 text-[15px] text-paper">
                <div className="whitespace-pre-line">{m.body}</div>
                <div className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-paper/70">
                  <span>{clock(m.created_at, lang)}</span>
                  {pending ? <Clock size={12} aria-label={L(lang, "נשלח…", "Sending…")} /> : seen ? <CheckCheck size={13} aria-label={L(lang, "המאמן ענה", "Coach replied")} /> : <Check size={13} aria-label={L(lang, "נשלח", "Sent")} />}
                </div>
              </div>
            </li>
          ) : (
            <li className="flex items-end gap-2" data-testid="coach-bubble">
              <Pilot size={30} mood={m.kind === "milestone" ? "cheer" : "happy"} className="shrink-0" />
              <div className="max-w-[84%] rounded-card rounded-es-[6px] bg-surface px-4 py-3 shadow-lift">
                {(m.kind !== "chat" || assistant.length > 0) && (
                  <div className="mb-1 text-[11px] font-semibold text-sage">
                    {/* source label: shown always once an assistant is part of the timeline */}
                    {assistant.length > 0 ? L(lang, "המאמן", "Coach") + (KIND_LABEL[m.kind]?.[lang] ? ` · ${KIND_LABEL[m.kind]?.[lang]}` : "") : KIND_LABEL[m.kind]?.[lang] ?? ""}
                  </div>
                )}
                <div className="whitespace-pre-line text-[15px] leading-relaxed">{m.body}</div>
                {(() => {
                  const why = whyOf(m);
                  return why ? (
                    <details className="mt-1.5 text-[13px] text-muted" data-testid="coach-why">
                      <summary className="cursor-pointer select-none font-semibold text-sage">{L(lang, "למה קיבלתי את זה?", "Why am I seeing this?")}</summary>
                      <p className="mt-1 leading-relaxed">{why}</p>
                    </details>
                  ) : null;
                })()}
                {m.rec_id && m.rec_status && <RecButtons id={m.rec_id} status={m.rec_status} lang={lang} />}
                {action && (
                  <a href={action} className="mt-2 inline-flex h-9 items-center rounded-pill bg-sage-soft px-3 text-sm font-semibold text-sage" data-testid="coach-action">
                    {L(lang, "לפתוח", "Open")}
                  </a>
                )}
                <div className="mt-0.5 text-end text-[10px] text-muted">{clock(m.created_at, lang)}</div>
              </div>
            </li>
          )}</Fragment>;
        })}
        {sending && (
          <li className="flex items-center gap-2 text-sm text-muted">
            <Pilot size={30} mood="think" /> <Loader2 size={16} className="animate-spin" /> {L(lang, "חושב…", "Thinking…")}
          </li>
        )}
      </ol>
      <div ref={endRef} />

      <div className="sticky bottom-[calc(76px+env(safe-area-inset-bottom))] -mx-4 mt-4 bg-paper/95 px-4 pb-2 pt-2 backdrop-blur">
        {!atBottom && (
          <button
            type="button"
            onClick={() => endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })}
            aria-label={L(lang, "להודעה האחרונה", "Jump to latest")}
            data-testid="jump-latest"
            className="absolute -top-12 end-4 grid h-10 w-10 place-items-center rounded-full bg-surface shadow-lift"
          >
            <ArrowDown size={18} />
          </button>
        )}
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
            ref={boxRef}
            onKeyDown={(e) => {
              // Desktop: Enter sends, Shift+Enter = new line. Phone keyboards: Enter = new line, the button sends.
              const touch = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
              if (e.key === "Enter" && !e.shiftKey && !touch && !e.nativeEvent.isComposing) {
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

// "What the coach learned" — shown on the coach page only when there is something real to say.
import { Lightbulb } from "lucide-react";
import { TOPIC_HE, type RecTopic } from "@/lib/coach/learning";

type Summary = ReturnType<typeof import("@/lib/coach/learning").learningSummary>;

export default function LearningCard({ summary }: { summary: Summary }) {
  const rates = summary.followRates.filter((r) => r.measured >= 2);
  if (!summary.focus && !summary.paused.length && !summary.patterns.length && !rates.length) return null;
  return (
    <section className="mb-4 rounded-card bg-surface p-4 shadow-lift" data-testid="learning-card">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-bold"><Lightbulb size={16} className="text-sage" /> מה המאמן למד עליך</h2>
      <ul className="space-y-1.5 text-sm leading-relaxed">
        {summary.focus && <li className="font-semibold">{summary.focus.text}</li>}
        {summary.patterns.map((p) => <li key={p.id}>{p.text}</li>)}
        {summary.paused.map((p) => <li key={p.topic} className="text-muted">{p.text}</li>)}
        {rates.length > 0 && (
          <li className="text-xs text-muted">
            המלצות שבוצעו (4 שבועות, לפי מה שנרשם): {rates.map((r) => `${TOPIC_HE[r.topic as RecTopic]} ${r.followed}/${r.measured}`).join(" · ")}
          </li>
        )}
      </ul>
    </section>
  );
}

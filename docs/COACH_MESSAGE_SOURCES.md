# Where coach messages come from, and why nothing is sent twice

Compatibility base: `hybrid-202612072216` (commit `12a90d5`). Everything below is additive to it.

## Two mechanisms, one owner per topic

| Event prefix | Owner | Marked as |
| --- | --- | --- |
| `protein`, `calories`, `nolog`, `workout`, `missed`, `accountability` | Decision layer (`decide.ts`): send / modify / ask / silence | `origin: "decision_engine"` + `decision` package |
| `morning`, `evening`, `water`, `weigh`, `checkin`, `quiet`, `progress`, `plateau` | Earlier rules (`rules.ts`, `active.ts`) | `origin: "rules"` |
| `trendlow`, `pr` (milestones after logging) | Logging code (`logging.ts`) | — (one per milestone key) |
| `chat:` / `chat-reply:` | Chat with the coach | created read |

The old rules still *detect* decision-layer topics, but their events never reach the user directly: they
pass through the decision layer (`applyDecisions`), which may turn them into silence.

## The limits, in order

1. **One message per event key.** Unique index `(user_id, dedupe_key)` + `INSERT OR IGNORE` (atomic).
2. **One situation per day across both mechanisms.** `SITUATIONS` in `engine.ts`. Today: "gone quiet" (rules) and
   "nothing logged yet" (decision layer) are one situation.
3. **One decision-layer message per delivery window.** At most one, with a second domain folded into it.
4. **One delivery per event across ALL channels** (0016 `delivery_claims`): push and the assistant must win an
   atomic claim before sending. Overlapping assistant runs and retries never get the same item.
5. **Push limits.** Daily cap, two-hour spacing, quiet hours. No push while the assistant is the main channel.

`origin` is stored in `coach_messages.data_json` and returned to the assistant in `toDeliver` items.

# FitPilot 2.0

Personal AI fitness & nutrition coach. Hebrew-first, RTL, mobile-first PWA on Cloudflare
(Pages + D1 + Workers AI, optional R2, a tiny cron Worker). No paid third-party services.

**Deploying: see [DEPLOY.md](DEPLOY.md)** (migrations first, then code). Execution report: [FITPILOT2_REPORT.md](FITPILOT2_REPORT.md).

## Architecture — who is responsible for what

| Layer | Where | Rule |
|---|---|---|
| Deterministic data engine | `src/lib/food/calc.ts`, `src/lib/nutrition.ts`, `src/lib/training/progression.ts`, `src/lib/coach/weight.ts`, `src/lib/coach/adaptive.ts` | All calories/macros/TDEE/1RM/trends are plain code. Same input → same output. |
| AI engine | `src/lib/ai/run.ts` | Model registry + fallback chain + timeouts. Vision only **names foods and estimates grams**; never outputs nutrition values. |
| Food matching | `src/lib/food/match.ts`, `analyze.ts`, `resolve.ts` | Vision/text label → food DB → computed values. Unmatched items get **no** numbers. The server recomputes every DB-food entry on save. |
| Recommendation engine | `src/lib/coach/rules.ts`, `suggest.ts`, `adaptive.ts` | Pure functions of a snapshot of real data. Target changes are proposals that need approval. |
| Event engine | `src/lib/coach/engine.ts` | What's due now (user's timezone), dedupe keys, quiet hours, daily caps. |
| Notifications | `src/lib/push/webpush.ts`, `public/sw.js`, `workers/coach-cron` | VAPID + RFC 8291 encryption in WebCrypto; cron Worker → `/api/internal/coach-tick`. |
| UI | `src/app/**`, `src/components/**` | Design tokens in `globals.css` / `tailwind.config.ts`; coach character in `components/ui/Pilot.tsx`. |

## Commands

```bash
npm test             # unit tests (vitest) — engines, matching, push crypto, timezone
npm run typecheck
npm run pages:build  # Cloudflare build
npm run db:migrate:local         # local D1 only
npm run db:migrate:prod:check    # PRODUCTION (fitpilot_db_preview = prod): read-only check
npm run db:migrate:prod          # PRODUCTION: full backup, then apply
node scripts/generate-vapid-keys.mjs
```

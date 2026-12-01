// FitPilot coach scheduler.
//
// Cloudflare Pages projects can't have Cron Triggers, so this tiny Worker
// runs on a schedule and asks the app to run the coach for every user
// (/api/internal/coach-tick). All decision logic lives in the app; this
// only knocks on the door and follows pagination.
//
// Cron runs in UTC. Users' local times (morning brief, quiet hours, DST)
// are handled per user inside the app, so a fixed 15-minute cadence works
// in every timezone.
export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(run(env));
  },
  // Manual trigger for testing: GET /run with header x-cron-secret.
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname !== "/run" || req.headers.get("x-cron-secret") !== env.CRON_SECRET) return new Response("Not found", { status: 404 });
    return Response.json(await run(env));
  },
};

const MAX_PAGES = 45;

async function run(env) {
  const base = String(env.APP_URL || "").replace(/\/$/, "");
  if (!base || !env.CRON_SECRET) return { error: "APP_URL and CRON_SECRET must be set" };
  let after = "";
  const summary = { pages: 0, processed: 0, errors: 0, pushed: 0, maxD1Queries: 0, truncated: false };
  // Workers Free: 50 subrequests per invocation and 10 ms CPU. This loop is
  // almost all network wait (not CPU). The app handles one user per request,
  // so MAX_PAGES caps the users served per run; keep it under 50.
  for (let i = 0; i < MAX_PAGES; i++) {
    const res = await fetch(`${base}/api/internal/coach-tick?after=${encodeURIComponent(after)}`, {
      method: "POST",
      headers: { "x-cron-secret": env.CRON_SECRET },
    });
    if (!res.ok) {
      summary.errors++;
      console.error("coach-tick failed", res.status, await res.text().catch(() => ""));
      break;
    }
    const data = await res.json();
    summary.pages++;
    summary.processed += data.processed || 0;
    summary.errors += data.errors || 0;
    for (const r of data.reports || []) summary.pushed += (r.pushed || []).length;
    summary.maxD1Queries = Math.max(summary.maxD1Queries, data.d1Queries || 0);
    if (i === MAX_PAGES - 1 && data.next) summary.truncated = true;
    if (!data.next) break;
    after = data.next;
  }
  console.log("coach-tick", JSON.stringify(summary));
  return summary;
}

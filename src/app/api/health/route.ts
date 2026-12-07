// Public health check: configuration presence and state only — never a secret value.
// Recovered on 7.12.2026 from the live build (0ed73af+release-202612061216); the build stamp now comes from FITPILOT_BUILD.
import { NextResponse } from "next/server";
import { getEnv, getVar } from "@/lib/cf";
import { MIN_PEPPER_LENGTH } from "@/lib/password";
import { connectEnabled } from "@/lib/connect/config";

export const runtime = "edge";
export const dynamic = "force-dynamic";

export async function GET() {
  const env = (() => {
    try {
      return getEnv();
    } catch {
      return null;
    }
  })();
  const pepper = getVar("PASSWORD_PEPPER");
  const passwordPepper: "ok" | "too_short" | "missing" = pepper ? (pepper.length < MIN_PEPPER_LENGTH ? "too_short" : "ok") : "missing";
  // A pepper stored under a wrong name (e.g. a typo) is reported by NAME only, so it can be cleaned up.
  const misnamedPepperKeys = env ? Object.keys(env).filter((k) => /pepper/i.test(k) && k !== "PASSWORD_PEPPER") : [];

  let db: "ok" | "missing_binding" | "missing_tables" | "error" = "missing_binding";
  let connectTables = false;
  const dbBinding = env?.DB as D1Database | undefined;
  if (dbBinding) {
    try {
      const row = await dbBinding
        .prepare(
          `SELECT SUM(name IN ('users','user_profiles','meals','coach_messages','auth_attempts')) AS n,
                  SUM(name IN ('assistant_tokens','assistant_proposals','assistant_actions','assistant_rate_limits')) AS c
             FROM sqlite_master WHERE type='table'`,
        )
        .first<{ n: number; c: number }>();
      db = Number(row?.n) === 5 ? "ok" : "missing_tables";
      connectTables = Number(row?.c) === 4;
    } catch {
      db = "error";
    }
  }

  // FitPilot Connect: presence/state only. The probe hash and expiry are never returned.
  const probeExp = Date.parse(getVar("CONNECT_PROBE_EXPIRES") ?? "");
  const connectProbe = !getVar("CONNECT_PROBE_SHA256") ? "off" : Number.isFinite(probeExp) && probeExp > Date.now() ? "active" : "expired";

  const config = {
    passwordPepper,
    authSecret: !!getVar("AUTH_SECRET"),
    db,
    ai: !!env?.AI,
    push: !!getVar("VAPID_PUBLIC_KEY") && !!getVar("VAPID_PRIVATE_KEY"),
    cronSecret: !!getVar("CRON_SECRET"),
    connect: connectEnabled(),
    connectTables,
    connectProbe,
    ...(misnamedPepperKeys.length ? { misnamedPepperKeys } : {}),
  };
  const ready = passwordPepper === "ok" && config.authSecret && db === "ok";
  return NextResponse.json({ ready, build: process.env.FITPILOT_BUILD ?? "dev", config }, { status: ready ? 200 : 503, headers: { "cache-control": "no-store" } });
}

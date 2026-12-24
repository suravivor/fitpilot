import { redirect } from "next/navigation";
import { getDb } from "@/lib/cf";
import { getViewer } from "@/lib/viewer";
import { checkAuthorize, withParams } from "@/lib/connect/oauth";
import { PAIRING_DEFAULT_SCOPES } from "@/lib/connect/scopes";
import OAuthConsent from "@/components/connect/OAuthConsent";

export const runtime = "edge";
export const dynamic = "force-dynamic";

type SP = Record<string, string | undefined>;

/** OAuth consent: the signed-in user approves an MCP client (e.g. their assistant) on FitPilot's own screen. */
export default async function Page({ searchParams }: { searchParams: SP }) {
  const r = {
    clientId: searchParams.client_id ?? "",
    redirectUri: searchParams.redirect_uri ?? "",
    codeChallenge: searchParams.code_challenge ?? "",
    codeChallengeMethod: searchParams.code_challenge_method ?? "",
    responseType: searchParams.response_type ?? "",
    state: searchParams.state ?? null,
  };
  const check = await checkAuthorize(getDb(), r);
  if (!check.ok) {
    if (check.redirect) redirect(withParams(r.redirectUri, { error: check.error, state: r.state }));
    return (
      <main className="mx-auto max-w-[460px] p-6" dir="rtl">
        <h1 className="text-xl font-bold">החיבור לא תקין</h1>
        <p className="mt-2 text-sm text-muted">הבקשה הגיעה מאפליקציה לא מוכרת או עם כתובת חזרה שלא נרשמה, ולכן לא נמשיך. ({check.error})</p>
      </main>
    );
  }
  const viewer = await getViewer();
  if (!viewer) {
    const q = new URLSearchParams(Object.entries(searchParams).filter((e): e is [string, string] => typeof e[1] === "string")).toString();
    redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${q}`)}`);
  }
  return <OAuthConsent clientName={check.client.name} redirectHost={new URL(r.redirectUri).host} scopes={PAIRING_DEFAULT_SCOPES} params={{ client_id: r.clientId, redirect_uri: r.redirectUri, code_challenge: r.codeChallenge, code_challenge_method: r.codeChallengeMethod, response_type: r.responseType, state: r.state }} />;
}

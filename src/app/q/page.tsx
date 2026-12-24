import { getVar } from "@/lib/cf";
import QrLanding from "@/components/connect/QrLanding";

export const runtime = "edge";

/** Target of the one-click QR: /q#CODE. The code stays in the fragment (never sent to the server). */
export default function Page() {
  return <QrLanding phone={getVar("CONNECT_ASSISTANT_WHATSAPP") ?? null} />;
}

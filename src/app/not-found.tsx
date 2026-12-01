import { ButtonLink } from "@/components/ui/Button";
import { Pilot } from "@/components/ui/Pilot";

export const runtime = "edge";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 px-4 text-center">
      <Pilot size={72} mood="think" />
      <h1 className="text-2xl font-extrabold">הדף לא נמצא</h1>
      <p className="text-muted">אולי הקישור ישן. נחזור למסלול?</p>
      <ButtonLink href="/">לדף הבית</ButtonLink>
    </main>
  );
}

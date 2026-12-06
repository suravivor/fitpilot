import AuthForm from "@/components/auth/AuthForm";
export const runtime = "edge";
import { safeNext } from "@/lib/safe-next";

// `next` is reduced to an allowlisted internal path on the server; AuthForm checks it again.
export default function LoginPage({ searchParams }: { searchParams: { next?: string } }) {
  return <AuthForm mode="login" next={safeNext(searchParams.next)} />;
}

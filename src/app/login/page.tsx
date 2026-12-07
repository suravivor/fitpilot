import AuthForm from "@/components/auth/AuthForm";
import OAuthButtons from "@/components/auth/OAuthButtons";
import { safeNext } from "@/lib/safe-next";
export const runtime = "edge";

// `next` is reduced to an allowlisted internal path on the server; AuthForm checks it again.
export default function LoginPage({ searchParams }: { searchParams: { next?: string; oauth?: string } }) {
  return (
    <>
      <AuthForm mode="login" next={safeNext(searchParams.next)} top={<OAuthButtons mode="login" oauth={searchParams.oauth} />} />
    </>
  );
}

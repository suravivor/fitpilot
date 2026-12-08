import AuthForm from "@/components/auth/AuthForm";
import OAuthButtons from "@/components/auth/OAuthButtons";
export const runtime = "edge";

export default function SignupPage({ searchParams }: { searchParams: { oauth?: string } }) {
  return (
    <>
      <AuthForm mode="signup" top={<OAuthButtons mode="signup" oauth={searchParams.oauth} />} />
    </>
  );
}

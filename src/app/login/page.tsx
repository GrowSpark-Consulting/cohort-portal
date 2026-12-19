import { redirect } from "next/navigation";
import { getSessionState } from "@/lib/auth";
import { AuthShell } from "./auth-shell";
import { SignInForm } from "./sign-in-form";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const state = await getSessionState();
  if (state.kind === "staff") redirect("/dashboard");
  if (state.kind === "needs_2fa") redirect("/login/2fa");
  const { error } = await searchParams;

  return (
    <AuthShell title="Staff sign in" description="For the Grow Spark team. Clients use their private link instead.">
      <SignInForm notStaff={error === "not_staff" || state.kind === "not_staff"} />
    </AuthShell>
  );
}

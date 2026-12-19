import { redirect } from "next/navigation";
import { getSessionState } from "@/lib/auth";
import { AuthShell } from "../auth-shell";
import { TwoFactorForm } from "./two-factor-form";

export const metadata = { title: "Two-step verification" };

export default async function TwoFactorPage() {
  const state = await getSessionState();
  if (state.kind === "signed_out") redirect("/login");
  if (state.kind === "staff") redirect("/dashboard");
  if (state.kind === "not_staff") redirect("/login?error=not_staff");

  return (
    <AuthShell
      title={state.hasFactor ? "Enter your code" : "Set up two-step verification"}
      description={
        state.hasFactor
          ? "Open your authenticator app and enter the 6-digit code for Grow Spark."
          : "Every staff account needs an authenticator app (Google Authenticator, Microsoft Authenticator or 1Password)."
      }
    >
      <TwoFactorForm mode={state.hasFactor ? "verify" : "enroll"} />
    </AuthShell>
  );
}

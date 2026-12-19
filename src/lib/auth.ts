import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type StaffRole = "admin" | "approver";
export type Staff = { id: string; name: string; email: string; role: StaffRole };

export type SessionState =
  | { kind: "signed_out" }
  | { kind: "needs_2fa"; hasFactor: boolean }
  | { kind: "not_staff" }
  | { kind: "staff"; staff: Staff };

/** Reads and verifies the staff session once per request. */
export const getSessionState = cache(async (): Promise<SessionState> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub) return { kind: "signed_out" };

  if (claims.aal !== "aal2") {
    const { data: factors } = await supabase.auth.mfa.listFactors();
    const hasFactor = (factors?.totp ?? []).some((f) => f.status === "verified");
    return { kind: "needs_2fa", hasFactor };
  }

  // RLS only returns this row to a staff member signed in with 2FA.
  const { data: row } = await supabase
    .from("users")
    .select("id, name, email, role")
    .eq("id", claims.sub)
    .maybeSingle<Staff>();
  if (!row) return { kind: "not_staff" };
  return { kind: "staff", staff: row };
});

/**
 * For pages: returns the signed-in staff member, or redirects to sign-in / 2FA.
 * Pass a role to restrict the page to it.
 */
export async function requireStaff(role?: StaffRole): Promise<Staff> {
  const state = await getSessionState();
  switch (state.kind) {
    case "signed_out":
      redirect("/login");
    case "needs_2fa":
      redirect("/login/2fa");
    case "not_staff":
      redirect("/login?error=not_staff");
    case "staff":
      if (role && state.staff.role !== role) redirect("/dashboard");
      return state.staff;
  }
}

export class AuthError extends Error {}

/** For server actions and route handlers: throws instead of redirecting. */
export async function assertStaff(role?: StaffRole): Promise<Staff> {
  const state = await getSessionState();
  if (state.kind !== "staff") throw new AuthError("Please sign in again.");
  if (role && state.staff.role !== role) throw new AuthError("Your account cannot do this.");
  return state.staff;
}

import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadContract, type ContractBundle } from "@/lib/contracts/load";
import type { ResolvedLink } from "@/lib/client-link";

/** The contract an agreement or payments link points at, read with the server's own access. */
export async function contractForLink(resolved: ResolvedLink): Promise<ContractBundle | null> {
  if (resolved.link.purpose === "details" || !resolved.link.contract_id) return null;
  const b = await loadContract(createAdminClient(), resolved.link.contract_id);
  if (!b || b.contract.client_id !== resolved.client.id) return null;
  return b;
}

/** Shows "r****@gmail.com" so the client knows where the code went. */
export function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  if (!domain) return email;
  return `${user.slice(0, 1)}${"*".repeat(Math.max(user.length - 1, 3))}@${domain}`;
}

const ACCEPTED = new Set(["accepted", "active", "completed", "ended_early"]);
export const isAcceptedStatus = (s: string) => ACCEPTED.has(s);

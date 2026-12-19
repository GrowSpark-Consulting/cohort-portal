import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashToken, looksLikeToken } from "@/lib/tokens";
import { isLinkUsable, type LinkPurpose } from "@/lib/links";
import { logActivity } from "@/lib/activity";
import type { AccessLinkRow, BusinessRow, ClientRow } from "@/lib/records";

export type ResolvedLink = { link: AccessLinkRow; client: ClientRow };

/**
 * Turns a token from a client URL into its link and client, or null when the
 * token is unknown, expired, cancelled or (when a purpose is given) for another purpose. Callers must show
 * no client data at all when this returns null.
 */
export async function resolveClientLink(token: string, purpose?: LinkPurpose): Promise<ResolvedLink | null> {
  if (!looksLikeToken(token)) return null;
  const db = createAdminClient();
  const { data: link } = await db
    .from("access_links")
    .select("id, client_id, contract_id, purpose, expires_at, revoked_at, last_opened_at, created_at")
    .eq("token_hash", hashToken(token))
    .maybeSingle<AccessLinkRow>();
  if (!link || !isLinkUsable(link)) return null;
  if (purpose && link.purpose !== purpose) return null;

  const { data: client } = await db.from("clients").select("*").eq("id", link.client_id).maybeSingle<ClientRow>();
  if (!client) return null;
  return { link, client };
}

/** Records that the client opened the link (the first open is also logged). */
export async function markOpened(resolved: ResolvedLink): Promise<void> {
  const db = createAdminClient();
  await db.from("access_links").update({ last_opened_at: new Date().toISOString() }).eq("id", resolved.link.id);
  if (!resolved.link.last_opened_at) {
    await logActivity(db, { userId: null, clientId: resolved.client.id, action: "link.opened" });
  }
}

/** The business the details page edits: the client's first business, if any. */
export async function primaryBusiness(clientId: string): Promise<BusinessRow | null> {
  const { data } = await createAdminClient()
    .from("businesses")
    .select("*")
    .eq("client_id", clientId)
    .order("created_at")
    .limit(1)
    .maybeSingle<BusinessRow>();
  return data ?? null;
}

export async function contactDetails(): Promise<{ name: string; email: string | null; phone: string | null }> {
  const { data } = await createAdminClient().from("business_settings").select("legal_name, email, phone").single();
  return { name: data?.legal_name ?? "Grow Spark Consulting", email: data?.email ?? null, phone: data?.phone ?? null };
}

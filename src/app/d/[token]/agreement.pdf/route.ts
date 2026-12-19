import { createAdminClient } from "@/lib/supabase/admin";
import { resolveClientLink } from "@/lib/client-link";
import { contractForLink } from "@/lib/contracts/client-agreement";
import { agreementPdfResponse } from "@/lib/contracts/pdf-file";

/** The client's copy: the signed PDF once accepted, otherwise a marked review copy. */
export async function GET(_request: Request, ctx: RouteContext<"/d/[token]/agreement.pdf">) {
  const { token } = await ctx.params;
  const resolved = await resolveClientLink(token, "agreement");
  const b = resolved ? await contractForLink(resolved) : null;
  if (!b) return new Response("This link is no longer active.", { status: 404 });
  if (!b.acceptance && b.contract.status !== "sent") return new Response("This agreement is being updated.", { status: 409 });
  return agreementPdfResponse(createAdminClient(), b);
}

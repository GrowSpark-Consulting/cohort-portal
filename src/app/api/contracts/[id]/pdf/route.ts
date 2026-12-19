import { getSessionState } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadContract } from "@/lib/contracts/load";
import { agreementPdfResponse } from "@/lib/contracts/pdf-file";

export async function GET(_request: Request, ctx: RouteContext<"/api/contracts/[id]/pdf">) {
  const state = await getSessionState();
  if (state.kind !== "staff") return new Response("Not found", { status: 404 });
  const { id } = await ctx.params;
  const db = await createClient();
  const b = await loadContract(db, id);
  if (!b) return new Response("Not found", { status: 404 });
  return agreementPdfResponse(db, b);
}

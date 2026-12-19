import { getSessionState } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadReceipt, receiptFilename, renderReceiptPdf } from "@/lib/payments/receipt";

export async function GET(_request: Request, ctx: RouteContext<"/api/payments/[id]/receipt">) {
  const state = await getSessionState();
  if (state.kind !== "staff") return new Response("Not found", { status: 404 });
  const { id } = await ctx.params;
  const receipt = await loadReceipt(await createClient(), id);
  if (!receipt) return new Response("Not found", { status: 404 });
  const pdf = await renderReceiptPdf(receipt);
  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${receiptFilename(receipt)}"`,
      "Cache-Control": "no-store",
    },
  });
}

import { createAdminClient } from "@/lib/supabase/admin";
import { resolveClientLink } from "@/lib/client-link";
import { loadReceipt, receiptFilename, renderReceiptPdf } from "@/lib/payments/receipt";

/** A receipt for the client, only for payments on the contract this link belongs to. */
export async function GET(_request: Request, ctx: RouteContext<"/d/[token]/receipts/[paymentId]">) {
  const { token, paymentId } = await ctx.params;
  const resolved = await resolveClientLink(token);
  if (!resolved || resolved.link.purpose === "details" || !resolved.link.contract_id) {
    return new Response("This link is no longer active.", { status: 404 });
  }
  const receipt = await loadReceipt(createAdminClient(), paymentId);
  if (!receipt || receipt.contractId !== resolved.link.contract_id) return new Response("Not found", { status: 404 });
  const pdf = await renderReceiptPdf(receipt);
  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${receiptFilename(receipt)}"`,
      "Cache-Control": "no-store",
    },
  });
}

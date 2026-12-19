import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { renderAgreementPdf } from "@/lib/agreement/pdf";
import { contractReference, renderContract, type ContractBundle } from "@/lib/contracts/load";
import { todayIST } from "@/lib/client-status";
import { signedFileUrl } from "@/lib/uploads";

/** A review copy, generated on request and clearly marked as not accepted. */
export async function reviewPdf(b: ContractBundle): Promise<Uint8Array> {
  const r = renderContract(b, todayIST());
  return renderAgreementPdf({
    title: `${b.contract.program} agreement - ${b.client.full_name}`,
    reference: contractReference(b.contract.id),
    blocks: r.blocks,
    dueLines: r.dueLines,
    duesTotal: r.duesTotal,
  });
}

export function pdfFilename(b: ContractBundle, signed: boolean): string {
  const name = b.client.full_name.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `Grow-Spark-agreement-${name}-${contractReference(b.contract.id)}${signed ? "-signed" : "-review"}.pdf`;
}

/** Serves the signed PDF exactly as stored, or a fresh review copy. */
export async function agreementPdfResponse(_db: SupabaseClient, b: ContractBundle): Promise<Response> {
  if (b.acceptance) {
    const url = await signedFileUrl(b.acceptance.pdf_path, pdfFilename(b, true));
    if (!url) return new Response("File unavailable", { status: 502 });
    return Response.redirect(url, 303);
  }
  const bytes = await reviewPdf(b);
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${pdfFilename(b, false)}"`,
      "Cache-Control": "no-store",
    },
  });
}

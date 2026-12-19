import { createAdminClient } from "@/lib/supabase/admin";
import { paidLinkFromEvent, verifyWebhookSignature, type WebhookEvent } from "@/lib/razorpay";
import { recordRazorpayPayment } from "@/lib/payments/record";

/**
 * Razorpay payment notifications. Steps: check the signature on the raw body;
 * store the event once by its event ID (a repeat is acknowledged and ignored);
 * then record the payment, which the database also stores once per payment ID.
 */
export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > 512 * 1024) return new Response("Too large", { status: 413 });
  if (!verifyWebhookSignature(raw, request.headers.get("x-razorpay-signature"), process.env.RAZORPAY_WEBHOOK_SECRET)) {
    return new Response("Invalid signature", { status: 401 });
  }

  let event: WebhookEvent;
  try {
    event = JSON.parse(raw) as WebhookEvent;
  } catch {
    return new Response("Bad payload", { status: 400 });
  }
  const eventId = request.headers.get("x-razorpay-event-id");
  if (!eventId || !event?.event) return new Response("Missing event ID", { status: 400 });

  const db = createAdminClient();
  const { data: stored, error } = await db
    .from("webhook_events")
    .upsert({ razorpay_event_id: eventId, type: event.event, payload: event }, { onConflict: "razorpay_event_id", ignoreDuplicates: true })
    .select("id, processed_at");
  if (error) {
    console.error("webhook_events insert failed", error);
    return new Response("Try again", { status: 500 });
  }
  let row = stored?.[0] as { id: string; processed_at: string | null } | undefined;
  if (!row) {
    // Seen before. Acknowledge unless the earlier attempt failed part-way.
    const { data: earlier } = await db.from("webhook_events").select("id, processed_at").eq("razorpay_event_id", eventId).single();
    if (earlier?.processed_at) return Response.json({ ok: true, repeat: true });
    row = earlier ?? undefined;
  }

  const paid = paidLinkFromEvent(event);
  if (paid) {
    const outcome = await recordRazorpayPayment({ razorpayLinkId: paid.linkId, paymentId: paid.paymentId, amountPaise: paid.amountPaise, paidAt: paid.paidAt });
    // Ask Razorpay to retry if the database write failed for another reason.
    if (outcome.kind === "failed") return new Response("Try again", { status: 500 });
    if (outcome.kind === "unknown_link") console.warn("Razorpay payment for a link the portal does not know", paid.linkId);
  } else if (event.event === "payment_link.cancelled" || event.event === "payment_link.expired") {
    const linkId = event.payload?.payment_link?.entity?.id;
    if (linkId) {
      await db
        .from("payment_links")
        .update({ status: event.event === "payment_link.cancelled" ? "cancelled" : "expired" })
        .eq("razorpay_link_id", linkId)
        .eq("status", "created");
    }
  }

  if (row) await db.from("webhook_events").update({ processed_at: new Date().toISOString() }).eq("id", row.id);
  return Response.json({ ok: true });
}

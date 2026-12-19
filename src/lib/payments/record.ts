import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { cancelPaymentLink, createPaymentLink, fetchPaymentLink, type RazorpayLink } from "@/lib/razorpay";
import { contractReference } from "@/lib/contracts/load";
import { logActivity } from "@/lib/activity";
import { sendEmail } from "@/lib/email";
import { formatPaise } from "@/lib/format";
import { loadReceipt, receiptFilename, renderReceiptPdf } from "./receipt";

export type PaymentLinkRow = { id: string; due_id: string; razorpay_link_id: string; url: string; status: string; created_at: string };

type LinkContext = { link: PaymentLinkRow; clientId: string; contractId: string };

async function linkContext(db: SupabaseClient, razorpayLinkId: string): Promise<LinkContext | null> {
  const { data: link } = await db.from("payment_links").select("*").eq("razorpay_link_id", razorpayLinkId).maybeSingle<PaymentLinkRow>();
  if (!link) return null;
  const { data: due } = await db
    .from("dues")
    .select("contract_id, contracts(client_id)")
    .eq("id", link.due_id)
    .single<{ contract_id: string; contracts: { client_id: string } | null }>();
  if (!due?.contracts) return null;
  return { link, clientId: due.contracts.client_id, contractId: due.contract_id };
}

export type RecordOutcome = { kind: "recorded"; paymentId: string } | { kind: "duplicate" } | { kind: "unknown_link" } | { kind: "failed"; error: string };

/**
 * Records a Razorpay payment once. A repeat (same payment ID) is ignored by the
 * database's unique rule, so webhooks and manual checks can both call this.
 */
export async function recordRazorpayPayment(input: {
  razorpayLinkId: string;
  paymentId: string;
  amountPaise: number;
  paidAt: string;
}): Promise<RecordOutcome> {
  const db = createAdminClient();
  const ctx = await linkContext(db, input.razorpayLinkId);
  if (!ctx) return { kind: "unknown_link" };

  const { data: before } = await db.rpc("due_outstanding", { p_due_id: ctx.link.due_id });
  const { data, error } = await db
    .from("payments")
    .insert({
      due_id: ctx.link.due_id,
      amount_paise: input.amountPaise,
      method: "razorpay",
      reference: input.paymentId,
      paid_at: input.paidAt,
      payment_link_id: ctx.link.id,
    })
    .select("id")
    .single<{ id: string }>();
  if (error) {
    if (error.code === "23505") return { kind: "duplicate" };
    console.error("Razorpay payment insert failed", error);
    return { kind: "failed", error: error.message };
  }

  await logActivity(db, {
    userId: null,
    clientId: ctx.clientId,
    action: "payment.received",
    details: { contract_id: ctx.contractId, amount: formatPaise(input.amountPaise), method: "razorpay", reference: input.paymentId },
  });
  if (typeof before === "number" && input.amountPaise > before) {
    // Money already moved (for example a link paid at the same moment as a
    // manual entry). Flag it so the difference is refunded.
    await logActivity(db, {
      userId: null,
      clientId: ctx.clientId,
      action: "payment.overpaid",
      details: { contract_id: ctx.contractId, amount: formatPaise(input.amountPaise - before) },
    });
  }
  await emailReceipt(data.id);
  return { kind: "recorded", paymentId: data.id };
}

/**
 * Brings a link up to date from Razorpay: records any captured payment and
 * copies a cancelled or expired status. Used when a webhook may have been missed.
 */
export async function syncPaymentLink(razorpayLinkId: string): Promise<RazorpayLink> {
  const remote = await fetchPaymentLink(razorpayLinkId);
  for (const p of remote.payments ?? []) {
    if (p.status === "captured") {
      await recordRazorpayPayment({
        razorpayLinkId,
        paymentId: p.payment_id,
        amountPaise: p.amount,
        paidAt: new Date(p.created_at * 1000).toISOString(),
      });
    }
  }
  if (remote.status === "cancelled" || remote.status === "expired") {
    await createAdminClient()
      .from("payment_links")
      .update({ status: remote.status })
      .eq("razorpay_link_id", razorpayLinkId)
      .eq("status", "created");
  }
  return remote;
}

/** Emails the receipt PDF to the client. Failures are logged, never thrown. */
export async function emailReceipt(paymentId: string): Promise<boolean> {
  try {
    const receipt = await loadReceipt(createAdminClient(), paymentId);
    if (!receipt?.clientEmail) return false;
    const pdf = await renderReceiptPdf(receipt);
    const sent = await sendEmail({
      to: [receipt.clientEmail],
      subject: `Payment received - receipt ${receipt.receiptNo}`,
      text: [
        `Hi ${receipt.clientName.split(/\s+/)[0]},`,
        "",
        `We received ${formatPaise(receipt.amountPaise)} towards your ${receipt.program} agreement. Thank you.`,
        `Outstanding balance: ${formatPaise(receipt.balancePaise)}.`,
        "",
        "Your receipt is attached.",
        "",
        receipt.company.legal_name,
      ].join("\n"),
      attachments: [{ filename: receiptFilename(receipt), content: pdf }],
    });
    return sent.ok;
  } catch (e) {
    console.error("Receipt email failed", e);
    return false;
  }
}

/**
 * After acceptance, opens the first payment link automatically (spec: "the
 * first payment link opens"). Runs with the server's own access because the
 * client, not staff, triggered it. Failure leaves Raja to click Create link.
 */
export async function openFirstPaymentLink(contractId: string): Promise<void> {
  const db = createAdminClient();
  try {
    const { data: due } = await db
      .from("dues")
      .select("id, number, amount_paise, contract_id, contracts(id, program, client_id, clients(full_name, email, phone))")
      .eq("contract_id", contractId)
      .eq("status", "pending")
      .order("number")
      .limit(1)
      .maybeSingle<{ id: string; number: number; amount_paise: number; contracts: { id: string; program: string; client_id: string; clients: { full_name: string; email: string | null; phone: string | null } | null } | null }>();
    if (!due?.contracts) return;
    const c = due.contracts;
    const remote = await createPaymentLink({
      amountPaise: Number(due.amount_paise),
      referenceId: `${due.id.slice(0, 8)}-${Date.now().toString(36)}`,
      description: `${c.program}, due ${due.number} (${contractReference(c.id)})`,
      customer: { name: c.clients?.full_name ?? "Client", email: c.clients?.email ?? null, phone: c.clients?.phone ?? null },
      notes: { due_id: due.id, contract_id: c.id },
    });
    const { error } = await db.from("payment_links").insert({ due_id: due.id, razorpay_link_id: remote.id, url: remote.short_url });
    if (error) {
      await cancelPaymentLink(remote.id).catch(() => undefined);
      throw error;
    }
    await logActivity(db, { userId: null, clientId: c.client_id, action: "payment_link.created", details: { contract_id: c.id, due: due.number, amount: formatPaise(due.amount_paise), automatic: true } });
  } catch (e) {
    console.error("Could not open the first payment link", contractId, e);
  }
}

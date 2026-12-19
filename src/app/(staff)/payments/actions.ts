"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertStaff, AuthError } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { logActivity } from "@/lib/activity";
import { formatDateIST, formatPaise, rupeesToPaise } from "@/lib/format";
import { generateToken, hashToken } from "@/lib/tokens";
import { linkExpiry, linkUrl, whatsappMessage } from "@/lib/links";
import { cancelPaymentLink, createPaymentLink, RazorpayError } from "@/lib/razorpay";
import { emailReceipt, syncPaymentLink, type PaymentLinkRow } from "@/lib/payments/record";
import { todayIST } from "@/lib/client-status";
import { contractReference } from "@/lib/contracts/load";

export type ActionResult = { ok: boolean; message?: string; errors?: Record<string, string> };

const UUID = /^[0-9a-f-]{36}$/;

function failure(e: unknown): ActionResult {
  if (e instanceof AuthError) return { ok: false, message: e.message };
  if (e instanceof RazorpayError) return { ok: false, message: e.status === 0 ? e.message : `Razorpay said: ${e.description ?? e.message}` };
  const pg = e as { code?: string; message?: string };
  // Messages raised by the database's own rules are written for staff.
  if (pg?.code === "23514" || pg?.code === "42501") return { ok: false, message: pg.message };
  console.error(e);
  return { ok: false, message: "Something went wrong. Please try again." };
}

type DueContext = {
  id: string;
  number: number;
  amount_paise: number;
  due_date: string;
  status: string;
  contract_id: string;
  contracts: { id: string; status: string; program: string; client_id: string; clients: { full_name: string; email: string | null; phone: string | null } | null } | null;
};

async function loadDue(db: Awaited<ReturnType<typeof createClient>>, dueId: string): Promise<DueContext | null> {
  if (!UUID.test(dueId)) return null;
  const { data } = await db
    .from("dues")
    .select("id, number, amount_paise, due_date, status, contract_id, contracts(id, status, program, client_id, clients(full_name, email, phone))")
    .eq("id", dueId)
    .maybeSingle<DueContext>();
  return data?.contracts ? data : null;
}

function refresh(clientId: string, contractId?: string) {
  revalidatePath(`/clients/${clientId}`);
  if (contractId) revalidatePath(`/contracts/${contractId}`);
}

/** Creates a Razorpay link for what is left on a due. Blocked until the contract is accepted. */
export async function createLinkForDue(dueId: string): Promise<ActionResult> {
  try {
    const staff = await assertStaff("admin");
    const db = await createClient();
    const due = await loadDue(db, dueId);
    if (!due || !due.contracts) return { ok: false, message: "Unknown due." };
    const c = due.contracts;
    if (!["accepted", "active"].includes(c.status)) {
      return { ok: false, message: "A payment link can only be created after the client has accepted the agreement." };
    }
    const { data: outstanding } = await db.rpc("due_outstanding", { p_due_id: due.id });
    const amount = Number(outstanding ?? 0);
    if (due.status !== "pending" || amount <= 0) return { ok: false, message: "This due has nothing left to pay." };
    const { data: open } = await db.from("payment_links").select("id").eq("due_id", due.id).eq("status", "created").maybeSingle();
    if (open) return { ok: false, message: "This due already has an open link." };

    const remote = await createPaymentLink({
      amountPaise: amount,
      referenceId: `${due.id.slice(0, 8)}-${Date.now().toString(36)}`,
      description: `${c.program}, due ${due.number} (${contractReference(c.id)})`,
      customer: { name: c.clients?.full_name ?? "Client", email: c.clients?.email ?? null, phone: c.clients?.phone ?? null },
      notes: { due_id: due.id, contract_id: c.id },
    });
    const { error } = await db.from("payment_links").insert({
      due_id: due.id,
      razorpay_link_id: remote.id,
      url: remote.short_url,
      created_by: staff.id,
    });
    if (error) {
      // Do not leave a payable link the portal does not know about.
      await cancelPaymentLink(remote.id).catch((e) => console.error("Could not cancel orphan Razorpay link", remote.id, e));
      throw error;
    }
    await logActivity(db, {
      userId: staff.id,
      clientId: c.client_id,
      action: "payment_link.created",
      details: { contract_id: c.id, due: due.number, amount: formatPaise(amount) },
    });
    refresh(c.client_id, c.id);
    return { ok: true, message: "Link created. Copy it to send to the client." };
  } catch (e) {
    return failure(e);
  }
}

async function loadLink(db: Awaited<ReturnType<typeof createClient>>, linkId: string) {
  if (!UUID.test(linkId)) return null;
  const { data: link } = await db.from("payment_links").select("*").eq("id", linkId).maybeSingle<PaymentLinkRow>();
  if (!link) return null;
  const due = await loadDue(db, link.due_id);
  return due?.contracts ? { link, due, contract: due.contracts } : null;
}

/**
 * Cancels a link at Razorpay, then in the portal. If Razorpay says it was paid
 * in the meantime, the payment is recorded instead.
 */
async function cancelLinkEverywhere(db: Awaited<ReturnType<typeof createClient>>, link: PaymentLinkRow): Promise<"cancelled" | "paid"> {
  try {
    await cancelPaymentLink(link.razorpay_link_id);
  } catch (e) {
    const remote = await syncPaymentLink(link.razorpay_link_id);
    if (remote.status === "paid" || remote.status === "partially_paid") return "paid";
    if (remote.status !== "cancelled" && remote.status !== "expired") throw e;
  }
  const { error } = await db.from("payment_links").update({ status: "cancelled" }).eq("id", link.id).eq("status", "created");
  if (error) throw error;
  return "cancelled";
}

export async function cancelLink(linkId: string): Promise<ActionResult> {
  try {
    const staff = await assertStaff("admin");
    const db = await createClient();
    const found = await loadLink(db, linkId);
    if (!found) return { ok: false, message: "Unknown link." };
    if (found.link.status !== "created") return { ok: false, message: "This link is already closed." };
    const outcome = await cancelLinkEverywhere(db, found.link);
    refresh(found.contract.client_id, found.contract.id);
    if (outcome === "paid") return { ok: false, message: "The client has just paid through this link. The payment is now recorded." };
    await logActivity(db, { userId: staff.id, clientId: found.contract.client_id, action: "payment_link.cancelled", details: { due: found.due.number } });
    return { ok: true, message: "Link cancelled." };
  } catch (e) {
    return failure(e);
  }
}

/** Asks Razorpay for the link's status, in case a notification was missed. */
export async function checkLink(linkId: string): Promise<ActionResult> {
  try {
    await assertStaff();
    const db = await createClient();
    const found = await loadLink(db, linkId);
    if (!found) return { ok: false, message: "Unknown link." };
    const remote = await syncPaymentLink(found.link.razorpay_link_id);
    refresh(found.contract.client_id, found.contract.id);
    const label: Record<string, string> = { created: "not paid yet", paid: "paid (recorded)", partially_paid: "partly paid", cancelled: "cancelled", expired: "expired" };
    return { ok: true, message: `Razorpay shows this link as ${label[remote.status] ?? remote.status}.` };
  } catch (e) {
    return failure(e);
  }
}

const MANUAL_METHODS = ["upi", "bank_transfer", "cash", "cheque", "other"] as const;

const manualSchema = z.object({
  dueId: z.string().regex(UUID, "Unknown due."),
  amount: z.string().trim().min(1, "Enter the amount."),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date it was paid."),
  method: z.enum(MANUAL_METHODS, { message: "Choose how it was paid." }),
  reference: z.string().trim().max(120, "Keep the reference under 120 characters."),
  screenshotDocumentId: z.string().regex(UUID).nullable(),
  sendReceipt: z.boolean(),
});

export type ManualPaymentInput = z.input<typeof manualSchema>;

/** Records a UPI, bank or cash payment. Any open Razorpay link for the due is cancelled first. */
export async function recordManualPayment(input: ManualPaymentInput): Promise<ActionResult> {
  try {
    const staff = await assertStaff("admin");
    const parsed = manualSchema.safeParse(input);
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues) errors[String(issue.path[0])] ??= issue.message;
      return { ok: false, errors, message: "Please check the highlighted fields." };
    }
    const v = parsed.data;
    const errors: Record<string, string> = {};
    const amount = rupeesToPaise(v.amount);
    if (amount === null || amount <= BigInt(0)) errors.amount = "Enter an amount in rupees, like 25000 or 25000.50.";
    if (v.paidOn > todayIST()) errors.paidOn = "The date cannot be in the future.";
    if (v.method !== "cash" && !v.reference) errors.reference = "Enter the UTR or reference number.";
    if (Object.keys(errors).length || amount === null) return { ok: false, errors, message: "Please check the highlighted fields." };

    const db = await createClient();
    const due = await loadDue(db, v.dueId);
    if (!due?.contracts) return { ok: false, message: "Unknown due." };
    const c = due.contracts;

    if (v.screenshotDocumentId) {
      const { data: doc } = await db.from("documents").select("id").eq("id", v.screenshotDocumentId).eq("client_id", c.client_id).maybeSingle();
      if (!doc) return { ok: false, message: "The screenshot was not found." };
    }

    // Prevent double payment: close the Razorpay link before recording.
    const { data: open } = await db.from("payment_links").select("*").eq("due_id", due.id).eq("status", "created").maybeSingle<PaymentLinkRow>();
    if (open) {
      const outcome = await cancelLinkEverywhere(db, open);
      if (outcome === "paid") {
        refresh(c.client_id, c.id);
        return { ok: false, message: "The client has just paid this due through Razorpay, so nothing was recorded. Check the payments list." };
      }
      await logActivity(db, { userId: staff.id, clientId: c.client_id, action: "payment_link.cancelled", details: { due: due.number, reason: "Manual payment" } });
    }

    // Noon IST on the day given, so the date shows the same everywhere.
    const paidAt = new Date(`${v.paidOn}T12:00:00+05:30`);
    const { data: payment, error } = await db
      .from("payments")
      .insert({
        due_id: due.id,
        amount_paise: amount.toString(),
        method: v.method,
        reference: v.reference || null,
        screenshot_document_id: v.screenshotDocumentId,
        paid_at: (paidAt.getTime() > Date.now() ? new Date() : paidAt).toISOString(),
        recorded_by: staff.id,
      })
      .select("id")
      .single<{ id: string }>();
    if (error) throw error;

    await logActivity(db, {
      userId: staff.id,
      clientId: c.client_id,
      action: "payment.recorded",
      details: { contract_id: c.id, due: due.number, amount: formatPaise(amount), method: v.method },
    });
    const mailed = v.sendReceipt ? await emailReceipt(payment.id) : false;
    refresh(c.client_id, c.id);
    return { ok: true, message: v.sendReceipt ? (mailed ? "Payment recorded and receipt emailed." : "Payment recorded. The receipt email could not be sent.") : "Payment recorded." };
  } catch (e) {
    return failure(e);
  }
}

export async function reversePayment(paymentId: string, reason: string): Promise<ActionResult> {
  try {
    const staff = await assertStaff("admin");
    if (!UUID.test(paymentId)) return { ok: false, message: "Unknown payment." };
    const why = reason.trim();
    if (why.length < 5) return { ok: false, errors: { reason: "Give a reason (at least 5 characters)." } };
    const db = await createClient();
    const { data: p } = await db
      .from("payments")
      .select("id, amount_paise, reversed_at, method, dues(number, contract_id, contracts(client_id))")
      .eq("id", paymentId)
      .maybeSingle<{ id: string; amount_paise: number; reversed_at: string | null; method: string; dues: { number: number; contract_id: string; contracts: { client_id: string } | null } | null }>();
    if (!p?.dues?.contracts) return { ok: false, message: "Unknown payment." };
    if (p.reversed_at) return { ok: false, message: "This payment is already reversed." };
    const { error } = await db
      .from("payments")
      .update({ reversed_at: new Date().toISOString(), reversed_by: staff.id, reversal_reason: why.slice(0, 500) })
      .eq("id", paymentId)
      .is("reversed_at", null);
    if (error) throw error;
    await logActivity(db, {
      userId: staff.id,
      clientId: p.dues.contracts.client_id,
      action: "payment.reversed",
      details: { contract_id: p.dues.contract_id, amount: formatPaise(p.amount_paise), reason: why },
    });
    refresh(p.dues.contracts.client_id, p.dues.contract_id);
    return {
      ok: true,
      message: p.method === "razorpay" ? "Reversed in the portal. If money must go back, refund it in Razorpay and record the refund." : "Payment reversed.",
    };
  } catch (e) {
    return failure(e);
  }
}

const refundSchema = z.object({
  contractId: z.string().regex(UUID, "Unknown contract."),
  amount: z.string().trim().min(1, "Enter the amount."),
  refundedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date of the refund."),
  reason: z.string().trim().min(5, "Give a reason (at least 5 characters).").max(500),
  reference: z.string().trim().max(120),
});

/** Records a refund already made in Razorpay or by bank transfer. The portal never sends money. */
export async function recordRefund(input: z.input<typeof refundSchema>): Promise<ActionResult> {
  try {
    const staff = await assertStaff("admin");
    const parsed = refundSchema.safeParse(input);
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const issue of parsed.error.issues) errors[String(issue.path[0])] ??= issue.message;
      return { ok: false, errors };
    }
    const v = parsed.data;
    const amount = rupeesToPaise(v.amount);
    if (amount === null || amount <= BigInt(0)) return { ok: false, errors: { amount: "Enter an amount in rupees." } };
    if (v.refundedOn > todayIST()) return { ok: false, errors: { refundedOn: "The date cannot be in the future." } };
    const db = await createClient();
    const { data: c } = await db.from("contracts").select("id, client_id").eq("id", v.contractId).maybeSingle<{ id: string; client_id: string }>();
    if (!c) return { ok: false, message: "Unknown contract." };
    const at = new Date(`${v.refundedOn}T12:00:00+05:30`);
    const { error } = await db.from("refunds").insert({
      contract_id: c.id,
      amount_paise: amount.toString(),
      reason: v.reason,
      reference: v.reference || null,
      refunded_at: (at.getTime() > Date.now() ? new Date() : at).toISOString(),
      recorded_by: staff.id,
    });
    if (error) throw error;
    await logActivity(db, { userId: staff.id, clientId: c.client_id, action: "refund.recorded", details: { contract_id: c.id, amount: formatPaise(amount), reason: v.reason } });
    refresh(c.client_id, c.id);
    return { ok: true, message: "Refund recorded." };
  } catch (e) {
    return failure(e);
  }
}

export async function addNextMonthlyDue(contractId: string): Promise<ActionResult> {
  try {
    const staff = await assertStaff("admin");
    if (!UUID.test(contractId)) return { ok: false, message: "Unknown contract." };
    const db = await createClient();
    const { data: c } = await db.from("contracts").select("client_id").eq("id", contractId).maybeSingle<{ client_id: string }>();
    if (!c) return { ok: false, message: "Unknown contract." };
    const { error } = await db.rpc("add_next_monthly_due", { p_contract_id: contractId });
    if (error) throw error;
    await logActivity(db, { userId: staff.id, clientId: c.client_id, action: "due.added", details: { contract_id: contractId } });
    refresh(c.client_id, contractId);
    return { ok: true, message: "Next month's due added." };
  } catch (e) {
    return failure(e);
  }
}

/** Cancels a pending due on a closed contract (for example after an early exit). */
export async function cancelDue(dueId: string): Promise<ActionResult> {
  try {
    const staff = await assertStaff("admin");
    const db = await createClient();
    const due = await loadDue(db, dueId);
    if (!due?.contracts) return { ok: false, message: "Unknown due." };
    const c = due.contracts;
    if (!["completed", "ended_early"].includes(c.status)) return { ok: false, message: "Close the contract before cancelling its remaining dues." };
    const { data: open } = await db.from("payment_links").select("*").eq("due_id", due.id).eq("status", "created").maybeSingle<PaymentLinkRow>();
    if (open && (await cancelLinkEverywhere(db, open)) === "paid") {
      refresh(c.client_id, c.id);
      return { ok: false, message: "The client has just paid this due through Razorpay." };
    }
    const { error } = await db.from("dues").update({ status: "cancelled" }).eq("id", due.id).eq("status", "pending");
    if (error) throw error;
    await logActivity(db, { userId: staff.id, clientId: c.client_id, action: "due.cancelled", details: { contract_id: c.id, due: due.number } });
    refresh(c.client_id, c.id);
    return { ok: true, message: "Due cancelled." };
  } catch (e) {
    return failure(e);
  }
}

export type CreatedLink = { url: string; expiresOn: string; message: string };

/** A private page where the client sees their dues, pays, and downloads the signed agreement and receipts. */
export async function createPaymentsPageLink(contractId: string): Promise<{ ok: true; link: CreatedLink } | { ok: false; message: string }> {
  try {
    const staff = await assertStaff("admin");
    if (!UUID.test(contractId)) return { ok: false, message: "Unknown contract." };
    const db = await createClient();
    const { data: c } = await db
      .from("contracts")
      .select("id, status, client_id, clients(full_name)")
      .eq("id", contractId)
      .maybeSingle<{ id: string; status: string; client_id: string; clients: { full_name: string } | null }>();
    if (!c) return { ok: false, message: "Unknown contract." };
    if (!["accepted", "active", "completed", "ended_early"].includes(c.status)) {
      return { ok: false, message: "The payments page opens after the client accepts the agreement." };
    }
    await db
      .from("access_links")
      .update({ revoked_at: new Date().toISOString(), revoked_reason: "Replaced by a new link" })
      .eq("contract_id", contractId)
      .eq("purpose", "payments")
      .is("revoked_at", null);
    const token = generateToken();
    const expires = linkExpiry();
    const { error } = await db.from("access_links").insert({
      client_id: c.client_id,
      contract_id: c.id,
      purpose: "payments",
      token_hash: hashToken(token),
      expires_at: expires.toISOString(),
      created_by: staff.id,
    });
    if (error) throw error;
    await logActivity(db, { userId: staff.id, clientId: c.client_id, action: "link.created", details: { purpose: "payments", contract_id: c.id } });
    refresh(c.client_id, c.id);
    const url = linkUrl(token);
    const expiresOn = formatDateIST(expires);
    return { ok: true, link: { url, expiresOn, message: whatsappMessage({ clientName: c.clients?.full_name ?? "", url, purpose: "payments", expiresOn }) } };
  } catch (e) {
    return { ok: false, message: failure(e).message ?? "Something went wrong." };
  }
}

export async function cancelPaymentsPageLink(contractId: string): Promise<ActionResult> {
  try {
    const staff = await assertStaff("admin");
    if (!UUID.test(contractId)) return { ok: false, message: "Unknown contract." };
    const db = await createClient();
    const { data: c } = await db.from("contracts").select("client_id").eq("id", contractId).maybeSingle<{ client_id: string }>();
    if (!c) return { ok: false, message: "Unknown contract." };
    await db
      .from("access_links")
      .update({ revoked_at: new Date().toISOString(), revoked_reason: "Cancelled by staff" })
      .eq("contract_id", contractId)
      .eq("purpose", "payments")
      .is("revoked_at", null);
    await logActivity(db, { userId: staff.id, clientId: c.client_id, action: "link.revoked", details: { purpose: "payments", contract_id: contractId } });
    refresh(c.client_id, contractId);
    return { ok: true, message: "Link cancelled." };
  } catch (e) {
    return failure(e);
  }
}

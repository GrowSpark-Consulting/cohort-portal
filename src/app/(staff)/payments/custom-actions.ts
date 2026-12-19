"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertStaff, AuthError } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { logActivity } from "@/lib/activity";
import { formatPaise, rupeesToPaise } from "@/lib/format";
import { cancelPaymentLink, createPaymentLink, RazorpayError } from "@/lib/razorpay";
import { syncPaymentLink, type CustomLinkRow } from "@/lib/payments/record";
import { todayIST } from "@/lib/client-status";

/**
 * Custom payment links: a Razorpay link for any amount and purpose, for any
 * client, outside contracts. Only Raja (admin) creates, cancels, reverses or
 * records refunds; the database enforces the same.
 */

export type ActionResult = { ok: boolean; message?: string; errors?: Record<string, string>; url?: string };

const UUID = /^[0-9a-f-]{36}$/;
/** Razorpay's upper limit for one payment link is set on the account; this keeps typos out. */
const MAX_PAISE = BigInt(1_000_000_000); // Rs. 1 crore

function failure(e: unknown): ActionResult {
  if (e instanceof AuthError) return { ok: false, message: e.message };
  if (e instanceof RazorpayError) return { ok: false, message: e.status === 0 ? e.message : `Razorpay said: ${e.description ?? e.message}` };
  const pg = e as { code?: string; message?: string };
  if (pg?.code === "23514" || pg?.code === "42501") return { ok: false, message: pg.message };
  console.error(e);
  return { ok: false, message: "Something went wrong. Please try again." };
}

function fieldErrors(issues: z.core.$ZodIssue[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) errors[String(issue.path[0])] ??= issue.message;
  return errors;
}

const EXPIRY_DAYS = [0, 1, 3, 7, 15, 30] as const;

const createSchema = z.object({
  clientId: z.string().regex(UUID, "Unknown client."),
  purpose: z.string().trim().min(3, "Say what the payment is for.").max(200, "Keep it under 200 characters."),
  amount: z.string().trim().min(1, "Enter the amount."),
  expiresInDays: z.coerce.number().refine((n) => (EXPIRY_DAYS as readonly number[]).includes(n), "Choose when the link expires."),
});

export type CustomLinkInput = z.input<typeof createSchema>;

export async function createCustomLink(input: CustomLinkInput): Promise<ActionResult> {
  try {
    const staff = await assertStaff("admin");
    const parsed = createSchema.safeParse(input);
    if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error.issues), message: "Please check the highlighted fields." };
    const v = parsed.data;
    const amount = rupeesToPaise(v.amount);
    if (amount === null || amount < BigInt(100)) return { ok: false, errors: { amount: "Enter at least Rs. 1, like 2500 or 2500.50." } };
    if (amount > MAX_PAISE) return { ok: false, errors: { amount: "That is more than Rs. 1 crore. Check the amount." } };

    const db = await createClient();
    const { data: client } = await db
      .from("clients")
      .select("id, full_name, email, phone")
      .eq("id", v.clientId)
      .maybeSingle<{ id: string; full_name: string; email: string | null; phone: string | null }>();
    if (!client) return { ok: false, message: "Unknown client." };

    const expiresAt = v.expiresInDays ? new Date(Date.now() + v.expiresInDays * 86_400_000) : null;
    const remote = await createPaymentLink({
      amountPaise: Number(amount),
      referenceId: `c-${client.id.slice(0, 8)}-${Date.now().toString(36)}`,
      description: v.purpose,
      customer: { name: client.full_name, email: client.email, phone: client.phone },
      notes: { client_id: client.id, kind: "custom", purpose: v.purpose.slice(0, 250) },
      expireBy: expiresAt ? Math.floor(expiresAt.getTime() / 1000) : undefined,
    });
    const { error } = await db.from("custom_payment_links").insert({
      client_id: client.id,
      purpose: v.purpose,
      amount_paise: amount.toString(),
      razorpay_link_id: remote.id,
      url: remote.short_url,
      expires_at: expiresAt?.toISOString() ?? null,
      created_by: staff.id,
    });
    if (error) {
      // Never leave a payable link the portal does not know about.
      await cancelPaymentLink(remote.id).catch((e) => console.error("Could not cancel orphan Razorpay link", remote.id, e));
      throw error;
    }
    await logActivity(db, {
      userId: staff.id,
      clientId: client.id,
      action: "payment_link.custom_created",
      details: { purpose: v.purpose, amount: formatPaise(amount) },
    });
    revalidatePath(`/clients/${client.id}`);
    return { ok: true, message: "Link created. Copy it to send to the client.", url: remote.short_url };
  } catch (e) {
    return failure(e);
  }
}

async function loadCustomLink(db: Awaited<ReturnType<typeof createClient>>, linkId: string) {
  if (!UUID.test(linkId)) return null;
  const { data } = await db.from("custom_payment_links").select("*").eq("id", linkId).maybeSingle<CustomLinkRow>();
  return data;
}

/** Asks Razorpay for the link's status and records any payment that was missed. */
export async function checkCustomLink(linkId: string): Promise<ActionResult> {
  try {
    await assertStaff();
    const db = await createClient();
    const link = await loadCustomLink(db, linkId);
    if (!link) return { ok: false, message: "Unknown link." };
    const remote = await syncPaymentLink(link.razorpay_link_id);
    revalidatePath(`/clients/${link.client_id}`);
    const label: Record<string, string> = { created: "not paid yet", paid: "paid (recorded)", partially_paid: "partly paid", cancelled: "cancelled", expired: "expired" };
    return { ok: true, message: `Razorpay shows this link as ${label[remote.status] ?? remote.status}.` };
  } catch (e) {
    return failure(e);
  }
}

export async function cancelCustomLink(linkId: string): Promise<ActionResult> {
  try {
    const staff = await assertStaff("admin");
    const db = await createClient();
    const link = await loadCustomLink(db, linkId);
    if (!link) return { ok: false, message: "Unknown link." };
    if (link.status !== "created") return { ok: false, message: "This link is already closed." };
    try {
      await cancelPaymentLink(link.razorpay_link_id);
    } catch (e) {
      // Paid or closed in the meantime: bring the portal up to date instead.
      const remote = await syncPaymentLink(link.razorpay_link_id);
      revalidatePath(`/clients/${link.client_id}`);
      if (remote.status === "paid" || remote.status === "partially_paid") {
        return { ok: false, message: "The client has just paid through this link. The payment is now recorded." };
      }
      if (remote.status !== "cancelled" && remote.status !== "expired") throw e;
    }
    const { error } = await db.from("custom_payment_links").update({ status: "cancelled" }).eq("id", link.id).eq("status", "created");
    if (error) throw error;
    await logActivity(db, {
      userId: staff.id,
      clientId: link.client_id,
      action: "payment_link.custom_cancelled",
      details: { purpose: link.purpose, amount: formatPaise(link.amount_paise) },
    });
    revalidatePath(`/clients/${link.client_id}`);
    return { ok: true, message: "Link cancelled." };
  } catch (e) {
    return failure(e);
  }
}

type CustomPaymentLookup = { id: string; client_id: string; amount_paise: number; reversed_at: string | null; custom_payment_links: { purpose: string } | null };

async function loadCustomPayment(db: Awaited<ReturnType<typeof createClient>>, paymentId: string) {
  if (!UUID.test(paymentId)) return null;
  const { data } = await db
    .from("custom_payments")
    .select("id, client_id, amount_paise, reversed_at, custom_payment_links(purpose)")
    .eq("id", paymentId)
    .maybeSingle<CustomPaymentLookup>();
  return data;
}

/** Marks a wrongly recorded custom payment as reversed. It stays visible, struck through. */
export async function reverseCustomPayment(paymentId: string, reason: string): Promise<ActionResult> {
  try {
    const staff = await assertStaff("admin");
    const why = reason.trim();
    if (why.length < 5) return { ok: false, errors: { reason: "Give a reason (at least 5 characters)." } };
    const db = await createClient();
    const p = await loadCustomPayment(db, paymentId);
    if (!p) return { ok: false, message: "Unknown payment." };
    if (p.reversed_at) return { ok: false, message: "This payment is already reversed." };
    const { error } = await db
      .from("custom_payments")
      .update({ reversed_at: new Date().toISOString(), reversed_by: staff.id, reversal_reason: why.slice(0, 500) })
      .eq("id", p.id)
      .is("reversed_at", null);
    if (error) throw error;
    await logActivity(db, {
      userId: staff.id,
      clientId: p.client_id,
      action: "payment.custom_reversed",
      details: { purpose: p.custom_payment_links?.purpose ?? "", amount: formatPaise(p.amount_paise), reason: why },
    });
    revalidatePath(`/clients/${p.client_id}`);
    return { ok: true, message: "Reversed in the portal. If money must go back, refund it in Razorpay and record the refund." };
  } catch (e) {
    return failure(e);
  }
}

const refundSchema = z.object({
  paymentId: z.string().regex(UUID, "Unknown payment."),
  amount: z.string().trim().min(1, "Enter the amount."),
  refundedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date of the refund."),
  reason: z.string().trim().min(5, "Give a reason (at least 5 characters).").max(500),
  reference: z.string().trim().max(120),
});

/** Records a refund already made in Razorpay for a custom payment. The portal never sends money. */
export async function recordCustomRefund(input: z.input<typeof refundSchema>): Promise<ActionResult> {
  try {
    const staff = await assertStaff("admin");
    const parsed = refundSchema.safeParse(input);
    if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error.issues) };
    const v = parsed.data;
    const amount = rupeesToPaise(v.amount);
    if (amount === null || amount <= BigInt(0)) return { ok: false, errors: { amount: "Enter an amount in rupees." } };
    if (v.refundedOn > todayIST()) return { ok: false, errors: { refundedOn: "The date cannot be in the future." } };
    const db = await createClient();
    const p = await loadCustomPayment(db, v.paymentId);
    if (!p) return { ok: false, message: "Unknown payment." };
    const at = new Date(`${v.refundedOn}T12:00:00+05:30`);
    const { error } = await db.from("refunds").insert({
      custom_payment_id: p.id,
      amount_paise: amount.toString(),
      reason: v.reason,
      reference: v.reference || null,
      refunded_at: (at.getTime() > Date.now() ? new Date() : at).toISOString(),
      recorded_by: staff.id,
    });
    if (error) throw error;
    await logActivity(db, {
      userId: staff.id,
      clientId: p.client_id,
      action: "refund.custom_recorded",
      details: { purpose: p.custom_payment_links?.purpose ?? "", amount: formatPaise(amount), reason: v.reason },
    });
    revalidatePath(`/clients/${p.client_id}`);
    return { ok: true, message: "Refund recorded." };
  } catch (e) {
    return failure(e);
  }
}

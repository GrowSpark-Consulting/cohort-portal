import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Razorpay Payment Links over the REST API. Keys come from hosting settings:
 * RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET. Test keys
 * start with rzp_test_; live keys are switched in at launch (step 4).
 */

const API = "https://api.razorpay.com/v1";

export type RazorpayMode = "test" | "live" | "off";

export function razorpayMode(): RazorpayMode {
  const id = process.env.RAZORPAY_KEY_ID ?? "";
  if (!id || !process.env.RAZORPAY_KEY_SECRET) return "off";
  return id.startsWith("rzp_live_") ? "live" : "test";
}

export class RazorpayError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly description: string | null,
  ) {
    super(message);
  }
}

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const id = process.env.RAZORPAY_KEY_ID;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!id || !secret) throw new RazorpayError("Razorpay is not set up yet (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET).", 0, null);
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as (T & { error?: { description?: string } }) | null;
  if (!res.ok || !json) {
    const description = json?.error?.description ?? null;
    throw new RazorpayError(`Razorpay request failed (${res.status})${description ? `: ${description}` : ""}`, res.status, description);
  }
  return json;
}

export type RazorpayLink = {
  id: string;
  short_url: string;
  status: "created" | "partially_paid" | "paid" | "cancelled" | "expired";
  amount: number;
  amount_paid: number;
  payments?: Array<{ payment_id: string; amount: number; created_at: number; method: string; status: string }> | null;
};

export async function createPaymentLink(input: {
  amountPaise: number;
  referenceId: string;
  description: string;
  customer: { name: string; email: string | null; phone: string | null };
  notes: Record<string, string>;
  /** Unix seconds; Razorpay needs it at least 15 minutes ahead. */
  expireBy?: number;
}): Promise<RazorpayLink> {
  const contact = input.customer.phone?.replace(/[^\d+]/g, "") || undefined;
  return call<RazorpayLink>("POST", "/payment_links", {
    amount: input.amountPaise,
    currency: "INR",
    // One link settles one due: no part-payment.
    accept_partial: false,
    reference_id: input.referenceId.slice(0, 40),
    description: input.description.slice(0, 2048),
    customer: { name: input.customer.name, ...(input.customer.email ? { email: input.customer.email } : {}), ...(contact ? { contact } : {}) },
    // Raja sends the link himself; Razorpay sends nothing.
    notify: { sms: false, email: false },
    reminder_enable: false,
    notes: input.notes,
    ...(input.expireBy ? { expire_by: input.expireBy } : {}),
  });
}

export function fetchPaymentLink(id: string): Promise<RazorpayLink> {
  return call<RazorpayLink>("GET", `/payment_links/${encodeURIComponent(id)}`);
}

export function cancelPaymentLink(id: string): Promise<RazorpayLink> {
  return call<RazorpayLink>("POST", `/payment_links/${encodeURIComponent(id)}/cancel`);
}

/** Checks Razorpay's X-Razorpay-Signature: HMAC-SHA256 of the raw body with the webhook secret. */
export function verifyWebhookSignature(rawBody: string, signature: string | null, secret: string | undefined): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature.trim(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export type WebhookEvent = {
  event: string;
  created_at?: number;
  payload?: {
    payment_link?: { entity?: { id?: string; status?: string; notes?: Record<string, string> } };
    payment?: { entity?: { id?: string; amount?: number; created_at?: number; method?: string; status?: string } };
  };
};

/** The parts of a payment_link.paid event the portal needs, or null if it is not one. */
export function paidLinkFromEvent(e: WebhookEvent): { linkId: string; paymentId: string; amountPaise: number; paidAt: string } | null {
  if (e.event !== "payment_link.paid") return null;
  const link = e.payload?.payment_link?.entity;
  const payment = e.payload?.payment?.entity;
  if (!link?.id || !payment?.id || typeof payment.amount !== "number" || payment.amount <= 0) return null;
  const seconds = payment.created_at ?? e.created_at ?? Math.floor(Date.now() / 1000);
  return { linkId: link.id, paymentId: payment.id, amountPaise: payment.amount, paidAt: new Date(seconds * 1000).toISOString() };
}

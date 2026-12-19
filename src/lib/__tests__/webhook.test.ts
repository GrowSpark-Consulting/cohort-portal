import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, test, vi } from "vitest";
vi.mock("server-only", () => ({}));

// A tiny stand-in for the webhook_events table.
const events = new Map<string, { id: string; processed_at: string | null }>();
const recordRazorpayPayment = vi.fn(async () => ({ kind: "recorded", paymentId: "p1" }));

vi.mock("@/lib/payments/record", () => ({ recordRazorpayPayment, closeLinkLocally: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table !== "webhook_events") return { update: () => ({ eq: () => ({ eq: async () => ({}) }) }) };
      return {
        upsert: (row: { razorpay_event_id: string }) => ({
          select: async () => {
            if (events.has(row.razorpay_event_id)) return { data: [], error: null };
            const stored = { id: `e${events.size}`, processed_at: null };
            events.set(row.razorpay_event_id, stored);
            return { data: [stored], error: null };
          },
        }),
        select: () => ({ eq: (_c: string, id: string) => ({ single: async () => ({ data: events.get(id) ?? null }) }) }),
        update: (patch: { processed_at: string }) => ({
          eq: async (_c: string, id: string) => {
            for (const e of events.values()) if (e.id === id) e.processed_at = patch.processed_at;
            return {};
          },
        }),
      };
    },
  }),
}));

const { POST } = await import("../../app/api/razorpay/webhook/route");

const secret = "whsec_test";
const body = JSON.stringify({
  event: "payment_link.paid",
  payload: {
    payment_link: { entity: { id: "plink_1" } },
    payment: { entity: { id: "pay_1", amount: 500000, created_at: 1800000000 } },
  },
});
const request = (sig: string, eventId = "evt_1") =>
  new Request("http://x/api/razorpay/webhook", { method: "POST", body, headers: { "x-razorpay-signature": sig, "x-razorpay-event-id": eventId } });
const good = createHmac("sha256", secret).update(body).digest("hex");

describe("Razorpay webhook", () => {
  beforeEach(() => {
    vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", secret);
    events.clear();
    recordRazorpayPayment.mockClear();
  });

  test("rejects a bad signature without touching the database", async () => {
    const res = await POST(request("0".repeat(64)));
    expect(res.status).toBe(401);
    expect(events.size).toBe(0);
    expect(recordRazorpayPayment).not.toHaveBeenCalled();
  });

  test("records the payment once, and acknowledges a repeat without recording again", async () => {
    expect((await POST(request(good))).status).toBe(200);
    expect((await POST(request(good))).status).toBe(200);
    expect(recordRazorpayPayment).toHaveBeenCalledTimes(1);
    expect(recordRazorpayPayment).toHaveBeenCalledWith({ razorpayLinkId: "plink_1", paymentId: "pay_1", amountPaise: 500000, paidAt: new Date(1800000000 * 1000).toISOString() });
  });

  test("asks Razorpay to retry when recording fails, and processes the retry", async () => {
    recordRazorpayPayment.mockResolvedValueOnce({ kind: "failed", error: "db down" } as never);
    expect((await POST(request(good))).status).toBe(500);
    expect((await POST(request(good))).status).toBe(200);
    expect(recordRazorpayPayment).toHaveBeenCalledTimes(2);
  });
});

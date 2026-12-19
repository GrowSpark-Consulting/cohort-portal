import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Appends to the activity log. Entries cannot be changed or deleted.
 * userId is null for actions a client takes through a link.
 */
export async function logActivity(
  db: SupabaseClient,
  entry: { userId: string | null; clientId: string | null; action: string; details?: Record<string, unknown> },
): Promise<void> {
  const { error } = await db.from("activity_log").insert({
    user_id: entry.userId,
    client_id: entry.clientId,
    action: entry.action,
    details: entry.details ?? {},
  });
  if (error) console.error("activity_log insert failed", { action: entry.action, error: error.message });
}

/** Plain-language text for an activity entry. */
export function describeActivity(action: string, details: Record<string, unknown>): string {
  const d = (k: string) => (typeof details[k] === "string" || typeof details[k] === "number" ? String(details[k]) : "");
  switch (action) {
    case "client.created":
      return "Client added";
    case "client.updated":
      return "Owner details updated";
    case "business.created":
      return `Business added: ${d("name")}`;
    case "business.updated":
      return `Business updated: ${d("name")}`;
    case "document.uploaded":
      return `Document uploaded: ${d("label")}`;
    case "document.verified":
      return `Document verified: ${d("label")}`;
    case "document.unverified":
      return `Document marked unverified: ${d("label")}`;
    case "link.created":
      return `${d("purpose") === "details" ? "Details" : d("purpose") === "agreement" ? "Agreement" : "Payments page"} link created`;
    case "link.revoked":
      return "Client link cancelled";
    case "link.opened":
      return "Client opened their link";
    case "client.consented":
      return "Client agreed to the data notice";
    case "client.details_submitted":
      return "Client submitted their details";
    case "contract.created":
      return `Contract created: ${d("program")}`;
    case "contract.updated":
      return `Contract terms saved: ${d("program")}`;
    case "contract.submitted":
      return "Contract submitted for approval";
    case "contract.withdrawn":
      return "Contract withdrawn from approval";
    case "contract.deleted":
      return "Draft contract deleted";
    case "contract.approved":
      return "Contract approved";
    case "contract.returned":
      return `Contract returned: ${d("comment")}`;
    case "contract.amendment_created":
      return "Amendment created";
    case "contract.closed":
      return `Contract closed (${d("outcome") === "ended_early" ? "ended early" : "completed"}): ${d("reason")}`;
    case "otp.sent":
      return "Acceptance code emailed to client";
    case "contract.accepted":
      return "Client accepted the agreement";
    case "contract.accepted_offline":
      return `Recorded as signed on paper on ${d("signed_on")}`;
    case "payment_link.created":
      return `Razorpay link created for due ${d("due")} (${d("amount")})${details.automatic ? ", opened on acceptance" : ""}`;
    case "payment_link.cancelled":
      return `Razorpay link for due ${d("due")} cancelled${details.reason ? ` (${d("reason")})` : ""}`;
    case "payment.received":
      return `Razorpay payment received: ${d("amount")}`;
    case "payment.overpaid":
      return `Overpayment of ${d("amount")} through Razorpay: refund the difference`;
    case "payment.recorded":
      return `Payment recorded for due ${d("due")}: ${d("amount")} by ${d("method")}`;
    case "payment.reversed":
      return `Payment of ${d("amount")} reversed: ${d("reason")}`;
    case "refund.recorded":
      return `Refund recorded: ${d("amount")} (${d("reason")})`;
    case "payment_link.custom_created":
      return `Custom payment link created: ${d("purpose")} (${d("amount")})`;
    case "payment_link.custom_cancelled":
      return `Custom payment link cancelled: ${d("purpose")} (${d("amount")})`;
    case "payment.custom_received":
      return `Razorpay payment received for ${d("purpose")}: ${d("amount")}`;
    case "payment.custom_reversed":
      return `Payment for ${d("purpose")} (${d("amount")}) reversed: ${d("reason")}`;
    case "refund.custom_recorded":
      return `Refund recorded for ${d("purpose")}: ${d("amount")} (${d("reason")})`;
    case "due.added":
      return "Next month's due added";
    case "due.cancelled":
      return `Due ${d("due")} cancelled`;
    default:
      return action;
  }
}

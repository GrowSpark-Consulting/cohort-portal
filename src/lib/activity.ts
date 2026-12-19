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
  const d = (k: string) => (typeof details[k] === "string" ? (details[k] as string) : "");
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
      return `${d("purpose") === "details" ? "Details" : d("purpose") === "agreement" ? "Agreement" : "Payments"} link created`;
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
    default:
      return action;
  }
}

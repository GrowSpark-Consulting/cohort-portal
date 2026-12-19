import { CONTRACT_STATUSES, type ContractStatus } from "@/lib/records";

export type RecordStatus = ContractStatus | "new" | "details_received";

export const RECORD_STATUS_LABELS: Record<RecordStatus, string> = {
  new: "New",
  details_received: "Details received",
  ...CONTRACT_STATUSES,
};

export type Tone = "neutral" | "green" | "amber" | "red" | "blue";

export const RECORD_STATUS_TONES: Record<RecordStatus, Tone> = {
  new: "neutral",
  details_received: "blue",
  draft: "neutral",
  awaiting_approval: "amber",
  approved: "blue",
  sent: "blue",
  accepted: "green",
  active: "green",
  completed: "neutral",
  ended_early: "red",
};

/**
 * A client's status in lists: the status of their most recent contract, or,
 * before any contract, how far they are with the details page.
 */
export function recordStatus(input: {
  details_submitted_at: string | null;
  contracts: Array<{ status: ContractStatus; created_at: string }>;
}): RecordStatus {
  const latest = [...input.contracts].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (latest) return latest.status;
  return input.details_submitted_at ? "details_received" : "new";
}

/** Today's date in IST as YYYY-MM-DD, for "overdue" (due date before today). */
export function todayIST(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

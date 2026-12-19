import { createHash, randomInt } from "node:crypto";

export const OTP_LIFETIME_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
/** Wait between sends, and the most codes per link per hour. */
export const OTP_RESEND_MS = 60 * 1000;
export const OTP_MAX_PER_HOUR = 5;

export function generateOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** Bound to the link, so a code for one link is useless for another. */
export function hashOtp(accessLinkId: string, code: string): string {
  return createHash("sha256").update(`${accessLinkId}:${code}`).digest("hex");
}

export function normaliseOtp(input: string): string | null {
  const digits = input.replace(/\s/g, "");
  return /^\d{6}$/.test(digits) ? digits : null;
}

export type OtpState = { attempts: number; expires_at: string; verified_at: string | null };

export function otpUsable(row: OtpState, now: Date = new Date()): boolean {
  return row.verified_at === null && row.attempts < OTP_MAX_ATTEMPTS && new Date(row.expires_at).getTime() > now.getTime();
}

/** Whether another code may be sent now, given the codes sent for this link in the last hour. */
export function canSendOtp(sentAt: string[], now: Date = new Date()): { ok: true } | { ok: false; waitSeconds: number } {
  const t = now.getTime();
  const recent = sentAt.map((s) => new Date(s).getTime()).filter((s) => t - s < 60 * 60 * 1000).sort((a, b) => b - a);
  if (recent.length && t - recent[0] < OTP_RESEND_MS) return { ok: false, waitSeconds: Math.ceil((OTP_RESEND_MS - (t - recent[0])) / 1000) };
  if (recent.length >= OTP_MAX_PER_HOUR) {
    const oldest = recent[OTP_MAX_PER_HOUR - 1];
    return { ok: false, waitSeconds: Math.ceil((60 * 60 * 1000 - (t - oldest)) / 1000) };
  }
  return { ok: true };
}

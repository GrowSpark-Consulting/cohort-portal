import { publicEnv } from "@/lib/env";

export const LINK_LIFETIME_DAYS = 14;

export type LinkPurpose = "details" | "agreement" | "payments";

export function linkUrl(token: string): string {
  return `${publicEnv.siteUrl}/d/${token}`;
}

export function linkExpiry(from: Date = new Date()): Date {
  return new Date(from.getTime() + LINK_LIFETIME_DAYS * 24 * 60 * 60 * 1000);
}

export function isLinkUsable(
  link: { expires_at: string; revoked_at: string | null },
  now: Date = new Date(),
): boolean {
  return link.revoked_at === null && new Date(link.expires_at).getTime() > now.getTime();
}

const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0] ?? fullName;

/** Text for the "Copy WhatsApp message" button, so Raja can send the link personally. */
export function whatsappMessage(input: {
  clientName: string;
  url: string;
  purpose: LinkPurpose;
  expiresOn: string;
}): string {
  const hello = `Hi ${firstName(input.clientName)},`;
  const body: Record<LinkPurpose, string> = {
    details:
      "Please confirm your details and upload your documents for Grow Spark Consulting using this private link:",
    agreement:
      "Your Grow Spark Consulting agreement is ready. Please read it and accept it using this private link:",
    payments: "You can see your dues and pay securely using this private link:",
  };
  return [
    hello,
    "",
    body[input.purpose],
    input.url,
    "",
    `The link works until ${input.expiresOn}. Please don't share it.`,
    "",
    "Thank you,",
    "Raja, Grow Spark Consulting",
  ].join("\n");
}

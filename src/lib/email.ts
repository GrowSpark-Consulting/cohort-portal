import "server-only";

/**
 * Sends email through Resend's HTTP API (RESEND_API_KEY, EMAIL_FROM).
 * Without a key, emails are printed to the server log in development, and
 * refused in production so an OTP is never silently lost.
 */

export type Attachment = { filename: string; content: Uint8Array };
export type Email = { to: string[]; subject: string; text: string; attachments?: Attachment[] };

export async function sendEmail(email: Email): Promise<{ ok: true } | { ok: false; error: string }> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) {
    if (process.env.NODE_ENV === "production") {
      console.error("Email is not configured (RESEND_API_KEY, EMAIL_FROM).");
      return { ok: false, error: "Email is not set up yet. Please contact Grow Spark." };
    }
    console.info(`[email:dev] to=${email.to.join(", ")} subject="${email.subject}"\n${email.text}`);
    return { ok: true };
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to: email.to,
        subject: email.subject,
        text: email.text,
        attachments: email.attachments?.map((a) => ({ filename: a.filename, content: Buffer.from(a.content).toString("base64") })),
      }),
      cache: "no-store",
    });
    if (!res.ok) {
      console.error("Email send failed", res.status, await res.text().catch(() => ""));
      return { ok: false, error: "We couldn't send the email. Please try again." };
    }
    return { ok: true };
  } catch (e) {
    console.error("Email send failed", e);
    return { ok: false, error: "We couldn't send the email. Please try again." };
  }
}

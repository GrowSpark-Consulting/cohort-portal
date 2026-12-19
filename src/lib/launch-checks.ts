/**
 * What must be true before go-live. Pure, so it is unit tested; the Settings
 * page feeds it the environment and a few database facts. Values of secrets
 * are never shown, only whether they are set.
 */

export type Check = { label: string; ok: boolean; detail: string; level?: "warn" };

export type LaunchFacts = {
  env: Record<string, string | undefined>;
  publishedTemplates: string[];
  business: { legal_name: string | null; address: string | null; email: string | null };
  staffRoles: string[];
  activePrograms: number;
};

export function launchChecks(f: LaunchFacts): Check[] {
  const env = f.env;
  const set = (k: string) => Boolean(env[k]?.trim());
  const production = env.VERCEL_ENV === "production";
  const keyId = env.RAZORPAY_KEY_ID ?? "";
  const live = keyId.startsWith("rzp_live_");
  const site = env.NEXT_PUBLIC_SITE_URL ?? "";
  const siteOk = /^https:\/\//.test(site) && !/localhost|127\.0\.0\.1/.test(site);
  const admins = f.staffRoles.filter((r) => r === "admin").length;
  const approvers = f.staffRoles.filter((r) => r === "approver").length;

  return [
    { label: "Portal web address", ok: siteOk, detail: siteOk ? site : "Set NEXT_PUBLIC_SITE_URL to the https address clients will use." },
    { label: "Database keys", ok: set("NEXT_PUBLIC_SUPABASE_URL") && set("NEXT_PUBLIC_SUPABASE_ANON_KEY") && set("SUPABASE_SERVICE_ROLE_KEY"), detail: "Supabase URL, anon key and service role key." },
    { label: "Email for codes and signed copies", ok: set("RESEND_API_KEY") && set("EMAIL_FROM"), detail: set("EMAIL_FROM") ? `Sends from ${env.EMAIL_FROM}` : "Set RESEND_API_KEY and EMAIL_FROM." },
    {
      label: "Razorpay keys",
      ok: Boolean(keyId) && set("RAZORPAY_KEY_SECRET") && (production ? live : !live),
      detail: !keyId
        ? "Not set."
        : production
          ? live
            ? "Live keys in production."
            : "Test keys in production: switch to live keys at launch."
          : live
            ? "Live keys outside production: use test keys here."
            : "Test keys (correct outside production).",
    },
    { label: "Razorpay webhook secret", ok: set("RAZORPAY_WEBHOOK_SECRET"), detail: set("RAZORPAY_WEBHOOK_SECRET") ? "Set." : "Add the webhook in Razorpay and set RAZORPAY_WEBHOOK_SECRET." },
    {
      label: "Published agreement templates",
      ok: ["cohort", "consulting"].every((t) => f.publishedTemplates.includes(t)),
      detail: `Published: ${f.publishedTemplates.length ? [...new Set(f.publishedTemplates)].join(", ") : "none"}. Both cohort and consulting are needed, after the lawyer's review.`,
    },
    {
      label: "Business details",
      ok: Boolean(f.business.legal_name && f.business.address && f.business.email),
      detail: "Legal name, address and email appear in agreements and receipts.",
    },
    { label: "Staff accounts", ok: admins === 1 && approvers === 1, detail: `${admins} admin, ${approvers} approver (expected 1 and 1).` },
    { label: "Programs", ok: f.activePrograms > 0, detail: `${f.activePrograms} active.` },
  ];
}

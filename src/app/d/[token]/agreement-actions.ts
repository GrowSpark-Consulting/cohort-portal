"use server";

import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveClientLink } from "@/lib/client-link";
import { contractForLink, maskEmail } from "@/lib/contracts/client-agreement";
import { contractReference, currentTermsHash, renderContract, templateLabel, validApproval } from "@/lib/contracts/load";
import { pdfFilename } from "@/lib/contracts/pdf-file";
import { acceptanceStatements } from "@/lib/contracts/statements";
import { renderAgreementPdf } from "@/lib/agreement/pdf";
import { todayIST } from "@/lib/client-status";
import { formatDateTimeIST } from "@/lib/format";
import { canSendOtp, generateOtp, hashOtp, normaliseOtp, OTP_LIFETIME_MS, OTP_MAX_ATTEMPTS, otpUsable, type OtpState } from "@/lib/otp";
import { sendEmail } from "@/lib/email";
import { logActivity } from "@/lib/activity";
import { FILES_BUCKET } from "@/lib/storage";
import { razorpayMode } from "@/lib/razorpay";
import { openFirstPaymentLink } from "@/lib/payments/record";

const EXPIRED = "This link has expired or been cancelled. Please ask Grow Spark for a new link.";
const CHANGED = "This agreement is being updated by Grow Spark. Please wait for a new link.";

export type CodeResult = { ok: boolean; message: string };

/** Emails a 6-digit code to the client's email on file. */
export async function sendAcceptanceCode(token: string): Promise<CodeResult> {
  const resolved = await resolveClientLink(token, "agreement");
  if (!resolved) return { ok: false, message: EXPIRED };
  const b = await contractForLink(resolved);
  if (!b || b.contract.status !== "sent" || !validApproval(b)) return { ok: false, message: CHANGED };
  const email = b.client.email;
  if (!email) return { ok: false, message: "We don't have your email address. Please ask Grow Spark to add it." };

  const db = createAdminClient();
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { data: recent } = await db
    .from("otp_codes")
    .select("created_at")
    .eq("access_link_id", resolved.link.id)
    .gte("created_at", since)
    .returns<Array<{ created_at: string }>>();
  const allowed = canSendOtp((recent ?? []).map((r) => r.created_at));
  if (!allowed.ok) {
    const wait = allowed.waitSeconds > 90 ? `${Math.ceil(allowed.waitSeconds / 60)} minutes` : `${allowed.waitSeconds} seconds`;
    return { ok: false, message: `Please wait ${wait} before asking for another code.` };
  }

  const code = generateOtp();
  const { error } = await db.from("otp_codes").insert({
    access_link_id: resolved.link.id,
    code_hash: hashOtp(resolved.link.id, code),
    expires_at: new Date(Date.now() + OTP_LIFETIME_MS).toISOString(),
  });
  if (error) {
    console.error(error);
    return { ok: false, message: "We couldn't create a code. Please try again." };
  }

  const sent = await sendEmail({
    to: [email],
    subject: `${code} is your Grow Spark agreement code`,
    text: [
      `Hi ${b.client.full_name.split(/\s+/)[0]},`,
      "",
      `Your code to accept the Grow Spark Consulting agreement is: ${code}`,
      "",
      "It works for 10 minutes. If you did not ask for it, please ignore this email and tell Grow Spark.",
    ].join("\n"),
  });
  if (!sent.ok) return { ok: false, message: sent.error };
  await logActivity(db, { userId: null, clientId: b.client.id, action: "otp.sent", details: { contract_id: b.contract.id } });
  return { ok: true, message: `We sent a 6-digit code to ${maskEmail(email)}. It works for 10 minutes.` };
}

export type AcceptInput = { statements: string[]; typedName: string; code: string };
export type AcceptResult = { ok: boolean; message?: string; errors?: Record<string, string> };

function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function acceptAgreement(token: string, input: AcceptInput): Promise<AcceptResult> {
  const resolved = await resolveClientLink(token, "agreement");
  if (!resolved) return { ok: false, message: EXPIRED };
  const b = await contractForLink(resolved);
  if (!b || b.contract.status !== "sent") return { ok: false, message: CHANGED };
  const approval = validApproval(b);
  if (!approval) return { ok: false, message: CHANGED };

  // Every statement shown must be ticked, and only those.
  const statements = acceptanceStatements(b.contract.money_back);
  const ticked = new Set(input.statements);
  const errors: Record<string, string> = {};
  if (statements.some((s) => !ticked.has(s.key))) errors.statements = "Please tick every box to accept.";
  const typedName = input.typedName.replace(/\s+/g, " ").trim();
  if (typedName.length < 3 || typedName.length > 120) errors.typedName = "Please type your full name.";
  const code = normaliseOtp(input.code);
  if (!code) errors.code = "Enter the 6-digit code from your email.";
  if (Object.keys(errors).length || !code) return { ok: false, errors, message: "Please check the highlighted items." };

  const db = createAdminClient();

  // Check the code: latest unused code for this link only.
  const { data: otp } = await db
    .from("otp_codes")
    .select("id, code_hash, attempts, expires_at, verified_at")
    .eq("access_link_id", resolved.link.id)
    .is("verified_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<OtpState & { id: string; code_hash: string }>();
  if (!otp || !otpUsable(otp)) {
    return { ok: false, errors: { code: "This code has expired or been used up. Please ask for a new code." } };
  }
  // Count the attempt before comparing, so parallel guesses cannot exceed the limit.
  const { data: counted } = await db
    .from("otp_codes")
    .update({ attempts: otp.attempts + 1 })
    .eq("id", otp.id)
    .eq("attempts", otp.attempts)
    .select("id")
    .maybeSingle();
  if (!counted) return { ok: false, errors: { code: "Please try the code again." } };
  if (!sameHash(otp.code_hash, hashOtp(resolved.link.id, code))) {
    const left = OTP_MAX_ATTEMPTS - (otp.attempts + 1);
    return {
      ok: false,
      errors: { code: left > 0 ? `That code is not right. ${left} ${left === 1 ? "try" : "tries"} left.` : "That code is not right. Please ask for a new code." },
    };
  }
  const verifiedAt = new Date().toISOString();
  await db.from("otp_codes").update({ verified_at: verifiedAt }).eq("id", otp.id);

  // Build the signed PDF from exactly the approved terms.
  const acceptedAt = new Date().toISOString();
  const rendered = renderContract(b, todayIST());
  if (rendered.problems.length) {
    console.error("Agreement has problems at acceptance", b.contract.id, rendered.problems);
    return { ok: false, message: CHANGED };
  }
  const hdrs = await headers();
  const forwarded = hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ?? hdrs.get("x-real-ip") ?? null;
  const ip = forwarded && isIP(forwarded) ? forwarded : null;
  const userAgent = hdrs.get("user-agent")?.slice(0, 500) ?? null;
  const { data: approver } = await db.from("users").select("name").eq("id", approval.user_id).single<{ name: string }>();
  const termsHash = currentTermsHash(b);
  const shown = statements.map((s) => s.text);

  const pdf = await renderAgreementPdf({
    title: `${b.contract.program} agreement - ${b.client.full_name}`,
    reference: contractReference(b.contract.id),
    blocks: rendered.blocks,
    dueLines: rendered.dueLines,
    duesTotal: rendered.duesTotal,
    acceptance: {
      typedName,
      signerRole: b.business.signer_role,
      statements: shown,
      otpVerifiedAt: formatDateTimeIST(verifiedAt),
      acceptedAt: formatDateTimeIST(acceptedAt),
      ip,
      userAgent,
      templateLabel: templateLabel(b.template),
      approvedBy: approver?.name ?? "Approver",
      approvedAt: formatDateTimeIST(approval.decided_at),
      termsHash,
    },
  });
  const sha256 = createHash("sha256").update(pdf).digest("hex");
  const path = `contracts/${b.contract.id}/agreement-${Date.now()}.pdf`;
  const upload = await db.storage.from(FILES_BUCKET).upload(path, pdf, { contentType: "application/pdf", upsert: false });
  if (upload.error) {
    console.error(upload.error);
    return { ok: false, message: "We couldn't save the signed agreement. Please try again." };
  }

  const { error: recordError } = await db.rpc("record_acceptance", {
    p_contract_id: b.contract.id,
    p_access_link_id: resolved.link.id,
    p_terms_hash: termsHash,
    p_typed_name: typedName,
    p_signer_role: b.business.signer_role,
    p_statements: statements,
    p_pdf_path: path,
    p_pdf_sha256: sha256,
    p_otp_verified_at: verifiedAt,
    p_ip: ip,
    p_user_agent: userAgent,
    p_accepted_at: acceptedAt,
  });
  if (recordError) {
    console.error(recordError);
    await db.storage.from(FILES_BUCKET).remove([path]);
    return { ok: false, message: CHANGED };
  }

  await logActivity(db, {
    userId: null,
    clientId: b.client.id,
    action: "contract.accepted",
    details: { contract_id: b.contract.id, pdf_sha256: sha256 },
  });

  // Payment opens immediately after acceptance.
  if (razorpayMode() !== "off") await openFirstPaymentLink(b.contract.id);

  // Email the locked PDF to the client and to both staff accounts.
  const { data: staff } = await db.from("users").select("email").returns<Array<{ email: string }>>();
  const to = [b.client.email, ...(staff ?? []).map((s) => s.email)].filter((e): e is string => !!e);
  const mailed = await sendEmail({
    to: [...new Set(to)],
    subject: `Signed agreement ${contractReference(b.contract.id)} - ${b.client.full_name}`,
    text: [
      `The Grow Spark Consulting agreement for ${b.business.name} was accepted by ${typedName} on ${formatDateTimeIST(acceptedAt)}.`,
      "",
      "The signed PDF is attached. Please keep it for your records.",
      `SHA-256 of the PDF: ${sha256}`,
    ].join("\n"),
    attachments: [{ filename: pdfFilename(b, true), content: pdf }],
  });
  if (!mailed.ok) console.error("Signed agreement email failed", b.contract.id);

  revalidatePath(`/d/${token}`);
  return { ok: true };
}

"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertStaff, AuthError } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { logActivity } from "@/lib/activity";
import { rupeesToPaise, formatDateIST } from "@/lib/format";
import { checkDues, type PlanType } from "@/lib/contracts/dues";
import { finalAmountPaise } from "@/lib/agreement/context";
import { currentTermsHash, loadContract, renderContract, validApproval } from "@/lib/contracts/load";
import { generateToken, hashToken } from "@/lib/tokens";
import { linkExpiry, linkUrl, whatsappMessage } from "@/lib/links";
import { todayIST } from "@/lib/client-status";
import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { FILES_BUCKET } from "@/lib/storage";

type Result = { ok: true; message?: string; contractId?: string } | { ok: false; message: string; errors?: Record<string, string> };

const UUID = /^[0-9a-f-]{36}$/;
const LOCKED = ["accepted", "active", "completed", "ended_early"];

function failure(e: unknown): { ok: false; message: string } {
  if (e instanceof AuthError) return { ok: false, message: e.message };
  console.error(e);
  return { ok: false, message: "Something went wrong. Please try again." };
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.");

const contractInput = z.object({
  clientId: z.string().regex(UUID),
  contractId: z.string().regex(UUID).nullable(),
  businessId: z.string().regex(UUID, "Choose the business."),
  programId: z.string().regex(UUID, "Choose a program."),
  templateId: z.string().refine((t) => t === "" || UUID.test(t), "Choose an agreement template."),
  acceptedOffline: z.boolean(),
  startDate: date,
  endDate: date.nullable(),
  planType: z.enum(["full", "instalments", "monthly", "custom"]),
  totalFee: z.string(),
  monthlyFee: z.string(),
  taxRate: z.string(),
  moneyBack: z.boolean(),
  scope: z.string().trim().max(5000),
  dues: z.array(z.object({ amount: z.string(), dueDate: z.string() })).max(60),
});
export type ContractInput = z.infer<typeof contractInput>;

/** Saves a contract's terms and dues. Changing approved terms sends it back to Draft (enforced in the database). */
export async function saveContract(raw: ContractInput): Promise<Result> {
  try {
    const staff = await assertStaff("admin");
    const parsed = contractInput.safeParse(raw);
    if (!parsed.success) {
      const errors: Record<string, string> = {};
      for (const i of parsed.error.issues) errors[String(i.path[0])] ??= i.message;
      return { ok: false, message: "Please check the highlighted fields.", errors };
    }
    const v = parsed.data;
    const errors: Record<string, string> = {};
    if (v.endDate && v.endDate < v.startDate) errors.endDate = "The end date is before the start date.";

    const db = await createClient();
    const [{ data: business }, { data: program }, { data: template }] = await Promise.all([
      db.from("businesses").select("id").eq("id", v.businessId).eq("client_id", v.clientId).maybeSingle(),
      db.from("programs").select("id, name").eq("id", v.programId).maybeSingle(),
      v.templateId ? db.from("templates").select("id, published_at").eq("id", v.templateId).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    if (!business) errors.businessId = "Choose the business.";
    if (!program) errors.programId = "Choose a program.";
    // A client who signed on paper may have no portal template; everyone else needs one.
    if (v.templateId ? !template?.published_at : !v.acceptedOffline) errors.templateId = "Choose a published template version.";

    const openEnded = v.planType === "monthly" && v.endDate === null;
    if (v.planType !== "monthly" && !v.endDate) errors.endDate = "Choose an end date.";
    const monthlyFee = v.planType === "monthly" ? rupeesToPaise(v.monthlyFee) : null;
    if (v.planType === "monthly" && (!monthlyFee || monthlyFee <= 0n)) errors.monthlyFee = "Enter the monthly fee.";

    const dues = v.dues.map((d, i) => ({ number: i + 1, amountPaise: Number(rupeesToPaise(d.amount) ?? -1n), dueDate: d.dueDate }));
    let totalFee: bigint | null;
    if (openEnded) totalFee = null;
    else if (v.planType === "monthly") totalFee = BigInt(dues.reduce((s, d) => s + Math.max(0, d.amountPaise), 0));
    else totalFee = rupeesToPaise(v.totalFee);
    if (!openEnded && v.planType !== "monthly" && (!totalFee || totalFee <= 0n)) errors.totalFee = "Enter the total fee.";

    const taxRate = v.taxRate.trim() === "" ? null : Number(v.taxRate);
    if (taxRate !== null && (!Number.isFinite(taxRate) || taxRate <= 0 || taxRate > 100)) errors.taxRate = "Enter a tax rate between 0 and 100, or leave it blank.";
    if (v.moneyBack && openEnded) errors.moneyBack = "Money-back must stay off for open-ended monthly plans.";

    // Tax on monthly plans waits for the CA's GST confirmation; for now monthly dues are the fee.
    if (v.planType === "monthly" && taxRate !== null) errors.taxRate = "Tax is not supported on monthly plans yet. Leave it blank.";
    const final = totalFee === null ? null : finalAmountPaise({ totalFeePaise: Number(totalFee), taxRate });
    const duesProblems = checkDues({ plan: v.planType as PlanType, dues, finalAmountPaise: final, startDate: v.startDate });
    if (duesProblems.length) errors.dues = duesProblems.join(" ");
    if (Object.keys(errors).length) return { ok: false, message: "Please check the highlighted fields.", errors };

    const row = {
      client_id: v.clientId,
      business_id: v.businessId,
      template_id: v.templateId || null,
      accepted_offline: v.acceptedOffline,
      program_id: v.programId,
      program: program!.name as string,
      start_date: v.startDate,
      end_date: v.endDate,
      plan_type: v.planType,
      total_fee_paise: totalFee === null ? null : Number(totalFee),
      monthly_fee_paise: monthlyFee === null ? null : Number(monthlyFee),
      tax_rate: taxRate,
      money_back: v.moneyBack,
      scope: v.scope || null,
    };

    let contractId = v.contractId;
    if (contractId) {
      const { data: existing } = await db.from("contracts").select("status, client_id").eq("id", contractId).maybeSingle();
      if (!existing || existing.client_id !== v.clientId) return { ok: false, message: "Unknown contract." };
      if (LOCKED.includes(existing.status)) return { ok: false, message: "An accepted contract cannot be edited. Create an amendment." };
      const { error } = await db.from("contracts").update(row).eq("id", contractId);
      if (error) throw error;
    } else {
      const { data, error } = await db.from("contracts").insert({ ...row, created_by: staff.id }).select("id").single();
      if (error || !data) throw error ?? new Error("insert failed");
      contractId = data.id as string;
    }

    // Replace the dues only if they changed, so saving unchanged terms keeps an approval.
    const { data: current } = await db.from("dues").select("number, amount_paise, due_date").eq("contract_id", contractId).order("number");
    const same =
      (current ?? []).length === dues.length &&
      (current ?? []).every((d, i) => d.number === dues[i].number && Number(d.amount_paise) === dues[i].amountPaise && d.due_date === dues[i].dueDate);
    if (!same) {
      const { error: delError } = await db.from("dues").delete().eq("contract_id", contractId);
      if (delError) throw delError;
      const { error: insError } = await db
        .from("dues")
        .insert(dues.map((d) => ({ contract_id: contractId, number: d.number, amount_paise: d.amountPaise, due_date: d.dueDate })));
      if (insError) throw insError;
    }

    await logActivity(db, { userId: staff.id, clientId: v.clientId, action: v.contractId ? "contract.updated" : "contract.created", details: { contract_id: contractId, program: row.program } });
    revalidatePath(`/contracts/${contractId}`);
    revalidatePath(`/clients/${v.clientId}`);
    return { ok: true, contractId, message: "Saved." };
  } catch (e) {
    return failure(e);
  }
}

export async function submitForApproval(contractId: string): Promise<Result> {
  try {
    const staff = await assertStaff("admin");
    const db = await createClient();
    const b = await loadContract(db, contractId);
    if (!b) return { ok: false, message: "Unknown contract." };
    if (b.contract.status !== "draft") return { ok: false, message: "Only a draft can be submitted." };
    const { problems } = renderContract(b, todayIST());
    if (!b.contract.accepted_offline) {
      // Paper-signed contracts were signed outside the portal, so these checks do not apply.
      if (!b.business.signer_authority_confirmed_at) problems.push("The client has not yet confirmed they can sign for the business (details link).");
      if (!b.client.email) problems.push("The client has no email address for the OTP.");
    }
    if (problems.length) return { ok: false, message: problems.join(" ") };
    const { error } = await db.from("contracts").update({ status: "awaiting_approval", submitted_at: new Date().toISOString() }).eq("id", contractId);
    if (error) throw error;
    await logActivity(db, { userId: staff.id, clientId: b.client.id, action: "contract.submitted", details: { contract_id: contractId } });
    revalidatePath(`/contracts/${contractId}`);
    revalidatePath("/approvals");
    return { ok: true, message: "Sent to Pragadheesh for approval." };
  } catch (e) {
    return failure(e);
  }
}

export async function withdrawSubmission(contractId: string): Promise<Result> {
  try {
    const staff = await assertStaff("admin");
    const db = await createClient();
    const { data, error } = await db.from("contracts").update({ status: "draft" }).eq("id", contractId).eq("status", "awaiting_approval").select("client_id").maybeSingle();
    if (error) throw error;
    if (!data) return { ok: false, message: "This contract is not waiting for approval." };
    await logActivity(db, { userId: staff.id, clientId: data.client_id, action: "contract.withdrawn", details: { contract_id: contractId } });
    revalidatePath(`/contracts/${contractId}`);
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

export async function deleteDraft(contractId: string): Promise<Result> {
  try {
    const staff = await assertStaff("admin");
    const db = await createClient();
    const { data: c } = await db.from("contracts").select("client_id, status").eq("id", contractId).maybeSingle();
    if (!c || c.status !== "draft") return { ok: false, message: "Only a draft can be deleted." };
    const { count } = await db.from("approvals").select("id", { count: "exact", head: true }).eq("contract_id", contractId);
    if (count) return { ok: false, message: "This contract has an approval history, so it is kept." };
    await db.from("dues").delete().eq("contract_id", contractId);
    const { error } = await db.from("contracts").delete().eq("id", contractId);
    if (error) throw error;
    await logActivity(db, { userId: staff.id, clientId: c.client_id, action: "contract.deleted", details: { contract_id: contractId } });
    revalidatePath(`/clients/${c.client_id}`);
    return { ok: true, contractId: c.client_id };
  } catch (e) {
    return failure(e);
  }
}

/** Pragadheesh approves, or returns to Draft with a comment. shownHash is the fingerprint of the terms on his screen. */
export async function decide(contractId: string, decision: "approved" | "returned", comment: string, shownHash: string): Promise<Result> {
  try {
    const staff = await assertStaff("approver");
    const db = await createClient();
    const b = await loadContract(db, contractId);
    if (!b) return { ok: false, message: "Unknown contract." };
    if (b.contract.status !== "awaiting_approval") return { ok: false, message: "This contract is no longer waiting for approval." };
    const hash = currentTermsHash(b);
    if (hash !== shownHash) return { ok: false, message: "The terms changed while you were reading. Reload the page and check them again." };
    if (decision === "returned" && comment.trim().length < 3) return { ok: false, message: "Add a comment saying what to change." };
    if (decision === "approved") {
      const { problems } = renderContract(b, todayIST());
      if (problems.length) return { ok: false, message: problems.join(" ") };
    }
    const { error } = await db.from("approvals").insert({
      contract_id: contractId,
      user_id: staff.id,
      decision,
      comment: comment.trim() || null,
      terms_hash: hash,
    });
    if (error) throw error;
    await logActivity(db, { userId: staff.id, clientId: b.client.id, action: decision === "approved" ? "contract.approved" : "contract.returned", details: { contract_id: contractId, comment: comment.trim() } });
    revalidatePath(`/contracts/${contractId}`);
    revalidatePath("/approvals");
    return { ok: true, message: decision === "approved" ? "Approved. Raja can now send it to the client." : "Returned to Raja." };
  } catch (e) {
    return failure(e);
  }
}

export type SentLink = { url: string; message: string; expiresOn: string };

/** Sends (or resends) the agreement link. Earlier agreement links stop working. */
export async function sendAgreement(contractId: string): Promise<{ ok: true; link: SentLink } | { ok: false; message: string }> {
  try {
    const staff = await assertStaff("admin");
    const db = await createClient();
    const b = await loadContract(db, contractId);
    if (!b) return { ok: false, message: "Unknown contract." };
    if (b.contract.accepted_offline) return { ok: false, message: "This client signed on paper. Record the offline acceptance instead." };
    if (b.contract.status !== "approved" && b.contract.status !== "sent") return { ok: false, message: "Only an approved contract can be sent." };
    if (!validApproval(b)) return { ok: false, message: "The terms no longer match the approval. Submit it for approval again." };

    await db
      .from("access_links")
      .update({ revoked_at: new Date().toISOString(), revoked_reason: "Replaced by a new link" })
      .eq("contract_id", contractId)
      .eq("purpose", "agreement")
      .is("revoked_at", null);
    const token = generateToken();
    const expires = linkExpiry();
    const { error } = await db.from("access_links").insert({
      client_id: b.client.id,
      contract_id: contractId,
      purpose: "agreement",
      token_hash: hashToken(token),
      expires_at: expires.toISOString(),
      created_by: staff.id,
    });
    if (error) throw error;
    if (b.contract.status === "approved") {
      const { error: statusError } = await db.from("contracts").update({ status: "sent" }).eq("id", contractId);
      if (statusError) throw statusError;
    }
    await logActivity(db, { userId: staff.id, clientId: b.client.id, action: "link.created", details: { purpose: "agreement", contract_id: contractId } });
    revalidatePath(`/contracts/${contractId}`);
    const url = linkUrl(token);
    const expiresOn = formatDateIST(expires);
    return { ok: true, link: { url, expiresOn, message: whatsappMessage({ clientName: b.client.full_name, url, purpose: "agreement", expiresOn }) } };
  } catch (e) {
    return failure(e);
  }
}

export async function cancelAgreementLink(contractId: string): Promise<Result> {
  try {
    const staff = await assertStaff("admin");
    const db = await createClient();
    const { data: c } = await db.from("contracts").select("client_id").eq("id", contractId).maybeSingle();
    if (!c) return { ok: false, message: "Unknown contract." };
    await db
      .from("access_links")
      .update({ revoked_at: new Date().toISOString(), revoked_reason: "Cancelled by staff" })
      .eq("contract_id", contractId)
      .eq("purpose", "agreement")
      .is("revoked_at", null);
    await logActivity(db, { userId: staff.id, clientId: c.client_id, action: "link.revoked", details: { contract_id: contractId } });
    revalidatePath(`/contracts/${contractId}`);
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

/** An accepted contract is never edited: this copies its terms into a new draft that goes through approval and acceptance again. */
export async function createAmendment(contractId: string): Promise<Result> {
  try {
    const staff = await assertStaff("admin");
    const db = await createClient();
    const b = await loadContract(db, contractId);
    if (!b) return { ok: false, message: "Unknown contract." };
    if (!LOCKED.includes(b.contract.status)) return { ok: false, message: "Only an accepted contract needs an amendment; edit this one directly." };
    const c = b.contract;
    const { data, error } = await db
      .from("contracts")
      .insert({
        client_id: c.client_id,
        business_id: c.business_id,
        template_id: c.template_id,
        parent_contract_id: c.id,
        program_id: c.program_id,
        program: c.program,
        start_date: c.start_date,
        end_date: c.end_date,
        plan_type: c.plan_type,
        total_fee_paise: c.total_fee_paise,
        monthly_fee_paise: c.monthly_fee_paise,
        tax_rate: c.tax_rate,
        money_back: c.money_back,
        scope: c.scope,
        created_by: staff.id,
      })
      .select("id")
      .single();
    if (error || !data) throw error ?? new Error("insert failed");
    const unpaid = b.dues.filter((d) => d.status === "pending");
    if (unpaid.length) {
      await db.from("dues").insert(unpaid.map((d, i) => ({ contract_id: data.id, number: i + 1, amount_paise: d.amount_paise, due_date: d.due_date })));
    }
    await logActivity(db, { userId: staff.id, clientId: c.client_id, action: "contract.amendment_created", details: { contract_id: data.id, parent_contract_id: c.id } });
    revalidatePath(`/clients/${c.client_id}`);
    return { ok: true, contractId: data.id as string };
  } catch (e) {
    return failure(e);
  }
}

export async function closeContract(contractId: string, outcome: "completed" | "ended_early", closedOn: string, reason: string): Promise<Result> {
  try {
    const staff = await assertStaff("admin");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(closedOn)) return { ok: false, message: "Choose the closing date." };
    if (reason.trim().length < 3) return { ok: false, message: "Add a reason." };
    const db = await createClient();
    const { data, error } = await db
      .from("contracts")
      .update({ status: outcome, closed_on: closedOn, close_reason: reason.trim() })
      .eq("id", contractId)
      .in("status", ["accepted", "active"])
      .select("client_id")
      .maybeSingle();
    if (error) throw error;
    if (!data) return { ok: false, message: "Only an accepted or active contract can be closed." };
    await logActivity(db, { userId: staff.id, clientId: data.client_id, action: "contract.closed", details: { contract_id: contractId, outcome, reason: reason.trim() } });
    revalidatePath(`/contracts/${contractId}`);
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

/**
 * For clients who signed on paper: records the acceptance against the uploaded
 * signed PDF once Pragadheesh has approved the terms. The database function
 * checks the approval, the document and the date.
 */
export async function recordOfflineAcceptance(
  contractId: string,
  input: { documentId: string; signerName: string; signedOn: string },
): Promise<Result> {
  try {
    const staff = await assertStaff("admin");
    if (!UUID.test(contractId) || !UUID.test(input.documentId)) return { ok: false, message: "Unknown contract or document." };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.signedOn) || input.signedOn > todayIST()) return { ok: false, message: "Enter the date it was signed (not in the future)." };
    const db = await createClient();
    const b = await loadContract(db, contractId);
    if (!b) return { ok: false, message: "Unknown contract." };
    if (!b.contract.accepted_offline) return { ok: false, message: "This contract is not marked as signed on paper." };
    if (b.contract.status !== "approved" || !validApproval(b)) return { ok: false, message: "Pragadheesh must approve the current terms first." };

    const { data: doc } = await db
      .from("documents")
      .select("id, file_path, mime_type, client_id, type")
      .eq("id", input.documentId)
      .maybeSingle<{ id: string; file_path: string; mime_type: string; client_id: string; type: string }>();
    if (!doc || doc.client_id !== b.client.id || doc.type !== "signed_agreement" || doc.mime_type !== "application/pdf") {
      return { ok: false, message: "Choose this client's signed agreement, uploaded as a PDF." };
    }
    // Fingerprint the stored file exactly as kept.
    const { data: file, error: dlError } = await createAdminClient().storage.from(FILES_BUCKET).download(doc.file_path);
    if (dlError || !file) return { ok: false, message: "Could not read the signed agreement file. Please try again." };
    const sha256 = createHash("sha256").update(Buffer.from(await file.arrayBuffer())).digest("hex");

    const { error } = await db.rpc("record_offline_acceptance", {
      p_contract_id: contractId,
      p_document_id: doc.id,
      p_signer_name: input.signerName.trim(),
      p_pdf_sha256: sha256,
      p_terms_hash: currentTermsHash(b),
      p_accepted_on: input.signedOn,
    });
    if (error) {
      if (error.code === "23514" || error.code === "42501") return { ok: false, message: error.message };
      throw error;
    }
    await logActivity(db, { userId: staff.id, clientId: b.client.id, action: "contract.accepted_offline", details: { contract_id: contractId, signed_on: input.signedOn } });
    revalidatePath(`/contracts/${contractId}`);
    revalidatePath(`/clients/${b.client.id}`);
    return { ok: true, message: "Recorded as accepted offline. Enter any past payments on the Payments tab." };
  } catch (e) {
    return failure(e);
  }
}

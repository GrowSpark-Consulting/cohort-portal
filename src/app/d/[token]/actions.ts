"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { primaryBusiness, resolveClientLink } from "@/lib/client-link";
import { logActivity } from "@/lib/activity";
import { clientDetailsSchema, fieldErrors, formString } from "@/lib/validation";
import { CLIENT_UPLOAD_TYPES, DOCUMENT_TYPES, type DocumentType } from "@/lib/records";
import { completeUpload, startUpload, type UploadTarget } from "@/lib/uploads";

// Every action re-checks the token: a link can expire or be cancelled while the page is open.
const EXPIRED = "This link has expired or been cancelled. Please ask Grow Spark for a new link.";

export type ClientFormState = { ok?: boolean; message?: string; errors?: Record<string, string> };

export async function acceptDataNotice(token: string): Promise<{ ok: boolean; message?: string }> {
  const resolved = await resolveClientLink(token, "details");
  if (!resolved) return { ok: false, message: EXPIRED };
  if (!resolved.client.data_consent_at) {
    const db = createAdminClient();
    await db.from("clients").update({ data_consent_at: new Date().toISOString() }).eq("id", resolved.client.id);
    await logActivity(db, { userId: null, clientId: resolved.client.id, action: "client.consented", details: { access_link_id: resolved.link.id } });
  }
  revalidatePath(`/d/${token}`);
  return { ok: true };
}

export async function submitDetails(token: string, _prev: ClientFormState, form: FormData): Promise<ClientFormState> {
  const resolved = await resolveClientLink(token, "details");
  if (!resolved) return { message: EXPIRED };
  if (!resolved.client.data_consent_at) return { message: "Please agree to the data notice first." };

  const parsed = clientDetailsSchema.safeParse({
    owner: {
      full_name: formString(form, "owner.full_name"),
      phone: formString(form, "owner.phone"),
      whatsapp: formString(form, "owner.whatsapp"),
      email: formString(form, "owner.email"),
      address: formString(form, "owner.address"),
    },
    business: {
      name: formString(form, "business.name"),
      type: formString(form, "business.type"),
      type_other: formString(form, "business.type_other"),
      industry: formString(form, "business.industry"),
      address: formString(form, "business.address"),
      gstin: formString(form, "business.gstin"),
      website: formString(form, "business.website"),
      signer_role: formString(form, "business.signer_role"),
      signer_confirms: form.get("business.signer_confirms") === "on",
    },
  });
  if (!parsed.success) return { errors: fieldErrors(parsed.error), message: "Please check the highlighted fields." };

  const db = createAdminClient();
  const clientId = resolved.client.id;
  const now = new Date().toISOString();
  const { owner, business } = parsed.data;
  // signer_confirms is required by the schema; what is stored is the time they confirmed.
  const businessFields = { ...business, signer_confirms: undefined };

  const { error: ownerError } = await db
    .from("clients")
    .update({ ...owner, details_submitted_at: now })
    .eq("id", clientId);
  if (ownerError) {
    console.error(ownerError);
    return { message: "We couldn't save your details. Please try again." };
  }

  const existing = await primaryBusiness(clientId);
  const businessRow = { ...businessFields, signer_authority_confirmed_at: now };
  const { error: businessError } = existing
    ? await db.from("businesses").update(businessRow).eq("id", existing.id)
    : await db.from("businesses").insert({ ...businessRow, client_id: clientId });
  if (businessError) {
    console.error(businessError);
    return { message: "We couldn't save your business details. Please try again." };
  }

  await logActivity(db, { userId: null, clientId, action: "client.details_submitted", details: { access_link_id: resolved.link.id } });
  revalidatePath(`/d/${token}`);
  return { ok: true, message: "Thank you. Your details have been sent to Grow Spark." };
}

function isClientUploadType(v: string): v is (typeof CLIENT_UPLOAD_TYPES)[number] {
  return (CLIENT_UPLOAD_TYPES as readonly string[]).includes(v);
}

export async function beginClientUpload(
  token: string,
  input: { type: string; mimeType: string; size: number },
): Promise<{ ok: true; target: UploadTarget } | { ok: false; message: string }> {
  const resolved = await resolveClientLink(token, "details");
  if (!resolved) return { ok: false, message: EXPIRED };
  if (!resolved.client.data_consent_at) return { ok: false, message: "Please agree to the data notice first." };
  if (!isClientUploadType(input.type)) return { ok: false, message: "Choose which document this is." };
  const r = await startUpload({ clientId: resolved.client.id, type: input.type, mimeType: input.mimeType, size: input.size });
  return r.ok ? { ok: true, target: r.value } : { ok: false, message: r.error };
}

export async function finishClientUpload(
  token: string,
  input: { type: string; path: string; originalName: string },
): Promise<{ ok: boolean; message?: string }> {
  const resolved = await resolveClientLink(token, "details");
  if (!resolved) return { ok: false, message: EXPIRED };
  if (!isClientUploadType(input.type)) return { ok: false, message: "Choose which document this is." };
  const clientId = resolved.client.id;

  const checked = await completeUpload({ clientId, path: input.path });
  if (!checked.ok) return { ok: false, message: checked.error };

  const business = input.type === "pan" ? null : await primaryBusiness(clientId);
  const db = createAdminClient();
  const { error } = await db.from("documents").insert({
    client_id: clientId,
    business_id: business?.id ?? null,
    type: input.type,
    file_path: input.path,
    original_name: input.originalName.slice(0, 255),
    mime_type: checked.value.mimeType,
    size_bytes: checked.value.size,
    uploaded_by: null,
    access_link_id: resolved.link.id,
  });
  if (error) {
    console.error(error);
    return { ok: false, message: "We couldn't save that file. Please try again." };
  }
  await logActivity(db, {
    userId: null,
    clientId,
    action: "document.uploaded",
    details: { label: DOCUMENT_TYPES[input.type as DocumentType], access_link_id: resolved.link.id },
  });
  return { ok: true };
}

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertStaff, AuthError } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { logActivity } from "@/lib/activity";
import { businessSchema, fieldErrors, formString, ownerSchema } from "@/lib/validation";
import { DOCUMENT_TYPES, type DocumentType } from "@/lib/records";
import { generateToken, hashToken } from "@/lib/tokens";
import { linkExpiry, linkUrl, whatsappMessage } from "@/lib/links";
import { formatDateIST } from "@/lib/format";
import { completeUpload, startUpload, type UploadTarget } from "@/lib/uploads";

export type FormState = { ok?: boolean; message?: string; errors?: Record<string, string> };

const UUID = /^[0-9a-f-]{36}$/;

function failure(e: unknown): FormState {
  if (e instanceof AuthError) return { message: e.message };
  console.error(e);
  return { message: "Something went wrong. Please try again." };
}

function ownerFrom(form: FormData) {
  return ownerSchema.safeParse({
    full_name: formString(form, "full_name"),
    phone: formString(form, "phone"),
    whatsapp: formString(form, "whatsapp"),
    email: formString(form, "email"),
    address: formString(form, "address"),
  });
}

export async function createClientRecord(_prev: FormState, form: FormData): Promise<FormState> {
  let id: string;
  try {
    const staff = await assertStaff("admin");
    const parsed = ownerFrom(form);
    if (!parsed.success) return { errors: fieldErrors(parsed.error) };

    const db = await createClient();
    const { data, error } = await db
      .from("clients")
      .insert({ ...parsed.data, created_by: staff.id })
      .select("id")
      .single();
    if (error || !data) throw error ?? new Error("insert failed");
    id = data.id;

    const businessName = formString(form, "business_name").trim();
    if (businessName) {
      const b = businessSchema.safeParse({ name: businessName, type: "", gstin: "", website: "" });
      if (b.success) await db.from("businesses").insert({ ...b.data, client_id: id });
    }
    await logActivity(db, { userId: staff.id, clientId: id, action: "client.created" });
  } catch (e) {
    return failure(e);
  }
  redirect(`/clients/${id}`);
}

export async function updateOwner(clientId: string, _prev: FormState, form: FormData): Promise<FormState> {
  try {
    const staff = await assertStaff("admin");
    if (!UUID.test(clientId)) return { message: "Unknown client." };
    const parsed = ownerFrom(form);
    if (!parsed.success) return { errors: fieldErrors(parsed.error) };

    const db = await createClient();
    const { error } = await db.from("clients").update(parsed.data).eq("id", clientId);
    if (error) throw error;
    await logActivity(db, { userId: staff.id, clientId, action: "client.updated" });
    revalidatePath(`/clients/${clientId}`);
    return { ok: true, message: "Saved." };
  } catch (e) {
    return failure(e);
  }
}

export async function saveBusiness(
  clientId: string,
  businessId: string | null,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  try {
    const staff = await assertStaff("admin");
    if (!UUID.test(clientId) || (businessId && !UUID.test(businessId))) return { message: "Unknown record." };
    const parsed = businessSchema.safeParse({
      name: formString(form, "name"),
      type: formString(form, "type"),
      type_other: formString(form, "type_other"),
      industry: formString(form, "industry"),
      address: formString(form, "address"),
      gstin: formString(form, "gstin"),
      website: formString(form, "website"),
      signer_role: formString(form, "signer_role"),
    });
    if (!parsed.success) return { errors: fieldErrors(parsed.error) };

    const db = await createClient();
    if (businessId) {
      const { error } = await db.from("businesses").update(parsed.data).eq("id", businessId).eq("client_id", clientId);
      if (error) throw error;
    } else {
      const { error } = await db.from("businesses").insert({ ...parsed.data, client_id: clientId });
      if (error) throw error;
    }
    await logActivity(db, {
      userId: staff.id,
      clientId,
      action: businessId ? "business.updated" : "business.created",
      details: { name: parsed.data.name },
    });
    revalidatePath(`/clients/${clientId}`);
    return { ok: true, message: "Saved." };
  } catch (e) {
    return failure(e);
  }
}

export type CreatedLink = { url: string; message: string; expiresOn: string };

/** Creates a details link. Any earlier details link for this client is cancelled. */
export async function createDetailsLink(clientId: string): Promise<{ ok: true; link: CreatedLink } | { ok: false; message: string }> {
  try {
    const staff = await assertStaff("admin");
    if (!UUID.test(clientId)) return { ok: false, message: "Unknown client." };
    const db = await createClient();
    const { data: client } = await db.from("clients").select("full_name").eq("id", clientId).single();
    if (!client) return { ok: false, message: "Unknown client." };

    const now = new Date().toISOString();
    await db
      .from("access_links")
      .update({ revoked_at: now, revoked_reason: "Replaced by a new link" })
      .eq("client_id", clientId)
      .eq("purpose", "details")
      .is("revoked_at", null);

    const token = generateToken();
    const expires = linkExpiry();
    const { error } = await db.from("access_links").insert({
      client_id: clientId,
      purpose: "details",
      token_hash: hashToken(token),
      expires_at: expires.toISOString(),
      created_by: staff.id,
    });
    if (error) throw error;
    await logActivity(db, { userId: staff.id, clientId, action: "link.created", details: { purpose: "details" } });
    revalidatePath(`/clients/${clientId}`);

    const url = linkUrl(token);
    const expiresOn = formatDateIST(expires);
    return {
      ok: true,
      link: { url, expiresOn, message: whatsappMessage({ clientName: client.full_name, url, purpose: "details", expiresOn }) },
    };
  } catch (e) {
    return { ok: false, message: failure(e).message ?? "Something went wrong." };
  }
}

export async function revokeLink(clientId: string, linkId: string): Promise<FormState> {
  try {
    const staff = await assertStaff("admin");
    if (!UUID.test(clientId) || !UUID.test(linkId)) return { message: "Unknown link." };
    const db = await createClient();
    const { error } = await db
      .from("access_links")
      .update({ revoked_at: new Date().toISOString(), revoked_reason: "Cancelled by staff" })
      .eq("id", linkId)
      .eq("client_id", clientId)
      .is("revoked_at", null);
    if (error) throw error;
    await logActivity(db, { userId: staff.id, clientId, action: "link.revoked" });
    revalidatePath(`/clients/${clientId}`);
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

function isDocumentType(v: string): v is DocumentType {
  return v in DOCUMENT_TYPES;
}

export async function beginStaffUpload(input: {
  clientId: string;
  type: string;
  mimeType: string;
  size: number;
}): Promise<{ ok: true; target: UploadTarget } | { ok: false; message: string }> {
  try {
    await assertStaff("admin");
    if (!UUID.test(input.clientId) || !isDocumentType(input.type)) return { ok: false, message: "Choose a document type." };
    const r = await startUpload({ clientId: input.clientId, type: input.type, mimeType: input.mimeType, size: input.size });
    return r.ok ? { ok: true, target: r.value } : { ok: false, message: r.error };
  } catch (e) {
    return { ok: false, message: failure(e).message ?? "Something went wrong." };
  }
}

export async function finishStaffUpload(input: {
  clientId: string;
  businessId: string | null;
  type: string;
  path: string;
  originalName: string;
}): Promise<FormState & { documentId?: string }> {
  try {
    const staff = await assertStaff("admin");
    if (!UUID.test(input.clientId) || !isDocumentType(input.type)) return { message: "Choose a document type." };
    if (input.businessId && !UUID.test(input.businessId)) return { message: "Unknown business." };
    const db = await createClient();

    if (input.businessId) {
      const { data: b } = await db.from("businesses").select("id").eq("id", input.businessId).eq("client_id", input.clientId).maybeSingle();
      if (!b) return { message: "Unknown business." };
    }

    const checked = await completeUpload({ clientId: input.clientId, path: input.path });
    if (!checked.ok) return { message: checked.error };

    const { data: doc, error } = await db.from("documents").insert({
      client_id: input.clientId,
      business_id: input.businessId,
      type: input.type,
      file_path: input.path,
      original_name: input.originalName.slice(0, 255),
      mime_type: checked.value.mimeType,
      size_bytes: checked.value.size,
      uploaded_by: staff.id,
    }).select("id").single<{ id: string }>();
    if (error) throw error;
    await logActivity(db, {
      userId: staff.id,
      clientId: input.clientId,
      action: "document.uploaded",
      details: { label: DOCUMENT_TYPES[input.type] },
    });
    revalidatePath(`/clients/${input.clientId}`);
    return { ok: true, message: "Uploaded.", documentId: doc.id };
  } catch (e) {
    return failure(e);
  }
}

export async function setDocumentVerified(clientId: string, documentId: string, verified: boolean): Promise<FormState> {
  try {
    const staff = await assertStaff("admin");
    if (!UUID.test(clientId) || !UUID.test(documentId)) return { message: "Unknown document." };
    const db = await createClient();
    const { data, error } = await db
      .from("documents")
      .update(verified ? { verified_at: new Date().toISOString(), verified_by: staff.id } : { verified_at: null, verified_by: null })
      .eq("id", documentId)
      .eq("client_id", clientId)
      .select("type")
      .single();
    if (error || !data) throw error ?? new Error("update failed");
    await logActivity(db, {
      userId: staff.id,
      clientId,
      action: verified ? "document.verified" : "document.unverified",
      details: { label: DOCUMENT_TYPES[data.type as DocumentType] },
    });
    revalidatePath(`/clients/${clientId}`);
    return { ok: true };
  } catch (e) {
    return failure(e);
  }
}

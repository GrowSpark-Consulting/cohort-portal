import "server-only";
import { randomUUID } from "node:crypto";
import { createAdminClient, FILES_BUCKET } from "@/lib/supabase/admin";
import { checkUploadRequest, extensionFor, isAllowedMimeType, MAX_UPLOAD_BYTES, sniffMimeType } from "@/lib/files";
import type { DocumentType } from "@/lib/records";

/**
 * Uploads go straight from the browser to private storage with a one-time signed
 * URL (this keeps 10 MB files off the app server). The server then checks the
 * stored file before recording it.
 */

export type UploadTarget = { path: string; token: string };
export type UploadResult<T> = { ok: true; value: T } | { ok: false; error: string };

const PATH_PATTERN = /^clients\/[0-9a-f-]{36}\/[a-z_]+\/[0-9a-f-]{36}\.(pdf|jpg|png)$/;

export async function startUpload(input: {
  clientId: string;
  type: DocumentType;
  mimeType: string;
  size: number;
}): Promise<UploadResult<UploadTarget>> {
  const check = checkUploadRequest({ size: input.size, type: input.mimeType });
  if (!check.ok) return check;
  if (!isAllowedMimeType(input.mimeType)) return { ok: false, error: "Upload a PDF, JPG or PNG file." };

  const path = `clients/${input.clientId}/${input.type}/${randomUUID()}.${extensionFor(input.mimeType)}`;
  const { data, error } = await createAdminClient().storage.from(FILES_BUCKET).createSignedUploadUrl(path);
  if (error || !data) return { ok: false, error: "Could not start the upload. Please try again." };
  return { ok: true, value: { path: data.path, token: data.token } };
}

export async function completeUpload(input: {
  clientId: string;
  path: string;
}): Promise<UploadResult<{ mimeType: string; size: number }>> {
  if (!PATH_PATTERN.test(input.path) || !input.path.startsWith(`clients/${input.clientId}/`)) {
    return { ok: false, error: "That upload does not belong to this client." };
  }
  const storage = createAdminClient().storage.from(FILES_BUCKET);

  const { data: info, error: infoError } = await storage.info(input.path);
  if (infoError || !info) return { ok: false, error: "The upload did not finish. Please try again." };
  const size = info.size ?? 0;

  // Read the first bytes to confirm the file really is what it claims to be.
  const { data: signed } = await storage.createSignedUrl(input.path, 60);
  let sniffed: string | null = null;
  if (signed?.signedUrl) {
    const res = await fetch(signed.signedUrl, { headers: { Range: "bytes=0-15" }, cache: "no-store" });
    if (res.ok) sniffed = sniffMimeType(new Uint8Array(await res.arrayBuffer()));
  }

  if (!sniffed || size <= 0 || size > MAX_UPLOAD_BYTES) {
    await storage.remove([input.path]);
    return { ok: false, error: "That file is not a valid PDF, JPG or PNG under 10 MB." };
  }
  return { ok: true, value: { mimeType: sniffed, size } };
}

/** Short-lived link for staff to open a private file. */
export async function signedFileUrl(path: string, download?: string): Promise<string | null> {
  const { data } = await createAdminClient()
    .storage.from(FILES_BUCKET)
    .createSignedUrl(path, 120, download ? { download } : undefined);
  return data?.signedUrl ?? null;
}

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const ALLOWED_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

export const ACCEPT_ATTRIBUTE = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

const EXTENSIONS: Record<AllowedMimeType, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};

export function isAllowedMimeType(value: string): value is AllowedMimeType {
  return (ALLOWED_MIME_TYPES as readonly string[]).includes(value);
}

export function extensionFor(mime: AllowedMimeType): string {
  return EXTENSIONS[mime];
}

/**
 * Identifies the file from its first bytes, ignoring the name and the type the
 * browser claimed. Returns null for anything that is not a real PDF, JPG or PNG.
 */
export function sniffMimeType(bytes: Uint8Array): AllowedMimeType | null {
  const starts = (sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf"; // %PDF-
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  return null;
}

export type UploadCheck = { ok: true } | { ok: false; error: string };

/** Checks what the browser reports before an upload starts. */
export function checkUploadRequest(input: { size: number; type: string }): UploadCheck {
  if (!isAllowedMimeType(input.type)) {
    return { ok: false, error: "Upload a PDF, JPG or PNG file." };
  }
  if (!Number.isInteger(input.size) || input.size <= 0) {
    return { ok: false, error: "The file is empty." };
  }
  if (input.size > MAX_UPLOAD_BYTES) {
    return { ok: false, error: "The file is larger than 10 MB." };
  }
  return { ok: true };
}

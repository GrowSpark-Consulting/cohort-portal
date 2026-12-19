import { describe, expect, it } from "vitest";
import { checkUploadRequest, MAX_UPLOAD_BYTES, sniffMimeType } from "@/lib/files";

const bytes = (...b: number[]) => new Uint8Array([...b, 0, 0, 0, 0, 0, 0, 0, 0]);

describe("uploads", () => {
  it("accept only PDF, JPG and PNG up to 10 MB", () => {
    expect(checkUploadRequest({ size: 1000, type: "application/pdf" })).toEqual({ ok: true });
    expect(checkUploadRequest({ size: 1000, type: "image/jpeg" })).toEqual({ ok: true });
    expect(checkUploadRequest({ size: MAX_UPLOAD_BYTES, type: "image/png" })).toEqual({ ok: true });
    expect(checkUploadRequest({ size: MAX_UPLOAD_BYTES + 1, type: "image/png" }).ok).toBe(false);
    expect(checkUploadRequest({ size: 0, type: "image/png" }).ok).toBe(false);
    expect(checkUploadRequest({ size: 10, type: "image/gif" }).ok).toBe(false);
    expect(checkUploadRequest({ size: 10, type: "application/x-msdownload" }).ok).toBe(false);
  });

  it("identify files by content, not by name or claimed type", () => {
    expect(sniffMimeType(bytes(0x25, 0x50, 0x44, 0x46, 0x2d))).toBe("application/pdf");
    expect(sniffMimeType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffMimeType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(sniffMimeType(bytes(0x47, 0x49, 0x46, 0x38))).toBeNull(); // GIF
    expect(sniffMimeType(bytes(0x4d, 0x5a))).toBeNull(); // Windows executable
    expect(sniffMimeType(new TextEncoder().encode("<html>"))).toBeNull();
  });
});

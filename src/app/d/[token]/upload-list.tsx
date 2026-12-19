"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/browser";
import { FILES_BUCKET } from "@/lib/storage";
import { ACCEPT_ATTRIBUTE, checkUploadRequest } from "@/lib/files";
import { DOCUMENT_TYPES, relevantBusinessDocuments, type BusinessType, type DocumentType } from "@/lib/records";
import { beginClientUpload, finishClientUpload } from "./actions";

const HINTS: Partial<Record<DocumentType, string>> = {
  pan: "Front side of your PAN card.",
  gst_certificate: "If your business is GST registered.",
  udyam_certificate: "If you have Udyam (MSME) registration.",
  partnership_deed: "For partnerships.",
  incorporation_certificate: "For LLPs and private limited companies.",
};

type RowState = { status: "idle" | "uploading" | "done" | "error"; message?: string; names: string[] };

/**
 * Lists the documents to upload. For privacy, files uploaded earlier are never
 * shown here; only uploads made on this visit are confirmed.
 */
export function UploadList({ token, initialBusinessType }: { token: string; initialBusinessType: BusinessType | null }) {
  const types: DocumentType[] = ["pan", ...relevantBusinessDocuments(initialBusinessType)];
  // Show every business document when the type is not known yet.
  if (!initialBusinessType) types.push("partnership_deed", "incorporation_certificate");
  const [rows, setRows] = useState<Record<string, RowState>>({});

  async function onFile(type: DocumentType, file: File | undefined, input: HTMLInputElement) {
    if (!file) return;
    const set = (s: Partial<RowState>) =>
      setRows((r) => {
        const prev: RowState = r[type] ?? { status: "idle", names: [] };
        return { ...r, [type]: { ...prev, ...s } };
      });

    const check = checkUploadRequest({ size: file.size, type: file.type });
    if (!check.ok) {
      set({ status: "error", message: check.error });
      input.value = "";
      return;
    }
    set({ status: "uploading", message: undefined });
    try {
      const begun = await beginClientUpload(token, { type, mimeType: file.type, size: file.size });
      if (!begun.ok) return set({ status: "error", message: begun.message });
      const { error } = await createClient()
        .storage.from(FILES_BUCKET)
        .uploadToSignedUrl(begun.target.path, begun.target.token, file, { contentType: file.type });
      if (error) return set({ status: "error", message: "The upload failed. Please check your connection and try again." });
      const done = await finishClientUpload(token, { type, path: begun.target.path, originalName: file.name });
      if (!done.ok) return set({ status: "error", message: done.message });
      setRows((r) => ({ ...r, [type]: { status: "done", names: [...(r[type]?.names ?? []), file.name] } }));
    } catch {
      set({ status: "error", message: "The upload failed. Please try again." });
    } finally {
      input.value = "";
    }
  }

  return (
    <ul className="mt-5 space-y-3">
      {types.map((type) => {
        const row = rows[type];
        return (
          <li key={type} className="rounded-xl border border-stone-200 p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-medium text-stone-900">{DOCUMENT_TYPES[type].replace(" (owner)", "")}</p>
                {HINTS[type] && <p className="text-sm text-stone-500">{HINTS[type]}</p>}
              </div>
              <label
                className={`shrink-0 cursor-pointer rounded-lg px-4 py-2.5 text-sm font-medium ${
                  row?.status === "uploading" ? "bg-stone-100 text-stone-500" : "bg-brand-700 text-white hover:bg-brand-900"
                }`}
              >
                {row?.status === "uploading" ? "Uploading…" : row?.status === "done" ? "Add another" : "Upload"}
                <input
                  type="file"
                  accept={ACCEPT_ATTRIBUTE}
                  className="sr-only"
                  disabled={row?.status === "uploading"}
                  onChange={(e) => onFile(type, e.currentTarget.files?.[0], e.currentTarget)}
                />
              </label>
            </div>
            {row?.names.length ? (
              <p className="mt-2 text-sm text-brand-700">✓ Received: {row.names.join(", ")}</p>
            ) : null}
            {row?.status === "error" && <p className="mt-2 text-sm text-red-600">{row.message}</p>}
          </li>
        );
      })}
    </ul>
  );
}

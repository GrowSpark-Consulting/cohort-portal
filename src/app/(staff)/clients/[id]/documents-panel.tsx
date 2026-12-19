"use client";

import { useRef, useState, useTransition } from "react";
import { Badge, Button, Card, EmptyState, Field, Notice, Select } from "@/components/ui";
import { createClient } from "@/lib/supabase/browser";
import { FILES_BUCKET } from "@/lib/storage";
import { ACCEPT_ATTRIBUTE, checkUploadRequest } from "@/lib/files";
import { DOCUMENT_TYPES, type DocumentType } from "@/lib/records";
import { beginStaffUpload, finishStaffUpload, setDocumentVerified } from "../actions";

type Doc = {
  id: string;
  type: DocumentType;
  businessName: string | null;
  originalName: string | null;
  sizeBytes: number;
  uploadedBy: string;
  uploadedAt: string;
  verifiedAt: string | null;
  verifiedBy: string | null;
};

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function DocumentsPanel({
  clientId,
  canEdit,
  businesses,
  documents,
}: {
  clientId: string;
  canEdit: boolean;
  businesses: Array<{ id: string; name: string }>;
  documents: Doc[];
}) {
  const [message, setMessage] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pending, start] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    const form = new FormData(event.currentTarget);
    const type = String(form.get("type") ?? "");
    const businessId = String(form.get("business_id") ?? "") || null;
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) return setMessage({ tone: "red", text: "Choose a file." });
    const check = checkUploadRequest({ size: file.size, type: file.type });
    if (!check.ok) return setMessage({ tone: "red", text: check.error });

    setUploading(true);
    try {
      const begun = await beginStaffUpload({ clientId, type, mimeType: file.type, size: file.size });
      if (!begun.ok) return setMessage({ tone: "red", text: begun.message });
      const { error } = await createClient()
        .storage.from(FILES_BUCKET)
        .uploadToSignedUrl(begun.target.path, begun.target.token, file, { contentType: file.type });
      if (error) return setMessage({ tone: "red", text: "The upload failed. Please try again." });
      const done = await finishStaffUpload({ clientId, businessId, type, path: begun.target.path, originalName: file.name });
      if (!done.ok) return setMessage({ tone: "red", text: done.message ?? "The upload failed." });
      setMessage({ tone: "green", text: "Uploaded." });
      formRef.current?.reset();
    } finally {
      setUploading(false);
    }
  }

  function toggleVerified(doc: Doc) {
    start(async () => {
      const r = await setDocumentVerified(clientId, doc.id, !doc.verifiedAt);
      if (!r.ok) setMessage({ tone: "red", text: r.message ?? "Could not update the document." });
    });
  }

  return (
    <div className="space-y-6">
      {message && <Notice tone={message.tone}>{message.text}</Notice>}

      {documents.length === 0 ? (
        <EmptyState title="No documents yet">Send the client a details link, or upload documents here.</EmptyState>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-stone-100">
            {documents.map((d) => (
              <li key={d.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium text-stone-900">
                    {DOCUMENT_TYPES[d.type]}
                    {d.businessName && <span className="font-normal text-stone-500"> · {d.businessName}</span>}
                  </p>
                  <p className="truncate text-xs text-stone-500">
                    {d.originalName ?? "File"} · {kb(d.sizeBytes)} · {d.uploadedBy} · {d.uploadedAt}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {d.verifiedAt ? (
                    <Badge tone="green">
                      Verified {d.verifiedAt}
                      {d.verifiedBy ? ` by ${d.verifiedBy}` : ""}
                    </Badge>
                  ) : (
                    <Badge tone="amber">Not verified</Badge>
                  )}
                  <a
                    href={`/api/files/${d.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm font-medium text-stone-800 hover:bg-stone-50"
                  >
                    Open
                  </a>
                  {canEdit && (
                    <Button type="button" variant="ghost" className="px-3 py-1.5" disabled={pending} onClick={() => toggleVerified(d)}>
                      {d.verifiedAt ? "Unverify" : "Mark verified"}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {canEdit && (
        <Card className="p-5 sm:p-6">
          <h2 className="font-semibold">Upload a document</h2>
          <p className="mt-1 mb-4 text-sm text-stone-500">PDF, JPG or PNG, up to 10 MB. Do not upload Aadhaar.</p>
          <form ref={formRef} onSubmit={upload} className="grid gap-4 sm:grid-cols-2">
            <Field label="Document type" name="type">
              <Select name="type" required defaultValue="">
                <option value="" disabled>
                  Choose…
                </option>
                {Object.entries(DOCUMENT_TYPES).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Business" name="business_id" hint="Leave as owner for PAN and personal documents.">
              <Select name="business_id" defaultValue="">
                <option value="">Owner (not a business document)</option>
                {businesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="sm:col-span-2">
              <Field label="File" name="file">
                <input
                  id="file"
                  name="file"
                  type="file"
                  accept={ACCEPT_ATTRIBUTE}
                  required
                  className="block w-full text-sm text-stone-700 file:mr-3 file:rounded-lg file:border-0 file:bg-stone-100 file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-stone-200"
                />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Button type="submit" disabled={uploading}>
                {uploading ? "Uploading…" : "Upload"}
              </Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}

"use client";

import { useState, useTransition } from "react";
import { Button, Card, Notice } from "@/components/ui";
import { CopyButton } from "@/components/copy-button";
import { createDetailsLink, revokeLink, type CreatedLink } from "../actions";

type Active = { id: string; expiresAt: string; lastOpenedAt: string | null } | null;

export function DetailsLinkCard({ clientId, canEdit, active }: { clientId: string; canEdit: boolean; active: Active }) {
  const [created, setCreated] = useState<CreatedLink | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function create() {
    if (active && !confirm("Create a new link? The current link will stop working.")) return;
    setError(null);
    start(async () => {
      const r = await createDetailsLink(clientId);
      if (r.ok) setCreated(r.link);
      else setError(r.message);
    });
  }

  function cancel() {
    if (!active || !confirm("Cancel this link? The client will no longer be able to open it.")) return;
    setError(null);
    start(async () => {
      const r = await revokeLink(clientId, active.id);
      if (!r.ok) setError(r.message ?? "Could not cancel the link.");
      setCreated(null);
    });
  }

  return (
    <Card className="p-5">
      <h3 className="font-medium">Details link</h3>
      <p className="mt-1 text-sm text-stone-500">
        The client confirms their details and uploads documents. No login needed.
      </p>

      {error && (
        <div className="mt-3">
          <Notice tone="red">{error}</Notice>
        </div>
      )}

      {created ? (
        <div className="mt-4 space-y-3">
          <Notice tone="green">
            Link ready. It works until {created.expiresOn}. Copy it now: for security it is shown only once.
          </Notice>
          <p className="rounded-lg bg-stone-100 px-3 py-2 font-mono text-xs break-all text-stone-700">{created.url}</p>
          <div className="flex flex-wrap gap-2">
            <CopyButton text={created.message} label="Copy WhatsApp message" />
            <CopyButton text={created.url} label="Copy link" variant="secondary" />
          </div>
        </div>
      ) : active ? (
        <p className="mt-4 text-sm text-stone-700">
          Active until {active.expiresAt}.
          <br />
          <span className="text-stone-500">{active.lastOpenedAt ? `Last opened ${active.lastOpenedAt}.` : "Not opened yet."}</span>
        </p>
      ) : (
        <p className="mt-4 text-sm text-stone-500">No active link.</p>
      )}

      {canEdit && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" variant={created ? "secondary" : "primary"} onClick={create} disabled={pending}>
            {active || created ? "Send a new link" : "Create link"}
          </Button>
          {(active || created) && (
            <Button type="button" variant="danger" onClick={cancel} disabled={pending || (!active && !!created)}>
              Cancel link
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

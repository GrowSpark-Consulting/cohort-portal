"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button, ButtonLink, Card, Field, Input, Notice, Select, Textarea } from "@/components/ui";
import { CopyButton } from "@/components/copy-button";
import type { StaffRole } from "@/lib/auth";
import type { ContractStatus } from "@/lib/records";
import {
  cancelAgreementLink,
  closeContract,
  createAmendment,
  decide,
  deleteDraft,
  recordOfflineAcceptance,
  sendAgreement,
  submitForApproval,
  withdrawSubmission,
  type SentLink,
} from "../actions";

type Props = {
  contractId: string;
  clientId: string;
  role: StaffRole;
  status: ContractStatus;
  termsHash: string;
  hasProblems: boolean;
  approvalValid: boolean;
  openLink: { expiresAt: string; lastOpenedAt: string | null } | null;
  today: string;
  offline: boolean;
  signedDocs: Array<{ id: string; label: string }>;
  signerName: string;
};

export function ContractActions(p: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [notice, setNotice] = useState<{ tone: "green" | "red"; text: string } | null>(null);
  const [link, setLink] = useState<SentLink | null>(null);
  const [comment, setComment] = useState("");

  function run(fn: () => Promise<{ ok: boolean; message?: string; contractId?: string }>, after?: (r: { contractId?: string }) => void) {
    setNotice(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) return setNotice({ tone: "red", text: r.message ?? "Something went wrong." });
      if (r.message) setNotice({ tone: "green", text: r.message });
      if (after) after(r);
      else router.refresh();
    });
  }

  const isAdmin = p.role === "admin";
  const locked = ["accepted", "active", "completed", "ended_early"].includes(p.status);

  return (
    <Card className="space-y-4 p-5">
      <h3 className="font-medium">Next step</h3>
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}

      {p.status === "draft" && (
        <>
          <p className="text-sm text-stone-600">Check the terms and preview, then send them to Pragadheesh.</p>
          {isAdmin && (
            <div className="flex flex-wrap gap-2">
              <Button disabled={pending || p.hasProblems} onClick={() => run(() => submitForApproval(p.contractId))}>
                Submit for approval
              </Button>
              <ButtonLink variant="secondary" href={`/contracts/${p.contractId}/edit`}>
                Edit
              </ButtonLink>
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() => confirm("Delete this draft contract?") && run(() => deleteDraft(p.contractId), () => router.push(`/clients/${p.clientId}?tab=contracts`))}
              >
                Delete draft
              </Button>
            </div>
          )}
        </>
      )}

      {p.status === "awaiting_approval" &&
        (p.role === "approver" ? (
          <div className="space-y-3">
            <p className="text-sm text-stone-600">Read the key terms and the full agreement, then decide.</p>
            <Field label="Comment" name="comment" hint="Required when returning. Optional when approving.">
              <Textarea name="comment" value={comment} onChange={(e) => setComment(e.target.value)} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button disabled={pending || p.hasProblems} onClick={() => run(() => decide(p.contractId, "approved", comment, p.termsHash))}>
                Approve
              </Button>
              <Button variant="secondary" disabled={pending} onClick={() => run(() => decide(p.contractId, "returned", comment, p.termsHash))}>
                Return to Draft
              </Button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-sm text-stone-600">Waiting for Pragadheesh. Only his account can approve.</p>
            {isAdmin && (
              <div className="flex flex-wrap gap-2">
                <ButtonLink variant="secondary" href={`/contracts/${p.contractId}/edit`}>
                  Edit
                </ButtonLink>
                <Button variant="ghost" disabled={pending} onClick={() => run(() => withdrawSubmission(p.contractId))}>
                  Withdraw
                </Button>
              </div>
            )}
          </>
        ))}

      {p.offline && p.status === "approved" && (
        <OfflineAcceptance
          {...p}
          pending={pending}
          onSubmit={(input) => run(() => recordOfflineAcceptance(p.contractId, input))}
        />
      )}

      {!p.offline && (p.status === "approved" || p.status === "sent") && (
        <div className="space-y-3">
          {p.status === "approved" ? (
            <p className="text-sm text-stone-600">Approved. Send the agreement link to the client.</p>
          ) : p.openLink ? (
            <p className="text-sm text-stone-600">
              Sent. The link works until {p.openLink.expiresAt}.<br />
              <span className="text-stone-500">{p.openLink.lastOpenedAt ? `Last opened ${p.openLink.lastOpenedAt}.` : "Not opened yet."}</span>
            </p>
          ) : (
            <p className="text-sm text-amber-700">Sent, but the link has expired or was cancelled. Send a new one.</p>
          )}
          {!p.approvalValid && <Notice tone="amber">The terms no longer match the approval.</Notice>}
          {link && (
            <div className="space-y-2">
              <Notice tone="green">Link ready, valid until {link.expiresOn}. It is shown only once.</Notice>
              <p className="rounded-lg bg-stone-100 px-3 py-2 font-mono text-xs break-all">{link.url}</p>
              <div className="flex flex-wrap gap-2">
                <CopyButton text={link.message} label="Copy WhatsApp message" />
                <CopyButton text={link.url} label="Copy link" variant="secondary" />
              </div>
            </div>
          )}
          {isAdmin && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant={link ? "secondary" : "primary"}
                disabled={pending || !p.approvalValid}
                onClick={() => {
                  if (p.openLink && !confirm("Send a new link? The current link will stop working.")) return;
                  setNotice(null);
                  start(async () => {
                    const r = await sendAgreement(p.contractId);
                    if (r.ok) {
                      setLink(r.link);
                      router.refresh();
                    } else setNotice({ tone: "red", text: r.message });
                  });
                }}
              >
                {p.status === "approved" ? "Send agreement" : "Send a new link"}
              </Button>
              {p.openLink && (
                <Button variant="danger" disabled={pending} onClick={() => confirm("Cancel the agreement link?") && run(() => cancelAgreementLink(p.contractId))}>
                  Cancel link
                </Button>
              )}
              <ButtonLink variant="ghost" href={`/contracts/${p.contractId}/edit`}>
                Change terms
              </ButtonLink>
            </div>
          )}
        </div>
      )}

      {locked && (
        <div className="space-y-4">
          <p className="text-sm text-stone-600">
            {p.status === "accepted" || p.status === "active"
              ? "Accepted. The agreement is locked: changes need an amendment."
              : "Closed. The agreement is locked."}
          </p>
          {isAdmin && (
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => run(() => createAmendment(p.contractId), (r) => router.push(`/contracts/${r.contractId}/edit`))}
            >
              Create amendment
            </Button>
          )}
          {isAdmin && (p.status === "accepted" || p.status === "active") && <CloseForm contractId={p.contractId} today={p.today} onDone={() => router.refresh()} />}
        </div>
      )}
    </Card>
  );
}

function CloseForm({ contractId, today, onDone }: { contractId: string; today: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<"completed" | "ended_early">("completed");
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!open)
    return (
      <Button variant="ghost" className="px-0" onClick={() => setOpen(true)}>
        Close contract…
      </Button>
    );
  return (
    <div className="space-y-3 rounded-xl border border-stone-200 p-4">
      {error && <Notice tone="red">{error}</Notice>}
      <Field label="Outcome" name="outcome">
        <Select name="outcome" value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}>
          <option value="completed">Completed</option>
          <option value="ended_early">Ended early</option>
        </Select>
      </Field>
      <Field label="Date" name="closed_on">
        <Input name="closed_on" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label="Reason" name="close_reason">
        <Textarea name="close_reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <Button
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await closeContract(contractId, outcome, date, reason);
            if (r.ok) onDone();
            else setError(r.message);
          })
        }
      >
        Close contract
      </Button>
    </div>
  );
}

function OfflineAcceptance(
  p: Props & { pending: boolean; onSubmit: (input: { documentId: string; signerName: string; signedOn: string }) => void },
) {
  const [documentId, setDocumentId] = useState(p.signedDocs[0]?.id ?? "");
  const [signerName, setSignerName] = useState(p.signerName);
  const [signedOn, setSignedOn] = useState("");
  const isAdmin = p.role === "admin";
  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">Approved. Record that the client signed on paper, using the signed agreement uploaded on the Documents tab.</p>
      {!p.approvalValid && <Notice tone="amber">The terms no longer match the approval.</Notice>}
      {isAdmin &&
        (p.signedDocs.length === 0 ? (
          <Notice tone="amber">
            Upload the signed agreement as a PDF on the client&apos;s Documents tab (type &quot;Signed agreement (offline)&quot;) first.
          </Notice>
        ) : (
          <div className="space-y-3">
            <Field label="Signed agreement" name="documentId" required>
              <Select name="documentId" value={documentId} onChange={(e) => setDocumentId(e.target.value)}>
                {p.signedDocs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Signed by" name="signerName" required>
              <Input name="signerName" value={signerName} onChange={(e) => setSignerName(e.target.value)} />
            </Field>
            <Field label="Date signed" name="signedOn" required>
              <Input name="signedOn" type="date" max={p.today} value={signedOn} onChange={(e) => setSignedOn(e.target.value)} />
            </Field>
            <Button
              disabled={p.pending || !p.approvalValid || !documentId || !signedOn || signerName.trim().length < 3}
              onClick={() => confirm("Record this contract as accepted offline? It cannot be edited afterwards.") && p.onSubmit({ documentId, signerName, signedOn })}
            >
              Record offline acceptance
            </Button>
          </div>
        ))}
    </div>
  );
}

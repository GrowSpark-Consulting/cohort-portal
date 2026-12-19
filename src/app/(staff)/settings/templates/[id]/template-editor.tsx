"use client";

import { useActionState, useState, useTransition } from "react";
import { Button, Card, Notice } from "@/components/ui";
import { publishTemplate, saveTemplateDraft } from "../../actions";
import type { FormState } from "../../../clients/actions";

export function TemplateEditor({ id, body, published, problems }: { id: string; body: string; published: boolean; problems: string[] }) {
  const [state, action, saving] = useActionState<FormState, FormData>(saveTemplateDraft.bind(null, id), {});
  const [publishState, setPublishState] = useState<FormState>({});
  const [publishing, start] = useTransition();

  function publish() {
    if (!confirm("Publish this version? It can never be changed afterwards. Has the lawyer reviewed it?")) return;
    start(async () => setPublishState(await publishTemplate(id)));
  }

  const shown = publishState.message ? publishState : state;
  return (
    <Card className="p-5 sm:p-6">
      <form action={action} className="space-y-4">
        {shown.message && <Notice tone={shown.ok ? "green" : "red"}>{shown.message}</Notice>}
        {!published && problems.length > 0 && (
          <Notice tone="amber">
            <p className="font-medium">To fix before publishing</p>
            <ul className="mt-1 list-disc pl-5">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Notice>
        )}
        <textarea
          name="body"
          defaultValue={body}
          readOnly={published}
          spellCheck
          rows={30}
          className="block w-full rounded-lg border border-stone-300 bg-white p-3 font-mono text-[13px] leading-relaxed shadow-sm focus:border-brand-500 focus:ring-2 focus:ring-brand-100 focus:outline-none read-only:bg-stone-50"
        />
        {!published && (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary" disabled={saving}>
              {saving ? "Saving…" : "Save draft"}
            </Button>
            <Button type="button" onClick={publish} disabled={publishing || problems.length > 0}>
              Publish version
            </Button>
          </div>
        )}
      </form>
    </Card>
  );
}

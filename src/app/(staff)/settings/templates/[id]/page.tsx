import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Badge, Card, PageHeader } from "@/components/ui";
import { formatDateTimeIST } from "@/lib/format";
import { templateLabel, type TemplateRow } from "@/lib/contracts/load";
import { templatePublishProblems } from "@/lib/agreement/check";
import { buildRenderInput } from "@/lib/agreement/context";
import { renderAgreement } from "@/lib/agreement/render";
import { sampleAgreementData } from "@/lib/agreement/sample";
import { AgreementView } from "@/components/agreement-view";
import { formatPaise } from "@/lib/format";
import { FLAGS, PLACEHOLDERS } from "@/lib/agreement/render";
import { TemplateEditor } from "./template-editor";

export const metadata = { title: "Agreement template" };

export default async function TemplatePage({ params, searchParams }: PageProps<"/settings/templates/[id]">) {
  await requireStaff("admin");
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = await createClient();
  const { data: t } = await db.from("templates").select("*").eq("id", id).maybeSingle<TemplateRow>();
  if (!t) notFound();

  const moneyBack = sp.money_back === "1";
  const open = sp.open === "1";
  const sample = sampleAgreementData(moneyBack, open);
  const { input, dueLines } = buildRenderInput(sample);
  const blocks = renderAgreement(t.body, input);
  const problems = templatePublishProblems(t.body);
  const total = formatPaise(sample.dues.reduce((s, d) => s + d.amountPaise, 0));
  const q = (mb: boolean, op: boolean) => `?money_back=${mb ? 1 : 0}&open=${op ? 1 : 0}`;

  return (
    <>
      <PageHeader
        back={{ href: "/settings", label: "Settings" }}
        title={templateLabel(t)}
        description={t.published_at ? `Published ${formatDateTimeIST(t.published_at)}. Published versions cannot change.` : "Draft. Not used by any contract until published."}
        actions={t.published_at ? <Badge tone="green">Published</Badge> : <Badge tone="amber">Draft</Badge>}
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <div className="space-y-4">
          <TemplateEditor id={t.id} body={t.body} published={Boolean(t.published_at)} problems={problems} />
          <Card className="p-5 text-sm">
            <h3 className="font-medium">How to write a template</h3>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-stone-600">
              <li><code># Heading</code>, <code>## Section</code>, <code>### Sub-section</code>, <code>- bullet</code>, <code>**bold**</code>. A blank line starts a new paragraph.</li>
              <li><code>{"[[if money_back]]…[[/if]]"}</code> keeps text only when money-back is on; <code>{"[[if not money_back]]…[[/if]]"}</code> only when it is off. They can sit inside a sentence.</li>
              <li>Put <code>{"{{dues_table}}"}</code> on its own line where the dues table goes.</li>
            </ul>
            <p className="mt-3 font-medium">Placeholders</p>
            <p className="mt-1 text-stone-600">{Object.keys(PLACEHOLDERS).map((k) => `{{${k}}}`).join("  ")}</p>
            <p className="mt-3 font-medium">Conditions</p>
            <p className="mt-1 text-stone-600">{Object.keys(FLAGS).join(", ")}</p>
          </Card>
        </div>
        <Card className="p-5 sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Preview with an example contract</h2>
            <div className="flex gap-1 text-xs">
              {[
                [false, false, "Money-back off"],
                [true, false, "Money-back on"],
                [false, true, "Open-ended monthly"],
              ].map(([mb, op, label]) => {
                const active = moneyBack === mb && open === op;
                return (
                  <a key={String(label)} href={q(mb as boolean, op as boolean)} className={`rounded-full px-2.5 py-1 ${active ? "bg-brand-700 text-white" : "bg-stone-100 text-stone-700"}`}>
                    {label as string}
                  </a>
                );
              })}
            </div>
          </div>
          <AgreementView blocks={blocks} dueLines={dueLines} duesTotal={total} />
        </Card>
      </div>
    </>
  );
}

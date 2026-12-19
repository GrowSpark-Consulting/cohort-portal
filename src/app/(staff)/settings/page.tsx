import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Badge, Button, Card, PageHeader } from "@/components/ui";
import { launchChecks } from "@/lib/launch-checks";
import { formatDateIST } from "@/lib/format";
import { templateLabel } from "@/lib/contracts/load";
import { BusinessSettingsForm, type BusinessSettings } from "./settings-form";
import { ProgramForm } from "./program-form";
import { newTemplateVersion, setProgramActive } from "./actions";

export const metadata = { title: "Settings" };

type TemplateListRow = { id: string; name: string; version: number; published_at: string | null; created_at: string };

export default async function SettingsPage() {
  await requireStaff("admin");
  const db = await createClient();
  const [{ data: settings }, { data: templates }, { data: programs }, { data: staffUsers }] = await Promise.all([
    db.from("business_settings").select("legal_name, address, email, phone, gstin").single<BusinessSettings>(),
    db.from("templates").select("id, name, version, published_at, created_at").order("name").order("version", { ascending: false }).returns<TemplateListRow[]>(),
    db.from("programs").select("id, name, kind, active").order("name"),
    db.from("users").select("role").returns<Array<{ role: string }>>(),
  ]);
  const checks = launchChecks({
    env: process.env,
    publishedTemplates: (templates ?? []).filter((t) => t.published_at).map((t) => t.name),
    business: { legal_name: settings?.legal_name ?? null, address: settings?.address ?? null, email: settings?.email ?? null },
    staffRoles: (staffUsers ?? []).map((u) => u.role),
    activePrograms: (programs ?? []).filter((p) => p.active).length,
  });
  const ready = checks.every((c) => c.ok);
  const names = [...new Set((templates ?? []).map((t) => t.name))];

  return (
    <>
      <PageHeader title="Settings" description="Agreement templates, programs and business details." />
      <div className="space-y-6">
        <Card className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Launch checks</h2>
            <Badge tone={ready ? "green" : "amber"}>{ready ? "Ready" : `${checks.filter((c) => !c.ok).length} to do`}</Badge>
          </div>
          <p className="mt-1 text-sm text-stone-500">Shows whether each setting is in place, never its value. The full launch list is in docs/LAUNCH.md.</p>
          <ul className="mt-4 divide-y divide-stone-100 text-sm">
            {checks.map((c) => (
              <li key={c.label} className="flex items-start gap-3 py-2.5">
                <span className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-xs font-bold text-white ${c.ok ? "bg-brand-600" : "bg-amber-500"}`}>
                  {c.ok ? "✓" : "!"}
                </span>
                <span>
                  <span className="font-medium text-stone-800">{c.label}</span>
                  <span className="block text-stone-500">{c.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="p-5 sm:p-6">
          <h2 className="font-semibold">Agreement templates</h2>
          <p className="mt-1 mb-4 text-sm text-stone-500">
            Each saved change is a new version. A contract keeps the version it was accepted on. Only published versions can be used,
            and a version cannot be published while money-back words remain with the switch off.
          </p>
          <div className="space-y-5">
            {names.map((name) => (
              <div key={name}>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-medium">{templateLabel({ name, version: 0 }).replace(", version 0", "")}</h3>
                  <form action={newTemplateVersion.bind(null, name)}>
                    <Button variant="secondary" className="px-3 py-1.5">
                      New version
                    </Button>
                  </form>
                </div>
                <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200">
                  {(templates ?? [])
                    .filter((t) => t.name === name)
                    .map((t) => (
                      <li key={t.id}>
                        <Link href={`/settings/templates/${t.id}`} className="flex items-center justify-between px-4 py-2.5 text-sm hover:bg-stone-50">
                          <span>Version {t.version}</span>
                          {t.published_at ? (
                            <Badge tone="green">Published {formatDateIST(t.published_at)}</Badge>
                          ) : (
                            <Badge tone="amber">Draft</Badge>
                          )}
                        </Link>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5 sm:p-6">
          <h2 className="mb-4 font-semibold">Programs</h2>
          <ul className="mb-4 divide-y divide-stone-100 rounded-xl border border-stone-200">
            {(programs ?? []).map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-sm">
                <span className={p.active ? "" : "text-stone-400 line-through"}>
                  {p.name} <span className="text-stone-400">· {p.kind === "cohort" ? "Cohort" : "Consulting"}</span>
                </span>
                <form action={setProgramActive.bind(null, p.id, !p.active)}>
                  <button className="text-xs text-stone-500 hover:text-stone-900">{p.active ? "Retire" : "Restore"}</button>
                </form>
              </li>
            ))}
          </ul>
          <ProgramForm />
        </Card>

        <Card className="max-w-2xl p-5 sm:p-6">
          <h2 className="mb-4 font-semibold">Business details</h2>
          {settings && <BusinessSettingsForm settings={settings} />}
        </Card>
      </div>
    </>
  );
}

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { templateLabel, type Company } from "@/lib/contracts/load";
import type { BusinessRow, ClientRow } from "@/lib/records";
import type { BuilderProgram, BuilderTemplate } from "./contract-builder";

/** Options for the contract builder: businesses, active programs, latest published templates. */
export async function builderOptions(db: SupabaseClient, clientId: string, pinnedTemplateId: string | null) {
  const [{ data: client }, { data: businesses }, { data: programs }, { data: templates }, { data: company }] = await Promise.all([
    db.from("clients").select("*").eq("id", clientId).maybeSingle<ClientRow>(),
    db.from("businesses").select("*").eq("client_id", clientId).order("created_at").returns<BusinessRow[]>(),
    db.from("programs").select("id, name, kind").eq("active", true).order("name").returns<BuilderProgram[]>(),
    db.from("templates").select("id, name, version, body, published_at").not("published_at", "is", null).order("version", { ascending: false }),
    db.from("business_settings").select("legal_name, address, email, phone, gstin").single<Company>(),
  ]);
  // Latest published version of each template, plus the contract's own version if it is older.
  const toOption = (t: { id: string; name: string; version: number; body: string }, suffix = ""): BuilderTemplate => ({
    id: t.id, name: t.name, version: t.version, body: t.body, label: `${templateLabel(t)}${suffix}`,
  });
  const options: BuilderTemplate[] = [];
  for (const t of templates ?? []) {
    if (!options.some((o) => o.name === t.name)) options.push(toOption(t));
  }
  const pinned = (templates ?? []).find((t) => t.id === pinnedTemplateId);
  if (pinned && !options.some((o) => o.id === pinned.id)) options.push(toOption(pinned, " (current, older version)"));

  return {
    client,
    company: company ?? { legal_name: "Grow Spark Consulting", address: null, email: null, phone: null, gstin: null },
    businesses: (businesses ?? []).map((b) => ({
      id: b.id,
      name: b.name,
      data: { name: b.name, type: b.type, typeOther: b.type_other, address: b.address, gstin: b.gstin, signerRole: b.signer_role },
    })),
    programs: programs ?? [],
    templates: options,
  };
}

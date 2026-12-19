import { requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Card, PageHeader } from "@/components/ui";
import { BusinessSettingsForm, type BusinessSettings } from "./settings-form";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requireStaff("admin");
  const db = await createClient();
  const { data } = await db.from("business_settings").select("legal_name, address, email, phone, gstin").single<BusinessSettings>();

  return (
    <>
      <PageHeader title="Settings" description="Business details used in agreements and receipts." />
      <Card className="max-w-2xl p-5 sm:p-6">
        <h2 className="mb-4 font-semibold">Business details</h2>
        {data && <BusinessSettingsForm settings={data} />}
      </Card>
      <p className="mt-6 max-w-2xl text-sm text-stone-500">Agreement templates and programs are added here in build step 2.</p>
    </>
  );
}

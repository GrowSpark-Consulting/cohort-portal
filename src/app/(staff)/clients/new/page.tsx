import { requireStaff } from "@/lib/auth";
import { Card, PageHeader } from "@/components/ui";
import { NewClientForm } from "./new-client-form";

export const metadata = { title: "Add client" };

export default async function NewClientPage() {
  await requireStaff("admin");
  return (
    <>
      <PageHeader
        title="Add client"
        description="Enter what you know. The client confirms and completes the rest through their details link."
        back={{ href: "/clients", label: "Clients" }}
      />
      <Card className="max-w-2xl p-5 sm:p-6">
        <NewClientForm />
      </Card>
    </>
  );
}

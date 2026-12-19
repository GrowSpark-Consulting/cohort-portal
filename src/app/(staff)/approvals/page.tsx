import { requireStaff } from "@/lib/auth";
import { EmptyState, PageHeader } from "@/components/ui";

export const metadata = { title: "Approvals" };

export default async function ApprovalsPage() {
  const staff = await requireStaff();
  return (
    <>
      <PageHeader
        title="Approvals"
        description={staff.role === "approver" ? "Contracts waiting for your decision." : "Contracts waiting for Pragadheesh's decision."}
      />
      <EmptyState title="Nothing to approve yet">The contract builder and approval queue arrive in build step 2.</EmptyState>
    </>
  );
}

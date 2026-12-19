import { Skeleton } from "@/components/ui";
import { ClientShell } from "./client-shell";

export default function Loading() {
  return (
    <ClientShell>
      <div role="status" aria-label="Loading" className="space-y-4">
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <div className="space-y-3 pt-4">
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
        </div>
        <span className="sr-only">Loading…</span>
      </div>
    </ClientShell>
  );
}

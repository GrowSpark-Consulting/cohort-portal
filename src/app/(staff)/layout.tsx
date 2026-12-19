import { requireStaff } from "@/lib/auth";
import { StaffNav } from "./staff-nav";
import { signOut } from "./actions";

export default async function StaffLayout({ children }: LayoutProps<"/">) {
  const staff = await requireStaff();
  return (
    <div className="flex min-h-full flex-1 flex-col md:flex-row">
      <aside className="border-b border-stone-200 bg-white md:sticky md:top-0 md:h-dvh md:w-60 md:shrink-0 md:border-r md:border-b-0">
        <div className="flex items-center justify-between gap-2 px-4 py-4 md:px-5 md:py-6">
          <div className="flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-lg bg-brand-700 font-bold text-white">G</span>
            <span className="font-semibold tracking-tight">Grow Spark</span>
          </div>
          <form action={signOut} className="md:hidden">
            <button className="text-sm text-stone-500 hover:text-stone-900">Sign out</button>
          </form>
        </div>
        <StaffNav role={staff.role} />
        <div className="hidden border-t border-stone-100 px-5 py-4 md:absolute md:inset-x-0 md:bottom-0 md:block">
          <p className="truncate text-sm font-medium">{staff.name}</p>
          <p className="text-xs text-stone-500">{staff.role === "admin" ? "Admin" : "Approver"}</p>
          <form action={signOut}>
            <button className="mt-2 text-xs text-stone-500 hover:text-stone-900">Sign out</button>
          </form>
        </div>
      </aside>
      <main className="mx-auto w-full min-w-0 max-w-6xl flex-1 px-4 py-6 md:px-8 md:py-10">{children}</main>
    </div>
  );
}

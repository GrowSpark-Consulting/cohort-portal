"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "@/components/ui";
import type { StaffRole } from "@/lib/auth";

const items: Array<{ href: string; label: string; roles: StaffRole[] }> = [
  { href: "/dashboard", label: "Dashboard", roles: ["admin", "approver"] },
  { href: "/clients", label: "Clients", roles: ["admin", "approver"] },
  { href: "/approvals", label: "Approvals", roles: ["approver", "admin"] },
  { href: "/settings", label: "Settings", roles: ["admin"] },
];

export function StaffNav({ role }: { role: StaffRole }) {
  const pathname = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:px-3">
      {items
        .filter((i) => i.roles.includes(role))
        .map((i) => {
          const active = pathname === i.href || pathname.startsWith(`${i.href}/`);
          return (
            <Link
              key={i.href}
              href={i.href}
              className={cx(
                "rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors",
                active ? "bg-brand-50 text-brand-700" : "text-stone-600 hover:bg-stone-100 hover:text-stone-900",
              )}
            >
              {i.label}
            </Link>
          );
        })}
    </nav>
  );
}

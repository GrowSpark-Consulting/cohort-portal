import type { ReactNode } from "react";

export function AuthShell({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2">
          <span className="grid size-9 place-items-center rounded-xl bg-brand-700 text-lg font-bold text-white">G</span>
          <span className="font-semibold tracking-tight">Grow Spark</span>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 mb-6 text-sm text-stone-500">{description}</p>
        {children}
      </div>
    </main>
  );
}

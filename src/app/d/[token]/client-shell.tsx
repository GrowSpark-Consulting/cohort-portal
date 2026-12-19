import type { ReactNode } from "react";

/** Mobile-first frame for client pages. */
export function ClientShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-white sm:bg-stone-50">
      <header className="border-b border-stone-100 bg-white">
        <div className="mx-auto flex max-w-xl items-center gap-2 px-5 py-4">
          <span className="grid size-8 place-items-center rounded-lg bg-brand-700 font-bold text-white">G</span>
          <span className="font-semibold tracking-tight">Grow Spark Consulting</span>
        </div>
      </header>
      <main className="mx-auto w-full min-w-0 max-w-xl flex-1 px-5 py-8 sm:my-8 sm:rounded-2xl sm:border sm:border-stone-200 sm:bg-white sm:px-8 sm:shadow-sm">
        <div className="fade-in">{children}</div>
      </main>
      <footer className="px-5 py-6 text-center text-xs text-stone-400">This is a private link. Please don&apos;t share it.</footer>
    </div>
  );
}

import type { ComponentProps } from "react";

const join = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

/** A grey placeholder block with a soft shimmer. */
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return <div aria-hidden className={join("skeleton rounded-md", className)} {...props} />;
}

/** Placeholder for a page: title, a row of tiles and a few cards. */
export function PageSkeleton({ tiles = 0, cards = 2, tabs = false }: { tiles?: number; cards?: number; tabs?: boolean }) {
  return (
    <div role="status" aria-label="Loading" className="fade-in">
      <div className="mb-6 space-y-3">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-7 w-full max-w-64" />
        <Skeleton className="h-4 w-full max-w-96" />
      </div>
      {tabs && (
        <div className="mb-6 flex gap-4 border-b border-stone-200 pb-3">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-4 w-16" />
          ))}
        </div>
      )}
      {tiles > 0 && (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: tiles }, (_, i) => (
            <div key={i} className="rounded-2xl border border-stone-200 bg-white p-5">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="mt-3 h-7 w-28" />
            </div>
          ))}
        </div>
      )}
      <div className="space-y-4">
        {Array.from({ length: cards }, (_, i) => (
          <CardSkeleton key={i} lines={i === 0 ? 4 : 3} />
        ))}
      </div>
      <span className="sr-only">Loading…</span>
    </div>
  );
}

export function CardSkeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
      <Skeleton className="h-5 w-40" />
      <div className="mt-5 space-y-3">
        {Array.from({ length: lines }, (_, i) => (
          <Skeleton key={i} className={join("h-4", i % 3 === 2 ? "w-2/3" : "w-full")} />
        ))}
      </div>
    </div>
  );
}

"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

const SAFETY_MS = 15000;

/**
 * A thin bar along the top of the screen while the next page loads. It starts
 * when an internal link is clicked and finishes once the URL has changed.
 */
export function NavigationProgress() {
  const url = `${usePathname()}?${useSearchParams().toString()}`;
  // The URL the visitor was on when they clicked; null when nothing is loading.
  const [from, setFrom] = useState<string | null>(null);
  const state = from === null ? "idle" : from === url ? "loading" : "done";

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const next = new URL(a.href, window.location.href);
      if (next.origin !== window.location.origin) return;
      // Files (PDFs, receipts) open without a page change.
      if (next.pathname.startsWith("/api/") || /\.(pdf|png|jpe?g)$/i.test(next.pathname)) return;
      if (next.pathname === window.location.pathname && next.search === window.location.search) return;
      setFrom(`${window.location.pathname}?${window.location.search.slice(1)}`);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // Never leave the bar running if a navigation is abandoned.
  useEffect(() => {
    if (state !== "loading") return;
    const t = setTimeout(() => setFrom(null), SAFETY_MS);
    return () => clearTimeout(t);
  }, [state]);

  return (
    <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5" data-state={state}>
      <div className="nav-progress h-full bg-gradient-to-r from-brand-500 via-brand-600 to-spark-500 shadow-[0_0_8px_rgba(34,165,101,0.6)]" />
    </div>
  );
}

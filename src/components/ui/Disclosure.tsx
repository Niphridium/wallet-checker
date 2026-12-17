import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";

type DisclosureProps = { summary: ReactNode; count?: number; defaultOpen?: boolean; tone?: "plain" | "panel"; children: ReactNode };

/** Оформленный <details>: работает без скриптов. */
export function Disclosure({ summary, count, defaultOpen, tone = "plain", children }: DisclosureProps) {
  return (
    <details open={defaultOpen} className={`[&[open]>summary>svg]:rotate-90 ${tone === "panel" ? "rounded-md border border-rule bg-surface px-4 sm:px-5" : ""}`}>
      <summary className="flex tap cursor-pointer list-none items-center gap-2 font-medium [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-soft" />
        {summary}
        {count !== undefined && <span className="font-normal text-ink-mute tabular-nums">{count}</span>}
      </summary>
      <div className="pb-4">{children}</div>
    </details>
  );
}

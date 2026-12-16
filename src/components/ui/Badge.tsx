import type { ReactNode } from "react";
import { getDict, type Lang } from "@/lib/i18n";
import { RISK } from "@/lib/ui/palette";

const TONE = {
  neutral: "bg-surface-2 text-ink-soft",
  safe: "bg-safe-tint text-safe-text",
  warn: "bg-warn-tint text-warn-text",
  danger: "bg-danger-tint text-danger-text",
  unknown: "bg-unknown-tint text-unknown-text",
  brand: "bg-brand-tint text-brand",
} as const;

export function Badge({ tone = "neutral", children }: { tone?: keyof typeof TONE; children: ReactNode }) {
  return <span className={`type-caption inline-flex items-center gap-1 rounded-full px-2 py-1 ${TONE[tone]}`}>{children}</span>;
}

type RiskBadgeProps = { level: keyof typeof RISK; lang: Lang; size?: "md" | "sm" };

/** Единственный способ показать уровень риска: точка и слово. */
export function RiskBadge({ level, lang, size = "md" }: RiskBadgeProps) {
  const d = getDict(lang);
  const { fill, tint, text } = RISK[level];
  return (
    <span className={`inline-flex items-center gap-2 rounded-full text-sm font-medium ${size === "md" ? "px-3 py-1" : "px-2"}`} style={{ backgroundColor: tint, color: text }}>
      <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: fill }} />
      {level === "unknown" ? d.report.tabVerdict.insufficient : d.level[level]}
    </span>
  );
}

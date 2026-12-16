import type { Lang } from "@/lib/i18n";
import { BRAND } from "@/lib/site/config";

/** Знак: три засечки шкалы риска. */
export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" aria-hidden className="shrink-0">
      <rect x="1" y="13" width="5" height="8" rx="1.5" fill="var(--safe)" />
      <rect x="8.5" y="8" width="5" height="13" rx="1.5" fill="var(--warn)" />
      <rect x="16" y="2" width="5" height="19" rx="1.5" fill="var(--danger)" />
    </svg>
  );
}

export function BrandName({ lang }: { lang: Lang }) {
  return <span className="whitespace-nowrap">{BRAND.name[lang]}</span>;
}

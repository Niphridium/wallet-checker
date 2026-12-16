import type { Lang } from "@/lib/i18n";
import { BRAND } from "@/lib/site/config";

/** Знак Nexus: три узла графа, соединённые двумя линиями; узлы — в цветах шкалы риска. */
export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <path d="M5 17.5 12 6l7 8" fill="none" stroke="var(--brand)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="5" cy="17.5" r="3.5" fill="var(--safe)" />
      <circle cx="12" cy="6" r="3.5" fill="var(--warn)" />
      <circle cx="19" cy="14" r="3.5" fill="var(--danger)" />
    </svg>
  );
}

export function BrandName({ lang }: { lang: Lang }) {
  return <span className="whitespace-nowrap" translate="no">{BRAND.name[lang]}</span>;
}

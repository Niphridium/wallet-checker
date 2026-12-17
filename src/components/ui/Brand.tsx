import type { Lang } from "@/lib/i18n";
import { BRAND } from "@/lib/site/config";

/** Знак Nexus: четыре узла графа, связанные в букву N. Цвет — текущий цвет текста (светлый на капсуле, чёрный на бумаге). */
export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="shrink-0" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="6" cy="18" r="2.5" />
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
      <circle cx="18" cy="6" r="2.5" />
      <path d="M6 15.5v-7M7.77 7.77l8.46 8.46M18 15.5v-7" />
    </svg>
  );
}

export function BrandName({ lang }: { lang: Lang }) {
  return <span className="whitespace-nowrap" translate="no">{BRAND.name[lang]}</span>;
}

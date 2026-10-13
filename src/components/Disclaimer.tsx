import { getDict, type Lang } from "@/lib/i18n";

export function Disclaimer({ lang, className = "" }: { lang: Lang; className?: string }) {
  return <p className={`max-w-[68ch] text-xs leading-relaxed text-ink-soft ${className}`}>{getDict(lang).site.disclaimer}</p>;
}

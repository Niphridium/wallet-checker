import { getDict, type Lang } from "@/lib/i18n";

/** Оговорка: отчёт информационный и не заменяет комплаенс-заключение. */
export function Disclaimer({ lang }: { lang: Lang }) {
  return <p className="type-small max-w-sm text-ink-soft">{getDict(lang).site.disclaimer}</p>;
}

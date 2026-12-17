import type { Lang } from "@/lib/i18n";
import { BRAND } from "@/lib/site/config";
import { MARK_LINKS, MARK_NODES, WORDMARK, WORDMARK_BOX } from "@/lib/site/mark";

/** Знак: последний узел пути — жёлтый, как найденный ответ в графе. */
export function BrandMark() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden className="shrink-0" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      {MARK_NODES.map(([cx, cy], index) => <circle key={index} cx={cx} cy={cy} r="2.5" className={index === 3 ? "fill-signal" : undefined} />)}
      <path d={MARK_LINKS} />
    </svg>
  );
}

/** Слово бренда. Высота — по кеглю строки, цвет — текущий. */
export function BrandName({ lang }: { lang: Lang }) {
  const { x, y, width, height } = WORDMARK_BOX;
  return <svg role="img" aria-label={BRAND.name[lang]} viewBox={`${x} ${y} ${width} ${height}`} className="h-[0.74em] w-auto shrink-0" fill="currentColor"><path d={WORDMARK} /></svg>;
}

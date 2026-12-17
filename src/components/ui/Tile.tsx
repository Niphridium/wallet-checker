import Link from "next/link";
import type { ReactNode } from "react";
import type { Tone } from "@/lib/ui/palette";

/** Фон плитки по правилу трёх цветов (docs/UI-RULES.ru.md): серый тон — белая плитка, красный — светло-красная. */
const TONE: Record<Tone, string> = {
  neutral: "bg-surface", progress: "bg-progress-tint", attention: "bg-warn-tint", done: "bg-ok-bg", negative: "bg-danger-tint", critical: "bg-danger-tint",
};

type TileProps = {
  /** Цвет того, что плитка считает. При нуле или без данных («—») плитка белая: красить нечего. */
  tone: Tone;
  /** Что считаем: «Ждут вас». */
  label: string;
  /** Большая цифра. */
  value: ReactNode;
  /** Строка под цифрой: «новые задачи». */
  caption?: string;
  /** Значок 16 px в белом круге справа; у выбранной плитки вместо него ✓. */
  icon: ReactNode;
  /** Плитка — фильтр: выбранная обведена чёрным кольцом 2 px. */
  selected?: boolean;
} & ({ href: string; onSelect?: never } | { href?: never; onSelect: () => void });

/**
 * Плитка-фильтр «Стеклянного пульта»: фон по тону, подпись, значок в круге, большая цифра; ссылка (aria-current) или кнопка (aria-pressed).
 * Под мышью плитка чуть кренится от скорости указателя и выравнивается пружиной (data-tilt; motion.css, переход 9).
 */
export function Tile({ tone, label, value, caption, icon, selected = false, ...target }: TileProps) {
  const shown = value === 0 || value === "0" || value === "—" ? "neutral" : tone;
  const className = `flex min-h-28 w-full min-w-0 cursor-pointer flex-col justify-between gap-1.5 rounded-card p-3 pl-3.5 text-left text-ink transition-[translate,box-shadow] duration-150 `
    + `motion-safe:hover:-translate-y-0.75 sm:min-h-31 sm:p-3.5 sm:pl-4.5 ${TONE[shown]} ${selected ? "shadow-[inset_0_0_0_2px_var(--ink)]" : "hover:shadow-card"}`;
  const content = <>
    <span className="flex w-full items-start justify-between gap-2">
      <span className="min-w-0 text-sm leading-snug font-bold wrap-anywhere">{label}</span>
      <span aria-hidden className={`grid size-7.5 shrink-0 place-items-center rounded-full [&>svg]:size-4 ${shown === "neutral" ? "bg-neutral-tint" : "bg-surface"}`}>
        {selected
          ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
          : icon}
      </span>
    </span>
    <span className="grid gap-0.5">
      <span className="type-number">{value}</span>
      {caption && <span className="type-small font-medium">{caption}</span>}
    </span>
  </>;
  if (target.href !== undefined)
    return <Link href={target.href} aria-current={selected ? "true" : undefined} data-tilt="" className={className}>{content}</Link>;
  return <button type="button" aria-pressed={selected} onClick={target.onSelect} data-tilt="" className={className}>{content}</button>;
}

/** Ряд плиток: на телефоне две колонки, шире — сколько поместится (от 160 px). */
export function TileGrid({ label, children }: { label: string; children: ReactNode }) {
  return <div role="group" aria-label={label} className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] sm:gap-4">{children}</div>;
}

import Link from "next/link";
import type { ReactNode } from "react";
import type { Tone } from "@/lib/ui/palette";

/** Плитка по правилу трёх цветов (docs/UI-RULES.ru.md): тон красит цифру и значок, поверхность у всех плиток одна. */
const TONE: Record<Tone, string> = {
  neutral: "text-ink",
  progress: "text-progress",
  attention: "text-warn-text",
  done: "text-ok",
  negative: "text-danger-text",
  critical: "text-danger-text",
};

type TileProps = {
  /** Цвет того, что плитка считает. При нуле или без данных («—») цифра обычная: красить нечего. */
  tone: Tone;
  /** Что считаем: «Ждут вас». */
  label: string;
  /** Большая цифра. */
  value: ReactNode;
  /** Строка под цифрой: «новые задачи». */
  caption?: string;
  /** Значок 16 px справа цвета тона; у выбранной плитки вместо него ✓. */
  icon: ReactNode;
  /** Плитка — фильтр: выбранная светлее и обведена линией цвета текста. */
  selected?: boolean;
} & ({ href: string; onSelect?: never } | { href?: never; onSelect: () => void });

/**
 * Плитка-фильтр: подпись, значок, большая цифра цвета тона; ссылка (aria-current) или кнопка (aria-pressed).
 * Под мышью плитка чуть кренится от скорости указателя и выравнивается пружиной (data-tilt; motion.css, переход 9).
 */
export function Tile({ tone, label, value, caption, icon, selected = false, ...target }: TileProps) {
  const shown = value === 0 || value === "0" || value === "—" ? "neutral" : tone;
  const className = "flex min-h-26 w-full min-w-0 cursor-pointer flex-col justify-between gap-2 rounded-md border p-3.5 text-left text-ink transition-[translate,background-color,border-color] duration-150 sm:p-4 "
    + (selected ? "border-ink bg-surface-2" : "border-rule bg-surface hover:border-control");
  const content = <>
    <span className="flex w-full items-start justify-between gap-2">
      <span className="min-w-0 text-sm leading-snug font-medium wrap-anywhere">{label}</span>
      <span aria-hidden className={`shrink-0 [&>svg]:size-4 ${selected ? "text-ink" : shown === "neutral" ? "text-ink-mute" : TONE[shown]}`}>
        {selected
          ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
          : icon}
      </span>
    </span>
    <span className="grid gap-0.5">
      <span className={`type-number ${TONE[shown]}`}>{value}</span>
      {caption && <span className="type-caption font-normal text-ink-soft">{caption}</span>}
    </span>
  </>;
  if (target.href !== undefined)
    return <Link href={target.href} aria-current={selected ? "true" : undefined} data-tilt="" className={className}>{content}</Link>;
  return <button type="button" aria-pressed={selected} onClick={target.onSelect} data-tilt="" className={className}>{content}</button>;
}

/** Ряд плиток: на телефоне две колонки, шире — сколько поместится (от 160 px). */
export function TileGrid({ label, children }: { label: string; children: ReactNode }) {
  return <div role="group" aria-label={label} className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] sm:gap-3">{children}</div>;
}

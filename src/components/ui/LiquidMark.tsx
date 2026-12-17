"use client";

import { useId, useState } from "react";

/** Закладка 24 × 24 и волна шириной в два значка: сдвиг волны на половину её ширины незаметен, поэтому она бежит без шва. */
const BOOKMARK = "M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z";
const WAVE = "M0 2q3-2.5 6 0t6 0 6 0 6 0 6 0 6 0 6 0 6 0V26H0z";

/**
 * Значок «сохранено» (motion.css, переход 10): закладка, которую снизу вверх заливает жидкость с бегущей волной, в конце
 * значок чуть подпрыгивает. Жидкость зелёная: «сохранено» — выполненное дело (правило трёх цветов), оранжевая заливка
 * остаётся только у главной кнопки. `filled` — сохранено. Движение играет, только когда состояние сменилось на глазах:
 * значок, который уже был заполнен при появлении, стоит спокойно. Значок украшает подпись кнопки и скрыт от программ чтения.
 */
export function LiquidMark({ filled, className = "size-4.5" }: { filled: boolean; className?: string }) {
  const id = useId();
  const [seen, setSeen] = useState(filled);
  const [moved, setMoved] = useState(false);
  if (seen !== filled) {
    setSeen(filled);
    setMoved(true);
  }
  return <span aria-hidden data-filled={filled ? "" : undefined} data-moved={moved ? "" : undefined} className="inline-flex shrink-0">
    <svg className={`wc-liquid-mark ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <defs><clipPath id={id}><path d={BOOKMARK} /></clipPath></defs>
      <g clipPath={`url(#${id})`}>
        <g className="wc-liquid-level"><path className="wc-liquid-wave fill-ok" stroke="none" d={WAVE} /></g>
      </g>
      <path d={BOOKMARK} />
    </svg>
  </span>;
}

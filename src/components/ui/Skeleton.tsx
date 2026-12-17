"use client";

import { useState, type ReactNode } from "react";
import { motionAllowed } from "@/components/ui/Motion";

/** Ширины полос по строкам: скелет не выглядит как ровная решётка. */
const WIDTHS = [["w-2/5", "w-1/4"], ["w-1/2", "w-1/5"], ["w-1/3", "w-1/4"], ["w-3/5", "w-1/6"]] as const;

/**
 * Загрузка блока (3.8): серые полосы по форме будущих строк и текст для программы чтения с экрана.
 * `rows` — сколько строк ждём; строка — пилюля источника, две полосы текста и подпись справа, как у строки списка.
 * По полосам идёт светлая волна, только когда движение разрешено (motion.css, переход 5).
 */
export function Skeleton({ label, rows = 3 }: { label: string; rows?: number }) {
  return <div role="status" className="grid gap-0">
    <span className="sr-only">{label}</span>
    {Array.from({ length: rows }, (_, index) => <div key={index} aria-hidden className="flex min-h-17 items-center gap-4 border-t border-rule py-3.5 first:border-t-0">
      <span className="wc-bone h-6.5 w-18 shrink-0 rounded-full" />
      <span className="grid min-w-0 flex-1 gap-2">
        <span className={`wc-bone h-3.5 rounded-full ${WIDTHS[index % WIDTHS.length][0]}`} />
        <span className={`wc-bone h-3 rounded-full ${WIDTHS[index % WIDTHS.length][1]}`} />
      </span>
      <span className="wc-bone h-3 w-20 shrink-0 rounded-full max-sm:hidden" />
    </div>)}
  </div>;
}

/**
 * Передача от скелета к содержимому (motion.css, переход 5): когда данные пришли, содержимое проявляется на месте скелета,
 * а скелет гаснет поверх него — блок не мигает и не прыгает. Высоту задаёт то, что сейчас в потоке: сначала скелет, затем содержимое.
 * Содержимое появляется в дереве один раз: после передачи с него только снимается класс, поэтому его состояние и эффекты не сбрасываются.
 */
export function Handoff({ loading, skeleton, children }: { loading: boolean; skeleton: ReactNode; children: ReactNode }) {
  const [phase, setPhase] = useState<"loading" | "handoff" | "done">(loading ? "loading" : "done");
  // Смена состояния во время отрисовки: без лишнего кадра между «загрузка» и «передача».
  if (loading && phase !== "loading") setPhase("loading");
  if (!loading && phase === "loading") setPhase(typeof window !== "undefined" && motionAllowed() ? "handoff" : "done");
  if (phase === "loading") return <>{skeleton}</>;
  return <div className="relative">
    <div className={phase === "handoff" ? "wc-handoff-in" : undefined}>{children}</div>
    {phase === "handoff" && <div aria-hidden inert className="wc-handoff-out pointer-events-none absolute inset-0 overflow-hidden"
      onAnimationEnd={() => setPhase("done")}>{skeleton}</div>}
  </div>;
}

"use client";

import { Ellipsis } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/Button";
import { motionAllowed } from "@/components/ui/Motion";
import { menuOrigin } from "@/lib/ui/motion";

type MoreMenuProps = {
  /** Подпись тихой пилюли «⋯ Ещё»; при своей кнопке (summary) — её aria-label. */
  label: string;
  children: ReactNode;
  /** Своя кнопка вместо «⋯ Ещё», например круглая буква учётной записи; её классы — summaryClassName. */
  summary?: ReactNode;
  summaryClassName?: string;
};

/** Ширина списка: w-64, но не шире экрана без полей 16 px (те же числа, что в классах списка). */
const listWidth = () => Math.min(256, window.innerWidth - 32);

/**
 * Меню «Ещё» (правило 13): родной <details>. Enter и пробел открывают, Esc закрывает и возвращает фокус,
 * стрелки ходят по пунктам, щелчок вне меню и выбор пункта закрывают его. Пункты — Button или ButtonLink с variant="quiet".
 * Список раскрывается из своей кнопки: растёт от её центра (motion.css, переход 7).
 */
export function MoreMenu({ label, children, summary, summaryClassName }: MoreMenuProps) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<"left" | "right">("right");

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) menu.current?.removeAttribute("open");
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  // Список открывается под кнопкой и не выходит за край экрана: если слева места мало, прижимаем его к левому краю кнопки.
  const sideOf = (details: HTMLElement) => details.getBoundingClientRect().right < 288 ? "left" as const : "right" as const;

  function toggle() {
    const details = menu.current;
    if (!details) return;
    setOpen(details.open);
    if (details.open) setSide(sideOf(details));
  }

  /**
   * Нажатие на кнопку закрытого меню (мышь, Enter или пробел): сторона и точка роста известны до того, как список появится,
   * поэтому первый же кадр идёт из центра кнопки. Анимация — Web Animations: она играет при каждом открытии.
   */
  function grow() {
    const details = menu.current, list = details?.querySelector<HTMLElement>("[data-menu-list]"), trigger = details?.querySelector("summary");
    if (!details || !list || !trigger) return;
    const next = sideOf(details), box = details.getBoundingClientRect(), width = listWidth();
    setSide(next);
    list.style.transformOrigin = menuOrigin(trigger.getBoundingClientRect(), { left: next === "right" ? box.right - width : box.left, top: box.bottom, width, height: 0 });
    if (motionAllowed()) list.animate([{ opacity: 0, transform: "scale(0.9) translateY(-4px)" }, { opacity: 1, transform: "none" }],
      { duration: 170, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
  }

  function items() {
    return [...(menu.current?.querySelectorAll<HTMLElement>("[data-menu-list] a, [data-menu-list] button:not(:disabled)") ?? [])];
  }

  function keys(event: KeyboardEvent<HTMLDetailsElement>) {
    const details = menu.current;
    if (!details?.open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      details.removeAttribute("open");
      details.querySelector("summary")?.focus();
      return;
    }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    list[index < 0 ? (step > 0 ? 0 : list.length - 1) : (index + step + list.length) % list.length]?.focus();
  }

  return (
    <details ref={menu} className="relative" onToggle={toggle} onKeyDown={keys}
      onClick={event => {
        const target = event.target as HTMLElement;
        if (target.closest("[data-menu-list] a, [data-menu-list] button")) menu.current?.removeAttribute("open");
        else if (target.closest("summary") && !menu.current?.open) grow();
      }}>
      {summary === undefined
        ? <summary className={`${buttonClass("quiet", "sm")} list-none pr-4 pl-3 [&::-webkit-details-marker]:hidden`}>
          <Ellipsis aria-hidden className="size-5" />{label}
        </summary>
        : <summary aria-label={label} className={`cursor-pointer list-none [&::-webkit-details-marker]:hidden${summaryClassName ? ` ${summaryClassName}` : ""}`}>{summary}</summary>}
      <div data-menu-list className={`absolute top-full z-40 mt-2 flex w-64 max-w-[calc(100vw-2rem)] flex-col gap-0.5 rounded-md border border-rule bg-surface p-1.5 text-ink shadow-pop ${side === "right" ? "right-0" : "left-0"} [&>*]:w-full [&>*]:justify-start [&>*]:text-left`}>
        {children}
      </div>
    </details>
  );
}

"use client";

import { Ellipsis } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/Button";
import { motionAllowed } from "@/components/ui/Motion";
import { menuOrigin } from "@/lib/ui/motion";

type MoreMenuProps = {
  /** Подпись тихой кнопки «⋯ Ещё»; при своей кнопке (summary) — её aria-label. */
  label: string;
  children: ReactNode;
  /** Своя кнопка вместо «⋯ Ещё», например круглая буква учётной записи; её классы — summaryClassName. */
  summary?: ReactNode;
  summaryClassName?: string;
};

/**
 * Ставит список под кнопку: по её правому краю, а где слева нет места — по левому. Если не помещается и так,
 * сдвигает его, чтобы до края экрана осталось 16 px. Ширина — w-64, но не шире экрана (те же числа, что в классах списка).
 */
function place(details: HTMLElement, list: HTMLElement) {
  const edge = 16, width = Math.min(256, window.innerWidth - 2 * edge), box = details.getBoundingClientRect();
  const left = box.right - width >= edge ? box.right - width : Math.min(box.left, window.innerWidth - edge - width);
  list.style.right = "auto";
  list.style.left = `${left - box.left}px`;
  return { left, top: box.bottom, width, height: 0 };
}

/**
 * Меню «Ещё» (правило 13): родной <details>. Enter и пробел открывают, Esc закрывает и возвращает фокус,
 * стрелки ходят по пунктам, щелчок вне меню и выбор пункта закрывают его. Пункты — Button или ButtonLink с variant="quiet".
 * Список раскрывается из своей кнопки: растёт от её центра (motion.css, переход 7).
 */
export function MoreMenu({ label, children, summary, summaryClassName }: MoreMenuProps) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) menu.current?.removeAttribute("open");
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function toggle() {
    const details = menu.current, list = details?.querySelector<HTMLElement>("[data-menu-list]");
    if (!details || !list) return;
    setOpen(details.open);
    if (details.open) place(details, list);
  }

  /**
   * Нажатие на кнопку закрытого меню (мышь, Enter или пробел): место и точка роста известны до того, как список появится,
   * поэтому первый же кадр идёт из центра кнопки. Анимация — Web Animations: она играет при каждом открытии.
   */
  function grow() {
    const details = menu.current, list = details?.querySelector<HTMLElement>("[data-menu-list]"), trigger = details?.querySelector("summary");
    if (!details || !list || !trigger) return;
    list.style.transformOrigin = menuOrigin(trigger.getBoundingClientRect(), place(details, list));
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
        ? <summary className={`${buttonClass("quiet", "sm")} list-none pr-3 pl-2.5 [&::-webkit-details-marker]:hidden`}>
          <Ellipsis aria-hidden className="size-4.5" />{label}
        </summary>
        : <summary aria-label={label} className={`cursor-pointer list-none [&::-webkit-details-marker]:hidden${summaryClassName ? ` ${summaryClassName}` : ""}`}>{summary}</summary>}
      <div data-menu-list className="absolute top-full right-0 z-40 mt-2 flex w-64 max-w-[calc(100vw-2rem)] flex-col gap-0.5 rounded-md border border-rule bg-surface p-1 text-ink shadow-pop [&>*]:w-full [&>*]:justify-start [&>*]:text-left">
        {children}
      </div>
    </details>
  );
}

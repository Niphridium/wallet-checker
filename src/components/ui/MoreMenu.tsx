"use client";

import { Ellipsis } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { buttonClass } from "@/components/ui/Button";

type MoreMenuProps = {
  /** Подпись тихой пилюли «⋯ Ещё»; при своей кнопке (summary) — её aria-label. */
  label: string;
  children: ReactNode;
  /** Своя кнопка вместо «⋯ Ещё», например круглая буква учётной записи; её классы — summaryClassName. */
  summary?: ReactNode;
  summaryClassName?: string;
};

/**
 * Меню «Ещё» (правило 13): родной <details>. Enter и пробел открывают, Esc закрывает и возвращает фокус,
 * стрелки ходят по пунктам, щелчок вне меню и выбор пункта закрывают его. Пункты — Button или ButtonLink с variant="quiet".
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

  function toggle() {
    const details = menu.current;
    if (!details) return;
    setOpen(details.open);
    // Список открывается под кнопкой и не выходит за край экрана: если слева места мало, прижимаем его к левому краю кнопки.
    if (details.open) setSide(details.getBoundingClientRect().right < 288 ? "left" : "right");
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
      onClick={event => { if ((event.target as HTMLElement).closest("[data-menu-list] a, [data-menu-list] button")) menu.current?.removeAttribute("open"); }}>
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

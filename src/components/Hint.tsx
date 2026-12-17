"use client";

import { CircleHelp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";

/**
 * Кнопка «?» 44 px: показывает пояснение простым языком. Окно не выходит за край экрана; Esc, нажатие вне и уход фокуса закрывают его.
 * Окно раскрывается из центра кнопки (wc-pop; motion.css, переход 7).
 */
export function Hint({ text, label }: { text: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    // iOS не переводит фокус на кнопку при касании, поэтому одного onBlur мало.
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  function toggle() {
    const left = box.current?.getBoundingClientRect().left ?? 0;
    // Окно 16rem (не шире экрана без полей 20 px) начинается у кнопки и сдвигается влево ровно настолько, чтобы влезть.
    const width = Math.min(256, window.innerWidth - 40);
    setShift(Math.max(0, Math.min(left - 20, left + width - (window.innerWidth - 20))));
    setOpen((value) => !value);
  }

  return (
    <span ref={box} className="relative inline-flex">
      <Button variant="quiet" size="sm" aria-expanded={open} aria-label={label} onClick={toggle} onBlur={() => setOpen(false)} className="w-11 shrink-0">
        <CircleHelp aria-hidden className="size-4 shrink-0" />
      </Button>
      <span role="status">
        {open && (
          <span style={{ left: -shift, transformOrigin: `${shift + 22}px 0` }}
            className="wc-pop absolute top-full z-20 mt-1 block w-64 max-w-[calc(100vw-2.5rem)] rounded-md border border-rule bg-surface p-3 text-left text-sm font-normal text-ink shadow-pop">
            {text}
          </span>
        )}
      </span>
    </span>
  );
}

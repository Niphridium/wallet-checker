"use client";

import { useEffect, useId, useState } from "react";

/** Термин с пояснением: нажатие на «?» раскрывает объяснение простым языком. */
export function Hint({ children, text, label }: { children: React.ReactNode; text: string; label: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  // закрывать по Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <span className="relative inline">
      {children}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        onBlur={() => setOpen(false)}
        className="ml-1 inline-flex size-4 translate-y-[-1px] items-center justify-center rounded-full border border-rule align-middle text-[10px] leading-none text-ink-soft transition-colors hover:border-ink-soft hover:text-ink"
      >
        ?
      </button>
      {open && (
        <span id={id} role="note" className="absolute left-0 top-full z-20 mt-1.5 block w-64 max-w-[80vw] rounded-lg bg-surface-2 px-3 py-2 text-xs font-normal leading-relaxed text-ink shadow-[0_0_0_1px_var(--rule),0_12px_32px_-12px_rgb(0_0_0/0.8)]">
          {text}
        </span>
      )}
    </span>
  );
}

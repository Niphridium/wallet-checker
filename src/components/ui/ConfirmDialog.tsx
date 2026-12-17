"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { HoldButton } from "@/components/ui/HoldButton";
import { useReducedMotion } from "@/components/ui/Motion";
import type { Lang } from "@/lib/i18n";

type ConfirmDialogProps = {
  open: boolean; title: string; children?: ReactNode; confirmLabel: string; cancelLabel: string; busy?: boolean;
  onConfirm: () => void; onCancel: () => void;
} & (
  /** Опасное действие: красную кнопку нужно удержать около секунды; `lang` — язык подсказки под кнопками. */
  | { tone?: "danger"; lang: Lang }
  /** `primary`: a change that needs its details asked in the window but destroys nothing, such as returning a case to work. */
  | { tone: "primary"; lang?: Lang }
);

/**
 * Подтверждение опасного действия (правило 14): родной <dialog>, в заголовке назван предмет.
 * Фокус сначала на «Отмена»; Esc и «Отмена» закрывают окно без действия. Красную кнопку нужно удержать (HoldButton):
 * случайное нажатие ничего не меняет.
 */
export function ConfirmDialog({ open, title, children, confirmLabel, cancelLabel, busy, onConfirm, onCancel, tone = "danger", lang }: ConfirmDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const calm = useReducedMotion();
  const [nudged, setNudged] = useState(0);
  const hold = tone === "danger";
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  return (
    <dialog ref={dialog} aria-labelledby={id + "title"} onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}
      className="m-auto w-[min(28rem,calc(100%-2rem))] overscroll-contain rounded-card border border-rule bg-surface p-5 text-ink shadow-pop backdrop:bg-scrim/60 sm:p-6">
      <h2 id={id + "title"} className="type-h2 break-words">{title}</h2>
      {children && <div className="mt-2 text-ink-soft">{children}</div>}
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button autoFocus disabled={busy} onClick={onCancel}>{cancelLabel}</Button>
        {/* Кнопка удержания живёт, пока окно открыто: следующее открытие начинает с пустой заливки. */}
        {hold ? open && <HoldButton busy={busy} describedBy={calm ? undefined : id + "hold"} onConfirm={onConfirm} onShort={() => setNudged(count => count + 1)}>{confirmLabel}</HoldButton>
          : <Button variant={tone} loading={busy} onClick={onConfirm}>{confirmLabel}</Button>}
      </div>
      {hold && !calm && <p key={nudged} id={id + "hold"} data-nudged={nudged ? "" : undefined}
        className={`wc-hold-hint mt-3 text-right type-small ${nudged ? "font-medium text-ink" : "text-ink-soft"}`}>
        {lang === "ru" ? "Нажмите и удерживайте кнопку около секунды. С клавиатуры — пробел." : "Press and hold the button for about a second. On a keyboard, hold Space."}
      </p>}
    </dialog>
  );
}

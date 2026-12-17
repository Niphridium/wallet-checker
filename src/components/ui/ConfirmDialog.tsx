"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";

/**
 * Подтверждение опасного действия (правило 14): родной <dialog>, в заголовке назван предмет.
 * Фокус сначала на «Отмена»; Esc и «Отмена» закрывают окно без действия.
 */
export function ConfirmDialog({ open, title, children, confirmLabel, cancelLabel, busy, onConfirm, onCancel, tone = "danger" }: {
  open: boolean; title: string; children?: ReactNode; confirmLabel: string; cancelLabel: string; busy?: boolean;
  onConfirm: () => void; onCancel: () => void;
  /** `primary`: a change that needs its details asked in the window but destroys nothing, such as returning a case to work. */
  tone?: "danger" | "primary";
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  return (
    <dialog ref={dialog} aria-labelledby={id + "title"} onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}
      className="m-auto w-[min(28rem,calc(100%-2rem))] overscroll-contain rounded-card border border-rule bg-surface p-6 text-ink shadow-pop backdrop:bg-ink/40">
      <h2 id={id + "title"} className="type-h2 break-words">{title}</h2>
      {children && <div className="mt-2 text-ink-soft">{children}</div>}
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button autoFocus disabled={busy} onClick={onCancel}>{cancelLabel}</Button>
        <Button variant={tone} loading={busy} onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </dialog>
  );
}

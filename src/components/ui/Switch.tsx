"use client";

import { useState, type ReactNode } from "react";

type SwitchProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Подпись справа от переключателя. */
  children: ReactNode;
  disabled?: boolean;
  name?: string;
};

/**
 * Переключатель: role="switch" на родном флажке; дорожка серая (control) или оранжевая (brand), белая ручка; цель 44 px.
 * Ручка вытягивается под пальцем, едет с отскоком и сжимается у стенки (motion.css, переход 1). Сжатие идёт только после
 * нажатия человека: при загрузке страницы и при смене значения извне ручка просто встаёт на место.
 */
export function Switch({ checked, onChange, children, disabled, name }: SwitchProps) {
  const [moved, setMoved] = useState(false);
  return (
    <label className={`wc-switch-label inline-flex min-h-11 items-center gap-2.5 text-sm font-semibold text-ink ${disabled ? "cursor-not-allowed text-ink-mute" : "cursor-pointer"}`}>
      <input type="checkbox" role="switch" name={name} checked={checked} disabled={disabled}
        onChange={event => { setMoved(true); onChange(event.target.checked); }} className="peer sr-only" />
      <span aria-hidden data-moved={moved ? "" : undefined} className="wc-switch flex h-7 w-11.5 shrink-0 items-center rounded-full bg-control p-0.75 transition-colors duration-150 peer-checked:bg-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent peer-disabled:opacity-50 peer-checked:[&>span]:translate-x-4.5">
        <span className="wc-switch-knob size-5.5 rounded-full bg-surface shadow-[0_1px_3px_rgb(20_24_34/0.25)] transition-[translate] duration-150" />
      </span>
      {children}
    </label>
  );
}

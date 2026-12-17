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
 * Переключатель: role="switch" на родном флажке; дорожка серая (control) или цвета главной кнопки (brand); под палец цель 44 px.
 * Ручка вытягивается под пальцем, едет с отскоком и сжимается у стенки (motion.css, переход 1). Сжатие идёт только после
 * нажатия человека: при загрузке страницы и при смене значения извне ручка просто встаёт на место.
 */
export function Switch({ checked, onChange, children, disabled, name }: SwitchProps) {
  const [moved, setMoved] = useState(false);
  return (
    <label className={`wc-switch-label inline-flex tap items-center gap-2.5 text-sm font-medium text-ink ${disabled ? "cursor-not-allowed text-ink-mute" : "cursor-pointer"}`}>
      <input type="checkbox" role="switch" name={name} checked={checked} disabled={disabled}
        onChange={event => { setMoved(true); onChange(event.target.checked); }} className="peer sr-only" />
      <span aria-hidden data-moved={moved ? "" : undefined} className="wc-switch flex h-7 w-11.5 shrink-0 items-center rounded-full bg-control p-0.75 transition-colors duration-150 peer-checked:bg-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus peer-disabled:opacity-50 peer-checked:[&>span]:translate-x-4.5">
        <span className="wc-switch-knob size-5.5 rounded-full bg-paper transition-[translate] duration-150" />
      </span>
      {children}
    </label>
  );
}

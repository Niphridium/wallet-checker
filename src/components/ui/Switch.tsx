import type { ReactNode } from "react";

type SwitchProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Подпись справа от переключателя. */
  children: ReactNode;
  disabled?: boolean;
  name?: string;
};

/** Переключатель: role="switch" на родном флажке; дорожка серая (control) или оранжевая (brand), белая ручка; цель 44 px. */
export function Switch({ checked, onChange, children, disabled, name }: SwitchProps) {
  return (
    <label className={`inline-flex min-h-11 items-center gap-2.5 text-sm font-semibold text-ink ${disabled ? "cursor-not-allowed text-ink-mute" : "cursor-pointer"}`}>
      <input type="checkbox" role="switch" name={name} checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} className="peer sr-only" />
      <span aria-hidden className="flex h-7 w-11.5 shrink-0 items-center rounded-full bg-control p-0.75 transition-colors duration-150 peer-checked:bg-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent peer-disabled:opacity-50 peer-checked:[&>span]:translate-x-4.5">
        <span className="size-5.5 rounded-full bg-surface shadow-[0_1px_3px_rgb(20_24_34/0.25)] transition-[translate] duration-150" />
      </span>
      {children}
    </label>
  );
}

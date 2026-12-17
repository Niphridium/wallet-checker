import type { ReactNode } from "react";
import type { Chain } from "@/lib/risk/types";

/** Сегмент выбора: как ui/Tabs — дорожка с линией, выбранный вариант на плашке plate. */
const OPTION = "inline-flex min-h-7.5 shrink-0 cursor-pointer items-center whitespace-nowrap rounded-sm px-3 text-sm font-medium text-ink-soft pointer-coarse:min-h-11 "
  + "transition-colors duration-150 hover:text-ink has-checked:bg-plate has-checked:text-ink "
  + "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus";

/**
 * Выбор из двух-трёх вариантов внутри формы («Адрес · Хеш», «TRON · Bitcoin»): обычные radio под сегментами, поэтому работают
 * стрелки, Tab и чтение экрана. Подпись группы — `label` (видимая рядом или только для чтения экрана).
 */
export function Choice<T extends string>({ name, label, value, options, onChange }: {
  name: string; label: string; value: T; options: readonly { value: T; label: ReactNode }[]; onChange: (value: T) => void;
}) {
  return <span role="radiogroup" aria-label={label} className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-field border border-rule bg-surface-2 p-0.75 [scrollbar-width:none]">
    {options.map(option => <label key={option.value} className={OPTION}>
      <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} className="sr-only" />
      {option.label}
    </label>)}
  </span>;
}

/** Две сети проверки — для выбора сети в формах «Проверки» и «Отчётов». */
export const NETWORK_CHOICES: readonly { value: Chain; label: string }[] = [{ value: "tron", label: "TRON" }, { value: "bitcoin", label: "Bitcoin" }];

import Link from "next/link";
import type { AnchorHTMLAttributes, ComponentProps, ReactNode } from "react";

/**
 * primary — заливка brand: одна на экран. secondary — приподнятая поверхность с линией. quiet — без фона.
 * quietDanger — красная подпись без фона: пункты «Ещё», которые отклоняют, закрывают или удаляют.
 * danger — красная заливка: только кнопка подтверждения в окне.
 */
type Variant = "primary" | "secondary" | "quiet" | "quietDanger" | "danger";
/** md — 40 px, sm — 36 px, icon — квадрат 36 px только со значком (обязательно aria-label). Под палец все растут до 44 px. */
type Size = "md" | "sm" | "icon";

const VARIANT: Record<Variant, string> = {
  // Во время загрузки главная кнопка — дорожка «в работе» (правило трёх цветов), которую заливает полоса (PROGRESS), а не серая заглушка.
  primary: "border-transparent bg-brand text-brand-ink hover:bg-brand-hover disabled:bg-surface-2 aria-busy:disabled:bg-progress-tint aria-busy:disabled:text-ink",
  secondary: "border-rule bg-surface-2 text-ink hover:border-line-strong hover:bg-plate disabled:bg-surface-2",
  quiet: "border-transparent bg-transparent text-ink hover:bg-surface-2 disabled:bg-transparent",
  quietDanger: "border-transparent bg-transparent text-danger-text hover:bg-danger-tint disabled:bg-transparent",
  danger: "border-transparent bg-danger text-on-danger hover:brightness-110 disabled:bg-surface-2",
};
const SIZE: Record<Size, string> = {
  md: "min-h-10 px-4 text-md pointer-coarse:min-h-11", sm: "tap px-3 text-sm", icon: "size-9 shrink-0 p-0 pointer-coarse:size-11",
};
/**
 * Кнопка-прогресс (motion.css, переход 6): пока идёт запрос, под подписью растёт заливка — у primary оранжевая «в работе»,
 * у secondary и quiet серая. У красной её нет: подпись не читалась бы.
 */
const PROGRESS: Partial<Record<Variant, string>> = { primary: "bg-progress/25", secondary: "bg-plate", quiet: "bg-plate" };
/** Магнит (motion.css, переход 3): главная кнопка экрана чуть тянется к указателю мыши. Кнопка во всю ширину стоит на месте. */
const magnetic = (variant: Variant | undefined, fullWidth: boolean | undefined) => variant === "primary" && !fullWidth ? "" : undefined;

/** Классы кнопки: общие для Button, ButtonLink и ссылок, которые должны остаться обычным <a>. */
export function buttonClass(variant: Variant = "secondary", size: Size = "md") {
  return "inline-flex cursor-pointer items-center justify-center gap-2 rounded-field border font-medium transition-[color,background-color,border-color,filter,translate] duration-150 "
    + "motion-safe:active:translate-y-px disabled:cursor-not-allowed disabled:border-transparent disabled:text-ink-mute disabled:brightness-100 "
    + `${SIZE[size]} ${VARIANT[variant]}`;
}

type ButtonProps = {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  loadingLabel?: string;
  icon?: ReactNode;
  fullWidth?: boolean;
  type?: "button" | "submit";
} & Omit<ComponentProps<"button">, "type">;

export function Button({ variant, size, loading, loadingLabel, icon, fullWidth, type = "button", disabled, className, children, ...rest }: ButtonProps) {
  const progress = loading === undefined ? undefined : PROGRESS[variant ?? "secondary"];
  const classes = `${buttonClass(variant, size)}${fullWidth ? " w-full" : ""}${progress ? " relative isolate overflow-hidden" : ""}${className ? ` ${className}` : ""}`;
  return (
    <button data-magnetic={magnetic(variant, fullWidth)} {...rest} type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={classes}>
      {progress && <span aria-hidden className={`wc-progress pointer-events-none absolute inset-0 -z-10 ${progress}`} />}
      {loading === undefined ? <>{icon}{children}</> : (
        // Обе подписи занимают одну ячейку сетки: ширина кнопки не меняется во время загрузки.
        <span className="grid">
          <span className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-2${loading ? " invisible" : ""}`}>{icon}{children}</span>
          <span className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-2${loading ? "" : " invisible"}`}>
            <span aria-hidden className="size-4 shrink-0 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />
            {loadingLabel ?? children}
          </span>
        </span>
      )}
    </button>
  );
}

type ButtonLinkProps = {
  href: string;
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  fullWidth?: boolean;
  external?: boolean;
} & AnchorHTMLAttributes<HTMLAnchorElement>;

export function ButtonLink({ href, variant, size, icon, fullWidth, external, className, children, ...rest }: ButtonLinkProps) {
  const classes = `${buttonClass(variant, size)}${fullWidth ? " w-full" : ""}${className ? ` ${className}` : ""}`;
  if (external) return <a data-magnetic={magnetic(variant, fullWidth)} {...rest} href={href} target="_blank" rel="noreferrer" className={classes}>{icon}{children}</a>;
  return <Link data-magnetic={magnetic(variant, fullWidth)} {...rest} href={href} className={classes}>{icon}{children}</Link>;
}

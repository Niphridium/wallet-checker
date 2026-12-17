import Link from "next/link";
import type { AnchorHTMLAttributes, ComponentProps, ReactNode } from "react";

/**
 * quietDanger — красная подпись без фона: пункты «Ещё», которые отклоняют, закрывают или удаляют.
 * danger — красная заливка: только кнопка подтверждения в окне. nav — светлая кнопка на тёмной капсуле (☰ публичной шапки).
 */
type Variant = "primary" | "secondary" | "quiet" | "quietDanger" | "danger" | "nav";
/** md — 48 px, sm — 44 px, icon — круглая кнопка 44 × 44 только со значком (обязательно aria-label). */
type Size = "md" | "sm" | "icon";

const VARIANT: Record<Variant, string> = {
  primary: "border-transparent bg-brand text-brand-ink hover:bg-brand-hover",
  secondary: "border-line-strong bg-surface text-ink hover:border-control hover:bg-surface-2",
  quiet: "border-transparent bg-transparent text-ink hover:bg-surface-2",
  quietDanger: "border-transparent bg-transparent text-danger-text hover:bg-danger-tint",
  danger: "border-transparent bg-danger text-surface hover:brightness-90",
  nav: "border-transparent bg-on-nav/12 text-on-nav hover:bg-nav-chip",
};
const SIZE: Record<Size, string> = { md: "min-h-12 px-5 text-md", sm: "min-h-11 px-4 text-sm", icon: "size-11 shrink-0 p-0" };

/** Классы кнопки-пилюли: общие для Button, ButtonLink и ссылок, которые должны остаться обычным <a>. */
export function buttonClass(variant: Variant = "secondary", size: Size = "md") {
  return "inline-flex cursor-pointer items-center justify-center gap-2 rounded-full border font-bold transition-[color,background-color,border-color,filter,translate] duration-150 "
    + "motion-safe:active:translate-y-px disabled:cursor-not-allowed disabled:border-transparent disabled:bg-surface-2 disabled:text-ink-mute disabled:brightness-100 "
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
  const classes = `${buttonClass(variant, size)}${fullWidth ? " w-full" : ""}${className ? ` ${className}` : ""}`;
  return (
    <button {...rest} type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={classes}>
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
  if (external) return <a {...rest} href={href} target="_blank" rel="noreferrer" className={classes}>{icon}{children}</a>;
  return <Link {...rest} href={href} className={classes}>{icon}{children}</Link>;
}

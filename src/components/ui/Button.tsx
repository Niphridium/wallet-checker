import Link from "next/link";
import type { AnchorHTMLAttributes, ComponentProps, ReactNode } from "react";

type Variant = "primary" | "secondary" | "quiet" | "danger";
type Size = "md" | "sm";

const VARIANT: Record<Variant, string> = {
  primary: "border-transparent bg-brand text-brand-ink hover:bg-brand-hover active:bg-brand-hover",
  secondary: "border-control bg-surface text-ink hover:border-ink hover:bg-surface-2 active:bg-surface-2",
  quiet: "border-transparent text-brand hover:bg-surface-2 active:bg-surface-2",
  danger: "border-transparent bg-danger text-brand-ink hover:bg-danger-text active:bg-danger-text",
};
const SIZE: Record<Size, string> = { md: "px-5 text-base", sm: "px-3 text-sm" };

/** Классы кнопки: общие для Button, ButtonLink и ссылок, которые должны остаться обычным <a>. */
export function buttonClass(variant: Variant = "secondary", size: Size = "md") {
  return "inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded border font-medium transition-colors duration-150 "
    + "disabled:cursor-not-allowed disabled:border-rule disabled:bg-surface-2 disabled:text-ink-mute "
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

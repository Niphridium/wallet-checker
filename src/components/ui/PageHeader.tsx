import Link from "next/link";
import type { ReactNode } from "react";

type PageHeaderProps = {
  title: string;
  /** Одна строка: зачем эта страница. */
  purpose?: string;
  kicker?: string;
  back?: { href: string; label: string };
  /** Одна главная кнопка. */
  action?: ReactNode;
  /** Не больше двух вторых действий. */
  secondary?: ReactNode;
  tabs?: ReactNode;
};

/** Заголовок страницы с единственным h1 (24, на телефоне 21). На телефоне: назад → заголовок → назначение → главная кнопка → вторые → вкладки. */
export function PageHeader({ title, purpose, kicker, back, action, secondary, tabs }: PageHeaderProps) {
  return (
    <header className="mb-5 sm:mb-7">
      {back && (
        <Link href={back.href} className="-ml-2 mb-1.5 inline-flex tap items-center gap-2 rounded-field pr-3 pl-2 text-sm font-medium text-ink-soft transition-colors duration-150 hover:bg-surface-2 hover:text-ink">
          <span aria-hidden>←</span>{back.label}
        </Link>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          {kicker && <p className="type-kicker mb-2">{kicker}</p>}
          <h1 className="type-h1 text-balance break-words">{title}</h1>
          {purpose && <p className="type-body mt-1.5 max-w-prose text-ink-soft">{purpose}</p>}
        </div>
        {/* Телефон: главная кнопка первой и во всю ширину, вторые — строкой под ней. С 640 px главная справа. */}
        {(secondary || action) && <div className="flex flex-col gap-2 sm:shrink-0 sm:flex-row-reverse sm:items-center">
          {action}
          {secondary && <div className="flex flex-wrap items-center gap-2">{secondary}</div>}
        </div>}
      </div>
      {tabs && <div className="mt-5">{tabs}</div>}
    </header>
  );
}

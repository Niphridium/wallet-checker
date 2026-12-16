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

/** Заголовок страницы с единственным h1. На телефоне: назад → заголовок → назначение → действия → вкладки. */
export function PageHeader({ title, purpose, kicker, back, action, secondary, tabs }: PageHeaderProps) {
  return (
    <header className="mb-8">
      {back && (
        <Link href={back.href} className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm text-ink-soft transition-colors duration-150 hover:text-ink">
          <span aria-hidden>←</span>{back.label}
        </Link>
      )}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          {kicker && <p className="type-kicker mb-2">{kicker}</p>}
          <h1 className="type-h1 text-balance break-words">{title}</h1>
          {purpose && <p className="mt-2 text-ink-soft">{purpose}</p>}
        </div>
        {(secondary || action) && <div className="flex flex-wrap items-center gap-3 sm:shrink-0 sm:justify-end">{secondary}{action}</div>}
      </div>
      {tabs && <div className="mt-6">{tabs}</div>}
    </header>
  );
}

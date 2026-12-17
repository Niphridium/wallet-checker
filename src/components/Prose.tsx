import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

type ProseProps = {
  title: string;
  lede?: string;
  /** «Редакция от …», «Обновлено …» — строкой под заголовком. */
  updated?: string;
  back?: { href: string; label: string };
  /** Right column on a computer, sticky: the table of contents or the call to check an address. */
  aside?: ReactNode;
  /** Phone: the aside goes before the text (a table of contents); otherwise after it. */
  asideFirst?: boolean;
  /** false: the children bring their own cards (the guide list). */
  framed?: boolean;
  /** The text: .prose-wc blocks and tables. A white card on wider screens, plain on the phone. */
  children: ReactNode;
};

/** Текстовая страница (макет A): заголовок, текст в карточке 720 px, справа — оглавление или призыв проверить адрес. */
export function Prose({ title, lede, updated, back, aside, asideFirst, framed = true, children }: ProseProps) {
  return (
    <div className="mx-auto grid w-full max-w-site grid-cols-1 gap-6 px-4 pt-6 pb-16 sm:pt-10 lg:grid-cols-[minmax(0,45rem)_minmax(0,20rem)] lg:justify-between lg:gap-x-10">
      <header className="grid min-w-0 justify-items-start gap-3 lg:col-start-1">
        {back && (
          <Link href={back.href} className="-mt-2 inline-flex min-h-11 items-center gap-1.5 text-sm font-bold text-ink">
            <ArrowLeft aria-hidden className="size-4.5" />{back.label}
          </Link>
        )}
        {/* wrap-anywhere: a long word («конфиденциальности») breaks instead of widening the phone page. */}
        <h1 className="type-h1 text-balance wrap-anywhere">{title}</h1>
        {lede && <p className="max-w-160 text-lg text-pretty text-ink-soft">{lede}</p>}
        {updated && <p className="type-meta text-ink-soft">{updated}</p>}
      </header>
      {aside && (
        <aside className={`grid min-w-0 content-start gap-4 lg:sticky lg:top-6 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start${asideFirst ? "" : " max-lg:order-last"}`}>
          {aside}
        </aside>
      )}
      <article className={`min-w-0 wrap-break-word lg:col-start-1${framed ? " sm:rounded-window sm:border sm:border-rule sm:bg-surface sm:px-10 sm:pt-8 sm:pb-10 sm:shadow-card" : ""}`}>
        {children}
      </article>
    </div>
  );
}

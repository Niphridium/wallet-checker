import type { ReactNode } from "react";
import { PageHeader } from "@/components/ui/PageHeader";

type ProseProps = {
  title: string;
  lede?: string;
  /** «Редакция от …», «Обновлено …» — строкой под заголовком. */
  updated?: string;
  back?: { href: string; label: string };
  /** Текст оборачивается в .prose-wc на странице; таблицы DataTable стоят вне него. */
  children: ReactNode;
};

/** Текстовая страница: заголовок, дата, одна колонка шириной 64 знака. */
export function Prose({ title, lede, updated, back, children }: ProseProps) {
  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-10 sm:px-7 sm:py-14">
      {/* break-words: длинное слово («конфиденциальности» в h1) переносится, а не раздвигает страницу на телефоне. */}
      <div className="max-w-[64ch] break-words">
        <PageHeader title={title} purpose={lede} back={back} />
        {updated && <p className="-mt-6 mb-8 text-sm text-ink-mute">{updated}</p>}
        {children}
      </div>
    </div>
  );
}

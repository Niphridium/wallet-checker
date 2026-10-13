/** Обёртка для текстовых страниц: заголовок, дата, узкая колонка с типографикой. */
export function Prose({
  title,
  lede,
  updated,
  wide,
  children,
}: {
  title: string;
  lede?: string;
  updated?: string;
  /** Блок на всю ширину между заголовком и текстом (например, карточки тарифов) */
  wide?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <main className="relative mx-auto w-full max-w-6xl flex-1 overflow-x-clip px-5 py-12 sm:px-7 sm:py-16">
      <div className="glow -top-20 -right-32 h-80 w-80 bg-brand/20" aria-hidden />
      <header className="max-w-[60ch]">
        <h1 className="text-[2rem] leading-tight font-semibold tracking-[-0.02em] text-balance sm:text-[2.5rem]">{title}</h1>
        {lede && <p className="mt-4 text-lg leading-relaxed text-ink-soft">{lede}</p>}
        {updated && <p className="mt-3 text-sm text-ink-soft">{updated}</p>}
      </header>
      {wide && <div className="mt-10">{wide}</div>}
      <div className="prose-wc mt-10 max-w-[64ch]">{children}</div>
    </main>
  );
}

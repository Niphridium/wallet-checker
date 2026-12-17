import { Activity, Check, ChevronDown, Network, Shield, Snowflake, Tag } from "lucide-react";
import { connection } from "next/server";
import { Suspense } from "react";
import { AddressForm } from "@/components/AddressForm";
import { HeroVisual, PdfPreview } from "@/components/HeroVisual";
import { RecentChecks } from "@/components/RecentChecks";
import { RiskBadge } from "@/components/ui/Badge";
import { ButtonLink } from "@/components/ui/Button";
import { getDict, href, plural, type Lang } from "@/lib/i18n";
import { compactDate } from "@/lib/i18n/report";
import { langFrom } from "@/lib/i18n/params";
import { currentOfac } from "@/lib/ofac/runtime";
import { serif } from "../serif";

/** Иконки пяти проверок по id из словаря (словари — только текст). */
const CHECK_ICON = { sanctions: Shield, freeze: Snowflake, connections: Network, labels: Tag, behaviour: Activity } as const;

/** Главная: первый экран с полем, путём денег и примером отчёта, уровни, проверки, PDF и вопросы. */
export default async function Home({ params }: PageProps<"/[lang]">) {
  const lang = await langFrom(params);
  const d = getDict(lang);
  const h = d.home;
  return (
    <div className={`${serif.variable} mx-auto grid w-full max-w-site gap-14 px-4 pt-8 pb-16 sm:gap-18 sm:pt-12`}>
      <section aria-labelledby="home-title" className="flex flex-wrap items-center justify-between gap-x-16 gap-y-10">
        <div className="grid min-w-0 max-w-160 shrink grow basis-140 gap-7">
          <div className="grid gap-4">
            <ul className="flex flex-wrap gap-1.5">
              {h.kicker.map((tag) => <li key={tag} className="type-meta rounded-sm border border-rule bg-surface px-2 py-1 text-ink-soft">{tag}</li>)}
            </ul>
            <h1 id="home-title" className="type-display">{h.h1.text} <span className="text-signal">{h.h1.accent}</span></h1>
            <p className="max-w-140 text-lg text-ink-soft">{h.lede}</p>
          </div>
          <AddressForm lang={lang} />
          <Suspense fallback={null}>
            <OfacSummary lang={lang} />
          </Suspense>
          <RecentChecks lang={lang} />
        </div>
        <HeroVisual lang={lang} />
      </section>

      <section aria-labelledby="levels-title" className="grid gap-5">
        <h2 id="levels-title" className="type-section">{h.levelsTitle}</h2>
        <ul className="grid gap-4 md:grid-cols-3">
          {h.levels.map((l) => (
            <li key={l.level} className="grid content-start gap-3 rounded-card border border-rule bg-surface px-5.5 pt-5 pb-5.5">
              <h3 className="flex flex-wrap items-center justify-between gap-2">
                <span className="type-number">{l.range}</span>
                <RiskBadge level={l.level} size="sm" lang={lang} />
              </h3>
              <p className="text-md">{l.text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="checks-title" className="grid gap-5">
        <h2 id="checks-title" className="type-section">{h.checksTitle}</h2>
        <ul className="grid gap-x-6 rounded-card border border-rule bg-surface px-6 py-1.5 max-lg:divide-y max-lg:divide-rule lg:grid-cols-5">
          {h.checks.map((c) => {
            const Icon = CHECK_ICON[c.id];
            return (
              <li key={c.id} className="flex items-start gap-3 py-4.5">
                <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-ink-soft" />
                <span className="min-w-0">
                  <span className="type-h3 block">{c.title}</span>
                  <span className="type-small block text-ink-soft">{c.text}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="pdf-title" className="flex flex-wrap items-center justify-between gap-x-12 gap-y-8 rounded-card border border-rule bg-surface p-5 sm:p-10">
        <div className="grid min-w-0 max-w-130 shrink grow basis-90 gap-5.5">
          <div className="grid gap-2">
            <p className="type-kicker">{h.pdfKicker}</p>
            <h2 id="pdf-title" className="type-h1 text-balance">{h.pdfTitle}</h2>
          </div>
          <ul className="grid gap-3">
            {h.pdfBullets.map((t) => (
              <li key={t} className="flex items-start gap-2.5 text-md font-medium">
                <Check aria-hidden className="mt-0.5 size-4.5 shrink-0 text-ink-soft" strokeWidth={2.25} />
                {t}
              </li>
            ))}
          </ul>
          <div>
            <ButtonLink href={href("/about", lang)} size="sm">{h.pdfCta}</ButtonLink>
          </div>
        </div>
        <PdfPreview lang={lang} />
      </section>

      <section aria-labelledby="faq-title" className="flex flex-wrap items-start gap-x-10 gap-y-5">
        <h2 id="faq-title" className="type-section shrink grow basis-65">{h.faqTitle}</h2>
        <div className="min-w-0 shrink grow-3 basis-140 divide-y divide-rule rounded-card border border-rule bg-surface px-6 py-1">
          {h.faq.map((f) => (
            <details key={f.q} className="group">
              <summary className="flex min-h-15 cursor-pointer list-none items-center justify-between gap-4 py-3 text-base font-medium [&::-webkit-details-marker]:hidden">
                {f.q}
                <ChevronDown aria-hidden className="size-5 shrink-0 text-ink-soft motion-safe:transition-transform group-open:rotate-180" />
              </summary>
              <p className="max-w-[64ch] pb-4 text-ink-soft">{f.a}</p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Мелкая строка под формой: дата публикации и число адресов TRON и Bitcoin в действующем снимке OFAC. */
async function OfacSummary({ lang }: { lang: Lang }) {
  await connection();
  const [tron, bitcoin] = await Promise.all([currentOfac("tron"), currentOfac("bitcoin")]);
  // Нет числа или даты — строку не показываем, форма работает и без неё.
  if (!tron.count || !tron.publishDate) return null;
  const h = getDict(lang).home;
  return (
    <p className="type-small flex items-start gap-2 text-ink-soft">
      <Shield aria-hidden className="mt-px size-4 shrink-0" />
      <span>
        {h.ofacUpdated} <span className="font-mono">{compactDate(Date.parse(tron.publishDate), lang)}</span>
        {" · "}{h.ofacCounts(tron.count, plural(tron.count, h.ofacAddress, lang), bitcoin.count || undefined)}
      </span>
    </p>
  );
}

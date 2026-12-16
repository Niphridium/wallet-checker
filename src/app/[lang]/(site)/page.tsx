import { Activity, Check, Network, ShieldAlert, Snowflake, Tag } from "lucide-react";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { AddressForm } from "@/components/AddressForm";
import { HeroVisual } from "@/components/HeroVisual";
import { RecentChecks } from "@/components/RecentChecks";
import { RiskScale } from "@/components/RiskScale";
import { RiskBadge } from "@/components/ui/Badge";
import { BrandName } from "@/components/ui/Brand";
import { ButtonLink } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { Panel } from "@/components/ui/Panel";
import { fmtDate, fmtUsdt, getDict, href, type Lang } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { currentOfac } from "@/lib/ofac/runtime";

/** Иконки пяти проверок по id из словаря (словари — только текст). */
const CHECK_ICON = { sanctions: ShieldAlert, freeze: Snowflake, connections: Network, labels: Tag, behaviour: Activity } as const;

export default async function Home({ params }: PageProps<"/[lang]">) {
  const lang = await langFrom(params);
  const d = getDict(lang);
  const h = d.home;
  return (
    <>
      <section className="mx-auto grid w-full max-w-6xl gap-10 px-5 py-10 sm:px-7 lg:grid-cols-[minmax(0,1fr)_26rem] lg:items-center lg:gap-16 lg:py-16">
        <div className="min-w-0">
          <p className="type-kicker">{h.kicker}</p>
          <h1 className="type-display mt-3 text-balance">{h.h1}</h1>
          <p className="mt-4 max-w-[56ch] text-lg text-ink-soft">{h.lede}</p>
          <div className="mt-8 max-w-xl">
            <AddressForm lang={lang} />
          </div>
          <Suspense fallback={null}>
            <OfacSummary lang={lang} />
          </Suspense>
        </div>
        <HeroVisual lang={lang} />
      </section>

      <RecentChecks lang={lang} />

      <HomeSection id="levels" kicker={h.levelsKicker} title={h.levelsTitle}>
        <ul className="max-w-3xl divide-y divide-rule border-y border-rule">
          {h.levels.map((l) => (
            <li key={l.level} className="py-4 sm:grid sm:grid-cols-[15rem_minmax(0,1fr)] sm:gap-6">
              <div className="flex flex-wrap items-center gap-3">
                <RiskBadge level={l.level} lang={lang} />
                <span className="whitespace-nowrap text-ink-soft tabular-nums">{l.range}</span>
              </div>
              <p className="mt-2 sm:mt-0.5">{l.text}</p>
            </li>
          ))}
        </ul>
      </HomeSection>

      <HomeSection id="checks" kicker={h.checksKicker} title={h.checksTitle}>
        <ul className="max-w-3xl divide-y divide-rule border-y border-rule">
          {h.checks.map((c) => {
            const Icon = CHECK_ICON[c.id];
            return (
              <li key={c.id} className="flex gap-4 py-5">
                <Icon aria-hidden className="mt-0.5 size-6 shrink-0 text-brand" />
                <div className="min-w-0">
                  <h3 className="type-h3">{c.title}</h3>
                  <p className="mt-1 text-ink-soft">{c.text}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </HomeSection>

      <HomeSection id="how" kicker={h.howKicker} title={h.howTitle}>
        <ol className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {h.steps.map((s, i) => (
            <li key={s.title}>
              <span className="type-h1 text-accent tabular-nums">{i + 1}</span>
              <h3 className="type-h3 mt-2">{s.title}</h3>
              <p className="mt-1 text-ink-soft">{s.text}</p>
            </li>
          ))}
        </ol>
      </HomeSection>

      <HomeSection id="pdf" kicker={h.pdfKicker} title={h.pdfTitle}>
        <div className="grid gap-10 lg:grid-cols-2 lg:items-start">
          <div>
            <p className="max-w-[52ch] text-ink-soft">{h.pdfLede}</p>
            <ul className="mt-6 grid gap-3 sm:grid-cols-2">
              {h.pdfBullets.map((t) => (
                <li key={t} className="flex gap-3">
                  <Check aria-hidden className="mt-0.5 size-5 shrink-0 text-brand" />
                  {t}
                </li>
              ))}
            </ul>
            <ButtonLink href={href("/project", lang)} className="mt-8">{h.pdfCta}</ButtonLink>
          </div>
          <PdfSample lang={lang} />
        </div>
      </HomeSection>

      <HomeSection id="faq" kicker={h.faqKicker} title={h.faqTitle}>
        <div className="max-w-3xl divide-y divide-rule border-y border-rule">
          {h.faq.map((f) => (
            <Disclosure key={f.q} summary={f.q}>
              <p className="max-w-[64ch] pl-6 text-ink-soft">{f.a}</p>
            </Disclosure>
          ))}
        </div>
      </HomeSection>
    </>
  );
}

function HomeSection({ id, kicker, title, children }: { id: string; kicker: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} className="mx-auto w-full max-w-6xl px-5 sm:px-7">
      <div className="border-t border-rule py-12 sm:py-16">
        <p className="type-kicker">{kicker}</p>
        <h2 id={`${id}-title`} className="type-h2 mt-2 mb-8 text-balance">{title}</h2>
        {children}
      </div>
    </section>
  );
}

/** Макет первой страницы PDF: ровная панель с подписью «Пример». Иллюстрация, для экранного диктора скрыта. */
function PdfSample({ lang }: { lang: Lang }) {
  const d = getDict(lang);
  const m = d.home.pdfMock;
  const facts = [
    [m.firstSeen, fmtDate(Date.UTC(2021, 2, 5), lang)],
    [m.balance, fmtUsdt(212922805, lang)],
    [m.counterparties, "12"],
  ];
  return (
    <div aria-hidden className="w-full min-w-0 max-w-md lg:justify-self-end">
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink-soft">
          <span translate="no" className="font-medium text-ink"><BrandName lang={lang} /></span>
          <span>{m.label} · {m.reportNo}</span>
        </div>
        <p className="type-h3 mt-4">{d.verdict.sanctioned}</p>
        <div className="mt-3">
          <RiskScale score={100} lang={lang} />
        </div>
        {/* Телефон: подпись слева, значение справа; шире — три колонки, как в PDF. */}
        <dl className="mt-4 grid gap-2 border-t border-rule pt-4 text-sm sm:grid-cols-3 sm:gap-3">
          {facts.map(([label, value]) => (
            <div key={label} className="flex min-w-0 justify-between gap-3 sm:block">
              <dt className="text-ink-mute">{label}</dt>
              <dd className="shrink-0 font-medium tabular-nums sm:mt-1">{value}</dd>
            </div>
          ))}
        </dl>
        <p translate="no" className="type-mono mt-4 truncate text-ink-mute">SHA{"‑"}256 272cfe4558055e400718dbc9d566a010…</p>
      </Panel>
    </div>
  );
}

async function OfacSummary({ lang }: { lang: Lang }) {
  await connection();
  const ofac = await currentOfac("tron");
  // Нет числа или даты — строку не показываем, форма работает и без неё.
  if (!ofac.count || !ofac.publishDate) return null;
  return <p className="mt-6 text-sm text-ink-soft">{getDict(lang).home.ofacBase(ofac.count, fmtDate(Date.parse(ofac.publishDate), lang, "long"))}</p>;
}

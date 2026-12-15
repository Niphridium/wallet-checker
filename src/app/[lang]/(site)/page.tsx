import Image from "next/image";
import Link from "next/link";
import { AddressForm } from "@/components/AddressForm";
import { HeroVisual } from "@/components/HeroVisual";
import { RecentChecks } from "@/components/RecentChecks";
import { Reveal } from "@/components/Reveal";
import { fmtDate, fmtUsdt, getDict, href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { currentOfac } from "@/lib/ofac/runtime";
import { Suspense } from "react";
import { connection } from "next/server";

const CHECK_ICONS = ["/images/tpl/icon-blockchain.svg", "/images/tpl/chooseus-icon-1.svg", "/images/tpl/chooseus-icon-2.svg", "/images/tpl/chooseus-icon-3.svg"];
const STEP_ICONS = ["/images/tpl/icon-planning.svg", "/images/tpl/icon-prototype.svg", "/images/tpl/icon-refinement.svg", "/images/tpl/icon-support.svg"];
const LEVEL_ICONS = ["/images/tpl/peak-icon-1.svg", "/images/tpl/peak-icon-2.svg", "/images/tpl/peak-icon-3.svg"];
const LEVEL_COLORS = ["var(--safe)", "var(--warn)", "var(--danger)"];

export default async function Home({ params }: PageProps<"/[lang]">) {
  const lang = await langFrom(params);
  const d = getDict(lang);
  const h = d.home;
  return (
    <main className="flex-1 overflow-x-clip">
      {/* Hero */}
      <section className="relative">
        <div className="glow -top-40 -left-40 h-[28rem] w-[28rem] bg-brand/25" aria-hidden />
        <div className="mx-auto grid w-full max-w-6xl items-center gap-14 px-5 pt-12 pb-20 sm:px-7 lg:grid-cols-[1.05fr_0.95fr] lg:pt-20 lg:pb-28">
          <Reveal>
            <span className="inline-flex h-9 items-center rounded-full border border-brand/30 bg-brand-tint px-4 text-sm font-medium text-brand">
              {h.badge}
            </span>
            <h1 className="mt-5 text-[2.4rem] leading-[1.08] font-semibold tracking-[-0.02em] text-balance sm:text-6xl">
              {h.h1}
            </h1>
            <p className="mt-5 max-w-[56ch] text-lg leading-relaxed text-ink-soft">
              {h.lede}
            </p>
            <div className="mt-8">
              <AddressForm lang={lang} autoFocus showExamples />
            </div>
            <RecentChecks lang={lang} />
            <p className="mt-6 text-sm text-ink-soft">
              <Suspense fallback={null}><OfacSummary lang={lang} /></Suspense>
            </p>
          </Reveal>
          <div className="pb-8 lg:pb-0">
            <HeroVisual lang={lang} />
          </div>
        </div>
      </section>

      {/* Что проверяем */}
      <section className="relative py-20" id="checks">
        <div className="mx-auto w-full max-w-6xl px-5 sm:px-7">
          <Reveal>
            <p className="font-medium text-ink-soft">
              {h.checksKicker} <span className="text-brand">{h.checksKickerAccent}</span>
            </p>
            <h2 className="mt-3 max-w-[22ch] text-3xl font-semibold tracking-tight sm:text-5xl">{h.checksTitle}</h2>
          </Reveal>
          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {h.checks.map((c, i) => (
              <Reveal key={c.title} delay={i * 0.08}>
                <div className="glass h-full rounded-2xl p-6">
                  <span className="inline-flex size-12 items-center justify-center rounded-full bg-brand/15">
                    <Image src={CHECK_ICONS[i]} alt="" width={24} height={24} />
                  </span>
                  <h3 className="mt-5 text-xl font-medium">{c.title}</h3>
                  <p className="mt-2 text-ink-soft">{c.text}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Как это работает */}
      <section className="relative py-20" id="how">
        <div className="glow top-10 -right-40 h-[26rem] w-[26rem] bg-brand/20" aria-hidden />
        <div className="mx-auto w-full max-w-6xl px-5 sm:px-7">
          <Reveal className="text-center">
            <p className="font-medium text-ink-soft">
              {h.howKicker} <span className="text-brand">{h.howKickerAccent}</span>
            </p>
            <h2 className="mx-auto mt-3 max-w-[24ch] text-3xl font-semibold tracking-tight sm:text-5xl">{h.howTitle}</h2>
          </Reveal>
          <ol className="mt-14 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {h.steps.map((s, i) => (
              <Reveal key={s.title} delay={i * 0.1}>
                <li className="relative flex flex-col items-center text-center">
                  <span className="relative inline-flex size-20 items-center justify-center rounded-full bg-brand/15 backdrop-blur-sm">
                    <Image src={STEP_ICONS[i]} alt="" width={40} height={40} />
                    <span className="absolute -top-1 -right-1 inline-flex size-7 items-center justify-center rounded-full bg-brand text-xs font-bold text-brand-ink">
                      {i + 1}
                    </span>
                  </span>
                  <h3 className="mt-5 text-xl font-medium">{s.title}</h3>
                  <p className="mt-2 max-w-[30ch] text-ink-soft">{s.text}</p>
                </li>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>

      {/* Уровни риска */}
      <section className="relative py-20">
        <div className="mx-auto w-full max-w-6xl px-5 sm:px-7">
          <Reveal className="text-center">
            <p className="font-medium text-ink-soft">
              {h.levelsKicker} <span className="text-brand">{h.levelsKickerAccent}</span>
            </p>
            <h2 className="mx-auto mt-3 max-w-[24ch] text-3xl font-semibold tracking-tight sm:text-5xl">{h.levelsTitle}</h2>
          </Reveal>
          <Reveal delay={0.1}>
            <div
              className="relative mt-14 grid gap-10 overflow-hidden rounded-3xl border border-rule bg-surface/40 px-8 py-14 sm:grid-cols-3 sm:px-12"
              style={{ backgroundImage: "url(/images/tpl/perk-bg.png)", backgroundPosition: "center bottom", backgroundRepeat: "no-repeat", backgroundSize: "cover" }}
            >
              {h.levels.map((l, i) => (
                <div key={l.name} className="flex flex-col items-center text-center">
                  <span className="inline-flex size-16 items-center justify-center rounded-full bg-brand/20 backdrop-blur-sm">
                    <Image src={LEVEL_ICONS[i]} alt="" width={36} height={36} />
                  </span>
                  <span className="mt-5 h-2 w-14 rounded-full" style={{ background: LEVEL_COLORS[i] }} aria-hidden />
                  <h3 className="mt-3 text-2xl font-medium">{l.name}</h3>
                  <p className="mt-2 max-w-[30ch] text-ink-soft">{l.text}</p>
                </div>
              ))}
            </div>
          </Reveal>
        </div>
      </section>

      {/* PDF */}
      <section className="relative py-20">
        <div className="glow bottom-0 -left-32 h-80 w-80 bg-danger/20" aria-hidden />
        <div className="mx-auto grid w-full max-w-6xl items-center gap-12 px-5 sm:px-7 lg:grid-cols-2">
          <Reveal>
            <p className="font-medium text-ink-soft">
              {h.pdfKicker} <span className="text-brand">{h.pdfKickerAccent}</span>
            </p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-5xl">{h.pdfTitle}</h2>
            <p className="mt-5 max-w-[52ch] text-lg text-ink-soft">
              {h.pdfLede}
            </p>
            <ul className="mt-7 grid gap-3 sm:grid-cols-2">
              {h.pdfBullets.map((t) => (
                <li key={t} className="flex items-center gap-3 text-ink-soft">
                  <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-brand/20 text-brand">
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden><path d="M2.5 6.5l2.5 2.5 4.5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </span>
                  {t}
                </li>
              ))}
            </ul>
            <Link href={href("/project", lang)} className="mt-8 inline-flex h-12 items-center rounded-xl bg-brand px-6 font-semibold text-brand-ink transition-colors hover:bg-brand/85">
              {h.pdfCta}
            </Link>
          </Reveal>
          <Reveal delay={0.15}>
            <div className="glass mx-auto max-w-md rotate-[-2deg] rounded-2xl p-6 shadow-[0_30px_80px_-30px_rgb(0_0_0/0.8)]">
              <div className="flex items-center justify-between text-xs text-ink-soft">
                <span className="flex items-center gap-2 font-medium text-ink">
                  <span className="flex items-end gap-0.5" aria-hidden><span className="h-1.5 w-1 rounded-sm bg-safe" /><span className="h-2.5 w-1 rounded-sm bg-warn" /><span className="h-3.5 w-1 rounded-sm bg-danger" /></span>
                  {d.site.name}
                </span>
                <span>{h.pdfMock.reportNo}</span>
              </div>
              <div className="mt-4 rounded-xl bg-danger-tint p-4">
                <p className="text-lg leading-snug font-semibold">{d.verdict.sanctioned}</p>
                <div className="mt-3 flex h-1.5 overflow-hidden rounded-full"><span className="w-[35%] bg-safe/70" /><span className="w-[35%] bg-warn/70" /><span className="w-[30%] bg-danger/70" /></div>
              </div>
              <div className="mt-4 grid grid-cols-3 gap-3 text-xs">
                <div><p className="text-ink-soft">{h.pdfMock.firstSeen}</p><p className="mt-0.5 font-medium">{fmtDate(Date.UTC(2021, 2, 5), lang)}</p></div>
                <div><p className="text-ink-soft">{h.pdfMock.balance}</p><p className="mt-0.5 font-medium">{fmtUsdt(212922805, lang)}</p></div>
                <div><p className="text-ink-soft">{h.pdfMock.counterparties}</p><p className="mt-0.5 font-medium">12</p></div>
              </div>
              <div className="mt-4 space-y-2 border-t border-rule pt-3">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="flex items-center gap-2"><span className="size-1.5 rounded-full bg-ink-soft/50" /><span className="h-2 flex-1 rounded bg-ink-soft/15" /></div>
                ))}
              </div>
              <p className="mt-4 font-mono text-[10px] text-ink-soft">sha256 272cfe4558055e400718dbc9d566a010…</p>
            </div>
          </Reveal>
        </div>
      </section>

      {/* FAQ */}
      <section className="relative py-20 pb-28" id="faq">
        <div className="mx-auto w-full max-w-3xl px-5 sm:px-7">
          <Reveal className="text-center">
            <p className="font-medium text-ink-soft">
              {h.faqKicker} <span className="text-brand">{h.faqKickerAccent}</span>
            </p>
            <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-5xl">{h.faqTitle}</h2>
          </Reveal>
          <div className="mt-12 space-y-3">
            {h.faq.map((f, i) => (
              <Reveal key={f.q} delay={i * 0.05}>
                <details className="group glass rounded-2xl px-6 py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-medium [&::-webkit-details-marker]:hidden">
                    {f.q}
                    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-brand/15 text-brand transition-transform group-open:rotate-45" aria-hidden>
                      +
                    </span>
                  </summary>
                  <p className="mt-3 max-w-[64ch] text-ink-soft">{f.a}</p>
                </details>
              </Reveal>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}

async function OfacSummary({lang}: {lang: "ru" | "en"}) {
  await connection();
  const ofac = await currentOfac("tron");
  return getDict(lang).home.ofacBase(ofac.count, fmtDate(ofac.publishDate ? Date.parse(ofac.publishDate) : undefined, lang, "long"));
}

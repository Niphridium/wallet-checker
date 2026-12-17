import { RiskScale } from "@/components/RiskScale";
import { RiskBadge, SeverityBadge } from "@/components/ui/Badge";
import { BrandName } from "@/components/ui/Brand";
import { getDict, type Lang } from "@/lib/i18n";
import { TraceMotif } from "@/shared/TraceMotif";
import { shortAddr } from "@/shared/short-addr";

/** Выдуманный пример из макета: адрес и контрагенты не из санкционных списков. Подписи — в словаре home.sample. */
const SAMPLE_ADDRESS = "TQNSHmYCAgXSoJBMFGUy5SZG3bgozVh2Nq";
const SAMPLE_SCORE = 97;
const SAMPLE_FACTORS = ["high", "medium"] as const;
const SAMPLE_PARTIES = [
  ["TFnCG2CcBhSQNKEUk8uenNNazV5onFGdX1", "48 200"],
  ["TUx7zTftSJcFS7Gv1RZ66XaFRGCFjsL8CQ", "24 600"],
  ["TRTstX4QgRYA6q1Y1feNpjCgTkrCAyQFgj", "12 300"],
  ["TFLrS69CRCachG41pp69K4DCTKgb7fYQWN", "9 800"],
  ["T9YXPrCDaiJrYeavR8Gkka39adztASWWHZ", "9 500"],
  ["TAp2nPHgsjahbADpYTfUMMD1RdL7y2BTy3", "5 400"],
  ["ToaYC9yZf4Dq6oJNyaBWhgV8zQzUTPs1zs", "3 600"],
  ["TqnsX8KYGswTqY5XnpYbkxaf4BV3Bjqi5N", "1 550"],
] as const;

/** Путь денег приходит к светлому листу «Пример отчёта»: уровень, балл, шкала, вывод на синей панели, два фактора и наблюдение. */
export function HeroVisual({ lang }: { lang: Lang }) {
  const d = getDict(lang);
  const s = d.home.sample;
  return (
    <div className="w-full min-w-0 max-w-110 shrink grow basis-85">
      <TraceMotif lead />
      <article data-theme="report" aria-labelledby="sample-title" className="relative -mt-10 grid gap-4.5 rounded-card bg-paper p-5 text-ink sm:p-6">
        <div className="grid justify-items-start gap-3">
          <h2 id="sample-title" className="type-kicker">{s.title}</h2>
          <RiskBadge level="high" size="sm" lang={lang} />
          <p className="flex items-baseline gap-2">
            <span className="type-score">{SAMPLE_SCORE}</span>
            <span className="text-md font-medium text-ink-soft">{d.report.outOf}</span>
          </p>
        </div>
        <RiskScale score={SAMPLE_SCORE} lang={lang} />
        <div data-theme="console" className="rounded-field bg-navy p-4 text-ink">
          <p className="type-finding">{s.line} {s.advice}</p>
        </div>
        <ul className="divide-y divide-rule border-t border-rule">
          {SAMPLE_FACTORS.map((severity, i) => (
            <li key={severity} className="flex items-center justify-between gap-3 py-3">
              <span className="min-w-0 text-sm font-medium">{s.factors[i]}</span>
              <SeverityBadge severity={severity} lang={lang} />
            </li>
          ))}
          <li className="flex items-center justify-between gap-3 py-3">
            <span className="min-w-0 text-sm font-medium">{s.observation}</span>
            <SeverityBadge severity="info" lang={lang} />
          </li>
        </ul>
        <p className="type-meta flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-3.5 text-ink-soft">
          <span translate="no">{shortAddr(SAMPLE_ADDRESS)} · {s.label}</span>
          <span className="rounded-sm bg-surface-2 px-2 py-0.5">{s.tag}</span>
        </p>
      </article>
    </div>
  );
}

/**
 * Миниатюра первой страницы PDF на том же примере. Рисуется вдвое крупнее обычной шкалой текста и уменьшается
 * трансформацией: мелких размеров в шкале сайта нет. Для экранного диктора — одна подпись рисунка.
 */
export function PdfPreview({ lang }: { lang: Lang }) {
  const d = getDict(lang);
  const s = d.home.sample;
  return (
    <figure className="flex shrink grow-0 basis-75 justify-center">
      <figcaption className="sr-only">{s.pdfCaption}</figcaption>
      <div aria-hidden data-theme="report" className="relative h-99 w-70 overflow-hidden rounded-sm bg-surface text-ink">
        <div translate="no" className="absolute top-0 left-0 grid h-198 w-140 origin-top-left scale-50 content-start gap-4 px-9 pt-9 text-md">
          <div className="flex items-baseline justify-between border-b border-rule pb-3">
            <span className="text-xl font-semibold"><BrandName lang={lang} /></span>
            <span className="type-meta text-ink-soft">{s.reportNo}</span>
          </div>
          <p className="type-kicker">{d.report.kicker} · TRON (USDT-TRC20)</p>
          <p className="font-mono text-base">{SAMPLE_ADDRESS.match(/.{1,4}/g)?.join(" ")}</p>
          <div className="grid gap-3 rounded-field bg-danger-tint p-4">
            <div className="flex items-center justify-between">
              <RiskBadge level="high" size="sm" lang={lang} />
              <span className="type-number">{SAMPLE_SCORE} <span className="text-md font-medium text-ink-soft">{d.report.outOf}</span></span>
            </div>
            <p className="text-base font-semibold">{s.verdict}</p>
            <RiskScale score={SAMPLE_SCORE} lang={lang} ticks={false} />
          </div>
          <div>
            <p className="text-base font-semibold">{d.report.findingsTitle}</p>
            {SAMPLE_FACTORS.map((severity, i) => (
              <p key={severity} className="flex items-center justify-between gap-3 border-b border-rule py-2">
                <span className="font-medium">{s.factors[i]}</span>
                <SeverityBadge severity={severity} lang={lang} />
              </p>
            ))}
          </div>
          <div>
            <p className="text-base font-semibold">{s.counterparties}</p>
            {SAMPLE_PARTIES.map(([address, amount], i) => (
              <p key={address} className="flex items-baseline gap-3 border-b border-rule py-1.5">
                <span className="font-mono text-sm">{address}</span>
                <span className="min-w-0 flex-1 truncate text-sm text-ink-soft">{s.parties[i]}</span>
                <span className="text-sm font-medium tabular-nums">{amount}</span>
              </p>
            ))}
          </div>
          <p className="type-meta text-ink-soft">{s.checked}</p>
        </div>
      </div>
    </figure>
  );
}

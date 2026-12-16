import { RiskScale } from "@/components/RiskScale";
import { Panel } from "@/components/ui/Panel";
import { RiskBadge } from "@/components/ui/Badge";
import { getDict, type Lang } from "@/lib/i18n";

/** Пример отчёта на главной: статичная панель — уровень, балл, две находки. Иллюстрация, для экранного диктора скрыта. */
export function HeroVisual({ lang }: { lang: Lang }) {
  const d = getDict(lang);
  const t = d.home.heroVisual;
  const flags = [
    { title: t.flag1, detail: "BANK MARKAZI JOMHOURI ISLAMI IRAN" },
    { title: t.flag2, detail: t.flag2detail },
  ];
  return (
    <div aria-hidden className="w-full">
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink-soft">
          <span className="font-medium text-ink">{t.title}</span>
          <span>{t.network}</span>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <RiskBadge level="high" lang={lang} />
          <p className="flex items-baseline gap-2 text-ink-soft">
            <span className="type-h1 text-ink">100</span>
            {d.report.outOf}
          </p>
        </div>
        <p className="type-h3 mt-3">{t.verdict}</p>
        <div className="mt-3">
          <RiskScale score={100} lang={lang} />
        </div>
        <ul className="mt-4 divide-y divide-rule border-t border-rule">
          {flags.map((flag) => (
            <li key={flag.title} className="flex gap-3 py-3">
              <span className="mt-2 size-2.5 shrink-0 rounded-full bg-danger" />
              <span>
                <span className="block font-medium">{flag.title}</span>
                <span className="block text-sm text-ink-soft">{flag.detail}</span>
              </span>
            </li>
          ))}
        </ul>
        <p translate="no" className="type-mono text-ink-soft">TNiq 9AXB p9Ej UqhD … UQZH 81</p>
      </Panel>
    </div>
  );
}

import { describeRiskParameters, savedRiskProfile } from "@/lib/cases/risk-preview";
import type { Lang } from "@/lib/i18n";
import { Disclosure } from "@/components/ui/Disclosure";

/**
 * The personal risk profile a case version saved before wave D1a, read only (plan.md, D1a «Удаляется»): it is shown as
 * it was saved and is no longer edited or computed. The owner's policy is now a scheme of «Схемы».
 */
export function CaseRiskProfile({ profile, lang }: { profile: unknown; lang: Lang }) {
  const parsed = savedRiskProfile.safeParse(profile);
  if (!parsed.success) return null;
  const ru = lang === "ru";
  return <section id="case-risk-profile" className="scroll-mt-24">
    <Disclosure tone="panel" summary={ru ? "Профиль риска этой версии" : "Risk profile of this version"}>
      <div className="space-y-2 pb-4 text-sm">
        <p className="text-ink-soft">{ru
          ? "Сохранён до появления схем. Теперь он не меняется и не пересчитывает балл; свою политику задайте схемой в разделе «Схемы»."
          : "Saved before schemes existed. It no longer changes or recalculates the score; set your policy as a scheme in «Schemes»."}</p>
        <p><span className="font-mono">{parsed.data.version}</span> · {describeRiskParameters(parsed.data.parameters, ru)}</p>
      </div>
    </Disclosure>
  </section>;
}

"use client";

import { useState } from "react";
import type { CaseDocument } from "@/lib/cases/model";
import { validRiskProfile, caseRiskExposure, DEFAULT_TIERS, DEFAULT_RISK_PROFILE, previewCaseRisk, versionedRiskProfile, sameRiskParameters, type RiskProfile, type SavedRiskProfile } from "@/lib/cases/risk-preview";
import { flagText } from "@/lib/i18n/report";
import type { RiskReport } from "@/lib/risk/types";
import { ofacRecordUrl } from "@/lib/entities/model";
import { fmtDateTime, type Lang } from "@/lib/i18n";
import { transactionUrl } from "@/lib/risk/evidence";
import { chainLabel } from "@/lib/chains/chain";

const field = "mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm";

type CaseProps = {
  loadPersonal?: () => Promise<SavedRiskProfile | undefined>;
  document: CaseDocument; lang: Lang; readOnly: boolean; disabled: boolean; dirty: boolean;
  onApply: (value: SavedRiskProfile) => void; saveVersion: () => void;
};
type SnapshotProps = {
  snapshot: RiskReport | undefined; lang: Lang; baseline?: SavedRiskProfile; disabled: boolean;
  onApply: (value: SavedRiskProfile) => void;
};

export function CaseRiskPreview(props: CaseProps | SnapshotProps) {
  const { lang, disabled, onApply } = props;
  const document = "document" in props ? props.document : undefined;
  const saved = "snapshot" in props ? props.baseline : props.document.riskProfile;
  const ru = lang === "ru";
  const [importStatus, setImportStatus] = useState<"busy" | "empty" | "loaded" | "error">();
  const [reportId, setReportId] = useState("");
  const [tiers, setTiers] = useState<Record<keyof typeof DEFAULT_TIERS, string> | null>();
  const [input, setInput] = useState<Partial<Record<keyof typeof DEFAULT_RISK_PROFILE, string>> & { critical?: string | null; extended?: string | null }>({});
  const reports = (document?.deepChecks ?? []).filter(report =>
    document?.addresses.some(item => item.chain === report.chain && item.address === report.address));
  const report = "snapshot" in props ? props.snapshot : reports.find(item => item.id === reportId) ?? reports.at(-1);
  if (document && !report) return null;

  const parameters = [
    { key: "ofacWeight", label: ru ? "Вес связи с адресом из OFAC" : "OFAC exposure weight", max: 100, step: "any" },
    { key: "direct", label: ru ? "Прямой перевод" : "Direct transfer", max: 1, step: "any" },
    { key: "intermediary", label: ru ? "Через одного посредника" : "Through one intermediary", max: 1, step: "any" },
    { key: "medium", label: ru ? "Средний риск от" : "Medium risk starts at", max: 100, step: "1" },
    { key: "high", label: ru ? "Высокий риск от" : "High risk starts at", max: 100, step: "1" },
  ] as const;
  const baseline: RiskProfile = saved?.parameters ?? DEFAULT_RISK_PROFILE;
  const profile = { ...baseline };
  for (const { key } of parameters) {
    const value = input[key] ?? String(profile[key]);
    profile[key] = value.trim() ? Number(value) : NaN;
  }
  const activeTiers = tiers === undefined ? baseline.tiers : tiers;
  function tierValue(key: keyof typeof DEFAULT_TIERS) {
    const raw = activeTiers?.[key];
    return raw === undefined || String(raw).trim() === "" ? NaN : Number(raw);
  }
  if (activeTiers) profile.tiers = { high: tierValue("high"), medium: tierValue("medium"), low: tierValue("low") };
  else delete profile.tiers;
  const extendedText = input.extended === undefined ? baseline.extended?.toString() : input.extended;
  if (activeTiers && extendedText != null) profile.extended = extendedText.trim() ? Number(extendedText) : NaN;
  else delete profile.extended;
  const criticalText = input.critical === undefined ? baseline.critical?.toString() : input.critical;
  const fourLevels = criticalText != null;
  if (fourLevels) profile.critical = criticalText.trim() ? Number(criticalText) : NaN;
  else delete profile.critical;
  const nextCritical = Number.isInteger(profile.high) && profile.high > 89 ? Math.min(100, profile.high + 1) : 90;
  const method = versionedRiskProfile(profile);
  const result = report ? previewCaseRisk(report, caseRiskExposure(document, report, profile.extended !== undefined), profile) : null;
  const valid = report ? Boolean(result) : validRiskProfile(profile);
  async function importPersonal() {
    if (!("loadPersonal" in props) || !props.loadPersonal) return;
    setImportStatus("busy");
    try {
      const personal = await props.loadPersonal();
      if (!personal) { setImportStatus("empty"); return; }
      const { tiers, critical, extended, ...rest }: RiskProfile = personal.parameters;
      setInput({ ...Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, String(value)])), critical: critical == null ? null : String(critical), extended: extended == null ? null : String(extended) });
      setTiers(tiers ? { high: String(tiers.high), medium: String(tiers.medium), low: String(tiers.low) } : null);
      setImportStatus("loaded");
    } catch { setImportStatus("error"); }
  }
  const changed = !sameRiskParameters(profile, baseline);
  const insufficient = report?.verdict === "insufficient";
  const levels = ru ? { low: "Низкий", medium: "Средний", high: "Высокий", critical: "Критический" } : { low: "Low", medium: "Medium", high: "High", critical: "Critical" };
  const points = new Intl.NumberFormat(lang, { maximumFractionDigits: 2 });
  const asset = report?.chain === "bitcoin" ? "BTC" : "USDT";
  return <details open={document ? undefined : true} id={document ? "case-risk-profile" : "report-risk-profile"} className="glass space-y-4 rounded-xl p-5">
    <summary className="cursor-pointer text-lg font-semibold">{report ? (ru ? "Предпросмотр профиля риска" : "Risk profile preview") : (ru ? "Параметры расчёта" : "Scoring parameters")}</summary>
    {report && <p className="text-sm text-ink-soft">
      {!document ? (ru ? "Расчёт использует факторы и прямые переводы выбранного снимка. Пути через посредника учитываются в кейсах." : "Calculated from factors and direct transfers in this snapshot. Intermediary paths are evaluated in cases.")
        : ru ? "Предпросмотр использует проверки и пути этой версии кейса. Исходный балл отчёта показан отдельно."
        : "This preview uses checks and paths from this case version. The original report score is shown separately."}
    </p>}
    {"loadPersonal" in props && props.loadPersonal && <div className="space-y-1 text-sm">
      <button type="button" className="rounded-lg border border-rule px-3 py-2" disabled={disabled || importStatus === "busy"}
        onClick={() => void importPersonal()}>{ru ? "Загрузить личный профиль" : "Load personal profile"}</button>
      <p role="status">{importStatus === "empty" ? (ru ? "Сохраните личный профиль в отчёте о риске." : "Save your personal profile in a risk report.")
        : importStatus === "loaded" ? (ru ? "Настройки загружены в предпросмотр." : "Settings loaded into the preview.")
        : importStatus === "error" ? (ru ? "Не удалось загрузить личный профиль." : "Could not load your personal profile.") : null}</p>
    </div>}
    {document && report && <label className="block min-w-0 text-sm">
      {ru ? "Сохранённая глубокая проверка" : "Saved deep check"}
      <select className={field} value={report.id} onChange={event => setReportId(event.target.value)}>
        {[...reports].reverse().map(item => <option key={item.id} value={item.id}>
          {chainLabel(item.chain)} · {item.address} · {fmtDateTime(item.generatedAt, lang)} UTC
        </option>)}
      </select>
    </label>}
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      {parameters.map(({ key, label, max, step }) => <label key={key} className="block min-w-0 text-sm">
        {key === "ofacWeight" && activeTiers ? (ru ? "Вес санкционного совпадения или связи с OFAC" : "Sanctions match or OFAC exposure weight") : label}
        <input className={field} type="number" min={key === "medium" || key === "high" ? 1 : 0} max={max}
          step={step} value={input[key] ?? baseline[key]}
          onChange={event => setInput({ ...input, [key]: event.target.value })} />
      </label>)}
    </div>
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={Boolean(activeTiers)} onChange={event => {
        if (!event.target.checked) { setTiers(null); return; }
        setTiers({ high: String(DEFAULT_TIERS.high), medium: String(DEFAULT_TIERS.medium), low: String(DEFAULT_TIERS.low) });
      }} />{ru ? "Настроить веса факторов" : "Customize factor weights"}
    </label>
    {activeTiers && <div className="space-y-2">
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={extendedText != null}
        onChange={event => setInput({ ...input, extended: event.target.checked ? String(Math.max(0, Math.min(Number.isFinite(profile.intermediary) ? profile.intermediary : 0, 0.15))) : null })} />
        {ru ? "Учитывать пути через двух и более посредников в кейсе" : "Include case paths via two or more intermediaries"}</label>
      {extendedText != null && <label className="block max-w-sm text-sm">{ru ? "Коэффициент длинного пути" : "Extended path coefficient"}
        <input className={field} type="number" min={0} max={profile.intermediary} step="any" value={extendedText}
          onChange={event => setInput({ ...input, extended: event.target.value })} /></label>}
    </div>}
    {activeTiers && <fieldset className="grid gap-3 sm:grid-cols-3">
      {(["high", "medium", "low"] as const).map(key => <label key={key} className="block text-sm">
        {ru ? { high: "Высокий вес", medium: "Средний вес", low: "Низкий вес" }[key]
          : { high: "High weight", medium: "Medium weight", low: "Low weight" }[key]}
        <input className={field} type="number" min={0} max={100} step="any" value={activeTiers[key]} onChange={e =>
          setTiers({ high: String(activeTiers.high), medium: String(activeTiers.medium), low: String(activeTiers.low), [key]: e.target.value })} />
      </label>)}
    </fieldset>}
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-brand" checked={fourLevels}
        onChange={event => setInput({ ...input, critical: event.target.checked ? String(nextCritical) : null })} />
      {ru ? "Использовать критический уровень" : "Use a critical risk level"}
    </label>
    {fourLevels && <label className="block max-w-sm text-sm">
      {ru ? "Критический риск от" : "Critical risk starts at"}
      <input className={field} type="number" min={1} max={100} step="1"
        value={criticalText} onChange={event => setInput({ ...input, critical: event.target.value })} />
    </label>}
    {valid && <p className="text-sm text-ink-soft">{[
      [levels.low, 0, profile.medium - 1], [levels.medium, profile.medium, profile.high - 1],
      [levels.high, profile.high, profile.critical === undefined ? 100 : profile.critical - 1],
      ...(profile.critical === undefined ? [] : [[levels.critical, profile.critical, 100]]),
    ].map(([label, first, last]) => first === last ? `${label} ${first}` : `${label} ${first}–${last}`).join(" · ")}</p>}
    <button type="button" className="rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand"
      onClick={() => { setTiers(null); setInput({ ...Object.fromEntries(parameters.map(({ key }) => [key, String(DEFAULT_RISK_PROFILE[key])])), critical: null, extended: null }); }}>{ru ? "Значения по умолчанию" : "Use defaults"}</button>
    {changed && <button type="button" className="ml-2 rounded-lg border border-rule px-3 py-2 text-sm" onClick={() => { setInput({}); setTiers(undefined); }}>
      {ru ? "Сбросить правки формы" : "Discard form edits"}
    </button>}
    {(!("readOnly" in props) || !props.readOnly) && <div className="flex flex-wrap items-center gap-2 text-sm">
      {changed ? <button type="button" className="rounded-lg bg-brand px-4 py-2 font-semibold text-brand-ink disabled:opacity-50" disabled={disabled || !valid}
        onClick={() => { onApply(method); if (document) { setInput({}); setTiers(undefined); } }}>
        {!document ? (ru ? "Сохранить личный профиль" : "Save personal profile") : ru ? "Применить к черновику кейса" : "Apply to case draft"}
      </button> : "dirty" in props && props.dirty && <button type="button" className="rounded-lg bg-brand px-4 py-2 font-semibold text-brand-ink disabled:opacity-50"
        disabled={disabled} onClick={props.saveVersion}>{ru ? "Сохранить версию кейса" : "Save case version"}</button>}
      <span className="text-ink-soft">{changed ? (ru ? "Изменения только в предпросмотре" : "Preview edits only")
        : !document && saved ? (ru ? "Личный профиль" : "Personal profile") : document?.riskProfile ? (ru ? "Применён профиль кейса" : "Case profile applied") : (ru ? "Стандартный профиль" : "Default profile")}</span>
    </div>}
    {!valid ? <p className="text-sm text-warn" role="status">
      {activeTiers && <span className="block">{ru ? "Веса убывают от санкционного к низкому. Коэффициент длинного пути — от нуля до коэффициента одного посредника. Равные значения допустимы." : "Weights must descend from sanctions to low. The extended path coefficient must be between zero and the one-intermediary coefficient. Equal values are allowed."}</span>}
      {ru ? "Вес от 0 до 100. Коэффициент посредника от 0 до коэффициента прямой связи (максимум 1). Пороги — целые числа: 1 ≤ средний < высокий ≤ 100. Если включён критический порог, он должен быть выше высокого и не больше 100."
        : "Weight: 0–100. The intermediary coefficient is between 0 and the direct coefficient (up to 1). Use whole thresholds: 1 ≤ medium < high ≤ 100. When enabled, the critical threshold must exceed high and be at most 100."}
    </p> : result && report && <>
      <dl className="grid gap-3 rounded-lg border border-rule p-3 text-sm sm:grid-cols-2" aria-live="polite">
        <div><dt className="text-ink-soft">{ru ? "Сохранённый отчёт" : "Saved report"}</dt>
          <dd className="font-semibold">{insufficient ? (ru ? "Недостаточно данных" : "Insufficient data") : `${report.score}/100 · ${levels[report.level]}`}</dd></div>
        <div><dt className="text-ink-soft">{ru ? "Предпросмотр" : "Preview"} · {method.version}</dt>
          <dd className="font-semibold">{insufficient ? (ru ? "Недостаточно данных" : "Insufficient data") : `${result.score}/100 · ${levels[result.level]}`}</dd></div>
      </dl>
      {!report.complete && <p className="text-sm text-warn">
        {ru ? "У сохранённой проверки неполный охват данных." : "The saved check has incomplete coverage."}
      </p>}
      {activeTiers && result.factors.length > 0 && <ul className="divide-y divide-rule text-sm">
        {result.factors.map(({ flag, points: weight }) => <li key={flag.code} className="flex justify-between gap-3 py-1">
          <span>{flagText(flag, lang, report.chain).title}</span><span>{points.format(weight)}</span>
        </li>)}
      </ul>}
      <p className="text-sm text-ink-soft">{activeTiers
        ? (ru ? "К наибольшему весу добавляются 15% каждого оставшегося веса, до 100 баллов. Информационные наблюдения дают 0." : "The largest weight plus 15% of every remaining weight gives the score, capped at 100. Informational observations contribute 0.")
        : ru ? "В итог входит самый сильный вклад связи с OFAC. Остальные факторы учитываются по методике отчёта."
        : "The strongest OFAC exposure contributes to the score. Other factors use the report scoring rules."}</p>
      {result.retainedWeight > 0 && <p className="text-sm text-ink-soft">{ru
        ? "Ранее сохранённый вес прямой связи учтён: в снимке не хватает транзакций для пересчёта."
        : "The saved direct exposure weight is retained because its transaction evidence is missing."}</p>}
      {result.contributions.length === 0 ? <p className="text-sm text-ink-soft">{ru
        ? "В сохранённых данных нет связей с адресами OFAC, которые можно пересчитать."
        : "The saved evidence has no OFAC exposure to recalculate."}</p> : <ul className="divide-y divide-rule">
        {result.contributions.map(item => {
          const url = ofacRecordUrl(item.uid);
          return <li key={JSON.stringify([item.address, item.kind, item.txIds])} className="space-y-1 py-3 text-sm">
            <p className="font-medium">{item.kind === "direct" ? (ru ? "Прямая связь" : "Direct exposure")
              : item.kind === "extended" ? (ru ? "Посредников" : "Intermediaries") + " · " + (item.path.length - 2) + " · " + item.asset : (ru ? "Через посредника" : "Via intermediary")} · {points.format(item.points)} {ru ? "балла по фактору" : "factor points"}</p>
            <p className="break-all font-mono">{item.path.length ? item.path.join(" → ") : item.address}</p>
            {url && <a className="text-brand underline" target="_blank" rel="noreferrer" href={url}>OFAC SDN · {item.uid}</a>}
            <ul className="space-y-1">{item.txIds.map(txId => <li key={txId}>
              <a className="break-all font-mono text-brand underline" target="_blank" rel="noreferrer" href={transactionUrl({ asset, txId })}>{txId}</a>
            </li>)}</ul>
          </li>;
        })}
      </ul>}
      {result.contributions.some(item => item.kind !== "direct") && <p className="text-sm text-ink-soft">{ru
        ? "Путь через посредника показывает последовательность переводов. Происхождение средств требует отдельной проверки."
        : "An intermediary path shows a sequence of transfers. Establishing the source of funds requires separate verification."}</p>}
    </>}
  </details>;
}

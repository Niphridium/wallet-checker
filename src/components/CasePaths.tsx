"use client";

import { useEffect, useMemo, useState } from "react";
import { AnalyzeTransactionLink } from "@/components/AnalyzeTransactionLink";
import type { CaseDocument } from "@/lib/cases/model";
import { casePathAnchor } from "@/lib/cases/evidence";
import { casePathKey, findCasePaths, parseCasePathCriteria, pathAsset, pathCriteriaText, type CasePath, type CasePathInput, type SavedCasePath } from "@/lib/cases/paths";
import { fmtDateTime, type Lang } from "@/lib/i18n";
import { transactionUrl } from "@/lib/risk/evidence";
import { chainLabel } from "@/lib/chains/chain";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";

type Props = {
  document: CaseDocument;
  lang: Lang;
  disabled: boolean;
  dirty: boolean;
  showInitialPath?: boolean;
  save?: (from: string, to: string, key: string, criteria?: CasePathInput) => Promise<void>;
  onHighlight?: (path: SavedCasePath) => void;
};

const emptyCriteria = { from: "", through: "", minimum: "" };

export function CasePaths({ document, lang, disabled, dirty, showInitialPath, save, onHighlight }: Props) {
  const ru = lang === "ru";
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [limits, setLimits] = useState(emptyCriteria);
  const [criteriaError, setCriteriaError] = useState<"dates" | "minimum" | "asset">();
  const [query, setQuery] = useState<{ from: string; to: string; criteria?: CasePathInput } | undefined>(() => {
    const [start, end] = document.addresses;
    if (showInitialPath && document.addresses.length === 2 && start?.chain === end?.chain) {
      return { from: start.address, to: end.address };
    }
  });
  const addresses = document.addresses;
  const from = addresses.find(entry => entry.address === source) ?? addresses[0];
  const asset = from && pathAsset(from.chain);
  const targets = from ? addresses.filter(entry => entry.chain === from.chain && entry.address !== from.address) : [];
  const to = targets.find(entry => entry.address === target) ?? targets[0];
  const results = useMemo(() => query ? findCasePaths(document, query.from, query.to, query.criteria) : [], [document, query]);
  const saved = document.paths ?? [];
  const applied = query?.criteria ?? emptyCriteria;
  const searched = Boolean(query && query.from === from?.address && query.to === to?.address
    && limits.from === applied.from && limits.through === applied.through && limits.minimum === applied.minimum);
  const missingHistory = [from, to].some(entry => entry && !document.deepChecks?.some(
    report => report.address === entry.address && report.facts.historyStatus !== "error" && report.evidence !== undefined,
  ));
  useEffect(() => {
    const open = () => {
      const anchor = window.location.hash.slice(1);
      if (!document.paths?.some(path => casePathAnchor(path.id) === anchor)) return;
      const details = window.document.getElementById(anchor);
      if (details instanceof HTMLDetailsElement) {
        details.open = true;
        details.scrollIntoView({ block: "start" });
      }
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, [document.paths]);

  if (!save && !saved.length) return null;
  function changeLimit(name: keyof typeof emptyCriteria, value: string) {
    setLimits(previous => ({ ...previous, [name]: value }));
    setCriteriaError(undefined);
  }
  return <section id="case-paths" className="rounded-md border border-rule bg-surface min-w-0 scroll-mt-6 space-y-4 p-5">
    <h3 className="text-lg font-semibold">{ru ? "Трассировка переводов" : "Transfer tracing"}</h3>
    {save && <form className="space-y-3" onSubmit={event => {
      event.preventDefault();
      if (!from || !to || !asset) return;
      const criteria = limits.from || limits.through || limits.minimum.trim() ? { ...limits, asset } : undefined;
      if (criteria) {
        const parsed = parseCasePathCriteria(from.chain, criteria);
        if ("error" in parsed) { setCriteriaError(parsed.error); return; }
      }
      setCriteriaError(undefined);
      setQuery({ from: from.address, to: to.address, criteria });
    }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 text-sm">{ru ? "Отправитель" : "Sender"}
          <Select className="mt-2 block w-full min-w-0 font-mono" value={from?.address ?? ""} disabled={!from || disabled} onChange={event => {
            const address = event.target.value;
            if (addresses.find(entry => entry.address === address)?.chain !== from?.chain) changeLimit("minimum", "");
            setSource(address);
          }}>
            {!from && <option value="">—</option>}
            {addresses.map(entry => <option key={entry.address} value={entry.address}>{chainLabel(entry.chain)} · {entry.address}</option>)}
          </Select>
        </label>
        <label className="min-w-0 text-sm">{ru ? "Получатель" : "Recipient"}
          <Select className="mt-2 block w-full min-w-0 font-mono" value={to?.address ?? ""} disabled={!to || disabled} onChange={event => setTarget(event.target.value)}>
            {!to && <option value="">—</option>}
            {targets.map(entry => <option key={entry.address} value={entry.address}>{entry.address}</option>)}
          </Select>
        </label>
      </div>
      <p className="text-sm text-ink-soft">{ru ? "Поиск до двух переходов в сохранённых глубоких проверках. Два перехода показывают последовательность переводов, происхождение средств требует отдельной проверки."
        : "Search up to two hops in saved deep checks. Two hops show a sequence of transfers. Tracing the origin of funds requires separate verification."}</p>
      {!to && <p className="text-sm text-ink-soft">{ru ? "Добавьте в кейс два адреса одной сети." : "Add two addresses on the same network to the case."}</p>}
      {to && missingHistory && <p className="text-sm text-ink-soft">{ru ? "Для полного поиска по доступной выборке запустите глубокую проверку обоих адресов." : "Run deep checks for both addresses to search the available history on both sides."}</p>}
      {from && to && <details className="rounded-lg border border-rule px-3 py-2 text-sm">
        <summary className="cursor-pointer">{ru ? "Период и сумма" : "Dates and amount"} · {asset}</summary>
        <fieldset disabled={disabled} className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <label>{ru ? "С даты (UTC)" : "From date (UTC)"}
            <Input mono className="mt-2 block w-full min-w-0" type="date" value={limits.from} onChange={event => changeLimit("from", event.target.value)} />
          </label>
          <label>{ru ? "По дату (UTC)" : "Through date (UTC)"}
            <Input mono className="mt-2 block w-full min-w-0" type="date" value={limits.through} onChange={event => changeLimit("through", event.target.value)} />
          </label>
          <label>{ru ? "Минимум на переход" : "Minimum per hop"} ({asset})
            <Input mono className="mt-2 block w-full min-w-0" inputMode="decimal" maxLength={40} placeholder="0" value={limits.minimum}
              onChange={event => changeLimit("minimum", event.target.value)} />
          </label>
        </fieldset>
        {criteriaError && <p role="alert" className="mt-2 text-warn-text">{criteriaError === "dates"
          ? (ru ? "Проверьте даты и их порядок." : "Check the dates and their order.")
          : (ru ? `Укажите неотрицательную сумму с точностью до ${asset === "BTC" ? 8 : 6} знаков после запятой.`
            : `Enter a nonnegative amount with up to ${asset === "BTC" ? 8 : 6} decimal places.`)}</p>}
      </details>}
      <Button type="submit" size="sm" disabled={!from || !to || disabled}>{ru ? "Найти путь" : "Find path"}</Button>
    </form>}
    {searched && save && query && (
      <div className="space-y-3" aria-live="polite">
        {dirty && results.length > 0 && <p className="text-sm text-ink-soft">{ru ? "Сначала сохраните правки кейса." : "Save your case edits first."}</p>}
        {!results.length && <p className="text-sm text-ink-soft">{ru ? "В сохранённой истории путь не найден." : "No path found in the saved history."}</p>}
        {results.map(path => {
          const key = casePathKey(path);
          const exists = saved.some(item => casePathKey(item) === key);
          return <div key={key} className="rounded-lg border border-rule p-3">
            <PathDetails path={path} lang={lang} />
            <Button size="sm" className="mt-3" disabled={disabled || dirty || exists} onClick={() => void save(query.from, query.to, key, query.criteria)}>
              {exists ? (ru ? "Путь сохранён" : "Path saved") : (ru ? "Сохранить путь" : "Save path")}
            </Button>
          </div>;
        })}
      </div>
    )}
    {saved.length > 0 && <div className="space-y-2">
      <h4 className="font-semibold">{ru ? "Сохранённые пути" : "Saved paths"}</h4>
      {saved.slice().reverse().map(path => <details id={casePathAnchor(path.id)} key={path.id} className="scroll-mt-24 rounded-lg border border-rule px-3 py-2">
        <summary className="cursor-pointer text-sm">{chainLabel(path.chain)} · {path.hops.length} {ru ? (path.hops.length === 1 ? "переход" : "перехода") : (path.hops.length === 1 ? "hop" : "hops")} · {fmtDateTime(path.savedAt, lang)} UTC</summary>
        <div className="mt-2 space-y-2">
          <PathDetails path={path} lang={lang} />
          {onHighlight && <Button size="sm" onClick={() => onHighlight(path)}>{ru ? "Показать путь на графе" : "Show path on graph"}</Button>}
        </div>
      </details>)}
    </div>}
  </section>;
}

function PathDetails({ path, lang }: { path: CasePath; lang: Lang }) {
  const asset = path.criteria?.asset ?? pathAsset(path.chain);
  return <>
    {path.criteria && <p className="mb-2 text-sm text-ink-soft">{pathCriteriaText(path.criteria, lang)}</p>}
    <ol className="list-decimal space-y-3 pl-5 text-sm">
    {path.hops.map((hop, index) => <li key={index}>
      <p><span className="break-all">{hop.from}</span> → <span className="break-all">{hop.to}</span></p>
      <p className="text-ink-soft">{hop.amount.toLocaleString(lang, { maximumFractionDigits: asset === "BTC" ? 8 : 6 })} {asset}
        {hop.timestamp ? ` · ${fmtDateTime(new Date(hop.timestamp).toISOString(), lang, true)} UTC` : ""}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <a className="min-w-0 break-all text-brand underline" href={transactionUrl({ asset, txId: hop.txId })} rel="noreferrer" target="_blank">{hop.txId}</a>
        <AnalyzeTransactionLink lang={lang} chain={path.chain} txId={hop.txId} />
      </div>
    </li>)}
    </ol>
  </>;
}

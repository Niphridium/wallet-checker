"use client";

import { useMemo } from "react";
import type { CaseAnnotation } from "@/lib/cases/annotations";
import type { CaseNodeViews } from "@/lib/cases/model";
import { connectionUsdEstimate, connectionUsdLabel, visibleUsdFlows } from "@/lib/cases/transfer-estimate";
import { chainByFormat } from "@/lib/chains/address";
import { chainLabel } from "@/lib/chains/chain";
import { fmtBalance, fmtDate, fmtDateTime, getDict, sourceDisplayName, type Lang } from "@/lib/i18n";
import { graphNodeTransfers, shortAddr, type GraphAssessment, type GraphBalance, type GraphEdge, type GraphNode } from "@/lib/risk/graph";
import { categoryNames, graphNodeActivity, observationsByPeer } from "@/lib/risk/graph-counterparties";
import { formatGraphUnits } from "@/lib/risk/graph-transfer-filter";
import { Button } from "@/components/ui/Button";

export const activityThresholds = [1, 10, 100, 1000, 10000];
export function NodeTransferCounts({ summary, ru, unloaded, assessment, showScale }: {
  summary: ReturnType<typeof graphNodeTransfers>; ru: boolean; unloaded?: boolean; assessment?: GraphAssessment; showScale: boolean;
}) {
  const quality = assessment?.quality;
  const reported = quality?.history === "checked" && typeof quality.count === "number" && Number.isSafeInteger(quality.count) && quality.count >= 0
    ? quality.count : undefined;
  const count = reported ?? (summary.hashes > 0 ? summary.hashes : undefined);
  const scale = showScale && count !== undefined;
  const noLinksLoaded = unloaded && !summary.links.length;
  const locale = ru ? "ru-RU" : "en-US";
  const metric = reported === undefined ? (ru ? "Транзакции на видимых связях" : "Transactions on visible links")
    : assessment?.chain === "bitcoin" ? (ru ? "Транзакции BTC в отчёте" : "BTC transactions in report")
    : (ru ? "Переводы USDT в отчёте" : "USDT transfers in report");
  return <div className="space-y-2 text-xs text-ink-soft">
    {scale && <section aria-label={ru ? "Шкала активности" : "Activity scale"} className="rounded-md border border-rule px-2 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span>{metric}</span>
        <span className="inline-flex items-center gap-2 text-ink">
          <span aria-hidden="true" className="inline-flex gap-1" title={activityThresholds.map(n => n.toLocaleString(locale)).join(" · ")}>
            {activityThresholds.map(min => <span key={min} className={`size-1.5 rounded-full ${count >= min ? "bg-brand" : "border border-control"}`} />)}
          </span>
          <strong className="tabular-nums">{count.toLocaleString(locale)}</strong>
        </span>
      </div>
      {reported !== undefined && quality?.period && <p>{quality.period.from} — {quality.period.to} UTC</p>}
      {reported !== undefined && quality?.truncated && <p>{ru ? "Достигнут предел выборки" : "History sample limit reached"}</p>}
      {reported === undefined && quality?.history === "error" && <p>{ru ? "История адреса была недоступна при проверке" : "Wallet history was unavailable during the check"}</p>}
    </section>}
    {noLinksLoaded ? <p>{ru ? "История переводов адреса пока не загружена." : "Transfer history for this address has not loaded yet."}</p>
      : <dl className="space-y-1">
        <div className="flex justify-between gap-3"><dt>{ru ? "Контрагенты" : "Counterparties"}</dt><dd className="tabular-nums text-ink">{summary.peers}</dd></div>
        <div className="flex justify-between gap-3"><dt>{ru ? "Связи переводов" : "Transfer links"}</dt><dd className="tabular-nums text-ink">{summary.links.length}</dd></div>
        {(!scale || reported !== undefined) && <div className="flex justify-between gap-3"><dt>{ru ? "Хеши на видимых связях" : "Hashes on visible links"}</dt><dd className="tabular-nums text-ink">{summary.hashes}</dd></div>}
        {summary.links.some(({ edge }) => edge.asset === "USDT") && <>
          <div className="flex justify-between gap-3"><dt>{ru ? "События USDT с индексом" : "Indexed USDT events"}</dt><dd>{summary.indexedEvents}</dd></div>
          {summary.unindexedHashes > 0 && <div>{ru ? "Хеши с неполным перечнем индексов" : "Hashes with incomplete event indexes"} · {summary.unindexedHashes}</div>}
        </>}
      </dl>}
  </div>;
}
export function NodeActivity({ summary, lang, usdAnnotations, open }: { summary: ReturnType<typeof graphNodeTransfers>; lang: Lang; usdAnnotations?: CaseAnnotation[]; open?: (edge: GraphEdge) => void }) {
  const { totals, first, last } = useMemo(() => graphNodeActivity(summary.links), [summary]);
  const usdFlows = useMemo(() => usdAnnotations && visibleUsdFlows(usdAnnotations, summary.links), [usdAnnotations, summary]);
  if (!totals.length && !usdFlows?.length) return null;
  const ru = lang === "ru";
  const start = fmtDate(first, lang);
  const end = fmtDate(last, lang);
  return <section aria-label={ru ? "Оборот на графе" : "Flow on canvas"} className="mt-2 border-t border-rule pt-2 text-xs">
    <h4 className="mb-1 font-semibold">{ru ? "На видимых связях" : "On visible links"}</h4>
    <dl className="space-y-1">
      {usdFlows ? usdFlows.map(({ direction, links, valued, estimate }) => <div key={direction} className="flex items-baseline justify-between gap-2">
        <dt className="text-ink-soft">{direction === "in" ? (ru ? "Получено" : "Received") : direction === "out" ? (ru ? "Отправлено" : "Sent") : (ru ? "Себе" : "Self-transfer")}</dt>
        <dd className="min-w-0 text-right tabular-nums">
          {connectionUsdLabel(estimate, ru)}
          {open && <details className="mt-1"><summary className="min-h-11 cursor-pointer py-3 text-brand">{ru ? "Из чего сумма" : "Amount breakdown"}</summary>
            <p>{ru ? "Связи с сохранённым курсом" : "Links with a saved rate"} · {valued} / {links.length}</p>
            <div className="grid">{links.map(({ edge }) => <Button variant="quiet" size="sm" key={edge.id} fullWidth onClick={() => open(edge)}>
              <span className="block w-full min-w-0 text-left">{shortAddr((direction === "out" ? edge.target : edge.source).replace(/^a:/, ""))} · {edge.asset} · {connectionUsdLabel(connectionUsdEstimate(usdAnnotations ?? [], edge), ru)}</span>
            </Button>)}</div>
          </details>}
        </dd>
      </div>) : totals.map(({ direction, asset, units }) => <div key={direction + (asset ?? "")} className="flex items-baseline justify-between gap-2">
        <dt className="text-ink-soft">{direction === "out" ? (ru ? "Отправлено" : "Sent") : direction === "in"
          ? (ru ? "Получено" : "Received") : (ru ? "Себе" : "Self-transfer")}</dt>
        <dd className="min-w-0 text-right tabular-nums [overflow-wrap:anywhere]">{units !== undefined && asset
          ? formatGraphUnits(units.toString(), asset, getDict(lang).locale) : (ru ? "Нет суммы" : "Amount unavailable")}{asset && " " + asset}
          {open && <details className="mt-1"><summary className="min-h-11 cursor-pointer py-3 text-brand">{ru ? "Из чего сумма" : "Amount breakdown"}</summary>
            <p>{ru ? "Сумма видимых связей одного актива и направления. Каждая связь учтена один раз." : "Sum of visible links for this asset and direction. Each link counts once."}</p>
            <div className="grid">{summary.links.filter(link => link.direction === direction && link.edge.asset === asset).map(({ edge, peer }) =>
              <Button variant="quiet" size="sm" key={edge.id} fullWidth onClick={() => open(edge)}>
                <span className="block w-full min-w-0 text-left">{shortAddr(peer.replace(/^a:/, ""))} · {ru ? "Переводы" : "Transfers"}</span></Button>)}</div>
          </details>}
        </dd>
      </div>)}
    </dl>
    <p className="mt-1 text-ink-soft">{first === undefined ? (ru ? "Даты переводов не сохранены" : "No saved transfer dates") :
      <>{ru ? "Переводы с датой" : "Dated transfers"} · {start}{start !== end && " – " + end} UTC</>}</p>
  </section>;
}
export function balanceAmount({ asset, amount }: GraphBalance, lang: Lang, compact = false) {
  return fmtBalance(amount, asset, lang, compact) + " " + asset;
}
export function canvasBalanceLabel(balances: GraphBalance[], lang: Lang, narrow: boolean) {
  if (narrow && balances.length > 1) {
    const primary = balances.find(b => b.asset === "USDT" && b.amount > 0) ?? balances.find(b => b.amount > 0) ?? balances[0];
    return balanceAmount(primary, lang, true) + ` +${balances.length - 1}`;
  }
  return balances.map(b => balanceAmount(b, lang, true)).join("\n");
}
export function NodeBalance({ assessment, lang }: { assessment?: GraphAssessment; lang: Lang }) {
  const ru = lang === "ru";
  if (!assessment?.balances?.length) return <p className="text-xs text-ink-soft">{ru ? "Баланс в графе не сохранён" : "No balance saved in this graph"}</p>;
  return <section aria-label={ru ? "Баланс в снимке" : "Snapshot balance"} className="space-y-1 text-xs">
    <p className="font-semibold">{ru ? "Баланс в снимке" : "Snapshot balance"}</p>
    <p className="break-words text-sm tabular-nums">{assessment.balances.map(balance => balanceAmount(balance, lang)).join(" · ")}</p>
    <p className="text-ink-soft"><time dateTime={assessment.generatedAt}>{fmtDateTime(assessment.generatedAt, lang)} UTC</time>
      {assessment.chain === "bitcoin" && (ru ? " · Подтверждённый баланс" : " · Confirmed balance")}</p>
  </section>;
}
export function NodeAssessment({ assessment, node, lang }: { assessment?: GraphAssessment; node: GraphNode; lang: Lang }) {
  const ru = lang === "ru";
  const d = getDict(lang);
  if (!assessment && !node.address && node.risk === "none") return null;
  if (!assessment) return <p className="text-xs text-ink-soft">
    {node.risk !== "none" && <>{d.level[node.risk]}{node.address && " · "}</>}
    {node.address && (ru ? "Балл для адреса не сохранён" : "No saved score for this address")}
  </p>;
  return <div className="space-y-1 text-xs">
    <p className="font-semibold">{assessment.score === null ? d.verdict.insufficient : <>
      {ru ? "Балл риска" : "Risk score"} {assessment.score}/100{assessment.level && <> · {d.level[assessment.level]}</>}
    </>}</p>
    <p className="text-ink-soft"><time dateTime={assessment.generatedAt}>{fmtDateTime(assessment.generatedAt, lang)} UTC</time>
      {assessment.methodologyVersion && <> · {assessment.methodologyVersion}</>}
    </p>
    {assessment.quality?.sources?.filter(s => s.status !== "checked").map(s =>
      <p key={s.id} className="text-warn-text">{sourceDisplayName(s.id, assessment.chain, lang)} · {s.status === "unavailable"
        ? (ru ? "не проверено" : "not checked") : (ru ? "недоступно на момент снимка" : "unavailable at snapshot time")}</p>)}
    {assessment.complete === false && assessment.score !== null && <p className="text-warn-text">{ru ? "Неполный охват" : "Partial coverage"}</p>}
  </div>;
}
export function NodeClassification({ node, categories, lang }: { node: GraphNode; categories: ReturnType<typeof observationsByPeer>; lang: Lang }) {
  const chain = node.address && chainByFormat(node.address);
  const observations = categories.get(node.id) ?? [];
  const ru = lang === "ru";
  return <div className="text-xs text-ink-soft">
    {chain && <p>{chainLabel(chain)}</p>}
    {observations.map(item => <p key={item.category}>{categoryNames[item.category][lang]} · {ru ? "сохранено" : "recorded"}
      {item.observedAt && <> · {fmtDateTime(item.observedAt, lang)} UTC</>}</p>)}
    {/* Entity nodes come only from reports saved while OpenSanctions was used. */}
    {node.type === "entity" && <p>OpenSanctions · {ru ? "Имя из сохранённого профиля" : "Name from saved entity profile"}{node.entityObservedAt && <> · {fmtDateTime(node.entityObservedAt, lang)} UTC</>}</p>}
    {(observations.length > 0 || node.type === "entity") && <p>{ru ? "Для установления владельца нужны отдельные доказательства." : "Ownership requires separate evidence."}</p>}
  </div>;
}
export function displayNodeLabel(node: GraphNode, views?: CaseNodeViews) {
  return views?.[node.id]?.label?.trim() || node.label;
}

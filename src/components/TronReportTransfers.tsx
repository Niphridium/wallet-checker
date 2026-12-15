"use client";

import { TronTransferConflicts } from "./TronTransferConflicts";

import { useState } from "react";
import { AnalyzeTransactionLink } from "./AnalyzeTransactionLink";
import { fmtDateTime, getDict, type Lang } from "@/lib/i18n";
import { transactionUrl } from "@/lib/risk/evidence";
import type { NativeTrxHistory, TransactionEvidence, TronTransferConflict } from "@/lib/risk/types";
import { formatTransactionAmount } from "@/lib/transactions/model";

type Props = {
  evidence: TransactionEvidence[];
  native?: NativeTrxHistory;
  conflicts?: TronTransferConflict[];
  usdtUnavailable: boolean;
  address: string;
  lang: Lang;
  direction?: string;
  hash?: string;
};

export function TronReportTransfers({ evidence, native, conflicts = [], usdtUnavailable, address, lang, direction, hash }: Props) {
  const ru = lang === "ru";
  const [asset, setAsset] = useState("all");
  const [flow, setFlow] = useState("all");
  const [limit, setLimit] = useState(25);
  const selectedDirection = direction && direction !== "all" ? direction : flow;
  const directions: Record<string, string> = ru
    ? { all: "Все", incoming: "Входящие", outgoing: "Исходящие", self: "Самопереводы" }
    : { all: "All", incoming: "Incoming", outgoing: "Outgoing", self: "Self-transfers" };
  const disputes = conflicts.filter(event => (!hash || event.txId === hash.toLowerCase()) &&
    (selectedDirection === "all" || event.observations.some(row => {
      const direction = row.from === address && row.to === address ? "self" : row.from === address ? "outgoing" : row.to === address ? "incoming" : undefined;
      return direction === selectedDirection;
    })));
  const rows = [
    ...evidence.filter(tx => tx.asset === "USDT").map((tx, index) => ({
      id: "usdt-" + index, txId: tx.txId, asset: tx.asset, direction: tx.direction, time: tx.timestamp,
      peer: tx.from[0] === address ? tx.to[0] : tx.from[0],
      amount: tx.amountUnits ? formatTransactionAmount(tx.amountUnits, tx.asset, lang)
        : tx.amount.toLocaleString(getDict(lang).locale, { maximumFractionDigits: 6 }) + " USDT",
    })),
    ...(native?.transfers ?? []).map(tx => ({
      id: tx.txId + ":" + tx.contractIndex, txId: tx.txId, asset: "TRX" as const, direction: tx.direction,
      time: tx.timestamp, peer: tx.from === address ? tx.to : tx.from, amount: formatTransactionAmount(tx.units, "TRX", lang),
    })),
  ].filter(row => (asset === "all" || row.asset === asset) && (selectedDirection === "all" || row.direction === selectedDirection)
    && (!hash || row.txId.toLowerCase() === hash.toLowerCase())).sort((a, b) => (b.time ?? 0) - (a.time ?? 0) || a.id.localeCompare(b.id));
  const field = "mt-1 block rounded-lg border border-rule bg-paper px-3 py-2";
  return <section aria-label={ru ? "Переводы в снимке" : "Snapshot transfers"} className="mt-4 space-y-3 text-sm">
    <div className="flex flex-wrap items-end gap-3">
      <label>{ru ? "Актив" : "Asset"}<select aria-label={ru ? "Актив" : "Asset"} className={field} value={asset} onChange={e => { setAsset(e.target.value); setLimit(25); }}>
        <option value="all">{ru ? "Все активы" : "All assets"}</option><option>USDT</option><option>TRX</option>
      </select></label>
      {(!direction || direction === "all") && <label>{ru ? "Направление" : "Direction"}<select aria-label={ru ? "Направление" : "Direction"} className={field} value={flow}
        onChange={e => { setFlow(e.target.value); setLimit(25); }}>
        {Object.entries(directions).map(([key,label]) => <option value={key} key={key}>{label}</option>)}
      </select></label>}
      <span role="status" className="py-2 text-ink-soft">{ru ? "Строк" : "Rows"} · {rows.length}</span>
    </div>
    {asset !== "USDT" && <p className="text-xs text-ink-soft">{!native
      ? (ru ? "В этом снимке история TRX не собиралась." : "TRX history was not collected for this snapshot.")
      : native.status === "error"
        ? (ru ? "TronGrid не вернул историю TRX при формировании снимка." : "TronGrid did not return TRX history for this snapshot.")
        : <>{ru ? "Прямые переводы TRX. Проверено транзакций адреса" : "Direct TRX transfers. Account transactions inspected"} · {native.scanned}.
          {native.status === "partial" ? (ru ? " Загрузка прервалась. Показаны полученные страницы." : " Collection was interrupted. Showing the pages received.")
            : native.hasMore && (ru ? " Более ранние операции за пределами окна." : " Earlier activity falls outside the window.")}</>}</p>}
    {asset !== "TRX" && <TronTransferConflicts disputes={disputes} lang={lang} />}
    {asset !== "TRX" && usdtUnavailable && <p className="text-xs text-ink-soft">{ru ? "История USDT недоступна в этом снимке." : "USDT history is unavailable in this snapshot."}</p>}
    {rows.length > 0 && <ol className="divide-y divide-rule">
      {rows.slice(0, limit).map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <div className="min-w-0 space-y-1">
          <span className="font-semibold tabular-nums">{row.amount}</span> · {directions[row.direction]}
          {row.time && <time className="block text-xs text-ink-soft">{fmtDateTime(new Date(row.time).toISOString(), lang, true)} UTC</time>}
          {row.peer && <span className="block break-all font-mono text-xs">{row.peer}</span>}
          <a href={transactionUrl(row)} target="_blank" rel="noreferrer" className="block break-all font-mono text-xs text-brand underline">{row.txId}</a>
        </div>
        <AnalyzeTransactionLink lang={lang} chain="tron" txId={row.txId} />
      </li>)}
    </ol>}
    {!rows.length && <p className="text-ink-soft">{ru ? "Нет сохранённых строк для выбранного фильтра." : "No saved rows match the filter."}</p>}
    {limit < rows.length && <button type="button" className="min-h-10 text-brand underline" onClick={() => setLimit(limit + 25)}>
      {ru ? "Показать ещё" : "Show more"}</button>}
  </section>;
}

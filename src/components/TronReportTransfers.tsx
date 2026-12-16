"use client";

import { useState } from "react";
import { AnalyzeTransactionLink } from "./AnalyzeTransactionLink";
import { TronTransferConflicts } from "./TronTransferConflicts";
import { AddressText } from "@/components/ui/AddressText";
import { Button } from "@/components/ui/Button";
import { Field, Select } from "@/components/ui/Field";
import { fmtDateTime, getDict, type Lang } from "@/lib/i18n";
import { transactionUrl } from "@/lib/risk/evidence";
import { formatGraphUnits } from "@/lib/risk/graph-transfer-filter";
import type { NativeTrxHistory, TransactionEvidence, TronTransferConflict } from "@/lib/risk/types";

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

/** Ссылка на транзакцию в обозревателе (новая вкладка): короткий хеш, полный — в подсказке и для экранного диктора. */
export function TxLink({ txId, url, lang }: { txId: string; url: string; lang: Lang }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" translate="no" className="link inline-flex min-h-11 items-center">
      <AddressText value={txId} kind="hash" display="short" lang={lang} />
    </a>
  );
}

export function TronReportTransfers({ evidence, native, conflicts = [], usdtUnavailable, address, lang, direction, hash }: Props) {
  const ru = lang === "ru";
  const locale = getDict(lang).locale;
  const [asset, setAsset] = useState("all");
  const [flow, setFlow] = useState("all");
  const [limit, setLimit] = useState(25);
  const selectedDirection = direction && direction !== "all" ? direction : flow;
  // Фильтр — во множественном числе, строка — в единственном.
  const directions: Record<string, string> = ru
    ? { all: "Все", incoming: "Входящие", outgoing: "Исходящие", self: "Самопереводы" }
    : { all: "All", incoming: "Incoming", outgoing: "Outgoing", self: "Self-transfers" };
  const rowDirection: Record<string, string> = ru
    ? { incoming: "Входящий", outgoing: "Исходящий", self: "Самоперевод" }
    : { incoming: "Incoming", outgoing: "Outgoing", self: "Self-transfer" };
  const disputes = conflicts.filter(event => (!hash || event.txId === hash.toLowerCase()) &&
    (selectedDirection === "all" || event.observations.some(row => {
      const direction = row.from === address && row.to === address ? "self" : row.from === address ? "outgoing" : row.to === address ? "incoming" : undefined;
      return direction === selectedDirection;
    })));
  const rows = [
    ...evidence.filter(tx => tx.asset === "USDT").map((tx, index) => ({
      id: "usdt-" + index, txId: tx.txId, asset: tx.asset, direction: tx.direction, time: tx.timestamp,
      peer: tx.from[0] === address ? tx.to[0] : tx.from[0],
      amount: (tx.amountUnits ? formatGraphUnits(tx.amountUnits, "USDT", locale) : tx.amount.toLocaleString(locale, { maximumFractionDigits: 6 })) + "\u00a0USDT",
    })),
    ...(native?.transfers ?? []).map(tx => ({
      id: tx.txId + ":" + tx.contractIndex, txId: tx.txId, asset: "TRX" as const, direction: tx.direction,
      time: tx.timestamp, peer: tx.from === address ? tx.to : tx.from, amount: formatGraphUnits(tx.units, "TRX", locale) + "\u00a0TRX",
    })),
  ].filter(row => (asset === "all" || row.asset === asset) && (selectedDirection === "all" || row.direction === selectedDirection)
    && (!hash || row.txId.toLowerCase() === hash.toLowerCase())).sort((a, b) => (b.time ?? 0) - (a.time ?? 0) || a.id.localeCompare(b.id));
  return <section aria-label={ru ? "Переводы в снимке" : "Snapshot transfers"} className="space-y-4">
    <div className="flex flex-wrap items-end gap-4">
      <Field label={ru ? "Актив" : "Asset"}>
        <Select value={asset} onChange={e => { setAsset(e.target.value); setLimit(25); }}>
          <option value="all">{ru ? "Все активы" : "All assets"}</option><option>USDT</option><option>TRX</option>
        </Select>
      </Field>
      {(!direction || direction === "all") && <Field label={ru ? "Направление" : "Direction"}>
        <Select value={flow} onChange={e => { setFlow(e.target.value); setLimit(25); }}>
          {Object.entries(directions).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </Select>
      </Field>}
      <p role="status" className="flex min-h-11 items-center text-sm text-ink-soft">{ru ? "Строк" : "Rows"}: {rows.length}</p>
    </div>
    {asset !== "USDT" && <p className="text-sm text-ink-soft">{!native
      ? (ru ? "В этом снимке история TRX не собиралась." : "TRX history was not collected for this snapshot.")
      : native.status === "error"
        ? (ru ? "TronGrid не вернул историю TRX при формировании снимка." : "TronGrid did not return TRX history for this snapshot.")
        : <>{ru ? "Прямые переводы TRX. Проверено транзакций адреса" : "Direct TRX transfers. Account transactions inspected"}: {native.scanned}.
          {native.status === "partial" ? (ru ? " Загрузка прервалась. Показаны полученные страницы." : " Collection was interrupted. Showing the pages received.")
            : native.hasMore && (ru ? " Более ранние операции за пределами окна." : " Earlier activity falls outside the window.")}</>}</p>}
    {asset !== "TRX" && <TronTransferConflicts disputes={disputes} lang={lang} />}
    {asset !== "TRX" && usdtUnavailable && <p className="text-sm text-ink-soft">{ru ? "История USDT недоступна в этом снимке." : "USDT history is unavailable in this snapshot."}</p>}
    {rows.length > 0 && <ol className="divide-y divide-rule border-y border-rule">
      {rows.slice(0, limit).map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
        <div className="min-w-0">
          <p><span className="font-semibold tabular-nums">{row.amount}</span> · {rowDirection[row.direction]}</p>
          {row.time && <p className="text-sm text-ink-soft">{fmtDateTime(new Date(row.time).toISOString(), lang)}{"\u00a0"}UTC</p>}
          {row.peer && <p translate="no" className="text-sm"><AddressText value={row.peer} display="short" lang={lang} /></p>}
          <TxLink txId={row.txId} url={transactionUrl(row)} lang={lang} />
        </div>
        <AnalyzeTransactionLink lang={lang} chain="tron" txId={row.txId} />
      </li>)}
    </ol>}
    {!rows.length && <p className="text-ink-soft">{ru ? "Нет сохранённых строк для выбранного фильтра." : "No saved rows match the filter."}</p>}
    {limit < rows.length && <Button onClick={() => setLimit(limit + 25)}>{ru ? "Показать ещё" : "Show more"}</Button>}
  </section>;
}

"use client";

import { useState } from "react";
import { AnalyzeTransactionLink } from "./AnalyzeTransactionLink";
import { TronTransferConflicts } from "./TronTransferConflicts";
import { AddressText } from "@/components/ui/AddressText";
import { Button } from "@/components/ui/Button";
import { Field, Select } from "@/components/ui/Field";
import { getDict, type Lang } from "@/lib/i18n";
import { compactDateTime } from "@/lib/i18n/report";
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
  /** false: the public report's list, newest first, without the asset and direction filters and the per-row analysis link. */
  filters?: boolean;
  /** Rows shown before «Показать ещё 25». */
  initial?: number;
  /** Captions of known counterparties («Заморожен Tether», a service label) in place of the short address. */
  labels?: Record<string, string>;
};

const STEP = 25;

/** Ссылка на транзакцию в обозревателе (новая вкладка): короткий хеш, полный — в подсказке и для экранного диктора. */
export function TxLink({ txId, url, lang }: { txId: string; url: string; lang: Lang }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" translate="no" className="link inline-flex min-h-11 items-center">
      <AddressText value={txId} kind="hash" display="short" lang={lang} />
    </a>
  );
}

export function TronReportTransfers({ evidence, native, conflicts = [], usdtUnavailable, address, lang, direction, hash, filters = true, initial = STEP, labels = {} }: Props) {
  const ru = lang === "ru";
  const locale = getDict(lang).locale;
  const [asset, setAsset] = useState("all");
  const [flow, setFlow] = useState("all");
  const [limit, setLimit] = useState(initial);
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
  // The public list puts the rows first and the notes about the TRX and USDT history under them.
  const note = `text-sm text-ink-soft${filters ? "" : " order-last"}`;
  return <section aria-label={ru ? "Переводы в снимке" : "Snapshot transfers"} className="flex flex-col gap-4">
    {filters && <div className="flex flex-wrap items-end gap-4">
      <Field label={ru ? "Актив" : "Asset"}>
        <Select value={asset} onChange={e => { setAsset(e.target.value); setLimit(initial); }}>
          <option value="all">{ru ? "Все активы" : "All assets"}</option><option>USDT</option><option>TRX</option>
        </Select>
      </Field>
      {(!direction || direction === "all") && <Field label={ru ? "Направление" : "Direction"}>
        <Select value={flow} onChange={e => { setFlow(e.target.value); setLimit(initial); }}>
          {Object.entries(directions).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </Select>
      </Field>}
      <p role="status" className="flex min-h-11 items-center text-sm text-ink-soft">{ru ? "Строк" : "Rows"}: {rows.length}</p>
    </div>}
    {asset !== "USDT" && <p className={note}>{!native
      ? (ru ? "В этом снимке история TRX не собиралась." : "TRX history was not collected for this snapshot.")
      : native.status === "error"
        ? (ru ? "TronGrid не вернул историю TRX при формировании снимка." : "TronGrid did not return TRX history for this snapshot.")
        : <>{ru ? "Прямые переводы TRX. Проверено транзакций адреса" : "Direct TRX transfers. Account transactions inspected"}: {native.scanned}.
          {native.status === "partial" ? (ru ? " Загрузка прервалась. Показаны полученные страницы." : " Collection was interrupted. Showing the pages received.")
            : native.hasMore && (ru ? " Более ранние операции за пределами окна." : " Earlier activity falls outside the window.")}</>}</p>}
    {asset !== "TRX" && <TronTransferConflicts disputes={disputes} lang={lang} />}
    {asset !== "TRX" && usdtUnavailable && <p className={note}>{ru ? "История USDT недоступна в этом снимке." : "USDT history is unavailable in this snapshot."}</p>}
    {/* A row: date and time (UTC) · direction · counterparty · amount · short hash. */}
    {rows.length > 0 && <ol className="divide-y divide-rule">
      {rows.slice(0, limit).map(row => <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5">
        <span className="type-meta w-34 shrink-0 text-ink-soft">{row.time ? compactDateTime(row.time, lang) : "—"}</span>
        <span className="flex min-w-0 flex-1 basis-40 items-center gap-2">
          <span aria-hidden className="w-4 shrink-0 text-center font-bold">{row.direction === "incoming" ? "←" : row.direction === "outgoing" ? "→" : "↔"}</span>
          <span className="sr-only">{rowDirection[row.direction]}</span>
          {row.peer && labels[row.peer] ? <span className="truncate font-semibold" title={row.peer}>{labels[row.peer]}</span>
            : row.peer && <span translate="no"><AddressText value={row.peer} display="short" lang={lang} /></span>}
        </span>
        <span className="font-bold whitespace-nowrap tabular-nums">{row.amount}</span>
        <TxLink txId={row.txId} url={transactionUrl(row)} lang={lang} />
        {filters && <AnalyzeTransactionLink lang={lang} chain="tron" txId={row.txId} />}
      </li>)}
    </ol>}
    {!rows.length && <p className="text-ink-soft">{ru ? "Нет сохранённых строк для выбранного фильтра." : "No saved rows match the filter."}</p>}
    {limit < rows.length && <Button size="sm" className="self-start" onClick={() => setLimit(limit + STEP)}>
      {ru ? `Показать ещё ${Math.min(STEP, rows.length - limit)}` : `Show ${Math.min(STEP, rows.length - limit)} more`}
    </Button>}
  </section>;
}

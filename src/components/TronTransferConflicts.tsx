import type { ReactNode } from "react";
import { Disclosure } from "@/components/ui/Disclosure";
import { fmtDateTime, getDict, type Lang } from "@/lib/i18n";
import { transactionUrl } from "@/lib/risk/evidence";
import { formatGraphUnits } from "@/lib/risk/graph-transfer-filter";
import type { TronTransferConflict } from "@/lib/risk/types";

export function TronTransferConflicts({ disputes, lang, renderDecision }: { disputes?: TronTransferConflict[]; lang: Lang; renderDecision?: (event: TronTransferConflict) => ReactNode }) {
  if (!disputes?.length) return null;
  const ru = lang === "ru";
  const locale = getDict(lang).locale;
  const utc = (iso: string) => `${fmtDateTime(iso, lang)}\u00a0UTC`;
  return <Disclosure tone="panel" count={disputes.length} summary={<span className="text-warn-text">{ru ? "Спорные события USDT" : "Disputed USDT events"}</span>}>
      <p className="mb-2 text-sm">{ru ? "У одного события разные данные. Спорные значения исключены из сумм переводов и связей." : "Records disagree about the same event. Disputed values are excluded from transfer totals and connections."}</p>
      <ul className="divide-y divide-rule text-sm">{disputes.map(event => <li key={event.txId + ":" + event.eventIndex} className="py-2">
        <p><span translate="no" className="type-mono break-all">{event.txId}</span> · {ru ? "событие" : "event"} {event.eventIndex}</p>
        <a className="link inline-flex min-h-11 items-center" href={transactionUrl({ txId: event.txId, asset: "USDT" })} target="_blank" rel="noreferrer">{ru ? "Открыть квитанцию в TRONSCAN" : "View receipt on TRONSCAN"}</a>
        <ul>{event.observations.map((row, index) => <li key={index} className="mt-2 break-words border-l border-rule pl-3">
          <strong className="tabular-nums">{formatGraphUnits(row.amountUnits, "USDT", locale)}{"\u00a0"}USDT</strong>
          {" · "}{row.source === "snapshot" ? (ru ? "Снимок" : "Snapshot") : row.source === "account_history" ? (ru ? "История адреса" : "Address history") : (ru ? "Журнал транзакции" : "Transaction events")}
          {row.checkedAt && <span> · {utc(row.checkedAt)}</span>}
          {row.timestamp !== undefined && <span> · {ru ? "Перевод" : "Transfer"} {utc(new Date(row.timestamp).toISOString())}</span>}
          <span translate="no" className="type-mono block break-all">{row.from} → {row.to}</span>
        </li>)}</ul>
        {renderDecision?.(event)}
      </li>)}</ul>
    </Disclosure>;
}

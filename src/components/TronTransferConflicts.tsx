import { fmtDateTime, type Lang } from "@/lib/i18n";
import type { TronTransferConflict } from "@/lib/risk/types";
import { formatTransactionAmount } from "@/lib/transactions/model";

import { transactionUrl } from "@/lib/risk/evidence";
import type { ReactNode } from "react";

export function TronTransferConflicts({ disputes, lang, renderDecision }: { disputes?: TronTransferConflict[]; lang: Lang; renderDecision?: (event: TronTransferConflict) => ReactNode }) {
  if (!disputes?.length) return null;
  const ru = lang === "ru";
  return <details className="rounded-lg border border-rule p-3">
      <summary className="cursor-pointer text-sm font-medium text-warn-text">{ru ? "Спорные события USDT" : "Disputed USDT events"} · {disputes.length}</summary>
      <p className="my-2 text-sm">{ru ? "У одного события разные данные. Спорные значения исключены из сумм переводов и связей." : "Records disagree about the same event. Disputed values are excluded from transfer totals and connections."}</p>
      <ul className="divide-y divide-rule text-sm">{disputes.map(event => <li key={event.txId + ":" + event.eventIndex} className="py-2">
        <span className="break-all font-mono">{event.txId}</span> · {ru ? "событие" : "event"} {event.eventIndex}
        <a className="ml-2 text-brand underline" href={transactionUrl({ txId: event.txId, asset: "USDT" })} target="_blank" rel="noreferrer">{ru ? "Открыть квитанцию в TRONSCAN" : "View receipt on TRONSCAN"}</a>
        <ul>{event.observations.map((row, index) => <li key={index} className="mt-2 break-words border-l border-rule pl-3">
          <strong>{formatTransactionAmount(row.amountUnits, "USDT", lang)}</strong>
          {" · "}{row.source === "snapshot" ? (ru ? "Снимок" : "Snapshot") : row.source === "account_history" ? (ru ? "История адреса" : "Address history") : (ru ? "Журнал транзакции" : "Transaction events")}
          {row.checkedAt && <span> · {fmtDateTime(row.checkedAt, lang, true)} UTC</span>}
          {row.timestamp !== undefined && <span> · {ru ? "Перевод" : "Transfer"} {fmtDateTime(new Date(row.timestamp).toISOString(), lang, true)} UTC</span>}
          <span className="block break-all font-mono text-xs">{row.from} → {row.to}</span>
        </li>)}</ul>
        {renderDecision?.(event)}
      </li>)}</ul>
    </details>;
}

import type { RiskReport } from "@/lib/risk/types";
import { TronReportTransfers } from "./TronReportTransfers";
import { AnalyzeTransactionLink } from "@/components/AnalyzeTransactionLink";
import { fmtDateTime, getDict, type Lang } from "@/lib/i18n";
import { historyWindowText, type reportPresentation } from "@/lib/i18n/report";
import { transactionUrl } from "@/lib/risk/evidence";

export function Evidence({ report, lang, keyTransactions }: {
  report: RiskReport;
  lang: Lang;
  keyTransactions: ReturnType<typeof reportPresentation>["keyTransactions"];
}) {
  const ru = lang === "ru";
  const d = getDict(lang);
  return (
    <section className="mt-12 border-t border-rule pt-10">
      <h2 className="text-lg font-semibold">{report.chain === "tron" ? (ru ? "Переводы адреса" : "Address transfers") : ru ? "Транзакции — основание проверки" : "Transactions — check evidence"}</h2>
      <p className="mt-2 max-w-3xl text-sm text-ink-soft">
        {report.chain === "bitcoin"
          ? (ru ? "Последние 50 подтверждённых транзакций. Сумма — изменение средств адреса, исходящие включают комиссию. Общие входы транзакции не доказывают принадлежность адресов одному владельцу." : "Latest 50 confirmed transactions. Amount is the address’s net flow; outgoing amounts include fees. Shared inputs do not prove common ownership.")
          : (ru ? "Оценка риска учитывает переводы USDT. Для TRX показана история прямых платежей." : "The risk assessment uses USDT transfers. TRX history shows direct payments.")}
      </p>
      {keyTransactions.length > 0 && (
        <section className="mt-4 rounded-xl border border-rule p-4" aria-label={d.report.keyTransactions}>
          <h3 className="font-semibold">{d.report.keyTransactions}</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {keyTransactions.map(tx => <li key={tx.href} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <a href={tx.href} target="_blank" rel="noreferrer" className="min-w-0 break-all font-mono text-brand underline">{tx.txId}</a>
              <AnalyzeTransactionLink lang={lang} chain={report.chain} txId={tx.txId} />
            </li>)}
          </ul>
        </section>
      )}
      {report.chain === "tron" ? <TronReportTransfers lang={lang} address={report.address} evidence={report.evidence ?? []}
        native={report.nativeTrxHistory} conflicts={report.tronTransferConflicts} usdtUnavailable={report.facts.historyStatus === "error"} /> : <>
      <ul className="mt-4 divide-y divide-rule">
        {report.evidence?.map((e, i) => (
          <li key={`${e.txId}:${i}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <a target="_blank" rel="noreferrer" className="break-all font-mono text-sm text-brand underline" href={transactionUrl(e)}>{e.txId}</a>
              <p className="text-xs text-ink-soft">
                {e.timestamp ? fmtDateTime(new Date(e.timestamp).toISOString(), lang) : "—"} · {e.direction === "incoming" ? (ru ? "Входящий" : "Incoming") : e.direction === "outgoing" ? (ru ? "Исходящий" : "Outgoing") : (ru ? "Внутренний" : "Self")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm tabular-nums">{e.amount.toLocaleString(d.locale, { maximumFractionDigits: e.asset === "BTC" ? 8 : 6 })} {e.asset}</p>
              <AnalyzeTransactionLink lang={lang} chain={report.chain} txId={e.txId} />
            </div>
          </li>
        ))}
      </ul>
      {!report.evidence?.length && <p className="mt-4 text-sm text-ink-soft">{historyWindowText(report, lang)}</p>}
      </>}
    </section>
  );
}

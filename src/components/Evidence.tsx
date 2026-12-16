import { AnalyzeTransactionLink } from "@/components/AnalyzeTransactionLink";
import { TronReportTransfers, TxLink } from "@/components/TronReportTransfers";
import { Disclosure } from "@/components/ui/Disclosure";
import { fmtDateTime, getDict, type Lang } from "@/lib/i18n";
import { historyWindowText, type reportPresentation } from "@/lib/i18n/report";
import { transactionUrl } from "@/lib/risk/evidence";
import type { RiskReport } from "@/lib/risk/types";

export function Evidence({ report, lang, keyTransactions }: {
  report: RiskReport;
  lang: Lang;
  keyTransactions: ReturnType<typeof reportPresentation>["keyTransactions"];
}) {
  const ru = lang === "ru";
  const d = getDict(lang);
  const r = d.report;
  const btc = report.chain === "bitcoin";
  const evidence = report.evidence ?? [];
  const tronRows = evidence.filter((tx) => tx.asset === "USDT").length + (report.nativeTrxHistory?.transfers.length ?? 0);
  return (
    <section aria-labelledby="transfers-title" className="mt-10 border-t border-rule pt-8">
      <h2 id="transfers-title" className="type-h2">{btc ? (ru ? "Транзакции — основание проверки" : "Transactions — check evidence") : (ru ? "Переводы адреса" : "Address transfers")}</h2>
      <p className="mt-2 max-w-[70ch] text-ink-soft">
        {btc
          ? (ru ? "Последние 50 подтверждённых транзакций. Сумма — изменение средств адреса, исходящие включают комиссию. Общие входы транзакции не доказывают принадлежность адресов одному владельцу." : "Latest 50 confirmed transactions. Amount is the address’s net flow; outgoing amounts include fees. Shared inputs do not prove common ownership.")
          : (ru ? "Оценка риска учитывает переводы USDT. Для TRX показана история прямых платежей." : "The risk assessment uses USDT transfers. TRX history shows direct payments.")}
      </p>
      {keyTransactions.length > 0 && (
        <div className="mt-6">
          <h3 className="type-h3">{r.keyTransactions}</h3>
          <ul className="mt-2 divide-y divide-rule border-y border-rule">
            {keyTransactions.map((tx) => (
              <li key={tx.href} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-1">
                <TxLink txId={tx.txId} url={tx.href} lang={lang} />
                <AnalyzeTransactionLink lang={lang} chain={report.chain} txId={tx.txId} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="mt-6">
        {!btc ? (
          <Disclosure summary={r.allTransfers} count={tronRows}>
            <TronReportTransfers lang={lang} address={report.address} evidence={evidence}
              native={report.nativeTrxHistory} conflicts={report.tronTransferConflicts} usdtUnavailable={report.facts.historyStatus === "error"} />
          </Disclosure>
        ) : evidence.length ? (
          <Disclosure summary={r.allTransactions} count={evidence.length}>
            <ul className="divide-y divide-rule border-y border-rule">
              {evidence.map((e, i) => (
                <li key={`${e.txId}:${i}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                  <div className="min-w-0">
                    <TxLink txId={e.txId} url={transactionUrl(e)} lang={lang} />
                    <p className="text-sm text-ink-soft">
                      {e.timestamp ? `${fmtDateTime(new Date(e.timestamp).toISOString(), lang)}\u00a0UTC` : "—"} · {e.direction === "incoming" ? (ru ? "Входящий" : "Incoming") : e.direction === "outgoing" ? (ru ? "Исходящий" : "Outgoing") : (ru ? "Внутренний" : "Self")}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <p className="font-medium tabular-nums">{e.amount.toLocaleString(d.locale, { maximumFractionDigits: e.asset === "BTC" ? 8 : 6 })}{"\u00a0"}{e.asset}</p>
                    <AnalyzeTransactionLink lang={lang} chain={report.chain} txId={e.txId} />
                  </div>
                </li>
              ))}
            </ul>
          </Disclosure>
        ) : (
          <p className="text-ink-soft">{historyWindowText(report, lang)}</p>
        )}
      </div>
    </section>
  );
}

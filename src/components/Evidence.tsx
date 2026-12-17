import { AnalyzeTransactionLink } from "@/components/AnalyzeTransactionLink";
import { TronReportTransfers, TxLink } from "@/components/TronReportTransfers";
import { buttonClass } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { getDict, type Lang } from "@/lib/i18n";
import { compactDateTime, counterpartyCaption, historyWindowText, type reportPresentation } from "@/lib/i18n/report";
import { transactionUrl } from "@/lib/risk/evidence";
import type { RiskReport, TransactionEvidence } from "@/lib/risk/types";

/** Rows before «Показать ещё»: the report's «Переводы» opens short. */
const FIRST_ROWS = 5;

/**
 * «Переводы» of a report: the snapshot's transfers, newest first, a row each: date and time · direction · counterparty · amount ·
 * short hash. Under them the key transactions of the PDF, each with its analysis link.
 */
export function Evidence({ report, lang, keyTransactions }: {
  report: RiskReport;
  lang: Lang;
  keyTransactions: ReturnType<typeof reportPresentation>["keyTransactions"];
}) {
  const ru = lang === "ru";
  const r = getDict(lang).report;
  const btc = report.chain === "bitcoin";
  const evidence = report.evidence ?? [];
  const labels = Object.fromEntries(report.counterparties.flatMap((c) => {
    const caption = counterpartyCaption(c, lang);
    return caption ? [[c.address, caption]] : [];
  }));
  return (
    <div className="grid gap-4 rounded-card border border-rule bg-surface px-4 py-3 shadow-card sm:px-6 sm:py-4">
      {!btc ? (
        <TronReportTransfers lang={lang} address={report.address} evidence={evidence} native={report.nativeTrxHistory}
          conflicts={report.tronTransferConflicts} usdtUnavailable={report.facts.historyStatus === "error"}
          filters={false} initial={FIRST_ROWS} labels={labels} />
      ) : evidence.length ? (
        <BitcoinRows evidence={evidence} lang={lang} />
      ) : (
        <p className="text-ink-soft">{historyWindowText(report, lang)}</p>
      )}
      {keyTransactions.length > 0 && (
        <Disclosure summary={r.keyTransactions} count={keyTransactions.length}>
          <ul className="divide-y divide-rule">
            {keyTransactions.map((tx) => (
              <li key={tx.href} className="flex flex-wrap items-center justify-between gap-x-4">
                <TxLink txId={tx.txId} url={tx.href} lang={lang} />
                <AnalyzeTransactionLink lang={lang} chain={report.chain} txId={tx.txId} />
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
      <p className="type-small text-ink-soft">
        {btc
          ? (ru ? "Последние 50 подтверждённых транзакций. Сумма — изменение средств адреса, исходящие включают комиссию. Общие входы транзакции не доказывают принадлежность адресов одному владельцу." : "Latest 50 confirmed transactions. Amount is the address’s net flow; outgoing amounts include fees. Shared inputs do not prove common ownership.")
          : (ru ? "Оценка риска учитывает переводы USDT. Для TRX показана история прямых платежей." : "The risk assessment uses USDT transfers. TRX history shows direct payments.")}
      </p>
    </div>
  );
}

/** Bitcoin transactions, newest first; the rows after the first five open under «Показать ещё». */
function BitcoinRows({ evidence, lang }: { evidence: TransactionEvidence[]; lang: Lang }) {
  const ru = lang === "ru";
  const locale = getDict(lang).locale;
  const rows = [...evidence].sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));
  const row = (e: TransactionEvidence, i: number) => (
    <li key={`${e.txId}:${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5">
      <span className="type-meta w-34 shrink-0 text-ink-soft">{e.timestamp ? compactDateTime(e.timestamp, lang) : "—"}</span>
      <span aria-hidden className="w-4 shrink-0 text-center font-bold">{e.direction === "incoming" ? "←" : e.direction === "outgoing" ? "→" : "↔"}</span>
      <span className="sr-only">{e.direction === "incoming" ? (ru ? "Входящий" : "Incoming") : e.direction === "outgoing" ? (ru ? "Исходящий" : "Outgoing") : (ru ? "Внутренний" : "Self")}</span>
      <span className="min-w-0 flex-1 basis-24 font-bold whitespace-nowrap tabular-nums">{e.amount.toLocaleString(locale, { maximumFractionDigits: 8 })}{" "}{e.asset}</span>
      <TxLink txId={e.txId} url={transactionUrl(e)} lang={lang} />
    </li>
  );
  return (
    <div className="grid gap-2">
      <ol className="divide-y divide-rule">{rows.slice(0, FIRST_ROWS).map(row)}</ol>
      {rows.length > FIRST_ROWS && (
        <details className="group">
          <summary className={`${buttonClass("secondary", "sm")} list-none group-open:hidden [&::-webkit-details-marker]:hidden`}>
            {ru ? `Показать ещё ${rows.length - FIRST_ROWS}` : `Show ${rows.length - FIRST_ROWS} more`}
          </summary>
          <ol className="divide-y divide-rule">{rows.slice(FIRST_ROWS).map((e, i) => row(e, i + FIRST_ROWS))}</ol>
        </details>
      )}
    </div>
  );
}

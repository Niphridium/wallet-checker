import Link from "next/link";
import { describeBitcoinOutputs, type BitcoinOutputPattern } from "@/lib/bitcoin/output-pattern";
import { href, type Lang } from "@/lib/i18n";
import { savedTransactions } from "@/lib/reports/saved-risk";
import { transactionUrl } from "@/lib/risk/evidence";
import type { RiskReport } from "@/lib/risk/types";
import { formatTransactionAmount, transactionHistoryPath, type TransactionDetails } from "@/lib/transactions/model";
import { Disclosure } from "@/components/ui/Disclosure";

function Criteria({ lang }: { lang: Lang }) {
  return <p className="type-small text-ink-soft">{lang === "ru"
    ? "Ищем два или более разных входных адреса и одинаковую сумму на выходах как минимум у трёх разных адресов. Такая структура возможна и при пакетной выплате. Принадлежность адресов и участие в CoinJoin требуют отдельных доказательств."
    : "Look for two or more distinct input addresses and the same output amount at three or more distinct addresses. Batch payments can also have this structure. Establishing ownership or CoinJoin participation requires separate evidence."}</p>;
}

function Groups({ pattern, lang }: { pattern: BitcoinOutputPattern; lang: Lang }) {
  const ru = lang === "ru";
  return <div className="space-y-2 text-sm">
    <p>{ru ? "Разных входных адресов" : "Distinct input addresses"} · {pattern.inputAddresses}</p>
    {pattern.groups.map(group => <Disclosure key={group.units}
      summary={`${formatTransactionAmount(group.units, "BTC", lang)} · ${ru ? "адресов с такой суммой" : "distinct addresses receiving this amount"} · ${group.distinctAddresses}`}>
      <ul className="space-y-1">{group.examples.map(example => <li key={example.index} className="font-mono text-xs break-all" translate="no">
        {ru ? "Выход" : "Output"} #{example.index} · {example.address}
      </li>)}</ul>
    </Disclosure>)}
    {pattern.partial && <p className="text-ink-soft">{ru ? "Для части входов или выходов нет данных об адресе или сумме." : "Some inputs or outputs lack address or amount data."}</p>}
  </div>;
}

export function BitcoinTransactionPattern({ tx, lang }: { tx: Extract<TransactionDetails, { chain: "bitcoin" }>; lang: Lang }) {
  if (tx.inputs.some(input => input.kind === "coinbase")) return null;
  const pattern = describeBitcoinOutputs(tx.inputs.map(input => input.kind === "previous_output" ? input.address : null), tx.outputs);
  return <div className="border-t border-rule pt-3 sm:col-span-2"><Disclosure defaultOpen={pattern.groups.length > 0}
    summary={lang === "ru" ? "Проверка структуры CoinJoin" : "CoinJoin pattern review"}>
    <div className="space-y-2"><Criteria lang={lang} />
      {!pattern.groups.length && <p className="text-sm">{lang === "ru" ? "В доступных данных сочетание признаков не найдено." : "No matching combination in the available data."}</p>}
      <Groups pattern={pattern} lang={lang} />
    </div>
  </Disclosure></div>;
}

export function BitcoinWalletPatterns({ report, lang }: { report: RiskReport; lang: Lang }) {
  const ru = lang === "ru";
  const transactions = savedTransactions(report, "all").filter(tx => tx.asset === "BTC");
  const examined = transactions.filter(tx => tx.bitcoinOutputPattern?.version === 1);
  const matches = examined.filter(tx => tx.bitcoinOutputPattern!.groups.length);
  const partial = examined.filter(tx => tx.bitcoinOutputPattern!.partial).length;
  return <section className="space-y-3 text-sm">
    <Criteria lang={lang} />
    {examined.length ? <>
      <p>{ru ? "Проверено транзакций в отчёте" : "Transactions reviewed in report"} · {examined.length} / {transactions.length}
        {partial > 0 && <> · {ru ? "с неполными данными" : "with partial data"} · {partial}</>}</p>
      <p className="font-bold">{ru ? "Совпадений по структуре" : "Structural matches"} · {matches.length}</p>
      {matches.map(tx => <article key={tx.txId} className="space-y-2 border-t border-rule pt-3">
        <a className="link inline-flex min-h-11 items-center break-all font-mono" href={transactionUrl(tx)} target="_blank" rel="noreferrer">{tx.txId}</a>
        <Groups pattern={tx.bitcoinOutputPattern!} lang={lang} />
        <Link className="link inline-flex min-h-11 items-center" href={href(transactionHistoryPath({ chain: "bitcoin", hash: tx.txId }), lang)}>
          {ru ? "Найти сохранённый разбор транзакции" : "Find saved transaction analysis"}
        </Link>
      </article>)}
    </> : <p>{transactions.length ? (ru ? "В этой версии отчёта структура выходов не сохранена." : "This report version does not contain an output-pattern review.")
      : (ru ? "В сохранённом отчёте нет транзакций Bitcoin для разбора." : "This saved report has no Bitcoin transactions to review.")}</p>}
  </section>;
}

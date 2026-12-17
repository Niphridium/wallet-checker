import { fmtDateTime, type Lang } from "@/lib/i18n";
import { savedFundSources, type FundSourceKind } from "@/lib/reports/fund-sources";
import { transactionUrl } from "@/lib/risk/evidence";
import type { RiskReport } from "@/lib/risk/types";
import { Disclosure } from "@/components/ui/Disclosure";

const categories: Record<FundSourceKind, Record<Lang, string>> = {
  ofac: { ru: "Адреса из OFAC SDN", en: "OFAC SDN addresses" },
  service: { ru: "Адреса с меткой сервиса", en: "Service-labelled addresses" },
  unlabelled: { ru: "Адреса без сохранённой метки", en: "Addresses without a saved label" },
  unattributed: { ru: "Отправитель не установлен", en: "Sender not attributed" },
};

export function FundSources({ report, lang, showHeading = true, outgoing = false }: { report: RiskReport; lang: Lang; showHeading?: boolean; outgoing?: boolean }) {
  const ru = lang === "ru";
  const { asset, scale, total, groups } = savedFundSources(report, outgoing ? "outgoing" : "incoming");
  const number = new Intl.NumberFormat(lang);
  const percent = new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 2 });
  const decimal = number.formatToParts(1.1).find(part => part.type === "decimal")?.value ?? ".";
  const base = BigInt(scale);
  const amount = (units: bigint) => {
    const fraction = ((units % base) + base).toString().slice(1).replace(/0+$/, "");
    return `${number.format(units / base)}${fraction ? decimal + fraction : ""} ${asset}`;
  };
  return <section className="space-y-3 border-t border-rule pt-5">
    {showHeading && <h3 className="type-h3">{outgoing ? (ru ? "Куда ушли средства" : "Fund destinations") : (ru ? "Источники средств" : "Sources of funds")}</h3>}
    <p className="type-small text-ink-soft">{outgoing ? (asset === "BTC"
      ? (ru ? "Показано чистое списание с адреса. Получатели указаны по сохранённым выходам транзакций. Нераспределённая сумма может включать комиссию или перевод с несколькими отправителями." : "Net amount spent by this address. Recipients come from attributed transaction outputs. The unallocated amount may include fees or spending with multiple input addresses.")
      : (ru ? "Получатели USDT и суммы по событиям перевода в сохранённом отчёте." : "USDT recipients and amounts from transfer events in this saved report.")) : ru
      ? "Разбивка входящих переводов во всём сохранённом отчёте. Метки относятся к непосредственным отправителям. Доли рассчитаны от суммы входящих переводов в отчёте."
      : "Incoming transfers across the saved report. Labels describe immediate senders. Shares use the total saved inflow."}</p>
    {!groups.length ? <p className="type-small text-ink-soft">{outgoing ? (ru ? "В сохранённом отчёте нет исходящих переводов с суммой." : "No outgoing transfers with saved amounts in this report.") : ru
      ? "В сохранённом отчёте нет входящих переводов с суммой. В старых отчётах детали могли не сохраняться."
      : "No incoming transfers with saved amounts in this report. Older reports may lack transaction details."}</p> : <>
      <p className="font-bold">{outgoing ? (ru ? "Списано по отчёту" : "Total spent in report") : (ru ? "Входящий объём по отчёту" : "Incoming volume in report")} · {amount(total)}</p>
      <div className="divide-y divide-rule">
        {groups.map(group => <div key={group.kind} className="text-sm"><Disclosure summary={<span className="min-w-0 break-words">
            {outgoing && group.kind === "unattributed" ? (ru ? "Сумма без установленного получателя" : "Amount without an attributed recipient") : categories[group.kind][lang]} · {amount(group.units)} · {percent.format(Number(group.units) / Number(total))}
          </span>}>
          <ul className="divide-y divide-rule">
            {group.rows.map(row => <li key={row.address ?? "unknown"} className="py-2">
              {row.address && <p className="font-mono break-all" translate="no">{row.address}</p>}
              {row.labels.length > 0 && <p className="text-ink-soft break-words">{row.labels.join(", ")}</p>}
              <Disclosure summary={amount(row.units) + " · " + (ru ? "Транзакции" : "Transactions")} count={row.transactions.size}>
                <ul className="space-y-2">
                  {[...row.transactions].map(([hash, tx]) => <li key={hash}>
                    <a className="link inline-flex min-h-11 items-center break-all font-mono" href={transactionUrl({ txId: hash, asset })} target="_blank" rel="noreferrer">{hash}</a>
                    <p className="type-small text-ink-soft">{amount(tx.units)}
                      {tx.timestamp && Number.isFinite(new Date(tx.timestamp).getTime()) ? ` · ${fmtDateTime(new Date(tx.timestamp).toISOString(), lang)} UTC` : ""}
                    </p>
                  </li>)}
                </ul>
              </Disclosure>
            </li>)}
          </ul>
        </Disclosure></div>)}
      </div>
    </>}
  </section>;
}

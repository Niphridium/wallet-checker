import { fmtDateTime, type Lang } from "@/lib/i18n";
import { savedFundSources, type FundSourceKind } from "@/lib/reports/fund-sources";
import { transactionUrl } from "@/lib/risk/evidence";
import type { RiskReport } from "@/lib/risk/types";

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
  return <section className="border-t border-rule pt-3">
    {showHeading && <h3 className="font-semibold">{outgoing ? (ru ? "Куда ушли средства" : "Fund destinations") : (ru ? "Источники средств" : "Sources of funds")}</h3>}
    <p className="mt-2 text-sm text-ink-soft">{outgoing ? (asset === "BTC"
      ? (ru ? "Показано чистое списание с адреса. Получатели указаны по сохранённым выходам транзакций. Нераспределённая сумма может включать комиссию или перевод с несколькими отправителями." : "Net amount spent by this address. Recipients come from attributed transaction outputs. The unallocated amount may include fees or spending with multiple input addresses.")
      : (ru ? "Получатели USDT и суммы по событиям перевода в снимке." : "USDT recipients and amounts from transfer events in this snapshot.")) : ru
      ? "Разбивка входящих переводов во всём сохранённом снимке. Метки относятся к непосредственным отправителям. Доли рассчитаны от суммы входящих переводов в снимке."
      : "Incoming transfers across the saved snapshot. Labels describe immediate senders. Shares use the total saved inflow."}</p>
    {!groups.length ? <p className="mt-2 text-sm text-ink-soft">{outgoing ? (ru ? "В снимке нет исходящих переводов с сохранённой суммой." : "No outgoing transfers with saved amounts in this snapshot.") : ru
      ? "В снимке нет входящих переводов с сохранённой суммой. Для старых снимков детали могли не сохраняться."
      : "No incoming transfers with saved amounts in this snapshot. Older snapshots may lack transaction details."}</p> : <>
      <p className="mt-3 text-sm font-semibold">{outgoing ? (ru ? "Списано в снимке" : "Total spent in snapshot") : (ru ? "Входящий объём в снимке" : "Incoming volume in snapshot")} · {amount(total)}</p>
      <div className="mt-2 divide-y divide-rule">
        {groups.map(group => <details key={group.kind} className="py-2 text-sm">
          <summary className="cursor-pointer font-medium">
            {outgoing && group.kind === "unattributed" ? (ru ? "Сумма без установленного получателя" : "Amount without an attributed recipient") : categories[group.kind][lang]} · {amount(group.units)} · {percent.format(Number(group.units) / Number(total))}
          </summary>
          <ul className="mt-2 divide-y divide-rule">
            {group.rows.map(row => <li key={row.address ?? "unknown"} className="py-2">
              {row.address && <p className="break-all font-mono">{row.address}</p>}
              {row.labels.length > 0 && <p className="break-words text-ink-soft">{row.labels.join(", ")}</p>}
              <details className="mt-1">
                <summary className="cursor-pointer">{amount(row.units)} · {ru ? "Транзакции" : "Transactions"} ({row.transactions.size})</summary>
                <ul className="mt-2 space-y-2">
                  {[...row.transactions].map(([hash, tx]) => <li key={hash}>
                    <a className="break-all font-mono text-brand underline" href={transactionUrl({ txId: hash, asset })} target="_blank" rel="noreferrer">{hash}</a>
                    <p className="text-ink-soft">{amount(tx.units)}
                      {tx.timestamp && Number.isFinite(new Date(tx.timestamp).getTime()) ? ` · ${fmtDateTime(new Date(tx.timestamp).toISOString(), lang)} UTC` : ""}
                    </p>
                  </li>)}
                </ul>
              </details>
            </li>)}
          </ul>
        </details>)}
      </div>
    </>}
  </section>;
}

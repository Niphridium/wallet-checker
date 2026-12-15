import type { Lang } from "@/lib/i18n";

export function MonitoringCoverage({ lang }: { lang: Lang }) {
  const ru = lang === "ru";
  return <>
    <p className="text-sm font-semibold">{ru ? "Источники мониторинга" : "Monitoring sources"}</p>
    <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-ink-soft">
      <li>{ru ? "OFAC SDN — санкционный список США." : "OFAC SDN — U.S. sanctions list."}</li>
      <li>{ru
        ? "TRON — баланс и история USDT (TRC20), проверка блокировки в контракте Tether."
        : "TRON — USDT (TRC20) balance and history, plus the Tether contract blocklist."}</li>
      <li>{ru ? "BTC — баланс и история транзакций Bitcoin." : "BTC — balance and Bitcoin transaction history."}</li>
    </ul>
    <p className="mt-2 text-sm text-ink-soft">{ru
      ? "OpenSanctions вне охвата мониторинга. Глубина истории ограничена."
      : "OpenSanctions is outside monitoring coverage. Transaction history is sampled."}</p>
  </>;
}

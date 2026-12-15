import Link from "next/link";
import { href, type Lang } from "@/lib/i18n";

export const analysisModes = ["wallet", "fund-sources", "fund-destinations", "coinjoin", "transaction", "sanctions", "trace"] as const;
export type AnalysisMode = typeof analysisModes[number];

export const analysisCopy = {
  wallet: {
    ru: ["Риск кошелька", "Оценка риска и доказательства. Можно запустить обычную или глубокую проверку."],
    en: ["Wallet risk", "Review risk and its evidence with a standard or deep check."],
  },
  "fund-sources": {
    ru: ["Источники средств", "Выберите сохранённую проверку, чтобы посмотреть входящие переводы и их отправителей."],
    en: ["Sources of funds", "Choose a saved check to see incoming transfers and their senders."],
  },
  "fund-destinations": {
    ru: ["Куда ушли средства", "Выберите снимок, чтобы увидеть непосредственных получателей и суммы исходящих переводов."],
    en: ["Fund destinations", "Choose a snapshot to see immediate recipients and amounts sent."],
  },
  coinjoin: {
    ru: ["Признаки CoinJoin", "Выберите снимок BTC, чтобы найти транзакции для ручного разбора."],
    en: ["CoinJoin patterns", "Choose a BTC snapshot to find transactions for manual review."],
  },
  transaction: {
    ru: ["Анализ транзакции", "Посмотрите статус, участников и точные суммы по хешу TRON или BTC."],
    en: ["Transaction analysis", "Look up a TRON or BTC transaction to see its status, participants and exact amounts."],
  },
  sanctions: {
    ru: ["Санкции и метки", "Точное совпадение адреса в OFAC SDN и ваших личных списках."],
    en: ["Sanctions and labels", "Find an exact address match in OFAC SDN and your personal lists."],
  },
  trace: {
    ru: ["Связь между адресами", "Найдите прямой перевод или путь через одного посредника в одной сети."],
    en: ["Connection between addresses", "Find a direct transfer or a path through one intermediary on the same network."],
  },
};

export function AnalysisNavigation({ lang, current }: { lang: Lang; current?: AnalysisMode }) {
  const ru = lang === "ru";
  return <nav aria-label={ru ? "Сценарии анализа" : "Analysis workflows"} className="flex flex-wrap gap-2">
    {analysisModes.map(mode => <Link key={mode} href={href(`/analysis/${mode}`, lang)} aria-current={mode === current ? "page" : undefined}
      className={`rounded-lg border px-4 py-2 text-sm ${mode === current ? "border-brand font-semibold text-brand" : "border-rule hover:border-brand"}`}>
      {analysisCopy[mode][lang][0]}
    </Link>)}
  </nav>;
}

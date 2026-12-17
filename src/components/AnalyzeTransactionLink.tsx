import Link from "next/link";
import { href, type Lang } from "@/lib/i18n";
import type { Chain } from "@/lib/risk/types";
import { parseTransactionLookup, transactionSearchQuery } from "@/lib/transactions/model";
import { shortAddr } from "@/shared/short-addr";

/** A link, not a button: it opens the transaction page in a new tab, and a list of transfers shows one per row (redesign-spec §2.1). */
export function AnalyzeTransactionLink({ chain, txId, lang }: { chain?: Chain; txId: string; lang: Lang }) {
  const lookup = parseTransactionLookup(chain, txId);
  if (!lookup) return null;
  const shortHash = shortAddr(lookup.hash);
  const ru = lang === "ru";
  return <Link
    className="link inline-flex tap items-center gap-1 text-sm"
    href={href(`/analysis/transaction?${transactionSearchQuery(lookup.chain, lookup.hash)}`, lang)}
    prefetch={false} target="_blank" rel="noopener"
    aria-label={ru ? `Анализ транзакции ${shortHash} в новой вкладке` : `Analyze transaction ${shortHash} in a new tab`}>
    {ru ? "Анализ транзакции" : "Analyze transaction"}
    <span aria-hidden="true">↗</span>
  </Link>;
}

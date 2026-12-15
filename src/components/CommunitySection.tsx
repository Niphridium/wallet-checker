import Link from "next/link";
import { communitySignal } from "@/lib/community/server";
import { communityDict } from "@/lib/community/i18n";
import type { CommunitySeverity } from "@/lib/community/types";
import { fmtDate, fmtUsdt, href, type Lang } from "@/lib/i18n";
import { storageConfigured } from "@/lib/storage/server";

const SEV: Record<CommunitySeverity, string> = {
  critical: "bg-danger-tint text-danger", high: "bg-danger-tint text-danger", medium: "bg-warn-tint text-warn", low: "bg-surface-2 text-ink-soft",
};
const short = (h: string) => `${h.slice(0, 8)}…${h.slice(-6)}`;

/** Блок «Сообщения сообщества» на странице адреса: только проверенное модератором. */
export async function CommunitySection({ address, lang }: { address: string; lang: Lang }) {
  const t = communityDict(lang);
  const signal = storageConfigured() ? await communitySignal(address).catch(() => null) : null;
  const cta = (
    <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
      <Link href={href(`/community/new?address=${address}`, lang)} className="rounded-lg border border-rule px-4 py-2.5 hover:border-brand hover:text-brand">
        {t.report}
      </Link>
      <Link href={href("/community", lang)} className="py-2.5 text-ink-soft underline decoration-rule underline-offset-4 hover:text-ink">
        {t.rules}
      </Link>
    </div>
  );

  if (!signal) return <><p className="text-ink-soft">{t.unavailable}</p>{cta}</>;
  if (signal.reports.length === 0) return <><p className="text-ink-soft">{t.none}</p>{cta}</>;

  return (
    <>
      <p className="font-medium">
        {t.summary(signal.verified)}
        {signal.disputed > 0 && <span className="ml-2 text-sm font-normal text-warn">· {t.disputed} ({signal.disputed})</span>}
      </p>
      <ul className="mt-4 space-y-4">
        {signal.reports.map((r) => (
          <li key={r.publicId} className="glass rounded-2xl p-5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className={`rounded-full px-2.5 py-0.5 font-medium ${SEV[r.severity]}`}>{t.severity[r.severity]}</span>
              <span className="rounded-full border border-rule px-2.5 py-0.5 text-ink-soft">{t.categories[r.category]}</span>
              {r.status === "disputed" && <span className="rounded-full bg-warn-tint px-2.5 py-0.5 text-warn">{t.disputed}</span>}
              <span className="ml-auto text-ink-soft">
                {r.publicId} · {t.verifiedOn} {fmtDate(Date.parse(r.verifiedAt), lang)}
                {r.incidentAt && ` · ${t.incident} ${fmtDate(Date.parse(r.incidentAt), lang)}`}
              </span>
            </div>
            <h3 className="mt-3 font-semibold text-balance">{r.title}</h3>
            <p className="mt-1.5 max-w-[75ch] text-sm leading-relaxed whitespace-pre-line text-ink-soft">{r.description}</p>
            {r.txs.length > 0 && (
              <div className="mt-4">
                <p className="text-xs text-ink-soft">{t.txLabel}</p>
                <ul className="mt-1.5 space-y-1 text-sm">
                  {r.txs.map((tx) => (
                    <li key={tx.txHash} className="flex flex-wrap gap-x-3">
                      <a href={`https://tronscan.org/#/transaction/${tx.txHash}`} target="_blank" rel="noreferrer" className="font-mono text-[12px] underline decoration-rule underline-offset-4 hover:text-ink">
                        {short(tx.txHash)} ↗
                      </a>
                      <span className="text-ink-soft tabular-nums">
                        {tx.role === "receiver" ? t.received : t.sent} {tx.token === "USDT" ? fmtUsdt(tx.amount ?? 0, lang) : `${tx.amount ?? 0} TRX`}
                        {tx.time && ` · ${fmtDate(Date.parse(tx.time), lang)}`}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-4 max-w-[75ch] text-xs leading-relaxed text-ink-soft">{t.note}</p>
      {cta}
    </>
  );
}

import Link from "next/link";
import { getDict, href, type Lang } from "@/lib/i18n";
import { countryName } from "@/lib/i18n/report";
import type { EntityProfile } from "@/lib/risk/types";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-6)}`;
const MAX_SANCTIONS = 6;
const MAX_LINKS = 10;
const MAX_WALLETS = 8;

/** «Кто стоит за адресом»: владелец по официальным спискам, санкции, связи, другие кошельки.
 * Профиль есть только в отчётах, сохранённых, пока сайт запрашивал OpenSanctions; они должны открываться. */
export function EntityCard({ entity, address, lang }: { entity: EntityProfile; address: string; lang: Lang }) {
  const d = getDict(lang);
  const t = d.entity;
  const topics = entity.topics.map((x) => t.topics[x]).filter(Boolean);
  const wallets = entity.wallets.filter((w) => w.address !== address);
  const year = (s?: string) => s?.slice(0, 10);

  return (
    <div className="rounded-md border border-rule bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-ink-soft">{t.type[entity.schema] ?? entity.schema}</p>
          <h3 className="mt-1 text-xl leading-snug font-semibold tracking-tight text-balance">{entity.name}</h3>
        </div>
        {topics.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {topics.map((x) => (
              <span key={x} className="rounded-full bg-danger-tint px-2.5 py-0.5 text-xs font-medium text-danger-text">
                {x}
              </span>
            ))}
          </div>
        )}
      </div>

      <dl className="mt-5 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        {entity.countries.length > 0 && <Row label={t.countries} value={entity.countries.map((c) => countryName(c, lang)).join(", ")} />}
        {entity.birthDate && <Row label={t.born} value={year(entity.birthDate)!} />}
        {entity.incorporationDate && <Row label={t.founded} value={year(entity.incorporationDate)!} />}
        {entity.aliases.length > 0 && <Row label={t.aliases} value={entity.aliases.join(" · ")} wide />}
      </dl>

      {entity.sanctions.length > 0 && (
        <Block title={t.sanctionsTitle(entity.sanctions.length)}>
          <ul className="divide-y divide-rule text-sm">
            {entity.sanctions.slice(0, MAX_SANCTIONS).map((s, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2 first:pt-0">
                <span>
                  {s.authority ?? (s.country ? countryName(s.country, lang) : "—")}
                  {s.country && s.authority && <span className="text-ink-soft"> · {countryName(s.country, lang)}</span>}
                </span>
                <span className="text-ink-soft tabular-nums">
                  {s.program}
                  {s.program && s.listingDate ? " · " : ""}
                  {s.listingDate && `${t.since} ${year(s.listingDate)}`}
                </span>
              </li>
            ))}
          </ul>
          {entity.sanctions.length > MAX_SANCTIONS && <p className="mt-1 text-xs text-ink-soft">{t.more(entity.sanctions.length - MAX_SANCTIONS)}</p>}
        </Block>
      )}

      {entity.links.length > 0 && (
        <Block title={t.linksTitle(entity.links.length)}>
          <ul className="space-y-1.5 text-sm">
            {entity.links.slice(0, MAX_LINKS).map((l) => (
              <li key={`${l.entity.id}${l.kind}${l.direction}`} className="flex flex-wrap gap-x-2">
                <span className="text-ink-soft">{t.link[l.kind][l.direction]}:</span>
                <a
                  href={`https://www.opensanctions.org/entities/${encodeURIComponent(l.entity.id)}/`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium underline decoration-rule underline-offset-4 hover:decoration-ink"
                >
                  {l.entity.name}
                </a>
                {l.kind === "other" && l.role && <span className="text-ink-soft">({l.role})</span>}
              </li>
            ))}
          </ul>
          {entity.links.length > MAX_LINKS && <p className="mt-1 text-xs text-ink-soft">{t.more(entity.links.length - MAX_LINKS)}</p>}
        </Block>
      )}

      {wallets.length > 0 && (
        <Block title={t.walletsTitle(wallets.length)}>
          <ul className="flex flex-wrap gap-2">
            {wallets.slice(0, MAX_WALLETS).map((w) => (
              <li key={w.address}>
                <Link
                  href={href(`/report/${w.address}`, lang)}
                  title={w.address}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rule px-2.5 py-1 font-mono text-xs hover:border-brand hover:text-brand"
                >
                  {short(w.address)}
                  {w.currency && <span className="font-sans text-xs text-ink-soft">{w.currency}</span>}
                </Link>
              </li>
            ))}
          </ul>
          {wallets.length > MAX_WALLETS && <p className="mt-1 text-xs text-ink-soft">{t.more(wallets.length - MAX_WALLETS)}</p>}
        </Block>
      )}

      <div className="mt-6 flex flex-col gap-2 border-t border-rule pt-4 text-xs text-ink-soft sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <p className="max-w-[70ch] leading-relaxed">{t.note}</p>
        <a href={entity.url} target="_blank" rel="noreferrer" className="shrink-0 underline decoration-rule underline-offset-4 hover:text-ink">
          {t.source} ↗
        </a>
      </div>
    </div>
  );
}

function Row({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : ""}>
      <dt className="text-xs text-ink-soft">{label}</dt>
      <dd className="mt-0.5">{value}</dd>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-6">
      <h4 className="mb-2 text-sm font-medium text-ink-soft">{title}</h4>
      {children}
    </div>
  );
}

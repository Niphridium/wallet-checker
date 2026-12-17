import type { ReactNode } from "react";
import { AddressText } from "@/components/ui/AddressText";
import { Badge } from "@/components/ui/Badge";
import { Panel } from "@/components/ui/Panel";
import { getDict, href, type Lang } from "@/lib/i18n";
import { countryName } from "@/lib/i18n/report";
import type { EntityProfile } from "@/lib/risk/types";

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
    <Panel>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-ink-mute">{t.type[entity.schema] ?? entity.schema}</p>
          <h3 className="type-h3 mt-1 text-balance">{entity.name}</h3>
        </div>
        {topics.length > 0 && (
          <p className="flex flex-wrap gap-1.5">
            {topics.map((x) => <Badge key={x} tone="negative">{x}</Badge>)}
          </p>
        )}
      </div>

      <dl className="mt-5 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {entity.countries.length > 0 && <Row label={t.countries} value={entity.countries.map((c) => countryName(c, lang)).join(", ")} />}
        {entity.birthDate && <Row label={t.born} value={year(entity.birthDate)!} />}
        {entity.incorporationDate && <Row label={t.founded} value={year(entity.incorporationDate)!} />}
        {entity.aliases.length > 0 && <Row label={t.aliases} value={entity.aliases.join(" · ")} wide />}
      </dl>

      {entity.sanctions.length > 0 && (
        <Block title={t.sanctionsTitle(entity.sanctions.length)} more={entity.sanctions.length > MAX_SANCTIONS ? t.more(entity.sanctions.length - MAX_SANCTIONS) : undefined}>
          <ul className="divide-y divide-rule">
            {entity.sanctions.slice(0, MAX_SANCTIONS).map((s, i) => (
              <li key={i} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2 first:pt-0">
                <span>
                  {s.authority ?? (s.country ? countryName(s.country, lang) : "—")}
                  {s.country && s.authority && <span className="text-ink-soft"> · {countryName(s.country, lang)}</span>}
                </span>
                <span className="text-ink-soft tabular-nums">
                  {s.program}
                  {s.program && s.listingDate ? " · " : ""}
                  {s.listingDate && `${t.since}\u00a0${year(s.listingDate)}`}
                </span>
              </li>
            ))}
          </ul>
        </Block>
      )}

      {entity.links.length > 0 && (
        <Block title={t.linksTitle(entity.links.length)} more={entity.links.length > MAX_LINKS ? t.more(entity.links.length - MAX_LINKS) : undefined}>
          <ul>
            {entity.links.slice(0, MAX_LINKS).map((l) => (
              <li key={`${l.entity.id}${l.kind}${l.direction}`} className="flex flex-wrap items-center gap-x-2">
                <span className="text-ink-soft">{t.link[l.kind][l.direction]}:</span>
                <a href={`https://www.opensanctions.org/entities/${encodeURIComponent(l.entity.id)}/`} target="_blank" rel="noreferrer"
                  className="link inline-flex min-h-11 items-center">
                  {l.entity.name}
                </a>
                {l.kind === "other" && l.role && <span className="text-ink-soft">({l.role})</span>}
              </li>
            ))}
          </ul>
        </Block>
      )}

      {wallets.length > 0 && (
        <Block title={t.walletsTitle(wallets.length)} more={wallets.length > MAX_WALLETS ? t.more(wallets.length - MAX_WALLETS) : undefined}>
          <ul className="flex flex-wrap gap-x-5">
            {wallets.slice(0, MAX_WALLETS).map((w) => (
              <li key={w.address} className="flex items-center gap-2">
                <span translate="no" className="[&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center">
                  <AddressText value={w.address} display="short" href={href(`/report/${w.address}`, lang)} lang={lang} />
                </span>
                {w.currency && <Badge>{w.currency}</Badge>}
              </li>
            ))}
          </ul>
        </Block>
      )}

      <div className="mt-6 flex flex-col gap-2 border-t border-rule pt-4 text-sm text-ink-soft sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <p className="max-w-[70ch]">{t.note}</p>
        <a href={entity.url} target="_blank" rel="noreferrer" className="link inline-flex min-h-11 shrink-0 items-center gap-1">
          {t.source}<span aria-hidden>↗</span>
        </a>
      </div>
    </Panel>
  );
}

function Row({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <dt className="text-sm text-ink-mute">{label}</dt>
      <dd className="mt-0.5">{value}</dd>
    </div>
  );
}

function Block({ title, more, children }: { title: string; more?: string; children: ReactNode }) {
  return (
    <div className="mt-6">
      <h4 className="mb-2 font-semibold">{title}</h4>
      {children}
      {more && <p className="mt-1 text-sm text-ink-mute">{more}</p>}
    </div>
  );
}

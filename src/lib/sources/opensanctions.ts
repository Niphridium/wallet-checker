import "server-only";
import type { EntityLink, EntityProfile, EntityRef, EntitySanction, LinkKind } from "@/lib/risk/types";

/**
 * OpenSanctions Screening API — санкционные и иные официальные списки разных стран
 * (OFAC, ЕС, Великобритания, ООН, Израиль, Япония и др.), с владельцами кошельков и связями.
 *
 * Лицензия: данные OpenSanctions — CC BY-NC 4.0. Wallet Checker — некоммерческий
 * проект (портфолио), источник указывается в отчёте. Коммерческое использование потребует
 * отдельной лицензии OpenSanctions. Базу целиком не храним и не передаём — только короткий кэш в памяти.
 * https://www.opensanctions.org/licensing/
 *
 * Расход: 1 запрос на проверку адреса + 1 запрос на карточку владельца, если адрес найден.
 */

const API = "https://api.opensanctions.org";
const KEY = process.env.OPENSANCTIONS_API_KEY;
const TIMEOUT = 8_000;
const TTL = 6 * 60 * 60_000;

type Props = Record<string, unknown[]>;
interface FtmEntity {
  id: string;
  schema: string;
  caption: string;
  properties: Props;
  datasets?: string[];
}

const cache = new Map<string, { at: number; value: Promise<unknown> }>();
function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value as Promise<T>;
  const value = fn();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  return value;
}

/* Used-up credits (402) or a refused key (401, 403) last longer than one check: repeat the refusal for 15 minutes without a request. */
const REFUSAL_PAUSE = 15 * 60_000;
let refused: { status: number; until: number } | undefined;

async function get<T>(path: string): Promise<T> {
  if (refused && Date.now() < refused.until) throw new Error(`OpenSanctions ${refused.status}`);
  const res = await fetch(`${API}${path}`, {
    headers: { Authorization: `ApiKey ${KEY}`, Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT),
    cache: "no-store",
  });
  if (!res.ok) {
    if ([401, 402, 403].includes(res.status)) refused = { status: res.status, until: Date.now() + REFUSAL_PAUSE };
    throw new Error(`OpenSanctions ${res.status}`);
  }
  return res.json() as Promise<T>;
}

const str = (v: unknown[] | undefined): string[] => (v ?? []).filter((x): x is string => typeof x === "string");
const first = (v: unknown[] | undefined) => str(v)[0];

export interface WalletScreening {
  matched: boolean;
  topics: string[];
  datasets: string[];
  walletId?: string;
  holderId?: string;
  entity?: EntityProfile;
}

/** Проверка адреса кошелька по спискам. null — если ключ не задан. */
function addressKey(address: string): string { return /^(bc1|0x)/i.test(address) ? address.toLowerCase() : address; }

export function screenWallet(address: string): Promise<WalletScreening> | null {
  if (!KEY) return null;
  return cached(`w:${addressKey(address)}`, async () => {
    const r = await get<{ results: FtmEntity[] }>(
      `/search/default?schema=CryptoWallet&limit=5&q=${encodeURIComponent(address)}`,
    );
    // поиск нечёткий — берём только точное совпадение ключа (EVM без учёта регистра)
    const wallet = r.results.find((e) => str(e.properties.publicKey).some((k) => addressKey(k) === addressKey(address)));
    if (!wallet) return { matched: false, topics: [], datasets: [] };
    const holderId = first(wallet.properties.holder);
    const entity = holderId ? await fetchEntity(holderId).catch(() => undefined) : undefined;
    return {
      matched: true,
      topics: str(wallet.properties.topics),
      datasets: wallet.datasets ?? [],
      walletId: wallet.id,
      holderId,
      entity,
    };
  });
}

function fetchEntity(id: string): Promise<EntityProfile> {
  return cached(`e:${id}`, async () => toProfile(await get<FtmEntity>(`/entities/${encodeURIComponent(id)}?nested=true`)));
}

/* ---------- разбор связей FollowTheMoney ---------- */

/** Схема связи → [свойство «от», свойство «к»], вид связи. */
const RELATIONS: Record<string, { from: string; to: string; kind: LinkKind }> = {
  Ownership: { from: "owner", to: "asset", kind: "ownership" },
  Directorship: { from: "director", to: "organization", kind: "directorship" },
  Family: { from: "person", to: "relative", kind: "family" },
  Associate: { from: "person", to: "associate", kind: "associate" },
  Membership: { from: "member", to: "organization", kind: "membership" },
  Employment: { from: "employee", to: "employer", kind: "employment" },
  Representation: { from: "agent", to: "client", kind: "representation" },
  UnknownLink: { from: "subject", to: "object", kind: "other" },
};

function asRef(v: unknown): EntityRef | null {
  if (!v || typeof v !== "object") return null;
  const e = v as FtmEntity;
  if (!e.id || !e.schema) return null;
  return { id: e.id, name: e.caption || first(e.properties?.name) || e.id, schema: e.schema };
}

function toProfile(e: FtmEntity): EntityProfile {
  const p = e.properties;
  const links: EntityLink[] = [];
  const sanctions: EntitySanction[] = [];
  const wallets: EntityProfile["wallets"] = [];

  for (const values of Object.values(p)) {
    for (const v of values) {
      if (!v || typeof v !== "object") continue;
      const rel = v as FtmEntity;
      const rp = rel.properties ?? {};

      if (rel.schema === "Sanction") {
        sanctions.push({
          authority: first(rp.authority),
          country: first(rp.country),
          program: first(rp.programId) ?? first(rp.program),
          listingDate: first(rp.listingDate) ?? first(rp.startDate),
        });
        continue;
      }
      if (rel.schema === "CryptoWallet") {
        const key = first(rp.publicKey);
        if (key) wallets.push({ address: key, currency: first(rp.currency) });
        continue;
      }
      const def = RELATIONS[rel.schema];
      if (!def) continue;
      // сторона, где стоит не наша entity, — это связанная entity
      const fromRef = (rp[def.from] ?? []).map(asRef).find(Boolean) ?? null;
      const toRef = (rp[def.to] ?? []).map(asRef).find(Boolean) ?? null;
      const other = fromRef && fromRef.id !== e.id ? fromRef : toRef && toRef.id !== e.id ? toRef : null;
      if (!other) continue;
      const direction = other === toRef ? "out" : "in";
      const role = first(rp.role) ?? first(rp.relationship);
      const kind: LinkKind = def.kind === "other" && role && /support/i.test(role) ? "support" : def.kind;
      links.push({ kind, direction, role, entity: other });
    }
  }

  // без дублей: одна строка на (entity, вид, направление) и на (орган, программа)
  const uniqLinks = [...new Map(links.map((l) => [`${l.entity.id}|${l.kind}|${l.direction}`, l])).values()];
  const uniqSanctions = [
    ...new Map(sanctions.map((s) => [`${s.authority ?? s.country}|${s.program ?? ""}`, s])).values(),
  ].sort((a, b) => (b.listingDate ?? "").localeCompare(a.listingDate ?? ""));

  const names = str(p.name);
  return {
    id: e.id,
    schema: e.schema,
    name: e.caption || names[0] || e.id,
    aliases: [...new Set([...names, ...str(p.alias)])].filter((n) => n !== e.caption).slice(0, 6),
    countries: [...new Set([...str(p.country), ...str(p.jurisdiction), ...str(p.nationality)])].slice(0, 6),
    topics: str(p.topics),
    birthDate: first(p.birthDate),
    incorporationDate: first(p.incorporationDate),
    sanctions: uniqSanctions,
    wallets: [...new Map(wallets.map((w) => [w.address, w])).values()],
    links: uniqLinks,
    url: `https://www.opensanctions.org/entities/${e.id}/`,
  };
}

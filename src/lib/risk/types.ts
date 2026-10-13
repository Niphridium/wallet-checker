/**
 * Модель риск-отчёта Wallet Checker.
 *
 * Движок не знает языка интерфейса: он отдаёт коды и параметры,
 * тексты собираются из словаря (src/lib/i18n) на сайте и в PDF.
 */

export type Chain = "tron" | "bitcoin";

export type RiskLevel = "low" | "medium" | "high";

/** info — наблюдение, которое не повышает риск (напр. попытки address poisoning). */
export type Severity = RiskLevel | "info";

export type SourceId = "ofac_sdn" | "opensanctions" | "tether_blacklist" | "onchain" | "heuristics" | "services";

export type FlagCode =
  | "SERVICE_MATCH"
  | "SERVICE_COUNTERPARTY"
  | "OFAC_SDN_MATCH"
  | "WATCHLIST_MATCH"
  | "USDT_FROZEN"
  | "OFAC_COUNTERPARTY"
  | "FROZEN_COUNTERPARTY"
  | "NEW_ADDRESS"
  | "YOUNG_ADDRESS"
  | "PASS_THROUGH"
  | "SERVICE_SCALE_VOLUME"
  | "ADDRESS_POISONING_SEEN";

/** Параметры для подстановки в текст находки. Числа форматирует интерфейс. */
export type FlagParams = Partial<{
  name: string;
  programs: string[];
  uid: number;
  amount: number;
  count: number;
  share: number;
  days: number;
  usdtIn: number;
  usdtOut: number;
  btcBalance?: number;
  btcIn?: number;
  btcOut?: number;
  confirmedTransactions?: number;
  threshold: number;
  sanctioned: boolean;
}>;

export interface RiskFlag {
  code: FlagCode;
  source: SourceId;
  severity: Severity;
  params: FlagParams;
}

/**
 * Контрагент на 1 хоп (агрегат по всем переводам USDT в окне анализа).
 * Сохраняет данные ребра (адрес ↔ контрагент, объёмы, время),
 * чтобы позже построить граф без переделки модели.
 */
export interface Counterparty {
  address: string;
  inUsdt: number;
  outUsdt: number;
  btcIn?: number;
  btcOut?: number;
  txCount: number;
  firstSeen: number;
  lastSeen: number;
  /** Коды флагов контрагента: OFAC_SDN, USDT_FROZEN */
  flags: string[];
  ofacName?: string;
  serviceLabels?: string[];
  blacklistStatus?: "checked" | "error" | "not_checked";
}

export type SourceNote =
  | { kind: "services"; count: number; importedAt: string }
  | { kind: "ofac"; publishDate: string | null; count: number }
  | { kind: "opensanctions"; matched: boolean }
  | { kind: "checked_now" }
  | { kind: "blacklist_coverage"; addressChecked: boolean; checked: number; attempted: number; total: number }
  | { kind: "transfers"; count: number; truncated: boolean; from: number; to: number }
  | { kind: "no_transfers" }
  | { kind: "error" };

export interface SourceStatus {
  id: SourceId;
  status: "checked" | "error";
  note: SourceNote;
}

export interface AddressFacts {
  activated?: boolean;
  /** Account creation/activation timestamp reported by the provider; not first transfer. */
  activatedAt?: number;
  firstSeen?: number;
  lastSeen?: number;
  trxBalance?: number;
  usdtBalance?: number;
  /** Окно анализа переводов USDT */
  transfersAnalyzed: number;
  windowFrom?: number;
  windowTo?: number;
  /** true, если переводов больше, чем проанализировано */
  windowTruncated: boolean;
  usdtIn: number;
  usdtOut: number;
  btcBalance?: number;
  btcIn?: number;
  btcOut?: number;
  confirmedTransactions?: number;
}

/* ---------- Entity: кто стоит за адресом (из официальных списков через OpenSanctions) ---------- */

export type LinkKind =
  | "ownership"
  | "directorship"
  | "family"
  | "associate"
  | "membership"
  | "employment"
  | "representation"
  | "support"
  | "other";

export interface EntityRef {
  id: string;
  name: string;
  /** Person, Company, Organization, LegalEntity, Vessel… */
  schema: string;
}

export interface EntityLink {
  kind: LinkKind;
  /** out — связь «от» этой entity (владеет, руководит…), in — «к» ней */
  direction: "out" | "in";
  /** Исходная формулировка связи из списка, на английском (напр. «Providing support to») */
  role?: string;
  entity: EntityRef;
}

export interface EntitySanction {
  authority?: string;
  /** ISO-код страны, выпустившей санкции */
  country?: string;
  program?: string;
  listingDate?: string;
}

export interface EntityProfile extends EntityRef {
  aliases: string[];
  /** ISO-коды стран */
  countries: string[];
  /** Темы OpenSanctions: sanction, debarment, crime, role.pep… */
  topics: string[];
  birthDate?: string;
  incorporationDate?: string;
  sanctions: EntitySanction[];
  /** Другие кошельки того же владельца */
  wallets: { address: string; currency?: string }[];
  links: EntityLink[];
  /** Карточка на opensanctions.org */
  url: string;
}

export type VerdictCode = "sanctioned" | "sanctioned_intl" | "frozen" | "high" | "medium" | "unused" | "clean" | "insufficient" | "service";

export interface TransactionEvidence {
  txId: string;
  timestamp?: number;
  direction: "incoming" | "outgoing" | "self";
  amount: number;
  asset: "USDT" | "BTC";
  from: string[];
  to: string[];
  attribution: "direct" | "utxo";
}

export interface RiskReport {
  personalMatches?: import("@/lib/lists/server").PersonalMatch[];
  id: string;
  chain: Chain;
  address: string;
  /** 0–100, чем выше — тем рискованнее */
  score: number;
  level: RiskLevel;
  verdict: VerdictCode;
  flags: RiskFlag[];
  facts: AddressFacts;
  counterparties: Counterparty[];
  /** Владелец адреса, если он назван в официальных списках */
  entity?: EntityProfile;
  /** Адрес найден в списках OpenSanctions (даже если владелец не указан) */
  watchlist?: { topics: string[]; datasets: string[] };
  sources: SourceStatus[];
  complete: boolean;
  evidence?: TransactionEvidence[];
  methodologyVersion?: string;
  generatedAt: string;
}

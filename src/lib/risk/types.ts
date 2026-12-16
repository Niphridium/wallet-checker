/**
 * Модель риск-отчёта Wallet Checker.
 *
 * Движок не знает языка интерфейса: он отдаёт коды и параметры,
 * тексты собираются из словаря (src/lib/i18n) на сайте и в PDF.
 */

import type { Chain } from "@/lib/chains/chain";
export type { Chain };

export type RiskLevel = "low" | "medium" | "high";

/** info — наблюдение, которое не повышает риск (напр. попытки address poisoning). */
export type Severity = RiskLevel | "info";

/** "opensanctions" and everything marked "saved reports only" below: the source is no longer queried, but reports saved while it was used must still open. */
export type SourceId = "ofac_sdn" | "opensanctions" | "tether_blacklist" | "onchain" | "heuristics" | "services";

export type FlagCode =
  | "SERVICE_MATCH"
  | "SERVICE_COUNTERPARTY"
  | "OFAC_SDN_MATCH"
  /** Saved reports only (OpenSanctions). */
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

export type RiskEvidence =
  | { kind: "transactions"; indexes: number[] }
  | { kind: "ofac"; address: string; uid: number; publishDate: string | null }
  /** Saved reports only (OpenSanctions). */
  | { kind: "watchlist"; address: string; walletId?: string; datasets: string[] }
  | { kind: "service"; address: string; labels: string[]; importedAt: string }
  | { kind: "tether"; address: string; contract: string; checkedAt: string }
  | { kind: "activation"; timestamp: number }
  | { kind: "window" };

export interface RiskFlag {
  code: FlagCode;
  source: SourceId;
  severity: Severity;
  params: FlagParams;
  evidence?: RiskEvidence[];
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

/** Why a source request failed. Snapshots saved before 2026-12-16 have no reason. */
export type SourceErrorReason =
  | "timeout"
  | "network"
  | "rate_limited"
  | "quota_exhausted"
  | "auth_or_blocked"
  | "upstream_error"
  | "invalid_response"
  | "unknown";

/** TronGrid requests behind the "onchain" source. */
export type OnchainPart = "history" | "account" | "balance";

export type SourceNote =
  | { kind: "services"; count: number; importedAt: string }
  | { kind: "ofac"; publishDate: string | null; count: number }
  /** Saved reports only (OpenSanctions). */
  | { kind: "opensanctions"; matched: boolean }
  | { kind: "checked_now" }
  | { kind: "blacklist_coverage"; addressChecked: boolean; checked: number; attempted: number; total: number; reason?: SourceErrorReason }
  | { kind: "transfers"; count: number; truncated: boolean; from: number; to: number }
  | { kind: "transfer_conflicts"; excluded: number; retained: number }
  | { kind: "no_transfers"; truncated?: boolean }
  /** parts: the failed on-chain requests, each with its own reason (then the note has no single reason). */
  | { kind: "error"; reason?: SourceErrorReason; parts?: { part: OnchainPart; reason: SourceErrorReason }[] };

export interface SourceStatus {
  id: SourceId;
  /** unavailable: an optional source was not checked for a lasting reason; the report stays complete without it. */
  status: "checked" | "error" | "unavailable";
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
  historyStatus?: "checked" | "error";
  indexedHistory?: { windowStart: number; windowEnd: number; updatedAt: string };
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

/* ---------- Entity: кто стоит за адресом (из официальных списков через OpenSanctions; saved reports only) ---------- */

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

/** "sanctioned_intl": saved reports only (OpenSanctions). */
export type VerdictCode = "sanctioned" | "sanctioned_intl" | "frozen" | "high" | "medium" | "unused" | "clean" | "insufficient" | "service";

export interface TransactionEvidence {
  txId: string;
  timestamp?: number;
  direction: "incoming" | "outgoing" | "self";
  amount: number;
  /** Exact USDT amount in millionths and, when supplied or reconciled, its TRC-20 event index. */
  amountUnits?: string;
  eventIndex?: number;
  asset: "USDT" | "BTC";
  from: string[];
  to: string[];
  attribution: "direct" | "utxo";
  bitcoinOutputPattern?: import("../bitcoin/output-pattern").BitcoinOutputPattern;
  /** Attributed BTC outputs only. The net address amount above may include change and fees. */
  transfers?: { from: string; to: string; amount: number }[];
}

export type TronTransferObservation = {
  source: "account_history" | "transaction_events" | "snapshot";
  checkedAt?: string;
  from: string; to: string; amountUnits: string; timestamp?: number;
};
export type TronTransferConflict = {
  txId: string; eventIndex: number; observations: TronTransferObservation[];
};

export interface NativeTrxHistory {
  status: "checked" | "partial" | "error";
  scanned: number;
  hasMore: boolean;
  transfers: {
    txId: string; timestamp: number; contractIndex: number; from: string; to: string;
    units: string; direction: TransactionEvidence["direction"];
  }[];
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
  /** Владелец адреса, если он назван в официальных списках. Saved reports only (OpenSanctions). */
  entity?: EntityProfile;
  /** Адрес найден в списках OpenSanctions (даже если владелец не указан). Saved reports only. */
  watchlist?: { topics: string[]; datasets: string[] };
  sources: SourceStatus[];
  complete: boolean;
  evidence?: TransactionEvidence[];
  nativeTrxHistory?: NativeTrxHistory;
  tronTransferConflicts?: TronTransferConflict[];
  methodologyVersion?: string;
  coverage?: "monitoring_ofac_onchain";
  historyPeriod?: import("../cases/deep-check-jobs").HistoryPeriod;
  continuedCollection?: { stoppedRunId: string; historyCutoff: string };
  generatedAt: string;
}

/** Общие для клиента и сервера типы модуля «Сообщения сообщества». */
export const CATEGORIES = ["investment_scam", "pig_butchering", "phishing_drainer", "fake_exchange", "impersonation", "fake_otc_p2p", "address_poisoning", "ransomware", "sextortion", "other"] as const;
export type Category = (typeof CATEGORIES)[number];
export const SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type CommunitySeverity = (typeof SEVERITIES)[number];
export type ReportStatus = "pending_review" | "needs_info" | "verified" | "rejected" | "rejected_auto" | "disputed" | "retracted" | "withdrawn" | "expired";
export const REJECT_CODES = ["no_evidence", "unrelated_tx", "exchange_address", "duplicate", "spam", "out_of_scope", "defamatory_content"] as const;
export type RejectCode = (typeof REJECT_CODES)[number];

/** Проверенная транзакция: что сервер сам увидел в блокчейне. */
export interface TxCheck {
  txHash: string;
  status: "ok" | "not_found" | "no_link" | "failed";
  token?: "USDT" | "TRX";
  from?: string;
  to?: string;
  amount?: number;
  time?: string;
  /** Роль проверяемого адреса в переводе */
  role?: "receiver" | "sender";
}

/** То, что видно публично: только verified/disputed, без данных автора. */
export interface PublicReport {
  publicId: string;
  status: "verified" | "disputed";
  category: Category;
  severity: CommunitySeverity;
  title: string;
  description: string;
  incidentAt?: string;
  verifiedAt: string;
  txs: Pick<TxCheck, "txHash" | "token" | "amount" | "time" | "role">[];
}

export interface CommunitySignal {
  address: string;
  verified: number;
  disputed: number;
  maxSeverity?: CommunitySeverity;
  categories: Category[];
  lastVerifiedAt?: string;
  reports: PublicReport[];
}

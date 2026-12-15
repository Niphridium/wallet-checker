export const namedCategories = ["blacklist", "trusted", "custom"] as const;
export const entryKinds = ["wallet_address", "email", "phone", "document_number", "ip", "country", "application"] as const;
export const applicationKinds = ["application", "email", "phone", "document_number", "ip", "country"] as const;
export type EntryKind = typeof entryKinds[number];
export type NamedCategory = typeof namedCategories[number];
export type NamedList = { id: string; name: string; category: NamedCategory; entries: number };
export type NamedEntry = { applications: string[]; id: string; kind: EntryKind; value: string | null; chain?: string; reason: string; valid_until?: string | null; created_at: string };
export const kindLabels = {
  wallet_address: { ru: "Кошелёк", en: "Wallet", example: "TRON / BTC" },
  email: { ru: "Электронная почта", en: "Email", example: "demo@example.com" },
  phone: { ru: "Телефон", en: "Phone", example: "+1 202 555 0143" },
  document_number: { ru: "Номер документа", en: "Document number", example: "DEMO-123" },
  ip: { ru: "IP или подсеть", en: "IP or subnet", example: "203.0.113.0/24" },
  country: { ru: "Страна", en: "Country", example: "KZ" },
  application: { ru: "ID заявки KYC", en: "KYC application ID", example: "DEMO-KYC-101" },
};

export type WalletMembership = Pick<NamedEntry, "id" | "reason" | "valid_until" | "created_at"> & { list_id: string };
export function namedWalletPath(list: string, address: string, record?: string) {
  const query = new URLSearchParams({ list, wallet: address });
  if (record) query.set("record", record);
  return "/lists?" + query;
}

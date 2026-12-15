import type { Chain } from "@/lib/risk/types";

export function currentPersonalLabelFilter(now = new Date()) {
  return `valid_until.is.null,valid_until.gte.${now.toISOString().slice(0, 10)}`;
}

export const personalCategories = ["blacklist", "trusted"] as const;
export type PersonalCategory = typeof personalCategories[number];
export const personalLimits = { label: 120, reason: 500, source: 200, csv: 500_000, page: 20 } as const;
export type PersonalFields = { category: PersonalCategory; label: string; reason: string; source: string; valid_until?: string | null };
export type PersonalRow = PersonalFields & { chain: Chain; address: string };
export type PersonalEntry = PersonalRow & { id: string; updated_at: string };

export type PersonalCsvPreview = { rows: PersonalRow[]; errors: { row: number; message: string }[]; duplicates: number };
export type PersonalPage = { rows: PersonalEntry[]; more?: boolean; total?: number; counts?: Record<PersonalCategory, number> };

export const personalCategoryLabel = {
  blacklist: { ru: "Чёрный список", en: "Blocklist" },
  trusted: { ru: "Доверенные", en: "Allowlist" },
};

export const emptyPersonalFields: PersonalFields = { category: "blacklist", label: "", reason: "", source: "" };

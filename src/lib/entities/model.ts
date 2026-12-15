import type { Chain } from "@/lib/risk/types";

export type OfacLabel = {
  name: string;
  aliases?: string[];
  uid: number;
  programs: string[];
  publishDate: string | null;
};

export type PersonalLabel = {
  id: string;
  label: string;
  category: "blacklist" | "trusted";
  reason: string;
  source: string;
  updated_at: string;
};

export type ServiceDisclosure = {
  name: string;
  role: "hot" | "cold";
  sourceDate: string;
  sourceUrl: string;
};

export type EntityAddress = { chain: Chain; address: string; ofac?: OfacLabel; personal?: PersonalLabel; disclosure?: ServiceDisclosure };
export type EntityCatalog = { rows: EntityAddress[]; more: boolean; ofacAvailable?: boolean };

export function ofacRecordUrl(uid: number) {
  return Number.isSafeInteger(uid) && uid > 0 ? `https://sanctionssearch.ofac.treas.gov/Details.aspx?id=${uid}` : undefined;
}

export function personalSourceUrl(source: string) {
  try {
    const url = new URL(source);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

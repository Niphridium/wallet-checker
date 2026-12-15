import ofacData from "../../../data/ofac-tron.json";

/**
 * OFAC SDN — официальный санкционный список США (публичные данные).
 * База собирается скриптом `npm run update:ofac` из
 * https://www.treasury.gov/ofac/downloads/sdn.xml → data/ofac-tron.json.
 * Обновлять минимум раз в неделю (OFAC публикует изменения по мере решений).
 */

export interface OfacEntry {
  name: string;
  aliases?: string[];
  uid: number;
  sdnType: string | null;
  programs: string[];
  currencies: string[];
}

export const tronOfacEntries = ofacData.addresses as Record<string, OfacEntry>;

export const OFAC_META = {
  source: ofacData.source,
  publishDate: ofacData.publishDate,
  tronAddressCount: ofacData.tronAddressCount,
};

export function ofacLookup(address: string): OfacEntry | undefined {
  return tronOfacEntries[address];
}

// Названия санкционных программ — в словарях src/lib/i18n (describePrograms в i18n/report.ts).

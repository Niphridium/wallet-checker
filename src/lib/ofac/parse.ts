import { XMLParser, XMLValidator } from "fast-xml-parser";
import { validateAddress } from "@/lib/chains/address";
import type { OfacEntry } from "@/lib/sources/ofac";

export const OFAC_URL = "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.XML";

export type OfacSnapshot = {
  publishDate: string;
  fetchedAt: string;
  sourceUrl: string;
  tron: Record<string, OfacEntry>;
  bitcoin: Record<string, OfacEntry>;
};
type Name = { firstName?: string; lastName?: string };
type Entry = Name & {
  uid: string;
  akaList?: { aka?: Name | Name[] };
  sdnType?: string;
  programList?: { program?: string | string[] };
  idList?: { id?: { idType: string; idNumber: string } | { idType: string; idNumber: string }[] };
};

const fullName = (person: Name) => [person.firstName, person.lastName].filter(Boolean).join(" ").trim();
const array = <T>(value: T | T[] | undefined): T[] => value === undefined ? [] : Array.isArray(value) ? value : [value];

export async function parseOfacXml(xml: string): Promise<OfacSnapshot> {
  if (xml.length > 50_000_000 || XMLValidator.validate(xml) !== true) throw new Error("Invalid or incomplete OFAC XML");
  const doc = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true }).parse(xml) as {
    sdnList?: { publshInformation?: { Publish_Date?: string }; sdnEntry?: Entry | Entry[] };
  };
  const list = doc.sdnList;
  const date = list?.publshInformation?.Publish_Date;
  if (!list?.sdnEntry || !date || !/^\d{2}\/\d{2}\/\d{4}$/.test(date)) throw new Error("OFAC schema or publication date missing");
  const [m, d, y] = date.split("/");
  const publishDate = `${y}-${m}-${d}`;
  if (!Number.isFinite(Date.parse(publishDate)) || Date.parse(publishDate) > Date.now() + 86400000) throw new Error("Invalid OFAC publication date");

  const out: OfacSnapshot = { publishDate, fetchedAt: new Date().toISOString(), sourceUrl: OFAC_URL, tron: {}, bitcoin: {} };
  for (const e of array(list.sdnEntry)) {
    for (const id of array(e.idList?.id)) {
      if (!id.idType.startsWith("Digital Currency Address - ")) continue;
      const check = await validateAddress(id.idNumber);
      if (!check.ok) continue;
      // A valid T... address is a TRON address whatever currency OFAC names: one is published as XBT.
      // A Bitcoin address also needs the currency: BCH and old LTC addresses have the same format.
      if (check.chain === "bitcoin" && !/ (XBT|BTC)$/.test(id.idType)) continue;
      const currency = id.idType.replace("Digital Currency Address - ", "");
      const prev = out[check.chain][check.address];
      if (prev) {
        if (!prev.currencies.includes(currency)) prev.currencies.push(currency);
        continue;
      }
      const name = fullName(e);
      const aliases = [...new Set(array(e.akaList?.aka).map(fullName).filter(alias => alias && alias !== name))];
      out[check.chain][check.address] = {
        name,
        ...(aliases.length > 0 && { aliases }),
        uid: Number(e.uid),
        sdnType: e.sdnType ?? null,
        programs: array(e.programList?.program).map(String),
        currencies: [currency],
      };
    }
  }
  if (!Object.keys(out.tron).length || !Object.keys(out.bitcoin).length) throw new Error("Empty OFAC crypto list; previous data retained");
  return out;
}

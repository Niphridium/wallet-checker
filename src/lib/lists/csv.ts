import { z } from "zod";
import { validateAddress } from "@/lib/chains/address";
import { personalCategories, personalLimits, type PersonalRow } from "./model";


// RFC 4180 quoting, UTF-8 BOM and comma/semicolon separators. No spreadsheet formulas are evaluated.
export function csvCells(text: string): string[][] {
  if (text.length > personalLimits.csv) throw new Error("CSV exceeds 500 KB");
  text = text.replace(/^\uFEFF/, "");
  const first = text.split(/\r?\n/, 1)[0];
  const delimiter = first.includes(";") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false; // inside a quoted cell
  let closed = false; // after its closing quote
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else cell += c;
      continue;
    }
    if (c === '"') {
      if (cell || closed) throw new Error("Invalid CSV quotes");
      quoted = true;
    } else if (c === delimiter) {
      row.push(cell);
      cell = "";
      closed = false;
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some(v => v.trim())) rows.push(row);
      row = [];
      cell = "";
      closed = false;
      if (rows.length > 1001) throw new Error("Maximum 1000 addresses");
    } else {
      if (closed && !/\s/.test(c)) throw new Error("Invalid CSV after closing quote");
      if (!closed) cell += c;
    }
  }
  if (quoted) throw new Error("Unclosed CSV quote");
  row.push(cell);
  if (row.some(v => v.trim())) rows.push(row);
  if (rows.length > 1001) throw new Error("Maximum 1000 addresses");
  return rows;
}

export async function parsePersonalCsv(text: string) {
  const cells = csvCells(text);
  if (cells.length < 2) throw new Error("CSV needs a header and addresses");
  const header = cells[0].map(v => v.trim().toLowerCase());
  if (new Set(header).size !== header.length || !header.includes("address") || !header.includes("label")) {
    throw new Error("Required columns: address,label");
  }
  const rows: PersonalRow[] = [];
  const errors: { row: number; message: string }[] = [];
  let duplicates = 0;
  const seen = new Set<string>();
  for (let i = 1; i < cells.length; i++) {
    const line = cells[i];
    const get = (name: string) => line[header.indexOf(name)]?.trim() ?? "";
    if (line.length !== header.length) {
      errors.push({ row: i + 1, message: "Column count differs from header" });
      continue;
    }
    const check = await validateAddress(get("address"));
    const category = personalCategories.find(value => value === (get("category") || "blacklist"));
    const label = get("label");
    const reason = get("reason");
    const source = get("source");
    if (!check.ok) {
      errors.push({ row: i + 1, message: "Invalid address checksum or unsupported network" });
      continue;
    }
    if (get("chain") && get("chain").toLowerCase() !== check.chain) {
      errors.push({ row: i + 1, message: "Network does not match address" });
      continue;
    }
    if (!category || !label || label.length > personalLimits.label || reason.length > personalLimits.reason || source.length > personalLimits.source) {
      errors.push({ row: i + 1, message: "Invalid category or text length" });
      continue;
    }
    const expiry = get("valid_until");
    if (expiry && !z.iso.date().safeParse(expiry).success) {
      errors.push({ row: i + 1, message: "Invalid valid_until date (YYYY-MM-DD)" });
      continue;
    }
    const key = check.chain + ":" + check.address;
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    rows.push({
      chain: check.chain, address: check.address, category, label, reason, source,
      ...(header.includes("valid_until") ? { valid_until: expiry || null } : {}),
    });
  }
  return { rows, errors, duplicates };
}

import { validateAddress } from "@/lib/chains/address";
import { csvCells } from "@/lib/lists/csv";
import { BATCH_FILE_LIMIT, BATCH_ROW_LIMIT, type BatchInputRow } from "./model";

export async function parseBatchCsv(text: string): Promise<{ rows: BatchInputRow[] } | { error: string }> {
  if (Buffer.byteLength(text, "utf8") > BATCH_FILE_LIMIT) return { error: "file_limit" };
  let cells: string[][];
  try { cells = csvCells(text); } catch { return { error: "csv_format" }; }
  const [headerRow, ...entries] = cells;
  if (!entries.length) return { error: "csv_empty" };
  if (entries.length > BATCH_ROW_LIMIT) return { error: "row_limit" };
  const header = headerRow.map(value => value.trim().toLowerCase());
  const addressColumn = header.indexOf("address");
  const chainColumn = header.indexOf("chain");
  if (addressColumn < 0 || new Set(header).size !== header.length) return { error: "csv_header" };
  const addresses = new Map<string, number>();
  const rows: BatchInputRow[] = [];
  for (const [index, record] of entries.entries()) {
    const position = index + 1;
    const address = record[addressColumn]?.trim() ?? "";
    const row = { position, address: Array.from(address.replaceAll("\0", "�")).slice(0, 100).join(""), chain: null };
    if (record.length !== header.length) { rows.push({ ...row, state: "invalid", error_code: "columns" }); continue; }
    const check = address.length <= 100 ? await validateAddress(address) : undefined;
    if (!check?.ok) { rows.push({ ...row, state: "invalid", error_code: "address" }); continue; }
    const supplied = record[chainColumn]?.trim().toLowerCase() ?? "";
    if (supplied && (supplied === "btc" ? "bitcoin" : supplied) !== check.chain) {
      rows.push({ ...row, chain: check.chain, state: "invalid", error_code: "chain" });
      continue;
    }
    const key = `${check.chain}:${check.address}`;
    const duplicate = addresses.get(key);
    const normalized = { position, address: check.address, chain: check.chain };
    if (duplicate !== undefined) rows.push({ ...normalized, state: "duplicate", duplicate_of: duplicate });
    else {
      addresses.set(key, position);
      rows.push({ ...normalized, state: "pending" });
    }
  }
  return { rows };
}

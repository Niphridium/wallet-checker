import type { Chain } from "@/lib/risk/types";
import "server-only";
import { connectionColorKey, type ConnectionColors } from "@/lib/cases/connection-colors";
import writeXlsxFile, { type SheetData } from "write-excel-file/node";
import { isCopied, type CaseConclusion, type CaseNodeViews, type TransferDecision } from "@/lib/cases/model";
import { connectionUsdEstimate, savedTransferEstimate } from "@/lib/cases/transfer-estimate";
import type { CaseAnnotation } from "@/lib/cases/annotations";
import type { CaseEvidenceItem } from "@/lib/cases/evidence";
import { conclusionEvidenceUrl } from "@/lib/cases/conclusion";
import { pathAsset, pathCriteriaText, type SavedCasePath } from "@/lib/cases/paths";
import { PALETTE } from "@/lib/ui/palette";
import { transactionUrl } from "./evidence";
import { rankGraphCounterparties, TRON_VISIBLE_COUNTERPARTIES, type ReportGraph } from "./graph";
import { graphConnectionCount, graphDecimalAmount, graphTxUnits, graphVolumeUnits, type GraphAsset } from "./graph-transfer-filter";
import { chainLabel } from "@/lib/chains/chain";

export const GRAPH_XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const dateTashkent = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Tashkent", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
const localDate = (value: number | string | undefined) => value ? dateTashkent.format(new Date(value)) : null;

type SheetCell = string | number | null;
/** A sheet the caller adds after the graph's own sheets, such as the desk's node groups and colours. */
export type GraphXlsxSheet = { name: string; headers: string[]; rows: SheetCell[][]; widths: number[] };

// Preserve decimal text when Excel would round away significant digits.
function excelDecimal(decimal: string): string | number {
  const significant = decimal.replace(".", "").replace(/^0+|0+$/g, "");
  return significant.length > 15 ? decimal : Number(decimal);
}

// Excel stores only 15 significant decimal digits in numeric cells.
function excelAmount(units: bigint | undefined, asset: GraphAsset | undefined, fallback?: number): SheetCell {
  if (units === undefined || !asset) return fallback ?? null;
  const decimal = graphDecimalAmount(units.toString(), asset);
  return excelDecimal(decimal);
}

function sheet(name: string, headers: string[], rows: SheetCell[][], widths: number[]) {
  const data: SheetData = [
    headers.map(value => ({ value, fontWeight: "bold", textColor: PALETTE.brandInk, backgroundColor: PALETTE.brand })),
    ...rows,
  ];
  return { sheet: name, data, columns: widths.map(width => ({ width })), stickyRowsCount: 1 };
}

/** `decision`: labelled lines of the case decision at export time (src/core/cases/decision.ts), printed on the first sheet. */
type Snapshot = { id: string; createdAt: string; version?: number; digest?: string; chains?: readonly Chain[]; transferDecisions?: TransferDecision[];
  decision?: [string, string][] };

export function graphXlsx(graph: ReportGraph, snapshot: Snapshot, lang: "ru" | "en", nodeViews?: CaseNodeViews,
  paths: SavedCasePath[] = [], evidence: CaseEvidenceItem[] = [], conclusion?: CaseConclusion, annotations: CaseAnnotation[] = [], connectionColors?: ConnectionColors,
  extraSheets: readonly GraphXlsxSheet[] = []) {
  const ru = lang === "ru";
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const address = (id: string) => nodes.get(id)?.address ?? id;
  const peerSheet = (asset: GraphAsset, name: string) => {
    const rows = rankGraphCounterparties(graph, asset).map(({ address, amount }, index) =>
      [index + 1, address, excelAmount(amount, asset), amount.toString(), index < TRON_VISIBLE_COUNTERPARTIES ? (ru ? "Да" : "Yes") : (ru ? "Нет" : "No")]);
    const unit = asset === "BTC" ? (ru ? "Сатоши" : "Satoshis") : asset === "TRX" ? "Sun" : (ru ? "Миллионные доли USDT" : "USDT base units");
    return sheet(name, ru ? ["Место", "Адрес", "Сумма " + asset, unit, "Топ‑20"] : ["Rank", "Address", "Volume " + asset, unit, "Top 20"], rows, [11, 45, 22, 28, 12]);
  };
  const assets = new Set(graph.edges.filter(edge => edge.kind === "transfer").map(edge => edge.asset));
  const hasBitcoin = assets.has("BTC") || snapshot.chains?.includes("bitcoin");
  const hasTron = assets.has("TRX") || assets.has("USDT") || snapshot.chains?.includes("tron");
  const btcOnly = hasBitcoin && !hasTron;
  const edgeRows: SheetCell[][] = [];
  const transferRows: SheetCell[][] = [];
  let hasEstimates = false;
  for (const edge of graph.edges) {
    const transactions = edge.transactions ?? [];
    const dates = transactions.flatMap(tx => tx.timestamp ? [tx.timestamp] : []);
    const units = graphVolumeUnits(edge);
    const measure = edge.kind === "transfer" ? graphConnectionCount(edge) : undefined;
    const estimate = connectionUsdEstimate(annotations, edge);
    edgeRows.push([edge.id, address(edge.source), address(edge.target), edge.kind, edge.asset ?? null, excelAmount(units, edge.asset, edge.volume),
      units?.toString() ?? null,
      new Set(transactions.map(tx => tx.txId.toLowerCase())).size || null, dates.length ? localDate(Math.min(...dates)) : null, dates.length ? localDate(Math.max(...dates)) : null,
      localDate(edge.checkedAt), connectionColors?.[connectionColorKey(edge) ?? ""] ?? null, measure?.count ?? null,
      edge.kind !== "transfer" ? null : !measure ? (ru ? "Неизвестно" : "Unknown")
        : measure.exact ? (ru ? "По снимку" : "In snapshot") : (ru ? "Не менее" : "At least"),
      ...(estimate ? [excelDecimal(estimate.amount), estimate.complete ? (ru ? "Полностью" : "Complete") : (ru ? "Частично" : "Partial"), estimate.valued] : [])]);
    for (const tx of transactions) {
      const txUnits = graphTxUnits(tx, edge.asset);
      const estimate = savedTransferEstimate(annotations, edge, tx);
      if (estimate) hasEstimates = true;
      transferRows.push([edge.id, address(edge.source), address(edge.target), tx.txId, edge.asset ?? null, excelAmount(txUnits, edge.asset, tx.amount),
        txUnits?.toString() ?? null, tx.eventCount ?? null, localDate(tx.timestamp),
        edge.asset ? transactionUrl({ txId: tx.txId, asset: edge.asset }) : null,
        ...(estimate ? [excelDecimal(estimate.amount), excelDecimal(estimate.quote.rate), estimate.quote.asOf, estimate.quote.source] : [])]);
    }
  }
  const metadata = [
    [ru ? "Номер отчёта" : "Report ID", snapshot.id],
    [ru ? "Версия кейса" : "Case version", snapshot.version ?? null],
    [ru ? "Создан, UTC" : "Created, UTC", snapshot.createdAt],
    ["SHA-256", snapshot.digest ?? null],
    ...snapshot.decision ?? [],
    ...graph.indexedHistory?.map(item => [ru ? "Обновление индекса, UTC" : "Index updated, UTC", item.address, item.updatedAt]) ?? [],
  ];
  const editedRows: SheetCell[][] = graph.nodes.flatMap(node => {
    const view = nodeViews?.[node.id];
    if (!view) return [];
    return [[node.id, node.address ?? null, view.pinned ? (ru ? "Да" : "Yes") : null,
      view.hidden ? (ru ? "Да" : "Yes") : null, view.note ?? null, view.label ?? null]];
  });
  const pathRows: SheetCell[][] = paths.flatMap(path => path.hops.map((hop, index) => [
    path.id, index + 1, hop.from, hop.to, path.criteria?.asset ?? pathAsset(path.chain), excelAmount(graphTxUnits(hop, path.criteria?.asset ?? pathAsset(path.chain)), path.criteria?.asset ?? pathAsset(path.chain), hop.amount), hop.txId, hop.reportId,
    localDate(hop.timestamp), path.criteria ? pathCriteriaText(path.criteria, lang) : null,
  ]));
  return writeXlsxFile([
    sheet(ru ? "Снимок" : "Snapshot", ru ? ["Поле", "Значение", "Дата UTC"] : ["Field", "Value", "Date UTC"], metadata, [34, 68, 30]),
    peerSheet(btcOnly ? "BTC" : "USDT", ru ? "Контрагенты" : "Counterparties"),
    ...(assets.has("TRX") ? [peerSheet("TRX", ru ? "Контрагенты TRX" : "TRX counterparties")] : []),
    sheet(ru ? "Узлы" : "Nodes", ru ? ["ID узла", "Адрес", "Метка", "Тип", "Риск", "X", "Y"]
      : ["Node ID", "Address", "Label", "Type", "Risk", "X", "Y"],
    graph.nodes.map(node => [node.id, node.address ?? null, node.label, node.type, node.risk, node.x, node.y]), [45, 45, 33, 14, 12, 10, 10]),
    sheet(ru ? "Связи" : "Connections", [...(ru
      ? ["ID связи", "Откуда", "Куда", "Тип", "Актив", "Сумма", "Минимальные единицы актива", "Число хешей", "Первый перевод (Ташкент)", "Последний перевод (Ташкент)", "Проверено (Ташкент)", "Цвет связи", "Переводы (BTC — транзакции)", "Охват количества"]
      : ["Connection ID", "From", "To", "Type", "Asset", "Amount", "Asset base units", "Hash count", "First transfer (Tashkent)", "Last transfer (Tashkent)", "Checked (Tashkent)", "Connection color", "Transfers (BTC transactions)", "Count coverage"]), ...(hasEstimates ? (ru ? ["Оценка аналитика, USD", "Охват оценки", "Хеши с курсом"] : ["Analyst estimate, USD", "Valuation coverage", "Hashes with rate"]) : [])],
    edgeRows, [30, 45, 45, 14, 11, 22, 28, 16, 30, 34, 29, 19, 33, 21, ...(hasEstimates ? [26, 22, 21] : [])]),
    sheet(ru ? "Транзакции" : "Transactions", [...(ru
      ? ["ID связи", "Откуда", "Куда", "Хеш", "Актив", "Сумма", "Минимальные единицы актива", "События", "Время (Ташкент)", "Обозреватель"]
      : ["Connection ID", "From", "To", "Hash", "Asset", "Amount", "Asset base units", "Events", "Time (Tashkent)", "Explorer"]),
      ...(hasEstimates ? (ru ? ["Оценка аналитика, USD", "Курс в USD за единицу", "Время курса, UTC", "Источник курса"]
        : ["Analyst estimate, USD", "USD rate per unit", "Rate time, UTC", "Rate source"]) : [])],
    transferRows, [30, 45, 45, 70, 11, 22, 28, 13, 24, 55, ...(hasEstimates ? [26, 26, 30, 65] : [])]),
    ...(hasBitcoin && !btcOnly ? [peerSheet("BTC", ru ? "Контрагенты BTC" : "BTC counterparties")] : []),
    ...(editedRows.length ? [sheet(ru ? "Заметки узлов" : "Node notes",
      ru ? ["ID узла", "Адрес", "Закреплён", "Скрыт на экране", "Заметка", "Метка аналитика"]
        : ["Node ID", "Address", "Pinned", "Hidden on screen", "Note", "Analyst label"],
      editedRows, [45, 45, 15, 19, 90, 45])] : []),
    ...(graph.tronTransferConflicts?.length ? [sheet(ru ? "Спорные события" : "Disputed events", ru
      ? ["Хеш", "Индекс события", "Источник", "Снимок UTC", "Отправитель", "Получатель", "Миллионные доли USDT", "Время перевода UTC"]
      : ["Hash", "Event index", "Source", "Snapshot UTC", "Sender", "Recipient", "USDT base units", "Transfer time UTC"],
      graph.tronTransferConflicts.flatMap(issue => issue.observations.map(row => [issue.txId, issue.eventIndex, row.source, row.checkedAt ?? null,
        row.from, row.to, row.amountUnits, row.timestamp === undefined ? null : new Date(row.timestamp).toISOString()])), [68, 18, 24, 30, 45, 45, 32, 30])] : []),
    ...(snapshot.transferDecisions?.length ? [sheet(ru ? "Решения по событиям" : "Event decisions", ru
      ? ["Хеш", "Индекс события", "Решение", "Обоснование", "Версия решения", "Сохранено UTC", "Блок", "Отправитель", "Получатель", "Миллионные доли USDT", "Квитанция", "Из исходного кейса"]
      : ["Hash", "Event index", "Decision", "Reason", "Decision version", "Saved UTC", "Block", "Sender", "Recipient", "USDT base units", "Receipt", "From the source case"],
      snapshot.transferDecisions.map(row => [row.txId, row.eventIndex, row.match ? (ru ? "Подтверждено квитанцией" : "Receipt matched")
        : (ru ? "Требует проверки" : "Follow-up needed"), row.note, row.version, row.savedAt, row.match?.block ?? null,
        row.match?.observation.from ?? null, row.match?.observation.to ?? null, row.match?.observation.amountUnits ?? null,
        transactionUrl({ txId: row.txId, asset: "USDT" }), isCopied(row) ? (ru ? "да" : "yes") : null]), [68, 18, 32, 80, 20, 30, 18, 48, 48, 32, 75, 24])] : []),
    ...(annotations.length ? [sheet(ru ? "Аннотации" : "Annotations", ru ? ["ID", "Текст", "X", "Y", "Актив", "Отправитель", "Получатель", "Хеш", "Гипотеза · от", "Гипотеза · к"] : ["ID", "Text", "X", "Y", "Asset", "Sender", "Recipient", "Tx hash", "Hypothesis · from", "Hypothesis · to"],
      annotations.map(({ id, text, x, y, transfer, hypothesis }) => [id, text, x, y, transfer?.asset ?? null, transfer?.from ?? null,
        transfer?.to ?? null, transfer?.txId ?? null, hypothesis?.from ?? null, hypothesis?.to ?? null]), [40, 90, 12, 12, 12, 50, 50, 68, 50, 50])] : []),
    ...(pathRows.length ? [sheet(ru ? "Пути" : "Paths", ru
      ? ["ID пути", "Переход", "Откуда", "Куда", "Актив", "Сумма", "Хеш", "ID проверки", "Время (Ташкент)", "Условия поиска"]
      : ["Path ID", "Hop", "From", "To", "Asset", "Amount", "Hash", "Check ID", "Time (Tashkent)", "Search criteria"],
    pathRows, [40, 10, 45, 45, 12, 22, 70, 40, 32, 78])] : []),
    ...(evidence.length ? [sheet(ru ? "Доказательства" : "Evidence", ru
      ? ["Номер", "Тип", "ID источника", "Сеть", "Дата UTC", "Адрес", "Получатель"]
      : ["Reference", "Type", "Source ID", "Network", "Date UTC", "Address", "Recipient"],
    evidence.map(item => [item.reference, item.type, item.id, chainLabel(item.chain), item.at,
      item.address ?? null, item.destination ?? null]), [12, 23, 45, 11, 33, 48, 48])] : []),
    ...(conclusion ? [sheet(ru ? "Вывод аналитика" : "Analyst conclusion",
      ru ? ["Поле", "Значение", "Ссылка"] : ["Field", "Value", "Link"],
      [
        [ru ? "Записан в версии" : "Recorded in version", conclusion.savedInVersion],
        [ru ? "Дата UTC" : "Date UTC", conclusion.savedAt],
        [ru ? "Текст вывода" : "Conclusion text", conclusion.text],
        ...conclusion.citations.map(item => [`${item.reference} · ${ru ? "версия" : "version"} ${conclusion.evidenceVersion}`,
          item.id, conclusionEvidenceUrl(snapshot.id, conclusion.evidenceVersion, item.reference, lang)]),
      ], [24, 90, 75])] : []),
    ...extraSheets.map(extra => sheet(extra.name, extra.headers, extra.rows, extra.widths)),
  ]).toBuffer();
}

import { z } from "@/lib/zod";
import { connectionKeySchema } from "./connection-colors";
import { emptyTransferFilter, parseTransferFilter, type TransferFilter, type TransferFilterInput } from "@/lib/risk/graph-transfer-filter";

export const MAX_HIDDEN_CONNECTIONS = 300;
// A full overview must also fit nodes placed near opposite coordinate limits on a phone.
export const MIN_CASE_ZOOM = 0.00001;
const limit = 1_000_000;
const maximumRevealed = 500;
const coordinate = z.number().min(-limit).max(limit);
const transferInput = z.object({
  asset: z.enum(["", "USDT", "TRX", "BTC"]), from: z.string().max(10), through: z.string().max(10), minimum: z.string().max(40),
}).refine(input => !("error" in parseTransferFilter(input)));

const labelOptions = z.object({
  names: z.enum(["short", "full", "hidden"]), scores: z.boolean(), networks: z.literal(false).optional(),
  currency: z.literal("usd").optional(), activity: z.literal(false).optional(), monitoring: z.literal(false).optional(), balances: z.literal(false).optional(), categories: z.literal(false).optional(), categoryIcons: z.literal(false).optional(), amounts: z.enum(["auto", "show", "hide"]),
});
export type GraphLabelOptions = z.infer<typeof labelOptions>;
export const defaultGraphLabels: GraphLabelOptions = { names: "short", scores: true, amounts: "auto" };

export const caseGraphView = z.object({
  center: z.object({ x: coordinate, y: coordinate }), zoom: z.number().min(MIN_CASE_ZOOM).max(2.5),
  direction: z.enum(["all", "in", "out"]), riskOnly: z.boolean(), transfer: transferInput.optional(),
  revealed: z.array(z.string().regex(/^a:[A-Za-z0-9]{1,100}$/)).max(maximumRevealed).optional(),
  individualTransfers: z.literal(true).optional(),
  labels: labelOptions.optional(),
  hiddenConnections: z.array(connectionKeySchema).max(MAX_HIDDEN_CONNECTIONS).refine(keys => new Set(keys).size === keys.length).optional(),
  // Older saved views omit this field and keep their original ranked subset.
  flowPreview: z.boolean().optional(),
  pathId: z.string().min(1).max(128).optional(),
});
export type CaseGraphView = z.infer<typeof caseGraphView>;

type Camera = Pick<CaseGraphView, "center" | "zoom">;
type Point = Camera["center"];

export function captureGraphCamera(pan: Point, zoom: number, width: number, height: number): Camera {
  return { zoom, center: { x: (width / 2 - pan.x) / zoom, y: (height / 2 - pan.y) / zoom } };
}

export function restoreGraphCamera({ center, zoom }: Camera, width: number, height: number) {
  return { zoom, pan: { x: width / 2 - center.x * zoom, y: height / 2 - center.y * zoom } };
}

export function captureCaseGraphView(camera: Camera, direction: CaseGraphView["direction"], riskOnly: boolean,
  filter: TransferFilter | undefined, revealed: ReadonlySet<string>, pathId?: string, individualTransfers = false, labels = defaultGraphLabels,
  hiddenConnections?: ReadonlySet<string>): CaseGraphView {
  const clamp = (value: number) => Math.max(-limit, Math.min(limit, Math.round(value * 1000) / 1000));
  const center = { x: clamp(camera.center.x), y: clamp(camera.center.y) };
  let transfer: TransferFilterInput | undefined;
  if (filter) {
    const { asset, from, until, minimum } = filter;
    const iso = (date: number) => new Date(date).toISOString().slice(0, 10);
    let threshold = "";
    if (asset && minimum !== undefined) {
      const precision = asset === "BTC" ? 8 : 6;
      const digits = minimum.toString().padStart(precision + 1, "0");
      const fraction = digits.slice(-precision).replace(/0+$/, "");
      threshold = digits.slice(0, -precision) + (fraction ? `.${fraction}` : "");
    }
    transfer = { asset: asset ?? "", from: from === undefined ? "" : iso(from),
      through: until === undefined ? "" : iso(until - 1), minimum: threshold };
  }
  return {
    center, zoom: camera.zoom, direction, riskOnly, ...(individualTransfers && { individualTransfers: true }), ...(transfer && { transfer }),
    ...((labels.names !== "short" || !labels.scores || labels.currency === "usd" || labels.activity === false || labels.monitoring === false || labels.balances === false || labels.networks === false || labels.categories === false || labels.categoryIcons === false || labels.amounts !== "auto") && { labels: { ...labels } }),
    ...(hiddenConnections?.size && { hiddenConnections: [...hiddenConnections].sort() }),
    ...(revealed.size > 0 && { revealed: [...revealed].sort().slice(0, maximumRevealed) }), ...(pathId && { pathId }),
  };
}

export function activeViewFilter(view?: CaseGraphView | null) {
  const parsed = view?.transfer && parseTransferFilter(view.transfer);
  return parsed && "filter" in parsed ? parsed.filter : undefined;
}

export function caseGraphViewsEqual(a?: CaseGraphView | null, b?: CaseGraphView | null) {
  if (!a || !b) return !a && !b;
  return JSON.stringify(caseGraphView.parse(a)) === JSON.stringify(caseGraphView.parse(b));
}

export function viewConflictValue(value?: CaseGraphView | null, ru = false) {
  if (!value) return ru ? "Вид по умолчанию" : "Default view";
  const { center, zoom, direction, riskOnly, pathId } = value;
  const { asset, from, through, minimum } = value.transfer ?? emptyTransferFilter;
  const flow = direction === "in" ? (ru ? "Входящие" : "Incoming")
    : direction === "out" ? (ru ? "Исходящие" : "Outgoing") : (ru ? "Все связи" : "All connections");
  return [
    `X ${Math.round(center.x)} · Y ${Math.round(center.y)} · ×${zoom.toFixed(2)}`,
    value.flowPreview === false && (ru ? "Полный граф" : "Full graph"),
    value.flowPreview === true && (ru ? "Поток средств" : "Funds flow"),
    [flow, riskOnly && (ru ? "Санкции или заморозка" : "Sanctioned or frozen"), asset,
      (from || through) && `${from || "…"} – ${through || "…"} UTC`, minimum && `≥ ${minimum}`].filter(Boolean).join(" · "),
    value.revealed?.length && (ru ? `Раскрыто контрагентов ${value.revealed.length}` : `Revealed counterparties ${value.revealed.length}`),
    value.individualTransfers && (ru ? "Стрелка на каждую транзакцию" : "One arrow per transaction"),
    value.labels?.currency === "usd" && (ru ? "Суммы графа в USD" : "Graph amounts in USD"),
    value.labels?.names === "full" && (ru ? "Полные адреса" : "Full addresses"),
    value.labels?.names === "hidden" && (ru ? "Названия узлов скрыты" : "Node names hidden"),
    value.labels?.activity === false && (ru ? "Шкала активности скрыта" : "Activity scale hidden"),
    value.labels?.monitoring === false && (ru ? "Значки мониторинга скрыты" : "Monitoring badges hidden"),
    value.labels?.balances === false && (ru ? "Балансы на узлах скрыты" : "Node balances hidden"),
    value.labels?.categories === false && (ru ? "Категории на узлах скрыты" : "Node categories hidden"),
    value.labels?.categoryIcons === false && (ru ? "Значки категорий скрыты" : "Category icons hidden"),
    value.labels?.networks === false && (ru ? "Сети на узлах скрыты" : "Network badges hidden"),
    value.labels?.scores === false && (ru ? "Баллы риска скрыты" : "Risk scores hidden"),
    value.labels?.amounts === "hide" && (ru ? "Суммы на стрелках скрыты" : "Transfer amounts hidden"),
    value.labels?.amounts === "show" && (ru ? "Суммы на стрелках показаны" : "Transfer amounts shown"),
    value.hiddenConnections?.length && (ru ? `Скрыто связей: ${value.hiddenConnections.length}` : `Hidden connections: ${value.hiddenConnections.length}`),
    pathId && (ru ? "Сохранённый путь подсвечен" : "Saved path highlighted"),
  ].filter(Boolean).join("\n");
}

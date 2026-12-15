import { z } from "zod";

export const CASE_ANNOTATION_LIMIT = 24;
export const CASE_ANNOTATION_TEXT = 240;
const maxCoordinate = 20_000;
const coordinate = z.number().finite().min(-maxCoordinate).max(maxCoordinate);
const address = z.string().regex(/^[A-Za-z0-9]{1,100}$/);
const transfer = z.object({ asset: z.enum(["USDT", "TRX", "BTC"]), from: address, to: address, txId: z.string().regex(/^[a-f0-9]{64}$/i) });
export type AnnotationTransfer = z.infer<typeof transfer>;
export function hypothesisChain(address: string) {
  if (/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)) return "tron";
  if (/^(?:[13][1-9A-HJ-NP-Za-km-z]{25,34}|bc1[ac-hj-np-z02-9]{11,87})$/.test(address)) return "bitcoin";
}
export function canDrawHypothesis(from: string, to: string) {
  const chain = hypothesisChain(from);
  return Boolean(chain && from !== to && hypothesisChain(to) === chain);
}
const hypothesis = z.object({ from: address, to: address }).refine(({ from, to }) => canDrawHypothesis(from, to));
export type GraphHypothesis = z.infer<typeof hypothesis>;
export const transferUsdQuote = z.object({
  rate: z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,10})?$/).refine(value => /[1-9]/.test(value)),
  asOf: z.iso.datetime(), transferAt: z.iso.datetime(),
  units: z.string().regex(/^(?:0|[1-9]\d{0,80})$/),
  source: z.url({ protocol: /^https$/ }).max(1500).refine(value => {
    try { const url = new URL(value); return !url.username && !url.password; } catch { return false; }
  }),
}).refine(quote => quote.asOf.slice(0, 10) === quote.transferAt.slice(0, 10) && Date.parse(quote.asOf) <= Date.parse(quote.transferAt));
export type TransferUsdQuote = z.infer<typeof transferUsdQuote>;

// BTC has eight decimals and saved USD rates have at most ten.
const usdScale = BigInt(10) ** BigInt(18);

export function transferUsdUnits(asset: AnnotationTransfer["asset"], quote: TransferUsdQuote) {
  const [whole, fraction = ""] = quote.rate.split(".");
  const rate = BigInt(whole + fraction.padEnd(10, "0"));
  return BigInt(quote.units) * rate * (asset === "BTC" ? BigInt(1) : BigInt(100));
}

export function roundedUsdAmount(units: bigint) {
  const cents = (units * BigInt(100) + usdScale / BigInt(2)) / usdScale;
  return (cents / BigInt(100)).toString() + "." + (cents % BigInt(100)).toString().padStart(2, "0");
}

export function transferUsdAmount(asset: AnnotationTransfer["asset"], quote: TransferUsdQuote) {
  return roundedUsdAmount(transferUsdUnits(asset, quote));
}

export function transferUsdLabel(asset: AnnotationTransfer["asset"], quote: TransferUsdQuote, ru: boolean) {
  const amount = transferUsdAmount(asset, quote);
  const display = (amount === "0.00" && quote.units !== "0") ? "< 0.01" : "≈ " + amount;
  return (ru ? display.replace(".", ",") : display) + " USD";
}

const annotation = z.object({
  id: z.uuid(), text: z.string().trim().min(1).max(CASE_ANNOTATION_TEXT), x: coordinate, y: coordinate, transfer: transfer.optional(), hypothesis: hypothesis.optional(), usdQuote: transferUsdQuote.optional(),
}).refine(item => !(item.transfer && item.hypothesis) && (!item.usdQuote || Boolean(item.transfer)));
export const caseAnnotations = z.array(annotation).max(CASE_ANNOTATION_LIMIT)
  .refine(items => new Set(items.map(item => item.id)).size === items.length);

export type CaseAnnotation = z.infer<typeof annotation>;

export function annotationPosition({ x, y }: { x: number; y: number }) {
  const clamp = (value: number) => Math.round(Math.max(-maxCoordinate, Math.min(maxCoordinate, value)));
  return { x: clamp(x), y: clamp(y) };
}

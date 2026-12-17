import type { CaseDocument } from "./model";
import type { GraphTransaction, ReportGraph } from "@/lib/risk/graph";
import type { Chain } from "@/lib/risk/types";
import type { Lang } from "@/lib/i18n";
import { formatGraphUnits, graphTxUnits } from "@/lib/risk/graph-transfer-filter";
import type { RunEvidence } from "@/core/evidence/run";

type EvidenceItem = {
  type: "attached_check" | "deep_check" | "path_saved" | "signal" | "run";
  id: string;
  chain: Chain;
  at: string;
  address?: string;
  destination?: string;
};

export const evidenceKindLabels = {
  attached_check: { ru: "Прикреплённая проверка", en: "Attached check" },
  deep_check: { ru: "Глубокая проверка", en: "Deep check" },
  path_saved: { ru: "Сохранённый путь", en: "Saved path" },
  signal: { ru: "Сигнал", en: "Signal" },
  // A scheme run (D1a). This file lies on the path of the public XLSX, so it takes only the type of the kind (C-25).
  run: { ru: "Запуск схемы", en: "Scheme run" },
} satisfies Record<EvidenceItem["type"], Record<Lang, string>>;

/**
 * The wallet a cited signal is about, from the group key of its exact text (`wallet:<network>:<address>`, which the
 * database checks before it keeps a signal). Only the key is read, so the numbers of the evidence stay the same whatever a
 * later reader makes of the rest.
 * src/core/signals/model.ts reads the whole envelope; this file stays out of the core, since the public report's XLSX
 * reaches it (core test 14).
 */
function signalWallet(body: string) {
  let key: unknown;
  try { key = (JSON.parse(body) as { groupKey?: unknown } | null)?.groupKey; } catch { return null; }
  const match = typeof key === "string" ? /^wallet:(tron|btc):([A-Za-z0-9]{1,100})$/.exec(key) : null;
  return match ? { chain: match[1] === "btc" ? "bitcoin" as const : "tron" as const, address: match[2] } : null;
}

export function caseEvidenceItems(document: CaseDocument) {
  const items: EvidenceItem[] = [
    ...document.snapshots.map(({ id, address, chain, checkedAt }) => ({ type: "attached_check" as const, id, address, chain, at: checkedAt })),
    ...(document.deepChecks ?? []).map(({ id, address, chain, generatedAt }) => ({ type: "deep_check" as const, id, address, chain, at: generatedAt })),
    ...(document.paths ?? []).map(({ id, chain, savedAt, hops }) => ({ type: "path_saved" as const, id, chain, at: savedAt,
      address: hops[0]?.from, destination: hops.at(-1)?.to })),
    // Signals come after the kinds before C2, so the references of older versions keep their numbers.
    ...(document.signals ?? []).flatMap(signal => {
      const wallet = signalWallet(signal.body);
      return wallet ? [{ type: "signal" as const, id: signal.id, chain: wallet.chain, at: signal.receivedAt, address: wallet.address }] : [];
    }),
    // Scheme runs come last, after signals, so the references of a version saved before D1a stay the same.
    ...(document.evidence ?? []).filter((item: RunEvidence) => item.kind === "run")
      .map(({ id, chain, address, finishedAt }) => ({ type: "run" as const, id, chain, address, at: finishedAt })),
  ];
  return items.map((item, index) => ({ ...item, reference: `E${index + 1}` }));
}

export type CaseEvidenceItem = ReturnType<typeof caseEvidenceItems>[number];
export const caseEvidenceAnchor = (reference: string) => `case-evidence-${reference}`;
export const casePathAnchor = (id: string) => `saved-path-${id}`;
export const caseEvidencePath = (id: string, version: number, reference: string) => `/cases/${id}?version=${version}#${caseEvidenceAnchor(reference)}`;

export const caseSections = {
  overview: ["Обзор", "Overview"],
  evidence: ["Доказательства", "Evidence"],
  notes: ["Вывод", "Conclusion"],
  // «История»: the case's journal rows and its versions (01-core-cases.md; 05-app.md, Relay → Кейс).
  versions: ["История", "History"],
} as const;

export type CaseSection = keyof typeof caseSections;

/** Where a link into a case leads: a section of the case screen, or the desk and the assistant page that took over two old tabs. */
export function caseSectionFromHash(hash: string, trace = false): CaseSection | "graph" | "assistant" {
  const tab = hash.replace(/^#case-tab-/, "");
  if (hash.startsWith("#case-tab-") && Object.hasOwn(caseSections, tab)) return tab as CaseSection;
  if (hash.startsWith("#case-evidence") || hash.startsWith("#deep-check") || hash.startsWith("#saved-path-") || hash === "#case-paths" || hash === "#case-risk-profile") return "evidence";
  if (hash === "#case-saved-notes" || hash === "#case-conclusion") return "notes";
  if (hash === "#case-version-changes") return "versions";
  if (hash === "#case-assistant") return "assistant";
  if (hash === "#case-graph") return "graph";
  return !hash && trace ? "evidence" : "overview";
}

export function caseFocusHash(value: string) {
  if (value.startsWith("#case-tab-") && Object.hasOwn(caseSections, value.slice(10))) return value;
  return /^#(?:case-(?:graph|assistant|conclusion|saved-notes|paths|risk-profile|version-changes|evidence(?:-E[1-9][0-9]{0,2})?)|deep-check|(?:deep-check|saved-path)-[a-f0-9-]{36})$/.test(value) ? value : "";
}

export type CaseTransfer = GraphTransaction & { edgeId: string; from: string; to: string; asset: "BTC" | "USDT" | "TRX" };
export function formatEvidenceAmount(tx: CaseTransfer, locale: string) {
  const units = graphTxUnits(tx, tx.asset);
  const amount = units === undefined ? tx.amount.toLocaleString(locale, { maximumFractionDigits: tx.asset === "BTC" ? 8 : 6 })
    : formatGraphUnits(units.toString(), tx.asset, locale);
  return amount + " " + tx.asset;
}
export function caseEvidenceTransfers(graph: ReportGraph): CaseTransfer[] {
  const addresses = new Map(graph.nodes.map(node => [node.id, node.address]));
  const transfers = graph.edges.flatMap(edge => {
    const { source, target, asset } = edge;
    const from = addresses.get(source), to = addresses.get(target);
    if (edge.kind !== "transfer" || !asset || !from || !to) return [];
    return (edge.transactions ?? []).map(transfer => ({ ...transfer, from, to, asset, edgeId: edge.id }));
  });
  return transfers.sort((first, second) => (second.timestamp ?? 0) - (first.timestamp ?? 0));
}

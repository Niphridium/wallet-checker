import type { CaseDocument, CaseSignal } from "./model";
import { readSignal, subjectWallet } from "@/core/signals/model";
import type { GraphTransaction, ReportGraph } from "@/lib/risk/graph";
import type { Chain } from "@/lib/risk/types";
import type { Lang } from "@/lib/i18n";
import { formatGraphUnits, graphTxUnits } from "@/lib/risk/graph-transfer-filter";

type EvidenceItem = {
  type: "attached_check" | "deep_check" | "path_saved" | "signal";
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
} satisfies Record<EvidenceItem["type"], Record<Lang, string>>;

/** A signal of a case as the page and the exports read it: its envelope, or null when the text is of an unknown kind. */
export function caseSignalEnvelope(signal: CaseSignal) {
  return readSignal({ id: signal.id, received_at: signal.receivedAt, body: signal.body, sha256: signal.sha256 }).envelope;
}

export function caseEvidenceItems(document: CaseDocument) {
  const items: EvidenceItem[] = [
    ...document.snapshots.map(({ id, address, chain, checkedAt }) => ({ type: "attached_check" as const, id, address, chain, at: checkedAt })),
    ...(document.deepChecks ?? []).map(({ id, address, chain, generatedAt }) => ({ type: "deep_check" as const, id, address, chain, at: generatedAt })),
    ...(document.paths ?? []).map(({ id, chain, savedAt, hops }) => ({ type: "path_saved" as const, id, chain, at: savedAt,
      address: hops[0]?.from, destination: hops.at(-1)?.to })),
    // Signals come last, so the references of older versions keep their numbers.
    ...(document.signals ?? []).flatMap(signal => {
      const wallet = subjectWallet(caseSignalEnvelope(signal)?.groupKey ?? "");
      return wallet ? [{ type: "signal" as const, id: signal.id, chain: wallet.chain, at: signal.receivedAt, address: wallet.address }] : [];
    }),
  ];
  return items.map((item, index) => ({ ...item, reference: `E${index + 1}` }));
}

export type CaseEvidenceItem = ReturnType<typeof caseEvidenceItems>[number];
export const caseEvidenceAnchor = (reference: string) => `case-evidence-${reference}`;
export const casePathAnchor = (id: string) => `saved-path-${id}`;
export const caseEvidencePath = (id: string, version: number, reference: string) => `/cases/${id}?version=${version}#${caseEvidenceAnchor(reference)}`;

export const caseSections = {
  graph: ["Граф", "Graph"],
  evidence: ["Доказательства", "Evidence"],
  notes: ["Заметки и вывод", "Notes and conclusion"],
  // «История»: the case's journal rows and its versions (01-core-cases.md; 05-app.md, Relay → Кейс).
  versions: ["История", "History"],
  dossier: ["Досье", "Dossier"],
  assistant: ["Помощник", "Assistant"],
} as const;

export type CaseSection = keyof typeof caseSections;

export function caseSectionFromHash(hash: string, trace = false): CaseSection {
  const tab = hash.replace(/^#case-tab-/, "");
  if (hash.startsWith("#case-tab-") && Object.hasOwn(caseSections, tab)) return tab as CaseSection;
  if (hash.startsWith("#case-evidence") || hash.startsWith("#deep-check") || hash.startsWith("#saved-path-") || hash === "#case-paths" || hash === "#case-risk-profile") return "evidence";
  if (hash === "#case-saved-notes" || hash === "#case-conclusion") return "notes";
  if (hash === "#case-version-changes") return "versions";
  if (hash === "#case-assistant") return "assistant";
  return !hash && trace ? "evidence" : "graph";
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

import { savedQuality } from "../risk/graph";
import { connectionColorKey } from "./connection-colors";
import { buildCaseGraph, withoutCopySource, type CaseView } from "./model";
import { layoutCaseGraph } from "./graph-layout";
import type { Chain } from "@/lib/risk/types";
import { graphDecimalAmount, graphTxUnits, graphVolumeUnits, type GraphAsset } from "@/lib/risk/graph-transfer-filter";
import { transactionUrl } from "@/lib/risk/evidence";
import { csvField } from "@/lib/lists/csv-export";
import type { DossierCollection } from "./dossier-collections";
import { collectionAmount } from "./deep-check-jobs";
import { caseEvidenceItems } from "./evidence";
import { conclusionEvidenceUrl } from "./conclusion";
import type { Lang } from "@/lib/i18n";
import { decisionRows, type CaseDecision } from "@/core/cases/decision";
import type { CaseTask } from "@/core/tasks/model";
import { taskSignalLines, type DossierSignal } from "@/core/tasks/dossier";
import { caseRuns, runExport, runSummary } from "@/core/evidence/run";

export const DOSSIER_FORMATS = ["pdf", "csv", "json", "xlsx", "zip"] as const;
export type DossierFormat = typeof DOSSIER_FORMATS[number];

type Event = {
  historyPeriod?: import("./deep-check-jobs").HistoryPeriod;
  type: "attached_check" | "deep_check" | "path_saved" | "path_transfer" | "collection_stopped" | "scheme_run";
  at?: string;
  reference: string;
  chain: Chain;
  address?: string;
  from?: string;
  to?: string;
  txId?: string;
  amount?: number;
  amountUnits?: string;
  evidenceRef?: string;
};

/**
 * `decision`: the state of the case at export time, which every format prints (core test 7). `tasks`: the tasks linked to
 * the case at export time (read_case_tasks); `signals` are the ones this version cites, each with its exact body and sum.
 */
export function buildDossier({ item, version, versionCreatedAt, document: saved }: CaseView, collections: DossierCollection[], decision: CaseDecision,
  tasks: CaseTask[] = []) {
  // A file of the case names no other case: rows from a copy say only that they are copied (owner, 2026-12-17).
  const document = withoutCopySource(saved);
  const { title, notes, addresses, snapshots, deepChecks = [], paths = [] } = document;
  const evidence = caseEvidenceItems(document);
  const refs = new Map(evidence.map(item => [`${item.type}:${item.id}`, item.reference]));
  const signals: DossierSignal[] = (document.signals ?? []).map(({ id, receivedAt, sha256, body }) => {
    const reference = refs.get(`signal:${id}`);
    return { id, ...(reference && { reference }), receivedAt, sha256, body };
  });
  const checks = [
    ...snapshots.map(({ id, address, chain, checkedAt, graph }) => {
      const assessment = graph.assessments?.find(item => item.address === address && item.chain === chain);
      return { id, address, chain, checkedAt, type: "attached_check" as const, quality: assessment?.quality ?? { complete: assessment?.complete } };
    }),
    ...deepChecks.map(report => ({
      id: report.id, address: report.address, chain: report.chain, checkedAt: report.generatedAt, type: "deep_check" as const, quality: savedQuality(report),
      ...(report.historyPeriod && { historyPeriod: report.historyPeriod }), complete: report.complete, score: report.verdict === "insufficient" ? null : report.score, methodology: report.methodologyVersion,
    })),
  ];
  const chronology: Event[] = checks.map(check => ({
    type: check.type, at: check.checkedAt, reference: check.id, chain: check.chain, address: check.address,
    ...(check.type === "deep_check" && check.historyPeriod && { historyPeriod: check.historyPeriod }),
    evidenceRef: refs.get(`${check.type}:${check.id}`),
  }));
  for (const run of collections) {
    if (run.state === "stopped") chronology.push({
      ...(run.historyPeriod && { historyPeriod: run.historyPeriod }), type: "collection_stopped", at: run.at, reference: run.id, chain: run.chain, address: run.address,
    });
  }
  const observed = new Set<string>();
  for (const path of paths) {
    const evidenceRef = refs.get(`path_saved:${path.id}`);
    chronology.push({ type: "path_saved", at: path.savedAt, reference: path.id, chain: path.chain, evidenceRef });
    for (const hop of path.hops) {
      const key = JSON.stringify([path.chain, hop.from, hop.to, hop.txId.toLowerCase()]);
      if (observed.has(key)) continue;
      observed.add(key);
      chronology.push({ type: "path_transfer", at: hop.timestamp ? new Date(hop.timestamp).toISOString() : undefined,
        reference: hop.reportId, chain: path.chain, from: hop.from, to: hop.to, txId: hop.txId, amount: hop.amount, ...(hop.amountUnits && { amountUnits: hop.amountUnits }),
        evidenceRef: refs.get(`deep_check:${hop.reportId}`) ?? evidenceRef });
    }
  }
  // Scheme runs: only the fields of the export list (02-decisions.md «Доказательство run»; C-33).
  const runs = caseRuns(document).map(runExport);
  for (const run of runs) chronology.push({ type: "scheme_run", at: run.finishedAt, reference: run.id, chain: run.chain, address: run.address,
    evidenceRef: refs.get(`run:${run.id}`) });
  const time = (event: Event) => event.at ? Date.parse(event.at) : Number.MAX_SAFE_INTEGER;
  chronology.sort((a, b) => time(a) - time(b));
  return {
    schemaVersion: 1,
    decision,
    ...(document.travelRuleDemo && { travelRuleDemo: document.travelRuleDemo }),
    ...(document.receiptReviews?.length && { receiptReviews: document.receiptReviews }),
    ...(document.tronReceipts?.length && { tronReceipts: document.tronReceipts.map(({ runId, txId, savedAt, block, indexes }) =>
      ({ runId, txId, savedAt, block, indexes })) }),
    ...(collections.length > 0 && { collections }),
    caseId: item.id, version, versionCreatedAt, title, notes, addresses, checks, chronology, paths, evidence,
    ...(tasks.length > 0 && { tasks }),
    ...(signals.length > 0 && { signals }),
    ...(runs.length > 0 && { runs }),
    ...(document.conclusion && { conclusion: document.conclusion }),
    graph: caseDossierGraph(document),
    ...(document.connectionColors && { connectionColors: document.connectionColors }),
    ...(document.nodeViews && { nodeViews: document.nodeViews }),
    ...(document.groups?.length && { groups: document.groups }),
    ...(document.nodeColors && { nodeColors: document.nodeColors }),
    ...(document.transferDecisions?.length && { transferDecisions: document.transferDecisions }),
    ...(document.annotations?.length && { annotations: document.annotations }),
    ...(document.riskProfile && { riskProfile: document.riskProfile }),
    ...(document.graphView && { graphView: document.graphView }),
  };
}

export type CaseDossier = ReturnType<typeof buildDossier>;

/** The graph of a version as the dossier and the graph report draw it: saved coordinates, and the step layout for the rest. */
export function caseDossierGraph(document: CaseView["document"]) {
  return layoutCaseGraph(buildCaseGraph(document), document.positions);
}

/** The colour the owner gave a transfer connection on the canvas, as the dossier rows and the graph report show it. */
export const caseConnectionColor = (document: Pick<CaseView["document"], "connectionColors">, edge: Parameters<typeof connectionColorKey>[0]) =>
  document.connectionColors?.[connectionColorKey(edge) ?? ""];

export const dossierFilename = (id: string, version: number, format: DossierFormat) => `nexus-case-${id}-v${version}.${format}`;

function exportAmount(units: bigint | undefined, asset: GraphAsset | undefined, fallback?: number) {
  return units !== undefined && asset ? graphDecimalAmount(units.toString(), asset) : fallback;
}

export function dossierCsv(dossier: CaseDossier, lang: Lang = "en") {
  const { caseId, version, chronology, paths, graph } = dossier;
  const rows: (string | number | undefined)[][] = [];
  // Common columns keep rows usable in one worksheet and retain case/version on every record.
  const add = (type: string, ...fields: (string | number | undefined)[]) => {
    const row = [caseId, version, type, ...fields];
    while (row.length < 14) row.push(undefined);
    rows.push(row);
  };
  const networkAsset = (chain: Chain) => chain === "bitcoin" ? "BTC" : "USDT";
  add("case", dossier.versionCreatedAt, undefined, caseId, undefined, undefined, undefined, undefined, undefined, undefined, dossier.title, dossier.notes);
  add("case_decision", dossier.decision.decidedAt, undefined, caseId, undefined, undefined, undefined, undefined, undefined, undefined,
    decisionRows(dossier.decision, lang).map(([label, value]) => `${label}: ${value}`).join("; "), JSON.stringify(dossier.decision));
  if (dossier.travelRuleDemo) add("travel_rule_demo", dossier.versionCreatedAt, undefined, dossier.travelRuleDemo.transferId);
  if (dossier.conclusion) {
    const { text, savedAt, savedInVersion, evidenceVersion, citations, id } = dossier.conclusion;
    add("analyst_conclusion", savedAt, undefined, id, undefined, undefined, undefined, undefined, undefined, undefined,
      `saved_in_version=${savedInVersion};evidence_version=${evidenceVersion}`, text);
    for (const item of citations) add("conclusion_citation", item.at, item.chain, item.reference, undefined, item.address,
      item.destination, undefined, undefined, undefined, conclusionEvidenceUrl(caseId, evidenceVersion, item.reference, lang), item.id);
  }
  for (const item of dossier.addresses) add("address", undefined, item.chain, undefined, undefined, item.address);
  // Tasks and signals: the title, the reason and the facts each in a cell of their own, as written (core test 11).
  for (const line of taskSignalLines(dossier.tasks ?? [], dossier.signals ?? [], lang)) {
    add(line.type, line.at, line.chain, line.id, undefined, line.address, undefined, undefined, undefined, undefined, line.label,
      line.type === "task" ? line.status : `sha256:${line.sha256}`);
    for (const text of line.text) add(line.type === "task" ? "task_reason" : "signal_fact", line.at, line.chain, line.id, undefined,
      undefined, undefined, undefined, undefined, undefined, line.reference, text);
  }
  for (const item of dossier.evidence) add("evidence_reference", item.at, item.chain, item.reference, undefined, item.address,
    item.destination, undefined, undefined, undefined, item.type, item.id);
  // A scheme run has its own row below, with the fields of the export list.
  for (const event of chronology) if (event.type !== "scheme_run") add(event.type, event.at, event.chain, event.reference, undefined,
    event.from ?? event.address, event.to, event.txId, event.amountUnits && event.chain === "tron" ? collectionAmount(event.amountUnits, event.chain) : event.amount, event.txId ? networkAsset(event.chain) : undefined,
    event.txId ? transactionUrl({ txId: event.txId, asset: networkAsset(event.chain) }) : undefined,
    event.historyPeriod ? `${event.historyPeriod.from} — ${event.historyPeriod.to} UTC` : undefined);
  for (const run of dossier.runs ?? []) add("scheme_run", run.finishedAt, run.chain, run.id, undefined, run.address, undefined, undefined,
    undefined, undefined, runSummary(run, lang), JSON.stringify({ versionSha256: run.versionSha256, approval: run.approval, state: run.state,
      outcome: run.outcome, quality: run.quality, rows: run.rows, startedAt: run.startedAt, runSha256: run.sha256 }));
  for (const path of paths) {
    if (path.criteria) add("path_search", path.savedAt, path.chain, path.id, undefined, path.hops[0]?.from, path.hops.at(-1)?.to,
      undefined, undefined, path.criteria.asset, undefined, JSON.stringify(path.criteria));
    path.hops.forEach((hop, index) => add("path_hop", hop.timestamp ? new Date(hop.timestamp).toISOString() : undefined, path.chain,
      path.id, index + 1, hop.from, hop.to, hop.txId, hop.amountUnits && path.chain === "tron" ? collectionAmount(hop.amountUnits, path.chain) : hop.amount, (path.criteria?.asset ?? networkAsset(path.chain)),
      transactionUrl({ txId: hop.txId, asset: (path.criteria?.asset ?? networkAsset(path.chain)) }), hop.reportId));
  }
  const nodes = new Map(graph.nodes.map(node => [node.id, node.address ?? node.label]));
  for (const [id, view] of Object.entries(dossier.nodeViews ?? {})) {
    const flags = [view.pinned && "pinned", view.hidden && "hidden"].filter(Boolean).join(",");
    add("graph_node_view", dossier.versionCreatedAt, undefined, id, undefined, nodes.get(id),
      undefined, undefined, undefined, undefined, flags || undefined, view.note);
    if (view.label) add("graph_node_label", dossier.versionCreatedAt, undefined, id, undefined, nodes.get(id),
      undefined, undefined, undefined, undefined, view.label);
  }
  for (const { id, text, x, y, transfer, hypothesis, usdQuote } of dossier.annotations ?? []) {
    const chain = hypothesis ? (hypothesis.from.startsWith("T") ? "tron" : "bitcoin") : transfer && (transfer.asset === "BTC" ? "bitcoin" : "tron");
    add(hypothesis ? "graph_hypothesis" : "graph_annotation", dossier.versionCreatedAt, chain, id, undefined, hypothesis?.from ?? transfer?.from, hypothesis?.to ?? transfer?.to,
      transfer?.txId, undefined, transfer?.asset, JSON.stringify({ x, y, ...(usdQuote && { usdQuote }) }), text);
  }
  for (const edge of graph.edges) {
    const chain = edge.asset === "BTC" ? "bitcoin" : edge.asset ? "tron" : undefined;
    add("graph_edge", edge.checkedAt, chain, edge.id, undefined, nodes.get(edge.source), nodes.get(edge.target),
      undefined, exportAmount(graphVolumeUnits(edge), edge.asset, edge.volume), edge.asset, edge.kind, caseConnectionColor(dossier, edge));
    for (const tx of edge.transactions ?? []) add("graph_transaction", tx.timestamp ? new Date(tx.timestamp).toISOString() : undefined, chain,
      edge.id, undefined, nodes.get(edge.source), nodes.get(edge.target), tx.txId, exportAmount(graphTxUnits(tx, edge.asset), edge.asset, tx.amount), edge.asset,
      edge.asset ? transactionUrl({ txId: tx.txId, asset: edge.asset }) : undefined);
  }
  for (const event of graph.tronTransferConflicts ?? []) {
    for (const row of event.observations) add("disputed_observation", row.checkedAt, "tron", event.txId + ":" + event.eventIndex,
      undefined, row.from, row.to, event.txId, collectionAmount(row.amountUnits, "tron"), "USDT", transactionUrl({ txId: event.txId, asset: "USDT" }),
      JSON.stringify({ eventIndex: event.eventIndex, source: row.source, timestamp: row.timestamp, amountUnits: row.amountUnits }));
  }
  for (const { txId, eventIndex, note, savedAt, version, match, copied } of dossier.transferDecisions ?? []) {
    const row = match?.observation;
    add("transfer_decision", savedAt, "tron", txId + ":" + eventIndex, undefined, row?.from, row?.to, txId,
      row && collectionAmount(row.amountUnits, "tron"), "USDT", transactionUrl({ txId, asset: "USDT" }),
      JSON.stringify({ eventIndex, status: match ? "matched" : "follow_up", decisionVersion: version, copied, block: match?.block,
        blockTime: match?.blockTime, amountUnits: row?.amountUnits, note }));
  }
  for (const review of dossier.receiptReviews ?? []) {
    for (const { txId, status } of review.results) add("receipt_review", review.checkedAt, "tron", review.runId,
      undefined, undefined, undefined, txId, undefined, "USDT", transactionUrl({ txId, asset: "USDT" }),
      JSON.stringify({ batchId: review.id, version: review.version, copied: review.copied, status }));
  }
  for (const proof of dossier.tronReceipts ?? []) {
    for (const index of proof.indexes) add("receipt_log", proof.savedAt, "tron", proof.runId, undefined, undefined, undefined,
      proof.txId, undefined, "USDT", transactionUrl({ txId: proof.txId, asset: "USDT" }), JSON.stringify({ block: proof.block, logIndex: index }));
  }
  for (const run of dossier.collections ?? []) {
    const asset = run.asset;
    add("collection", run.at, run.chain, run.id, undefined, run.address, undefined, undefined, undefined, asset,
      run.state, JSON.stringify({ parentId: run.parentId, historyCutoff: run.historyCutoff, records: run.recordCount, amountBasis: run.amountBasis,
        stoppedInVersion: run.stoppedInVersion, reportComplete: run.reportComplete, score: run.score }));
    run.rows.forEach((row, index) => add("collection_record", row.timestamp !== undefined ? new Date(row.timestamp).toISOString() : undefined,
      run.chain, run.id, undefined, row.from ?? run.address, row.to, row.txId, collectionAmount(row.amountUnits, run.chain), asset,
      transactionUrl({ asset, txId: row.txId }), JSON.stringify({ direction: row.direction, amountUnits: row.amountUnits,
        recordIndex: index + 1, amountBasis: run.amountBasis, eventIndex: row.eventIndex })));
  }
  return "\uFEFF" + [
    ["case_id", "version", "record_type", "at_utc", "chain", "reference_id", "hop", "from_or_address", "to", "tx_id", "amount", "asset", "link_or_label", "notes_or_source_id"],
    ...rows,
  ].map(row => row.map(csvField).join(",")).join("\r\n") + "\r\n";
}

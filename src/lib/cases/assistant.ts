import { CHAINS } from "@/lib/chains/chain";
import { caseEvidenceItems, caseEvidenceTransfers, type CaseTransfer } from "./evidence";
import { buildCaseGraph, type CaseDocument } from "./model";
import { casePathChain, findCasePaths, pathAsset } from "./paths";
import { buildGraph } from "@/lib/risk/graph";

export const caseQuestionKinds = ["overview", "risk", "coverage", "transfer", "path"] as const;
export type CaseQuestionKind = typeof caseQuestionKinds[number];
export type TransferDirection = "all" | "incoming" | "outgoing";
export type CaseQuestion =
  | { kind: "overview" }
  | { kind: "risk" | "coverage"; address: string }
  | { kind: "transfer"; lookup: string; direction: TransferDirection }
  | { kind: "path"; from: string; to: string };

const RESULT_LIMIT = 12;
export const isCaseTransactionHash = (value: string) => /^[0-9a-f]{64}$/i.test(value);
function normalizeAddress(address: string) {
  const value = address.trim();
  return /^BC1[0-9A-Z]+$/.test(value) ? value.toLowerCase() : value;
}

const transferKey = ({ from, to, asset, txId }: Pick<CaseTransfer, "asset" | "from" | "to" | "txId">) =>
  JSON.stringify([asset, from, to, txId.toLowerCase()]);

export function answerCaseQuestion(document: CaseDocument, question: CaseQuestion) {
  const evidence = caseEvidenceItems(document);
  const checks = document.deepChecks ?? [];
  const paths = document.paths ?? [];
  const references = new Map(evidence.map(item => [`${item.type}:${item.id}`, item.reference]));
  const refs = (type: typeof evidence[number]["type"], ids: readonly string[]) => [...new Set(
    ids.map(id => references.get(`${type}:${id}`)).filter((value): value is string => Boolean(value)),
  )];
  switch (question.kind) {
    case "overview":
      return {
        kind: question.kind,
        networks: CHAINS.map(chain => ({ chain, count: document.addresses.filter(entry => entry.chain === chain).length })),
        snapshots: document.snapshots.length,
        checks: checks.length,
        paths: paths.length,
        partialChecks: checks.filter(report => !report.complete || report.verdict === "insufficient").length,
        citations: evidence.map(item => item.reference).slice(0, RESULT_LIMIT),
      };
    case "risk":
    case "coverage": {
      const address = normalizeAddress(question.address);
      const report = checks.filter(item => item.address === address).sort((first, second) => second.generatedAt.localeCompare(first.generatedAt)).at(0);
      const citations = report ? refs("deep_check", [report.id])
        : refs("attached_check", document.snapshots.filter(item => item.address === address).map(item => item.id));
      return { kind: question.kind, address, report, citations };
    }
    case "path": {
      const from = normalizeAddress(question.from), to = normalizeAddress(question.to);
      const saved = paths.filter(path => path.hops[0]?.from === from && path.hops.at(-1)?.to === to);
      const sameNetwork = Boolean(casePathChain(document, from, to));
      const candidates = !saved.length && sameNetwork ? findCasePaths(document, from, to) : [];
      const missing = [...new Set([from, to])].filter(address => !checks.some(report =>
        report.address === address && report.facts.historyStatus !== "error" && report.evidence !== undefined));
      const rows = saved.length
        ? saved.slice(0, RESULT_LIMIT).map(path => ({ path, citations: refs("path_saved", [path.id]) }))
        : candidates.map(path => ({ path, citations: refs("deep_check", path.hops.map(hop => hop.reportId)) }));
      return { kind: question.kind, saved: saved.length > 0, total: saved.length || candidates.length, sameNetwork, missing, rows };
    }
    case "transfer": {
      const lookup = question.lookup.trim();
      const hash = isCaseTransactionHash(lookup);
      const address = normalizeAddress(lookup);
      const storedTransfers = caseEvidenceTransfers(buildCaseGraph(document)).filter(transfer => hash
        ? transfer.txId.toLowerCase() === lookup.toLowerCase()
        : (question.direction !== "incoming" && transfer.from === address) || (question.direction !== "outgoing" && transfer.to === address));
      const seen = new Map(storedTransfers.slice(0, RESULT_LIMIT).map(transfer => [transferKey(transfer), { transfer, citations: new Set<string>() }]));
      function cite(all: readonly Pick<CaseTransfer, "asset" | "from" | "to" | "txId">[], reference: string) {
        for (const transfer of all) seen.get(transferKey(transfer))?.citations.add(reference);
      }
      if (seen.size) {
        for (const item of document.snapshots) {
          const ref = references.get(`attached_check:${item.id}`);
          if (ref) cite(caseEvidenceTransfers(item.graph), ref);
        }
        for (const item of checks) {
          const ref = references.get(`deep_check:${item.id}`);
          if (ref && document.addresses.some(entry => entry.address === item.address)) cite(caseEvidenceTransfers(buildGraph(item, document.addresses)), ref);
        }
        for (const item of paths) {
          const ref = references.get(`path_saved:${item.id}`);
          if (ref) cite(item.hops.map(hop => ({ ...hop, asset: item.criteria?.asset ?? pathAsset(item.chain) })), ref);
        }
      }
      return { kind: question.kind, total: storedTransfers.length,
        rows: [...seen.values()].map(row => ({ transfer: row.transfer, citations: [...row.citations] })) };
    }
  }
}

import { graphLibraryFocusQuery } from "./graph-library";
import { connectionColorKey } from "./connection-colors";
import { buildCaseGraph, type CaseDocument } from "./model";
import { caseEvidenceAnchor, caseEvidenceItems, caseEvidenceTransfers, casePathAnchor } from "./evidence";
import { RUN_EVIDENCE_LABEL } from "@/core/evidence/run";
import { pathAsset, pathCriteriaText } from "./paths";
import { formatGraphUnits, transactionUnits } from "@/lib/risk/graph-transfer-filter";
import { describeRiskParameters } from "./risk-preview";
import type { Lang } from "@/lib/i18n";
import { chainLabel } from "@/lib/chains/chain";
import { NODE_MARK_NAMES } from "@/lib/ui/palette";

export const changeGroups = ["address", "transfer", "path", "evidence", "riskProfile", "connectionColor", "nodeMark", "annotation", "caseText", "entity", "graphReport"] as const;
export type ChangeGroup = typeof changeGroups[number];
type Entry = { group: ChangeGroup; title: string; detail: string; link: string; signature?: string };
export type VersionChange = { key: string; group: ChangeGroup; before?: Entry; after?: Entry };

function versionEntries(doc: CaseDocument, lang: Lang) {
  const ru = lang === "ru";
  const entries = new Map<string, Entry>();
  const add = (key: string[], entry: Entry) => entries.set(JSON.stringify([entry.group, ...key]), entry);
  add(["title"], { group: "caseText", title: ru ? "Название кейса" : "Case title", detail: doc.title, link: "#case-tab-overview" });
  if (doc.notes) add(["notes"], { group: "caseText", title: ru ? "Заметки кейса" : "Case notes", detail: doc.notes, link: "#case-saved-notes" });
  for (const note of doc.annotations ?? []) {
    const tx = note.transfer;
    const position = `${ru ? "Положение" : "Position"} · ${note.x}, ${note.y}`;
    const query = graphLibraryFocusQuery({ kind: "node", value: "annotation:" + note.id });
    add([note.id], { group: "annotation", title: ru ? "Аннотация графа" : "Graph annotation",
      detail: [note.text, position, ...(note.usdQuote ? [note.usdQuote.rate + " USD · " + note.usdQuote.asOf, note.usdQuote.source] : []), ...(note.hypothesis ? [(ru ? "Гипотеза" : "Hypothesis") + " · " + note.hypothesis.from + " → " + note.hypothesis.to] : []), ...(tx ? [tx.asset + " · " + tx.txId, tx.from + " → " + tx.to] : [])].join("\n"),
      signature: JSON.stringify([note.text, note.x, note.y, tx?.asset, tx?.txId.toLowerCase(), tx?.from, tx?.to, note.hypothesis?.from, note.hypothesis?.to, note.usdQuote]),
      link: `&${query}#case-graph` });
  }
  if (doc.riskProfile) add(["case"], { group: "riskProfile", title: doc.riskProfile.version,
    detail: describeRiskParameters(doc.riskProfile.parameters, ru), link: "#case-risk-profile" });
  const graph = buildCaseGraph(doc);
  for (const edge of graph.edges) {
    const key = connectionColorKey(edge);
    const color = key && doc.connectionColors?.[key];
    if (key && color) add([key], { group: "connectionColor",
      title: edge.source.replace(/^a:/, "") + " → " + edge.target.replace(/^a:/, ""),
      detail: [edge.asset, ru ? "Цвет связи" : "Connection color", color].join(" · "), link: "#case-graph" });
  }
  const tracked = new Map(doc.addresses.map(a => [a.address, a.chain]));
  const chains = new Map(tracked);
  for (const check of doc.snapshots) for (const node of check.graph.nodes) {
    if (node.address) chains.set(node.address, check.chain);
  }
  for (const check of doc.deepChecks ?? []) for (const party of check.counterparties) chains.set(party.address, check.chain);
  for (const transfer of caseEvidenceTransfers(graph)) {
    const { from, to, asset, timestamp } = transfer;
    const txId = transfer.txId.toLowerCase();
    const chain = asset === "BTC" ? "bitcoin" : "tron";
    chains.set(from, chain);
    chains.set(to, chain);
    const amount = formatGraphUnits(transactionUnits(transfer, asset).toString(), asset, lang);
    const detail = [from + " → " + to, amount + " " + asset, timestamp && new Date(timestamp).toISOString(),
      transfer.eventCount && (ru ? "Событий " : "Events ") + transfer.eventCount,
      transfer.indexedEvents?.slice().sort((a, b) => a.index - b.index).map(event =>
        "#" + event.index + " · " + formatGraphUnits(event.amountUnits, asset, lang) + " " + asset).join(", ")].filter(Boolean).join("\n");
    add([asset, txId, from, to], { group: "transfer", title: txId, detail, link: "&tx=" + txId + "#case-evidence" });
  }
  for (const node of graph.nodes) {
    const address = node.address;
    const chain = address && chains.get(address);
    if (node.type !== "entity" && !chain) continue;
    const view = doc.nodeViews?.[node.id];
    const role = address && tracked.has(address) ? (ru ? "Адрес кейса" : "Case address") : (ru ? "Контрагент" : "Counterparty");
    const context = chain ? chainLabel(chain) + " · " + role : node.fullLabel || node.label;
    const detail = [
      context,
      view?.label && (ru ? "Подпись" : "Label") + " · " + view.label,
      view?.note && (ru ? "Заметка" : "Note") + " · " + view.note,
      view?.hidden ? (ru ? "Скрыт в сохранённом виде" : "Hidden in saved view") : (ru ? "Скрытие выключено" : "Hiding off"),
      view?.pinned ? (ru ? "Положение закреплено" : "Position pinned") : (ru ? "Свободное положение" : "Position unlocked"),
    ].filter(Boolean).join("\n");
    const signature = JSON.stringify([context, view?.label || "", view?.note || "", !!view?.hidden, !!view?.pinned]);
    if (chain && address) {
      add([chain, address], { group: "address", title: address, detail, signature, link: "&address=" + encodeURIComponent(address) + "#case-graph" });
    } else {
      const query = graphLibraryFocusQuery({ kind: "node", value: node.id });
      add([node.id], { group: "entity", title: node.fullLabel || node.label, detail, signature, link: `&${query}#case-graph` });
    }
  }
  for (const path of doc.paths ?? []) {
    const asset = path.criteria?.asset ?? pathAsset(path.chain);
    const hops = path.hops.map(hop => [hop.from + " → " + hop.to, hop.txId,
      formatGraphUnits(transactionUnits(hop, asset).toString(), asset, lang) + " " + asset,
      hop.timestamp && new Date(hop.timestamp).toISOString(), hop.reportId].filter(Boolean).join(" · "));
    add([path.id], { group: "path", title: chainLabel(path.chain) + " · " + path.id,
      detail: [path.criteria && pathCriteriaText(path.criteria, lang), ...hops].filter(Boolean).join("\n"),
      link: "#" + casePathAnchor(path.id) });
  }
  for (const item of caseEvidenceItems(doc)) {
    if (item.type === "path_saved") continue;
    const type = item.type === "deep_check" ? (ru ? "Глубокая проверка" : "Deep check") : item.type === "signal" ? (ru ? "Сигнал" : "Signal")
      : item.type === "run" ? RUN_EVIDENCE_LABEL[lang]
      : (ru ? "Снимок отчёта" : "Report snapshot");
    add([item.type, item.id], { group: "evidence", title: type + " · " + item.id,
      detail: [chainLabel(item.chain), item.address, item.at].join(" · "), link: "#" + caseEvidenceAnchor(item.reference) });
  }
  const node = (id: string) => id.replace(/^a:/, "");
  for (const group of doc.groups ?? []) {
    add([group.id], { group: "nodeMark", title: group.name, link: "#case-graph",
      detail: [NODE_MARK_NAMES[group.color][lang], group.collapsed ? (ru ? "Свёрнута в один узел" : "Collapsed into one node")
        : (ru ? "Развёрнута" : "Expanded"), ...group.members.map(node)].join("\n") });
  }
  for (const [id, color] of Object.entries(doc.nodeColors ?? {})) {
    add(["color", id], { group: "nodeMark", title: node(id), link: "#case-graph",
      detail: (ru ? "Цвет узла" : "Node colour") + " · " + NODE_MARK_NAMES[color][lang] });
  }
  const report = doc.graphReport;
  if (report) add(["composition"], { group: "graphReport", title: report.title || (ru ? "Без заголовка" : "Untitled"), link: "#case-graph",
    detail: [report.nodes === "visible" ? (ru ? "Все узлы, кроме скрытых" : "All nodes except hidden ones") : [ru ? "Выбранные узлы" : "Chosen nodes", ...report.nodes.map(node)].join("\n"),
      (ru ? "Заметки" : "Notes") + " · " + (report.notes ? (ru ? "да" : "yes") : (ru ? "нет" : "no")),
      (ru ? "Переводы" : "Transfers") + " · " + (report.transfers ? (ru ? "да" : "yes") : (ru ? "нет" : "no")),
      report.conclusion].filter(Boolean).join("\n") });
  return entries;
}

export function compareCaseVersions(earlier: CaseDocument, later: CaseDocument, lang: Lang): VersionChange[] {
  const before = versionEntries(earlier, lang);
  const after = versionEntries(later, lang);
  const changes: VersionChange[] = [];
  for (const key of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const left = before.get(key), right = after.get(key);
    if (left && right && left.title === right.title && (left.signature ?? left.detail) === (right.signature ?? right.detail)) continue;
    changes.push({ key, group: (left ?? right)!.group, before: left, after: right });
  }
  return changes;
}

import type { CaseNodeColors, CaseNodeGroup } from "@/lib/cases/model";
import type { ReportGraph } from "@/lib/risk/graph";
import type { GraphXlsxSheet } from "@/lib/risk/graph-xlsx";
import { CASE_LIMITS } from "@/lib/cases/model";
import { NODE_MARK_NAMES } from "@/lib/ui/palette";
import { untrustedText } from "@/shared/untrusted-text";

/** The XLSX sheet of node groups and node colours of a case version (wave G1). Names are text cells, never formulas. */
export function nodeMarkSheet(document: { groups?: CaseNodeGroup[]; nodeColors?: CaseNodeColors }, graph: ReportGraph, lang: "ru" | "en"): GraphXlsxSheet | undefined {
  const groups = document.groups ?? [];
  const colors = document.nodeColors ?? {};
  if (!groups.length && !Object.keys(colors).length) return undefined;
  const ru = lang === "ru";
  const address = (id: string) => graph.nodes.find(node => node.id === id)?.address ?? null;
  const rows: GraphXlsxSheet["rows"] = [];
  const grouped = new Set<string>();
  for (const group of groups) for (const id of group.members) {
    grouped.add(id);
    rows.push([untrustedText(group.name, CASE_LIMITS.groupName), NODE_MARK_NAMES[group.color][lang], group.collapsed ? (ru ? "Да" : "Yes") : (ru ? "Нет" : "No"),
      id, address(id), colors[id] ? NODE_MARK_NAMES[colors[id]][lang] : null]);
  }
  for (const [id, color] of Object.entries(colors)) if (!grouped.has(id)) rows.push([null, null, null, id, address(id), NODE_MARK_NAMES[color][lang]]);
  return {
    name: ru ? "Группы и цвета узлов" : "Node groups and colours",
    headers: ru ? ["Группа", "Цвет группы", "Свёрнута", "ID узла", "Адрес", "Цвет узла"] : ["Group", "Group colour", "Collapsed", "Node ID", "Address", "Node colour"],
    rows, widths: [40, 16, 12, 45, 45, 16],
  };
}

export type CaseReportSource = { kind: "check" | "saved"; id: string };

export function reportSourceQuery(source: CaseReportSource) {
  return new URLSearchParams({ [source.kind === "check" ? "checkId" : "reportId"]: source.id }).toString();
}

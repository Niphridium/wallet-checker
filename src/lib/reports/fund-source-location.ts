import type { Chain } from "@/lib/risk/types";

export type SnapshotMode = "fund-sources" | "fund-destinations" | "coinjoin";

export type SourceLocation = { chain: Chain; address: string; page: number; report?: string; mode?: SnapshotMode };

export function sourceLocation(params: Pick<URLSearchParams, "get">): SourceLocation {
  const address = (params.get("address") ?? "").trim().slice(0, 100);
  const page = Number(params.get("page"));
  const report = params.get("report");
  return { chain: params.get("chain") === "bitcoin" ? "bitcoin" : "tron", address,
    page: address && Number.isInteger(page) && page >= 0 && page <= 1000 ? page : 0,
    report: report && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(report) ? report : undefined };
}

export function fundSourcePath({ chain, address, page, report, mode = "fund-sources" }: SourceLocation) {
  const params = new URLSearchParams();
  if (address || chain === "bitcoin") params.set("chain", chain);
  if (address) params.set("address", address);
  if (page) params.set("page", String(page));
  if (report) params.set("report", report);
  return `/analysis/${mode}` + (params.size ? "?" + params : "");
}

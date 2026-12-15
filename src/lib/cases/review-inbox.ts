import { graphListPath, graphSearchParams, readGraphSearch } from "./graph-library";
import { z } from "zod";
import type { Chain } from "@/lib/risk/types";
import { reviewDecisions, type CaseReviewRecord } from "./review";

export const reviewInboxStatuses = ["pending", ...reviewDecisions, "all"] as const;
export const reviewInboxLabels = {
  pending: { ru: "Ожидают решения", en: "Pending" },
  approved: { ru: "Одобрены", en: "Approved" },
  changes_requested: { ru: "Возвращены на доработку", en: "Changes requested" },
  all: { ru: "Все статусы", en: "All statuses" },
};
export const reviewInboxPageSize = 20;
export const reviewInboxSearch = z.object({
  status: z.enum(reviewInboxStatuses).default("pending"),
  q: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().min(0).max(1000).default(0),
});
const reviewGraphSearch = reviewInboxSearch.extend({ status: z.enum(reviewInboxStatuses).default("all") });
export type ReviewInboxFilter = z.infer<typeof reviewInboxSearch>;
export type ReviewInboxEntry = Pick<CaseReviewRecord, "id" | "case_version" | "status" | "created_at" | "decided_at"> & {
  title: string;
  chains: Chain[];
};

export function reviewInboxQuery(filter: ReviewInboxFilter) {
  const query = new URLSearchParams();
  if (filter.status !== "pending") query.set("status", filter.status);
  if (filter.q) query.set("q", filter.q);
  if (filter.page > 0) query.set("page", String(filter.page));
  return query.toString();
}

export function reviewInboxPath(filter: ReviewInboxFilter, graphs = false) {
  const query = reviewInboxQuery(filter);
  if (graphs) {
    const params = new URLSearchParams(query);
    if (filter.status === "all") params.delete("status");
    else params.set("status", filter.status);
    const filters = params.toString();
    return `/graphs?scope=review${filters ? `&${filters}` : ""}`;
  }
  return `/review/case/inbox${query ? `?${query}` : ""}`;
}

export function reviewGraphFilter(query: unknown) {
  return reviewGraphSearch.safeParse(query).data ?? reviewGraphSearch.parse({});
}

export function reviewListOrigin(filter: ReviewInboxFilter, graphs: boolean) {
  const params = new URLSearchParams(reviewInboxQuery(filter));
  params.set("from", graphs ? "assigned" : "inbox");
  if (graphs) params.set("status", filter.status);
  return params.toString();
}

export function reviewReturnLocation(query: Record<string, unknown>) {
  if (query.from === "graphs") {
    const search = readGraphSearch(query);
    const params = graphSearchParams(search);
    params.set("from", "graphs");
    return { path: graphListPath(search), params: params.toString(), from: "graphs" } as const;
  }
  const graphs = query.from === "assigned";
  if (graphs || query.from === "inbox") {
    const filter = graphs ? reviewGraphFilter(query) : reviewInboxSearch.safeParse(query).data ?? reviewInboxSearch.parse({});
    return { path: reviewInboxPath(filter, graphs), params: reviewListOrigin(filter, graphs), from: graphs ? "assigned" : "inbox" } as const;
  }
  return { path: "/review/case/inbox", params: "", from: "inbox" } as const;
}

export function reviewDetailPath(id: string, origin: string, anchor = "") {
  return `/review/case?id=${encodeURIComponent(id)}${origin ? "&" + origin : ""}${anchor}`;
}

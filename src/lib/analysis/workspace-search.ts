import type { Chain } from "@/lib/risk/types";

export const workspaceSearchModes = ["auto", "address", "transaction", "case"] as const;
export type WorkspaceSearchMode = typeof workspaceSearchModes[number];

/** The kinds of result this release opens; workspaceResultPath has a page for each. */
export const workspaceResultKinds = ["case", "report", "transaction", "task", "monitor", "personal_list"] as const;

export type WorkspaceSearchResult = {
  kind: typeof workspaceResultKinds[number];
  id: string;
  version: number;
  chain: Chain | null;
  title: string | null;
  subject: string | null;
  observed_at: string;
  deep_check_id: string | null;
};

export type WorkspaceSearchResponse = {
  kind: Exclude<WorkspaceSearchMode, "auto">;
  query: string;
  chain: Chain | null;
  results: WorkspaceSearchResult[];
  more: boolean;
};

export function workspaceSearchPath(query: string, mode: WorkspaceSearchMode, page = 0) {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (mode !== "auto") params.set("mode", mode);
  if (page) params.set("page", String(page));
  return params.size ? `/search?${params}` : "/search";
}

export function workspaceResultPath(item: WorkspaceSearchResult, search: WorkspaceSearchResponse) {
  switch (item.kind) {
    case "case": {
      const anchor = item.deep_check_id ? `#deep-check-${encodeURIComponent(item.deep_check_id)}` : search.kind === "case" ? "" : "#case-graph";
      return `/cases/${item.id}?version=${item.version}${anchor}`;
    }
    case "report": {
      const params = new URLSearchParams({ report: item.id });
      if (search.kind === "transaction" && item.chain) {
        params.set("chain", item.chain);
        params.set("tx", search.query);
      }
      return `/risk-reports?${params}`;
    }
    case "transaction": return `/analysis/transaction?saved=${item.id}`;
    case "task": return `/inbox?task=${item.id}`;
    case "monitor": return `/radar?wallet=${item.id}`;
    case "personal_list": return `/lists?entry=${item.id}`;
  }
}

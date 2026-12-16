/**
 * Every route handler in src/app with its access level (00-security.md, C-05 and C-06): one row per path, method and,
 * where one handler does several things, action or format. `ownerRoute` takes the level from here; an action without
 * its own row gets the strictest level of its method. tests/routes-manifest.cjs fails when a handler or an action is
 * missing, and when a file download or an import is not `fresh`.
 *
 * public: no sign-in. cron: the scheduler's secret (src/lib/cron-auth.ts). owner: role, the pinned factors and an app
 * code not older than 12 hours. fresh: the same with a code not older than 15 minutes.
 */
type Row = {
  path: string;
  method: "GET" | "POST" | "PUT" | "PATCH";
  access: "public" | "cron" | "owner" | "fresh";
  action?: string;
  /** The reply is a file (`export`, `pdf`) or the request brings rows from a file (`import`). */
  file?: "export" | "import" | "pdf";
  why?: string;
};

export const ROUTES = [
  { path: "/api/check", method: "POST", access: "public" },
  { path: "/api/transaction-analysis", method: "GET", access: "public" },
  { path: "/api/graph/[id]/neighbors", method: "POST", access: "public" },
  { path: "/api/graph/peer-links", method: "POST", access: "public" },
  { path: "/[lang]/report/[id]/pdf", method: "GET", access: "public", file: "pdf" },
  { path: "/[lang]/report/[id]/xlsx", method: "GET", access: "public", file: "export", why: "The public report, nothing private." },
  { path: "/verify-case.html", method: "GET", access: "public", file: "export", why: "The offline package verifier, no data." },

  { path: "/api/cron/deep-checks", method: "GET", access: "cron" },
  { path: "/api/cron/monitor", method: "GET", access: "cron" },
  { path: "/api/cron/monitor/retry", method: "GET", access: "cron" },
  { path: "/api/cron/tron-index", method: "GET", access: "cron" },

  { path: "/api/account", method: "GET", access: "owner" },
  { path: "/api/account", method: "POST", action: "stop", access: "owner" },
  { path: "/api/account", method: "POST", action: "save", access: "owner" },
  { path: "/api/account", method: "POST", action: "monitor", access: "owner" },
  { path: "/api/address-history", method: "GET", access: "owner" },
  { path: "/api/analysis-history", method: "GET", access: "owner" },
  { path: "/api/batch-checks", method: "GET", action: "json", access: "owner" },
  { path: "/api/batch-checks", method: "GET", action: "csv", access: "fresh", file: "export" },
  { path: "/api/batch-checks", method: "POST", action: "start", access: "fresh", file: "import" },
  { path: "/api/batch-checks", method: "POST", action: "step", access: "owner", why: "Checks the next row of a batch already imported." },
  { path: "/api/cases", method: "GET", access: "owner" },
  { path: "/api/cases", method: "POST", access: "owner",
    why: "Graph import is read in the browser; the server takes only this owner's snapshots and cases, as for any new case." },
  { path: "/api/cases/[id]", method: "GET", access: "owner" },
  { path: "/api/cases/[id]", method: "PUT", access: "owner" },
  { path: "/api/cases/[id]/assistant", method: "GET", access: "owner" },
  { path: "/api/cases/[id]/assistant", method: "POST", access: "owner" },
  { path: "/api/cases/[id]/assistant/threads", method: "GET", access: "owner" },
  { path: "/api/cases/[id]/assistant/threads", method: "POST", action: "create", access: "owner" },
  { path: "/api/cases/[id]/assistant/threads", method: "POST", action: "rename", access: "owner" },
  { path: "/api/cases/[id]/assistant/threads", method: "POST", action: "archive", access: "owner" },
  { path: "/api/cases/[id]/conclusion", method: "PUT", access: "owner" },
  { path: "/api/cases/[id]/deep-check/jobs", method: "GET", access: "owner" },
  { path: "/api/cases/[id]/deep-check/jobs", method: "POST", access: "owner" },
  { path: "/api/cases/[id]/deep-check/jobs/[runId]", method: "GET", access: "owner" },
  { path: "/api/cases/[id]/deep-check/jobs/[runId]", method: "PATCH", access: "owner" },
  { path: "/api/cases/[id]/deep-check/jobs/[runId]/resume", method: "POST", access: "owner" },
  { path: "/api/cases/[id]/dossier", method: "GET", action: "pdf", access: "owner", file: "pdf" },
  { path: "/api/cases/[id]/dossier", method: "GET", action: "csv", access: "fresh", file: "export" },
  { path: "/api/cases/[id]/dossier", method: "GET", action: "json", access: "fresh", file: "export" },
  { path: "/api/cases/[id]/dossier", method: "GET", action: "xlsx", access: "fresh", file: "export" },
  { path: "/api/cases/[id]/dossier", method: "POST", action: "zip", access: "fresh", file: "export" },
  { path: "/api/cases/[id]/lifecycle", method: "POST", action: "close", access: "owner" },
  { path: "/api/cases/[id]/lifecycle", method: "POST", action: "reopen", access: "owner" },
  { path: "/api/cases/[id]/lifecycle", method: "POST", action: "archive", access: "owner" },
  { path: "/api/cases/[id]/lifecycle", method: "POST", action: "restore", access: "owner" },
  { path: "/api/cases/[id]/paths", method: "POST", access: "owner" },
  { path: "/api/cases/[id]/receipts", method: "POST", access: "owner" },
  { path: "/api/cases/[id]/report", method: "POST", access: "owner" },
  { path: "/api/cases/[id]/transfer-review", method: "POST", access: "owner" },
  { path: "/api/cases/report", method: "GET", access: "owner" },
  { path: "/api/entities", method: "GET", access: "owner" },
  { path: "/api/entities/reviews", method: "GET", access: "owner" },
  { path: "/api/entities/reviews", method: "POST", access: "owner" },
  { path: "/api/graphs", method: "GET", access: "owner" },
  { path: "/api/graphs/overview", method: "GET", access: "owner" },
  { path: "/api/lists", method: "GET", access: "owner" },
  { path: "/api/lists", method: "POST", action: "add", access: "owner" },
  { path: "/api/lists", method: "POST", action: "edit", access: "owner" },
  { path: "/api/lists", method: "POST", action: "remove", access: "owner" },
  { path: "/api/lists", method: "POST", action: "preview", access: "owner", why: "Reads the CSV and saves nothing." },
  { path: "/api/lists", method: "POST", action: "import", access: "fresh", file: "import" },
  { path: "/api/lists/named", method: "POST", action: "summary", access: "owner" },
  { path: "/api/lists/named", method: "POST", action: "walletEntry", access: "owner" },
  { path: "/api/lists/named", method: "POST", action: "walletLists", access: "owner" },
  { path: "/api/lists/named", method: "POST", action: "walletStatus", access: "owner" },
  { path: "/api/lists/named", method: "POST", action: "create", access: "owner" },
  { path: "/api/lists/named", method: "POST", action: "search", access: "owner" },
  { path: "/api/lists/named", method: "POST", action: "add", access: "owner" },
  { path: "/api/lists/named", method: "POST", action: "preview", access: "owner", why: "Reads the CSV and saves nothing." },
  { path: "/api/lists/named", method: "POST", action: "import", access: "fresh", file: "import" },
  { path: "/api/lists/named", method: "POST", action: "remove", access: "owner" },
  { path: "/api/lists/named", method: "POST", action: "delete", access: "owner" },
  { path: "/api/monitor-alerts", method: "GET", access: "owner" },
  { path: "/api/monitor-alerts", method: "POST", action: "status", access: "owner" },
  { path: "/api/monitor-alerts", method: "POST", action: "case", access: "owner" },
  { path: "/api/monitoring", method: "GET", access: "owner" },
  { path: "/api/monitoring", method: "POST", action: "add", access: "owner" },
  { path: "/api/monitoring", method: "POST", action: "check", access: "owner" },
  { path: "/api/monitoring", method: "POST", action: "rename", access: "owner" },
  { path: "/api/monitoring", method: "POST", action: "pause", access: "owner" },
  { path: "/api/monitoring", method: "POST", action: "resume", access: "owner" },
  { path: "/api/monitoring", method: "POST", action: "archive", access: "owner" },
  { path: "/api/monitoring/radar", method: "GET", access: "owner" },
  { path: "/api/personal-matches", method: "POST", access: "owner" },
  { path: "/api/risk-reports", method: "GET", access: "owner" },
  { path: "/api/saved-reports/[id]/pdf", method: "GET", access: "owner", file: "pdf" },
  { path: "/api/transaction-analysis/saved", method: "GET", access: "owner" },
  { path: "/api/transaction-analysis/saved", method: "POST", access: "owner" },
  { path: "/api/workspace-search", method: "GET", access: "owner" },
] as const satisfies readonly Row[];

type Signed = Extract<(typeof ROUTES)[number], { access: "owner" | "fresh" }>;
export type OwnerPath = Signed["path"];

/** Level of a signed-in request; null when the list has no such path and method. */
export function routeAccess(path: OwnerPath, method: string, action?: string): "owner" | "fresh" | null {
  const rows: readonly Row[] = ROUTES.filter(row => row.path === path && row.method === method);
  const exact = rows.filter(row => row.action === action);
  const levels = (exact.length ? exact : rows).map(row => row.access);
  if (!levels.length || levels.some(level => level !== "owner" && level !== "fresh")) return null;
  return levels.includes("fresh") ? "fresh" : "owner";
}

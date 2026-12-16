/**
 * Every route handler in src/app with its access level (00-security.md, C-05 and C-06): one row per path, method and,
 * where one handler does several things, action or format. `ownerRoute` takes the level from here; an action without
 * its own row gets the strictest level of its method. tests/routes-manifest.cjs fails when a handler or an action is
 * missing, and when a file download or an import is not `fresh`.
 *
 * public: no sign-in. cron: the scheduler's secret (src/lib/cron-auth.ts). owner: role, the pinned factors and an app
 * code not older than 12 hours. fresh: the same with a code not older than 15 minutes.
 *
 * layer: whose code the handler runs (05-app.md §ж). The handler imports only its layer and what that layer may import;
 * tests/boundaries.cjs checks it. All rows of one path name the same layer; a public path names `check` (C-25). This file
 * imports nothing: the shared ownerRoute reads it.
 */
type Row = {
  path: string;
  layer: "check" | "core" | "graph" | "relay" | "market";
  method: "GET" | "POST" | "PUT" | "PATCH";
  access: "public" | "cron" | "owner" | "fresh";
  action?: string;
  /** The reply is a file (`export`, `pdf`) or the request brings rows from a file (`import`). */
  file?: "export" | "import" | "pdf";
  why?: string;
};

export const ROUTES = [
  { path: "/api/check", layer: "check", method: "POST", access: "public" },
  { path: "/api/transaction-analysis", layer: "check", method: "GET", access: "public" },
  { path: "/api/graph/[id]/neighbors", layer: "check", method: "POST", access: "public" },
  { path: "/api/graph/peer-links", layer: "check", method: "POST", access: "public" },
  { path: "/[lang]/report/[id]/pdf", layer: "check", method: "GET", access: "public", file: "pdf" },
  { path: "/[lang]/report/[id]/xlsx", layer: "check", method: "GET", access: "public", file: "export", why: "The public report, nothing private." },
  { path: "/verify-case.html", layer: "check", method: "GET", access: "public", file: "export", why: "The offline package verifier, no data." },

  { path: "/api/cron/deep-checks", layer: "core", method: "GET", access: "cron" },
  { path: "/api/cron/monitor", layer: "graph", method: "GET", access: "cron" },
  { path: "/api/cron/monitor/retry", layer: "graph", method: "GET", access: "cron" },
  { path: "/api/cron/tron-index", layer: "check", method: "GET", access: "cron" },

  { path: "/api/account", layer: "graph", method: "GET", access: "owner" },
  { path: "/api/account", layer: "graph", method: "POST", action: "stop", access: "owner" },
  { path: "/api/account", layer: "graph", method: "POST", action: "save", access: "owner" },
  { path: "/api/account", layer: "graph", method: "POST", action: "monitor", access: "owner" },
  { path: "/api/address-history", layer: "graph", method: "GET", access: "owner" },
  { path: "/api/analysis-history", layer: "graph", method: "GET", access: "owner" },
  { path: "/api/batch-checks", layer: "graph", method: "GET", action: "json", access: "owner" },
  { path: "/api/batch-checks", layer: "graph", method: "GET", action: "csv", access: "fresh", file: "export" },
  { path: "/api/batch-checks", layer: "graph", method: "POST", action: "start", access: "fresh", file: "import" },
  { path: "/api/batch-checks", layer: "graph", method: "POST", action: "step", access: "owner", why: "Checks the next row of a batch already imported." },
  { path: "/api/cases", layer: "core", method: "GET", access: "owner" },
  { path: "/api/cases", layer: "core", method: "POST", access: "owner",
    why: "Graph import is read in the browser; the server takes only this owner's snapshots and cases, as for any new case." },
  { path: "/api/cases/[id]", layer: "core", method: "GET", access: "owner" },
  { path: "/api/cases/[id]", layer: "core", method: "PUT", access: "owner" },
  { path: "/api/cases/[id]/assistant", layer: "relay", method: "GET", access: "owner" },
  { path: "/api/cases/[id]/assistant", layer: "relay", method: "POST", access: "owner" },
  { path: "/api/cases/[id]/assistant/threads", layer: "relay", method: "GET", access: "owner" },
  { path: "/api/cases/[id]/assistant/threads", layer: "relay", method: "POST", action: "create", access: "owner" },
  { path: "/api/cases/[id]/assistant/threads", layer: "relay", method: "POST", action: "rename", access: "owner" },
  { path: "/api/cases/[id]/assistant/threads", layer: "relay", method: "POST", action: "archive", access: "owner" },
  { path: "/api/cases/[id]/conclusion", layer: "core", method: "PUT", access: "owner" },
  { path: "/api/cases/[id]/deep-check/jobs", layer: "core", method: "GET", access: "owner" },
  { path: "/api/cases/[id]/deep-check/jobs", layer: "core", method: "POST", access: "owner" },
  { path: "/api/cases/[id]/deep-check/jobs/[runId]", layer: "core", method: "GET", access: "owner" },
  { path: "/api/cases/[id]/deep-check/jobs/[runId]", layer: "core", method: "PATCH", access: "owner" },
  { path: "/api/cases/[id]/deep-check/jobs/[runId]/resume", layer: "core", method: "POST", access: "owner" },
  { path: "/api/cases/[id]/dossier", layer: "core", method: "GET", action: "pdf", access: "owner", file: "pdf" },
  { path: "/api/cases/[id]/dossier", layer: "core", method: "GET", action: "csv", access: "fresh", file: "export" },
  { path: "/api/cases/[id]/dossier", layer: "core", method: "GET", action: "json", access: "fresh", file: "export" },
  { path: "/api/cases/[id]/dossier", layer: "core", method: "GET", action: "xlsx", access: "fresh", file: "export" },
  { path: "/api/cases/[id]/dossier", layer: "core", method: "POST", action: "zip", access: "fresh", file: "export" },
  { path: "/api/cases/[id]/dossier", layer: "core", method: "GET", action: "graph-pdf", access: "owner", file: "pdf" },
  { path: "/api/cases/[id]/lifecycle", layer: "core", method: "POST", action: "close", access: "owner" },
  { path: "/api/cases/[id]/lifecycle", layer: "core", method: "POST", action: "reopen", access: "owner" },
  { path: "/api/cases/[id]/lifecycle", layer: "core", method: "POST", action: "archive", access: "owner" },
  { path: "/api/cases/[id]/lifecycle", layer: "core", method: "POST", action: "restore", access: "owner" },
  { path: "/api/cases/[id]/paths", layer: "graph", method: "POST", access: "owner" },
  { path: "/api/cases/[id]/receipts", layer: "core", method: "POST", access: "owner" },
  { path: "/api/cases/[id]/report", layer: "core", method: "POST", access: "owner" },
  { path: "/api/cases/[id]/transfer-review", layer: "core", method: "POST", access: "owner" },
  { path: "/api/cases/report", layer: "core", method: "GET", access: "owner" },
  { path: "/api/audit", layer: "core", method: "GET", action: "read", access: "owner" },
  { path: "/api/audit", layer: "core", method: "GET", action: "verify", access: "owner" },
  { path: "/api/tasks", layer: "core", method: "GET", access: "owner" },
  { path: "/api/tasks", layer: "core", method: "POST", access: "owner" },
  { path: "/api/tasks/[id]", layer: "core", method: "GET", access: "owner" },
  { path: "/api/tasks/[id]", layer: "core", method: "POST", action: "start", access: "owner" },
  { path: "/api/tasks/[id]", layer: "core", method: "POST", action: "release", access: "owner" },
  { path: "/api/tasks/[id]", layer: "core", method: "POST", action: "acknowledge", access: "owner" },
  { path: "/api/tasks/[id]", layer: "core", method: "POST", action: "close", access: "owner" },
  { path: "/api/tasks/[id]", layer: "core", method: "POST", action: "reopen", access: "owner" },
  { path: "/api/tasks/[id]", layer: "core", method: "POST", action: "priority", access: "owner" },
  { path: "/api/tasks/[id]", layer: "core", method: "POST", action: "due", access: "owner" },
  { path: "/api/tasks/[id]", layer: "core", method: "POST", action: "comment", access: "owner" },
  { path: "/api/tasks/[id]", layer: "core", method: "POST", action: "attach_case", access: "owner" },
  { path: "/api/tasks/[id]", layer: "core", method: "POST", action: "open_case", access: "owner" },
  { path: "/api/entities", layer: "graph", method: "GET", access: "owner" },
  { path: "/api/entities/reviews", layer: "graph", method: "GET", access: "owner" },
  { path: "/api/entities/reviews", layer: "graph", method: "POST", access: "owner" },
  { path: "/api/graphs", layer: "graph", method: "GET", access: "owner" },
  { path: "/api/graphs/overview", layer: "graph", method: "GET", access: "owner" },
  { path: "/api/lists", layer: "graph", method: "GET", access: "owner" },
  { path: "/api/lists", layer: "graph", method: "POST", action: "add", access: "owner" },
  { path: "/api/lists", layer: "graph", method: "POST", action: "edit", access: "owner" },
  { path: "/api/lists", layer: "graph", method: "POST", action: "remove", access: "owner" },
  { path: "/api/lists", layer: "graph", method: "POST", action: "preview", access: "owner", why: "Reads the CSV and saves nothing." },
  { path: "/api/lists", layer: "graph", method: "POST", action: "import", access: "fresh", file: "import" },
  { path: "/api/lists/named", layer: "graph", method: "POST", action: "summary", access: "owner" },
  { path: "/api/lists/named", layer: "graph", method: "POST", action: "walletEntry", access: "owner" },
  { path: "/api/lists/named", layer: "graph", method: "POST", action: "walletLists", access: "owner" },
  { path: "/api/lists/named", layer: "graph", method: "POST", action: "walletStatus", access: "owner" },
  { path: "/api/lists/named", layer: "graph", method: "POST", action: "create", access: "owner" },
  { path: "/api/lists/named", layer: "graph", method: "POST", action: "search", access: "owner" },
  { path: "/api/lists/named", layer: "graph", method: "POST", action: "add", access: "owner" },
  { path: "/api/lists/named", layer: "graph", method: "POST", action: "preview", access: "owner", why: "Reads the CSV and saves nothing." },
  { path: "/api/lists/named", layer: "graph", method: "POST", action: "import", access: "fresh", file: "import" },
  { path: "/api/lists/named", layer: "graph", method: "POST", action: "remove", access: "owner" },
  { path: "/api/lists/named", layer: "graph", method: "POST", action: "delete", access: "owner" },
  { path: "/api/monitoring", layer: "graph", method: "GET", access: "owner" },
  { path: "/api/monitoring", layer: "graph", method: "POST", action: "add", access: "owner" },
  { path: "/api/monitoring", layer: "graph", method: "POST", action: "check", access: "owner" },
  { path: "/api/monitoring", layer: "graph", method: "POST", action: "rename", access: "owner" },
  { path: "/api/monitoring", layer: "graph", method: "POST", action: "pause", access: "owner" },
  { path: "/api/monitoring", layer: "graph", method: "POST", action: "resume", access: "owner" },
  { path: "/api/monitoring", layer: "graph", method: "POST", action: "archive", access: "owner" },
  { path: "/api/monitoring/radar", layer: "graph", method: "GET", access: "owner" },
  { path: "/api/personal-matches", layer: "graph", method: "POST", access: "owner" },
  { path: "/api/risk-reports", layer: "graph", method: "GET", access: "owner" },
  { path: "/api/saved-reports/[id]/pdf", layer: "graph", method: "GET", access: "owner", file: "pdf" },
  { path: "/api/transaction-analysis/saved", layer: "graph", method: "GET", access: "owner" },
  { path: "/api/transaction-analysis/saved", layer: "graph", method: "POST", access: "owner" },
  { path: "/api/workspace-search", layer: "graph", method: "GET", access: "owner" },

  { path: "/api/flows", layer: "relay", method: "GET", action: "list", access: "owner" },
  { path: "/api/flows", layer: "relay", method: "GET", action: "read", access: "owner" },
  { path: "/api/flows", layer: "relay", method: "GET", action: "export", access: "fresh", file: "export" },
  { path: "/api/flows", layer: "relay", method: "POST", action: "create", access: "owner", why: "A draft from the owner's scheme file; nothing runs." },
  { path: "/api/flows", layer: "relay", method: "POST", action: "save", access: "owner" },
  { path: "/api/flows", layer: "relay", method: "POST", action: "test", access: "owner", why: "A dry run: the named queries read, nothing is written." },
  { path: "/api/flows", layer: "relay", method: "POST", action: "archive", access: "owner" },
  { path: "/api/flows", layer: "relay", method: "POST", action: "take_offline", access: "owner", why: "A stop must not wait for a code; it needs a reason." },
  { path: "/api/flows", layer: "relay", method: "POST", action: "request", access: "fresh", why: "Release (ADR-013)." },
  { path: "/api/flows", layer: "relay", method: "POST", action: "approve", access: "fresh", why: "Release (ADR-013)." },
  { path: "/api/flows", layer: "relay", method: "POST", action: "reject", access: "fresh", why: "Release (ADR-013)." },
  { path: "/api/runs", layer: "relay", method: "GET", action: "list", access: "owner" },
  { path: "/api/runs", layer: "relay", method: "GET", action: "read", access: "owner" },
  { path: "/api/runs", layer: "relay", method: "POST", action: "start", access: "owner" },

  // «Рынок» (wave MS1, 03-market.md «Маршруты»): the uploads, a batch and a line; the import of a file needs a fresh code.
  { path: "/api/market", layer: "market", method: "GET", access: "owner" },
  { path: "/api/market", layer: "market", method: "POST", access: "fresh", file: "import" },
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

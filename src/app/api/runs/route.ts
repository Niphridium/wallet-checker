import { z } from "zod";
import { ownerActionRoute, ownerRoute, parseJsonText, privateJson } from "@/lib/api/owner-route";
import { namedEntryIds, type RunView } from "@/programs/relay/flows/model";
import { namedEntries, runList, runRead } from "@/programs/relay/flows/store";
import { startRun } from "@/programs/relay/runs/run-live";
import { readSegment } from "@/programs/relay/runs/segment";

/**
 * Runs of the owner's schemes (02-decisions.md «Маршруты»). GET: a page of runs (of one scheme with `flow`, older than
 * `before`), or one run (`id`) with every check of its sums. POST `start`: «Запустить политику» on a saved report; the
 * browser's key makes a second press return the first run.
 */
const id = z.uuid();
const list = z.object({ flow: id.optional(), before: z.iso.datetime({ offset: true }).optional() });
const command = z.object({ action: z.literal("start"), flow: id, report: id, key: id });
type Command = z.infer<typeof command>;

function parse(text: string): Command | Response {
  const parsed = command.safeParse(parseJsonText(text, 1024));
  return parsed.success ? parsed.data : privateJson({ error: "invalid_run" }, 400);
}

const REFUSALS = {
  not_live: 409, report_missing: 404, flow_daily_limit: 429, evidence_mismatch: 409, unavailable: 503,
} as const;

export async function GET(request: Request) {
  const search = new URL(request.url).searchParams;
  const action = search.has("id") ? "read" : "list";
  return ownerRoute(request, { path: "/api/runs", action }, async owner => {
    if (action === "list") {
      const input = list.safeParse({ flow: search.get("flow") ?? undefined, before: search.get("before") ?? undefined });
      if (!input.success) return privateJson({ error: "invalid_run" }, 400);
      return privateJson({ runs: await runList(owner, input.data.flow ?? null, input.data.before ?? null) });
    }
    const run = id.safeParse(search.get("id"));
    if (!run.success) return privateJson({ error: "invalid_run" }, 400);
    const read = await runRead(owner, run.data, true);
    if (!read) return privateJson({ error: "not_found" }, 404);
    const segments = read.segments.map(({ body, ...segment }) => ({ ...segment, body: readSegment(body) }));
    // Which entry matched and when it was added: read now for this page, never kept in the run (C-33, C-41).
    const ids = [...new Set(segments.flatMap(segment => segment.body ? namedEntryIds(segment.body) : []))];
    const view: RunView = { run: read.run, sha256: read.sha256, intact: read.intact, journal: read.journal, flow: read.flow, segments,
      entries: await namedEntries(owner, ids) };
    return privateJson({ run: view });
  });
}

export async function POST(request: Request) {
  return ownerActionRoute(request, "/api/runs", 1024, parse, async (owner, input) => {
    const started = await startRun(owner, input.flow, input.report, `manual:${input.key}`);
    if (typeof started === "string") return privateJson({ error: started }, REFUSALS[started]);
    return privateJson(started);
  });
}

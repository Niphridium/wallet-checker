import { createHash } from "node:crypto";
import { z } from "zod";
import { ownerActionRoute, ownerRoute, parseJsonText, privateJson } from "@/lib/api/owner-route";
import { APPROVAL_LABEL, reasonHasControl } from "@/core/codes";
import { DRAFT_BYTES, importedDraft, listNames, SAVE_BODY_BYTES, type Gates } from "@/programs/relay/flows/model";
import { flowArchive, flowCreate, flowDecide, flowList, flowLogExport, flowRead, flowRequest, flowSave, flowTakeOffline,
  flowVersion, type Version } from "@/programs/relay/flows/store";
import { checkRelease } from "@/programs/relay/flows/validate";
import { dryRun } from "@/programs/relay/runs/dry-run";

/**
 * The owner's schemes (02-decisions.md «Маршруты»). GET: the list, one scheme (`id`, and `n` for the text of a version),
 * and the file of a version (`export=flow`, fresh code). POST: the draft (`create`, `save`), a dry run (`test`), and the
 * release (`request`, `approve`, `reject`, fresh code), `take_offline` and `archive`. Every change is one SQL function
 * that writes its journal row itself; no action removes a row.
 */
const id = z.uuid();
const n = z.int().min(1).max(200);
const name = z.string().trim().min(1).max(120).refine(value => !/[\u0000-\u001f\u007f]/.test(value), "a name without control characters");
// A comment of a rejection or a reason of taking a version offline: as flow_reason_fits, no control character but the
// line feed (C1 security review, F8).
const note = z.string().trim().min(1).max(2000).refine(value => !reasonHasControl(value), "no control characters");
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), file: z.string().min(1) }),
  z.object({ action: z.literal("save"), id, rev: z.int().min(1), name, draft: z.string() }),
  z.object({ action: z.literal("test"), draft: z.string().min(1), report: id }),
  z.object({ action: z.literal("archive"), id }),
  z.object({ action: z.literal("take_offline"), id, reason: note }),
  z.object({ action: z.literal("request"), id, rev: z.int().min(1) }),
  z.object({ action: z.literal("approve"), id, n }),
  z.object({ action: z.literal("reject"), id, n, note }),
]);
type Command = z.infer<typeof command>;
const query = z.object({ id: id.optional(), n: z.string().regex(/^[1-9][0-9]{0,2}$/).transform(Number).pipe(n).optional(),
  lang: z.enum(["ru", "en"]).catch("ru") });

function parse(text: string): Command | Response {
  const parsed = command.safeParse(parseJsonText(text, SAVE_BODY_BYTES));
  return parsed.success ? parsed.data : privateJson({ error: "invalid_flow" }, 400);
}

const tooLarge = (draft: string) => Buffer.byteLength(draft) > DRAFT_BYTES;
const refused = (error: string, status = 409, extra: Record<string, unknown> = {}) => privateJson({ error, ...extra }, status);

export async function GET(request: Request) {
  const search = new URL(request.url).searchParams;
  const action = search.get("export") === "flow" ? "export" : search.has("id") ? "read" : "list";
  return ownerRoute(request, { path: "/api/flows", action }, async owner => {
    const input = query.safeParse({ id: search.get("id") ?? undefined, n: search.get("n") ?? undefined, lang: search.get("lang") });
    if (!input.success) return privateJson({ error: "invalid_flow" }, 400);
    const { id: flow, n: number, lang } = input.data;
    if (action === "list") return privateJson({ flows: await flowList(owner) });
    if (!flow) return privateJson({ error: "invalid_flow" }, 400);
    if (action === "read") {
      if (number) {
        const version = await flowVersion(owner, flow, number);
        return version ? privateJson({ version }) : privateJson({ error: "not_found" }, 404);
      }
      const record = await flowRead(owner, flow);
      return record ? privateJson({ flow: record }) : privateJson({ error: "not_found" }, 404);
    }
    // The file of one version (the live one without `n`), built first; its journal row comes after the build and holds
    // the file's sum, and a text that no longer gives its sum is not given out (C-23, as log_case_export).
    const version = await flowVersion(owner, flow, number ?? null);
    if (!version) return privateJson({ error: "not_found" }, 404);
    const file = version.intact && version.body !== null ? flowFile(version, version.body, lang) : null;
    const logged = await flowLogExport(owner, flow, version.n,
      file === null ? null : { fileSha256: createHash("sha256").update(file).digest("hex") });
    if (logged.state === "not_found") return privateJson({ error: "not_found" }, 404);
    if (logged.state !== "ok" || file === null) return privateJson({ error: "evidence_mismatch" }, 409);
    return new Response(file, { headers: { "Cache-Control": "private, no-store", "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="flow-${flow.slice(0, 8)}-v${version.n}.json"` } });
  });
}

/** The wrapper {flow, release}: the text of the version exactly as stored, so its sum can be checked, and its release. */
function flowFile(version: Version, body: string, lang: "ru" | "en") {
  const release = {
    name: version.name, n: version.n, sha256: version.sha256, state: version.state, approval: version.approval,
    approvalLabel: version.approval === "self" ? APPROVAL_LABEL[lang] : null, decidedAt: version.decidedAt,
    exportedAt: new Date().toISOString(),
    note: lang === "ru" ? "sha256 — сумма текста поля flow ровно в том виде, как он стоит в этом файле."
      : "sha256 is the sum of the text of the field flow exactly as it stands in this file.",
  };
  return `{"flow":${body},\n"release":${JSON.stringify(release, null, 2)}}\n`;
}

export async function POST(request: Request) {
  return ownerActionRoute(request, "/api/flows", SAVE_BODY_BYTES, parse, async (owner, input) => {
    switch (input.action) {
      case "create": {
        const file = importedDraft(input.file);
        if (!file) return refused("invalid_flow", 400);
        if (tooLarge(file.draft)) return refused("flow_too_large", 413);
        const created = await flowCreate(owner, file.name, file.draft);
        if (created.state === "saved") return privateJson({ id: created.id, rev: created.rev });
        return refused(created.state === "limit" ? "flow_limit" : "name_taken");
      }
      case "save": {
        if (tooLarge(input.draft)) return refused("flow_too_large", 413);
        const saved = await flowSave(owner, input.id, input.rev, input.name, input.draft);
        if (saved.state === "saved") return privateJson({ rev: saved.rev });
        if (saved.state === "conflict") return refused("conflict", 409, { rev: saved.rev });
        return saved.state === "not_found" ? refused("not_found", 404) : refused(saved.state);
      }
      case "test": {
        if (tooLarge(input.draft)) return refused("flow_too_large", 413);
        const result = await dryRun(owner, input.draft, input.report);
        if (result === "report_missing") return refused("report_missing", 404);
        if (result === "owner_daily_limit") return refused("owner_daily_limit", 429);
        if (result === "unavailable") return refused("unavailable", 503);
        return privateJson(result);
      }
      case "archive": {
        const archived = await flowArchive(owner, input.id);
        if (archived.state === "archived") return privateJson({ versions: archived.versions });
        return archived.state === "not_found" ? refused("not_found", 404) : refused(archived.state);
      }
      case "take_offline": {
        const retired = await flowTakeOffline(owner, input.id, input.reason);
        if (retired.state === "retired") return privateJson({ n: retired.n });
        return retired.state === "not_found" ? refused("not_found", 404) : refused("not_live");
      }
      case "request": {
        // The checks run on the stored draft of exactly this edit, so the frozen text is the checked one.
        const record = await flowRead(owner, input.id);
        if (!record) return refused("not_found", 404);
        if (record.archived) return refused("archived");
        if (record.rev !== input.rev) return refused("conflict", 409, { rev: record.rev });
        const checked = await checkRelease(record.draft);
        if (!checked.ok || !checked.doc) {
          return refused("release_checks", 409, { problems: checked.problems,
            tests: checked.tests.map(test => ({ name: test.name, ok: test.ok, mismatches: test.mismatches })) });
        }
        const gates: Gates = { checkedAt: new Date().toISOString(), problems: 0, tests: checked.tests.map(test => test.name) };
        const requested = await flowRequest(owner, input.id, input.rev, gates, listNames(checked.doc));
        if (requested.state === "requested") return privateJson({ n: requested.n, sha256: requested.sha256 });
        if (requested.state === "list_missing") return refused("list_missing", 409, { names: requested.names });
        if (requested.state === "conflict") return refused("conflict", 409, { rev: requested.rev });
        if (requested.state === "limit") return refused("version_limit");
        return requested.state === "not_found" ? refused("not_found", 404) : refused(requested.state);
      }
      case "approve":
      case "reject": {
        const decided = await flowDecide(owner, input.id, input.n, input.action, input.action === "reject" ? input.note : null);
        if (decided.state === "live") return privateJson({ n: decided.n, approval: decided.approval, replaced: decided.replaced ?? null });
        if (decided.state === "rejected") return privateJson({ n: decided.n });
        if (decided.state === "not_requested") return refused("not_requested", 409, { current: decided.current });
        return decided.state === "not_found" ? refused("not_found", 404) : refused("list_missing");
      }
    }
  });
}

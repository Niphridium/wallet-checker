import { z } from "zod";
import { ownerRoute, privateJson, readJsonBody } from "@/lib/api/owner-route";
import { caseTooLarge, commitCase, readCase } from "@/lib/cases/server";
import { CONCLUSION_CITATION_LIMIT, CONCLUSION_LIMIT } from "@/lib/cases/conclusion";
import { caseEvidenceItems } from "@/lib/cases/evidence";

const input = z.object({
  id: z.uuid(), baseVersion: z.number().int().min(1).max(2_147_483_646),
  text: z.string().trim().min(1).max(CONCLUSION_LIMIT),
  references: z.array(z.string().regex(/^E[1-9][0-9]{0,2}$/)).min(1).max(CONCLUSION_CITATION_LIMIT)
    .refine(values => new Set(values).size === values.length),
}).strict();

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return ownerRoute(request, "/api/cases/[id]/conclusion", async owner => {
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) return privateJson({ error: "not_found" }, 404);
    const parsed = input.safeParse(await readJsonBody(request));
    if (!parsed.success) return privateJson({ error: "invalid_conclusion" }, 400);
    const { id: operation, baseVersion, text, references } = parsed.data;
    const selected = new Set(references);
    const version = baseVersion + 1;
    const view = await readCase(owner, id, undefined, false);
    if (!view) return privateJson({ error: "not_found" }, 404);

    async function replay(latest: number) {
      const saved = await readCase(owner, id, version);
      const conclusion = saved?.document.conclusion;
      if (saved && conclusion?.id === operation && conclusion.evidenceVersion === baseVersion && conclusion.savedInVersion === version
          && conclusion.text === text && conclusion.citations.length === selected.size
          && conclusion.citations.every(item => selected.has(item.reference))) return privateJson(saved);
      return privateJson({ error: "conflict", version: latest }, 409);
    }
    if (view.version !== baseVersion) return replay(view.version);

    const citations = caseEvidenceItems(view.document).filter(item => selected.has(item.reference));
    if (citations.length !== selected.size) return privateJson({ error: "invalid_conclusion" }, 400);
    const document = { ...view.document, conclusion: {
      id: operation, text, citations, evidenceVersion: baseVersion, savedInVersion: version, savedAt: new Date().toISOString(),
    } };
    if (caseTooLarge(document)) return privateJson({ error: "case_size" }, 409);
    const result = await commitCase(owner, id, baseVersion, document);
    if (result < 0) return replay(-result);
    if (!result) return privateJson({ error: "not_found" }, 404);
    const saved = await readCase(owner, id, result);
    return saved ? privateJson(saved) : privateJson({ error: "unavailable" }, 503);
  });
}

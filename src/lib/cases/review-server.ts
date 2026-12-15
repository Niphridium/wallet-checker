import "server-only";
import { storageClient } from "@/lib/storage/server";
import { buildGraph } from "@/lib/risk/graph";
import { caseEvidenceTransfers, type CaseEvidenceItem } from "./evidence";
import { readCase } from "./server";
import { pathAsset } from "./paths";
import type { AssignedReview, ReviewEvidence, ReviewPacket, ReviewRevision } from "./review";

export const reviewFields = "id,case_version,status,decision_note,created_at,decided_at,revoked_at";
export const revisionFields = "prior_review_id,revision_note";
export const caseReviewsTable = "wallet_case_reviews";
export type ReviewRow = AssignedReview & { case_id: string; owner_id: string; reviewer_id: string | null };

export async function readReview(id: string): Promise<ReviewRow | null> {
  const { data, error } = await storageClient().from(caseReviewsTable)
    .select(`${reviewFields},${revisionFields},case_id,owner_id,reviewer_id,reviewer_email`).eq("id", id).maybeSingle();
  if (error) throw error;
  return data;
}

export function reviewCanRead(row: ReviewRow, actor: string, verifiedEmail: string | null) {
  if (row.owner_id === actor) return true;
  if (row.revoked_at) return false;
  return row.decided_at || row.prior_review_id ? row.reviewer_id === actor : row.reviewer_email === verifiedEmail;
}

export async function readReviewRevision(
  row: ReviewRow, actor: string, verifiedEmail: string | null, evidence: ReviewEvidence[],
): Promise<ReviewRevision | undefined> {
  if (!row.prior_review_id || !row.revision_note) return;
  const revision: ReviewRevision = { note: row.revision_note };
  const previous = await readReview(row.prior_review_id);
  if (!previous || previous.case_id !== row.case_id || !reviewCanRead(previous, actor, verifiedEmail)) return revision;
  const snapshot = await readCase(previous.owner_id, previous.case_id, previous.case_version, false);
  const conclusion = snapshot?.document.conclusion;
  if (!conclusion) return revision;
  const key = (item: CaseEvidenceItem) => `${item.type}:${item.id}`;
  const currentKeys = new Set(evidence.map(key));
  const previousKeys = new Set(conclusion.citations.map(key));
  return { ...revision, previous: {
    id: previous.id, version: previous.case_version, conclusion: conclusion.text, decisionNote: previous.decision_note,
    addedReferences: evidence.filter(item => !previousKeys.has(key(item))).map(item => item.reference),
    removed: conclusion.citations.filter(item => !currentKeys.has(key(item))).map(({ reference, chain }) => ({ reference, chain })),
  } };
}

export async function readReviewPacket(row: ReviewRow): Promise<ReviewPacket | null> {
  const pinned = await readCase(row.owner_id, row.case_id, row.case_version, false);
  const conclusion = pinned?.document.conclusion;
  if (!pinned || !conclusion) return null;
  const source = await readCase(row.owner_id, row.case_id, conclusion.evidenceVersion, false);
  if (!source) return null;
  const evidence: ReviewEvidence[] = conclusion.citations.map(item => {
    const { document } = source;
    const snapshot = item.type === "attached_check" ? document.snapshots.find(value => value.id === item.id) : undefined;
    const report = item.type === "deep_check" ? document.deepChecks?.find(value => value.id === item.id) : undefined;
    const path = item.type === "path_saved" ? document.paths?.find(value => value.id === item.id) : undefined;
    const transfers = snapshot ? caseEvidenceTransfers(snapshot.graph) : report ? caseEvidenceTransfers(buildGraph(report, document.addresses))
      : (path?.hops.map((hop, index) => ({
        edgeId: String(index), txId: hop.txId, amount: hop.amount, amountUnits: hop.amountUnits, timestamp: hop.timestamp,
        from: hop.from, to: hop.to, asset: path.criteria?.asset ?? pathAsset(path.chain),
      })) ?? []);
    return { ...item, transferCount: transfers.length, transfers: transfers.slice(0, 20), ...(report && {
      risk: { score: report.verdict === "insufficient" ? null : report.score, complete: report.complete, flags: report.flags },
    }) };
  });
  const sharedNodes = new Set<string>();
  for (const item of evidence) {
    for (const address of [item.address, item.destination]) if (address) sharedNodes.add("a:" + address);
    for (const tx of item.transfers) {
      sharedNodes.add("a:" + tx.from);
      sharedNodes.add("a:" + tx.to);
    }
  }
  const positions = Object.fromEntries(Object.entries(source.document.positions ?? {})
    .filter(([id]) => sharedNodes.has(id)).map(([id, { x, y }]) => [id, { x, y }]));
  const { id, case_version, status, decision_note, created_at, decided_at, revoked_at } = row;
  return { review: { id, case_version, status, decision_note, created_at, decided_at, revoked_at },
    title: pinned.document.title, conclusion: conclusion.text, evidenceVersion: conclusion.evidenceVersion, evidence, positions };
}

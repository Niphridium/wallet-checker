import { z } from "@/lib/zod";
import { CASE_LIMITS, type CaseNodeColors, type CaseNodeGroup } from "@/lib/cases/model";
import { NODE_MARK_KEYS } from "@/lib/ui/palette";
import { untrustedText } from "@/shared/untrusted-text";

/*
 * Node groups and node colours of the case document (wave G1, CA-4). One schema for every way in: saving a version,
 * a browser draft and an imported graph file. A colour is one of six keys; a name passes through untrustedText.
 */
export const nodeId = z.string().regex(/^[ae]:[A-Za-z0-9_.:-]{1,254}$/);
export const nodeMark = z.enum(NODE_MARK_KEYS);
const groupName = z.string().max(CASE_LIMITS.groupName)
  .transform(name => untrustedText(name, CASE_LIMITS.groupName)).pipe(z.string().min(1));

export const caseNodeGroups = z.array(z.object({
  id: z.uuid(),
  name: groupName,
  color: nodeMark,
  members: z.array(nodeId).min(1).max(CASE_LIMITS.groupMembers),
  collapsed: z.literal(true).optional(),
})).max(CASE_LIMITS.groups).superRefine((groups, context) => {
  const ids = new Set<string>();
  const nodes = new Set<string>();
  for (const group of groups) {
    if (ids.has(group.id)) context.addIssue({ code: "custom", message: "group_id" });
    ids.add(group.id);
    for (const member of group.members) {
      if (nodes.has(member)) context.addIssue({ code: "custom", message: "group_member" });
      nodes.add(member);
    }
  }
  if (nodes.size > CASE_LIMITS.groupMembers) context.addIssue({ code: "custom", message: "group_members" });
});

export const caseNodeColors = z.record(nodeId, nodeMark)
  .refine(colors => Object.keys(colors).length <= CASE_LIMITS.nodeColors);

/** Members and colours keep only nodes of the document's graph; a group without nodes and an empty map go. */
export function marksOnGraph(groups: readonly CaseNodeGroup[] | undefined, colors: CaseNodeColors | undefined, included: ReadonlySet<string>) {
  const kept = groups?.flatMap(group => {
    const members = group.members.filter(member => included.has(member));
    return members.length ? [{ ...group, members }] : [];
  });
  const entries = Object.entries(colors ?? {}).filter(([id]) => included.has(id));
  return { groups: kept?.length ? kept : undefined, nodeColors: entries.length ? Object.fromEntries(entries) as CaseNodeColors : undefined };
}

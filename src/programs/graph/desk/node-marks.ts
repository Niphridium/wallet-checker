import { CASE_LIMITS, type CaseNodeColors, type CaseNodeGroup } from "@/lib/cases/model";
import type { Point } from "@/lib/risk/graph-columns";
import { NODE_MARK_KEYS, NODE_MARK_NAMES, type NodeMark } from "@/lib/ui/palette";
import { untrustedText } from "@/shared/untrusted-text";

/*
 * Node groups and node colours on the investigation desk (wave G1). Edits return a new value for one step of the graph
 * history, or a refusal; the canvas reads groups as boxes around their nodes, or as one node when a group is closed.
 */
export type NodeMarks = { groups: CaseNodeGroup[]; nodeColors: CaseNodeColors };
export type MarkRefusal = "group_limit" | "group_name" | "color" | "no_nodes" | "color_limit" | "no_group";
type Result = { marks: NodeMarks } | { error: MarkRefusal };

export const isNodeMark = (value: unknown): value is NodeMark => typeof value === "string" && (NODE_MARK_KEYS as readonly string[]).includes(value);
export const groupNodeId = (id: string) => "group:" + id;
export const markName = (key: NodeMark, lang: "ru" | "en") => NODE_MARK_NAMES[key][lang];

/** A new group takes its nodes out of the groups that held them; groups left empty go. */
export function addGroup(marks: NodeMarks, input: { id: string; name: string; color: string; members: readonly string[] }): Result {
  const name = untrustedText(input.name, CASE_LIMITS.groupName);
  if (!name) return { error: "group_name" };
  if (!isNodeMark(input.color)) return { error: "color" };
  const members = [...new Set(input.members)];
  if (!members.length) return { error: "no_nodes" };
  const groups = [...without(marks.groups, new Set(members)), { id: input.id, name, color: input.color, members }];
  if (groups.length > CASE_LIMITS.groups || groups.reduce((sum, group) => sum + group.members.length, 0) > CASE_LIMITS.groupMembers) {
    return { error: "group_limit" };
  }
  return { marks: { ...marks, groups } };
}

/** Takes nodes out of the groups that hold them; groups left empty go. */
function without(groups: readonly CaseNodeGroup[], ids: ReadonlySet<string>, keep?: string) {
  return groups.flatMap(group => {
    if (group.id === keep) return [group];
    const rest = group.members.filter(id => !ids.has(id));
    return !rest.length ? [] : [rest.length === group.members.length ? group : { ...group, members: rest }];
  });
}

/** Moves nodes into an existing group. */
export function joinGroup(marks: NodeMarks, id: string, ids: readonly string[]): Result {
  const target = marks.groups.find(group => group.id === id);
  if (!target) return { error: "no_group" };
  const moving = [...new Set(ids)].filter(member => !target.members.includes(member));
  if (!ids.length) return { error: "no_nodes" };
  const groups = without(marks.groups, new Set(moving), id).map(group => group.id === id ? { ...group, members: [...group.members, ...moving] } : group);
  if (groups.reduce((sum, group) => sum + group.members.length, 0) > CASE_LIMITS.groupMembers) return { error: "group_limit" };
  return { marks: { ...marks, groups } };
}

export const leaveGroup = (marks: NodeMarks, ids: readonly string[]): NodeMarks => ({ ...marks, groups: without(marks.groups, new Set(ids)) });

export function renameGroup(marks: NodeMarks, id: string, input: string): Result {
  if (!marks.groups.some(group => group.id === id)) return { error: "no_group" };
  const name = untrustedText(input, CASE_LIMITS.groupName);
  if (!name) return { error: "group_name" };
  return { marks: { ...marks, groups: marks.groups.map(group => group.id === id ? { ...group, name } : group) } };
}

export const removeGroup = (marks: NodeMarks, id: string): NodeMarks => ({ ...marks, groups: marks.groups.filter(group => group.id !== id) });

export function setGroupCollapsed(marks: NodeMarks, id: string, collapsed: boolean): NodeMarks {
  return { ...marks, groups: marks.groups.map(group => {
    if (group.id !== id) return group;
    // An open group has no `collapsed` field at all, as in the saved schema.
    const { id: key, name, color, members } = group;
    return collapsed ? { id: key, name, color, members, collapsed: true } : { id: key, name, color, members };
  }) };
}

export function setGroupColor(marks: NodeMarks, id: string, color: string): NodeMarks {
  if (!isNodeMark(color)) return marks;
  return { ...marks, groups: marks.groups.map(group => group.id === id ? { ...group, color } : group) };
}

/** Colours nodes, or takes the colour away when `color` is undefined. */
export function colorNodes(marks: NodeMarks, ids: readonly string[], color: string | undefined): Result {
  if (color !== undefined && !isNodeMark(color)) return { error: "color" };
  const nodeColors = { ...marks.nodeColors };
  for (const id of ids) {
    if (color) nodeColors[id] = color;
    else delete nodeColors[id];
  }
  if (Object.keys(nodeColors).length > CASE_LIMITS.nodeColors) return { error: "color_limit" };
  return { marks: { ...marks, nodeColors } };
}

/** Colours stay keys here: the canvas draws them in its own theme, an export in the light one. */
export type MarkCanvas = {
  /** Open groups: a box around their nodes (a compound node of the canvas). */
  parents: { id: string; group: string; label: string; mark: NodeMark }[];
  parentOf: Map<string, string>;
  /** Closed groups: one node in the middle of their nodes; the nodes themselves are not drawn. */
  collapsed: { id: string; group: string; label: string; mark: NodeMark; members: string[]; position: Point }[];
  closedBy: Map<string, string>;
  hidden: Set<string>;
  /** Node colours: a ring around the node. */
  rings: Map<string, NodeMark>;
};

export function markCanvas(marks: Partial<NodeMarks> | undefined, onCanvas: ReadonlySet<string>, position: (id: string) => Point | undefined, lang: "ru" | "en"): MarkCanvas {
  const canvas: MarkCanvas = { parents: [], parentOf: new Map(), collapsed: [], closedBy: new Map(), hidden: new Set(), rings: new Map() };
  for (const group of marks?.groups ?? []) {
    const members = group.members.filter(id => onCanvas.has(id) && !canvas.hidden.has(id) && !canvas.parentOf.has(id));
    if (!members.length || !isNodeMark(group.color)) continue;
    const id = groupNodeId(group.id);
    const name = untrustedText(group.name, CASE_LIMITS.groupName) || (lang === "ru" ? "Группа" : "Group");
    const mark = group.color;
    if (group.collapsed) {
      const points = members.flatMap(member => position(member) ?? []);
      const center = points.length ? { x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
        y: points.reduce((sum, point) => sum + point.y, 0) / points.length } : { x: 0, y: 0 };
      canvas.collapsed.push({ id, group: group.id, label: name + " · " + members.length, mark, members, position: center });
      for (const member of members) {
        canvas.hidden.add(member);
        canvas.closedBy.set(member, id);
      }
    } else {
      canvas.parents.push({ id, group: group.id, label: name, mark });
      for (const member of members) canvas.parentOf.set(member, id);
    }
  }
  for (const [id, key] of Object.entries(marks?.nodeColors ?? {})) {
    if (onCanvas.has(id) && !canvas.hidden.has(id) && isNodeMark(key)) canvas.rings.set(id, key);
  }
  return canvas;
}

/** An edge to a node of a closed group goes to the group's node; an edge inside a closed group is not drawn. */
export function rewire(edge: { source: string; target: string }, canvas: Pick<MarkCanvas, "closedBy">) {
  const source = canvas.closedBy.get(edge.source) ?? edge.source;
  const target = canvas.closedBy.get(edge.target) ?? edge.target;
  if (source === target && source !== edge.source) return undefined;
  return { source, target };
}

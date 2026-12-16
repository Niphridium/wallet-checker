import type { GraphDraftDocument } from "./graph-route-input";
import { matchesGraphRoute } from "./graph-route";
import { buildCaseGraph, CASE_LIMITS, type CaseAddress, type CaseDocument, type CaseNodeColors, type CaseNodeGroup, type CaseNodeView, type CaseSnapshot } from "./model";
import { CASE_ANNOTATION_LIMIT, type CaseAnnotation } from "./annotations";
import { sameRiskParameters } from "./risk-preview";
import { colorsOnGraph, MAX_COLORED_CONNECTIONS } from "./connection-colors";
import { caseGraphViewsEqual } from "./graph-view";
import { chainLabel } from "@/lib/chains/chain";
import { sameGraphReport } from "@/core/cases/graph-report";

type Choice = "local" | "saved";
export type CaseMergeChoices = Partial<Record<string, Choice>>;
type Field = "title" | "notes" | "address" | "order" | "position" | "label" | "note" | "pinned" | "hidden" | "missingNode"
  | "missingConnection" | "connectionColor" | "group" | "nodeColor" | "annotation" | "annotationText" | "annotationPosition" | "graphView" | "riskProfile" | "graphReport";
type Value = string | boolean | undefined;
export type CaseMergeConflict = { id: string; field: Field; subject?: string; local: Value; saved: Value };

type AddressWithSnapshot = { entry: CaseAddress; snapshot?: CaseSnapshot };

function addressEntries(document: CaseDocument) {
  const snapshots = new Map(document.snapshots.map(snapshot => [snapshot.address, snapshot]));
  return new Map(document.addresses.map(entry => [entry.address, { entry, snapshot: snapshots.get(entry.address) }]));
}

const sameAddress = (a?: AddressWithSnapshot, b?: AddressWithSnapshot) =>
  a?.entry.address === b?.entry.address && a?.entry.chain === b?.entry.chain && a?.snapshot?.id === b?.snapshot?.id;
const samePoint = (a?: { x: number; y: number }, b?: { x: number; y: number }) => a?.x === b?.x && a?.y === b?.y;
const sameTransfer = (a?: CaseAnnotation["transfer"], b?: CaseAnnotation["transfer"]) =>
  a?.txId === b?.txId && a?.from === b?.from && a?.to === b?.to && a?.asset === b?.asset;
type AnnotationLink = Pick<CaseAnnotation, "transfer" | "hypothesis" | "usdQuote">;
const annotationLink = (note?: CaseAnnotation): AnnotationLink =>
  note?.transfer ? { transfer: note.transfer, ...(note.usdQuote && { usdQuote: note.usdQuote }) } : note?.hypothesis ? { hypothesis: note.hypothesis } : {};
const sameLink = (a: AnnotationLink, b: AnnotationLink) => sameTransfer(a.transfer, b.transfer) &&
  a.usdQuote?.source === b.usdQuote?.source && a.usdQuote?.units === b.usdQuote?.units && a.usdQuote?.rate === b.usdQuote?.rate &&
  a.usdQuote?.asOf === b.usdQuote?.asOf && a.usdQuote?.transferAt === b.usdQuote?.transferAt &&
  a.hypothesis?.from === b.hypothesis?.from && a.hypothesis?.to === b.hypothesis?.to;
function describeLink(link: AnnotationLink) {
  const value = link.transfer ?? link.hypothesis;
  return value && [value.from + " → " + value.to, link.transfer?.txId, link.usdQuote?.rate, link.usdQuote?.asOf, link.usdQuote?.source].filter(Boolean).join(" · ");
}
const describePoint = (point?: { x: number; y: number }) => point && `X ${Math.round(point.x)} · Y ${Math.round(point.y)}`;
const sameGroup = (a?: CaseNodeGroup, b?: CaseNodeGroup) => a === b || Boolean(a && b && a.name === b.name && a.color === b.color
  && Boolean(a.collapsed) === Boolean(b.collapsed) && a.members.length === b.members.length && a.members.every((id, i) => id === b.members[i]));

function addressDescription(value?: AddressWithSnapshot) {
  return value && [chainLabel(value.entry.chain), value.snapshot?.checkedAt, value.snapshot?.id].filter(Boolean).join(" · ");
}

export function mergeCaseDraft(base: CaseDocument, local: GraphDraftDocument, saved: CaseDocument, choices: CaseMergeChoices) {
  const conflicts: CaseMergeConflict[] = [];
  let changed = false;
  const editedNodes = new Set<string>();
  function merge<T>(field: Field, before: T, mine: T, latest: T, describe: (value: T) => Value,
    subject?: string, equal: (a: T, b: T) => boolean = Object.is): T {
    if (equal(mine, before) || equal(mine, latest)) return latest;
    if (!equal(latest, before)) {
      const id = subject ? `${field}:${subject}` : field;
      conflicts.push({ id, field, subject, local: describe(mine), saved: describe(latest) });
      if (choices[id] !== "local") return latest;
    }
    if (subject && ["position", "label", "note", "pinned", "hidden"].includes(field)) editedNodes.add(subject);
    else changed = true;
    return mine;
  }
  const identity = (value: Value) => value;
  const title = merge("title", base.title, local.title, saved.title, identity);
  const notes = merge("notes", base.notes, local.notes, saved.notes, identity);
  const riskProfile = merge("riskProfile", base.riskProfile, local.riskProfile, saved.riskProfile,
    value => value && JSON.stringify(value.parameters), undefined,
    (a, b) => a === b || Boolean(a && b && a.version === b.version && sameRiskParameters(a.parameters, b.parameters)));
  const graphView = merge("graphView", base.graphView, local.graphView, saved.graphView,
    view => JSON.stringify(view ?? null), undefined, caseGraphViewsEqual);
  const graphReport = merge("graphReport", base.graphReport, local.graphReport, saved.graphReport,
    report => report && JSON.stringify(report), undefined, sameGraphReport);
  const beforeAddresses = addressEntries(base);
  const localAddresses = addressEntries(local);
  const savedAddresses = addressEntries(saved);
  const addresses: CaseAddress[] = [];
  const snapshots: CaseSnapshot[] = [];
  for (const address of new Set([...savedAddresses.keys(), ...localAddresses.keys(), ...beforeAddresses.keys()])) {
    const value = merge("address", beforeAddresses.get(address), localAddresses.get(address), savedAddresses.get(address),
      addressDescription, address, sameAddress);
    if (value) addresses.push(value.entry);
    if (value?.snapshot) snapshots.push(value.snapshot);
  }
  const common = new Set([...beforeAddresses.keys()].filter(address => savedAddresses.has(address) && localAddresses.has(address)));
  const onlyCommon = (entries: CaseAddress[]) => entries.map(entry => entry.address).filter(address => common.has(address));
  const order = merge("order", onlyCommon(base.addresses), onlyCommon(local.addresses), onlyCommon(saved.addresses),
    values => values.join("\n"), undefined, (a, b) => a.every((address, index) => address === b[index]));
  const ordered = order.map(address => savedAddresses.get(address)!.entry);
  const arranged = addresses.map(entry => common.has(entry.address) ? ordered.shift()! : entry);

  const positions = new Map<string, CaseDocument["positions"][string]>();
  for (const node of new Set([...Object.keys(saved.positions), ...Object.keys(local.positions), ...Object.keys(base.positions)])) {
    const value = merge("position", base.positions[node], local.positions[node], saved.positions[node],
      describePoint, node, samePoint);
    if (value) positions.set(node, value);
  }

  const byId = (document: CaseDocument) => new Map(document.annotations?.map(item => [item.id, item]));
  const oldNotes = byId(base);
  const localNotes = byId(local);
  const savedNotes = byId(saved);
  const annotations: CaseAnnotation[] = [];
  for (const id of new Set([...savedNotes.keys(), ...localNotes.keys(), ...oldNotes.keys()])) {
    const before = oldNotes.get(id);
    const mine = localNotes.get(id);
    const latest = savedNotes.get(id);
    if (before && mine && latest) {
      const text = merge("annotationText", before.text, mine.text, latest.text, identity, id);
      const { x, y } = merge("annotationPosition", before, mine, latest, describePoint, id, samePoint);
      const link = merge("annotation", annotationLink(before), annotationLink(mine), annotationLink(latest),
        describeLink, id, sameLink);
      annotations.push({ id, text, x, y, ...link });
    } else {
      const value = merge("annotation", before, mine, latest, item => item && `${item.text}\n${describePoint(item)}`, id,
        (a, b) => a?.text === b?.text && samePoint(a, b) && sameLink(annotationLink(a), annotationLink(b)));
      if (value) annotations.push(value);
    }
  }

  const nodeViews = new Map<string, CaseNodeView>();
  for (const node of new Set([...Object.keys(saved.nodeViews ?? {}), ...Object.keys(local.nodeViews ?? {}), ...Object.keys(base.nodeViews ?? {})])) {
    const before: CaseNodeView = base.nodeViews?.[node] ?? {};
    const mine: CaseNodeView = local.nodeViews?.[node] ?? {};
    const latest: CaseNodeView = saved.nodeViews?.[node] ?? {};
    const label = merge("label", before.label?.trim() || undefined, mine.label?.trim() || undefined, latest.label?.trim() || undefined, identity, node);
    const note = merge("note", before.note?.trim() || undefined, mine.note?.trim() || undefined, latest.note?.trim() || undefined, identity, node);
    const pinned = merge("pinned", Boolean(before.pinned), Boolean(mine.pinned), Boolean(latest.pinned), identity, node);
    const hidden = merge("hidden", Boolean(before.hidden), Boolean(mine.hidden), Boolean(latest.hidden), identity, node);
    if (label || note || pinned || hidden) nodeViews.set(node, { label, note, pinned, hidden });
  }

  if (editedNodes.size) {
    const visible = new Set(buildCaseGraph({ ...saved, addresses: arranged, snapshots }).nodes.map(node => node.id));
    for (const node of editedNodes) {
      if (visible.has(node)) {
        changed = true;
      } else {
        conflicts.push({ id: `missingNode:${node}`, field: "missingNode", subject: node, local: undefined, saved: undefined });
        positions.delete(node);
        nodeViews.delete(node);
      }
    }
  }

  const colors: Record<string, string> = {};
  const keys = new Set([base, local, saved].flatMap(doc => Object.keys(doc.connectionColors ?? {})));
  for (const key of keys) {
    const value = merge("connectionColor", base.connectionColors?.[key], local.connectionColors?.[key],
      saved.connectionColors?.[key], identity, key);
    if (value) colors[key] = value;
  }
  // An explicit empty map removes any colors already present in the saved revision.
  const connectionColors = keys.size
    ? colorsOnGraph(colors, buildCaseGraph({ ...saved, addresses: arranged, snapshots }).edges) ?? {}
    : undefined;
  for (const key of Object.keys(colors)) {
    if (!connectionColors?.[key] && local.connectionColors?.[key] === colors[key] && local.connectionColors[key] !== base.connectionColors?.[key]) {
      conflicts.push({ id: `missingConnection:${key}`, field: "missingConnection", subject: key, local: colors[key], saved: undefined });
    }
  }
  // Groups merge whole, by id; a node changed on both sides stays in the first group that holds it.
  const groupsById = (document: CaseDocument) => new Map(document.groups?.map(group => [group.id, group]));
  const [baseGroups, localGroups, savedGroups] = [base, local, saved].map(groupsById);
  const grouped = new Set<string>();
  const groups = [...new Set([...savedGroups.keys(), ...localGroups.keys(), ...baseGroups.keys()])].flatMap(id => {
    const value = merge("group", baseGroups.get(id), localGroups.get(id), savedGroups.get(id), group => group && JSON.stringify(group), id, sameGroup);
    const members = value?.members.filter(member => !grouped.has(member)) ?? [];
    for (const member of members) grouped.add(member);
    return value && members.length ? [{ ...value, members }] : [];
  });
  const nodeColors: CaseNodeColors = {};
  const colored = new Set([base, local, saved].flatMap(doc => Object.keys(doc.nodeColors ?? {})));
  for (const node of colored) {
    const value = merge("nodeColor", base.nodeColors?.[node], local.nodeColors?.[node], saved.nodeColors?.[node], identity, node);
    if (value) nodeColors[node] = value;
  }
  const exceedsLimit = groups.length > CASE_LIMITS.groups || Object.keys(nodeColors).length > CASE_LIMITS.nodeColors
    || Object.keys(connectionColors ?? {}).length > MAX_COLORED_CONNECTIONS || addresses.length > CASE_LIMITS.addresses || snapshots.length > CASE_LIMITS.snapshots
    || positions.size > CASE_LIMITS.positions || nodeViews.size > CASE_LIMITS.nodeViews || annotations.length > CASE_ANNOTATION_LIMIT;
  const pendingRoutes = local.pendingRoutes?.filter(selection => !saved.paths?.some(path => matchesGraphRoute(path, selection)));
  const document: GraphDraftDocument = changed || pendingRoutes?.length ? { ...saved, ...(pendingRoutes?.length && { pendingRoutes }), title, notes, graphView, graphReport, connectionColors, riskProfile,
    addresses: arranged, snapshots,
    groups: groups.length || saved.groups ? groups : undefined, nodeColors: colored.size ? nodeColors : undefined,
    positions: Object.fromEntries(positions), nodeViews: Object.fromEntries(nodeViews),
    annotations: annotations.length || saved.annotations ? annotations : undefined } : saved;
  return { document, conflicts, exceedsLimit };
}

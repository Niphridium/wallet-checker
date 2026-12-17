"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { ChevronDown, ChevronUp, EyeOff, FileText, FolderPlus, Palette, Share2 } from "lucide-react";
import { RelationGraph, type GraphCanvasProps, type GraphDesk, type GraphDeskEdit, type GraphDeskExpansion, type GraphDeskInput,
  type GraphDeskReport } from "@/components/RelationGraph";
import { GraphMoreMenu, type GraphMenuItem } from "@/components/GraphMoreMenu";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select } from "@/components/ui/Field";
import { CASE_LIMITS, type CaseNodeGroup } from "@/lib/cases/model";
import { chainByFormat } from "@/lib/chains/address";
import { getDict, href, plural, type Lang } from "@/lib/i18n";
import { fundSourcePath } from "@/lib/reports/fund-source-location";
import { levelFromScore } from "@/lib/risk/scoring";
import type { GraphEdge, GraphNode } from "@/lib/risk/graph";
import { graphCounterpartyRows } from "@/lib/risk/graph-counterparties";
import { formatGraphUnits } from "@/lib/risk/graph-transfer-filter";
import { NODE_MARK_KEYS, NODE_MARKS, type NodeMark } from "@/lib/ui/palette";
import { nodeId } from "@/core/cases/desk-fields";
import { GRAPH_REPORT_LIMITS } from "@/core/cases/graph-report";
import { shortAddr } from "@/shared/short-addr";
import { GraphReportPanel } from "../report/GraphReportPanel";
import { bandedSteps } from "./bands";
import { EXPAND_LIMIT, expansionBatch, pickPeer } from "./expand-choice";
import { addGroup, colorNodes, joinGroup, leaveGroup, markCanvas, markName, removeGroup, renameGroup, rewire, setGroupCollapsed, setGroupColor,
  type MarkRefusal, type NodeMarks } from "./node-marks";
import { timeColumnLabel, timeColumns } from "./time-columns";

/*
 * The investigation desk on the case canvas (wave G1): node groups, node colours, «Расставить: по времени», several nodes
 * picked at once, and counterparties added with a choice. The case screen gets it from the workspace frame; the report graph
 * never receives it.
 */
/** The case canvas with the desk. The workspace frame (app layer) hands it to the case screen through GraphDeskCanvas. */
export function DeskCanvas({ deskInput, ...props }: GraphCanvasProps) {
  const desk = useGraphDesk({ lang: props.lang, ...deskInput });
  return <RelationGraph {...props} desk={desk} />;
}

function useGraphDesk({ lang, marks, order, edit, expansion, report }: GraphDeskInput & { lang: Lang }): GraphDesk {
  const layout = useCallback<GraphDesk["layout"]>(({ nodes, edges, rootId, origin, place }) => {
    // Each group gets its own band in either order, so a group box never covers a node outside the group.
    const band = new Map(marks.groups.flatMap((group, index) => group.members.map(member => [member, index + 1] as const)));
    const bandOf = (id: string) => band.get(id) ?? 0;
    const time = order === "time" ? timeColumns(nodes, edges, rootId, origin, bandOf) : undefined;
    const positions = time?.positions ?? bandedSteps(new Map(nodes.map(node => [node.id, place(node.id)])), bandOf, rootId);
    const canvas = markCanvas(marks, new Set(nodes.map(node => node.id)), id => place(id, positions?.get(id)), lang);
    return { ...canvas, rewire: edge => rewire(edge, canvas), positions,
      headers: time?.headers.map((header, index) => ({ id: "time:" + header.key, x: header.x, y: header.y, label: timeColumnLabel(time.columns[index], lang) })) };
  }, [marks, order, lang]);
  return useMemo(() => ({
    order, layout, arrange: edit?.arrange, groupCount: marks.groups.length,
    picked: (nodes, clear) => <PickedNodes lang={lang} marks={marks} nodes={nodes} edit={edit} clear={clear} report={report} />,
    groups: (selected, open) => <GroupList lang={lang} marks={marks} edit={edit} selected={selected} open={open} />,
    group: (id, label, close) => <GroupPanel key={id} lang={lang} marks={marks} id={id} label={label} edit={edit} close={close} />,
    node: node => <NodeMarksLine lang={lang} marks={marks} node={node} />,
    nodeMenu: (node, items) => <NodeMenu key={node.id} lang={lang} marks={marks} node={node} edit={edit} items={items} />,
    expand: (node, edges, nodes, label) => <ExpandPeers key={"expand:" + node.id} lang={lang} node={node} edges={edges} nodes={nodes} label={label}
      expansion={expansion} edit={edit} />,
    report: report?.open ? { panel: <GraphReportPanel lang={lang} report={report} />, close: () => report.toggle(false), nodes: report.value.nodes } : undefined,
  }), [order, layout, edit, marks, lang, expansion, report]);
}

function refusalText(error: MarkRefusal, ru: boolean) {
  return {
    group_limit: ru ? `Не больше ${CASE_LIMITS.groups} групп и ${CASE_LIMITS.groupMembers} узлов в группах.` : `At most ${CASE_LIMITS.groups} groups and ${CASE_LIMITS.groupMembers} grouped nodes.`,
    group_name: ru ? "Введите название группы." : "Enter a group name.",
    color: ru ? "Выберите цвет из списка." : "Choose a colour from the list.",
    no_nodes: ru ? "Выберите хотя бы один узел." : "Select at least one node.",
    color_limit: ru ? `Цвет можно задать не больше чем ${CASE_LIMITS.nodeColors} узлам.` : `At most ${CASE_LIMITS.nodeColors} nodes can have a colour.`,
    no_group: ru ? "Этой группы больше нет." : "This group no longer exists.",
  }[error];
}

function MarkOptions({ lang }: { lang: Lang }) {
  return NODE_MARK_KEYS.map(key => <option key={key} value={key}>{markName(key, lang)}</option>);
}

/** A new group, nodes added to a group, or a new name. Not a dangerous action: every change is one undo step. */
function GroupDialog({ lang, title, submitLabel, groups, name: initialName = "", withColor, onSubmit, onClose }: {
  lang: Lang; title: string; submitLabel: string; groups?: readonly CaseNodeGroup[]; name?: string; withColor?: boolean;
  onSubmit: (choice: { group?: string; name: string; color: NodeMark }) => MarkRefusal | undefined; onClose: () => void;
}) {
  const ru = lang === "ru";
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [target, setTarget] = useState("");
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState<NodeMark>(NODE_MARK_KEYS[0]);
  const [error, setError] = useState("");
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  function submit(event: FormEvent) {
    event.preventDefault();
    const refusal = onSubmit({ group: target || undefined, name, color });
    if (refusal) setError(refusalText(refusal, ru));
    else dialog.current?.close();
  }
  return <dialog ref={dialog} aria-labelledby={titleId} onClose={onClose}
    className="m-auto w-[min(28rem,calc(100%-2rem))] overscroll-contain rounded-md border border-rule bg-surface p-6 text-ink shadow-pop backdrop:bg-scrim/60">
    <form onSubmit={submit} className="space-y-4">
      <h2 id={titleId} className="type-h3">{title}</h2>
      {groups && groups.length > 0 && <Field label={ru ? "Куда добавить" : "Add to"}>
        <Select className="w-full" value={target} onChange={event => { setTarget(event.target.value); setError(""); }}>
          <option value="">{ru ? "Новая группа" : "New group"}</option>
          {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
        </Select>
      </Field>}
      {!target && <Field label={ru ? "Название группы" : "Group name"} hint={ru ? `До ${CASE_LIMITS.groupName} знаков` : `Up to ${CASE_LIMITS.groupName} characters`} required>
        <Input className="w-full" value={name} maxLength={CASE_LIMITS.groupName} autoComplete="off" autoFocus
          onChange={event => { setName(event.target.value); setError(""); }} />
      </Field>}
      {!target && withColor && <Field label={ru ? "Цвет группы" : "Group colour"}>
        <Select className="w-full" value={color} onChange={event => setColor(event.target.value as NodeMark)}><MarkOptions lang={lang} /></Select>
      </Field>}
      {error && <p role="alert" className="text-sm text-danger-text">{error}</p>}
      <div className="flex flex-wrap justify-end gap-3">
        <Button onClick={() => dialog.current?.close()}>{ru ? "Отмена" : "Cancel"}</Button>
        <Button type="submit" variant="primary">{submitLabel}</Button>
      </div>
    </form>
  </dialog>;
}

const levelDot = { high: "bg-danger", medium: "bg-warn", low: "bg-neutral" } as const;
/** «1 узел», «2 узла», «5 узлов». */
function nodeCount(count: number, lang: Lang) {
  return `${count} ${plural(count, lang === "ru" ? ["узел", "узла", "узлов"] : ["node", "nodes"], lang)}`;
}

/** «Выбрано N» (05-app.md, г): the picked nodes and four actions on all of them — group, colour, hide, report. */
function PickedNodes({ lang, marks, nodes, edit, clear, report }: {
  lang: Lang; marks: NodeMarks; nodes: { node: GraphNode; label: string; score?: number | null }[]; edit?: GraphDeskEdit; clear: () => void; report?: GraphDeskReport;
}) {
  const ru = lang === "ru";
  const [grouping, setGrouping] = useState(false);
  const [coloring, setColoring] = useState(false);
  const [message, setMessage] = useState("");
  const ids = nodes.map(({ node }) => node.id);
  const first = marks.nodeColors[ids[0]];
  const shared = ids.every(id => marks.nodeColors[id] === first) ? first : undefined;
  function toReport() {
    if (!report?.edit) return;
    // The report takes graph nodes only, at most 150; the assembly opens with them chosen.
    const chosen = [...new Set(ids)].filter(id => nodeId.safeParse(id).success);
    if (!chosen.length) { setMessage(ru ? "В отчёт идут адреса и лица графа." : "The report takes addresses and entities of the graph."); return; }
    report.edit({ ...report.value, nodes: chosen.slice(0, GRAPH_REPORT_LIMITS.nodes) });
    report.toggle(true);
    setMessage(chosen.length > GRAPH_REPORT_LIMITS.nodes
      ? (ru ? `В отчёт взяты первые ${GRAPH_REPORT_LIMITS.nodes} узлов из ${chosen.length}.` : `The report took the first ${GRAPH_REPORT_LIMITS.nodes} of ${chosen.length} nodes.`)
      : (ru ? `Узлов в отчёте: ${chosen.length}.` : `Nodes in the report: ${chosen.length}.`));
  }
  return <section aria-label={ru ? "Выбранные узлы" : "Selected nodes"} className="space-y-3 text-sm">
    <ul className="max-h-64 space-y-1.5 overflow-auto">
      {nodes.map(({ node, label, score }) => <li key={node.id} title={node.address}
        className="flex items-center gap-2.5 rounded-md border border-ink bg-surface px-3 py-2">
        <span aria-hidden className={`size-2.5 shrink-0 rounded-full ${score == null ? "border border-control" : levelDot[levelFromScore(score)]}`} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{label}</span>
          {node.address && <span translate="no" className="block truncate font-mono text-xs text-ink-soft">{shortAddr(node.address)}</span>}
        </span>
        {score != null && <span className="shrink-0 font-mono font-medium tabular-nums">{score}</span>}
      </li>)}
    </ul>
    {edit ? <div className="grid grid-cols-2 gap-2">
      <Button size="sm" aria-haspopup="dialog" icon={<FolderPlus aria-hidden className="size-4" />} onClick={() => setGrouping(true)}>{ru ? "В группу…" : "To group…"}</Button>
      <Button size="sm" aria-haspopup="dialog" icon={<Palette aria-hidden className="size-4" />} onClick={() => setColoring(true)}>{ru ? "Цвет" : "Colour"}</Button>
      <Button size="sm" icon={<EyeOff aria-hidden className="size-4" />} onClick={() => {
        if (edit.hide(ids)) clear();
        else setMessage(ru ? `Скрыть можно не больше ${CASE_LIMITS.nodeViews} настроенных узлов.` : `At most ${CASE_LIMITS.nodeViews} nodes can be customized.`);
      }}>{ru ? "Скрыть" : "Hide"}</Button>
      {report?.edit && <Button size="sm" icon={<FileText aria-hidden className="size-4" />} onClick={toReport}>{ru ? "В отчёт" : "To report"}</Button>}
    </div> : <p className="text-xs text-ink-soft">{ru ? "Сейчас граф только для просмотра." : "The graph is read-only right now."}</p>}
    <Button variant="quiet" size="sm" onClick={clear}>{ru ? "Снять выбор" : "Clear selection"}</Button>
    <p aria-live="polite" className="text-xs text-ink-soft">{message}</p>
    <p className="text-xs text-ink-soft">{ru ? "Shift+щелчок добавляет или убирает узел. «Рамка» или Shift и протяжка по пустому месту холста выбирают несколько узлов."
      : "Shift+click adds or removes a node. “Frame”, or a drag with Shift across an empty part of the canvas, picks several nodes."}</p>
    {grouping && edit && <GroupDialog lang={lang} title={ru ? `Группа для узлов · ${ids.length}` : `Group for nodes · ${ids.length}`}
      submitLabel={ru ? "Добавить в группу" : "Add to group"} groups={marks.groups} withColor onClose={() => setGrouping(false)}
      onSubmit={({ group, name, color }) => {
        const result = group ? joinGroup(marks, group, ids) : addGroup(marks, { id: crypto.randomUUID(), name, color, members: ids });
        if ("error" in result) return result.error;
        edit.marks(result.marks);
        setMessage(ru ? "Узлы добавлены в группу." : "Nodes added to the group.");
      }} />}
    {coloring && edit && <ColorDialog lang={lang} title={ru ? `Цвет узлов · ${ids.length}` : `Colour of nodes · ${ids.length}`} value={shared}
      onClose={() => setColoring(false)} onSubmit={color => {
        const result = colorNodes(marks, ids, color);
        if ("error" in result) return result.error;
        edit.marks(result.marks);
        setMessage(color ? (ru ? "Цвет задан." : "Colour set.") : (ru ? "Цвет убран." : "Colour removed."));
      }} />}
  </section>;
}

/** The colour of one node or of several: a ring under the node. «Без цвета» removes it. */
function ColorDialog({ lang, title, value, onSubmit, onClose }: {
  lang: Lang; title: string; value?: string; onSubmit: (color: string | undefined) => MarkRefusal | undefined; onClose: () => void;
}) {
  const ru = lang === "ru";
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [color, setColor] = useState(value ?? "");
  const [error, setError] = useState("");
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);
  return <dialog ref={dialog} aria-labelledby={titleId} onClose={onClose}
    className="m-auto w-[min(24rem,calc(100%-2rem))] overscroll-contain rounded-card border border-rule bg-surface p-6 text-ink shadow-pop backdrop:bg-scrim/60">
    <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      const refusal = onSubmit(color || undefined);
      if (refusal) setError(refusalText(refusal, ru));
      else dialog.current?.close();
    }}>
      <h2 id={titleId} className="type-h3">{title}</h2>
      <Field label={ru ? "Цвет" : "Colour"}>
        <Select className="w-full" value={color} onChange={event => { setColor(event.target.value); setError(""); }}>
          <option value="">{ru ? "Без цвета" : "No colour"}</option>
          <MarkOptions lang={lang} />
        </Select>
      </Field>
      {error && <p role="alert" className="text-sm text-danger-text">{error}</p>}
      <div className="flex flex-wrap justify-end gap-3">
        <Button onClick={() => dialog.current?.close()}>{ru ? "Отмена" : "Cancel"}</Button>
        <Button type="submit" variant="primary">{ru ? "Сохранить цвет" : "Save colour"}</Button>
      </div>
    </form>
  </dialog>;
}

/** «Группы» of the «Узлы» panel: a row opens the group in the inspector, the chevron closes it into one node and back. */
function GroupList({ lang, marks, edit, selected, open }: {
  lang: Lang; marks: NodeMarks; edit?: GraphDeskEdit; selected?: string; open: (id: string) => void;
}) {
  const ru = lang === "ru";
  const heading = useId();
  if (!marks.groups.length) return null;
  return <section aria-labelledby={heading} className="space-y-1 border-t border-rule pt-3">
    <h3 id={heading} className="type-kicker text-ink-soft">{ru ? "Группы" : "Groups"}</h3>
    <ul className="space-y-1">{marks.groups.map(group => <li key={group.id} className="flex items-center gap-1">
      <Button variant="quiet" size="sm" aria-current={selected === group.id || undefined} onClick={() => open(group.id)}
        className="min-w-0 flex-1 justify-start rounded-md! px-2! aria-[current=true]:border-ink">
        <span aria-hidden className="size-3 shrink-0 rounded-full border-2" style={{ borderColor: NODE_MARKS.console[group.color] }} />
        <span className="truncate">{group.name} · {nodeCount(group.members.length, lang)}</span>
      </Button>
      {edit && <Button variant="quiet" size="icon" aria-pressed={Boolean(group.collapsed)}
        aria-label={(group.collapsed ? (ru ? "Развернуть группу " : "Open group ") : (ru ? "Свернуть в один узел: " : "Close into one node: ")) + group.name}
        title={group.collapsed ? (ru ? "Развернуть группу" : "Open group") : (ru ? "Свернуть в один узел" : "Close into one node")}
        onClick={() => edit.marks(setGroupCollapsed(marks, group.id, !group.collapsed))}>
        {group.collapsed ? <ChevronDown aria-hidden className="size-4" /> : <ChevronUp aria-hidden className="size-4" />}
      </Button>}
    </li>)}</ul>
  </section>;
}

function GroupPanel({ lang, marks, id, label, edit, close }: {
  lang: Lang; marks: NodeMarks; id: string; label: (id: string) => string; edit?: GraphDeskEdit; close: () => void;
}) {
  const ru = lang === "ru";
  const [renaming, setRenaming] = useState(false);
  const [message, setMessage] = useState("");
  const group = marks.groups.find(item => item.id === id);
  if (!group) return <p role="status" className="text-sm text-ink-soft">{refusalText("no_group", ru)}</p>;
  return <section aria-label={ru ? "Группа узлов" : "Node group"} className="space-y-3 text-sm">
    <div className="flex items-center gap-2">
      <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ backgroundColor: NODE_MARKS.console[group.color] }} />
      <h4 className="min-w-0 break-words font-medium">{group.name}</h4>
    </div>
    <p className="text-xs text-ink-soft">{markName(group.color, lang)} · {ru ? "Узлов" : "Nodes"} {group.members.length}
      {group.collapsed && (ru ? " · свёрнута в один узел" : " · closed into one node")}</p>
    <ul className="max-h-40 space-y-1 overflow-auto text-xs">
      {group.members.map(member => <li key={member} className="break-all" translate="no">{label(member)}</li>)}
    </ul>
    {edit && <div className="flex flex-wrap items-end gap-2">
      <Button size="sm" onClick={() => {
        edit.marks(setGroupCollapsed(marks, group.id, !group.collapsed));
        setMessage(group.collapsed ? (ru ? "Группа развёрнута." : "Group opened.") : (ru ? "Группа свёрнута в один узел." : "Group closed into one node."));
      }}>{group.collapsed ? (ru ? "Развернуть группу" : "Open group") : (ru ? "Свернуть в один узел" : "Close into one node")}</Button>
      <Field label={ru ? "Цвет группы" : "Group colour"}>
        <Select value={group.color} onChange={event => edit.marks(setGroupColor(marks, group.id, event.target.value))}><MarkOptions lang={lang} /></Select>
      </Field>
      <GraphMoreMenu label={ru ? "Ещё" : "More"} items={[
        { key: "rename", label: ru ? "Переименовать…" : "Rename…", onSelect: () => setRenaming(true) },
        { key: "remove", separated: true, label: ru ? "Убрать группу" : "Ungroup", onSelect: () => { edit.marks(removeGroup(marks, group.id)); close(); } },
      ]} />
    </div>}
    <p aria-live="polite" className="text-xs text-ink-soft">{message}</p>
    {renaming && edit && <GroupDialog lang={lang} title={ru ? "Новое название группы" : "Rename group"} name={group.name}
      submitLabel={ru ? "Сохранить название" : "Save name"} onClose={() => setRenaming(false)} onSubmit={({ name }) => {
        const result = renameGroup(marks, group.id, name);
        if ("error" in result) return result.error;
        edit.marks(result.marks);
        setMessage(ru ? "Название изменено." : "Name changed.");
      }} />}
  </section>;
}

/** The node's group and colour, one line in the inspector overview. */
function NodeMarksLine({ lang, marks, node }: { lang: Lang; marks: NodeMarks; node: GraphNode }) {
  const ru = lang === "ru";
  const group = marks.groups.find(item => item.members.includes(node.id));
  const color = marks.nodeColors[node.id];
  if (!group && !color) return null;
  return <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-soft">
    {group && <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-full border-2" style={{ borderColor: NODE_MARKS.console[group.color] }} />
      {ru ? "Группа" : "Group"} · {group.name}</span>}
    {color && <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: NODE_MARKS.console[color] }} />
      {ru ? "Цвет" : "Colour"} · {markName(color, lang)}</span>}
  </p>;
}

/**
 * «⋯» of the node inspector (05-app.md, г): the canvas items it is given, then colour and group of the node, and the pages of
 * the address «Источники средств» and «Куда ушли».
 */
function NodeMenu({ lang, marks, node, edit, items }: { lang: Lang; marks: NodeMarks; node: GraphNode; edit?: GraphDeskEdit; items: GraphMenuItem[] }) {
  const ru = lang === "ru";
  const [dialog, setDialog] = useState<"color" | "group">();
  const group = marks.groups.find(item => item.members.includes(node.id));
  const chain = node.address ? chainByFormat(node.address) : undefined;
  const marksItems: GraphMenuItem[] = edit ? [
    { key: "color", label: ru ? "Цвет…" : "Colour…", separated: true, onSelect: () => setDialog("color") },
    { key: "group", label: ru ? "В группу…" : "To group…", onSelect: () => setDialog("group") },
    ...group ? [{ key: "leave", label: ru ? `Убрать из группы «${group.name}»` : `Remove from “${group.name}”`, onSelect: () => edit.marks(leaveGroup(marks, [node.id])) }] : [],
  ] : [];
  const funds: GraphMenuItem[] = node.address && chain ? (["fund-sources", "fund-destinations"] as const).map((mode, index) => ({
    key: mode, separated: index === 0, href: href(fundSourcePath({ chain, address: node.address!, page: 0, mode }), lang),
    label: mode === "fund-sources" ? (ru ? "Источники средств" : "Sources of funds") : (ru ? "Куда ушли" : "Where funds went"),
  })) : [];
  return <>
    <GraphMoreMenu compact label={ru ? "Ещё действия с узлом" : "More node actions"} items={[...items, ...marksItems, ...funds]} />
    {dialog === "color" && edit && <ColorDialog lang={lang} title={ru ? "Цвет узла" : "Node colour"} value={marks.nodeColors[node.id]}
      onClose={() => setDialog(undefined)} onSubmit={color => {
        const result = colorNodes(marks, [node.id], color);
        if ("error" in result) return result.error;
        edit.marks(result.marks);
      }} />}
    {dialog === "group" && edit && <GroupDialog lang={lang} title={ru ? "Узел в группу" : "Node to a group"} submitLabel={ru ? "Добавить в группу" : "Add to group"}
      groups={marks.groups.filter(item => item.id !== group?.id)} withColor onClose={() => setDialog(undefined)} onSubmit={({ group: target, name, color }) => {
        const result = target ? joinGroup(marks, target, [node.id]) : addGroup(marks, { id: crypto.randomUUID(), name, color, members: [node.id] });
        if ("error" in result) return result.error;
        edit.marks(result.marks);
      }} />}
  </>;
}

type PeerFlow = { asset: GraphEdge["asset"]; units?: bigint; incoming: boolean };
type PeerLine = { id: string; address: string; name: string; flows: PeerFlow[]; count: number; exact: boolean };

function ExpandPeers({ lang, node, edges, nodes, label, expansion, edit }: {
  lang: Lang; node: GraphNode; edges: readonly GraphEdge[]; nodes: ReadonlyMap<string, GraphNode>; label: (node: GraphNode) => string;
  expansion: GraphDeskExpansion; edit?: GraphDeskEdit;
}) {
  const ru = lang === "ru";
  const locale = getDict(lang).locale;
  const [open, setOpen] = useState(false);
  const listId = useId();
  const [picked, setPicked] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [limit, setLimit] = useState(20);
  const peers = useMemo(() => {
    const lines = new Map<string, PeerLine>();
    for (const row of graphCounterpartyRows(node.id, [...edges])) {
      const peer = nodes.get(row.id);
      if (!peer?.address || expansion.placed.has(peer.address)) continue;
      const line = lines.get(row.id) ?? { id: row.id, address: peer.address, name: label(peer), flows: [], count: 0, exact: true };
      // `received` is what this address got from the peer (the peer sent it); `sent` went to the peer.
      if (row.received.edges.length) line.flows.push({ asset: row.asset, units: row.received.units, incoming: true });
      if (row.sent.edges.length) line.flows.push({ asset: row.asset, units: row.sent.units, incoming: false });
      line.count += row.count?.count ?? 0;
      line.exact &&= Boolean(row.count?.exact);
      lines.set(row.id, line);
    }
    return [...lines.values()].sort((a, b) => b.count - a.count || a.address.localeCompare(b.address));
  }, [node.id, edges, nodes, label, expansion.placed]);
  if (!peers.length) return null;
  const amount = ({ units, asset, incoming }: PeerFlow) => (incoming ? "← " : "→ ")
    + (units === undefined || !asset ? "—" : formatGraphUnits(units.toString(), asset, locale) + " " + asset);
  function add() {
    const result = expansionBatch(picked, { addresses: expansion.addresses, slots: expansion.slots });
    if ("error" in result) {
      setMessage({
        empty: ru ? "Отметьте хотя бы один адрес." : "Tick at least one address.",
        expand_limit: ru ? `Не больше ${EXPAND_LIMIT} адресов за раз.` : `At most ${EXPAND_LIMIT} addresses at a time.`,
        case_limit: ru ? `В графе помещается до ${CASE_LIMITS.addresses} адресов.` : `A graph holds up to ${CASE_LIMITS.addresses} addresses.`,
        no_slots: ru ? `Свободных мест для проверок: ${expansion.slots}. Снимите лишние отметки.` : `Free check slots: ${expansion.slots}. Untick some addresses.`,
      }[result.error]);
      return;
    }
    edit?.expand(result.batch);
    setPicked([]);
    setMessage(ru ? `Добавляем адресов: ${result.batch.length}. Проверки загружаются по одной.` : `Adding addresses: ${result.batch.length}. Checks load one by one.`);
  }
  // The main button of the node inspector (05-app.md, г): it opens the choice of counterparties that are not on the graph yet.
  return <div className="space-y-2">
    <Button fullWidth aria-expanded={open} aria-controls={listId} icon={<Share2 aria-hidden className="size-4" />} onClick={() => setOpen(value => !value)}>
      {ru ? "Раскрыть контрагентов" : "Expand counterparties"} <span className="font-medium text-ink-soft tabular-nums">{peers.length}</span>
    </Button>
    {open && <div id={listId} className="space-y-2 rounded-md border border-rule p-3">
    <p className="text-xs text-ink-soft">{ru ? `Отметьте до ${EXPAND_LIMIT} адресов. Каждый добавится в граф со своей проверкой; проверки загружаются по одной.`
      : `Tick up to ${EXPAND_LIMIT} addresses. Each joins the graph with its own check; checks load one by one.`}</p>
    <ul className="mt-2 max-h-72 divide-y divide-rule overflow-auto border-y border-rule" aria-label={ru ? "Контрагенты, которых нет в графе" : "Counterparties not in the graph"}>
      {peers.slice(0, limit).map(peer => {
        const sends = peer.flows.some(flow => flow.incoming), receives = peer.flows.some(flow => !flow.incoming);
        const direction = sends && receives ? (ru ? "Оба направления" : "Both directions")
          : sends ? (ru ? "Отправитель" : "Sender") : (ru ? "Получатель" : "Recipient");
        const facts = peer.flows.map(amount);
        if (peer.count) facts.push((ru ? "Переводов: " : "Transfers: ") + (peer.exact ? "" : "≥ ") + peer.count);
        return <li key={peer.id}>
          <label className="flex tap cursor-pointer items-start gap-2 py-2">
            <input type="checkbox" className="mt-1 size-4 shrink-0 accent-brand" checked={picked.includes(peer.address)} disabled={!edit || expansion.pending}
              onChange={event => {
                const result = pickPeer(picked, peer.address, event.target.checked);
                if ("error" in result) { setMessage(ru ? `Не больше ${EXPAND_LIMIT} адресов за раз.` : `At most ${EXPAND_LIMIT} addresses at a time.`); return; }
                setPicked(result.picked);
                setMessage("");
              }} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                <span className="min-w-0 break-all font-medium" translate="no" title={peer.address}>{peer.name || shortAddr(peer.address)}</span>
                <span className="text-xs text-ink-soft">{direction}</span>
              </span>
              <span className="block text-xs text-ink-soft tabular-nums">{facts.join(" · ")}</span>
            </span>
          </label>
        </li>;
      })}
    </ul>
    {peers.length > limit && <Button variant="quiet" size="sm" onClick={() => setLimit(limit + 20)}>
      {ru ? "Ещё контрагенты" : "More counterparties"} · {Math.min(20, peers.length - limit)}</Button>}
    {(edit || expansion.pending) && <div className="mt-2"><Button size="sm" disabled={!edit || !picked.length} loading={expansion.pending}
      loadingLabel={ru ? "Добавляем…" : "Adding…"} onClick={add}>{ru ? "Добавить выбранные" : "Add selected"} · {picked.length}</Button></div>}
    <p aria-live="polite" className="mt-1 text-xs text-ink-soft">{message}</p>
    </div>}
  </div>;
}

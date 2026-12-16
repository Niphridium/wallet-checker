"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { RelationGraph, type GraphCanvasProps, type GraphDesk, type GraphDeskEdit, type GraphDeskExpansion, type GraphDeskInput,
  type GraphDeskReport } from "@/components/RelationGraph";
import { GraphMoreMenu } from "@/components/GraphMoreMenu";
import { Button } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { Field, Input, Select } from "@/components/ui/Field";
import { CASE_LIMITS, type CaseNodeGroup } from "@/lib/cases/model";
import { getDict, type Lang } from "@/lib/i18n";
import { shortAddr, type GraphEdge, type GraphNode } from "@/lib/risk/graph";
import { graphCounterpartyRows } from "@/lib/risk/graph-counterparties";
import { formatGraphUnits } from "@/lib/risk/graph-transfer-filter";
import { NODE_MARK_KEYS, NODE_MARKS, type NodeMark } from "@/lib/ui/palette";
import { nodeId } from "@/core/cases/desk-fields";
import { GRAPH_REPORT_LIMITS } from "@/core/cases/graph-report";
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

export function useGraphDesk({ lang, marks, order, edit, expansion, report }: GraphDeskInput & { lang: Lang }): GraphDesk {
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
    order, layout, arrange: edit?.arrange,
    picked: (nodes, label, clear) => <PickedNodes lang={lang} marks={marks} nodes={nodes} label={label} edit={edit} clear={clear} report={report} />,
    group: (id, label, close) => <GroupPanel key={id} lang={lang} marks={marks} id={id} label={label} edit={edit} close={close} />,
    node: node => <NodeMarksFields key={node.id} lang={lang} marks={marks} node={node} edit={edit} />,
    expand: (node, edges, nodes, label) => <ExpandPeers key={node.id} lang={lang} node={node} edges={edges} nodes={nodes} label={label}
      expansion={expansion} edit={edit} />,
    report: report?.open ? { panel: <GraphReportPanel lang={lang} report={report} />, close: () => report.toggle(false) } : undefined,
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
    className="m-auto w-[min(28rem,calc(100%-2rem))] overscroll-contain rounded-md border border-rule bg-surface p-6 text-ink shadow-pop backdrop:bg-ink/40">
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

function PickedNodes({ lang, marks, nodes, label, edit, clear, report }: {
  lang: Lang; marks: NodeMarks; nodes: GraphNode[]; label: (node: GraphNode) => string; edit?: GraphDeskEdit; clear: () => void; report?: GraphDeskReport;
}) {
  const ru = lang === "ru";
  const [grouping, setGrouping] = useState(false);
  const [message, setMessage] = useState("");
  const ids = nodes.map(node => node.id);
  const first = marks.nodeColors[ids[0]] ?? "";
  const shared = ids.every(id => (marks.nodeColors[id] ?? "") === first) ? first : "mixed";
  return <section aria-label={ru ? "Выбранные узлы" : "Selected nodes"} className="space-y-3 text-sm">
    <p className="font-semibold" role="status">{ru ? "Выбрано узлов" : "Nodes selected"} · {nodes.length}</p>
    <ul className="max-h-40 space-y-1 overflow-auto text-xs">
      {nodes.map(node => <li key={node.id} className="break-all" translate="no" title={node.address}>{label(node)}</li>)}
    </ul>
    {edit ? <div className="flex flex-wrap items-end gap-2">
      <Button variant="primary" size="sm" aria-haspopup="dialog" onClick={() => setGrouping(true)}>{ru ? "В группу…" : "Add to group…"}</Button>
      <Field label={ru ? "Цвет узлов" : "Node colour"}>
        <Select value={shared} onChange={event => {
          const result = colorNodes(marks, ids, event.target.value || undefined);
          if ("error" in result) { setMessage(refusalText(result.error, ru)); return; }
          edit.marks(result.marks);
          setMessage(event.target.value ? (ru ? "Цвет задан." : "Colour set.") : (ru ? "Цвет убран." : "Colour removed."));
        }}>
          {shared === "mixed" && <option value="mixed" disabled>{ru ? "Разные" : "Mixed"}</option>}
          <option value="">{ru ? "Без цвета" : "No colour"}</option>
          <MarkOptions lang={lang} />
        </Select>
      </Field>
      <GraphMoreMenu label={ru ? "Ещё" : "More"} items={[
        ...(report?.edit ? [{ key: "report", label: ru ? "В отчёт" : "To report", onSelect: () => {
          // The report takes graph nodes only, at most 150; the assembly opens with them chosen.
          const chosen = [...new Set(ids)].filter(id => nodeId.safeParse(id).success);
          if (!chosen.length) { setMessage(ru ? "В отчёт идут адреса и лица графа." : "The report takes addresses and entities of the graph."); return; }
          report.edit?.({ ...report.value, nodes: chosen.slice(0, GRAPH_REPORT_LIMITS.nodes) });
          report.toggle(true);
          setMessage(chosen.length > GRAPH_REPORT_LIMITS.nodes
            ? (ru ? `В отчёт взяты первые ${GRAPH_REPORT_LIMITS.nodes} узлов из ${chosen.length}.` : `The report took the first ${GRAPH_REPORT_LIMITS.nodes} of ${chosen.length} nodes.`)
            : (ru ? `Узлов в отчёте: ${chosen.length}.` : `Nodes in the report: ${chosen.length}.`));
        } }] : []),
        { key: "clear", label: ru ? "Снять выбор" : "Clear selection", onSelect: clear },
        { key: "hide", separated: true, label: ru ? "Скрыть выбранные узлы" : "Hide selected nodes", onSelect: () => {
          if (edit.hide(ids)) clear();
          else setMessage(ru ? `Скрыть можно не больше ${CASE_LIMITS.nodeViews} настроенных узлов.` : `At most ${CASE_LIMITS.nodeViews} nodes can be customized.`);
        } },
      ]} />
    </div> : <p className="text-xs text-ink-soft">{ru ? "Сейчас граф только для просмотра." : "The graph is read-only right now."}</p>}
    <p aria-live="polite" className="text-xs text-ink-soft">{message}</p>
    <p className="text-xs text-ink-soft">{ru ? "Shift+щелчок добавляет или убирает узел. Рамка: протяните с Shift по пустому месту холста."
      : "Shift+click adds or removes a node. Frame: drag across an empty part of the canvas with Shift held."}</p>
    {grouping && edit && <GroupDialog lang={lang} title={ru ? `Группа для узлов · ${ids.length}` : `Group for nodes · ${ids.length}`}
      submitLabel={ru ? "Добавить в группу" : "Add to group"} groups={marks.groups} withColor onClose={() => setGrouping(false)}
      onSubmit={({ group, name, color }) => {
        const result = group ? joinGroup(marks, group, ids) : addGroup(marks, { id: crypto.randomUUID(), name, color, members: ids });
        if ("error" in result) return result.error;
        edit.marks(result.marks);
        setMessage(ru ? "Узлы добавлены в группу." : "Nodes added to the group.");
      }} />}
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
      <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ backgroundColor: NODE_MARKS[group.color] }} />
      <h4 className="min-w-0 break-words font-semibold">{group.name}</h4>
    </div>
    <p className="text-xs text-ink-soft">{markName(group.color, lang)} · {ru ? "Узлов" : "Nodes"} {group.members.length}
      {group.collapsed && (ru ? " · свёрнута в один узел" : " · closed into one node")}</p>
    <ul className="max-h-40 space-y-1 overflow-auto text-xs">
      {group.members.map(member => <li key={member} className="break-all" translate="no">{label(member)}</li>)}
    </ul>
    {edit && <div className="flex flex-wrap items-end gap-2">
      <Button variant="primary" size="sm" onClick={() => {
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

const NEW_GROUP = "new";

function NodeMarksFields({ lang, marks, node, edit }: { lang: Lang; marks: NodeMarks; node: GraphNode; edit?: GraphDeskEdit }) {
  const ru = lang === "ru";
  const [grouping, setGrouping] = useState(false);
  const [message, setMessage] = useState("");
  const group = marks.groups.find(item => item.members.includes(node.id));
  const color = marks.nodeColors[node.id];
  if (!edit && !group && !color) return null;
  return <div className="space-y-2">
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] items-end gap-2">
      <Field label={ru ? "Цвет узла" : "Node colour"}>
        <Select className="w-full min-w-0" value={color ?? ""} disabled={!edit} onChange={event => {
          const result = colorNodes(marks, [node.id], event.target.value || undefined);
          if ("error" in result) setMessage(refusalText(result.error, ru));
          else { edit?.marks(result.marks); setMessage(""); }
        }}>
          <option value="">{ru ? "Без цвета" : "No colour"}</option>
          <MarkOptions lang={lang} />
        </Select>
      </Field>
      <Field label={ru ? "Группа узлов" : "Node group"}>
        <Select className="w-full min-w-0" value={group?.id ?? ""} disabled={!edit} onChange={event => {
          const value = event.target.value;
          if (!edit) return;
          if (value === NEW_GROUP) { setGrouping(true); return; }
          if (!value) { edit.marks(leaveGroup(marks, [node.id])); setMessage(""); return; }
          const result = joinGroup(marks, value, [node.id]);
          if ("error" in result) setMessage(refusalText(result.error, ru));
          else { edit.marks(result.marks); setMessage(""); }
        }}>
          <option value="">{ru ? "Без группы" : "No group"}</option>
          {marks.groups.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          {edit && <option value={NEW_GROUP} disabled={marks.groups.length >= CASE_LIMITS.groups}>{ru ? "Новая группа…" : "New group…"}</option>}
        </Select>
      </Field>
    </div>
    <p aria-live="polite" className="text-xs text-ink-soft">{message}</p>
    {grouping && edit && <GroupDialog lang={lang} title={ru ? "Новая группа" : "New group"} submitLabel={ru ? "Создать группу" : "Create group"}
      withColor onClose={() => setGrouping(false)} onSubmit={({ name, color }) => {
        const result = addGroup(marks, { id: crypto.randomUUID(), name, color, members: [node.id] });
        if ("error" in result) return result.error;
        edit.marks(result.marks);
      }} />}
  </div>;
}

type PeerFlow = { asset: GraphEdge["asset"]; units?: bigint; incoming: boolean };
type PeerLine = { id: string; address: string; name: string; flows: PeerFlow[]; count: number; exact: boolean };

function ExpandPeers({ lang, node, edges, nodes, label, expansion, edit }: {
  lang: Lang; node: GraphNode; edges: readonly GraphEdge[]; nodes: ReadonlyMap<string, GraphNode>; label: (node: GraphNode) => string;
  expansion: GraphDeskExpansion; edit?: GraphDeskEdit;
}) {
  const ru = lang === "ru";
  const locale = getDict(lang).locale;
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
  return <Disclosure summary={ru ? "Раскрыть контрагентов" : "Expand counterparties"} count={peers.length}>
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
          <label className="flex min-h-11 cursor-pointer items-start gap-2 py-2">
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
    {(edit || expansion.pending) && <div className="mt-2"><Button variant="primary" size="sm" disabled={!edit || !picked.length} loading={expansion.pending}
      loadingLabel={ru ? "Добавляем…" : "Adding…"} onClick={add}>{ru ? "Добавить выбранные" : "Add selected"} · {picked.length}</Button></div>}
    <p aria-live="polite" className="mt-1 text-xs text-ink-soft">{message}</p>
  </Disclosure>;
}

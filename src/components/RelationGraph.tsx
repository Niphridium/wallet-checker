"use client";

import { WalletBlockAction } from "./WalletBlockAction";
import { TronTransferConflicts } from "./TronTransferConflicts";

import { ChevronDown, ChevronUp, Ellipsis, LoaderCircle, Minus, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Plus, Scan,
  SlidersHorizontal, SquareDashed, StickyNote, X } from "lucide-react";

import { createContext, useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState, useSyncExternalStore, type ClipboardEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { Core, EdgeSingular } from "cytoscape";
import { graphFlowPreview } from "@/lib/risk/graph-flow-preview";
import { graphArrows, transferArrowId } from "@/lib/risk/graph-arrows";
import { connectionColorKey, MAX_COLORED_CONNECTIONS, type ConnectionColors } from "@/lib/cases/connection-colors";
import { ConnectionPeriod, GraphEdgeTransactions } from "@/components/GraphEdgeTransactions";
import { GraphDirectExposure } from "@/components/GraphDirectExposure";
import { GraphWalletMonitor } from "@/components/GraphWalletMonitor";
import { nodeConnectionGroups, changeHiddenConnections, type ConnectionGroup } from "@/lib/cases/connection-groups";
import { categoryNames, observationsByPeer } from "@/lib/risk/graph-counterparties";
import { GraphAddressCommands, GraphAddressCopy } from "@/components/GraphAddressCommands";
import { graphTransferLeg, joinGraphTransfers, type GraphRouteSelection } from "@/lib/risk/graph-indirect";
import { GraphIndirectExposure } from "@/components/GraphIndirectExposure";
import { GraphNodeTabs } from "@/components/GraphNodeTabs";
import { GraphNodeTransactions } from "@/components/GraphNodeTransactions";
import { GraphPeerLinks } from "./GraphPeerLinks";
import { GraphCounterparties } from "@/components/GraphCounterparties";
import { GraphConnectionTable, type ConnectionTableHandle } from "@/components/GraphConnectionTable";
import { GraphTransferFilters } from "@/components/GraphTransferFilters";
import { GraphAnnotations, GraphArrowForm } from "@/components/GraphAnnotations";
import { GraphNodeList, GraphSearch, type GraphNodeRow } from "@/components/GraphSearch";
import type { CanvasMatch, SnapshotCanvasSearch } from "@/lib/cases/canvas-search";
import { GraphMinimap } from "@/components/GraphMinimap";
import { fmtDateTime, getDict, href, plural, type Lang } from "@/lib/i18n";
import { connectionUsdEstimate, connectionUsdLabel } from "@/lib/cases/transfer-estimate";
import { chainByFormat } from "@/lib/chains/address";
import { annotationPosition, CASE_ANNOTATION_LIMIT, transferUsdLabel, type TransferUsdQuote, type CaseAnnotation, type AnnotationTransfer, type GraphHypothesis, canDrawHypothesis } from "@/lib/cases/annotations";
import { MIN_CASE_ZOOM, MAX_HIDDEN_CONNECTIONS, captureCaseGraphView, captureGraphCamera, caseGraphViewsEqual, defaultGraphLabels, restoreGraphCamera, type CaseGraphView, type GraphLabelOptions } from "@/lib/cases/graph-view";
import { spaceTransferLabels, uniqueAddressLabels } from "@/lib/cases/graph-label-spacing";
import { casePathElements } from "@/lib/cases/graph-path";
import { CASE_LIMITS, type CaseNodeView, type CaseNodeViews } from "@/lib/cases/model";
import type { SavedCasePath } from "@/lib/cases/paths";
import { graphFocusMatches, type GraphLibraryFocus } from "@/lib/cases/graph-library";
import { canExpandAddress, expandGraph, filterGraph, graphNodeTransfers, rankTronCounterparties, shortAddr, TRON_VISIBLE_COUNTERPARTIES, visibleTronGraph, type GraphEdge, type GraphNode, type ReportGraph } from "@/lib/risk/graph";
import { categoryPriority, graphCategoryBadge, graphKindGlyph, graphNetworkBadges } from "@/lib/risk/graph-network-badge";
import { renderGraphSvg } from "@/lib/risk/graph-svg";
import { columnPositions } from "@/lib/risk/graph-columns";
import { graphPngFilters, renderGraphPng, type GraphPngSource } from "@/lib/risk/graph-png";
import { connectionCountText, dateFilterOmissions, edgeAmount, filterGraphTransfers, formatGraphUnits } from "@/lib/risk/graph-transfer-filter";
import { downloadBlob } from "@/lib/browser/download";
import { chainLabel } from "@/lib/chains/chain";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { Disclosure } from "@/components/ui/Disclosure";
import { Badge, RiskBadge } from "@/components/ui/Badge";
import { levelFromScore } from "@/lib/risk/scoring";
import { GraphMoreMenu, type GraphMenuItem } from "@/components/GraphMoreMenu";
import { BRAND } from "@/lib/site/config";
import { GRAPH, GRAPH_ANNOTATION_COLORS, PALETTE, RISK, type NodeMark } from "@/lib/ui/palette";
import { displayNodeLabel, NodeActivity, NodeAssessment, NodeBalance, NodeClassification, NodeTransferCounts } from "@/components/GraphNodeDetails";
import { annotationNodeId, applyGraphLabels, canvasElementsForId, canvasFontFamily, graphViewSettings, syncAnnotations, transferArrowLabel } from "@/components/relation-graph-canvas";

const narrowCanvasWidth = 510;
const selectedAddressHalo = { "overlay-shape": "ellipse", "overlay-padding": 4, "overlay-opacity": 0.16 } as const;

// Цвета пометок хранятся в графах пользователей: значения — GRAPH_ANNOTATION_COLORS, названия идут в том же порядке.
const colorNames = [["Голубой", "Blue"], ["Фиолетовый", "Purple"], ["Розовый", "Pink"], ["Оранжевый", "Orange"],
  ["Жёлтый", "Yellow"], ["Зелёный", "Green"], ["Бирюзовый", "Teal"], ["Белый", "White"]] as const;
const connectionPalette = GRAPH_ANNOTATION_COLORS.map((hex, index) => [hex, ...colorNames[index]] as const);

const desktopQuery = "(min-width: 1024px)";
function subscribeDesktop(callback: () => void) {
  const query = window.matchMedia(desktopQuery);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

const noAnnotations: CaseAnnotation[] = [];

type Point = { x: number; y: number };
/*
 * The investigation desk of the case screen (wave G1): node groups, node colours, «По времени», several picked nodes and
 * counterparties added with a choice. The desk program builds it; this canvas only draws what it is given. The report has none.
 */
export type GraphDeskMarks = { groups: { id: string; name: string; color: NodeMark; members: string[]; collapsed?: true }[]; nodeColors: Record<string, NodeMark> };
export type GraphDeskEdit = {
  marks: (next: GraphDeskMarks) => void;
  arrange: (view: CaseGraphView) => void;
  /** Hides nodes in one step of the graph history; false when the graph cannot take it. */
  hide: (ids: string[]) => boolean;
  /** Adds addresses to the case; their checks then load one by one. */
  expand: (addresses: string[]) => void;
};
export type GraphDeskExpansion = { placed: ReadonlySet<string>; addresses: number; slots: number; pending: boolean };
/**
 * The report assembly next to the canvas (wave G2): the composition of the version and its actions. The desk program draws it;
 * the PDF is built on the server from a saved version.
 */
export type GraphDeskReport = {
  open: boolean;
  value: { title: string; conclusion: string; nodes: "visible" | string[]; notes: boolean; transfers: boolean };
  /** Nodes of the graph that are not hidden: what «все видимые» takes. */
  visible: number;
  /** Undefined when the composition cannot change (an older version, a blocked graph). */
  edit?: (value: GraphDeskReport["value"]) => void;
  toggle: (open: boolean) => void;
  /** Saves a version first when the draft has edits, then downloads the PDF of the saved version. */
  download: () => void;
  save?: () => void;
  state: { busy: boolean; downloading: boolean; dirty: boolean; message: string };
};
/** What the case screen gives the desk: plain data and its edit handlers. */
export type GraphDeskInput = { marks: GraphDeskMarks; order?: "time"; edit?: GraphDeskEdit; expansion: GraphDeskExpansion; report?: GraphDeskReport };
export type GraphDeskLayout = {
  /** Open groups: a box around their nodes. */
  parents: { id: string; group: string; label: string; color: string }[];
  parentOf: ReadonlyMap<string, string>;
  /** Closed groups: one node in place of theirs. */
  collapsed: { id: string; group: string; label: string; color: string; position: Point }[];
  closedBy: ReadonlyMap<string, string>;
  /** Node colours: a ring around the node. */
  rings: ReadonlyMap<string, string>;
  /** The ends of an edge once closed groups stand in for their nodes; undefined for an edge inside one closed group. */
  rewire: (edge: { source: string; target: string }) => { source: string; target: string } | undefined;
  /** Places the desk chose (time columns, group bands), and the dates over the columns. */
  positions?: ReadonlyMap<string, Point>;
  headers?: { id: string; x: number; y: number; label: string }[];
};
export type GraphDesk = {
  order?: "time";
  layout: (input: { nodes: GraphNode[]; edges: GraphEdge[]; rootId?: string; origin: Point; place: (id: string, time?: Point) => Point }) => GraphDeskLayout;
  arrange?: (view: CaseGraphView) => void;
  /** «Выбрано N»: the nodes picked on the canvas and the actions on all of them. */
  picked: (nodes: { node: GraphNode; label: string; score?: number | null }[], clear: () => void) => ReactNode;
  /** The «Группы» list of the «Узлы» panel: a row opens the group in the inspector. */
  groupCount: number;
  groups: (selected: string | undefined, open: (id: string) => void) => ReactNode;
  group: (id: string, label: (id: string) => string, close: () => void) => ReactNode;
  /** The node's group and colour, in the inspector overview. */
  node: (node: GraphNode) => ReactNode;
  /** «⋯» of the node inspector: the desk adds colour, group and the pages of the address to the canvas items. */
  nodeMenu: (node: GraphNode, items: GraphMenuItem[]) => ReactNode;
  expand: (node: GraphNode, edges: readonly GraphEdge[], nodes: ReadonlyMap<string, GraphNode>, label: (node: GraphNode) => string) => ReactNode;
  /** The open report assembly: it takes the place of the inspector until closed; its nodes carry ✓ on the canvas. */
  report?: { panel: ReactNode; close: () => void; nodes: "visible" | string[] };
};
export type RelationGraphProps = Parameters<typeof RelationGraph>[0];
export type GraphCanvasProps = RelationGraphProps & { deskInput: GraphDeskInput };
/**
 * Draws the canvas of the case screen. The workspace frame (app layer) provides the canvas with the desk; without the frame the
 * case screen gets the plain canvas. So neither the case screen nor this canvas imports the desk program.
 */
export const GraphDeskCanvas = createContext<(props: GraphCanvasProps) => ReactNode>(props => <RelationGraph {...props} />);
/**
 * Интерактивная карта связей. Раскладка приходит готовой с сервера (buildGraph),
 * поэтому сайт и PDF показывают одну и ту же картину. Cytoscape грузится только в браузере.
 */
export function RelationGraph({ graph, checkId, unloadedAddresses, lang, monitorAccess, onMove, onArrangePeers, pathAction, workspace = false, branch, onPasteAddress, onRemoveAddress, toolbar, caseMenu, editControls, emptyHint, pngSource, evidenceLinks,
  connectionColors, onColorConnections, nodeViews, onEditNode, onNodeTextBlur, highlightedPath, onClearPath, initialFocus, annotations = noAnnotations, onChangeAnnotation,
  graphView, manualPositions, onRememberView, onRestorePath, renderTransferDecision, renderSnapshotPeers, snapshotSearch, desk, addressField, addressList, footer, header }: {
  /** The investigation desk of the case screen (wave G1); the report graph has none. */
  desk?: GraphDesk;
  /** Desk: the first row of the «Узлы» panel (a phone: of its sheet); `addressList` closes the panel. */
  addressField?: ReactNode;
  addressList?: ReactNode;
  /** Desk: the panels about the whole graph, shown while nothing is selected; showConnection selects a connection on the canvas. */
  footer?: (showConnection: (edge: GraphEdge) => void) => ReactNode;
  /**
   * Desk: the header row. `start` — back link, title and state pills; `end` — the main buttons of a wide screen; `narrowEnd` —
   * the one button a phone keeps. «Ещё» closes the row.
   */
  header?: { start: ReactNode; end: ReactNode; narrowEnd?: ReactNode };
  snapshotSearch?: SnapshotCanvasSearch;
  renderSnapshotPeers?: (address: string) => ReactNode;
  renderTransferDecision?: (event: import("@/lib/risk/types").TronTransferConflict) => ReactNode;
  graph: ReportGraph;
  monitorAccess?: { token?: string; url?: string; publicKey?: string };
  checkId?: string;
  unloadedAddresses?: string[];
  lang: Lang;
  workspace?: boolean;
  /** Desk: the case's state lines (draft, versions, messages); they float over the top of the canvas. */
  toolbar?: ReactNode;
  /**
   * Desk: the case's items of «Ещё» (05-app.md, г): `start` heads the list, `files` follow the PNG and SVG of the canvas, `end` is
   * last (the dangerous ones); `narrow` items show on a phone only.
   */
  caseMenu?: { start: GraphMenuItem[]; files: GraphMenuItem[]; end: GraphMenuItem[]; narrow?: GraphMenuItem[] };
  editControls?: ReactNode;
  emptyHint?: ReactNode;
  pngSource?: GraphPngSource;
  evidenceLinks?: ReadonlyMap<string, { label: string; href: string }[]>;
  branch?: {
    action: (address: string) => "show" | "load" | undefined;
    expand: (address: string) => void;
    refresh?: (address: string) => void;
    pending?: string;
  };
  onPasteAddress?: (input: string) => Promise<string | undefined>;
  onRemoveAddress?: (address: string) => boolean;
  pathAction?: (selection: GraphRouteSelection) => React.ReactNode;
  onArrangePeers?: (visible: ReportGraph, centerId: string) => boolean;
  onMove?: (id: string, position: { x: number; y: number }) => void;
  nodeViews?: CaseNodeViews;
  connectionColors?: ConnectionColors;
  onColorConnections?: (keys: string[], color?: string) => void;
  onEditNode?: (node: GraphNode, change: CaseNodeView) => void;
  onNodeTextBlur?: () => void;
  highlightedPath?: SavedCasePath;
  onClearPath?: () => void;
  initialFocus?: GraphLibraryFocus;
  annotations?: CaseAnnotation[];
  onChangeAnnotation?: (id: string, change: CaseAnnotation | null) => void;
  graphView?: CaseGraphView | null;
  manualPositions?: Readonly<Record<string, {x: number; y: number}>>;
  onRememberView?: (view: CaseGraphView | null) => void;
  onRestorePath?: (pathId?: string) => void;
}) {
  const d = getDict(lang);
  const ru = lang === "ru";
  const box = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const commandPanel = useRef<HTMLDivElement>(null);
  const commandToggle = useRef<HTMLButtonElement>(null);
  const commandId = useId();
  const nodeActions = useRef<HTMLDivElement>(null);
  const minimapId = useId();
  const toolsId = useId();
  const visibleNodeIds = useRef<ReadonlySet<string>>(new Set());
  const selectedId = useRef("");
  // Desk (05-app.md, г): the mini-map shows from the start on a wide screen; the side panels and «Переводы» fold into strips.
  const [showMinimap, setShowMinimap] = useState(workspace);
  const [panels, setPanels] = useState({ left: true, right: true, bottom: true });
  // A phone: the bottom segment «Граф · Узлы · Переводы» opens one sheet at a time; the node sheet grows from 40 % to 90 %.
  const [phoneSheet, setPhoneSheet] = useState<"" | "nodes" | "transfers">("");
  const [tallSheet, setTallSheet] = useState(false);
  // «Рамка»: a drag over an empty part of the canvas picks the nodes inside it (Shift does the same without the switch).
  const [frameMode, setFrameMode] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [showViewControls, setShowViewControls] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  // Desk: nodes picked with Shift+click or a Shift frame, for actions on several nodes at once.
  const [picked, setPicked] = useState<readonly string[]>([]);
  const fitAfterArrange = useRef(false);
  const [hiddenNodes, setHiddenNodes] = useState<ReadonlySet<string>>(() => new Set());
  const [shownTemporarily, setShownTemporarily] = useState<ReadonlySet<string>>(() => new Set());
  const connectionTable = useRef<ConnectionTableHandle>(null);
  const detailsSidebar = useRef<HTMLDivElement>(null);
  // Широкий экран: панель узла — колонка справа от холста; узкий: нижний лист в <dialog>.
  const desktop = useSyncExternalStore(subscribeDesktop, () => window.matchMedia(desktopQuery).matches, () => false);
  const transactionPanel = useRef<HTMLElement>(null);
  const addressConnections = useRef<{ open: (tab: "peers" | "notes") => void }>(null);
  const nodePanel = useRef<HTMLElement>(null);
  const nodeReturnControl = useRef<HTMLElement>(null);
  const cyRef = useRef<Core | null>(null);
  const presentation = useRef<{ views?: CaseNodeViews; labels: GraphLabelOptions; usdLabels: ReadonlyMap<string, string>; marked?: ReadonlySet<string> }>(
    { views: nodeViews, labels: graphView?.labels ?? defaultGraphLabels, usdLabels: new Map<string, string>() });
  const annotationsRef = useRef(annotations);
  const [addingAnnotation, setAddingAnnotation] = useState(false);
  const fitPeersAfterEdit = useRef<string | undefined>(undefined);
  const viewport = useRef<{ zoom: number; pan: { x: number; y: number } } | null>(null);
  const cameraRevision = useRef<number | undefined>(undefined);
  const deskPlaced = useRef(false);
  const requests = useRef(new Map<string, AbortController>());
  const expanded = useRef(new Set<string>());
  const [rendered, setRendered] = useState<{ graph: ReportGraph; core: Core }>();
  const [mapError, setMapError] = useState(false);
  const exportingImage = useRef(false);
  const [imageState, setImageState] = useState<{ format: "PNG" | "SVG"; error?: boolean }>();
  const [expandedGraph, setExpandedGraph] = useState(graph);
  const network = checkId ? expandedGraph : graph;
  const compactAddresses = useMemo(() => uniqueAddressLabels(network.nodes.flatMap(node => node.address ? [node.address] : [])), [network.nodes]);
  const focusMatches = useMemo(() => graphFocusMatches(graph, initialFocus, annotations), [graph, initialFocus, annotations]);
  const initialSelection = focusMatches.length === 1 ? focusMatches[0] : undefined;
  const [viewSettings, setViewSettings] = useState(() => graphViewSettings(graphView, 0, Boolean(initialSelection)));
  if (viewSettings.source !== graphView) setViewSettings(graphViewSettings(graphView, viewSettings.revision + 1));
  const { direction, riskOnly, individualTransfers, transferFilter, revealed, camera, revision } = viewSettings;
  const [selection, setSelection] = useState<{ id: string; peerTrail?: string[]; connectionsRequest?: number; arrow?: { to: string; invalid?: boolean }; commands?: boolean; fromNode?: string; txId?: string; scrollDetails?: boolean; returnToInspector?: boolean; found?: CanvasMatch; reveal?: string[] }>(
    () => ({ id: initialSelection?.id ?? "", found: initialSelection?.txId
      ? { kind: "transaction", id: initialSelection.id, title: initialSelection.txId, txId: initialSelection.txId } : undefined }),
  );
  const selected = selection.id;
  const keepFocusVisible = selected === initialSelection?.id;
  const [hover, setHover] = useState<{ id: string; horizontal: "left" | "right"; offsetX: number; top: number }>();
  const preview = useRef<HTMLElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const keepPreview = useCallback(() => clearTimeout(hoverTimer.current), []);
  const leavePreview = useCallback(() => {
    clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => {
      if (!preview.current?.matches(":hover, :focus-within")) setHover(undefined);
    }, 300);
  }, []);
  const [showRemaining, setShowRemaining] = useState(false);
  const [remainingLimit, setRemainingLimit] = useState(50);
  const [branches, setBranches] = useState<ReportGraph[]>([]);
  const [branchStatus, setBranchStatus] = useState<Record<string, "loading" | "ready" | "truncated" | "empty" | "error">>({});
  const storedHiddenKey = JSON.stringify(Object.keys(nodeViews ?? {}).filter(id => nodeViews?.[id].hidden).sort());
  const storedHidden = useMemo(() => new Set<string>(JSON.parse(storedHiddenKey)), [storedHiddenKey]);
  const pathElements = useMemo(() => casePathElements(network, highlightedPath), [network, highlightedPath]);
  const activeFilter = highlightedPath ? undefined : transferFilter;
  const filteredNetwork = useMemo(() => filterGraphTransfers(network, activeFilter), [network, activeFilter]);
  const assets = useMemo(() => [...new Set(network.edges.flatMap(edge => edge.kind === "transfer" && edge.asset ? [edge.asset] : []))].sort(), [network]);
  const flowDirection = highlightedPath ? "all" : direction;
  const flaggedOnly = !highlightedPath && riskOnly;
  const dateOmissions = useMemo(() => activeFilter && (activeFilter.from !== undefined || activeFilter.until !== undefined)
    ? dateFilterOmissions(filterGraph(network, flowDirection, flaggedOnly).edges, activeFilter) : undefined,
    [activeFilter, network, flowDirection, flaggedOnly]);
  const remaining = useMemo(() => {
    if (evidenceLinks) return [];
    const root = graph.nodes.find(node => node.type === "address")?.id;
    const rankings = [graph, ...branches].flatMap((source, index) => {
      const filtered = filterGraph(filterGraphTransfers(source, activeFilter), flowDirection, flaggedOnly);
      return (["USDT", "TRX"] as const).map(asset => rankTronCounterparties(filtered, asset)
        .filter(item => index === 0 || item.id !== root));
    });
    const shown = new Set(rankings.flatMap(items => items.slice(0, TRON_VISIBLE_COUNTERPARTIES).map(item => item.id)));
    const rest = new Map<string, ReturnType<typeof rankTronCounterparties>[number]>();
    for (const row of rankings.flatMap(items => items.slice(TRON_VISIBLE_COUNTERPARTIES))) {
      if (!shown.has(row.id) && !rest.has(row.id)) rest.set(row.id, row);
    }
    return [...rest.values()];
  }, [graph, branches, activeFilter, evidenceLinks, flowDirection, flaggedOnly]);
  const matchingGraph = useMemo(() => filterGraph(filteredNetwork, flowDirection, flaggedOnly), [filteredNetwork, flowDirection, flaggedOnly]);
  const matchingFlows = useMemo(() => matchingGraph.edges.filter(edge => edge.kind === "transfer"), [matchingGraph]);
  const networkNodes = useMemo(() => new Map(network.nodes.map(node => [node.id, node])), [network]);
  const previewFlow = useMemo(() => workspace ? graphFlowPreview(matchingGraph) : undefined, [workspace, matchingGraph]);
  const simpleFlow = Boolean(previewFlow && viewSettings.flowPreview && !highlightedPath && !initialFocus);
  const fullGraph = workspace && viewSettings.flowPreview === false && !highlightedPath && !initialFocus;
  const hiddenConnections = viewSettings.hiddenConnections;
  const focusedConnection = hiddenConnections.size && (selection.found?.kind === "transaction" || selection.fromNode || keepFocusVisible) ? selected : undefined;
  const visible = useMemo(() => {
    const hidden = new Set(fullGraph ? [] : remaining.filter(item => !revealed.has(item.id)).map(item => item.id));
    if (simpleFlow && previewFlow) {
      for (const id of previewFlow.peers) {
        if (revealed.has(id) || manualPositions?.[id] || nodeViews?.[id]?.pinned || !previewFlow.hidden.has(id)) hidden.delete(id);
        else hidden.add(id);
      }
    }
    for (const id of hiddenNodes) hidden.add(id);
    for (const id of storedHidden) hidden.add(id);
    for (const id of shownTemporarily) hidden.delete(id);
    for (const id of pathElements.nodes) hidden.delete(id);
    for (const id of selection.reveal ?? []) hidden.delete(id);
    if (keepFocusVisible && initialSelection) {
      for (const id of initialSelection.nodes) hidden.delete(id);
    }
    const filtered = filterGraph(visibleTronGraph(filteredNetwork, hidden), flowDirection, flaggedOnly);
    const trimmed = hiddenConnections.size ? { ...filtered, edges: filtered.edges.filter(edge => {
      const key = connectionColorKey(edge);
      return !key || !hiddenConnections.has(key) || pathElements.edges.has(edge.id) || edge.id === focusedConnection;
    }) } : filtered;
    const keep = selection.reveal;
    if (!keep?.length) return trimmed;
    const ids = new Set(trimmed.nodes.map(node => node.id));
    const isolated = matchingGraph.nodes.filter(node => keep.includes(node.id) && !hidden.has(node.id) && !ids.has(node.id));
    return isolated.length ? { ...trimmed, nodes: [...trimmed.nodes, ...isolated] } : trimmed;
  }, [fullGraph, simpleFlow, previewFlow, manualPositions, nodeViews, filteredNetwork, matchingGraph, remaining, revealed, hiddenNodes, storedHidden, shownTemporarily, pathElements, selection.reveal, keepFocusVisible, initialSelection, flowDirection, flaggedOnly, hiddenConnections, focusedConnection]);
  const ready = rendered?.graph === visible;
  const layoutFlow = useCallback((compact: boolean) => {
    const flowPositions = new Map<string, { x: number; y: number }>();
    if (simpleFlow && previewFlow) {
      const center = previewFlow.root;
      for (const left of [true, false]) {
        const side = visible.nodes.filter(n => previewFlow.peers.has(n.id) && previewFlow.left.has(n.id) === left);
        side.forEach((peer, index) => {
          const across = (index - (side.length - 1) / 2) * (compact ? 135 : 128);
          const along = (left ? -1 : 1) * (compact ? 145 : 225);
          flowPositions.set(peer.id, manualPositions?.[peer.id] ?? {
            x: center.x + (compact ? across : along), y: center.y + (compact ? along : across),
          });
        });
      }
    }
    return flowPositions;
  }, [simpleFlow, previewFlow, visible.nodes, manualPositions]);
  const labels = useMemo(() => new Map(network.nodes.map(node => [node.id, node.address ?? node.label])), [network]);
  const visibleNodes = useMemo(() => new Map(visible.nodes.map(node => [node.id, node])), [visible]);
  // Sender or recipient of the checked address. The report writes it under the node name; the desk shows it in the node panel.
  const flowRoles = useMemo(() => {
    const roles = new Map<string, string>();
    const root = simpleFlow && previewFlow ? previewFlow.root.id
      : previewFlow?.root.id ?? visible.nodes.find(n => n.type === "address")?.id;
    if (!root) return roles;
    for (const n of visible.nodes) {
      const sends = simpleFlow && previewFlow ? previewFlow.incoming.has(n.id)
        : visible.edges.some(e => e.kind === "transfer" && e.source === n.id && e.target === root);
      const receives = simpleFlow && previewFlow ? previewFlow.outgoing.has(n.id)
        : visible.edges.some(e => e.kind === "transfer" && e.source === root && e.target === n.id);
      const role = n.id === root ? (ru ? "Проверяемый адрес" : "Checked address")
        : sends && receives ? (ru ? "Оба направления" : "Both directions")
        : sends ? (ru ? "Отправитель" : "Sender") : receives ? (ru ? "Получатель" : "Recipient") : undefined;
      if (role) roles.set(n.id, role);
    }
    return roles;
  }, [simpleFlow, previewFlow, visible, ru]);
  const deskLayoutOf = desk?.layout;
  const timeOrder = desk?.order === "time";
  const arrows = useMemo(() => graphArrows(visible.edges, individualTransfers), [visible, individualTransfers]);
  const usdLabels = useMemo(() => {
    const result = new Map<string, string>();
    if (viewSettings.labels.currency !== "usd") return result;
    for (const arrow of arrows) {
      if (arrow.kind !== "transfer") continue;
      const value = connectionUsdLabel(connectionUsdEstimate(annotations, arrow), ru);
      result.set(arrow.id, transferArrowLabel(arrow, value, individualTransfers, ru));
    }
    return result;
  }, [arrows, annotations, individualTransfers, ru, viewSettings.labels.currency]);
  const connection = visible.edges.find(edge => edge.id === selected && edge.kind === "transfer");
  const txId = selection.txId ?? selection.found?.txId;
  const canvasId = individualTransfers && connection && txId ? transferArrowId(selected, txId) : selected;
  const activeEdge = canvasId === selected ? connection : arrows.find(arrow => arrow.id === canvasId);
  // Keep the requested evidence stable across inspector changes and saved graph revisions.
  type Pick = { asset: GraphEdge["asset"]; from: string; to: string; txId: string; units: string; time: number };
  const [pathPicks, setPathPicks] = useState<Pick[]>([]);
  const [pickError, setPickError] = useState<string>();
  const legs = useMemo(() => pathPicks.map(pick => {
    for (const edge of network.edges) {
      if (edge.asset !== pick.asset || edge.source !== pick.from || edge.target !== pick.to) continue;
      const tx = edge.transactions?.find(row => row.txId === pick.txId);
      const leg = tx && graphTransferLeg(edge, tx);
      if (leg?.witness.time === pick.time && leg.witness.units === pick.units) return leg;
    }
  }), [pathPicks, network]);
  const stalePath = legs.some(leg => !leg);
  const manualRoute = legs[0] && legs[1] ? joinGraphTransfers(legs[0], legs[1]).route : undefined;
  const canPickPath = Boolean(pathAction && onMove && !stalePath && pathPicks.length < 2);
  function selectArrow(id: string) {
    const arrow = arrows.find(item => item.id === id);
    if (arrow) setSelection({ id: arrow.connectionId ?? arrow.id, txId: arrow.txId });
  }
  function selectFromSearch(match: CanvasMatch, outside: boolean) {
    setHover(undefined);
    setAddingAnnotation(false);
    if (outside && !highlightedPath && (direction !== "all" || riskOnly || transferFilter)) {
      setViewSettings(current => ({ ...current, direction: "all", riskOnly: false, transferFilter: undefined,
        camera: undefined, revision: current.revision + 1 }));
    }
    const targets = match.endpoints ?? [match.id];
    const reveal = outside ? targets : targets.filter(id => selection.reveal?.includes(id));
    setSelection({ id: match.id, found: { ...match }, reveal: reveal.length ? reveal : undefined });
  }
  const activeEvidence = activeEdge && evidenceLinks?.get(selected);
  const activeNode = visibleNodes.get(selected);
  const annotationAddresses = useMemo(() => visible.nodes.flatMap(n =>
    n.address && n.id === "a:" + n.address && chainByFormat(n.address) ? [n.address] : []), [visible.nodes]);
  const arrowSource = activeNode?.address;
  const arrowTargets = useMemo(() => arrowSource && (selection.commands || selection.arrow)
    ? annotationAddresses.filter(to => canDrawHypothesis(arrowSource, to)) : [], [arrowSource, selection.commands, selection.arrow, annotationAddresses]);
  const drawingArrow = Boolean(selection.arrow);
  if (selection.arrow && (!onChangeAnnotation || !arrowSource || !arrowTargets.length || annotations.length >= CASE_ANNOTATION_LIMIT)) {
    setSelection({ id: selected });
  } else if (selection.arrow?.to && !arrowTargets.includes(selection.arrow.to)) {
    setSelection({ ...selection, arrow: { to: "" } });
  }
  function chooseArrowTarget(address?: string) {
    setSelection(current => {
      if (!current.arrow) return current;
      return { ...current, arrow: address && arrowTargets.includes(address) ? { to: address } : { ...current.arrow, invalid: true } };
    });
  }
  useEffect(() => {
    const cy = rendered?.core;
    if (!drawingArrow || !cy || cy.destroyed()) return;
    cy.batch(() => {
      for (const to of arrowTargets) cy.getElementById("a:" + to).addClass("arrow-candidate");
      if (selection.arrow?.to) cy.getElementById("a:" + selection.arrow.to).addClass("arrow-destination");
    });
    return () => { if (!cy.destroyed()) cy.elements(".arrow-candidate").removeClass("arrow-candidate arrow-destination"); };
  }, [drawingArrow, rendered, arrowTargets, selection.arrow?.to]);
  const pickArrowOnCanvas = useEffectEvent((address?: string) => {
    if (!drawingArrow) return false;
    chooseArrowTarget(address);
    return true;
  });
  const assessments = useMemo(() => new Map(visible.assessments?.map(item => [item.address, item])), [visible.assessments]);
  const activeAnnotation = annotations.find(item => annotationNodeId(item.id) === selected);
  const reference = activeAnnotation?.transfer;
  const referencedEdge = reference && network.edges.find(edge => edge.kind === "transfer" && edge.asset === reference.asset &&
    edge.source === "a:" + reference.from && edge.target === "a:" + reference.to && edge.transactions?.some(tx => tx.txId === reference.txId));
  const activeNodeId = activeNode?.id;
  const previousPeerId = selection.peerTrail?.at(-1);
  const categories = useMemo(() => observationsByPeer(network.categoryObservations ?? []), [network.categoryObservations]);
  const hoveredNode = hover ? visibleNodes.get(hover.id) : undefined;
  const hoveredArrow = hover && !hoveredNode ? arrows.find(edge => edge.kind === "transfer" && edge.id === hover.id) : undefined;
  const previousNode = selection.fromNode ? visibleNodes.get(selection.fromNode) : undefined;
  const inspectorNode = activeNode ?? (activeEdge ? previousNode : undefined);
  useEffect(() => {
    if (selection.connectionsRequest && activeNodeId) addressConnections.current?.open("peers");
  }, [selection.connectionsRequest,activeNodeId]);
  const activeTransfers = useMemo(() => inspectorNode && graphNodeTransfers(inspectorNode.id, visible.edges), [inspectorNode, visible]);
  function openNodeTransfer(edge: GraphEdge, hash: string) {
    setSelection({ id: edge.id, txId: hash, fromNode: activeNodeId, scrollDetails: true,
      reveal: [edge.source, edge.target],
      found: { kind: "transaction", id: edge.id, title: hash, txId: hash } });
  }
  const hoveredTransfers = useMemo(() => hoveredNode && graphNodeTransfers(hoveredNode.id, visible.edges), [hoveredNode, visible]);
  const activeView = inspectorNode ? nodeViews?.[inspectorNode.id] : undefined;
  const colorKey = activeEdge && connectionColorKey(activeEdge);
  const activeUsd = activeEdge && connectionUsdEstimate(annotations, activeEdge);
  const hoveredUsd = hoveredArrow && connectionUsdEstimate(annotations, hoveredArrow);
  const showUsd = viewSettings.labels.currency === "usd";
  const selectedColor = colorKey && connectionColors?.[colorKey];
  useEffect(() => {
    const cy = rendered?.core;
    if (!cy || cy.destroyed()) return;
    cy.batch(() => {
      cy.edges("[colorKey]").forEach(edge => {
        const color = connectionColors?.[edge.data("colorKey")];
        if (color) edge.data("analystColor", color);
        else if (edge.data("analystColor")) edge.removeData("analystColor");
      });
    });
  }, [rendered, connectionColors]);
  useEffect(() => {
    const cy = rendered?.core;
    if (!cy || cy.destroyed() || !picked.length) return;
    cy.batch(() => { for (const id of picked) cy.getElementById(id).addClass("desk-picked"); });
    return () => { if (!cy.destroyed()) cy.nodes(".desk-picked").removeClass("desk-picked"); };
  }, [rendered, picked]);
  const storedHiddenNodes = network.nodes.filter(node => storedHidden.has(node.id));
  const viewLimit = Boolean(!activeView && Object.keys(nodeViews ?? {}).length >= CASE_LIMITS.nodeViews);

  // The open report assembly marks its nodes with ✓: «все, кроме скрытых» is every node on the canvas.
  const reportChoice = desk?.report?.nodes;
  const reportNodes = useMemo(() => reportChoice && new Set(reportChoice === "visible" ? visible.nodes.map(node => node.id) : reportChoice),
    [reportChoice, visible.nodes]);
  useEffect(() => {
    presentation.current = { views: nodeViews, labels: viewSettings.labels, usdLabels, marked: reportNodes };
    if (cyRef.current) applyGraphLabels(cyRef.current, nodeViews, viewSettings.labels, usdLabels, reportNodes);
  }, [nodeViews, viewSettings.labels, usdLabels, reportNodes]);

  useEffect(() => {
    const cy = rendered?.core;
    if (!cy || !workspace || cy.destroyed()) return;
    if (viewSettings.labels.amounts !== "auto" || (simpleFlow && cy.edges().length <= 4)) {
      cy.edges(".crowded-label, .auto-amount").removeClass("crowded-label auto-amount");
      return;
    }
    let frame = 0;
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!cy.destroyed()) spaceTransferLabels(cy);
      });
    };
    const events = "select unselect dragfree add remove data resize zoom";
    cy.on(events, schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      cy.off(events, schedule);
    };
  }, [rendered, workspace, viewSettings.labels.amounts, simpleFlow]);

  useEffect(() => {
    annotationsRef.current = annotations;
    if (cyRef.current) syncAnnotations(cyRef.current, annotations, Boolean(onChangeAnnotation), ru);
  }, [annotations, onChangeAnnotation, ru]);

  const selectAnnotation = useCallback((id: string) => {
    setAddingAnnotation(false);
    setHover(undefined);
    setSelection({ id: annotationNodeId(id) });
  }, []);

  const focusSelection = useCallback((cy: Core, id: string) => {
    const target = canvasElementsForId(cy, id);
    cy.batch(() => {
      cy.$(":selected").unselect();
      cy.elements(".graph-context").removeClass("graph-context");
      if (target.empty()) return;
      target.select();
      if (!workspace) return;
      const edge = target.edges();
      const node = target.nodes();
      const focus = edge.nonempty() ? edge.union(edge.connectedNodes())
        : node.connectedEdges().nonempty() ? node.closedNeighborhood() : null;
      if (focus) cy.elements().difference(focus.union(cy.elements(".graph-path, .case-annotation, .desk-group"))).addClass("graph-context");
    });
  }, [workspace]);

  const removeFromCase = activeNode?.type === "address" && Boolean(onRemoveAddress);
  const canDismiss = Boolean(activeNode?.address && (removeFromCase ||
    (activeNode.type !== "address" && (onEditNode ? !viewLimit && !activeView?.hidden : !nodeViews))));
  const branchAction = activeNode?.address ? branch?.action(activeNode.address) : undefined;
  const expandAddressLabel = branchAction === "show"
    ? (ru ? "Показать сохранённые связи" : "Show saved connections")
    : (ru ? "Раскрыть переводы адреса" : "Expand address transfers");

  const positionNodeAction = useCallback((cy: Core) => {
    const actions = nodeActions.current;
    if (!actions) return;
    const node = cy.getElementById(selectedId.current);
    if (!node.isNode()) return;
    const { x, y } = node.renderedPosition();
    const radius = node.renderedOuterHeight() / 2;
    // Once the wallet is smaller than a legible icon, keep its actions at the canvas edge.
    const docked = radius < 8;
    const diameter = docked ? 14 : Math.min(15, Math.max(6, radius * 0.54));
    actions.toggleAttribute("data-docked", docked);
    const size = diameter.toFixed(1) + "px";
    if (actions.style.getPropertyValue("--node-action-size") !== size) actions.style.setProperty("--node-action-size", size);
    const halfWidth = actions.offsetWidth / 2;
    const halfHeight = actions.offsetHeight / 2;
    actions.style.visibility = x < 0 || y < 0 || x > cy.width() || y > cy.height() ? "hidden" : "visible";
    const actionX = docked ? halfWidth + 8 : Math.max(halfWidth, Math.min(cy.width() - halfWidth, x));
    actions.style.left = `${actionX}px`;
    const gap = 3;
    const above = y - radius - halfHeight - gap;
    const actionY = docked ? cy.height() - halfHeight - 8 : above < halfHeight + gap ? Math.min(cy.height() - halfHeight - gap, y + radius + halfHeight + gap) : above;
    actions.style.top = `${actionY}px`;
    const panel = commandPanel.current;
    if (panel) {
      const height = panel.offsetHeight;
      const below = actionY + halfHeight + gap;
      const panelY = below + height <= cy.height() - 4 ? below : actionY - halfHeight - gap - height;
      panel.style.left = `${Math.max(4, Math.min(cy.width() - panel.offsetWidth - 4, actionX - halfWidth))}px`;
      panel.style.top = `${Math.max(4, Math.min(cy.height() - height - 4, panelY))}px`;
      panel.style.visibility = actions.style.visibility;
    }
  }, []);

  const commandsOpen = Boolean(workspace && activeNode?.address && selection.commands);
  useEffect(() => {
    const panel = commandPanel.current;
    if (!commandsOpen || !panel) return;
    selectedId.current = activeNodeId ?? "";
    if (cyRef.current) positionNodeAction(cyRef.current);
    panel.querySelector("button")?.focus({ preventScroll: true });
    const resize = new ResizeObserver(() => { if (cyRef.current) positionNodeAction(cyRef.current); });
    resize.observe(panel);
    function outside(event: PointerEvent | FocusEvent) {
      const target = event.target;
      if (target instanceof Node && !panel?.contains(target) && !nodeActions.current?.contains(target)) {
        setSelection(value => value.commands ? { ...value, commands: false } : value);
      }
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    return () => {
      resize.disconnect();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
    };
  }, [commandsOpen, activeNodeId, positionNodeAction]);

  useEffect(() => {
    selectedId.current = canvasId;
    const cy = cyRef.current;
    if (!cy) return;
    focusSelection(cy, canvasId);
    const node = cy.getElementById(selected);
    if (workspace && node.isNode()) {
      const { x, y } = node.renderedPosition();
      if (x < 0 || y < 0 || x > cy.width() || y > cy.height()) cy.center(node);
    }
    positionNodeAction(cy);
  }, [selected, canvasId, focusSelection, positionNodeAction, workspace, branchAction, canDismiss, commandsOpen, drawingArrow]);

  useEffect(() => {
    const cy = rendered?.core;
    if (!cy || !ready || !selection.found || cy.destroyed()) return;
    const item = canvasElementsForId(cy, canvasId);
    if (item.empty()) return;
    if (item.isEdge()) {
      const endpoints = item.union(item.connectedNodes());
      cy.fit(endpoints, cy.width() < 500 ? 32 : 65);
      if (cy.zoom() > 1.5) cy.zoom(1.5);
      cy.center(endpoints);
    } else {
      if (cy.zoom() < 0.8) cy.zoom(0.9);
      cy.center(item);
    }
  }, [selection.found, canvasId, rendered, ready]);

  useEffect(() => {
    if (workspace && selected && window.matchMedia("(min-width: 1024px)").matches) detailsSidebar.current?.scrollTo({ top: 0 });
  }, [workspace, selected, txId]);

  useEffect(() => {
    const panel = transactionPanel.current;
    if (!activeEdge || !panel || (selection.found && !selection.scrollDetails)) return;
    if (selection.fromNode) panel.focus({ preventScroll: true });
    if (!workspace || window.matchMedia("(max-width: 1023px)").matches) panel.scrollIntoView({ block: "nearest" });
  }, [activeEdge, selection.fromNode, selection.found, selection.scrollDetails, workspace]);

  useEffect(() => {
    const panel = nodePanel.current;
    if (!activeNodeId || !selection.scrollDetails || !panel) return;
    const origin = nodeReturnControl.current;
    if (selection.returnToInspector && origin && panel.contains(origin) && origin.getClientRects().length) {
      origin.focus({ preventScroll: true });
      origin.scrollIntoView({ block: "nearest", behavior: "instant" });
      return;
    }
    if (!workspace) return;
    panel.focus({ preventScroll: true });
    if (window.matchMedia("(max-width: 1023px)").matches) panel.scrollIntoView({ block: "start", behavior: "instant" });
  }, [activeNodeId, selection.scrollDetails, selection.returnToInspector, workspace]);

  // Панель выбранного узла, связи, аннотации или пути. На телефоне это нижний лист: открывается кнопкой «Детали»
  // или переходом внутри панели и закрывается без снятия выбора.
  const activeGroup = desk && selected.startsWith("group:") ? selected.slice("group:".length) : undefined;
  const pickedNodes = desk ? picked.flatMap(id => visibleNodes.get(id) ?? []) : [];
  const assembly = desk?.report;
  const hasDetails = Boolean(assembly || activeNode || activeEdge || activeAnnotation || addingAnnotation || pathPicks.length || activeGroup || pickedNodes.length);
  // A phone: a selection opens the inspector sheet at 40 % of the screen over the live canvas; the report assembly is the same sheet.
  const sheet = workspace && !desktop;

  useEffect(() => {
    if (!hover) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (preview.current?.contains(document.activeElement)) box.current?.focus({ preventScroll: true });
      setHover(undefined);
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [hover]);

  const fitGraph = useCallback((cy = cyRef.current) => {
    if (!cy || cy.elements().empty()) return;
    cy.fit(undefined, cy.width() < 500 ? 24 : 55);
    const maxInitialZoom = workspace ? 1.3 : 2.5;
    if (cy.zoom() > maxInitialZoom) {
      cy.zoom(maxInitialZoom);
      cy.center();
    }
  }, [workspace]);

  const frameGraph = useCallback((cy = cyRef.current) => {
    fitGraph(cy);
    const readable = cy && cy.width() < 500 ? 0.5 : 0.8;
    if (!cy || !workspace || cy.zoom() >= readable) return;
    if (timeOrder) {
      // «По времени»: the time line from its first column at a readable size; later columns are a pan away.
      const box = cy.elements().boundingBox();
      const pad = cy.width() < 500 ? 24 : 55;
      // The dates sit at the top, below the buttons that float over the canvas.
      const top = cy.width() < 500 ? 64 : 84;
      cy.zoom(readable);
      cy.pan({ x: pad - box.x1 * readable, y: (box.y2 - box.y1) * readable <= cy.height() - top - pad
        ? Math.max(top - box.y1 * readable, cy.height() / 2 - (box.y1 + box.y2) / 2 * readable) : top - box.y1 * readable });
      return;
    }
    if (fullGraph) return;
    const selected = cy.getElementById(selectedId.current);
    const focus = selected.isNode() ? selected : cy.nodes('node[type = "address"]').first();
    if (focus.empty()) return;
    cy.zoom(1);
    cy.center(focus);
  }, [fitGraph, workspace, fullGraph, timeOrder]);


  useEffect(() => {
    const cy = rendered?.core;
    const element = box.current;
    if (!cy || cy.destroyed() || !element || !ready) return;
    let width = element.clientWidth;
    let height = element.clientHeight;
    const resize = new ResizeObserver(() => {
      if (element.clientWidth === width && element.clientHeight === height) return;
      const liveCamera = camera && captureGraphCamera(cy.pan(), cy.zoom(), width, height);
      const layoutChanged = workspace && (width < narrowCanvasWidth) !== (element.clientWidth < narrowCanvasWidth);
      width = element.clientWidth;
      height = element.clientHeight;
      cy.resize();
      if (layoutChanged) {
        cy.elements().toggleClass("narrow-graph", width < narrowCanvasWidth);
        if (!deskPlaced.current) for (const [id, point] of layoutFlow(width < narrowCanvasWidth)) cy.getElementById(id).position(point);
        applyGraphLabels(cy, presentation.current.views, presentation.current.labels, presentation.current.usdLabels, presentation.current.marked);
      }
      if (liveCamera) cy.viewport(restoreGraphCamera(liveCamera, width, height));
      else frameGraph(cy);
    });
    resize.observe(element);
    return () => resize.disconnect();
  }, [rendered, ready, frameGraph, camera, workspace, layoutFlow]);

  useEffect(() => {
    if (!workspace || camera || initialFocus) return;
    const frame = requestAnimationFrame(() => {
      cyRef.current?.resize();
      frameGraph();
    });
    return () => cancelAnimationFrame(frame);
  }, [frameGraph, workspace, camera, initialFocus]);

  // Desk: the capsule shows the zoom; «Рамка» turns a drag on the empty canvas from panning into a frame that picks nodes.
  useEffect(() => {
    const cy = rendered?.core;
    if (!cy || cy.destroyed() || !workspace) return;
    const update = () => setZoomLevel(cy.zoom());
    update();
    cy.on("zoom", update);
    return () => { if (!cy.destroyed()) cy.off("zoom", update); };
  }, [rendered, workspace]);
  useEffect(() => {
    const cy = rendered?.core;
    if (cy && !cy.destroyed()) cy.userPanningEnabled(!frameMode);
  }, [rendered, frameMode]);

  useEffect(() => {
    const pending = requests.current;
    return () => pending.forEach(request => request.abort());
  }, []);

  const openAddress = useCallback(async (address: string) => {
    if (!checkId || !canExpandAddress(graph, address) || expanded.current.has(address) || requests.current.has(address)) return;
    const controller = new AbortController();
    requests.current.set(address, controller);
    setBranchStatus(status => ({ ...status, [address]: "loading" }));
    try {
      const response = await fetch(`/api/graph/${encodeURIComponent(checkId)}/neighbors`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("Graph expansion failed");
      const { graph: branch, truncated }: { graph: ReportGraph; truncated: boolean } = await response.json();
      const rootId = graph.nodes.find(node => node.type === "address")?.id;
      const hasNeighbors = branch.edges.some(edge => edge.kind === "transfer" && edge.source !== rootId && edge.target !== rootId);
      if (hasNeighbors || branch.indexedHistory?.length || branch.assessments?.length) {
        if (hasNeighbors) viewport.current = null;
        setExpandedGraph(current => expandGraph(current, branch, address));
        if (hasNeighbors) setBranches(previous => [...previous, branch]);
      }
      expanded.current.add(address);
      setBranchStatus(status => ({ ...status, [address]: truncated ? "truncated" : hasNeighbors ? "ready" : "empty" }));
    } catch {
      if (!controller.signal.aborted) setBranchStatus(status => ({ ...status, [address]: "error" }));
    } finally {
      if (requests.current.get(address) === controller) requests.current.delete(address);
    }
  }, [graph, checkId]);

  const selectNode = useCallback((node: GraphNode, scrollDetails = false) => {
    setHover(undefined);
    setSelection({ id: node.id, scrollDetails });
    if (node.address) void openAddress(node.address);
  }, [openAddress]);
  // Desk: Shift+click adds or removes one node, a Shift frame adds the nodes inside it. A pick replaces the single selection.
  const pickNodes = useCallback((ids: string[], toggle: boolean) => {
    // A node open in the panel becomes the first pick.
    const open = visibleNodes.has(selectedId.current) ? selectedId.current : undefined;
    setHover(undefined);
    setPicked(current => {
      const next = new Set(current.length || !open ? current : [open]);
      for (const id of ids) {
        if (toggle && next.has(id)) next.delete(id);
        else next.add(id);
      }
      return [...next];
    });
    setSelection(current => current.id ? { id: "" } : current);
    // Cytoscape selects the tapped node after the tap; the pick ring shows the pick instead.
    setTimeout(() => {
      const cy = cyRef.current;
      if (cy && !cy.destroyed()) cy.$(":selected").unselect();
    });
  }, [visibleNodes]);

  useEffect(() => {
    let cy: Core | null = null;
    let cancelled = false;

    const edgeLabel = (e: GraphEdge) => {
      if (e.kind === "transfer") {
        const hasAmount = e.asset && (e.volume !== undefined || e.volumeUnits !== undefined);
        const amount = hasAmount ? `${edgeAmount(e, d.locale)} ${e.asset}` : "—";
        return transferArrowLabel(e, amount, individualTransfers, ru);
      }
      if (e.kind === "owner") return d.graph.owner;
      if (e.kind === "wallet") return "";
      return d.entity.link[e.kind][e.direction ?? "out"];
    };

    import("cytoscape").then(({ default: cytoscape }) => {
      if (cancelled || !box.current) return;
      const compact = workspace && box.current.clientWidth < narrowCanvasWidth;
      // Цвета холста — из палитры; шрифт — Inter страницы (next/font прячет имя семейства за переменной).
      const sans = canvasFontFamily(box.current);
      const riskColor = { high: GRAPH.riskHigh, medium: GRAPH.riskMedium, low: GRAPH.riskLow, none: GRAPH.nodeFill };
      const maxByAsset = new Map<GraphEdge["asset"], number>();
      for (const edge of arrows) {
        maxByAsset.set(edge.asset, Math.max(maxByAsset.get(edge.asset) ?? Number.EPSILON, edge.volume ?? 0));
      }

      const flowPositions = layoutFlow(compact);
      const columnRoot = previewFlow?.root.id ?? visible.nodes.find(n => n.type === "address")?.id;
      const columnFlat = !simpleFlow ? columnPositions(visible.nodes, visible.edges, columnRoot) : undefined;
      // На узком экране поток идёт сверху вниз: отправители сверху, получатели снизу.
      const columnVertical = box.current.clientWidth < 640;
      const columnOrigin = visible.nodes.find(n => n.id === columnRoot) ?? { x: 0, y: 0 };
      const columnPos = columnFlat && new Map([...columnFlat].map(([id, p]) => [id, columnVertical
        ? { x: columnOrigin.x + p.y * 1.25, y: columnOrigin.y + p.x * 0.8 } : { x: columnOrigin.x + p.x, y: columnOrigin.y + p.y }]));
      const placed = (id: string) => {
        const node = visibleNodes.get(id);
        return flowPositions.get(id) ?? manualPositions?.[id] ?? columnPos?.get(id) ?? (node ? { x: node.x, y: node.y } : { x: 0, y: 0 });
      };
      // The desk's places (time columns, group bands) hold unless the analyst dragged the node afterwards.
      const place = (id: string, time?: Point) => time ? manualPositions?.[id] ?? time : placed(id);
      const deskLayout = deskLayoutOf?.({ nodes: visible.nodes, edges: visible.edges, rootId: columnRoot,
        origin: columnRoot ? placed(columnRoot) : { x: 0, y: 0 }, place });
      deskPlaced.current = Boolean(deskLayout?.positions);
      cy = cytoscape({
        container: box.current,
        elements: [
          // Desk boxes come first: a node names its group's box as its parent.
          ...(deskLayout ? [
            ...deskLayout.parents.map(group => ({ data: { id: group.id, deskGroup: group.group, canvasLabel: group.label, color: group.color, desk: true },
              classes: "desk-group", grabbable: false })),
            ...deskLayout.collapsed.map(group => ({ data: { id: group.id, deskGroup: group.group, canvasLabel: group.label, color: group.color, desk: true },
              position: group.position, classes: "desk-group-node", grabbable: false })),
            ...(deskLayout.headers ?? []).map(header => ({ data: { id: header.id, canvasLabel: header.label, color: GRAPH.canvas, desk: true },
              position: { x: header.x, y: header.y }, classes: "desk-time-header", selectable: false, grabbable: false })),
          ] : []),
          ...visible.nodes.filter(n => !deskLayout?.closedBy.has(n.id)).map(n => {
            const assessment = n.address ? assessments.get(n.address) : undefined;
            const network = n.address && n.type !== "entity" ? assessment?.chain ?? chainByFormat(n.address) : undefined;
            const observations = workspace && n.address ? categories.get(n.id) : undefined;
            const recorded = observations && categoryPriority.filter(category => observations.some(item => item.category === category));
            const primary = recorded?.[0];
            const scoreLabel = assessment?.score != null
              ? `${workspace ? "" : chainLabel(assessment.chain) + " · "}${assessment.score}/100` : "";
            return {
              // The report writes the role under the name; the desk keeps it for the node panel and the legend.
              data: { id: n.id, flowRole: workspace ? undefined : flowRoles.get(n.id), address: n.address, network, label: n.label, compactAddress: n.address && compactAddresses.get(n.address), sourceLabel: n.address && n.label === shortAddr(n.address) ? compactAddresses.get(n.address) ?? n.label : n.label, scoreLabel,
                categoryIcon: primary && graphCategoryBadge(primary),
                categoryNetworkIcon: primary && graphCategoryBadge(primary, network),
                canvasLabel: n.label, type: n.type,
                // Значок вида внутри круга: на серой заливке (нет сигналов или вид «колонки») — тёмный, на цвете риска — светлый.
                glyph: n.type === "entity" ? undefined : graphKindGlyph(n.type, Boolean(columnPos) || n.risk === "none"),
                color: riskColor[n.risk], risk: n.risk, labelWidth: Math.max(40, n.label.length * 7),
                parent: deskLayout?.parentOf.get(n.id), ring: deskLayout?.rings.get(n.id) },
              position: place(n.id, deskLayout?.positions?.get(n.id)),
              classes: [pathElements.nodes.has(n.id) && "graph-path", columnPos && network && "graph-network-badge"].filter(Boolean).join(" ") || undefined,
            };
          }),
          ...arrows.flatMap(e => {
            const ends = deskLayout ? deskLayout.rewire(e) : e;
            if (!ends) return [];
            const text = edgeLabel(e);
            return [{
              data: {
                id: e.id, colorKey: connectionColorKey(e), connectionId: e.connectionId ?? e.id, txId: e.txId,
                source: ends.source,
                target: ends.target,
                kind: e.kind,
                direction: e.direction,
                label: text, defaultLabel: text, amountLabel: e.kind === "transfer" ? text : undefined,
                // в виде «поток» сумма стоит у дальнего от проверяемого адреса конца стрелки, чтобы подписи не сходились в центре
                labelAt: columnPos && e.kind === "transfer" ? e.source === columnRoot ? "target" : e.target === columnRoot ? "source" : "mid" : undefined,
                w: simpleFlow && e.kind === "transfer" ? 2.6 : e.volume ? 1.5 + 5 * Math.sqrt(e.volume / maxByAsset.get(e.asset)!) : 1.5,
              },
              classes: pathElements.edges.has(e.connectionId ?? e.id) && (!e.txId || highlightedPath?.hops.some(hop =>
                hop.txId.toLowerCase() === e.txId?.toLowerCase() && "a:" + hop.from === e.source && "a:" + hop.to === e.target))
                ? "graph-path" : undefined,
            }];
          }),
        ],
        layout: { name: "preset" },
        // Desk: a Shift frame picks several nodes (with panning on, cytoscape needs a modifier key for the frame).
        boxSelectionEnabled: Boolean(deskLayoutOf),
        autoungrabify: !checkId && !onMove && !onChangeAnnotation,
        minZoom: workspace ? MIN_CASE_ZOOM : 0.3,
        maxZoom: 2.5,
        style: [
          {
            selector: "node",
            style: {
              "background-color": "data(color)",
              "border-width": 2,
              "border-color": GRAPH.nodeBorder,
              label: "data(canvasLabel)",
              color: GRAPH.label,
              "font-family": sans,
              "font-size": workspace ? 14 : 13,
              // Подпись мельче 11 px на экране не рисуется: при малом масштабе остаются узлы и стрелки.
              "min-zoomed-font-size": 11,
              "text-valign": "bottom",
              "text-margin-y": 6,
              // The desk: two lines at most (the name, then the score), spaced so the first line stays inside its label box.
              // The public report keeps its own label spacing.
              ...(workspace ? { "line-height": 1.25, "text-background-padding": "3px" } : {}),
              "text-outline-color": GRAPH.labelBg,
              "text-outline-width": 3,
              width: workspace ? 32 : 24,
              height: workspace ? 32 : 24,
            },
          },
          { selector: "node.narrow-graph", style: { width: 40, height: 40, "font-size": 21 } },
          { selector: "node[glyph]", style: { "background-image": "data(glyph)", "background-width": "58%", "background-height": "58%" } },
          { selector: "node.graph-network-badge", style: { "background-width": "80%", "background-height": "35%" } },
          { selector: 'node.graph-network-badge[network = "tron"]', style: { "background-image": graphNetworkBadges.tron } },
          { selector: 'node.graph-network-badge[network = "bitcoin"]', style: { "background-image": graphNetworkBadges.bitcoin } },
          { selector: "node.graph-category-icon", style: { "background-image": "data(icon)", "background-width": "100%", "background-height": "100%" } },
          { selector: "node[address]", style: { "text-wrap": "wrap", "text-overflow-wrap": "anywhere", "text-max-width": "260px" } },
          { selector: 'node[type = "address"]', style: { width: 46, height: 46, "border-width": 4, "border-color": PALETTE.ink, "font-size": workspace ? 16 : 14, "font-weight": 600 } },
          { selector: "node[address].narrow-graph", style: { "text-max-width": "280px" } },
          { selector: 'node[type = "address"].narrow-graph', style: { width: 54, height: 54, "font-size": 23 } },
          { selector: 'node[type = "wallet"][risk = "high"]', style: { "border-color": GRAPH.riskHigh } },
          {
            selector: 'node[type = "entity"]',
            style: {
              shape: "round-rectangle",
              width: "data(labelWidth)",
              height: 30,
              padding: "10px",
              "text-valign": "center",
              "text-margin-y": 0,
              "font-size": 12,
              "font-weight": 600,
              "background-color": PALETTE.surface,
              "border-color": GRAPH.entity,
              "text-outline-width": 0,
            } as never, // padding есть в Cytoscape, но нет в его типах
          },
          { selector: 'node[type = "entity"][risk = "high"]', style: { "border-color": GRAPH.riskHigh, "border-width": 3 } },
          { selector: "node.case-annotation", style: {
            label: "data(label)",
            shape: "round-rectangle", width: "data(cardWidth)", height: "data(cardHeight)",
            "background-color": RISK.medium.tint, "border-color": RISK.medium.fill, "border-width": 1,
            "text-valign": "center", "text-margin-y": 0, "text-outline-width": 0,
            // syncAnnotations wraps the lines itself; the padding keeps the first line inside the label box.
            "text-wrap": "wrap", "text-max-width": "240px", "line-height": 1.3, "text-background-padding": "4px",
            "font-size": 15, "font-weight": 500, "z-index": 12,
          } },
          {
            selector: "edge",
            style: {
              width: "data(w)",
              "line-color": GRAPH.edge,
              "curve-style": "bezier",
              label: "data(label)",
              "font-family": sans,
              "font-size": workspace ? 13 : 12,
              // Суммы на стрелках при малом масштабе скрываются.
              "min-zoomed-font-size": 11,
              color: PALETTE.inkSoft,
              "text-background-color": GRAPH.labelBg,
              "text-background-opacity": 0.9,
              "text-background-padding": "2px",
              "text-rotation": "autorotate",
            },
          },
          { selector: "edge.narrow-graph", style: { "font-size": 20 } },
          { selector: "edge.case-hypothesis", style: { "line-style": "dashed", "line-color": GRAPH.path, color: GRAPH.path,
            "target-arrow-shape": "vee", "target-arrow-color": GRAPH.path, "curve-style": "unbundled-bezier", "control-point-distances": [38] } },
          { selector: 'edge[kind = "owner"]', style: { "line-color": GRAPH.riskHigh, width: 2.5, "line-style": "dashed", color: GRAPH.label } },
          { selector: 'edge[kind = "wallet"]', style: { "line-color": GRAPH.riskHigh, width: 1.5, "line-style": "dotted" } },
          { selector: 'edge[kind = "transfer"]', style: { "target-arrow-shape": "triangle", "target-arrow-color": simpleFlow ? GRAPH.edge : GRAPH.outflow, "line-color": simpleFlow ? GRAPH.edge : GRAPH.outflow, "arrow-scale": simpleFlow ? 1.5 : 1, "overlay-padding": 8 } },
          { selector: 'edge[kind = "transfer"][direction = "in"]', style: { "target-arrow-color": GRAPH.edge, "line-color": GRAPH.edge } },
          { selector: 'edge[kind][kind != "transfer"][kind != "owner"][kind != "wallet"]', style: { "line-color": GRAPH.nodeFill, "target-arrow-shape": "triangle", "target-arrow-color": GRAPH.nodeBorder, "arrow-scale": 0.8 } },
          ...(simpleFlow ? [
            { selector: "node[address]", style: { "font-size": 14 } },
            { selector: "node[address].narrow-graph", style: { "font-size": 13, "text-valign": "center", "text-halign": "right", "text-margin-x": 7, "text-margin-y": 0 } },
            { selector: 'edge[kind = "transfer"]', style: { "control-point-step-size": 85, "text-rotation": "none", "font-weight": 500 } },
            { selector: 'edge.narrow-graph[kind = "transfer"]', style: { "font-size": 12 } },
          ] as const : []),
          { selector: "edge.auto-amount", style: { "text-rotation": "none", "font-size": "data(autoAmountSize)",
            "text-events": "yes", "z-index": 2, "text-margin-x": (edge: EdgeSingular) => edge.data("autoAmountX"), "text-margin-y": (edge: EdgeSingular) => edge.data("autoAmountY") } },
          { selector: "edge.crowded-label", style: { "text-opacity": 0, "text-events": "no", "z-index": 0 } },
          { selector: ".graph-context", style: { opacity: 0.26 } },
          { selector: "node.graph-note", style: { "text-background-color": PALETTE.surface2, "text-background-opacity": 1, "text-background-padding": "4px" } },
          { selector: "node.graph-pinned", style: { "border-width": 4, "border-style": "double", "border-color": PALETTE.ink } },
          { selector: "node.graph-path", style: { opacity: 1, "border-color": GRAPH.path, "border-width": 4 } },
          { selector: "edge.graph-path", style: { opacity: 1, "line-color": GRAPH.path, "target-arrow-color": GRAPH.path, color: GRAPH.label, "z-index": 10 } },
          { selector: "node.arrow-candidate", style: { opacity: 1 } },
          { selector: "node.arrow-destination", style: { "overlay-color": GRAPH.path, "overlay-padding": 8, "overlay-opacity": 0.3 } },
          { selector: "node:selected", style: { "overlay-color": GRAPH.selected, "overlay-opacity": 0.24, "border-color": GRAPH.selected } },
          { selector: "node[address]:selected", style: selectedAddressHalo },
          { selector: 'edge[kind = "transfer"]:selected', style: { "line-color": GRAPH.path, "target-arrow-color": GRAPH.path, color: GRAPH.label, "overlay-opacity": 0.12 } },
          { selector: "edge[analystColor]", style: { "line-color": "data(analystColor)", "target-arrow-color": "data(analystColor)" } },
          { selector: "edge[analystColor].graph-path", style: { "overlay-color": GRAPH.path, "overlay-opacity": 0.35, "overlay-padding": 4 } },
          ...(!simpleFlow ? [
            // Вид «колонки»: серые круглые узлы с кольцом цвета риска, подпись под узлом, плавные стрелки с суммой.
            { selector: "node[address]", style: { "background-color": GRAPH.nodeFill, "border-width": 3, "border-color": GRAPH.nodeBorder, width: workspace ? 44 : 38, height: workspace ? 44 : 38,
              color: GRAPH.label, "text-outline-width": 0, "text-background-color": GRAPH.labelBg, "text-background-opacity": 0.92, "text-background-padding": workspace ? "3px" : "2px",
              "font-size": workspace ? 13 : 12, "font-weight": 500, "text-margin-y": 7, "line-height": workspace ? 1.25 : 1.2 } },
            { selector: 'node[type = "address"]', style: { width: workspace ? 62 : 56, height: workspace ? 62 : 56, "border-width": 6, "border-color": PALETTE.ink, "font-weight": 600, "font-size": workspace ? 15 : 13 } },
            { selector: 'node[risk = "high"]', style: { "border-color": GRAPH.riskHigh, "border-width": 4 } },
            { selector: 'node[risk = "medium"]', style: { "border-color": GRAPH.riskMedium, "border-width": 4 } },
            { selector: 'node[risk = "low"]', style: { "border-color": GRAPH.riskLow } },
            { selector: 'node[type = "entity"]', style: { "background-color": PALETTE.surface, "border-color": GRAPH.entity, color: GRAPH.label, "border-width": 2 } },
            // Как в режиме «поток»: одиночный перевод — прямая стрелка, встречные — две дуги, сумма на линии
            { selector: 'edge[kind = "transfer"]', style: { "curve-style": "bezier", "control-point-step-size": 70,
              "line-color": GRAPH.edge, "target-arrow-color": GRAPH.edge, "target-arrow-shape": "triangle", "arrow-scale": 1.4,
              color: GRAPH.label, "font-size": workspace ? 13 : 12, "font-weight": 500, "text-rotation": "none",
              "text-background-color": GRAPH.labelBg, "text-background-opacity": 0.92, "text-background-padding": "2px", "text-border-width": 0 } },
            { selector: 'edge[kind = "transfer"][direction = "in"]', style: { "line-color": GRAPH.edge, "target-arrow-color": GRAPH.edge } },
            { selector: 'edge[labelAt = "source"]', style: { label: "", "source-label": "data(label)", "source-text-offset": 82 } },
            { selector: 'edge[labelAt = "target"]', style: { label: "", "target-label": "data(label)", "target-text-offset": 82 } },
            { selector: 'edge[kind = "owner"]', style: { "line-color": GRAPH.entity, color: GRAPH.label, "text-background-color": PALETTE.surface, "text-background-opacity": 1 } },
            { selector: "node:selected", style: { "overlay-color": GRAPH.selected, "overlay-opacity": 0.16, "border-color": GRAPH.selected } },
            { selector: 'edge[kind = "transfer"]:selected', style: { "line-color": GRAPH.selected, "target-arrow-color": GRAPH.selected, width: 4 } },
            { selector: "edge.graph-path", style: { "line-color": GRAPH.path, "target-arrow-color": GRAPH.path } },
            { selector: "edge[analystColor]", style: { "line-color": "data(analystColor)", "target-arrow-color": "data(analystColor)" } },
          ] as const : []),
          { selector: "edge.peer-link", style: {
            "curve-style": "unbundled-bezier", "control-point-distances": [simpleFlow ? -125 : -52], "control-point-weights": [0.5],
            "target-arrow-shape": "triangle", "target-arrow-color": PALETTE.safe, "line-color": PALETTE.safe,
            "arrow-scale": 1.35, width: 2.5, label: "data(label)", "font-size": 12,
            "text-background-color": GRAPH.labelBg, "text-background-opacity": 0.95, color: GRAPH.label, "z-index": 4,
          } },
          ...(deskLayoutOf ? [
            // Desk: a node colour is a ring under the node; an open group is a box, a closed one a single node.
            { selector: "node[ring]", style: { "underlay-color": "data(ring)", "underlay-opacity": 1, "underlay-padding": 5, "underlay-shape": "ellipse" } as never },
            { selector: 'node[ring][type = "entity"]', style: { "underlay-shape": "round-rectangle" } as never },
            { selector: "node.desk-group", style: { shape: "round-rectangle", "background-color": "data(color)", "background-opacity": 0.08,
              "border-color": "data(color)", "border-width": 2, padding: "26px", "text-valign": "top", "text-halign": "center", "text-margin-y": -4,
              "font-size": 13, "font-weight": 600, "text-outline-width": 0, "text-background-color": GRAPH.labelBg, "text-background-opacity": 0.92 } as never },
            { selector: "node.desk-group-node", style: { shape: "round-rectangle", width: 64, height: 40, "background-color": PALETTE.surface,
              "border-color": "data(color)", "border-width": 3, "font-weight": 600, "text-outline-width": 0,
              "text-background-color": GRAPH.labelBg, "text-background-opacity": 0.92 } },
            { selector: "node.desk-time-header", style: { width: 1, height: 1, "background-opacity": 0, "border-width": 0, events: "no",
              "text-valign": "center", "text-margin-y": 0, "font-size": 13, "font-weight": 600, color: PALETTE.inkSoft, "text-outline-width": 0,
              "text-background-color": PALETTE.surface2, "text-background-opacity": 1, "text-background-shape": "roundrectangle", "text-background-padding": "6px" } },
            { selector: "node.desk-picked", style: { "overlay-color": GRAPH.selected, "overlay-opacity": 0.22, "overlay-padding": 7 } },
          ] as const : []),
        ],
      });

      cy.on("tap", "node", (evt) => {
        if (workspace) box.current?.focus({ preventScroll: true });
        if (pickArrowOnCanvas(visibleNodes.get(evt.target.id())?.address)) return;
        if (evt.target.hasClass("case-annotation")) {
          selectAnnotation(evt.target.data("annotationId"));
          return;
        }
        const node = visibleNodes.get(evt.target.id());
        if (deskLayoutOf) {
          const original = evt.originalEvent as MouseEvent | undefined;
          if (node && (original?.shiftKey || original?.metaKey || original?.ctrlKey)) {
            pickNodes([node.id], true);
            return;
          }
          setPicked(current => current.length ? [] : current);
          const group = evt.target.data("deskGroup");
          if (group) {
            setHover(undefined);
            setSelection({ id: "group:" + group, scrollDetails: !window.matchMedia("(max-width: 1023px)").matches });
            return;
          }
        }
        if (node) selectNode(node, !workspace || !window.matchMedia("(max-width: 1023px)").matches);
      });
      cy.on("tap", "edge.case-hypothesis", evt => { if (!pickArrowOnCanvas()) selectAnnotation(evt.target.data("annotationId")); });
      cy.on("tap", 'edge[kind = "transfer"]', evt => { if (!pickArrowOnCanvas()) setSelection({ id: evt.target.data("connectionId"), txId: evt.target.data("txId") }); });
      if (workspace) {
        cy.on("cxttap", "node", evt => {
          const node = visibleNodes.get(evt.target.id());
          if (node?.address) {
            setHover(undefined);
            setSelection({ id: node.id, commands: true });
          }
        });
        cy.on("tap", evt => {
          if (evt.target !== cy || pickArrowOnCanvas()) return;
          box.current?.focus({ preventScroll: true });
          setSelection({ id: "" });
          setPicked(current => current.length ? [] : current);
        });
        if (deskLayoutOf) {
          // A Shift frame: cytoscape reports the end of the frame first, then each element inside it.
          let framed: string[] = [];
          cy.on("box", "node", evt => { if (visibleNodes.has(evt.target.id())) framed.push(evt.target.id()); });
          cy.on("boxend", () => setTimeout(() => {
            if (framed.length) pickNodes(framed, false);
            framed = [];
          }));
        }
        const previewTargets = 'node, edge[kind = "transfer"]';
        cy.on("mouseover", previewTargets, evt => {
          const node = evt.target.isNode();
          if (!cy || (node && evt.target.grabbed()) || evt.target.hasClass("case-annotation") || !window.matchMedia("(any-hover: hover)").matches) return;
          keepPreview();
          const { x, y } = node ? evt.target.renderedPosition() : evt.renderedPosition ?? evt.target.renderedMidpoint();
          const width = cy.width(), height = cy.height();
          const rightOfNode = x <= width / 2;
          setHover({
            id: evt.target.id(),
            horizontal: rightOfNode ? "left" : "right",
            offsetX: Math.max(8, Math.min(width - 232, (rightOfNode ? x : width - x) + (node ? evt.target.renderedOuterWidth() / 2 : 0) + 8)),
            top: Math.max(8, Math.min(y - 16, height - 280)),
          });
        });
        cy.on("mouseout", previewTargets, leavePreview);
        cy.on("tapstart viewport grab", () => setHover(undefined));
        cy.on("render", () => { if (cy) positionNodeAction(cy); });
      }
      if (onMove) cy.on("dragfree", "node", evt => {
        const id = evt.target.id();
        const start = visibleNodes.get(id);
        const point = evt.target.position();
        if (start && (point.x !== start.x || point.y !== start.y)) onMove(id, point);
      });
      if (onChangeAnnotation) cy.on("dragfree", ".case-annotation", evt => {
        const item = annotationsRef.current.find(annotation => annotation.id === evt.target.data("annotationId"));
        if (!item) return;
        const point = annotationPosition(evt.target.position());
        evt.target.position(point);
        onChangeAnnotation(item.id, { ...item, ...point });
      });
      syncAnnotations(cy, annotationsRef.current, Boolean(onChangeAnnotation), ru);
      const changedWorkspaceNodes = workspace && (visible.nodes.length !== visibleNodeIds.current.size
        || visible.nodes.some(node => !visibleNodeIds.current.has(node.id)));
      visibleNodeIds.current = new Set(visible.nodes.map(node => node.id));
      cy.elements().toggleClass("narrow-graph", compact);
      applyGraphLabels(cy, presentation.current.views, presentation.current.labels, presentation.current.usdLabels, presentation.current.marked);
      if (fitAfterArrange.current) {
        // «Расставить» frames the new arrangement rather than the camera it remembered.
        fitAfterArrange.current = false;
        cameraRevision.current = revision;
        frameGraph(cy);
      } else if (cameraRevision.current !== revision) {
        cameraRevision.current = revision;
        if (camera) cy.viewport(restoreGraphCamera(camera, cy.width(), cy.height()));
        else frameGraph(cy);
      } else if (viewport.current && !changedWorkspaceNodes) cy.viewport(viewport.current);
      else frameGraph(cy);
      if (selectedId.current) focusSelection(cy, selectedId.current);
      if (initialFocus && selectedId.current && !camera) {
        const match = cy.getElementById(selectedId.current);
        if (match.nonempty()) cy.center(match);
      }
      if (fitPeersAfterEdit.current) {
        const center = cy.getElementById(fitPeersAfterEdit.current);
        const peers = center.connectedEdges().filter(edge => edge.data("kind") === "transfer").connectedNodes();
        if (peers.nonempty()) {
          cy.fit(peers.union(center), cy.width() < 500 ? 32 : 64);
          if (cy.zoom() > 1.5) { cy.zoom(1.5); cy.center(peers.union(center)); }
        }
        fitPeersAfterEdit.current = undefined;
      }
      positionNodeAction(cy);
      viewport.current = { zoom: cy.zoom(), pan: cy.pan() };
      cy.on("viewport", () => {
        if (cy) viewport.current = { zoom: cy.zoom(), pan: cy.pan() };
      });
      cyRef.current = cy;
      setHover(undefined);
      setRendered({ graph: visible, core: cy });
      setMapError(false);
    }).catch(() => {
      if (!cancelled) setMapError(true);
    });

    return () => {
      cancelled = true;
      keepPreview();
      cy?.destroy();
      cyRef.current = null;
    };
  }, [manualPositions, simpleFlow, previewFlow, layoutFlow, visible, arrows, individualTransfers, highlightedPath, ru, visibleNodes, compactAddresses, assessments, categories, d, selectNode, selectAnnotation, checkId, onMove, onChangeAnnotation, workspace, frameGraph,
    focusSelection, positionNodeAction, pathElements, activeFilter, camera, revision, initialFocus, keepPreview, leavePreview, flowRoles, deskLayoutOf, pickNodes]);

  const flowEdges = visible.edges.filter(edge => edge.kind === "transfer");
  const nodeActionLabel = removeFromCase ? (ru ? "Убрать выбранный адрес из графа" : "Remove selected case address")
    : (ru ? "Скрыть выбранный узел" : "Hide selected node");
  const canArrange = Boolean(ready && activeTransfers?.links.some(link => link.peer !== activeNode?.id && !nodeViews?.[link.peer]?.pinned));
  function arrangeSelected() {
    if (!activeNode || !onArrangePeers?.(visible, activeNode.id)) return;
    fitPeersAfterEdit.current = activeNode.id;
    setSelection({ id: activeNode.id, reveal: selection.reveal });
    if (commandsOpen) commandToggle.current?.focus({ preventScroll: true });
  }
  function dismissNode() {
    if (!canDismiss || !activeNode?.address) return;
    if (removeFromCase) {
      if (!onRemoveAddress?.(activeNode.address)) return;
    } else if (onEditNode) {
      onEditNode(activeNode, { hidden: true });
    } else {
      viewport.current = null;
      setHiddenNodes(previous => new Set([...previous, activeNode.id]));
    }
    if (pathElements.nodes.has(activeNode.id)) onClearPath?.();
    setSelection({ id: "" });
    box.current?.focus({ preventScroll: true });
  }

  function nodeShortcutTarget(target: EventTarget | null) {
    if (!workspace || !(target instanceof Element)
      || target.closest("input, textarea, select, [contenteditable], dialog")
      || window.getSelection()?.toString()) return false;
    return box.current?.contains(target) || target === nodePanel.current
      || nodeActions.current?.contains(target) || commandPanel.current?.contains(target);
  }
  const canEditSelected = canDismiss && Boolean(onRemoveAddress || onEditNode);
  function copySelected(event: ClipboardEvent<HTMLDivElement>) {
    const cut = event.type === "cut";
    if (event.defaultPrevented || !nodeShortcutTarget(event.target) || !activeNode?.address || (cut && !canEditSelected)) return;
    event.clipboardData.setData("text/plain", activeNode.address);
    event.preventDefault();
    if (cut) dismissNode();
  }

  function setPeerVisible(peer: GraphNode, show: boolean) {
    if (!activeNode) return;
    setSelection({ id: activeNode.id, reveal: [activeNode.id] });
    if (onEditNode && (storedHidden.has(peer.id) || !show)) onEditNode(peer, { hidden: !show });
    setHiddenNodes(previous => {
      const next = new Set(previous);
      if (show) next.delete(peer.id);
      else if (!onEditNode) next.add(peer.id);
      return next;
    });
    setShownTemporarily(previous => {
      const next = new Set(previous);
      if (show && !onEditNode && storedHidden.has(peer.id)) next.add(peer.id);
      else next.delete(peer.id);
      return next;
    });
    if (previewFlow?.peers.has(peer.id) || remaining.some(item => item.id === peer.id)) setViewSettings(current => {
      const next = new Set(current.revealed);
      if (show) next.add(peer.id);
      else next.delete(peer.id);
      return { ...current, revealed: next };
    });
  }
  const walletStatus = activeNode?.address ? branchStatus[activeNode.address] : undefined;
  const flowLabel = (edge: GraphEdge) => `${shortAddr(labels.get(edge.source) ?? "")} → ${shortAddr(labels.get(edge.target) ?? "")}`;
  function zoom(factor: number) {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom({ level: Math.min(cy.maxZoom(), Math.max(cy.minZoom(), cy.zoom() * factor)),
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  }

  const coloredCount = Object.keys(connectionColors ?? {}).length;
  const incidentKeys = commandsOpen && onColorConnections ? flowEdges.flatMap(edge => {
    const key = connectionColorKey(edge);
    return key && (edge.source === selected || edge.target === selected) ? [key] : [];
  }) : [];
  const hideGroups = commandsOpen ? nodeConnectionGroups(selected, flowEdges, visibleNodes, network.categoryObservations ?? [],
    nodeViews, pathElements.edges, hiddenConnections) : undefined;
  const groupTitles: Record<ConnectionGroup, string> = {
    all: ru ? "Все видимые связи" : "All visible connections", named: ru ? "С именованными адресами" : "Named addresses",
    unknown: ru ? "Без сохранённой категории" : "No saved category",
    ofac: categoryNames.ofac[lang], frozen: categoryNames.frozen[lang], service: categoryNames.service[lang],
  };
  const bulkColorLimit = coloredCount + incidentKeys.filter(key => !connectionColors?.[key]).length > MAX_COLORED_CONNECTIONS;
  const graphCounts = ru
    ? `Узлы: ${visible.nodes.length} из ${matchingGraph.nodes.length} · Связи переводов: ${flowEdges.length} из ${matchingFlows.length}`
    : `Nodes: ${visible.nodes.length} of ${matchingGraph.nodes.length} · Transfer links: ${flowEdges.length} of ${matchingFlows.length}`;
  const hasCanvasContent = visible.nodes.length > 0 || annotations.length > 0;

  function rememberView() {
    const cy = cyRef.current;
    if (!cy || cy.destroyed() || !onRememberView) return;
    const position = captureGraphCamera(cy.pan(), cy.zoom(), cy.width(), cy.height());
    const captured = captureCaseGraphView(position, direction, riskOnly, transferFilter, revealed, highlightedPath?.id, individualTransfers, viewSettings.labels, hiddenConnections, graphView?.order);
    if (simpleFlow || fullGraph) captured.flowPreview = simpleFlow;
    if (!caseGraphViewsEqual(graphView, captured)) onRememberView(captured);
  }

  function restoreSavedView() {
    setSelection({ id: "" });
    setViewSettings(current => graphViewSettings(graphView, current.revision + 1));
    onRestorePath?.(graphView?.pathId);
  }

  function saveAnnotation(text: string, hypothesis?: GraphHypothesis) {
    if (!onChangeAnnotation) return;
    if (!addingAnnotation && activeAnnotation) {
      onChangeAnnotation(activeAnnotation.id, { ...activeAnnotation, text });
      return;
    }
    const cy = cyRef.current;
    if (!cy || annotations.length >= CASE_ANNOTATION_LIMIT) return;
    const id = crypto.randomUUID();
    const pan = cy.pan();
    const scale = cy.zoom();
    const offset = annotations.length % 4 * 22;
    const point = annotationPosition({ x: (cy.width() / 2 - pan.x) / scale, y: (cy.height() / 4 + offset - pan.y) / scale });
    if (hypothesis) {
      const source = cy.getElementById("a:" + hypothesis.from);
      const target = cy.getElementById("a:" + hypothesis.to);
      if (source.empty() || target.empty()) return;
      Object.assign(point, annotationPosition({ x: (source.position("x") + target.position("x")) / 2,
        y: (source.position("y") + target.position("y")) / 2 - 65 }));
    }
    onChangeAnnotation(id, { id, text, ...point, ...(hypothesis && { hypothesis }) });
    selectAnnotation(id);
  }

  function annotateSelected(text: string) {
    const cy = cyRef.current;
    if (!cy || !activeNode || !onChangeAnnotation || annotations.length >= CASE_ANNOTATION_LIMIT) return;
    const node = cy.getElementById(activeNode.id);
    if (!node.isNode()) return;
    annotateNear(text, node.position());
  }

  function annotateNear(text: string, { x, y }: { x: number; y: number }, transfer?: AnnotationTransfer, usdQuote?: TransferUsdQuote) {
    if (!onChangeAnnotation || annotations.length >= CASE_ANNOTATION_LIMIT) return;
    const direction = y >= 0 ? -1 : 1;
    let offset = 80;
    while (annotations.some(note => Math.abs(note.x - x) < 190 && Math.abs(note.y - (y + offset * direction)) < 64)) {
      offset += 72;
    }
    const id = crypto.randomUUID();
    const point = annotationPosition({ x, y: y + direction * offset });
    onChangeAnnotation(id, { id, text, ...point, ...(transfer && { transfer }), ...(usdQuote && { usdQuote }) });
    if (!usdQuote) selectAnnotation(id);
  }

  async function downloadImage(format: "PNG" | "SVG") {
    const cy = cyRef.current;
    if (!pngSource || !cy || !ready || mapError || !hasCanvasContent || exportingImage.current) return;
    exportingImage.current = true;
    setImageState({ format });
    try {
      const filters = highlightedPath
        ? (ru ? "Сохранённый путь подсвечен" : "Saved path highlighted")
        : graphPngFilters(lang, direction, riskOnly, activeFilter);
      const visibleAddresses = new Set(visible.nodes.map(node => node.address));
      const indexedDates = visible.indexedHistory?.filter(entry => visibleAddresses.has(entry.address)).map(entry => entry.updatedAt).sort() ?? [];
      const history = indexedDates[0] ? `${ru ? "Сохранённая история TRON · Самое раннее обновление" : "Saved TRON history · Oldest update"} ${fmtDateTime(indexedDates[0], lang)} UTC` : "";
      const metadata = [pngSource.details, graphCounts, filters, history];
      // The ✓ of the report assembly stays on screen only.
      const { views, labels: options, usdLabels: usd, marked } = presentation.current;
      if (marked) applyGraphLabels(cy, views, options, usd);
      let blob: Blob;
      try {
        blob = format === "SVG" ? renderGraphSvg(cy, BRAND.name[lang], pngSource.title, metadata) : await renderGraphPng(cy, BRAND.name[lang], pngSource.title, metadata);
      } finally {
        if (marked && !cy.destroyed()) applyGraphLabels(cy, views, options, usd, presentation.current.marked);
      }
      downloadBlob(blob, pngSource.filename.replace(/\.png$/i, "." + format.toLowerCase()));
      setImageState(undefined);
    } catch {
      setImageState({ format, error: true });
    } finally {
      exportingImage.current = false;
    }
  }

  const imageItems: GraphMenuItem[] = pngSource ? (["PNG", "SVG"] as const).map(format => {
    const preparing = imageState?.format === format && !imageState.error;
    return { key: format, label: preparing ? (ru ? `Готовим ${format}…` : `Preparing ${format}…`) : (ru ? `Выгрузить ${format}` : `Export ${format}`),
      disabled: !hasCanvasContent || !ready || mapError || Boolean(imageState && !imageState.error), onSelect: () => void downloadImage(format) };
  }) : [];

  const filterCount = highlightedPath ? 0 : [direction !== "all", riskOnly, Boolean(transferFilter)].filter(Boolean).length;
  function closeInspector() {
    assembly?.close();
    setSelection({ id: "" });
    setPicked([]);
    setAddingAnnotation(false);
    setPathPicks([]);
    setPickError(undefined);
    setTallSheet(false);
    box.current?.focus({ preventScroll: true });
  }
  function changeLabels(patch: Partial<GraphLabelOptions>) {
    setViewSettings(current => ({ ...current, labels: { ...current.labels, ...patch } }));
  }
  function changeConnectionVisibility(requested: string[], hide: boolean) {
    setViewSettings(current => {
      const result = changeHiddenConnections(current.hiddenConnections, requested, hide, MAX_HIDDEN_CONNECTIONS);
      if (!result) return current;
      return { ...current, hiddenConnections: result.keys,
        lastHidden: hide ? result.changed : current.lastHidden.filter(key => result.keys.has(key)) };
    });
    if (hide) setSelection(activeNode ? { id: activeNode.id, reveal: selection.reveal } : { id: "" });
  }
  const checkbox = "flex min-h-11 items-center gap-2 text-sm";
  const labelPanel = showViewControls && <div id={toolsId + "-view"} className={`flex flex-wrap items-end gap-3 ${workspace ? "rounded-md border border-rule bg-surface p-3" : "border-t border-rule pt-3"}`}
    role="group" aria-label={ru ? "Настройки вида графа" : "Graph view settings"}>
    <Field label={ru ? "Имена узлов" : "Node names"}>
      <Select value={viewSettings.labels.names} onChange={e => changeLabels({ names: e.target.value as GraphLabelOptions["names"] })}>
        <option value="short">{ru ? "Краткие подписи" : "Short labels"}</option>
        <option value="full">{ru ? "Полные адреса" : "Full addresses"}</option>
        <option value="hidden">{ru ? "Скрыть" : "Hide"}</option>
      </Select>
    </Field>
    <Field label={ru ? "Суммы на стрелках" : "Transfer amounts"}>
      <Select value={viewSettings.labels.amounts} onChange={e => changeLabels({ amounts: e.target.value as GraphLabelOptions["amounts"] })}>
        <option value="auto">{ru ? "Автоматически" : "Automatic"}</option>
        <option value="show">{ru ? "Показать" : "Show"}</option>
        <option value="hide">{ru ? "Скрыть" : "Hide"}</option>
      </Select>
    </Field>
    <div className="flex basis-full flex-wrap gap-x-5">
      <label className={checkbox}><input type="checkbox" checked={viewSettings.labels.activity !== false}
        onChange={e => changeLabels({ activity: e.target.checked ? undefined : false })} />{ru ? "Шкала активности узлов" : "Node activity scale"}</label>
      <label className={checkbox}><input type="checkbox" checked={viewSettings.labels.categoryIcons !== false}
        onChange={e => changeLabels({ categoryIcons: e.target.checked ? undefined : false })} />{ru ? "Значки категорий" : "Category icons"}</label>
      <label className={checkbox}><input type="checkbox" checked={viewSettings.labels.networks !== false}
        onChange={e => changeLabels({ networks: e.target.checked ? undefined : false })} />{ru ? "Сеть на узлах" : "Network badges"}</label>
      <label className={checkbox}><input type="checkbox" checked={viewSettings.labels.scores}
        onChange={e => changeLabels({ scores: e.target.checked })} />{ru ? "Баллы риска на узлах" : "Risk scores on nodes"}</label>
    </div>
    {hiddenConnections.size > 0 && <div className="basis-full text-sm">
      <Disclosure summary={ru ? "Скрытые связи" : "Hidden connections"} count={hiddenConnections.size}>
        <ul className="max-h-52 space-y-1 overflow-auto">
          {[...hiddenConnections].map(key => {
            const [asset, from, to] = key.split("|");
            const source = from.slice(2), target = to.slice(2);
            return <li key={key} className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs" translate="no" title={source + " → " + target}>{shortAddr(source)} → {shortAddr(target)} · {asset}</span>
              <Button variant="quiet" size="sm" aria-label={(ru ? "Вернуть связь " : "Restore connection ") + source + " → " + target + " · " + asset}
                onClick={() => changeConnectionVisibility([key], false)}>{ru ? "Вернуть" : "Restore"}</Button>
            </li>;
          })}
        </ul>
      </Disclosure>
    </div>}
    {(onRememberView || graphView) && <div className="flex basis-full flex-wrap gap-2">
      {onRememberView && <Button size="sm" onClick={rememberView}>{ru ? "Запомнить вид" : "Remember view"}</Button>}
      {graphView && <Button size="sm" onClick={restoreSavedView}>{ru ? "К запомненному виду" : "Restore remembered view"}</Button>}
      {graphView && onRememberView && <Button size="sm" onClick={() => {
        onRememberView(null);
        onRestorePath?.();
      }}>{ru ? "Убрать запомненный вид" : "Clear remembered view"}</Button>}
    </div>}
  </div>;

  // «Поток средств» и «Полный граф» — на столе кейса, где есть предпросмотр потока; «Расставить» — когда граф можно править.
  const canvasMode = Boolean(previewFlow && !highlightedPath && !initialFocus);
  function showCanvasMode(flow: boolean) {
    if (viewSettings.flowPreview === flow) return;
    viewport.current = null;
    setViewSettings(s => ({ ...s, flowPreview: flow, camera: undefined, revision: s.revision + 1 }));
  }
  // «Расставить» запоминает вид с новым порядком и убирает ручные положения незакреплённых узлов (одна отмена).
  function arrange(order?: "time") {
    const cy = cyRef.current;
    if (!desk?.arrange || !cy || cy.destroyed()) return;
    const position = captureGraphCamera(cy.pan(), cy.zoom(), cy.width(), cy.height());
    const captured = captureCaseGraphView(position, direction, riskOnly, transferFilter, revealed, highlightedPath?.id, individualTransfers, viewSettings.labels, hiddenConnections, order);
    if (simpleFlow || fullGraph) captured.flowPreview = simpleFlow;
    if (caseGraphViewsEqual(graphView, captured) && !Object.keys(manualPositions ?? {}).length) {
      frameGraph(cy);
      return;
    }
    fitAfterArrange.current = true;
    desk.arrange(captured);
  }
  // «Ещё» of the desk (05-app.md, г): the case's items, the PNG and SVG of the canvas with the case's files, the view, the
  // dangerous ones last. A phone also finds here what its short header and capsule leave out. The report map has no «Ещё».
  const menuGroups: GraphMenuItem[][] = [
    !desktop ? caseMenu?.narrow ?? [] : [],
    caseMenu?.start ?? [],
    [...imageItems, ...caseMenu?.files ?? []],
    [
      ...canvasMode ? ([true, false] as const).map(flow => ({ key: flow ? "flow" : "full", radio: true, checked: flow ? simpleFlow : fullGraph,
        label: flow ? (ru ? "Поток средств" : "Funds flow") : (ru ? "Полный граф" : "Full graph"), onSelect: () => showCanvasMode(flow) })) : [],
      ...!desktop && desk?.arrange ? ([undefined, "time"] as const).map(order => ({ key: order ?? "steps", radio: true, checked: desk.order === order,
        label: order ? (ru ? "Расставить: по времени" : "Arrange: by time") : (ru ? "Расставить: по шагам" : "Arrange: by steps"),
        disabled: !ready || mapError || !hasCanvasContent, onSelect: () => arrange(order) })) : [],
      ...desktop ? [{ key: "minimap", label: ru ? "Мини-карта" : "Minimap", checked: showMinimap, disabled: !hasCanvasContent || !ready || mapError,
        onSelect: () => setShowMinimap(value => !value) }] : [],
      { key: "view", checked: showViewControls, disabled: !hasCanvasContent || !ready || mapError, onSelect: () => setShowViewControls(value => !value),
        label: (ru ? "Вид графа" : "Graph view") + (hiddenConnections.size > 0 ? ` · ${ru ? "скрыто" : "hidden"} ${hiddenConnections.size}` : "") },
    ],
    caseMenu?.end ?? [],
  ];
  // Каждая непустая группа, кроме первой, начинается с разделителя.
  const menuItems = menuGroups.filter(group => group.length > 0)
    .flatMap((group, index) => group.map((item, position) => ({ ...item, separated: index > 0 && position === 0 })));
  function addAnnotation() {
    setSelection({ id: "" });
    setPicked([]);
    setAddingAnnotation(true);
  }

  function showConnection(edge: GraphEdge) {
    selectFromSearch({ kind: "transaction", id: edge.id, endpoints: [edge.source, edge.target], title: edge.id }, true);
    box.current?.focus({ preventScroll: true });
  }
  // A row of «Переводы»: its arrow lights up and the canvas frames it (05-app.md, г).
  function openTransfer(edge: GraphEdge, hash: string) {
    setPhoneSheet("");
    setAddingAnnotation(false);
    setHover(undefined);
    setSelection({ id: edge.id, txId: hash, reveal: [edge.source, edge.target], found: { kind: "transaction", id: edge.id, title: hash, txId: hash } });
  }
  // The desk: the filters open from «Переводы»; the report map has none (05-app.md, б).
  const showFilters = network.edges.length > 0;
  const filterFields = <>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={ru ? "Поток" : "Flow"}>
          <Select value={highlightedPath ? "all" : direction} disabled={Boolean(highlightedPath)} onChange={e => {
            const direction = e.target.value as CaseGraphView["direction"];
            setViewSettings(current => ({ ...current, direction }));
          }}>
            <option value="all">{ru ? "Все связи" : "All connections"}</option>
            <option value="in">{ru ? "Входящие переводы" : "Incoming transfers"}</option>
            <option value="out">{ru ? "Исходящие переводы" : "Outgoing transfers"}</option>
          </Select>
        </Field>
        {assets.length > 0 && <Field label={ru ? "Валюта графа" : "Graph currency"}>
          <Select value={viewSettings.labels.currency ?? "asset"}
            onChange={event => changeLabels({ currency: event.target.value === "usd" ? "usd" : undefined })}>
            <option value="asset">{ru ? "В активе" : "Asset"}</option>
            <option value="usd">USD</option>
          </Select>
        </Field>}
        {assets.length > 0 && <Field label={ru ? "Стрелки" : "Arrows"}>
          <Select value={individualTransfers ? "individual" : "grouped"} onChange={event => {
            const individual = event.target.value === "individual";
            setViewSettings(current => ({ ...current, individualTransfers: individual }));
          }}>
            <option value="grouped">{ru ? "Сумма по связи" : "Total per connection"}</option>
            <option value="individual">{ru ? "По транзакциям" : "One per transaction"}</option>
          </Select>
        </Field>}
        {!evidenceLinks && <label className={checkbox}>
          <input type="checkbox" checked={!highlightedPath && riskOnly} disabled={Boolean(highlightedPath)} onChange={e => {
            const riskOnly = e.target.checked;
            setViewSettings(current => ({ ...current, riskOnly }));
          }} />
          {ru ? "Контрагенты с санкциями или заморозкой" : "Sanctioned or frozen counterparties"}
        </label>}
      </div>
      {(assets.length > 0 || Boolean(transferFilter)) && <div className="mt-3"><GraphTransferFilters key={revision} ru={ru} assets={assets} applied={transferFilter}
        initialInput={camera?.transfer} suspended={Boolean(highlightedPath)} hasExports={Boolean(pngSource)}
        apply={filters => {
          viewport.current = null;
          setViewSettings(current => ({ ...current, transferFilter: filters }));
        }} /></div>}
  </>;
  const hasGraph = network.nodes.length > 0 || annotations.length > 0;
  const graphSearch = hasGraph && <GraphSearch graph={network} visible={visible}
        annotations={annotations} views={nodeViews} ru={ru} select={(match, outside) => { setPhoneSheet(""); selectFromSearch(match, outside); }}
        snapshots={snapshotSearch && { ...snapshotSearch, reset: snapshotSearch.reset && (() => {
          setSelection({ id: "" }); snapshotSearch.reset?.();
        }) }} />;
  // The report map: when the map cannot load, the list of nodes and transfers takes its place.
  const nodePicker = hasGraph && <Field label={ru ? "Узел или связь" : "Node or connection"}>
        <Select className="w-full min-w-0" value={visibleNodes.has(selected) || activeEdge ? canvasId : ""} onChange={e => {
          const node = visible.nodes.find(node => node.id === e.target.value);
          if (node) selectNode(node);
          else if (e.target.value) selectArrow(e.target.value);
          else setSelection({ id: "" });
        }}>
          <option value="">{ru ? "Выбрать" : "Select"}</option>
          {individualTransfers && connection?.transactions?.length && activeEdge === connection ? <option value={connection.id}>
            {flowLabel(connection)} · {ru ? "Все транзакции" : "All transactions"}
          </option> : null}
          <optgroup label={ru ? "Узлы" : "Nodes"}>
            {visible.nodes.map(node => <option key={node.id} value={node.id}>{displayNodeLabel(node, nodeViews)}</option>)}
          </optgroup>
          {flowEdges.length > 0 && <optgroup label={ru ? "Переводы" : "Transfers"}>
            {arrows.filter(edge => edge.kind === "transfer").map(edge => <option key={edge.id} value={edge.id}>{flowLabel(edge)}{edge.txId ? " · " + shortAddr(edge.txId) : ""}{edge.asset ? ` · ${edgeAmount(edge, d.locale)} ${edge.asset}` : ""}</option>)}
          </optgroup>}
        </Select>
  </Field>;
  const statuses = <>
    {selection.arrow && arrowSource && <GraphArrowForm key={arrowSource} ru={ru} from={arrowSource} targets={arrowTargets}
      to={selection.arrow.to} invalid={selection.arrow.invalid} select={chooseArrowTarget}
      cancel={() => { setSelection({ id: selected }); box.current?.focus({ preventScroll: true }); }}
      save={reason => {
        const to = selection.arrow?.to;
        if (to && arrowTargets.includes(to)) saveAnnotation(reason, { from: arrowSource, to });
      }} />}
    {highlightedPath && <div className="flex flex-wrap items-center gap-2 text-sm">
      <p role="status" className="text-warn-text">{ru ? "Сохранённый путь подсвечен" : "Saved path highlighted"} · {pathElements.edges.size}</p>
      {onClearPath && <Button size="sm" onClick={onClearPath}>{ru ? "Снять подсветку" : "Clear highlight"}</Button>}
    </div>}
    {flowEdges.length === 0 && (direction !== "all" || riskOnly || activeFilter) && <p className="text-sm text-ink-soft" role="status">{ru ? "Подходящих переводов нет." : "No matching transfers."}</p>}
    {viewSettings.lastHidden.length > 0 && !activeEdge && <div className="flex flex-wrap items-center gap-3 text-sm">
      <span role="status">{viewSettings.lastHidden.length === 1 ? (ru ? "Связь скрыта с графа." : "Connection hidden from canvas.")
        : (ru ? "Скрыто связей" : "Connections hidden") + " · " + viewSettings.lastHidden.length}</span>
      <Button variant="quiet" size="sm" onClick={() => changeConnectionVisibility(viewSettings.lastHidden, false)}>{ru ? "Отменить скрытие" : "Undo hide"}</Button>
    </div>}
    {dateOmissions && (dateOmissions.undatedRows > 0 || dateOmissions.incompleteLinks > 0) && <p role="status" className="text-sm text-ink-soft">
      {dateOmissions.undatedRows > 0 && <span className="block">{ru ? "Переводы без даты, исключённые из периода" : "Undated transfer records excluded from this period"} · {dateOmissions.undatedRows}</span>}
      {dateOmissions.incompleteLinks > 0 && <span className="block">{ru ? "Связи с объёмом без разбивки по транзакциям" : "Connections with volume missing individual transactions"} · {dateOmissions.incompleteLinks}</span>}
    </p>}
    {imageState?.error && <p role="alert" className="text-sm text-warn-text">
      {ru ? `Не удалось скачать ${imageState.format}. Попробуйте ещё раз.` : `Could not download the ${imageState.format}. Try again.`}
    </p>}
  </>;

  const annotationList = (annotations.length > 0 || addingAnnotation && onChangeAnnotation) && <GraphAnnotations ru={ru} items={annotations}
        addresses={annotationAddresses}
        selected={activeAnnotation} adding={addingAnnotation} onSelect={selectAnnotation} onCancel={() => setAddingAnnotation(false)}
        onSave={onChangeAnnotation ? saveAnnotation : undefined} onRemove={id => { onChangeAnnotation?.(id, null); setSelection({ id: "" }); }}
        onMove={(dx, dy) => {
          if (!activeAnnotation) return;
          const point = annotationPosition({ x: activeAnnotation.x + dx, y: activeAnnotation.y + dy });
          onChangeAnnotation?.(activeAnnotation.id, { ...activeAnnotation, ...point });
        }} />;

  // Легенда: риск — точка и слово, вид узла — значок и слово.
  const riskLegend = [
    [GRAPH.riskHigh, ru ? "Высокий риск" : "High risk"], [GRAPH.riskMedium, ru ? "Средний риск" : "Medium risk"],
    [GRAPH.riskLow, ru ? "Низкий риск" : "Low risk"], [GRAPH.nodeFill, ru ? "Нет сигналов" : "No signals"],
  ] as const;
  const legendItems = <>
    {riskLegend.map(([color, text]) => <li key={text} className="flex items-center gap-1.5">
      <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: color }} />{text}</li>)}
    <li className="flex items-center gap-1.5"><span aria-hidden className="grid size-4 place-items-center rounded-full border-2 border-ink" style={{ backgroundColor: GRAPH.nodeFill }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- встроенный SVG-значок, оптимизация изображения не нужна */}
      <img src={graphKindGlyph("address", true)} alt="" width={10} height={10} className="size-2.5" /></span>{d.graph.legend.address}</li>
    <li className="flex items-center gap-1.5"><span aria-hidden className="grid size-4 place-items-center rounded-full" style={{ backgroundColor: GRAPH.nodeFill }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- встроенный SVG-значок */}
      <img src={graphKindGlyph("wallet", true)} alt="" width={10} height={10} className="size-2.5" /></span>{d.graph.legend.wallet}</li>
    <li className="flex items-center gap-1.5"><span aria-hidden className="h-3 w-5 rounded border-2 bg-surface" style={{ borderColor: GRAPH.entity }} />{d.graph.legend.entity}</li>
  </>;
  const legendId = toolsId + "-legend";
  // The desk: the legend of «ничего не выбрано» (05-app.md, г), in words that match this canvas.
  const legendRows = <section aria-labelledby={legendId} className="space-y-2 border-t border-rule pt-3 text-xs text-ink-soft">
    <h3 id={legendId} className="text-sm font-bold text-ink">{ru ? "Легенда" : "Legend"}</h3>
    <ul className="flex flex-wrap gap-x-4 gap-y-1">{legendItems}
      {categoryPriority.map(category => <li key={category} className="flex items-center gap-1.5">
        {/* eslint-disable-next-line @next/next/no-img-element -- встроенный SVG-значок */}
        <img src={graphCategoryBadge(category)} alt="" width={16} height={16} className="size-4" />{categoryNames[category][lang]}</li>)}
    </ul>
    <ul className="list-disc space-y-1 pl-4">
      <li>{ru ? "Стрелка — куда шли средства; на ней сумма и число переводов." : "An arrow shows where funds went, with the amount and the number of transfers."}</li>
      <li>{timeOrder ? (ru ? "Колонки слева направо — по дате первого перевода, последняя — без даты." : "Columns run left to right by first transfer date; the last holds undated nodes.")
        : (ru ? "Слева или сверху — отправители, справа или снизу — получатели." : "Senders on the left or top, recipients on the right or bottom.")}</li>
      <li>{ru ? "Пунктирная стрелка — гипотеза; жёлтая карточка — заметка." : "A dashed arrow is a hypothesis; a yellow card is a note."}</li>
      {desk && <li>{ru ? "Рамка цвета группы — группа узлов; цветное кольцо — цвет узла." : "A coloured box is a node group; a coloured ring is a node colour."}</li>}
      {desk?.report && <li>{ru ? "✓ перед подписью — узел войдёт в отчёт." : "✓ before a name: the node goes into the report."}</li>}
    </ul>
  </section>;

  const nodeName = (id: string) => {
    const node = networkNodes.get(id);
    return node ? displayNodeLabel(node, nodeViews) : shortAddr(id.replace(/^a:/, ""));
  };
  const nodeNames = new Map(network.nodes.map(node => [node.id, displayNodeLabel(node, nodeViews)]));
  const scoreOf = (node: GraphNode) => node.address
    ? (assessments.get(node.address) ?? network.assessments?.find(item => item.address === node.address))?.score : undefined;
  const nodeRows: GraphNodeRow[] = [...visible.nodes, ...storedHiddenNodes.filter(node => !visibleNodes.has(node.id))].map(node => {
    const score = scoreOf(node);
    return { id: node.id, label: displayNodeLabel(node, nodeViews), address: node.address, score, hidden: !visibleNodes.has(node.id),
      risk: score == null ? node.risk : levelFromScore(score) };
  });
  const inspectorTitle = assembly ? (ru ? "Сборка отчёта" : "Report assembly")
    : activeGroup ? (ru ? "Группа узлов" : "Node group") : pickedNodes.length ? (ru ? `Выбрано ${pickedNodes.length}` : `Selected ${pickedNodes.length}`)
    : activeEdge ? `${nodeName(activeEdge.source)} → ${nodeName(activeEdge.target)}` : activeNode ? displayNodeLabel(activeNode, nodeViews)
    : activeAnnotation || addingAnnotation ? (ru ? "Заметка" : "Note") : pathPicks.length ? (ru ? "Выбранный путь" : "Selected path")
    : pngSource?.title ?? (ru ? "Граф" : "Graph");
  const remainingList = !fullGraph && remaining.length > 0 && <div className="space-y-2 text-sm">
    <p className="text-ink-soft">{ru ? "Топ‑20 контрагентов по каждому активу" : "Top 20 counterparties per asset"}</p>
    <details className="rounded-md border border-rule bg-surface px-3" onToggle={event => setShowRemaining(event.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer items-center font-medium">
        {ru ? "Остальные контрагенты" : "Other counterparties"} · {remaining.length}
      </summary>
      {showRemaining && <ul className="max-h-72 divide-y divide-rule overflow-auto">
        {remaining.slice(0, remainingLimit).map(item => <li key={item.id}>
          <label className="flex min-h-11 min-w-0 items-start gap-2 py-2">
            <input className="mt-1 shrink-0" type="checkbox" checked={revealed.has(item.id)} onChange={event => {
              const checked = event.target.checked;
              viewport.current = null;
              setViewSettings(previous => {
                const next = new Set(previous.revealed);
                if (checked) next.add(item.id);
                else next.delete(item.id);
                return { ...previous, revealed: next };
              });
            }} />
            <span className="min-w-0">
              <span className="break-all font-mono" translate="no">{item.address}</span>
              <span className="block text-ink-soft tabular-nums">{formatGraphUnits(item.amount.toString(), item.asset, d.locale)} {item.asset}</span>
            </span>
          </label>
        </li>)}
      </ul>}
      {showRemaining && remaining.length > remainingLimit && <Button variant="quiet" size="sm" className="mb-2"
        onClick={() => setRemainingLimit(value => value + 50)}>{ru ? "Показать ещё" : "Show more"}</Button>}
    </details>
  </div>;
  const coverage = Boolean(network.transferWindows?.length) && <div className="text-sm text-ink-soft">
    <Disclosure summary={ru ? "Охват переводов TRON" : "TRON transfer coverage"}>
      <ul className="space-y-1">{network.transferWindows!.map(item => <li key={item.address + item.checkedAt}>
        <span title={item.address} translate="no">{shortAddr(item.address)}</span> · {fmtDateTime(item.checkedAt, lang)} UTC · {item.nativeStatus === "error"
          ? (ru ? "История TRX недоступна" : "TRX history unavailable")
          : (ru ? `TRX: проверено операций адреса — ${item.scanned}` : `TRX: ${item.scanned} account transactions inspected`)}
        {item.nativeStatus === "partial" ? (ru ? " · загрузка прервалась" : " · collection interrupted")
          : item.nativeStatus === "checked" && item.hasMore && (ru ? " · есть более ранние операции" : " · earlier activity exists")}
        {item.usdtUnavailable && (ru ? " · история USDT недоступна" : " · USDT history unavailable")}
      </li>)}</ul>
    </Disclosure>
  </div>;
  const savedHistory = network.indexedHistory?.length ? <div role="status" className="rounded-md border border-warn bg-warn-tint px-3 py-2 text-sm text-warn-text">
    {ru ? "Свежая история TronGrid недоступна. Показана сохранённая история." : "Fresh TronGrid history is unavailable. Showing saved history."}
    <ul className="mt-1 space-y-1">
      {network.indexedHistory.map(({ address, updatedAt }) => <li className="break-all" key={JSON.stringify([address, updatedAt])}>
        <span className="font-mono" translate="no">{address}</span>{" · "}
        {ru ? "Обновлено" : "Updated"}{" "}<time dateTime={updatedAt}>{fmtDateTime(updatedAt, lang)} UTC</time>
      </li>)}
    </ul>
  </div> : null;
  const peerLinks = !highlightedPath && (!activeFilter?.asset || activeFilter.asset === "USDT") && <GraphPeerLinks
    graph={visible} snapshot={network} cy={ready ? rendered?.core : undefined} ru={ru} filter={activeFilter} />;

  // The node inspector of the desk (05-app.md, г): «⋯» holds what the canvas does with the node; the desk adds colour and group.
  const activeScore = activeNode ? scoreOf(activeNode) : undefined;
  // The service label of the snapshot, shown as a pill when the owner's own label replaces it on the canvas.
  const serviceLabel = activeNode && categories.get(activeNode.id)?.some(item => item.category === "service")
    && activeNode.label !== displayNodeLabel(activeNode, nodeViews) ? activeNode.label : undefined;
  const nodeItems: GraphMenuItem[] = activeNode?.address ? [
    ...!checkId || activeNode.type !== "address" ? [{ key: "report", label: ru ? "Открыть отчёт" : "Open report", href: href(`/report/${activeNode.address}`, lang) }] : [],
    ...branchAction ? [{ key: "branch", label: expandAddressLabel, disabled: Boolean(branch?.pending), onSelect: () => branch?.expand(activeNode.address!) }] : [],
    ...!branchAction && branch?.refresh ? [{ key: "refresh", label: ru ? "Загрузить свежие переводы" : "Refresh transfers", disabled: Boolean(branch.pending),
      onSelect: () => branch.refresh?.(activeNode.address!) }] : [],
    ...onArrangePeers && activeTransfers?.peers ? [{ key: "arrange", label: ru ? "Разложить контрагентов вокруг адреса" : "Arrange counterparties around address",
      disabled: !canArrange, onSelect: arrangeSelected }] : [],
    ...onEditNode ? [{ key: "pin", label: activeView?.pinned ? (ru ? "Открепить" : "Unpin") : (ru ? "Закрепить узел" : "Pin node"), disabled: viewLimit,
      onSelect: () => onEditNode(activeNode, { pinned: !activeView?.pinned }) }] : [],
    ...canDismiss ? [{ key: "hide", label: removeFromCase ? nodeActionLabel : (ru ? "Скрыть" : "Hide"), onSelect: dismissNode }] : [],
    { key: "catalog", label: ru ? "Метки адреса в каталоге" : "Address labels in catalog", external: true,
      href: href("/entities?address=" + encodeURIComponent(activeNode.address), lang) },
  ] : [];

  const inspectorBody = assembly ? assembly.panel : <>
    {desk && pickedNodes.length > 0 && desk.picked(pickedNodes.map(node => ({ node, label: displayNodeLabel(node, nodeViews), score: scoreOf(node) })), () => setPicked([]))}
    {desk && activeGroup && desk.group(activeGroup, id => nodeName(id), () => setSelection({ id: "" }))}
    {pathPicks.length > 0 && <section aria-label={ru ? "Выбранный путь" : "Selected path"} className="space-y-2 rounded-md border border-rule p-3 text-sm">
      <h3 className="font-semibold">{ru ? "Выбранный путь" : "Selected path"} · {pathPicks.length}/2</h3>
      {stalePath ? <p role="status">{ru ? "Данные выбранного перевода изменились. Выберите переводы заново." : "The selected transfer evidence changed. Select the transfers again."}</p> : <>
        <ol className="space-y-2">{(manualRoute?.hops ?? pathPicks.map(p => ({ ...p, from: p.from.slice(2), to: p.to.slice(2) }))).map(hop =>
          <li key={hop.txId}><div className="font-mono" translate="no">{shortAddr(hop.from)} → {shortAddr(hop.to)}</div>
            <span className="break-all font-mono text-xs text-ink-soft" translate="no">{hop.txId}</span></li>)}</ol>
        {manualRoute ? <>{pathAction?.(manualRoute)}<p className="text-xs text-ink-soft">{ru ? "Два последовательных перевода через один адрес. Доля средств первого перевода во втором неизвестна." : "Two successive transfers through one address. The share of the first payment in the second is unknown."}</p></>
          : <p>{ru ? "На соседней связи выберите более ранний входящий или более поздний исходящий перевод." : "On an adjacent connection, select an earlier incoming or a later outgoing transfer."}</p>}
      </>}
      {pickError && <p role="alert">{pickError}</p>}
      <Button variant="quiet" size="sm" onClick={() => { setPathPicks([]); setPickError(undefined); }}>{ru ? "Очистить выбор пути" : "Clear path selection"}</Button>
    </section>}
    {reference && <div className="rounded-md border border-rule p-3 text-sm">
      <div>{ru ? "Перевод из заметки" : "Annotated transfer"} · {reference.asset}</div>
      <p className="break-all font-mono text-xs" translate="no">{reference.from} → {reference.to}</p>
      <p className="break-all font-mono text-xs text-ink-soft" translate="no">{reference.txId}</p>
      {referencedEdge ? <Button variant="quiet" size="sm" className="mt-1" onClick={() => {
        const outside = !visible.edges.some(edge => edge.id === referencedEdge.id && edge.transactions?.some(tx => tx.txId === reference.txId));
        selectFromSearch({ kind: "transaction", id: referencedEdge.id, txId: reference.txId, title: reference.txId,
          endpoints: [referencedEdge.source, referencedEdge.target] }, outside);
      }}>{ru ? "Показать перевод на графе" : "Show transfer on graph"}</Button>
        : <p className="text-xs text-ink-soft">{ru ? "В текущем графе этого перевода нет." : "This transfer is absent from the current graph."}</p>}
    </div>}
    {(!workspace || addingAnnotation || activeAnnotation) && annotationList}
    {activeEdge && (
      <section ref={transactionPanel} tabIndex={-1} className={workspace ? "scroll-mt-4 space-y-2" : "mt-4 scroll-mt-20 rounded-md border border-rule bg-surface p-4"}>
        {previousNode && <Button variant="quiet" size="sm" className="-ml-3" onClick={() => setSelection({ id: previousNode.id, reveal: [previousNode.id], scrollDetails: true, returnToInspector: true })}>
          {ru ? "← Назад к узлу" : "← Back to node"}
        </Button>}
        {workspace ? <div>
          <p className="type-h2 tabular-nums">{edgeAmount(activeEdge, d.locale)} <span className="text-base">{activeEdge.asset}</span></p>
          <p className="text-sm text-ink-soft">{connectionCountText(activeEdge, ru)} · <ConnectionPeriod edge={activeEdge} lang={lang} /></p>
          {individualTransfers && txId && <p className="text-sm font-semibold">{ru ? "Выбранная транзакция" : "Selected transaction"}</p>}
        </div> : <h3 className="font-semibold">{individualTransfers && txId
          ? (ru ? "Выбранная транзакция" : "Selected transaction")
          : (ru ? "Транзакции по связи" : "Transactions on this connection")}</h3>}
        {individualTransfers && txId && connection && (connection.transactions?.length ?? 0) > 1 &&
          <Button variant="quiet" size="sm" className="mt-1" onClick={() => setSelection({ id: connection.id, reveal: selection.reveal, fromNode: selection.fromNode })}>
            {ru ? "Все транзакции этой связи" : "All transactions on this connection"} ({connection.transactions?.length})
          </Button>}
        {activeEdge.kind === "transfer" ? <dl className="my-2 grid min-w-0 gap-2 border-y border-rule py-2 text-xs">
          {([[ru ? "Отправитель" : "Sender", activeEdge.source], [ru ? "Получатель" : "Recipient", activeEdge.target]] as const).map(([role, id]) =>
            <div key={role}><dt className="text-ink-soft">{role}</dt><dd className="break-all font-mono" translate="no">{labels.get(id) ?? id}</dd></div>)}
        </dl> : <p className="mt-1 break-all font-mono text-xs" translate="no">{labels.get(activeEdge.source)} → {labels.get(activeEdge.target)}</p>}
        {!workspace && <p className="mt-1 text-sm text-ink-soft tabular-nums">
          {edgeAmount(activeEdge, d.locale)} {activeEdge.asset}
          {activeEdge.checkedAt && ` · ${ru ? "Снимок" : "Snapshot"} ${fmtDateTime(activeEdge.checkedAt, lang)} UTC`}
        </p>}
        {workspace && activeEdge.checkedAt && <p className="text-xs text-ink-soft">{ru ? "Снимок" : "Snapshot"} {fmtDateTime(activeEdge.checkedAt, lang)} UTC</p>}
        {(showUsd || activeUsd) && <p className="mt-1 text-sm">
          {connectionUsdLabel(activeUsd, ru)}
          {activeUsd && <span className="block text-xs text-ink-soft">{ru ? "Хеши с сохранённым курсом" : "Hashes with a saved rate"} · {activeUsd.valued} / {activeUsd.hashes}</span>}
        </p>}
        {workspace && connection && <Button variant="quiet" size="sm" className="-ml-3" onClick={() => {
          setPanels(current => ({ ...current, bottom: true }));
          if (sheet) setPhoneSheet("transfers");
          requestAnimationFrame(() => connectionTable.current?.showConnection(connection.id, txId));
        }}>{ru ? "Найти в «Переводах»" : "Find in “Transfers”"}</Button>}
        {colorKey && !pathElements.edges.has(selected) && <Button size="sm" className="mt-2"
          disabled={!hiddenConnections.has(colorKey) && hiddenConnections.size >= MAX_HIDDEN_CONNECTIONS}
          onClick={() => changeConnectionVisibility([colorKey], !hiddenConnections.has(colorKey))}>
          {hiddenConnections.has(colorKey) ? (ru ? "Вернуть связь на граф" : "Restore connection to canvas")
            : (ru ? "Скрыть связь целиком" : "Hide entire connection")}
        </Button>}
        {colorKey && (onColorConnections || selectedColor) && <div className="mt-2 flex flex-wrap items-end gap-2 text-sm">
          {onColorConnections ? <Field label={ru ? "Цвет связи" : "Connection color"}>
            <Select value={selectedColor ?? ""}
              disabled={!selectedColor && coloredCount >= MAX_COLORED_CONNECTIONS}
              onChange={event => onColorConnections([colorKey], event.target.value || undefined)}>
              <option value="">{ru ? "По умолчанию" : "Default"}</option>
              {connectionPalette.map(([hex, russian, english]) => <option key={hex} value={hex}>{ru ? russian : english}</option>)}
              {selectedColor && !connectionPalette.some(([hex]) => hex === selectedColor) && <option value={selectedColor}>{selectedColor}</option>}
            </Select>
          </Field> : <span>{ru ? "Цвет связи" : "Connection color"} · {connectionPalette.find(([hex]) => hex === selectedColor)?.[ru ? 1 : 2] ?? selectedColor}</span>}
          {selectedColor && <span aria-hidden="true" className="mb-5 h-1.5 w-7 rounded" style={{ backgroundColor: selectedColor }} />}
          {onColorConnections && !selectedColor && coloredCount >= MAX_COLORED_CONNECTIONS &&
            <span className="basis-full text-xs text-ink-soft">{ru ? "Достигнут предел цветных связей" : "Colored connection limit reached"} · {MAX_COLORED_CONNECTIONS}</span>}
        </div>}
        {activeEvidence && activeEvidence.length > 0 && <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
          {ru ? "Доказательства связи" : "Connection evidence"}
          {activeEvidence.map(item => <a key={item.label} className="link" href={item.href}>{item.label}</a>)}
        </p>}
        <GraphEdgeTransactions key={[activeEdge.id, activeEdge.source, activeEdge.target, activeEdge.asset].join("|")} edge={activeEdge} lang={lang} hit={selection.found}
          annotations={annotations} valueTransfer={onChangeAnnotation ? (txId, quote, existing) => {
            if (!activeEdge.asset) return;
            const text = transferUsdLabel(activeEdge.asset, quote, ru) + " · " + activeEdge.asset + "/USD";
            if (existing) { onChangeAnnotation(existing.id, { ...existing, text, usdQuote: quote }); return; }
            const from = cyRef.current?.getElementById(activeEdge.source), to = cyRef.current?.getElementById(activeEdge.target);
            if (!from?.isNode() || !to?.isNode()) return;
            annotateNear(text, { x: (from.position("x") + to.position("x")) / 2, y: (from.position("y") + to.position("y")) / 2 }, { asset: activeEdge.asset, from: activeEdge.source.slice(2), to: activeEdge.target.slice(2), txId }, quote);
          } : undefined}
          pathStep={pathPicks.length ? (ru ? "Продолжить путь" : "Continue path") : (ru ? "Начать путь" : "Start path")}
          pickTransfer={canPickPath ? tx => {
            const leg = graphTransferLeg(activeEdge, tx);
            if (!leg) return;
            const error = legs[0] && joinGraphTransfers(legs[0], leg).error;
            if (error) {
              const messages = {
                asset: ru ? "Выберите перевод того же актива." : "Select a transfer of the same asset.",
                hash: ru ? "Выберите другой хеш транзакции." : "Select a different transaction hash.",
                direction: ru ? "Нужны два перевода через общего посредника между тремя разными адресами." : "Choose two transfers through one intermediary between three distinct addresses.",
                time: ru ? "Перевод от посредника должен быть позже перевода к нему." : "The payment from the intermediary must follow the payment to it.",
              };
              setPickError(messages[error]);
              return;
            }
            setPickError(undefined);
            setPathPicks([...pathPicks, { asset: activeEdge.asset, from: activeEdge.source, to: activeEdge.target, ...leg.witness }]);
          } : undefined}
          annotate={onChangeAnnotation && activeEdge.asset && annotations.length < CASE_ANNOTATION_LIMIT ? (txId, text) => {
            const cy = cyRef.current;
            if (!cy || !activeEdge.asset) return;
            const from = cy.getElementById(activeEdge.source), to = cy.getElementById(activeEdge.target);
            if (!from.isNode() || !to.isNode()) return;
            annotateNear(text, { x: (from.position("x") + to.position("x")) / 2, y: (from.position("y") + to.position("y")) / 2 },
              { asset: activeEdge.asset, from: activeEdge.source.slice(2), to: activeEdge.target.slice(2), txId });
          } : undefined} />
      </section>
    )}
    {inspectorNode && activeTransfers && (
      <section key={inspectorNode.id} hidden={!activeNode} onClickCapture={event => {
        const target = event.target instanceof Element ? event.target.closest<HTMLElement>("button, a, [role=button]") : null;
        nodeReturnControl.current = target;
      }} ref={nodePanel} tabIndex={-1} className={workspace ? "scroll-mt-4 space-y-3 text-sm" : "mt-4 scroll-mt-20 space-y-2 rounded-md border border-rule bg-surface p-4 text-sm"}
        aria-label={ru ? "Сведения об узле" : "Node details"}>
        {previousPeerId && <Button variant="quiet" size="sm" className="-ml-3" onClick={() => {
          setSelection({ id: previousPeerId, reveal: [previousPeerId], peerTrail: selection.peerTrail?.slice(0,-1), connectionsRequest: 1, scrollDetails: true });
        }}>{ru ? "← К контрагентам " : "← Back to counterparties of "}{shortAddr(networkNodes.get(previousPeerId)?.address ?? previousPeerId)}</Button>}
        {!workspace && <h3 className="break-words font-semibold">{activeView?.label?.trim() || inspectorNode.address || inspectorNode.fullLabel || inspectorNode.label}</h3>}
        {workspace && (activeScore !== undefined || serviceLabel) && <div className="flex flex-wrap items-center gap-1.5">
          {serviceLabel && <Badge tone="neutral">{serviceLabel}</Badge>}
          {activeScore !== undefined && <RiskBadge level={activeScore === null ? "unknown" : levelFromScore(activeScore)} lang={lang} size="sm" />}
          {activeScore !== undefined && activeScore !== null && <span className="font-mono text-sm font-bold tabular-nums">{activeScore}</span>}
        </div>}
        {inspectorNode.address && (workspace ? <div className="rounded-md bg-surface-2 px-3 pt-2">
          <p translate="no" className="font-mono text-sm break-all text-ink">{inspectorNode.address}</p>
          <div className="-ml-3"><GraphAddressCopy address={inspectorNode.address} ru={ru} /></div>
        </div> : <GraphAddressCopy address={inspectorNode.address} ru={ru} />)}
        {workspace && desk && inspectorNode.address && desk.expand(inspectorNode, matchingFlows, networkNodes, node => displayNodeLabel(node, nodeViews))}
        {workspace && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {(onEditNode || activeView?.note) && <Button variant="quiet" size="sm" className="-ml-3" icon={<StickyNote aria-hidden className="size-4" />}
            onClick={() => addressConnections.current?.open("notes")}>{ru ? "Заметка" : "Note"}</Button>}
          {inspectorNode.address && monitorAccess && <GraphWalletMonitor key={`monitor:${inspectorNode.id}`} address={inspectorNode.address} lang={lang} {...monitorAccess} />}
          {activeNode && <span className="ml-auto">{desk ? desk.nodeMenu(activeNode, nodeItems) : <GraphMoreMenu compact label={ru ? "Ещё действия с узлом" : "More node actions"} items={nodeItems} />}</span>}
        </div>}
        <GraphNodeTabs key={inspectorNode.id} ru={ru} connectionsRef={addressConnections}
          transfers={inspectorNode.address ? scope => <GraphNodeTransactions annotations={annotations} key={JSON.stringify([inspectorNode.id, scope?.id, scope?.asset])}
            address={inspectorNode.address!} lang={lang} scoped={Boolean(scope)} links={scope
              ? graphNodeTransfers(inspectorNode.id, matchingFlows.filter(edge => (!scope.asset || edge.asset === scope.asset) && (
                  (edge.source === inspectorNode.id && edge.target === scope.id) || (edge.target === inspectorNode.id && edge.source === scope.id)))).links
              : activeTransfers.links} open={openNodeTransfer} /> : undefined}
          peers={showTransfers => inspectorNode.address && <>{renderSnapshotPeers?.(inspectorNode.address)}<GraphCounterparties showTransfers={showTransfers} usdAnnotations={showUsd ? annotations : undefined} observations={network.categoryObservations} key={inspectorNode.id} id={inspectorNode.id} lang={lang}
          edges={matchingFlows} nodes={networkNodes} views={nodeViews} assessments={assessments} visible={visibleNodes}
          locked={peer => pathElements.nodes.has(peer.id) || Boolean(onEditNode && visibleNodes.has(peer.id)
            && !nodeViews?.[peer.id] && Object.keys(nodeViews ?? {}).length >= CASE_LIMITS.nodeViews)}
          branch={branch} toggle={setPeerVisible} inspect={peer => setSelection({
            id: peer.id, reveal: [inspectorNode.id, peer.id], scrollDetails: true,
            peerTrail: [...(selection.peerTrail ?? []), inspectorNode.id],
          })} open={(edge, hash) => setSelection({ id: edge.id, fromNode: inspectorNode.id, txId: hash,
            scrollDetails: Boolean(hash), found: hash ? { kind: "transaction", id: edge.id, title: hash, txId: hash } : undefined,
            reveal: [edge.source, edge.target] })} /></>}
          notes={onEditNode ? <div className="mt-3 space-y-3">
            <Field label={ru ? "Метка узла" : "Node label"}>
              <Input className="w-full" value={activeView?.label ?? ""}
                maxLength={CASE_LIMITS.nodeLabel} disabled={viewLimit} placeholder={inspectorNode.label} onBlur={onNodeTextBlur}
                onChange={event => onEditNode(inspectorNode, { label: event.target.value })} />
            </Field>
            <Field label={ru ? "Заметка узла" : "Node note"}>
              <Textarea className="w-full resize-y" value={activeView?.note ?? ""} rows={3}
                maxLength={CASE_LIMITS.nodeNote} disabled={viewLimit} onBlur={onNodeTextBlur} onChange={event => onEditNode(inspectorNode, { note: event.target.value })} />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={viewLimit} aria-pressed={Boolean(activeView?.pinned)}
                onClick={() => onEditNode(inspectorNode, { pinned: !activeView?.pinned })}>
                {activeView?.pinned ? (ru ? "Открепить" : "Unpin") : (ru ? "Закрепить узел" : "Pin node")}
              </Button>
              <Button size="sm" disabled={viewLimit} onClick={() => {
                onEditNode(inspectorNode, { hidden: !activeView?.hidden });
                if (!activeView?.hidden) {
                  setSelection({ id: "" });
                  if (pathElements.nodes.has(inspectorNode.id)) onClearPath?.();
                }
              }}>{activeView?.hidden ? (ru ? "Вернуть узел" : "Restore node") : (ru ? "Скрыть узел" : "Hide node")}</Button>
            </div>
            {viewLimit && <p className="text-xs text-ink-soft">{ru ? "Достигнут лимит настроенных узлов." : "The customized-node limit has been reached."}</p>}
          </div> : activeView?.note && <div className="mt-3">
            <h4 className="font-medium">{ru ? "Заметка узла" : "Node note"}</h4>
            <p className="whitespace-pre-wrap break-words">{activeView.note}</p>
          </div>}>
          {desk?.node(inspectorNode)}
          <NodeClassification node={inspectorNode} categories={categories} lang={lang} />
          {workspace && flowRoles.has(inspectorNode.id) && <p className="text-xs text-ink-soft">{ru ? "Роль на графе" : "Role on the graph"} · {flowRoles.get(inspectorNode.id)}</p>}
          {activeView?.hidden && <p className="text-xs text-warn-text">{ru
            ? "Узел скрыт в настройках графа и временно показан для просмотра."
            : "This node is hidden in the graph settings and temporarily visible here."}</p>}
          {activeView?.label?.trim() && <p className="break-all text-xs text-ink-soft">{ru ? "Метка аналитика" : "Analyst label"} · {inspectorNode.address ?? inspectorNode.fullLabel ?? inspectorNode.label}</p>}
          <NodeAssessment assessment={assessments.get(inspectorNode.address ?? "")} node={inspectorNode} lang={lang} />
          {inspectorNode.address && <NodeBalance assessment={assessments.get(inspectorNode.address)} lang={lang} />}
          {workspace && <NodeTransferCounts summary={activeTransfers} ru={ru} assessment={assessments.get(inspectorNode.address ?? "")}
            showScale={Boolean(inspectorNode.address) && viewSettings.labels.activity !== false} unloaded={unloadedAddresses?.includes(inspectorNode.address ?? "")} />}
          <NodeActivity summary={activeTransfers} lang={lang} usdAnnotations={showUsd ? annotations : undefined} open={edge => setSelection({ id: edge.id, fromNode: inspectorNode.id, scrollDetails: true })} />
          {inspectorNode.address && activeTransfers.links.length > 0 && <GraphDirectExposure focus={inspectorNode.address} usdAnnotations={showUsd ? annotations : undefined} key={`exposure:${inspectorNode.id}`} lang={lang}
            links={activeTransfers.links} observations={network.categoryObservations}
            open={edge => setSelection({ id: edge.id, fromNode: inspectorNode.id })} />}
          {inspectorNode.address && activeTransfers.links.length > 0 && <GraphIndirectExposure pathAction={pathAction} key={`indirect:${inspectorNode.id}`} focus={inspectorNode.id}
            edges={visible.edges} observations={network.categoryObservations} lang={lang}
            open={openNodeTransfer} />}
          {inspectorNode.address && monitorAccess && <WalletBlockAction showStatus={!!activeNode} key={inspectorNode.address}
            address={inspectorNode.address} lang={lang} {...monitorAccess} />}
          {!workspace && inspectorNode.address && monitorAccess && <GraphWalletMonitor key={`monitor:${inspectorNode.id}`} address={inspectorNode.address} lang={lang} {...monitorAccess} />}
          {workspace && activeTransfers.links.some(link => link.peer === inspectorNode.id || !inspectorNode.address) && <ul className="mt-3 max-h-64 divide-y divide-rule overflow-auto border-y border-rule"
            aria-label={ru ? "Переводы узла на графе" : "Node transfers on the graph"}>
            {activeTransfers.links.filter(link => link.peer === inspectorNode.id || !inspectorNode.address).map(({ edge, peer, direction }) => {
              const node = visibleNodes.get(peer);
              const movement = direction === "out" ? (ru ? "Исходящий" : "Outgoing")
                : direction === "in" ? (ru ? "Входящий" : "Incoming") : (ru ? "Самоперевод" : "Self-transfer");
              return <li key={edge.id}>
                <Button variant="quiet" size="sm" fullWidth onClick={() => setSelection({ id: edge.id, fromNode: inspectorNode.id })}>
                  <span className="block w-full min-w-0 py-1 text-left font-normal text-ink">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <span className="text-xs text-ink-soft">{movement}</span>
                      {edge.asset && edge.volume !== undefined && <span className="font-medium tabular-nums">{edgeAmount(edge, d.locale)} {edge.asset}</span>}
                    </span>
                    <span className="block break-all text-xs text-ink" title={node?.address}>{node ? displayNodeLabel(node, nodeViews) : peer}</span>
                  </span>
                </Button>
              </li>;
            })}
          </ul>}
          {!workspace && inspectorNode.address && <p className="mt-2"><a className="link inline-flex min-h-11 items-center" target="_blank" rel="noreferrer"
            href={href("/entities?address=" + encodeURIComponent(inspectorNode.address), lang)}>
            {ru ? "Метки адреса в каталоге ↗" : "Address labels in catalog ↗"}
          </a></p>}
          {!workspace && inspectorNode.address && !checkId && <a className="link inline-flex min-h-11 items-center" href={href(`/report/${inspectorNode.address}`, lang)}>{ru ? "Открыть отдельную проверку" : "Open a separate check"}</a>}
          {/* Entity nodes come only from reports saved while OpenSanctions was used. */}
          {inspectorNode.type === "entity" && <a className="link inline-flex min-h-11 items-center" target="_blank" rel="noreferrer" href={`https://www.opensanctions.org/entities/${encodeURIComponent(inspectorNode.id.slice(2))}/`}>OpenSanctions</a>}
          {activeView?.pinned && <p className="mt-2 text-xs text-ink-soft">{ru ? "Положение закреплено" : "Position pinned"}</p>}
          {walletStatus && <p className="mt-1 text-ink-soft" role="status">{
            walletStatus === "loading" ? (ru ? "Загружаем второй уровень…" : "Loading the second hop…")
            : walletStatus === "error" ? (ru ? "Не удалось загрузить связи. Нажмите на адрес, чтобы повторить." : "Could not load connections. Select the address to retry.")
            : walletStatus === "empty" ? (ru ? "Других связей в окне проверки нет." : "No other connections in the check window.")
            : walletStatus === "truncated" ? (ru ? "Второй уровень загружен с ограниченным охватом." : "Second hop loaded with limited coverage.")
            : (ru ? "Второй уровень загружен." : "Second hop loaded.")
          }</p>}
        </GraphNodeTabs>
      </section>
    )}
  </>;

  const root = {
    ref: surface,
    onPaste: (event: ClipboardEvent<HTMLDivElement>) => {
      if (event.defaultPrevented || !onPasteAddress || !nodeShortcutTarget(event.target)) return;
      const input = event.clipboardData.getData("text/plain");
      if (!input.trim()) return;
      event.preventDefault();
      void onPasteAddress(input).then(address => {
        if (address) selectFromSearch({ kind: "address", id: "a:" + address, title: address }, false);
      });
    },
    onCopy: copySelected, onCut: copySelected,
    onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (drawingArrow) {
        if (event.key === "Escape") {
          event.preventDefault(); event.stopPropagation();
          setSelection({ id: selected });
          box.current?.focus({ preventScroll: true });
        }
        return;
      }
      if (event.key === "Escape" && picked.length && !event.defaultPrevented) {
        event.preventDefault(); event.stopPropagation();
        setPicked([]);
        return;
      }
      // A phone: Esc closes the open sheet.
      if (event.key === "Escape" && sheet && !event.defaultPrevented && (phoneSheet || hasDetails)) {
        event.preventDefault();
        if (phoneSheet) setPhoneSheet("");
        else closeInspector();
        return;
      }
      if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
        || (event.key !== "Delete" && event.key !== "Backspace") || !canEditSelected || !nodeShortcutTarget(event.target)) return;
      event.preventDefault();
      dismissNode();
    },
  };
  const canvasStyle = { backgroundColor: GRAPH.canvas, backgroundImage: `radial-gradient(circle, ${GRAPH.dot} 1px, transparent 1.25px)`, backgroundSize: "22px 22px", backgroundPosition: "center" };
  const canvasBox = <div ref={box} data-flow-preview={simpleFlow || undefined} tabIndex={workspace ? 0 : -1}
    // Sync the renderer before hit testing if scrolling or toolbars moved the canvas.
    onPointerDownCapture={() => cyRef.current?.resize()} aria-keyshortcuts={onPasteAddress ? "Control+V Meta+V" : undefined} onPointerEnter={() => cyRef.current?.resize()}
    className={workspace ? "size-full" : "h-[max(360px,60dvh)] w-full sm:h-[480px]"} role="img" aria-label={d.graph.title} />;
  const canvasMessages = <>
    {emptyHint && <div className="pointer-events-none absolute inset-x-4 top-1/2 mx-auto max-w-md -translate-y-1/2 rounded-md border border-rule bg-surface p-3 text-center text-sm text-ink-soft">{emptyHint}</div>}
    {(!ready || mapError) && <p className="pointer-events-none absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-ink-soft">
      {mapError ? (workspace ? (ru ? "Граф недоступен. Узлы — в панели «Узлы», переводы — в «Переводах»." : "Map unavailable. Nodes are in “Nodes”, transfers in “Transfers”.")
        : (ru ? "Граф недоступен. Выберите узел или связь в списке под графом." : "Map unavailable. Select a node or connection from the list below the map.")) : d.graph.loading}
    </p>}
  </>;
  const zoomIn = <Button variant="quiet" size="icon" onClick={() => zoom(1.25)} aria-label={ru ? "Увеличить масштаб" : "Zoom in"} title={ru ? "Увеличить масштаб" : "Zoom in"}><Plus size={16} aria-hidden /></Button>;
  const zoomOut = <Button variant="quiet" size="icon" onClick={() => zoom(1 / 1.25)} aria-label={ru ? "Уменьшить масштаб" : "Zoom out"} title={ru ? "Уменьшить масштаб" : "Zoom out"}><Minus size={16} aria-hidden /></Button>;
  const fitButton = <Button variant="quiet" size="sm" icon={<Scan size={16} aria-hidden />} onClick={() => fitGraph()}>{ru ? "Вписать" : "Fit"}</Button>;
  const canvasReady = ready && !mapError && hasCanvasContent;

  // Отчёт (05-app.md, б): карта без панели инструментов — в углу «−», «+», «Вписать», под картой легенда в одну строку.
  if (!workspace) return <div {...root}>
    {savedHistory && <div className="mb-3">{savedHistory}</div>}
    <div className="relative overflow-hidden rounded-md border border-rule" style={canvasStyle}>
      {canvasBox}
      {canvasReady && <div role="group" aria-label={ru ? "Масштаб карты" : "Map zoom"}
        className="absolute right-2 bottom-2 z-[1] flex items-center gap-0.5 rounded-full border border-rule bg-surface p-0.5 shadow-pop">
        {zoomOut}{zoomIn}{fitButton}
      </div>}
      {canvasMessages}
    </div>
    {mapError && nodePicker && <div className="mt-3 max-w-md">{nodePicker}</div>}
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft" aria-label={ru ? "Легенда" : "Legend"}>{legendItems}</ul>
    {peerLinks}
    <div ref={detailsSidebar}>{inspectorBody}</div>
    {coverage && <div className="mt-4">{coverage}</div>}
    {remainingList && <div className="mt-4">{remainingList}</div>}
    {checkId && network !== graph && <p className="mt-3 text-sm text-ink-soft">{ru
      ? "Раскрытые ветки добавлены к просмотру. Выгрузка Excel относится к сохранённому снимку отчёта."
      : "Expanded branches are shown in this view. The Excel export uses the saved report snapshot."}</p>}
  </div>;

  // Стол расследования (05-app.md, г): шапка 56, слева «Узлы» 280, холст, справа инспектор 360, внизу «Переводы» 200.
  const moreMenu = <GraphMoreMenu compact label={ru ? "Ещё" : "More"} items={menuItems} />;
  const headerRow = <div className="flex h-14 shrink-0 items-center gap-2 border-b border-rule bg-paper px-3 max-lg:h-12 max-lg:gap-1 max-lg:px-1">
    <div className="flex min-w-0 flex-1 items-center gap-2 max-lg:gap-1">{header?.start}</div>
    <div className="flex shrink-0 items-center gap-2">{desktop ? header?.end : header?.narrowEnd}{moreMenu}</div>
  </div>;

  const transferCount = flowEdges.reduce((sum, edge) => sum + (edge.transactions?.length ?? 0), 0);
  const times = flowEdges.flatMap(edge => (edge.transactions ?? []).flatMap(tx => tx.timestamp === undefined ? [] : [tx.timestamp]));
  const dayText = (ms: number, year = true) => new Date(ms).toLocaleDateString(d.locale, { day: "2-digit", month: "2-digit", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" });
  const dayRange = (from: number, through: number) => {
    const [a, b] = [new Date(from), new Date(through)];
    if (a.getUTCFullYear() !== b.getUTCFullYear()) return `${dayText(from)} – ${dayText(through)}`;
    if (a.getUTCMonth() !== b.getUTCMonth() || !ru) return `${dayText(from, false)} – ${dayText(through)}`;
    return `${String(a.getUTCDate()).padStart(2, "0")}–${dayText(through)}`;
  };
  const filterPills = activeFilter ? [
    activeFilter.asset,
    (activeFilter.from !== undefined || activeFilter.until !== undefined) && (activeFilter.from !== undefined && activeFilter.until !== undefined
      ? dayRange(activeFilter.from, activeFilter.until - 86_400_000)
      : activeFilter.from !== undefined ? (ru ? "с " : "from ") + dayText(activeFilter.from) : (ru ? "по " : "through ") + dayText(activeFilter.until! - 86_400_000)),
    activeFilter.minimum !== undefined && activeFilter.asset && `${ru ? "от" : "from"} ${formatGraphUnits(activeFilter.minimum.toString(), activeFilter.asset, d.locale)} ${activeFilter.asset}`,
  ].filter((pill): pill is string => Boolean(pill)) : [];
  const filtered = filterCount > 0;
  function resetFilters() {
    viewport.current = null;
    setViewSettings(current => ({ ...current, direction: "all", riskOnly: false, transferFilter: undefined }));
  }
  const transfersTitle = `${ru ? "Переводы" : "Transfers"} · ${transferCount}`;
  const transfersTools = <>
    {filterPills.map(pill => <span key={pill} className="type-pill inline-flex h-8 shrink-0 items-center rounded-full border border-line-strong bg-surface px-3 text-ink">{pill}</span>)}
    {showFilters && <Button size="sm" className="shrink-0 aria-expanded:border-ink" aria-expanded={filtersOpen} aria-controls={filtersOpen ? filtersId : undefined}
      icon={<SlidersHorizontal size={16} aria-hidden />} onClick={() => setFiltersOpen(open => !open)}>
      {ru ? "Фильтры" : "Filters"}{filterCount > 0 && ` · ${filterCount}`}</Button>}
    {filtered && <Button variant="quiet" size="sm" className="shrink-0 px-3" onClick={resetFilters}>{ru ? "Сбросить" : "Reset"}</Button>}
  </>;
  const filtersCard = filtersOpen && showFilters && <section id={filtersId} aria-label={ru ? "Фильтры" : "Filters"}
    className={sheet ? "space-y-2 rounded-md border border-rule p-3" : "absolute bottom-3 left-3 z-[4] max-h-[calc(100%-1.5rem)] w-[min(40rem,calc(100%-1.5rem))] space-y-2 overflow-y-auto rounded-window border border-rule bg-surface p-4 shadow-pop"}>
    <div className="flex items-center justify-between gap-2">
      <h2 className="type-h3">{ru ? "Фильтры" : "Filters"}</h2>
      <Button variant="quiet" size="icon" aria-label={ru ? "Закрыть фильтры" : "Close filters"} onClick={() => setFiltersOpen(false)}><X size={18} aria-hidden /></Button>
    </div>
    {filterFields}
  </section>;
  const transfersTable = <GraphConnectionTable ref={connectionTable} lang={lang} visible={flowEdges} matching={matchingFlows} names={nodeNames}
    filter={activeFilter} current={activeEdge ? { id: selected, txId } : undefined} onLocate={ready && !mapError ? openTransfer : undefined}
    className={sheet ? "" : "h-full"} />;
  const transfersId = toolsId + "-transfers";
  const bottomPanel = <section aria-label={transfersTitle} className={`flex shrink-0 flex-col border-t border-rule bg-surface ${panels.bottom ? "h-[200px]" : "h-11"}`}>
    <div className="flex h-11 shrink-0 items-center gap-2 pl-3">
      <h2 className="shrink-0 text-sm font-bold tabular-nums">{transfersTitle}</h2>
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">{transfersTools}</div>
      <Button variant="quiet" size="icon" aria-expanded={panels.bottom} aria-controls={transfersId}
        aria-label={panels.bottom ? (ru ? "Свернуть «Переводы»" : "Collapse “Transfers”") : (ru ? "Развернуть «Переводы»" : "Expand “Transfers”")}
        onClick={() => setPanels(current => ({ ...current, bottom: !current.bottom }))}>
        {panels.bottom ? <ChevronDown size={18} aria-hidden /> : <ChevronUp size={18} aria-hidden />}
      </Button>
    </div>
    <div id={transfersId} hidden={!panels.bottom} className="min-h-0 flex-1 px-3 pb-2">{transfersTable}</div>
  </section>;

  const nodesBody = <>
    {addressField}
    {graphSearch}
    {hasGraph && <GraphNodeList ru={ru} rows={nodeRows} selected={activeNode?.id ?? ""} select={id => {
      const node = visibleNodes.get(id);
      if (!node) return;
      setPhoneSheet("");
      selectNode(node, true);
    }} restore={onEditNode ? id => { const node = networkNodes.get(id); if (node) onEditNode(node, { hidden: false }); } : undefined} />}
    {desk?.groups(activeGroup, id => { setPicked([]); setPhoneSheet(""); setSelection({ id: "group:" + id }); })}
    {remainingList}
    {hiddenNodes.size > 0 && <Button size="sm" onClick={() => {
      viewport.current = null;
      setHiddenNodes(new Set());
    }}>{ru ? `Вернуть скрытые (${hiddenNodes.size})` : `Restore hidden (${hiddenNodes.size})`}</Button>}
    {addressList}
  </>;

  const riskCount = (level: "high" | "medium" | "low") => nodeRows.filter(row => !row.hidden && row.risk === level).length;
  const summaryBody = <div className="space-y-4 text-sm">
    <dl className="grid grid-cols-3 gap-2">
      {([[ru ? "Узлы" : "Nodes", visible.nodes.length], [ru ? "Связи" : "Links", flowEdges.length], [ru ? "Переводы" : "Transfers", transferCount]] as const).map(([name, value]) =>
        <div key={name} className="rounded-md bg-surface-2 px-3 py-2"><dt className="text-xs text-ink-soft">{name}</dt><dd className="type-h3 tabular-nums">{value}</dd></div>)}
    </dl>
    <div className="flex flex-wrap gap-1.5">
      <Badge tone="danger">{d.level.high} · {riskCount("high")}</Badge>
      <Badge tone="warn">{d.level.medium} · {riskCount("medium")}</Badge>
      <Badge tone="safe">{d.level.low} · {riskCount("low")}</Badge>
    </div>
    <p className="text-xs text-ink-soft">{[
      times.length ? `${ru ? "Период" : "Period"} ${dayRange(Math.min(...times), Math.max(...times))}` : (ru ? "Даты переводов не сохранены" : "No saved transfer dates"),
      storedHidden.size > 0 && `${plural(storedHidden.size, ru ? ["скрыт", "скрыто", "скрыто"] : ["hidden", "hidden"], lang)} ${storedHidden.size}`,
      desk?.groupCount && `${plural(desk.groupCount, ru ? ["группа", "группы", "групп"] : ["group", "groups"], lang)} ${desk.groupCount}`,
      annotations.length > 0 && `${plural(annotations.length, ru ? ["заметка", "заметки", "заметок"] : ["note", "notes"], lang)} ${annotations.length}`,
    ].filter(Boolean).join(" · ")}</p>
    {footer?.(showConnection)}
    {annotationList}
    {peerLinks}
    <TronTransferConflicts disputes={network.tronTransferConflicts} lang={lang} renderDecision={renderTransferDecision} />
    {savedHistory}
    {coverage}
    {legendRows}
    <p className="rounded-md bg-surface-2 p-3 font-semibold">{ru ? "Нажмите на узел или связь — подробности появятся здесь." : "Select a node or a connection to see its details here."}</p>
  </div>;

  const closeLabel = ru ? "Закрыть и снять выбор" : "Close and clear selection";
  const inspectorHeader = <div className="flex items-start gap-1 pt-3 pb-2 pl-4 pr-2">
    <h2 className="type-h2 min-w-0 flex-1 wrap-anywhere">{inspectorTitle}</h2>
    {hasDetails && <Button variant="quiet" size="icon" aria-label={closeLabel} title={closeLabel} onClick={closeInspector}><X size={18} aria-hidden /></Button>}
  </div>;
  const strip = (side: "left" | "right", label: string) => <div className={`flex w-12 shrink-0 flex-col items-center bg-surface py-2 ${side === "left" ? "border-r" : "border-l"} border-rule`}>
    <Button variant="quiet" size="icon" aria-expanded={false} aria-label={label} title={label} onClick={() => setPanels(current => ({ ...current, [side]: true }))}>
      {side === "left" ? <PanelLeftOpen size={18} aria-hidden /> : <PanelRightOpen size={18} aria-hidden />}
    </Button>
  </div>;
  const collapse = (side: "left" | "right", label: string) => <Button size="icon" aria-expanded aria-label={label} title={label}
    className={`absolute top-1/2 z-[2] -translate-y-1/2 shadow-plate ${side === "left" ? "left-2" : "right-2"}`}
    onClick={() => setPanels(current => ({ ...current, [side]: false }))}>
    {side === "left" ? <PanelLeftClose size={18} aria-hidden /> : <PanelRightClose size={18} aria-hidden />}
  </Button>;
  const nodesLabel = ru ? "Узлы" : "Nodes";
  const leftColumn = panels.left ? <aside aria-label={nodesLabel} className="flex w-[280px] shrink-0 flex-col border-r border-rule bg-surface">
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">{nodesBody}</div>
  </aside> : strip("left", ru ? "Показать панель «Узлы»" : "Show the “Nodes” panel");
  const rightColumn = panels.right ? <aside aria-label={inspectorTitle} className="flex w-[360px] shrink-0 flex-col border-l border-rule bg-surface">
    {inspectorHeader}
    <div ref={detailsSidebar} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-4">{hasDetails ? inspectorBody : summaryBody}</div>
  </aside> : strip("right", ru ? "Показать инспектор" : "Show the inspector");

  const divider = <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-rule" />;
  const capsule = canvasReady && <div role="toolbar" aria-label={ru ? "Инструменты холста" : "Canvas tools"}
    className="absolute bottom-3 left-1/2 z-[3] flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto rounded-full border border-rule bg-surface p-1 shadow-pop">
    {editControls}{editControls && divider}
    {desktop && <>{zoomOut}<span className="w-12 shrink-0 text-center font-mono text-sm tabular-nums">{Math.round(zoomLevel * 100)} %</span>{zoomIn}</>}
    {fitButton}
    {desktop && desk?.arrange && <>{divider}<div role="group" aria-label={ru ? "Расставить" : "Arrange"} className="flex shrink-0 rounded-full bg-surface-2 p-0.5">
      {([undefined, "time"] as const).map(order => <Button key={order ?? "steps"} variant="quiet" size="sm" aria-pressed={desk.order === order}
        className="aria-pressed:bg-surface aria-pressed:shadow-card" onClick={() => arrange(order)}>
        {order ? (ru ? "Время" : "Time") : (ru ? "Шаги" : "Steps")}</Button>)}
    </div></>}
    {onChangeAnnotation && <Button variant="quiet" size="sm" aria-pressed={addingAnnotation} disabled={annotations.length >= CASE_ANNOTATION_LIMIT}
      icon={<StickyNote size={16} aria-hidden />} onClick={addAnnotation}>{ru ? "Заметка" : "Note"}</Button>}
    {desk && <Button variant="quiet" size="sm" className="aria-pressed:bg-surface-2 max-md:hidden" aria-pressed={frameMode}
      title={ru ? "Протяните по пустому месту холста, чтобы выбрать несколько узлов" : "Drag across an empty part of the canvas to pick several nodes"}
      icon={<SquareDashed size={16} aria-hidden />} onClick={() => setFrameMode(value => !value)}>{ru ? "Рамка" : "Frame"}</Button>}
  </div>;
  const statusCard = <div className="pointer-events-none absolute top-10 left-3 z-[2] flex max-h-[calc(100%-8rem)] w-[min(30rem,calc(100%-1.5rem))] flex-col gap-2 overflow-y-auto *:pointer-events-auto">
    {toolbar}
    {initialFocus?.kind === "transaction" && focusMatches.length !== 1 && <div className="space-y-2 rounded-md border border-rule bg-surface p-3 text-sm shadow-pop">
      <p role="status">{focusMatches.length ? (ru ? "Выберите направление перевода" : "Choose a transfer direction")
        : (ru ? "В этой версии графа нет связи с таким хешем." : "No connection in this graph version contains this hash.")} · <span className="break-all font-mono" translate="no">{initialFocus.value}</span></p>
      <div className="flex flex-wrap gap-2">{focusMatches.map(match => <Button key={match.id} size="sm" className="break-all"
        aria-pressed={selected === match.id} onClick={() => selectFromSearch({ kind: "transaction", id: match.id, txId: match.txId, title: initialFocus.value, endpoints: match.nodes }, true)}>
        {match.nodes.map(id => labels.get(id) ?? id).join(" → ")}
      </Button>)}</div>
    </div>}
    <div className="space-y-2 rounded-md border border-rule bg-surface p-3 shadow-pop empty:hidden">{statuses}</div>
    {labelPanel && <section aria-label={ru ? "Вид графа" : "Graph view"} className="rounded-md border border-rule bg-surface p-3 shadow-pop">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="type-h3">{ru ? "Вид графа" : "Graph view"}</h2>
        <Button variant="quiet" size="icon" aria-label={ru ? "Закрыть вид графа" : "Close graph view"} onClick={() => setShowViewControls(false)}><X size={18} aria-hidden /></Button>
      </div>
      {labelPanel}
    </section>}
  </div>;
  const counts = hasGraph && <p role="status" className="pointer-events-none absolute top-3 left-3 z-[1] font-mono text-xs text-ink-soft tabular-nums">{[
    `${ru ? "Узлы" : "Nodes"} ${visible.nodes.length}${visible.nodes.length < matchingGraph.nodes.length ? (ru ? " из " : " of ") + matchingGraph.nodes.length : ""}`,
    `${ru ? "Связи" : "Links"} ${flowEdges.length}${flowEdges.length < matchingFlows.length ? (ru ? " из " : " of ") + matchingFlows.length : ""}`,
    unloadedAddresses?.length ? (ru ? `загружается ${unloadedAddresses.length}` : `loading ${unloadedAddresses.length}`) : (ru ? "загружено всё" : "all loaded"),
  ].join(" · ")}</p>;

  const canvasArea = <div onPointerLeave={leavePreview} className="relative min-h-0 flex-1 overflow-hidden" style={canvasStyle}>
    {/* Cytoscape makes its container `position: relative`, so the box fills a positioned wrapper instead of being one. */}
    <div className="absolute inset-0">{canvasBox}</div>
    {counts}
    {statusCard}
    {desktop && panels.left && collapse("left", ru ? "Свернуть панель «Узлы»" : "Collapse the “Nodes” panel")}
    {desktop && panels.right && collapse("right", ru ? "Свернуть инспектор" : "Collapse the inspector")}
    {!sheet && filtersCard}
    {capsule}
    {desktop && showMinimap && canvasReady && rendered && <GraphMinimap core={rendered.core} id={minimapId} ru={ru} className="absolute right-3 bottom-[4.75rem]" />}
    {!commandsOpen && !drawingArrow && hover && (hoveredArrow || hoveredTransfers) && <aside ref={preview} key={hover.id}
      aria-label={hoveredArrow ? (ru ? "Кратко о связи" : "Connection preview") : (ru ? "Кратко об узле" : "Node preview")}
      onPointerEnter={keepPreview} onPointerLeave={leavePreview} onFocus={keepPreview} onBlur={leavePreview}
      className="absolute z-[3] w-56 max-w-[calc(100%_-_1rem)] overflow-auto overscroll-contain rounded-md border border-rule bg-surface p-3 shadow-pop"
      style={{ [hover.horizontal]: hover.offsetX, top: hover.top, maxHeight: `calc(100% - ${hover.top + 8}px)` }}>
      {hoveredNode && hoveredTransfers && <><p className="break-words text-sm font-semibold">{displayNodeLabel(hoveredNode, nodeViews)}</p>
      {hoveredNode.address && <GraphAddressCopy address={hoveredNode.address} ru={ru} showField />}
      <NodeClassification node={hoveredNode} categories={categories} lang={lang} />
      <NodeAssessment assessment={assessments.get(hoveredNode.address ?? "")} node={hoveredNode} lang={lang} />
        {hoveredNode.address && <NodeBalance assessment={assessments.get(hoveredNode.address)} lang={lang} />}
      <div className="mt-2"><NodeTransferCounts summary={hoveredTransfers} ru={ru} assessment={assessments.get(hoveredNode.address ?? "")}
          showScale={Boolean(hoveredNode.address) && viewSettings.labels.activity !== false} unloaded={unloadedAddresses?.includes(hoveredNode.address ?? "")} /></div>
      <NodeActivity summary={hoveredTransfers} lang={lang} usdAnnotations={showUsd ? annotations : undefined} />
      <Button size="sm" className="mt-2" onClick={() => {
        setHover(undefined);
        setSelection({ id: hoveredNode.id, reveal: selection.reveal, scrollDetails: true });
        if (hoveredNode.id === activeNodeId) nodePanel.current?.focus({ preventScroll: true });
      }}>{ru ? "Открыть карточку" : "Open node details"}</Button></>}
      {hoveredArrow && <>
        <p className="text-sm font-semibold tabular-nums">{edgeAmount(hoveredArrow, d.locale)} {hoveredArrow.asset}</p>
        {(showUsd || hoveredUsd) && <p className="text-xs">{connectionUsdLabel(hoveredUsd, ru)}</p>}
        <p className="mt-1 break-words font-mono text-xs" translate="no">{flowLabel(hoveredArrow)}</p>
        <p className="mt-2 text-xs">{connectionCountText(hoveredArrow, ru)}</p>
        <p className="text-xs">{ru ? "Хешей в снимке" : "Saved hashes"} · {new Set(hoveredArrow.transactions?.map(tx => tx.txId)).size}</p>
        <p className="text-xs text-ink-soft"><ConnectionPeriod edge={hoveredArrow} lang={lang} /></p>
        <Button size="sm" className="mt-2" onClick={() => {
          setHover(undefined);
          setSelection({ id: hoveredArrow.connectionId ?? hoveredArrow.id, txId: hoveredArrow.txId, scrollDetails: true });
        }}>{ru ? "Открыть связь" : "Open connection"}</Button>
      </>}
    </aside>}
    {!drawingArrow && activeNode?.address && <div
      ref={nodeActions} role="group" aria-label={ru ? "Действия с адресом на графе" : "Canvas address actions"} className="graph-node-actions absolute z-[2] flex -translate-x-1/2 -translate-y-1/2"
      style={{ visibility: "hidden" }}>
      <span className="graph-action-wallet" title={activeNode.address} translate="no">{shortAddr(activeNode.address)}</span>
      {branchAction && <Button variant="quiet" size="sm" title={expandAddressLabel} aria-label={expandAddressLabel}
        disabled={Boolean(branch?.pending)} onClick={() => { if (activeNode.address) branch?.expand(activeNode.address); }}
        className="graph-node-action">
        <span aria-hidden="true">{branch?.pending === activeNode.address ? <LoaderCircle className="motion-safe:animate-spin" /> : <Plus />}</span>
      </Button>}
      {canDismiss && <Button variant="quiet" size="sm" title={canEditSelected ? nodeActionLabel + " (Del)" : nodeActionLabel} aria-label={nodeActionLabel} aria-keyshortcuts={canEditSelected ? "Delete Backspace" : undefined} onClick={dismissNode}
        className="graph-node-action" data-tone="danger"><span aria-hidden="true"><X /></span></Button>}
      <Button variant="quiet" size="sm" ref={commandToggle} aria-expanded={commandsOpen} aria-controls={commandsOpen ? commandId : undefined}
        title={ru ? "Команды узла" : "Node commands"} aria-label={ru ? "Команды узла" : "Node commands"}
        className="graph-node-action" data-tone="mute"
        onClick={() => setSelection({ ...selection, commands: !commandsOpen, scrollDetails: false })}>
        <span aria-hidden="true"><Ellipsis /></span>
      </Button>
    </div>}
    {commandsOpen && activeNode?.address && <div id={commandId} ref={commandPanel} role="group" data-node-commands=""
      aria-label={ru ? "Команды выбранного узла" : "Selected node commands"}
      className="absolute z-[4] grid max-h-[calc(100%_-_8px)] w-60 max-w-[calc(100%_-_8px)] overflow-auto rounded-md border border-rule bg-surface p-2 shadow-pop"
      style={{ visibility: "hidden" }} onKeyDown={event => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setSelection({ ...selection, commands: false });
          commandToggle.current?.focus({ preventScroll: true });
        }
      }}>
      <GraphAddressCommands key={activeNode.id} address={activeNode.address} ru={ru}
        annotate={onChangeAnnotation && { disabled: annotations.length >= CASE_ANNOTATION_LIMIT, run: annotateSelected }}
        pin={onEditNode && { pinned: Boolean(activeView?.pinned), disabled: viewLimit,
          run: () => onEditNode(activeNode, { pinned: !activeView?.pinned }) }}
        arrange={onArrangePeers && activeTransfers?.peers ? { disabled: !canArrange, run: arrangeSelected } : undefined} />
      {monitorAccess && <WalletBlockAction address={activeNode.address} lang={lang} {...monitorAccess} />}
      {onChangeAnnotation && <Button variant="quiet" size="sm" fullWidth
        title={!arrowTargets.length ? (ru ? "Нужен ещё один видимый адрес той же сети." : "Show another address on the same network.") : undefined}
        disabled={!arrowTargets.length || annotations.length >= CASE_ANNOTATION_LIMIT}
        onClick={() => { setAddingAnnotation(false); setHover(undefined); setSelection({ ...selection, commands: false, arrow: { to: "" } }); }}>
        <span className="block w-full text-left">{ru ? "Провести стрелку-гипотезу" : "Draw hypothesis arrow"}</span></Button>}
      {canEditSelected && <Button variant="quiet" size="sm" fullWidth onClick={dismissNode}>
        <span className="flex w-full items-center justify-between gap-2 text-left text-danger-text">{nodeActionLabel}<kbd className="text-xs text-ink-soft">Del</kbd></span>
      </Button>}
      {hideGroups && hideGroups.size > 0 && <div className="border-t border-rule px-2 py-2">
        <Field label={ru ? "Скрыть связи узла" : "Hide node connections"}>
          <Select value="" onChange={event => {
            const group = hideGroups.get(event.target.value as ConnectionGroup);
            if (group) changeConnectionVisibility([...group], true);
          }}>
            <option value="" disabled>{ru ? "Выберите группу" : "Choose group"}</option>
            {(Object.keys(groupTitles) as ConnectionGroup[]).map(group => {
              const count = hideGroups.get(group)?.size;
              return count ? <option value={group} key={group} disabled={hiddenConnections.size + count > MAX_HIDDEN_CONNECTIONS}>
                {groupTitles[group]} · {count}</option> : null;
            })}
          </Select>
        </Field>
        {hiddenConnections.size + (hideGroups.get("all")?.size ?? 0) > MAX_HIDDEN_CONNECTIONS &&
          <p className="mt-1 text-xs text-ink-soft">{ru ? "Ещё можно скрыть связей" : "Remaining hidden connection capacity"} · {MAX_HIDDEN_CONNECTIONS - hiddenConnections.size}</p>}
      </div>}
      {onColorConnections && incidentKeys.length > 0 && <div className="border-t border-rule px-2 py-2">
        <Field label={`${ru ? "Цвет видимых связей узла" : "Color visible connections"} · ${incidentKeys.length}`}>
          <Select value="" onChange={event => {
            const color = event.target.value;
            if (color) onColorConnections(incidentKeys, color === "reset" ? undefined : color);
          }}>
            <option value="" disabled>{ru ? "Выбрать цвет" : "Choose color"}</option>
            {connectionPalette.map(([hex, russian, english]) => <option key={hex} value={hex} disabled={bulkColorLimit}>{ru ? russian : english}</option>)}
            <option value="reset">{ru ? "По умолчанию" : "Default"}</option>
          </Select>
        </Field>
        {bulkColorLimit && <p className="mt-1 text-xs text-ink-soft">{ru ? "Предел цветных связей" : "Colored connection limit"} · {MAX_COLORED_CONNECTIONS}</p>}
      </div>}
    </div>}
    {canvasMessages}
  </div>;

  // Телефон: холст под шапкой 48 px; внизу «Граф · Узлы · Переводы» — листы на 60 %; узел открывает лист инспектора на 40 → 90 %.
  const segments = [["", ru ? "Граф" : "Graph"], ["nodes", nodesLabel], ["transfers", ru ? "Переводы" : "Transfers"]] as const;
  const sheetHeader = (title: string, close: () => void, grow?: ReactNode) => <div className="flex shrink-0 items-center gap-1 pt-1 pr-2 pl-4">
    <h2 className="type-h3 min-w-0 flex-1 truncate">{title}</h2>
    {grow}
    <Button variant="quiet" size="icon" aria-label={ru ? "Закрыть лист" : "Close sheet"} onClick={close}><X size={18} aria-hidden /></Button>
  </div>;
  const sheetClass = "absolute inset-x-0 bottom-12 z-[6] flex flex-col rounded-t-window border-t border-rule bg-surface shadow-pop";
  const growLabel = tallSheet ? (ru ? "Свернуть лист" : "Shrink sheet") : (ru ? "Развернуть лист" : "Expand sheet");
  const phone = sheet && <>
    {phoneSheet && <section aria-label={phoneSheet === "nodes" ? nodesLabel : transfersTitle} className={`${sheetClass} h-[60%]`}>
      {sheetHeader(phoneSheet === "nodes" ? nodesLabel : transfersTitle, () => setPhoneSheet(""))}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-4">
        {phoneSheet === "nodes" ? nodesBody : <>
          <div className="flex flex-wrap items-center gap-1.5">{transfersTools}</div>
          {filtersCard}
          {transfersTable}
        </>}
      </div>
    </section>}
    {!phoneSheet && hasDetails && <section aria-label={inspectorTitle} className={`${sheetClass} ${tallSheet ? "top-0" : "h-[40%]"}`}>
      {sheetHeader(inspectorTitle, closeInspector, <Button variant="quiet" size="icon" aria-expanded={tallSheet} aria-label={growLabel} title={growLabel}
        onClick={() => setTallSheet(value => !value)}>{tallSheet ? <ChevronDown size={18} aria-hidden /> : <ChevronUp size={18} aria-hidden />}</Button>)}
      <div ref={detailsSidebar} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pb-4">{inspectorBody}</div>
    </section>}
    <div role="group" aria-label={ru ? "Разделы стола" : "Desk sections"} className="flex h-12 shrink-0 items-center gap-1 border-t border-rule bg-surface px-2">
      {segments.map(([key, label]) => <Button key={label} variant="quiet" size="sm" aria-pressed={phoneSheet === key}
        className="flex-1 aria-pressed:bg-ink aria-pressed:text-paper" onClick={() => setPhoneSheet(key)}>{label}</Button>)}
    </div>
  </>;

  return <div {...root} className="relative flex h-full min-h-0 flex-col overflow-hidden">
    {headerRow}
    <div className="flex min-h-0 flex-1">
      {desktop && leftColumn}
      <div className="flex min-w-0 flex-1 flex-col">
        {canvasArea}
        {desktop && bottomPanel}
      </div>
      {desktop && rightColumn}
    </div>
    {phone}
  </div>;
}

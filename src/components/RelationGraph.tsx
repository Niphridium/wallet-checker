"use client";

import { WalletBlockAction } from "./WalletBlockAction";
import { TronTransferConflicts } from "./TronTransferConflicts";

import { Ellipsis, LoaderCircle, Maximize2, Minimize2, Minus, Plus, Scan, X } from "lucide-react";

import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState, type ClipboardEvent, type ReactNode } from "react";
import type { Core, EdgeSingular } from "cytoscape";
import { graphFlowPreview } from "@/lib/risk/graph-flow-preview";
import { graphArrows, transferArrowId } from "@/lib/risk/graph-arrows";
import { connectionColorKey, MAX_COLORED_CONNECTIONS, type ConnectionColors } from "@/lib/cases/connection-colors";
import { ConnectionPeriod, GraphEdgeTransactions } from "@/components/GraphEdgeTransactions";
import { GraphDirectExposure } from "@/components/GraphDirectExposure";
import { GraphMonitorAlerts } from "@/components/GraphMonitorAlerts";
import { GraphWalletMonitor } from "@/components/GraphWalletMonitor";
import { nodeConnectionGroups, changeHiddenConnections, type ConnectionGroup } from "@/lib/cases/connection-groups";
import { categoryNames, observationsByPeer } from "@/lib/risk/graph-counterparties";
import { GraphAddressCommands, GraphAddressCopy } from "@/components/GraphAddressCommands";
import { graphNodeActivity } from "@/lib/risk/graph-counterparties";
import { graphTransferLeg, joinGraphTransfers, type GraphRouteSelection } from "@/lib/risk/graph-indirect";
import { GraphIndirectExposure } from "@/components/GraphIndirectExposure";
import { GraphNodeTabs } from "@/components/GraphNodeTabs";
import { GraphNodeTransactions } from "@/components/GraphNodeTransactions";
import { GraphPeerLinks } from "./GraphPeerLinks";
import { GraphCounterparties } from "@/components/GraphCounterparties";
import { GraphConnectionTable, type ConnectionTableHandle } from "@/components/GraphConnectionTable";
import { GraphTransferFilters } from "@/components/GraphTransferFilters";
import { GraphAnnotations, GraphArrowForm } from "@/components/GraphAnnotations";
import { GraphSearch } from "@/components/GraphSearch";
import type { CanvasMatch, SnapshotCanvasSearch } from "@/lib/cases/canvas-search";
import { GraphMinimap } from "@/components/GraphMinimap";
import { fmtBalance, fmtDate, fmtDateTime, getDict, href, sourceDisplayName, type Lang } from "@/lib/i18n";
import { connectionUsdEstimate, connectionUsdLabel, visibleUsdFlows } from "@/lib/cases/transfer-estimate";
import { annotationPosition, CASE_ANNOTATION_LIMIT, transferUsdLabel, type TransferUsdQuote, type CaseAnnotation, type AnnotationTransfer, type GraphHypothesis, canDrawHypothesis, hypothesisChain } from "@/lib/cases/annotations";
import { MIN_CASE_ZOOM, MAX_HIDDEN_CONNECTIONS, activeViewFilter, captureCaseGraphView, captureGraphCamera, caseGraphViewsEqual, defaultGraphLabels, restoreGraphCamera, type CaseGraphView, type GraphLabelOptions } from "@/lib/cases/graph-view";
import { spaceTransferLabels, uniqueAddressLabels } from "@/lib/cases/graph-label-spacing";
import { casePathElements } from "@/lib/cases/graph-path";
import { CASE_LIMITS, type CaseNodeView, type CaseNodeViews } from "@/lib/cases/model";
import type { SavedCasePath } from "@/lib/cases/paths";
import { graphFocusMatches, type GraphLibraryFocus } from "@/lib/cases/graph-library";
import { canExpandAddress, expandGraph, filterGraph, graphNodeTransfers, rankTronCounterparties, shortAddr, TRON_VISIBLE_COUNTERPARTIES, visibleTronGraph, type GraphAssessment, type GraphBalance, type GraphEdge, type GraphNode, type ReportGraph } from "@/lib/risk/graph";
import { categoryPriority, graphCategoryBadge, graphNetworkBadges } from "@/lib/risk/graph-network-badge";
import { renderGraphSvg } from "@/lib/risk/graph-svg";
import { reactorPositions } from "@/lib/risk/graph-reactor";
import { graphPngFilters, renderGraphPng, wrapGraphText, type GraphPngSource } from "@/lib/risk/graph-png";
import { connectionCountText, dateFilterOmissions, edgeAmount, graphConnectionCount, filterGraphTransfers, formatGraphUnits } from "@/lib/risk/graph-transfer-filter";

const narrowCanvasWidth = 510;
const selectedAddressHalo = { "overlay-shape": "ellipse", "overlay-padding": 4, "overlay-opacity": 0.16 } as const;

const connectionPalette = [
  ["#70b7ff", "Голубой", "Blue"], ["#ad94ff", "Фиолетовый", "Purple"], ["#f685ba", "Розовый", "Pink"],
  ["#fd9e66", "Оранжевый", "Orange"], ["#f3d777", "Жёлтый", "Yellow"], ["#86db84", "Зелёный", "Green"],
  ["#62d6c2", "Бирюзовый", "Teal"], ["#e5eaf2", "Белый", "White"],
] as const;

function canvasElementsForId(cy: Core, id: string) {
  const direct = cy.getElementById(id);
  return direct.empty() && id ? cy.edges().filter(edge => edge.data("connectionId") === id) : direct;
}

const activityThresholds = [1, 10, 100, 1000, 10000];

function NodeTransferCounts({ summary, ru, unloaded, assessment, showScale }: {
  summary: ReturnType<typeof graphNodeTransfers>; ru: boolean; unloaded?: boolean; assessment?: GraphAssessment; showScale: boolean;
}) {
  const quality = assessment?.quality;
  const reported = quality?.history === "checked" && typeof quality.count === "number" && Number.isSafeInteger(quality.count) && quality.count >= 0
    ? quality.count : undefined;
  const count = reported ?? (summary.hashes > 0 ? summary.hashes : undefined);
  const scale = showScale && count !== undefined;
  const noLinksLoaded = unloaded && !summary.links.length;
  const locale = ru ? "ru-RU" : "en-US";
  const metric = reported === undefined ? (ru ? "Транзакции на видимых связях" : "Transactions on visible links")
    : assessment?.chain === "bitcoin" ? (ru ? "Транзакции BTC в отчёте" : "BTC transactions in report")
    : (ru ? "Переводы USDT в отчёте" : "USDT transfers in report");
  return <div className="space-y-2 text-xs text-ink-soft">
    {scale && <section aria-label={ru ? "Шкала активности" : "Activity scale"} className="rounded-md border border-rule bg-paper/60 px-2 py-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span>{metric}</span>
        <span className="inline-flex items-center gap-2 text-ink">
          <span aria-hidden="true" className="inline-flex gap-0.5" title={activityThresholds.map(n => n.toLocaleString(locale)).join(" · ")}>
            {activityThresholds.map(min => <span key={min} className={`size-1.5 rounded-full ${count >= min ? "bg-brand" : "border border-ink-soft/50"}`} />)}
          </span>
          <strong className="tabular-nums">{count.toLocaleString(locale)}</strong>
        </span>
      </div>
      {reported !== undefined && quality?.period && <p>{quality.period.from} — {quality.period.to} UTC</p>}
      {reported !== undefined && quality?.truncated && <p>{ru ? "Достигнут предел выборки" : "History sample limit reached"}</p>}
      {reported === undefined && quality?.history === "error" && <p>{ru ? "История адреса была недоступна при проверке" : "Wallet history was unavailable during the check"}</p>}
    </section>}
    {noLinksLoaded ? <p>{ru ? "История переводов адреса пока не загружена." : "Transfer history for this address has not loaded yet."}</p>
      : <dl className="space-y-1">
        <div className="flex justify-between gap-3"><dt>{ru ? "Контрагенты" : "Counterparties"}</dt><dd className="tabular-nums text-ink">{summary.peers}</dd></div>
        <div className="flex justify-between gap-3"><dt>{ru ? "Связи переводов" : "Transfer links"}</dt><dd className="tabular-nums text-ink">{summary.links.length}</dd></div>
        {(!scale || reported !== undefined) && <div className="flex justify-between gap-3"><dt>{ru ? "Хеши на видимых связях" : "Hashes on visible links"}</dt><dd className="tabular-nums text-ink">{summary.hashes}</dd></div>}
        {summary.links.some(({ edge }) => edge.asset === "USDT") && <>
          <div className="flex justify-between gap-3"><dt>{ru ? "События USDT с индексом" : "Indexed USDT events"}</dt><dd>{summary.indexedEvents}</dd></div>
          {summary.unindexedHashes > 0 && <div>{ru ? "Хеши с неполным перечнем индексов" : "Hashes with incomplete event indexes"} · {summary.unindexedHashes}</div>}
        </>}
      </dl>}
  </div>;
}

function NodeActivity({ summary, lang, usdAnnotations, open }: { summary: ReturnType<typeof graphNodeTransfers>; lang: Lang; usdAnnotations?: CaseAnnotation[]; open?: (edge: GraphEdge) => void }) {
  const { totals, first, last } = useMemo(() => graphNodeActivity(summary.links), [summary]);
  const usdFlows = useMemo(() => usdAnnotations && visibleUsdFlows(usdAnnotations, summary.links), [usdAnnotations, summary]);
  if (!totals.length && !usdFlows?.length) return null;
  const ru = lang === "ru";
  const start = fmtDate(first, lang);
  const end = fmtDate(last, lang);
  return <section aria-label={ru ? "Оборот на графе" : "Flow on canvas"} className="mt-2 border-t border-rule pt-2 text-xs">
    <h4 className="mb-1 font-semibold">{ru ? "На видимых связях" : "On visible links"}</h4>
    <dl className="space-y-1">
      {usdFlows ? usdFlows.map(({ direction, links, valued, estimate }) => <div key={direction} className="flex items-baseline justify-between gap-2">
        <dt className="text-ink-soft">{direction === "in" ? (ru ? "Получено" : "Received") : direction === "out" ? (ru ? "Отправлено" : "Sent") : (ru ? "Себе" : "Self-transfer")}</dt>
        <dd className="min-w-0 text-right tabular-nums">
          {connectionUsdLabel(estimate, ru)}
          {open && <details className="mt-1"><summary className="cursor-pointer text-brand">{ru ? "Из чего сумма" : "Amount breakdown"}</summary>
            <p>{ru ? "Связи с сохранённым курсом" : "Links with a saved rate"} · {valued} / {links.length}</p>
            {links.map(({ edge }) => <button type="button" key={edge.id} className="block text-brand underline" onClick={() => open(edge)}>
              {shortAddr((direction === "out" ? edge.target : edge.source).replace(/^a:/, ""))} · {edge.asset} · {connectionUsdLabel(connectionUsdEstimate(usdAnnotations ?? [], edge), ru)}
            </button>)}
          </details>}
        </dd>
      </div>) : totals.map(({ direction, asset, units }) => <div key={direction + (asset ?? "")} className="flex items-baseline justify-between gap-2">
        <dt className="text-ink-soft">{direction === "out" ? (ru ? "Отправлено" : "Sent") : direction === "in"
          ? (ru ? "Получено" : "Received") : (ru ? "Себе" : "Self-transfer")}</dt>
        <dd className="min-w-0 text-right tabular-nums [overflow-wrap:anywhere]">{units !== undefined && asset
          ? formatGraphUnits(units.toString(), asset, getDict(lang).locale) : (ru ? "Нет суммы" : "Amount unavailable")}{asset && " " + asset}
          {open && <details className="mt-1"><summary className="cursor-pointer text-brand">{ru ? "Из чего сумма" : "Amount breakdown"}</summary>
            <p>{ru ? "Сумма видимых связей одного актива и направления. Каждая связь учтена один раз." : "Sum of visible links for this asset and direction. Each link counts once."}</p>
            {summary.links.filter(link => link.direction === direction && link.edge.asset === asset).map(({ edge, peer }) =>
              <button className="block text-brand underline" type="button" key={edge.id} onClick={() => open(edge)}>{shortAddr(peer.replace(/^a:/, ""))} · {ru ? "Переводы" : "Transfers"}</button>)}
          </details>}
        </dd>
      </div>)}
    </dl>
    <p className="mt-1 text-ink-soft">{first === undefined ? (ru ? "Даты переводов не сохранены" : "No saved transfer dates") :
      <>{ru ? "Переводы с датой" : "Dated transfers"} · {start}{start !== end && " – " + end} UTC</>}</p>
  </section>;
}

function balanceAmount({ asset, amount }: GraphBalance, lang: Lang, compact = false) {
  return fmtBalance(amount, asset, lang, compact) + " " + asset;
}

function canvasBalanceLabel(balances: GraphBalance[], lang: Lang, narrow: boolean) {
  if (narrow && balances.length > 1) {
    const primary = balances.find(b => b.asset === "USDT" && b.amount > 0) ?? balances.find(b => b.amount > 0) ?? balances[0];
    return balanceAmount(primary, lang, true) + ` +${balances.length - 1}`;
  }
  return balances.map(b => balanceAmount(b, lang, true)).join("\n");
}

function NodeBalance({ assessment, lang }: { assessment?: GraphAssessment; lang: Lang }) {
  const ru = lang === "ru";
  if (!assessment?.balances?.length) return <p className="text-xs text-ink-soft">{ru ? "Баланс в графе не сохранён" : "No balance saved in this graph"}</p>;
  return <section aria-label={ru ? "Баланс в снимке" : "Snapshot balance"} className="space-y-1 text-xs">
    <p className="font-semibold">{ru ? "Баланс в снимке" : "Snapshot balance"}</p>
    <p className="break-words text-sm tabular-nums">{assessment.balances.map(balance => balanceAmount(balance, lang)).join(" · ")}</p>
    <p className="text-ink-soft"><time dateTime={assessment.generatedAt}>{fmtDateTime(assessment.generatedAt, lang)} UTC</time>
      {assessment.chain === "bitcoin" && (ru ? " · Подтверждённый баланс" : " · Confirmed balance")}</p>
  </section>;
}

function NodeAssessment({ assessment, node, lang }: { assessment?: GraphAssessment; node: GraphNode; lang: Lang }) {
  const ru = lang === "ru";
  const d = getDict(lang);
  if (!assessment && !node.address && node.risk === "none") return null;
  if (!assessment) return <p className="text-xs text-ink-soft">
    {node.risk !== "none" && <>{d.level[node.risk]}{node.address && " · "}</>}
    {node.address && (ru ? "Балл для адреса не сохранён" : "No saved score for this address")}
  </p>;
  return <div className="space-y-0.5 text-xs">
    <p className="font-semibold">{assessment.score === null ? d.verdict.insufficient : <>
      {ru ? "Балл риска" : "Risk score"} {assessment.score}/100{assessment.level && <> · {d.level[assessment.level]}</>}
    </>}</p>
    <p className="text-ink-soft"><time dateTime={assessment.generatedAt}>{fmtDateTime(assessment.generatedAt, lang)} UTC</time>
      {assessment.methodologyVersion && <> · {assessment.methodologyVersion}</>}
    </p>
    {assessment.quality?.sources?.filter(s => s.status === "error").map(s =>
      <p key={s.id} className="text-warn">{sourceDisplayName(s.id, assessment.chain, lang)} · {ru ? "недоступно на момент снимка" : "unavailable at snapshot time"}</p>)}
    {assessment.complete === false && assessment.score !== null && <p className="text-warn">{ru ? "Неполный охват" : "Partial coverage"}</p>}
  </div>;
}

function NodeClassification({ node, categories, lang }: { node: GraphNode; categories: ReturnType<typeof observationsByPeer>; lang: Lang }) {
  const chain = node.address && hypothesisChain(node.address);
  const observations = categories.get(node.id) ?? [];
  const ru = lang === "ru";
  return <div className="text-xs text-ink-soft">
    {chain && <p>{chain === "bitcoin" ? "BTC" : "TRON"}</p>}
    {observations.map(item => <p key={item.category}>{categoryNames[item.category][lang]} · {ru ? "сохранено" : "recorded"}
      {item.observedAt && <> · {fmtDateTime(item.observedAt, lang)} UTC</>}</p>)}
    {node.type === "entity" && <p>OpenSanctions · {ru ? "Имя из сохранённого профиля" : "Name from saved entity profile"}{node.entityObservedAt && <> · {fmtDateTime(node.entityObservedAt, lang)} UTC</>}</p>}
    {(observations.length > 0 || node.type === "entity") && <p>{ru ? "Для установления владельца нужны отдельные доказательства." : "Ownership requires separate evidence."}</p>}
  </div>;
}

function displayNodeLabel(node: GraphNode, views?: CaseNodeViews) {
  return views?.[node.id]?.label?.trim() || node.label;
}

function transferArrowLabel(edge: GraphEdge, amount: string, individual: boolean, ru: boolean) {
  const measure = graphConnectionCount(edge);
  if (!measure) return individual ? (ru ? "Итого " : "Total ") + amount : amount + " (?)";
  if (individual && measure.exact && measure.count === 1) return amount;
  return amount + " (" + (measure.exact ? "×" : "≥") + measure.count.toLocaleString(ru ? "ru-RU" : "en-US") + ")";
}

function applyGraphLabels(cy: Core, views: CaseNodeViews | undefined, options: GraphLabelOptions, usdLabels: ReadonlyMap<string, string>) {
  cy.batch(() => {
    cy.nodes().filter(node => !node.hasClass("case-annotation")).forEach(node => {
      const view = views?.[node.id()];
      const label = (view?.label?.trim() || node.data("sourceLabel")) as string;
      const scoreLabel = node.data("scoreLabel") as string | undefined;
      const address: string | undefined = node.data("address");
      let name = options.names === "hidden" ? "" : label;
      if (options.names === "full" && address) {
        name = label === address || label === shortAddr(address) || label === node.data("compactAddress") ? address : label + "\n" + address;
      }
      const categoryLabel = options.categories !== false && node.data("categoryLabel");
      const icon = options.categoryIcons !== false && node.data(options.networks === false ? "categoryIcon" : "categoryNetworkIcon");
      const canvasLabel = [name, node.data("flowRole"), categoryLabel, options.scores && scoreLabel, options.balances !== false && node.data(node.hasClass("narrow-graph") ? "narrowBalanceLabel" : "balanceLabel")].filter(Boolean).join("\n");
      node.data({ label, canvasLabel, icon: icon || "", labelWidth: Math.max(40, name.length * 7) });
      node.toggleClass("graph-balance-caption", Boolean(options.balances !== false && node.data("balanceLabel")));
      node.toggleClass("graph-category-caption", Boolean(categoryLabel));
      node.toggleClass("graph-category-icon", Boolean(icon));
      node.toggleClass("graph-network-badge", Boolean(node.data("network")) && options.networks !== false);
      if (!views) return;
      if (view?.pinned) node.lock();
      else if (node.locked()) node.unlock();
      node.toggleClass("graph-pinned", Boolean(view?.pinned));
      node.toggleClass("graph-note", Boolean(view?.note?.trim()));
    });
    cy.edges('[kind = "transfer"]').forEach(edge => {
      const amountLabel = edge.data("amountLabel") ?? "";
      const show = options.amounts === "show" || (options.amounts !== "hide" && Boolean(edge.data("defaultLabel")));
      const label = show ? (options.currency === "usd" ? usdLabels.get(edge.id()) ?? "" : amountLabel) : "";
      edge.data("label", label);
    });
  });
}

const flowCanvasPalette = {
  "--ink": "#172d3c", "--ink-soft": "#516570", "--paper": "#f8fafb", "--surface-2": "#82939d",
  "--brand": "#086c62", "--warn": "#9b550a", "--rule": "#cdd5db", "--safe": "#21837e",
  "--danger": "#b74038",
} as React.CSSProperties;
const noAnnotations: CaseAnnotation[] = [];
const annotationNodeId = (id: string) => `annotation:${id}`;

function graphViewSettings(source?: CaseGraphView | null, revision = 0, initialFocus = false) {
  const camera = initialFocus ? undefined : source ?? undefined;
  return { source, revision, camera, flowPreview: source ? source.flowPreview : true, labels: source?.labels ?? defaultGraphLabels, direction: camera?.direction ?? "all", riskOnly: camera?.riskOnly ?? false,
    lastHidden: [] as string[], hiddenConnections: new Set(source?.hiddenConnections), individualTransfers: Boolean(camera?.individualTransfers), transferFilter: activeViewFilter(camera), revealed: new Set(camera?.revealed) };
}

function syncAnnotations(cy: Core, items: CaseAnnotation[], editable: boolean, ru: boolean) {
  const ids = new Set(items.map(item => annotationNodeId(item.id)));
  const ruler = items.length ? document.createElement("canvas").getContext("2d") : null;
  if (ruler) ruler.font = "500 15px system-ui, sans-serif";
  const width = cy.width() < 510 ? 154 : 210;
  cy.batch(() => {
    cy.nodes(".case-annotation").filter(node => !ids.has(node.id())).remove();
    cy.edges(".case-hypothesis").remove();
    for (const { id, text, x, y, hypothesis } of items) {
      const key = annotationNodeId(id);
      if (hypothesis) {
        const source = "a:" + hypothesis.from;
        const target = "a:" + hypothesis.to;
        if (cy.getElementById(source).nonempty() && cy.getElementById(target).nonempty()) {
          cy.add({ group: "edges", classes: "case-hypothesis", data: { id: "hypothesis:" + id,
            annotationId: id, source, target, w: 2, label: ru ? "Гипотеза" : "Hypothesis" } });
        }
      }
      const current = cy.getElementById(key);
      const node = current.empty() ? cy.add({ group: "nodes", classes: "case-annotation",
        data: { id: key, annotationId: id }, position: { x, y } }) : current;
      if (node.data("annotationText") !== text || node.data("wrapWidth") !== width) {
        const lines = ruler ? text.split("\n").flatMap(line => line.trim() ? wrapGraphText(ruler, line, width) : [""]) : [text];
        const cardWidth = ruler ? Math.max(48, ...lines.map(line => ruler.measureText(line).width)) + 20 : width + 20;
        node.data({ annotationText: text, wrapWidth: width, label: lines.join("\n"),
          cardWidth, cardHeight: lines.length * 18 + 18 });
      }
      if (!node.grabbed()) node.position({ x, y });
      if (editable) node.grabify();
      else node.ungrabify();
    }
  });
}

/**
 * Интерактивная карта связей. Раскладка приходит готовой с сервера (buildGraph),
 * поэтому сайт и PDF показывают одну и ту же картину. Cytoscape грузится только в браузере.
 */
export function RelationGraph({ graph, checkId, unloadedAddresses, lang, monitorAccess, onMove, onArrangePeers, pathAction, workspace = false, branch, onPasteAddress, onRemoveAddress, toolbar, editControls, emptyHint, pngSource, evidenceLinks,
  connectionColors, onColorConnections, nodeViews, onEditNode, onNodeTextBlur, highlightedPath, onClearPath, initialFocus, annotations = noAnnotations, onChangeAnnotation,
  graphView, manualPositions, onRememberView, onRestorePath, renderTransferDecision, renderSnapshotPeers, snapshotSearch }: {
  snapshotSearch?: SnapshotCanvasSearch;
  renderSnapshotPeers?: (address: string) => ReactNode;
  renderTransferDecision?: (event: import("@/lib/risk/types").TronTransferConflict) => ReactNode;
  graph: ReportGraph;
  monitorAccess?: { token?: string; url?: string; publicKey?: string };
  checkId?: string;
  unloadedAddresses?: string[];
  lang: Lang;
  workspace?: boolean;
  toolbar?: (showConnection: (edge: GraphEdge) => void, toolsOpen: boolean) => ReactNode;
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
  const expandButton = useRef<HTMLButtonElement>(null);
  const minimapToggle = useRef<HTMLButtonElement>(null);
  const minimapId = useId();
  const toolsId = useId();
  const visibleNodeIds = useRef<ReadonlySet<string>>(new Set());
  const selectedId = useRef("");
  const [large, setLarge] = useState(false);
  const [monitorRevision, setMonitorRevision] = useState(0);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [showMinimap, setShowMinimap] = useState(false);
  // Вид «поток средств»: светлое полотно, отправители слева, получатели справа, суммы на стрелках.
  const [reactorView, setReactorView] = useState(true);
  const [showViewControls, setShowViewControls] = useState(false);
  const [hiddenNodes, setHiddenNodes] = useState<ReadonlySet<string>>(() => new Set());
  const [shownTemporarily, setShownTemporarily] = useState<ReadonlySet<string>>(() => new Set());
  const connectionTable = useRef<ConnectionTableHandle>(null);
  const detailsSidebar = useRef<HTMLDivElement>(null);
  const transactionPanel = useRef<HTMLElement>(null);
  const addressConnections = useRef<{open: () => void}>(null);
  const nodePanel = useRef<HTMLElement>(null);
  const nodeReturnControl = useRef<HTMLElement>(null);
  const cyRef = useRef<Core | null>(null);
  const presentation = useRef({ views: nodeViews, labels: graphView?.labels ?? defaultGraphLabels, usdLabels: new Map<string, string>() });
  const annotationsRef = useRef(annotations);
  const [addingAnnotation, setAddingAnnotation] = useState(false);
  const fitPeersAfterEdit = useRef<string | undefined>(undefined);
  const viewport = useRef<{ zoom: number; pan: { x: number; y: number } } | null>(null);
  const cameraRevision = useRef<number | undefined>(undefined);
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
  function locateConnection(edge: GraphEdge) {
    setAddingAnnotation(false);
    setHover(undefined);
    setSelection({ id: edge.id, reveal: [edge.source, edge.target],
      found: { kind: "transaction", id: edge.id, title: edge.id } });
    box.current?.focus({ preventScroll: true });
    box.current?.scrollIntoView({ block: "center" });
  }
  const activeEvidence = activeEdge && evidenceLinks?.get(selected);
  const activeNode = visibleNodes.get(selected);
  const annotationAddresses = useMemo(() => visible.nodes.flatMap(n =>
    n.address && n.id === "a:" + n.address && hypothesisChain(n.address) ? [n.address] : []), [visible.nodes]);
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
  const endpoints = activeEdge ? [visibleNodes.get(activeEdge.source), visibleNodes.get(activeEdge.target)] : [];
  const edgeAddress = previousNode?.address && endpoints.includes(previousNode) ? previousNode
    : endpoints.find(node => node?.address && node.type === "address") ?? endpoints.find(node => node?.address);
  const connectionNode = activeNode?.address ? activeNode : activeEdge ? edgeAddress
    : visible.nodes.find(node => node.type === "address" && node.address) ?? visible.nodes.find(node => node.address);
  const peerCount = useMemo(() => {
    if (!connectionNode) return 0;
    const peers = new Set<string>();
    for (const edge of matchingFlows) {
      if (edge.source === connectionNode.id && edge.target !== connectionNode.id) peers.add(edge.target);
      if (edge.target === connectionNode.id && edge.source !== connectionNode.id) peers.add(edge.source);
    }
    return peers.size;
  }, [connectionNode, matchingFlows]);
  function openAddressConnections() {
    if (!connectionNode) return;
    setHover(undefined);
    setAddingAnnotation(false);
    setSelection(current => ({id:connectionNode.id, reveal:current.reveal, connectionsRequest:(current.connectionsRequest ?? 0)+1}));
  }
  useEffect(() => {
    if (selection.connectionsRequest && activeNodeId) addressConnections.current?.open();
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
  const storedHiddenNodes = network.nodes.filter(node => storedHidden.has(node.id));
  const viewLimit = Boolean(!activeView && Object.keys(nodeViews ?? {}).length >= CASE_LIMITS.nodeViews);

  useEffect(() => {
    presentation.current = { views: nodeViews, labels: viewSettings.labels, usdLabels };
    if (cyRef.current) applyGraphLabels(cyRef.current, nodeViews, viewSettings.labels, usdLabels);
  }, [nodeViews, viewSettings.labels, usdLabels]);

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
      if (focus) cy.elements().difference(focus.union(cy.elements(".graph-path, .case-annotation"))).addClass("graph-context");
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
    if (!cy || !workspace || fullGraph || cy.zoom() >= (cy.width() < 500 ? 0.5 : 0.8)) return;
    const selected = cy.getElementById(selectedId.current);
    const focus = selected.isNode() ? selected : cy.nodes('node[type = "address"]').first();
    if (focus.empty()) return;
    cy.zoom(1);
    cy.center(focus);
  }, [fitGraph, workspace, fullGraph]);

  useEffect(() => {
    if (!large) return;
    const layout = surface.current;
    const root = window.document.body;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    const button = expandButton.current;
    button?.focus();
    function handleKey(event: KeyboardEvent) {
      if (event.target instanceof Element && event.target.closest("dialog[open]")) return;
      if (event.key === "Escape" && !preview.current && !(event.target instanceof Element && event.target.closest('[data-open-graph-search="true"], [data-node-commands]'))) setLarge(false);
      if (event.key !== "Tab" || !layout) return;
      const items = [...layout.querySelectorAll<HTMLElement>("button:not(:disabled), select:not(:disabled), input:not(:disabled), textarea:not(:disabled), a[href], summary, [tabindex='0']")]
        .filter(item => item.getClientRects().length > 0);
      const first = items[0];
      const last = items.at(-1);
      if (event.shiftKey && window.document.activeElement === first) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && window.document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
    layout?.addEventListener("keydown", handleKey);
    return () => {
      layout?.removeEventListener("keydown", handleKey);
      root.style.overflow = overflow;
      button?.focus();
    };
  }, [large]);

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
        for (const [id, point] of layoutFlow(width < narrowCanvasWidth)) cy.getElementById(id).position(point);
        applyGraphLabels(cy, presentation.current.views, presentation.current.labels, presentation.current.usdLabels);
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
  }, [large, frameGraph, workspace, camera, initialFocus]);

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
      const css = getComputedStyle(box.current);
      const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
      const C = {
        ink: v("--ink", "#fff"),
        soft: v("--ink-soft", "#a9b3c4"),
        surface: v("--surface-2", "#182640"),
        brand: v("--brand", "#8fe3a2"),
        danger: v("--danger", "#ff7a6b"),
        warn: v("--warn", "#f0b354"),
        safe: v("--safe", "#5fd39a"),
        paper: v("--paper", "#0b1424"),
      };
      const riskColor = { high: C.danger, medium: C.warn, low: C.safe, none: C.surface };
      const maxByAsset = new Map<GraphEdge["asset"], number>();
      for (const edge of arrows) {
        maxByAsset.set(edge.asset, Math.max(maxByAsset.get(edge.asset) ?? Number.EPSILON, edge.volume ?? 0));
      }

      const flowPositions = layoutFlow(compact);
      const reactorRoot = previewFlow?.root.id ?? visible.nodes.find(n => n.type === "address")?.id;
      const reactorFlat = reactorView && !simpleFlow ? reactorPositions(visible.nodes, visible.edges, reactorRoot) : undefined;
      // На узком экране поток идёт сверху вниз: отправители сверху, получатели снизу.
      const reactorVertical = box.current.clientWidth < 640;
      const reactorOrigin = visible.nodes.find(n => n.id === reactorRoot) ?? { x: 0, y: 0 };
      const reactorPos = reactorFlat && new Map([...reactorFlat].map(([id, p]) => [id, reactorVertical
        ? { x: reactorOrigin.x + p.y * 1.25, y: reactorOrigin.y + p.x * 0.8 } : { x: reactorOrigin.x + p.x, y: reactorOrigin.y + p.y }]));
      cy = cytoscape({
        container: box.current,
        elements: [
          ...visible.nodes.map(n => {
            const assessment = n.address ? assessments.get(n.address) : undefined;
            const network = (workspace || reactorView) && n.address && n.type !== "entity" ? assessment?.chain ?? hypothesisChain(n.address) : undefined;
            const observations = workspace && n.address ? categories.get(n.id) : undefined;
            const recorded = observations && categoryPriority.filter(category => observations.some(item => item.category === category));
            const primary = recorded?.[0];
            const categoryLabel = primary && categoryNames[primary][ru ? "ru" : "en"] + (recorded.length > 1 ? ` +${recorded.length - 1}` : "");
            const balances = workspace && assessment?.balances?.filter(item => !activeFilter?.asset || item.asset === activeFilter.asset);
            const balanceLabel = balances && canvasBalanceLabel(balances, ru ? "ru" : "en", false);
            const narrowBalanceLabel = balances && canvasBalanceLabel(balances, ru ? "ru" : "en", true);
            const scoreLabel = assessment?.score != null
              ? `${workspace ? "" : (assessment.chain === "tron" ? "TRON" : "BTC") + " · "}${assessment.score}/100` : "";
            let flowRole: string | undefined;
            if (simpleFlow && previewFlow) {
              const sends = previewFlow.incoming.has(n.id), receives = previewFlow.outgoing.has(n.id);
              if (n.id === previewFlow.root.id) flowRole = ru ? "Проверяемый адрес" : "Checked address";
              else if (sends && receives) flowRole = ru ? "Оба направления" : "Both directions";
              else if (sends) flowRole = ru ? "Отправитель" : "Sender";
              else if (receives) flowRole = ru ? "Получатель" : "Recipient";
            } else if (reactorPos && reactorRoot) {
              const sends = visible.edges.some(e => e.kind === "transfer" && e.source === n.id && e.target === reactorRoot);
              const receives = visible.edges.some(e => e.kind === "transfer" && e.source === reactorRoot && e.target === n.id);
              if (n.id === reactorRoot) flowRole = ru ? "Проверяемый адрес" : "Checked address";
              else if (sends && receives) flowRole = ru ? "Оба направления" : "Both directions";
              else if (sends) flowRole = ru ? "Отправитель" : "Sender";
              else if (receives) flowRole = ru ? "Получатель" : "Recipient";
            }
            return {
              data: { id: n.id, flowRole, address: n.address, network, label: n.label, compactAddress: n.address && compactAddresses.get(n.address), sourceLabel: n.address && n.label === shortAddr(n.address) ? compactAddresses.get(n.address) ?? n.label : n.label, scoreLabel,
                balanceLabel, narrowBalanceLabel, categoryLabel, categoryIcon: primary && graphCategoryBadge(primary),
                categoryNetworkIcon: primary && graphCategoryBadge(primary, network),
                canvasLabel: [n.label, reactorPos && flowRole, scoreLabel].filter(Boolean).join("\n"), type: n.type,
                color: riskColor[n.risk], risk: n.risk, labelWidth: Math.max(40, n.label.length * 7) },
              position: flowPositions.get(n.id) ?? manualPositions?.[n.id] ?? reactorPos?.get(n.id) ?? { x: n.x, y: n.y },
              classes: [pathElements.nodes.has(n.id) && "graph-path", reactorPos && network && "graph-network-badge"].filter(Boolean).join(" ") || undefined,
            };
          }),
          ...arrows.map(e => {
            const text = edgeLabel(e);
            const defaultLabel = e.kind === "transfer" && !workspace && !activeFilter && !individualTransfers && !reactorView ? "" : text;
            return {
              data: {
                id: e.id, colorKey: connectionColorKey(e), connectionId: e.connectionId ?? e.id, txId: e.txId,
                source: e.source,
                target: e.target,
                kind: e.kind,
                direction: e.direction,
                label: defaultLabel, defaultLabel, amountLabel: e.kind === "transfer" ? text : undefined,
                // в виде «поток» сумма стоит у дальнего от проверяемого адреса конца стрелки, чтобы подписи не сходились в центре
                labelAt: reactorPos && e.kind === "transfer" ? e.source === reactorRoot ? "target" : e.target === reactorRoot ? "source" : "mid" : undefined,
                w: simpleFlow && e.kind === "transfer" ? 2.6 : e.volume ? 1.5 + 5 * Math.sqrt(e.volume / maxByAsset.get(e.asset)!) : 1.5,
              },
              classes: pathElements.edges.has(e.connectionId ?? e.id) && (!e.txId || highlightedPath?.hops.some(hop =>
                hop.txId.toLowerCase() === e.txId?.toLowerCase() && "a:" + hop.from === e.source && "a:" + hop.to === e.target))
                ? "graph-path" : undefined,
            };
          }),
        ],
        layout: { name: "preset" },
        autoungrabify: !checkId && !onMove && !onChangeAnnotation,
        minZoom: workspace ? MIN_CASE_ZOOM : 0.3,
        maxZoom: 2.5,
        style: [
          {
            selector: "node",
            style: {
              "background-color": "data(color)",
              "border-width": 2,
              "border-color": C.soft,
              label: "data(canvasLabel)",
              color: C.ink,
              "font-family": "monospace",
              "font-size": workspace ? 14 : 11,
              "text-valign": "bottom",
              "text-margin-y": 6,
              "text-outline-color": C.paper,
              "text-outline-width": 3,
              width: workspace ? 32 : 24,
              height: workspace ? 32 : 24,
            },
          },
          { selector: "node.narrow-graph", style: { width: 40, height: 40, "font-size": 21 } },
          { selector: "node.graph-network-badge", style: { "background-width": "80%", "background-height": "35%" } },
          { selector: 'node.graph-network-badge[network = "tron"]', style: { "background-image": graphNetworkBadges.tron } },
          { selector: 'node.graph-network-badge[network = "bitcoin"]', style: { "background-image": graphNetworkBadges.bitcoin } },
          { selector: "node.graph-category-caption", style: {
            "text-events": "yes", "text-background-color": C.paper, "text-background-opacity": 0.95,
            "text-background-shape": "roundrectangle", "text-background-padding": "3px",
            "text-border-color": C.soft, "text-border-width": 1, "text-border-opacity": 0.4, "text-outline-width": 0,
          } },
          { selector: "node.graph-category-icon", style: { "background-image": "data(icon)", "background-width": "100%", "background-height": "100%" } },
          { selector: "node[address]", style: { "text-wrap": "wrap", "text-overflow-wrap": "anywhere", "text-max-width": "260px" } },
          { selector: 'node[type = "address"]', style: { width: 46, height: 46, "border-width": 4, "border-color": C.ink, "font-size": workspace ? 16 : 13, "font-weight": 600 } },
          { selector: "node[address].narrow-graph", style: { "text-max-width": "280px" } },
          { selector: 'node[type = "address"].narrow-graph', style: { width: 54, height: 54, "font-size": 23 } },
          { selector: "node.graph-balance-caption", style: { "text-events": "yes" } },
          { selector: "node.graph-balance-caption.narrow-graph", style: { "font-size": 17, "text-margin-y": 4 } },
          { selector: 'node[type = "wallet"][risk = "high"]', style: { "border-color": C.danger } },
          {
            selector: 'node[type = "entity"]',
            style: {
              shape: "round-rectangle",
              width: "data(labelWidth)",
              height: 30,
              padding: "10px",
              "text-valign": "center",
              "text-margin-y": 0,
              "font-family": "sans-serif",
              "font-size": 12,
              "font-weight": 600,
              "background-color": C.surface,
              "border-color": C.brand,
              "text-outline-width": 0,
            } as never, // padding есть в Cytoscape, но нет в его типах
          },
          { selector: 'node[type = "entity"][risk = "high"]', style: { "border-color": C.danger, "border-width": 3 } },
          { selector: "node.case-annotation", style: {
            label: "data(label)",
            shape: "round-rectangle", width: "data(cardWidth)", height: "data(cardHeight)",
            "background-color": C.surface, "border-color": C.warn, "border-width": 1,
            "text-valign": "center", "text-margin-y": 0, "text-outline-width": 0,
            "text-wrap": "wrap", "line-height": 1.2,
            "font-family": "system-ui, sans-serif", "font-size": 15, "font-weight": 500, "z-index": 12,
          } },
          {
            selector: "edge",
            style: {
              width: "data(w)",
              "line-color": simpleFlow ? C.soft : "rgba(255,255,255,0.22)",
              "curve-style": "bezier",
              label: "data(label)",
              "font-size": workspace ? 13 : 10,
              "min-zoomed-font-size": workspace ? 10 : 0,
              color: C.soft,
              "text-background-color": C.paper,
              "text-background-opacity": 0.9,
              "text-background-padding": "2px",
              "text-rotation": "autorotate",
            },
          },
          { selector: "edge.narrow-graph", style: { "font-size": 20 } },
          { selector: "edge.case-hypothesis", style: { "line-style": "dashed", "line-color": C.warn, color: C.warn,
            "target-arrow-shape": "vee", "target-arrow-color": C.warn, "curve-style": "unbundled-bezier", "control-point-distances": [38] } },
          { selector: 'edge[kind = "owner"]', style: { "line-color": C.danger, width: 2.5, "line-style": "dashed", color: C.ink } },
          { selector: 'edge[kind = "wallet"]', style: { "line-color": "rgba(255,122,107,0.55)", width: 1.5, "line-style": "dotted" } },
          { selector: 'edge[kind = "transfer"]', style: { "target-arrow-shape": "triangle", "target-arrow-color": simpleFlow ? C.soft : C.brand, "line-color": simpleFlow ? C.soft : C.brand, "arrow-scale": simpleFlow ? 1.5 : 1, "overlay-padding": 8 } },
          { selector: 'edge[kind = "transfer"][direction = "in"]', style: { "target-arrow-color": C.soft, "line-color": C.soft } },
          { selector: 'edge[kind][kind != "transfer"][kind != "owner"][kind != "wallet"]', style: { "target-arrow-shape": "triangle", "target-arrow-color": "rgba(255,255,255,0.35)", "arrow-scale": 0.8 } },
          ...(simpleFlow ? [
            { selector: "node[address]", style: { "font-family": "system-ui, sans-serif", "font-size": 14, "line-height": 1.15 } },
            { selector: "node[address].narrow-graph", style: { "font-size": 13, "text-valign": "center", "text-halign": "right", "text-margin-x": 7, "text-margin-y": 0 } },
            { selector: 'edge[kind = "transfer"]', style: { "control-point-step-size": 85, "text-rotation": "none", "font-family": "system-ui, sans-serif", "font-weight": 500 } },
            { selector: 'edge.narrow-graph[kind = "transfer"]', style: { "font-size": 12 } },
          ] as const : []),
          { selector: "edge.auto-amount", style: { "text-rotation": "none", "font-size": "data(autoAmountSize)",
            "text-events": "yes", "z-index": 2, "text-margin-x": (edge: EdgeSingular) => edge.data("autoAmountX"), "text-margin-y": (edge: EdgeSingular) => edge.data("autoAmountY") } },
          { selector: "edge.crowded-label", style: { "text-opacity": 0, "text-events": "no", "z-index": 0 } },
          { selector: ".graph-context", style: { opacity: 0.26 } },
          { selector: "node.graph-note", style: { "text-background-color": C.surface, "text-background-opacity": 1, "text-background-padding": "4px" } },
          { selector: "node.graph-pinned", style: { "border-width": 4, "border-style": "double", "border-color": C.ink } },
          { selector: "node.graph-path", style: { opacity: 1, "border-color": C.warn, "border-width": 4 } },
          { selector: "edge.graph-path", style: { opacity: 1, "line-color": C.warn, "target-arrow-color": C.warn, color: C.ink, "z-index": 10 } },
          { selector: "node.arrow-candidate", style: { opacity: 1 } },
          { selector: "node.arrow-destination", style: { "overlay-color": C.warn, "overlay-padding": 8, "overlay-opacity": 0.3 } },
          { selector: "node:selected", style: { "overlay-color": C.brand, "overlay-opacity": 0.24, "border-color": C.brand } },
          { selector: "node[address]:selected", style: selectedAddressHalo },
          { selector: 'edge[kind = "transfer"]:selected', style: { "line-color": C.warn, "target-arrow-color": C.warn, color: C.ink, "overlay-opacity": 0.12 } },
          { selector: "edge[analystColor]", style: { "line-color": "data(analystColor)", "target-arrow-color": "data(analystColor)" } },
          { selector: "edge[analystColor].graph-path", style: { "overlay-color": C.warn, "overlay-opacity": 0.35, "overlay-padding": 4 } },
          ...(reactorView && !simpleFlow ? [
            // Поток средств: белые круглые узлы с цветным кольцом, подпись под узлом, плавные стрелки с суммой.
            { selector: "node[address]", style: { "background-color": "#8b98a3", "border-width": 3, "border-color": "#6f7f8b", width: workspace ? 44 : 38, height: workspace ? 44 : 38,
              color: "#172d3c", "text-outline-width": 0, "text-background-color": "#f8fafb", "text-background-opacity": 0.92, "text-background-padding": "2px",
              "font-family": "system-ui, sans-serif", "font-size": workspace ? 13 : 12, "font-weight": 500, "text-margin-y": 7, "line-height": 1.2 } },
            { selector: 'node[type = "address"]', style: { width: workspace ? 62 : 56, height: workspace ? 62 : 56, "border-width": 6, "border-color": "#1d2b36", "font-weight": 700, "font-size": workspace ? 15 : 13 } },
            { selector: 'node[risk = "high"]', style: { "border-color": "#c8372d", "border-width": 4 } },
            { selector: 'node[risk = "medium"]', style: { "border-color": "#c27c0e", "border-width": 4 } },
            { selector: 'node[risk = "low"]', style: { "border-color": "#21837e" } },
            { selector: 'node[type = "entity"]', style: { "background-color": "#ffffff", "border-color": "#3f5bd8", color: "#172d3c", "border-width": 2 } },
            // Как в режиме «поток»: одиночный перевод — прямая стрелка, встречные — две дуги, сумма на линии
            { selector: 'edge[kind = "transfer"]', style: { "curve-style": "bezier", "control-point-step-size": 70,
              "line-color": "#6f7f8b", "target-arrow-color": "#6f7f8b", "target-arrow-shape": "triangle", "arrow-scale": 1.4,
              color: "#172d3c", "font-family": "system-ui, sans-serif", "font-size": workspace ? 13 : 12, "font-weight": 500, "text-rotation": "none",
              "text-background-color": "#f8fafb", "text-background-opacity": 0.92, "text-background-padding": "2px", "text-border-width": 0 } },
            { selector: 'edge[kind = "transfer"][direction = "in"]', style: { "line-color": "#6f7f8b", "target-arrow-color": "#6f7f8b" } },
            { selector: 'edge[labelAt = "source"]', style: { label: "", "source-label": "data(label)", "source-text-offset": 82 } },
            { selector: 'edge[labelAt = "target"]', style: { label: "", "target-label": "data(label)", "target-text-offset": 82 } },
            { selector: 'edge[kind = "owner"]', style: { "line-color": "#3f5bd8", color: "#172d3c", "text-background-color": "#ffffff", "text-background-opacity": 1 } },
            { selector: "node:selected", style: { "overlay-color": "#086c62", "overlay-opacity": 0.16, "border-color": "#086c62" } },
            { selector: 'edge[kind = "transfer"]:selected', style: { "line-color": "#086c62", "target-arrow-color": "#086c62", width: 4 } },
            { selector: "edge.graph-path", style: { "line-color": "#c27c0e", "target-arrow-color": "#c27c0e" } },
            { selector: "edge[analystColor]", style: { "line-color": "data(analystColor)", "target-arrow-color": "data(analystColor)" } },
          ] as const : []),
          { selector: "edge.peer-link", style: {
            "curve-style": "unbundled-bezier", "control-point-distances": [simpleFlow ? -125 : -52], "control-point-weights": [0.5],
            "target-arrow-shape": "triangle", "target-arrow-color": "#159977", "line-color": "#159977",
            "arrow-scale": 1.35, width: 2.5, label: "data(label)", "font-size": 12, "min-zoomed-font-size": 8,
            "text-background-color": C.paper, "text-background-opacity": 0.95, color: C.ink, "z-index": 4,
          } },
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
        });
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
      applyGraphLabels(cy, presentation.current.views, presentation.current.labels, presentation.current.usdLabels);
      if (cameraRevision.current !== revision) {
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
  }, [reactorView, manualPositions, simpleFlow, previewFlow, layoutFlow, visible, arrows, individualTransfers, highlightedPath, ru, visibleNodes, compactAddresses, assessments, categories, d, selectNode, selectAnnotation, checkId, onMove, onChangeAnnotation, workspace, frameGraph,
    focusSelection, positionNodeAction, pathElements, activeFilter, camera, revision, initialFocus, keepPreview, leavePreview]);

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
  const controls = "rounded-lg border border-rule bg-paper px-3 py-2 text-sm enabled:hover:border-brand disabled:opacity-45";
  function zoom(factor: number) {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom({ level: Math.min(cy.maxZoom(), Math.max(cy.minZoom(), cy.zoom() * factor)),
      renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  }
  const field = "rounded-md border border-rule bg-paper px-2 py-1.5 text-sm";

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
  const minimapButton = <button type="button" ref={minimapToggle} className={`${controls} aria-expanded:border-brand`}
    aria-expanded={showMinimap} aria-controls={minimapId} disabled={!hasCanvasContent || !ready || mapError}
    onClick={() => setShowMinimap(value => !value)}>{ru ? "Мини-карта" : "Minimap"}</button>;
  const reactorButton = <button type="button" className={`${controls} aria-pressed:border-brand`} aria-pressed={reactorView}
    title={ru ? "Поток средств: отправители слева, получатели справа" : "Fund flow: senders left, recipients right"}
    onClick={() => setReactorView(value => !value)}>{reactorView ? (ru ? "Вид: поток" : "View: flow") : (ru ? "Вид: звезда" : "View: radial")}</button>;

  function rememberView() {
    const cy = cyRef.current;
    if (!cy || cy.destroyed() || !onRememberView) return;
    const position = captureGraphCamera(cy.pan(), cy.zoom(), cy.width(), cy.height());
    const captured = captureCaseGraphView(position, direction, riskOnly, transferFilter, revealed, highlightedPath?.id, individualTransfers, viewSettings.labels, hiddenConnections);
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
      const blob = format === "SVG" ? renderGraphSvg(cy, pngSource.title, metadata) : await renderGraphPng(cy, pngSource.title, metadata);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = pngSource.filename.replace(/\.png$/i, "." + format.toLowerCase());
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setImageState(undefined);
    } catch {
      setImageState({ format, error: true });
    } finally {
      exportingImage.current = false;
    }
  }

  const imageButtons = pngSource && (["PNG", "SVG"] as const).map(format => {
    const preparing = imageState?.format === format && !imageState.error;
    const label = preparing ? (ru ? `Готовим ${format}…` : `Preparing ${format}…`) : (ru ? `Скачать ${format}` : `Download ${format}`);
    return <button key={format} type="button" className={controls} title={label} aria-label={label}
      disabled={!hasCanvasContent || !ready || mapError || Boolean(imageState && !imageState.error)} onClick={() => void downloadImage(format)}>
      <span className="hidden sm:inline">{label}</span><span className="sm:hidden">{format}{preparing && "…"}</span>
    </button>;
  });

  const toolsCollapsed = workspace && !toolsOpen;
  const inspectorOpen = !workspace || toolsOpen || Boolean(activeNode || activeEdge || activeAnnotation || addingAnnotation || pathPicks.length || mapError);
  const filterApplied = !highlightedPath && (direction !== "all" || riskOnly || Boolean(transferFilter));
  const backToCanvas = workspace && <button className="rounded px-2 py-2 text-sm text-brand underline" type="button" onClick={() => {
    box.current?.focus({ preventScroll: true });
    box.current?.scrollIntoView({ block: "center" });
  }}>{ru ? "К графу" : "Back to canvas"}</button>;
  const expandLabel = large ? (ru ? "Свернуть" : "Exit expanded view") : (ru ? "Развернуть" : "Expand graph");
  function changeLabels(patch: Partial<GraphLabelOptions>) {
    setViewSettings(current => ({ ...current, labels: { ...current.labels, ...patch } }));
  }
  const viewButton = <button type="button" className={`${controls} aria-expanded:border-brand`}
      aria-controls={toolsId + "-view"} aria-expanded={showViewControls} disabled={!hasCanvasContent || !ready || mapError}
      onClick={() => setShowViewControls(value => !value)}>{ru ? "Вид графа" : "Graph view"}{hiddenConnections.size > 0 && <span className="ml-1 text-xs">· {ru ? "скрыто" : "hidden"} {hiddenConnections.size}</span>}</button>;
  function changeConnectionVisibility(requested: string[], hide: boolean) {
    setViewSettings(current => {
      const result = changeHiddenConnections(current.hiddenConnections, requested, hide, MAX_HIDDEN_CONNECTIONS);
      if (!result) return current;
      return { ...current, hiddenConnections: result.keys,
        lastHidden: hide ? result.changed : current.lastHidden.filter(key => result.keys.has(key)) };
    });
    if (hide) setSelection(activeNode ? { id: activeNode.id, reveal: selection.reveal } : { id: "" });
  }
  const labelPanel = showViewControls && <div id={toolsId + "-view"} className={`${toolsCollapsed ? "hidden" : "flex"} flex-wrap gap-2 border-t border-rule pt-2`}
    role="group" aria-label={ru ? "Настройки вида графа" : "Graph view settings"}>
    <label className="flex items-center gap-2 text-sm">{ru ? "Имена узлов" : "Node names"}
      <select className={field} value={viewSettings.labels.names} onChange={e => changeLabels({ names: e.target.value as GraphLabelOptions["names"] })}>
        <option value="short">{ru ? "Краткие подписи" : "Short labels"}</option>
        <option value="full">{ru ? "Полные адреса" : "Full addresses"}</option>
        <option value="hidden">{ru ? "Скрыть" : "Hide"}</option>
      </select>
    </label>
    <label className="flex items-center gap-2 text-sm">{ru ? "Суммы на стрелках" : "Transfer amounts"}
      <select className={field} value={viewSettings.labels.amounts} onChange={e => changeLabels({ amounts: e.target.value as GraphLabelOptions["amounts"] })}>
        <option value="auto">{ru ? "Автоматически" : "Automatic"}</option>
        <option value="show">{ru ? "Показать" : "Show"}</option>
        <option value="hide">{ru ? "Скрыть" : "Hide"}</option>
      </select>
    </label>
    {monitorAccess?.token && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={viewSettings.labels.monitoring !== false}
      onChange={e => changeLabels({ monitoring: e.target.checked ? undefined : false })} />{ru ? "Значки мониторинга" : "Monitoring badges"}</label>}
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={viewSettings.labels.activity !== false}
      onChange={e => changeLabels({ activity: e.target.checked ? undefined : false })} />{ru ? "Шкала активности узлов" : "Node activity scale"}</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={viewSettings.labels.balances !== false}
      onChange={e => changeLabels({ balances: e.target.checked ? undefined : false })} />{ru ? "Балансы на узлах" : "Node balances"}</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={viewSettings.labels.categories !== false}
      onChange={e => changeLabels({ categories: e.target.checked ? undefined : false })} />{ru ? "Категории на узлах" : "Node categories"}</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={viewSettings.labels.categoryIcons !== false}
      onChange={e => changeLabels({ categoryIcons: e.target.checked ? undefined : false })} />{ru ? "Значки категорий" : "Category icons"}</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={viewSettings.labels.networks !== false}
      onChange={e => changeLabels({ networks: e.target.checked ? undefined : false })} />{ru ? "Сеть на узлах" : "Network badges"}</label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={viewSettings.labels.scores}
      onChange={e => changeLabels({ scores: e.target.checked })} />{ru ? "Баллы риска на узлах" : "Risk scores on nodes"}</label>
    {hiddenConnections.size > 0 && <details className="basis-full text-sm">
      <summary className="cursor-pointer py-1">{ru ? "Скрытые связи" : "Hidden connections"} · {hiddenConnections.size}</summary>
      <ul className="max-h-52 space-y-1 overflow-auto py-1">
        {[...hiddenConnections].map(key => {
          const [asset, from, to] = key.split("|");
          const source = from.slice(2), target = to.slice(2);
          return <li key={key} className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs" title={source + " → " + target}>{shortAddr(source)} → {shortAddr(target)} · {asset}</span>
            <button type="button" className="min-h-9 text-brand underline" aria-label={(ru ? "Вернуть связь " : "Restore connection ") + source + " → " + target + " · " + asset}
              onClick={() => changeConnectionVisibility([key], false)}>{ru ? "Вернуть" : "Restore"}</button>
          </li>;
        })}
      </ul>
    </details>}
    {onRememberView && <button type="button" className={controls} onClick={rememberView}>{ru ? "Запомнить вид" : "Remember view"}</button>}
    {graphView && <button type="button" className={controls} onClick={restoreSavedView}>{ru ? "К запомненному виду" : "Restore remembered view"}</button>}
    {graphView && onRememberView && <button type="button" className={controls} onClick={() => {
      onRememberView(null);
      onRestorePath?.();
    }}>{ru ? "Убрать запомненный вид" : "Clear remembered view"}</button>}
  </div>;
  const workspaceControls = workspace && <div className="flex flex-wrap items-center gap-2">
        <div className={`mr-auto flex flex-wrap items-center gap-x-3 text-xs text-ink-soft sm:text-sm ${toolsOpen ? "" : "max-[400px]:hidden"}`}>
          {(network.nodes.length > 0 || annotations.length > 0) && <p>{graphCounts}</p>}
          {matchingFlows.length > flowEdges.length && <button type="button" className="min-h-11 text-brand underline"
            onClick={() => connectionTable.current?.showAll()}>
            {ru ? "Все связи в таблице" : "View all connections in table"}
          </button>}
        </div>
        <button type="button" className={`${controls} min-h-10`} aria-expanded={toolsOpen} aria-controls={`${toolsId}-actions ${toolsId}-filters`}
          onClick={() => setToolsOpen(open => !open)}>
          {ru ? "Инструменты" : "Tools"}{filterApplied && (ru ? " · фильтр" : " · filtered")}
        </button>
        <div id={`${toolsId}-actions`} className={`${toolsOpen ? "order-last flex w-full" : "hidden"} flex-wrap gap-2 border-t border-rule pt-2`}>
          {editControls}
          {onChangeAnnotation && <button type="button" className={controls} aria-expanded={addingAnnotation}
            disabled={!ready || mapError || annotations.length >= CASE_ANNOTATION_LIMIT || addingAnnotation}
            onClick={() => { setSelection({ id: "" }); setAddingAnnotation(true); }}>
            {ru ? "+ Аннотация" : "+ Annotation"}</button>}
          {minimapButton}
          {reactorButton}
          {viewButton}
          {imageButtons}
        </div>
        <button type="button" ref={expandButton} aria-label={expandLabel} title={expandLabel}
          className={`${controls} max-sm:grid max-sm:size-11 max-sm:place-items-center max-sm:p-0`} onClick={() => setLarge(value => !value)}>
          {large ? <Minimize2 size={18} aria-hidden="true" className="sm:hidden" /> : <Maximize2 size={18} aria-hidden="true" className="sm:hidden" />}
          <span className="hidden sm:inline">{expandLabel}</span>
        </button>
        {monitorAccess?.token && visible.nodes.some(node => node.address) && <GraphMonitorAlerts key={monitorAccess.token}
          graph={visible} core={ready && !mapError && !drawingArrow && viewSettings.labels.monitoring !== false ? rendered?.core : undefined} revision={monitorRevision} token={monitorAccess.token} lang={lang} onTransfer={(edge, txId) => {
            selectFromSearch({ kind: "transaction", id: edge.id, title: txId, txId, endpoints: [edge.source, edge.target] }, false);
            box.current?.focus({ preventScroll: true });
            box.current?.scrollIntoView({ block: "center" });
          }} />}
      </div>;

  const annotationList = (annotations.length > 0 || addingAnnotation && onChangeAnnotation) && <GraphAnnotations ru={ru} items={annotations}
        addresses={annotationAddresses}
        selected={activeAnnotation} adding={addingAnnotation} onSelect={selectAnnotation} onCancel={() => setAddingAnnotation(false)}
        onSave={onChangeAnnotation ? saveAnnotation : undefined} onRemove={id => { onChangeAnnotation?.(id, null); setSelection({ id: "" }); }}
        onMove={(dx, dy) => {
          if (!activeAnnotation) return;
          const point = annotationPosition({ x: activeAnnotation.x + dx, y: activeAnnotation.y + dy });
          onChangeAnnotation?.(activeAnnotation.id, { ...activeAnnotation, ...point });
        }} />;
  const closeDetails = workspace && <button type="button" className="min-h-9 rounded px-2 text-sm text-brand underline"
    onClick={() => {
      setSelection({ id: "" });
      box.current?.focus({ preventScroll: true });
      if (window.matchMedia("(max-width: 1023px)").matches) box.current?.scrollIntoView({ block: "center" });
    }}>{ru ? "Закрыть карточку" : "Close details"}</button>;

  return (
    <div ref={surface} onPaste={event => {
      if (event.defaultPrevented || !onPasteAddress || !nodeShortcutTarget(event.target)) return;
      const input = event.clipboardData.getData("text/plain");
      if (!input.trim()) return;
      event.preventDefault();
      void onPasteAddress(input).then(address => {
        if (address) selectFromSearch({ kind: "address", id: "a:" + address, title: address }, false);
      });
    }} onCopy={copySelected} onCut={copySelected} onKeyDown={event => {
      if (drawingArrow) {
        if (event.key === "Escape") {
          event.preventDefault(); event.stopPropagation();
          setSelection({ id: selected });
          box.current?.focus({ preventScroll: true });
        }
        return;
      }
      if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
        || (event.key !== "Delete" && event.key !== "Backspace") || !canEditSelected || !nodeShortcutTarget(event.target)) return;
      event.preventDefault();
      dismissNode();
    }} role={large ? "dialog" : undefined} aria-modal={large || undefined}
      aria-label={large ? (ru ? "Граф кейса" : "Case graph") : undefined}
      className={large ? "fixed inset-0 z-[100] overflow-auto bg-paper p-3 sm:p-6" : undefined}>
      {(toolbar || workspaceControls) && <div className={`${large && !toolsOpen ? "sticky top-0 z-10" : large ? "sm:sticky sm:top-0 sm:z-10" : ""} mb-3 space-y-2 rounded-xl border border-rule bg-paper p-3`}>
        {toolbar?.(edge => {
          selectFromSearch({ kind: "transaction", id: edge.id, endpoints: [edge.source, edge.target], title: edge.id }, true);
          box.current?.focus({ preventScroll: true });
          box.current?.scrollIntoView({ block: "center" });
        }, toolsOpen)}
        {workspaceControls}
        {workspace && labelPanel}
        {highlightedPath && <div className="flex flex-wrap items-center gap-2 text-sm">
          <p role="status" className="text-warn">{ru ? "Сохранённый путь подсвечен" : "Saved path highlighted"} · {pathElements.edges.size}</p>
          {onClearPath && <button type="button" className={controls} onClick={onClearPath}>{ru ? "Снять подсветку" : "Clear highlight"}</button>}
        </div>}
      </div>}
      {initialFocus?.kind === "transaction" && focusMatches.length !== 1 && <div className="mb-3 space-y-1 rounded-lg border border-rule p-3 text-sm">
        <p role="status">{focusMatches.length ? (ru ? "Выберите направление перевода" : "Choose a transfer direction")
          : (ru ? "В этой версии графа нет связи с таким хешем." : "No connection in this graph version contains this hash.")} · <span className="break-all font-mono">{initialFocus.value}</span></p>
        {focusMatches.map(match => <button key={match.id} type="button" className={controls + " mr-2 break-all"}
          aria-pressed={selected === match.id} onClick={() => selectFromSearch({ kind: "transaction", id: match.id, txId: match.txId, title: initialFocus.value, endpoints: match.nodes }, true)}>
          {match.nodes.map(id => labels.get(id) ?? id).join(" → ")}
        </button>)}
      </div>}
      {imageState?.error && <p role="alert" className="mb-3 text-sm text-warn">
        {ru ? `Не удалось скачать ${imageState.format}. Попробуйте ещё раз.` : `Could not download the ${imageState.format}. Try again.`}
      </p>}
      {workspace && <TronTransferConflicts disputes={network.tronTransferConflicts} lang={lang} renderDecision={renderTransferDecision} />}
      {Boolean(network.transferWindows?.length) && <details hidden={toolsCollapsed && !network.transferWindows?.some(item => item.nativeStatus !== "checked" || item.usdtUnavailable)} className="mb-3 text-sm text-ink-soft">
        <summary className="cursor-pointer">{ru ? "Охват переводов TRON" : "TRON transfer coverage"}</summary>
        <ul className="mt-1 space-y-1">{network.transferWindows!.map(item => <li key={item.address + item.checkedAt}>
          <span title={item.address}>{shortAddr(item.address)}</span> · {fmtDateTime(item.checkedAt, lang)} UTC · {item.nativeStatus === "error"
            ? (ru ? "История TRX недоступна" : "TRX history unavailable")
            : (ru ? `TRX: проверено операций адреса — ${item.scanned}` : `TRX: ${item.scanned} account transactions inspected`)}
          {item.nativeStatus === "partial" ? (ru ? " · загрузка прервалась" : " · collection interrupted")
            : item.nativeStatus === "checked" && item.hasMore && (ru ? " · есть более ранние операции" : " · earlier activity exists")}
          {item.usdtUnavailable && (ru ? " · история USDT недоступна" : " · USDT history unavailable")}
        </li>)}</ul>
      </details>}
      {network.indexedHistory?.length ? <div role="status" className="mb-3 rounded-lg border border-warn/50 px-3 py-2 text-sm text-warn">
        {ru ? "Свежая история TronGrid недоступна. Показана сохранённая история." : "Fresh TronGrid history is unavailable. Showing saved history."}
        <ul className="mt-1 space-y-1">
          {network.indexedHistory.map(({ address, updatedAt }) => <li className="break-all" key={JSON.stringify([address, updatedAt])}>
            <span className="font-mono">{address}</span>{" · "}
            {ru ? "Обновлено" : "Updated"}{" "}<time dateTime={updatedAt}>{fmtDateTime(updatedAt, lang)} UTC</time>
          </li>)}
        </ul>
      </div> : null}
      {!fullGraph && remaining.length > 0 && <div hidden={toolsCollapsed} className="mb-3 space-y-2 text-sm">
        <p className="text-ink-soft">{ru ? "Топ‑20 контрагентов по каждому активу" : "Top 20 counterparties per asset"}</p>
        <details className="rounded-lg border border-rule p-3" onToggle={event => setShowRemaining(event.currentTarget.open)}>
          <summary className="cursor-pointer font-medium">
            {ru ? "Остальные контрагенты" : "Other counterparties"} · {remaining.length}
          </summary>
          {showRemaining && <ul className="mt-2 max-h-72 divide-y divide-rule overflow-auto">
            {remaining.slice(0, remainingLimit).map(item => <li key={item.id}>
              <label className="flex min-w-0 items-start gap-2 py-2">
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
                  <span className="break-all font-mono">{item.address}</span>
                  <span className="block text-ink-soft">{formatGraphUnits(item.amount.toString(), item.asset, d.locale)} {item.asset}</span>
                </span>
              </label>
            </li>)}
          </ul>}
          {showRemaining && remaining.length > remainingLimit && <button type="button" className="mt-2 text-brand underline"
            onClick={() => setRemainingLimit(value => value + 50)}>{ru ? "Показать ещё" : "Show more"}</button>}
        </details>
      </div>}
      {checkId && network !== graph && <p className="mb-3 text-sm text-ink-soft">{ru
        ? "Раскрытые ветки добавлены к просмотру. Выгрузка Excel относится к сохранённому снимку отчёта."
        : "Expanded branches are shown in this view. The Excel export uses the saved report snapshot."}</p>}
      <div className={workspace ? "min-w-0" : undefined}>
      <div id={`${toolsId}-filters`} hidden={toolsCollapsed}>
      {(!workspace || network.edges.length > 0) && <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          {ru ? "Поток" : "Flow"}
          <select className={field} value={highlightedPath ? "all" : direction} disabled={Boolean(highlightedPath)} onChange={e => {
            const direction = e.target.value as CaseGraphView["direction"];
            setViewSettings(current => ({ ...current, direction }));
          }}>
            <option value="all">{ru ? "Все связи" : "All connections"}</option>
            <option value="in">{ru ? "Входящие переводы" : "Incoming transfers"}</option>
            <option value="out">{ru ? "Исходящие переводы" : "Outgoing transfers"}</option>
          </select>
        </label>
        {assets.length > 0 && <label className="flex items-center gap-2">
          {ru ? "Валюта графа" : "Graph currency"}
          <select className={field} value={viewSettings.labels.currency ?? "asset"}
            onChange={event => changeLabels({ currency: event.target.value === "usd" ? "usd" : undefined })}>
            <option value="asset">{ru ? "В активе" : "Asset"}</option>
            <option value="usd">USD</option>
          </select>
        </label>}
        {assets.length > 0 && <label className="flex items-center gap-2">
          {ru ? "Стрелки" : "Arrows"}
          <select className={field} value={individualTransfers ? "individual" : "grouped"} onChange={event => {
            const individual = event.target.value === "individual";
            setViewSettings(current => ({ ...current, individualTransfers: individual }));
          }}>
            <option value="grouped">{ru ? "Сумма по связи" : "Total per connection"}</option>
            <option value="individual">{ru ? "По транзакциям" : "One per transaction"}</option>
          </select>
        </label>}
        {!evidenceLinks && <label className="flex items-center gap-2">
          <input type="checkbox" checked={!highlightedPath && riskOnly} disabled={Boolean(highlightedPath)} onChange={e => {
            const riskOnly = e.target.checked;
            setViewSettings(current => ({ ...current, riskOnly }));
          }} />
          {ru ? "Контрагенты с санкциями или заморозкой" : "Sanctioned or frozen counterparties"}
        </label>}
        {!workspace && viewButton}
        {!workspace && imageButtons && <div className="flex flex-wrap gap-2 sm:ml-auto">{imageButtons}</div>}
      </div>}
      {!workspace && labelPanel}
      {dateOmissions && (dateOmissions.undatedRows > 0 || dateOmissions.incompleteLinks > 0) && <p role="status" className="mb-2 text-sm text-ink-soft">
        {dateOmissions.undatedRows > 0 && <span className="block">{ru ? "Переводы без даты, исключённые из периода" : "Undated transfer records excluded from this period"} · {dateOmissions.undatedRows}</span>}
        {dateOmissions.incompleteLinks > 0 && <span className="block">{ru ? "Связи с объёмом без разбивки по транзакциям" : "Connections with volume missing individual transactions"} · {dateOmissions.incompleteLinks}</span>}
      </p>}
      {(assets.length > 0 || Boolean(transferFilter)) && <GraphTransferFilters key={revision} ru={ru} assets={assets} applied={transferFilter}
        initialInput={camera?.transfer} suspended={Boolean(highlightedPath)} hasExports={Boolean(pngSource)}
        apply={filters => {
          viewport.current = null;
          setViewSettings(current => ({ ...current, transferFilter: filters }));
        }} />}
      </div>
      <div className={workspace ? `grid min-w-0 gap-3 ${inspectorOpen ? "lg:grid-cols-[minmax(0,1fr)_minmax(260px,28%)]" : ""}` : undefined}>
      <div className="min-w-0">
      {(network.nodes.length > 0 || annotations.length > 0) && <GraphSearch graph={network} visible={visible}
        annotations={annotations} views={nodeViews} ru={ru} select={selectFromSearch}
        snapshots={snapshotSearch && { ...snapshotSearch, reset: snapshotSearch.reset && (() => {
          setSelection({ id: "" }); snapshotSearch.reset?.();
        }) }} />}
      {selection.arrow && arrowSource && <GraphArrowForm key={arrowSource} ru={ru} from={arrowSource} targets={arrowTargets}
        to={selection.arrow.to} invalid={selection.arrow.invalid} select={chooseArrowTarget}
        cancel={() => { setSelection({ id: selected }); box.current?.focus({ preventScroll: true }); }}
        save={reason => {
          const to = selection.arrow?.to;
          if (to && arrowTargets.includes(to)) saveAnnotation(reason, { from: arrowSource, to });
        }} />}
      {previewFlow && !highlightedPath && !initialFocus && <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
        <div className="flex gap-1 rounded-lg border border-rule p-1" role="group" aria-label={ru ? "Полотно графа" : "Graph canvas"}>
          {([true, false] as const).map(flow => <button key={String(flow)} type="button" aria-pressed={flow ? simpleFlow : fullGraph}
            className="min-h-9 rounded-md px-3 aria-pressed:bg-brand aria-pressed:font-semibold aria-pressed:text-paper"
            onClick={() => { if (viewSettings.flowPreview !== flow) { viewport.current = null; setViewSettings(s => ({ ...s, flowPreview: flow, camera: undefined, revision: s.revision + 1 })); } }}>
            {flow ? (ru ? "Поток средств" : "Funds flow") : (ru ? "Полный граф" : "Full graph")}</button>)}
        </div>
        <span className="text-xs text-ink-soft" role="status">{ru ? "Контрагентов на полотне" : "Counterparties on canvas"} · {visible.nodes.filter(n => previewFlow.peers.has(n.id)).length} / {previewFlow.peers.size}</span>
      </div>}
      <div onPointerLeave={workspace ? leavePreview : undefined} className={workspace ? "relative overflow-hidden rounded-xl border border-rule bg-paper" : "glass relative overflow-hidden rounded-2xl"}
        style={simpleFlow || reactorView ? { ...flowCanvasPalette, color: "#172d3c", backgroundColor: "#f8fafb", backgroundImage: "radial-gradient(circle, #cdd5db 1px, transparent 1.2px)", backgroundSize: "24px 24px" } : workspace ? { backgroundImage: "radial-gradient(circle, color-mix(in srgb, var(--ink-soft) 30%, transparent) 1px, transparent 1.25px)", backgroundSize: "21px 21px", backgroundPosition: "center" } : undefined}>
        <div ref={box} data-flow-preview={simpleFlow || undefined} style={simpleFlow || reactorView ? flowCanvasPalette : undefined} tabIndex={workspace ? 0 : -1}
          // Sync the renderer before hit testing if scrolling or toolbars moved the canvas.
          onPointerDownCapture={() => cyRef.current?.resize()} aria-keyshortcuts={onPasteAddress ? "Control+V Meta+V" : undefined} onPointerEnter={() => cyRef.current?.resize()}
          className={workspace
          ? large ? "h-[max(360px,calc(100dvh-13rem))] w-full" : "h-[420px] w-full md:h-[max(570px,65dvh)]"
          : "h-[420px] w-full sm:h-[480px]"} role="img" aria-label={d.graph.title} />
        {workspace && <div className="pointer-events-none absolute inset-x-2 top-2 z-[1] flex flex-wrap items-start gap-1.5">
          {connectionNode && !drawingArrow && <button type="button" onClick={openAddressConnections}
            title={connectionNode.address} className="pointer-events-auto flex min-h-10 max-w-full flex-wrap items-center gap-x-2 rounded-lg border border-rule bg-paper px-3 py-1.5 text-sm shadow hover:border-brand focus-visible:outline">
            <span className="font-semibold text-brand">{ru ? "Связи адреса" : "Address connections"} · {peerCount}</span>
            <span className="font-mono text-xs text-ink-soft">{compactAddresses.get(connectionNode.address!)}</span>
          </button>}
          {(activeNode && activeTransfers || activeEdge) && <button type="button" className={`pointer-events-auto lg:hidden ${controls}`}
            onClick={() => {
              const panel = activeEdge ? transactionPanel.current : nodePanel.current;
              panel?.focus({ preventScroll: true });
              panel?.scrollIntoView({ block: "start" });
            }}>{activeEdge ? (ru ? "Детали связи" : "Connection details") : (ru ? "Детали узла" : "Node details")}</button>}
        </div>}
        {showMinimap && hasCanvasContent && ready && rendered && !mapError && <GraphMinimap core={rendered.core} id={minimapId}
          ru={ru} onClose={() => { setShowMinimap(false); minimapToggle.current?.focus({ preventScroll: true }); }} />}
        {!commandsOpen && !drawingArrow && hover && (hoveredArrow || hoveredTransfers) && <aside ref={preview} key={hover.id}
          aria-label={hoveredArrow ? (ru ? "Кратко о связи" : "Connection preview") : (ru ? "Кратко об узле" : "Node preview")}
          onPointerEnter={keepPreview} onPointerLeave={leavePreview} onFocus={keepPreview} onBlur={leavePreview}
          className="absolute z-[1] w-56 max-w-[calc(100%_-_1rem)] overflow-auto overscroll-contain rounded-xl border border-rule bg-paper p-3 shadow-lg"
          style={{ [hover.horizontal]: hover.offsetX, top: hover.top, maxHeight: `calc(100% - ${hover.top + 8}px)` }}>
          {hoveredNode && hoveredTransfers && <><p className="break-words text-sm font-semibold">{displayNodeLabel(hoveredNode, nodeViews)}</p>
          {hoveredNode.address && <GraphAddressCopy address={hoveredNode.address} ru={ru} showField />}
          <NodeClassification node={hoveredNode} categories={categories} lang={lang} />
          <NodeAssessment assessment={assessments.get(hoveredNode.address ?? "")} node={hoveredNode} lang={lang} />
            {hoveredNode.address && <NodeBalance assessment={assessments.get(hoveredNode.address)} lang={lang} />}
          <div className="mt-2"><NodeTransferCounts summary={hoveredTransfers} ru={ru} assessment={assessments.get(hoveredNode.address ?? "")}
              showScale={Boolean(hoveredNode.address) && viewSettings.labels.activity !== false} unloaded={unloadedAddresses?.includes(hoveredNode.address ?? "")} /></div>
          <NodeActivity summary={hoveredTransfers} lang={lang} usdAnnotations={showUsd ? annotations : undefined} />
          <button type="button" className="mt-2 min-h-9 rounded-md border border-rule px-2 text-sm" onClick={() => {
            setHover(undefined);
            setSelection({ id: hoveredNode.id, reveal: selection.reveal, scrollDetails: true });
            if (hoveredNode.id === activeNodeId) nodePanel.current?.focus({ preventScroll: true });
          }}>{ru ? "Открыть карточку" : "Open node details"}</button></>}
          {hoveredArrow && <>
            <p className="text-sm font-semibold tabular-nums">{edgeAmount(hoveredArrow, d.locale)} {hoveredArrow.asset}</p>
            {(showUsd || hoveredUsd) && <p className="text-xs">{connectionUsdLabel(hoveredUsd, ru)}</p>}
            <p className="mt-1 break-words font-mono text-xs">{flowLabel(hoveredArrow)}</p>
            <p className="mt-2 text-xs">{connectionCountText(hoveredArrow, ru)}</p>
            <p className="text-xs">{ru ? "Хешей в снимке" : "Saved hashes"} · {new Set(hoveredArrow.transactions?.map(tx => tx.txId)).size}</p>
            <p className="text-xs text-ink-soft"><ConnectionPeriod edge={hoveredArrow} lang={lang} /></p>
            <button type="button" className="mt-2 min-h-9 rounded-md border border-rule px-2 text-sm" onClick={() => {
              setHover(undefined);
              setSelection({ id: hoveredArrow.connectionId ?? hoveredArrow.id, txId: hoveredArrow.txId, scrollDetails: true });
            }}>{ru ? "Открыть связь" : "Open connection"}</button>
          </>}
        </aside>}
        {workspace && !drawingArrow && activeNode?.address && <div
          ref={nodeActions} role="group" aria-label={ru ? "Действия с адресом на графе" : "Canvas address actions"} className="graph-node-actions absolute z-[2] flex -translate-x-1/2 -translate-y-1/2"
          style={{ visibility: "hidden" }}>
          <span className="graph-action-wallet" title={activeNode.address}>{shortAddr(activeNode.address)}</span>
          {branchAction && <button type="button" title={expandAddressLabel} aria-label={expandAddressLabel}
            disabled={Boolean(branch?.pending)} onClick={() => { if (activeNode.address) branch?.expand(activeNode.address); }}
            className="graph-node-action text-brand disabled:opacity-60">
            <span aria-hidden="true">{branch?.pending === activeNode.address ? <LoaderCircle className="motion-safe:animate-spin" /> : <Plus />}</span>
          </button>}
          {canDismiss && <button type="button" title={canEditSelected ? nodeActionLabel + " (Del)" : nodeActionLabel} aria-label={nodeActionLabel} aria-keyshortcuts={canEditSelected ? "Delete Backspace" : undefined} onClick={dismissNode}
            className="graph-node-action text-danger"><span aria-hidden="true"><X /></span></button>}
          <button ref={commandToggle} type="button" aria-expanded={commandsOpen} aria-controls={commandsOpen ? commandId : undefined}
            title={ru ? "Команды узла" : "Node commands"} aria-label={ru ? "Команды узла" : "Node commands"}
            className="graph-node-action text-ink-soft"
            onClick={() => setSelection({ ...selection, commands: !commandsOpen, scrollDetails: false })}>
            <span aria-hidden="true"><Ellipsis /></span>
          </button>
        </div>}
        {commandsOpen && activeNode?.address && <div id={commandId} ref={commandPanel} role="group" data-node-commands=""
          aria-label={ru ? "Команды выбранного узла" : "Selected node commands"}
          className="absolute z-[3] grid max-h-[calc(100%_-_8px)] w-60 max-w-[calc(100%_-_8px)] overflow-auto rounded-xl border border-rule bg-paper p-2 shadow-lg"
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
          {onChangeAnnotation && <button type="button"
            className="min-h-11 rounded-lg px-2 text-left text-sm hover:bg-surface-2 disabled:opacity-50"
            title={!arrowTargets.length ? (ru ? "Нужен ещё один видимый адрес той же сети." : "Show another address on the same network.") : undefined}
            disabled={!arrowTargets.length || annotations.length >= CASE_ANNOTATION_LIMIT}
            onClick={() => { setAddingAnnotation(false); setHover(undefined); setSelection({ ...selection, commands: false, arrow: { to: "" } }); }}>
            {ru ? "Провести стрелку-гипотезу" : "Draw hypothesis arrow"}</button>}
          {canEditSelected && <button type="button" onClick={dismissNode}
            className="flex min-h-11 items-center justify-between gap-2 rounded-lg px-2 text-left text-sm text-danger hover:bg-surface-2">
            {nodeActionLabel}<kbd className="text-xs text-ink-soft">Del</kbd>
          </button>}
          {hideGroups && hideGroups.size > 0 && <label className="grid gap-1 border-t border-rule px-2 py-2 text-xs">
            {ru ? "Скрыть связи узла" : "Hide node connections"}
            <select className={field} value="" onChange={event => {
              const group = hideGroups.get(event.target.value as ConnectionGroup);
              if (group) changeConnectionVisibility([...group], true);
            }}>
              <option value="" disabled>{ru ? "Выберите группу" : "Choose group"}</option>
              {(Object.keys(groupTitles) as ConnectionGroup[]).map(group => {
                const count = hideGroups.get(group)?.size;
                return count ? <option value={group} key={group} disabled={hiddenConnections.size + count > MAX_HIDDEN_CONNECTIONS}>
                  {groupTitles[group]} · {count}</option> : null;
              })}
            </select>
            {hiddenConnections.size + (hideGroups.get("all")?.size ?? 0) > MAX_HIDDEN_CONNECTIONS &&
              <span>{ru ? "Ещё можно скрыть связей" : "Remaining hidden connection capacity"} · {MAX_HIDDEN_CONNECTIONS - hiddenConnections.size}</span>}
          </label>}
          {onColorConnections && incidentKeys.length > 0 && <label className="grid gap-1 border-t border-rule px-2 py-2 text-xs">
            {ru ? "Цвет видимых связей узла" : "Color visible connections"} · {incidentKeys.length}
            <select className={field} value="" onChange={event => {
              const color = event.target.value;
              if (color) onColorConnections(incidentKeys, color === "reset" ? undefined : color);
            }}>
              <option value="" disabled>{ru ? "Выбрать цвет" : "Choose color"}</option>
              {connectionPalette.map(([hex, russian, english]) => <option key={hex} value={hex} disabled={bulkColorLimit}>{ru ? russian : english}</option>)}
              <option value="reset">{ru ? "По умолчанию" : "Default"}</option>
            </select>
            {bulkColorLimit && <span>{ru ? "Предел цветных связей" : "Colored connection limit"} · {MAX_COLORED_CONNECTIONS}</span>}
          </label>}
        </div>}
        {workspace && ready && !mapError && hasCanvasContent && <div role="group" aria-label={ru ? "Масштаб графа" : "Graph zoom"}
          className={`absolute right-2 z-[1] flex overflow-hidden rounded-lg border border-rule bg-paper shadow-sm ${showMinimap ? "top-14" : "bottom-2"}`}>
          <button type="button" className="grid size-11 place-items-center hover:bg-surface-2" onClick={() => zoom(1 / 1.25)}
            aria-label={ru ? "Уменьшить масштаб" : "Zoom out"} title={ru ? "Уменьшить масштаб" : "Zoom out"}><Minus size={16} /></button>
          <button type="button" className="grid size-11 place-items-center hover:bg-surface-2" onClick={() => zoom(1.25)}
            aria-label={ru ? "Увеличить масштаб" : "Zoom in"} title={ru ? "Увеличить масштаб" : "Zoom in"}><Plus size={16} /></button>
          <button type="button" className="grid size-11 place-items-center border-l border-rule hover:bg-surface-2" onClick={() => fitGraph()}
            aria-label={ru ? "Весь граф" : "Fit graph"} title={ru ? "Весь граф" : "Fit graph"}><Scan size={16} /></button>
        </div>}
        {emptyHint && <div className="pointer-events-none absolute inset-x-4 top-1/2 -translate-y-1/2 mx-auto max-w-md rounded-lg border border-rule bg-paper/90 p-3 text-center text-sm text-ink-soft">{emptyHint}</div>}
        {(!ready || mapError) && <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-ink-soft">
          {mapError ? (ru ? "Граф недоступен. Связи можно выбрать в списке ниже." : "Map unavailable. Select a connection from the list below.") : d.graph.loading}
        </p>}
        {!workspace && <div className="absolute top-3 right-3 flex flex-wrap items-center justify-end gap-2">
          {reactorButton}
          {minimapButton}
          <button type="button" className={controls} onClick={() => fitGraph()}>{d.graph.reset}</button>
        </div>}
      </div>
      {!highlightedPath && (!activeFilter?.asset || activeFilter.asset === "USDT") && <GraphPeerLinks
        graph={visible} snapshot={network} cy={ready ? rendered?.core : undefined} ru={ru} filter={activeFilter} />}
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-ink-soft">
        <li className="flex items-center gap-2"><span className="size-3 rounded-full border-2 border-ink bg-surface-2" aria-hidden />{d.graph.legend.address}</li>
        <li className="flex items-center gap-2"><span className="size-2.5 rounded-full border-2 border-danger bg-danger" aria-hidden />{d.graph.legend.risk}</li>
        <li className="flex items-center gap-2"><span className="size-2.5 rounded-full border-2 border-ink-soft bg-surface-2" aria-hidden />{d.graph.legend.wallet}</li>
        <li className="flex items-center gap-2"><span className="h-3 w-5 rounded border-2 border-brand bg-surface-2" aria-hidden />{d.graph.legend.entity}</li>
        {!workspace && <li className="basis-full sm:ml-auto sm:basis-auto">{d.graph.hint}</li>}
      </ul>
      </div>
      <div ref={detailsSidebar} hidden={!inspectorOpen} className={workspace ? "min-w-0 self-start rounded-xl border border-rule bg-paper p-3 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:max-h-[max(570px,65dvh)] lg:overflow-y-auto" : undefined}>
      {workspace && <>
        <h4 className="font-semibold">{ru ? "Детали графа" : "Graph details"}</h4>
        <p className="mt-1 text-sm text-ink-soft">{ru ? "Выберите адрес или стрелку. Стрелка показывает, куда шли средства." : "Select an address or arrow. Arrows point in the direction funds moved."}</p>
      </>}
      {pathPicks.length > 0 && <section aria-label={ru ? "Выбранный путь" : "Selected path"} className="mt-3 space-y-2 rounded-lg border border-rule p-3 text-sm">
        <h4 className="font-semibold">{ru ? "Выбранный путь" : "Selected path"} · {pathPicks.length}/2</h4>
        {stalePath ? <p role="status">{ru ? "Данные выбранного перевода изменились. Выберите переводы заново." : "The selected transfer evidence changed. Select the transfers again."}</p> : <>
          <ol className="space-y-2">{(manualRoute?.hops ?? pathPicks.map(p => ({ ...p, from: p.from.slice(2), to: p.to.slice(2) }))).map(hop =>
            <li key={hop.txId}><div className="font-mono">{shortAddr(hop.from)} → {shortAddr(hop.to)}</div>
              <span className="break-all font-mono text-xs text-ink-soft">{hop.txId}</span></li>)}</ol>
          {manualRoute ? <>{pathAction?.(manualRoute)}<p className="text-xs text-ink-soft">{ru ? "Два последовательных перевода через один адрес. Доля средств первого перевода во втором неизвестна." : "Two successive transfers through one address. The share of the first payment in the second is unknown."}</p></>
            : <p>{ru ? "На соседней связи выберите более ранний входящий или более поздний исходящий перевод." : "On an adjacent connection, select an earlier incoming or a later outgoing transfer."}</p>}
        </>}
        {pickError && <p role="alert">{pickError}</p>}
        <button type="button" className="text-brand underline" onClick={() => { setPathPicks([]); setPickError(undefined); }}>{ru ? "Очистить выбор пути" : "Clear path selection"}</button>
      </section>}
      {reference && <div className="mt-3 rounded-lg border border-rule p-3 text-sm">
        <div>{ru ? "Перевод из аннотации" : "Annotated transfer"} · {reference.asset}</div>
        <p className="break-all font-mono text-xs">{reference.from} → {reference.to}</p>
        <p className="break-all font-mono text-xs text-ink-soft">{reference.txId}</p>
        {referencedEdge ? <button type="button" className="mt-1 text-brand underline" onClick={() => {
          const outside = !visible.edges.some(edge => edge.id === referencedEdge.id && edge.transactions?.some(tx => tx.txId === reference.txId));
          selectFromSearch({ kind: "transaction", id: referencedEdge.id, txId: reference.txId, title: reference.txId,
            endpoints: [referencedEdge.source, referencedEdge.target] }, outside);
        }}>{ru ? "Показать перевод на графе" : "Show transfer on graph"}</button>
          : <p className="text-xs text-ink-soft">{ru ? "В текущем графе этого перевода нет." : "This transfer is absent from the current graph."}</p>}
      </div>}
      {(!workspace || addingAnnotation || activeAnnotation) && annotationList}
      <label className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        {ru ? "Узел или связь" : "Node or connection"}
        <select className={`${field} min-w-0 max-w-full ${workspace ? "w-full" : ""}`} value={visibleNodes.has(selected) || activeEdge ? canvasId : ""} onChange={e => {
          const node = visible.nodes.find(node => node.id === e.target.value);
          if (drawingArrow) chooseArrowTarget(node?.address);
          else if (node) selectNode(node);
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
            {arrows.filter(edge => edge.kind === "transfer").map(edge => <option key={edge.id} value={edge.id}>{flowLabel(edge)}{edge.txId ? " · " + shortAddr(edge.txId) : ""}{(workspace || activeFilter || individualTransfers) && edge.asset ? ` · ${edgeAmount(edge, d.locale)} ${edge.asset}` : ""}</option>)}
          </optgroup>}
        </select>
      </label>
      {flowEdges.length === 0 && (direction !== "all" || riskOnly || activeFilter) && <p className="mt-2 text-sm text-ink-soft" role="status">{ru ? "Подходящих переводов нет." : "No matching transfers."}</p>}
      {viewSettings.lastHidden.length > 0 && !activeEdge &&
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
          <span role="status">{viewSettings.lastHidden.length === 1 ? (ru ? "Связь скрыта с графа." : "Connection hidden from canvas.")
            : (ru ? "Скрыто связей" : "Connections hidden") + " · " + viewSettings.lastHidden.length}</span>
          <button type="button" className="min-h-9 text-brand underline"
            onClick={() => changeConnectionVisibility(viewSettings.lastHidden, false)}>{ru ? "Отменить скрытие" : "Undo hide"}</button>
        </div>}
      {activeEdge && (
        <section ref={transactionPanel} tabIndex={-1} className="mt-4 scroll-mt-20 rounded-xl border border-rule p-4">
          {workspace && <div className="flex flex-wrap items-center justify-between gap-2">{backToCanvas}{closeDetails}</div>}
          {previousNode && <button type="button" className="mb-2 text-sm text-brand underline" onClick={() => setSelection({ id: previousNode.id, reveal: [previousNode.id], scrollDetails: true, returnToInspector: true })}>
            {ru ? "← Назад к узлу" : "← Back to node"}
          </button>}
          <h3 className="font-semibold">{individualTransfers && txId
            ? (ru ? "Выбранная транзакция" : "Selected transaction")
            : (ru ? "Транзакции по связи" : "Transactions on this connection")}</h3>
          {workspace && connection && <button type="button" className="min-h-9 text-sm text-brand underline"
            onClick={() => connectionTable.current?.showConnection(connection.id, txId)}>
            {ru ? "Найти в таблице связей" : "Find in connection table"}
          </button>}
          {individualTransfers && txId && connection && (connection.transactions?.length ?? 0) > 1 &&
            <button type="button" className="mt-1 text-sm text-brand underline" onClick={() => setSelection({ id: connection.id, reveal: selection.reveal, fromNode: selection.fromNode })}>
              {ru ? "Все транзакции этой связи" : "All transactions on this connection"} ({connection.transactions?.length})
            </button>}
          {activeEdge.kind === "transfer" ? <dl className="my-2 grid min-w-0 gap-2 border-y border-rule py-2 text-xs">
            {([[ru ? "Отправитель" : "Sender", activeEdge.source], [ru ? "Получатель" : "Recipient", activeEdge.target]] as const).map(([role, id]) =>
              <div key={role}><dt className="text-ink-soft">{role}</dt><dd className="break-all font-mono">{labels.get(id) ?? id}</dd></div>)}
          </dl> : <p className="mt-1 break-all font-mono text-xs">{labels.get(activeEdge.source)} → {labels.get(activeEdge.target)}</p>}
          <p className="mt-1 text-sm text-ink-soft">
            {edgeAmount(activeEdge, d.locale)} {activeEdge.asset}
            {activeEdge.checkedAt && ` · ${ru ? "Снимок" : "Snapshot"} ${fmtDateTime(activeEdge.checkedAt, lang)} UTC`}
          </p>
          {(showUsd || activeUsd) && <p className="mt-1 text-sm">
            {connectionUsdLabel(activeUsd, ru)}
            {activeUsd && <span className="block text-xs text-ink-soft">{ru ? "Хеши с сохранённым курсом" : "Hashes with a saved rate"} · {activeUsd.valued} / {activeUsd.hashes}</span>}
          </p>}
          {colorKey && !pathElements.edges.has(selected) && <button type="button" className={controls}
            disabled={!hiddenConnections.has(colorKey) && hiddenConnections.size >= MAX_HIDDEN_CONNECTIONS}
            onClick={() => changeConnectionVisibility([colorKey], !hiddenConnections.has(colorKey))}>
            {hiddenConnections.has(colorKey) ? (ru ? "Вернуть связь на граф" : "Restore connection to canvas")
              : (ru ? "Скрыть связь целиком" : "Hide entire connection")}
          </button>}
          {colorKey && (onColorConnections || selectedColor) && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-2">
              {ru ? "Цвет связи" : "Connection color"}
              {onColorConnections ? <select value={selectedColor ?? ""} className={field}
                disabled={!selectedColor && coloredCount >= MAX_COLORED_CONNECTIONS}
                onChange={event => onColorConnections([colorKey], event.target.value || undefined)}>
                <option value="">{ru ? "По умолчанию" : "Default"}</option>
                {connectionPalette.map(([hex, russian, english]) => <option key={hex} value={hex}>{ru ? russian : english}</option>)}
                {selectedColor && !connectionPalette.some(([hex]) => hex === selectedColor) && <option value={selectedColor}>{selectedColor}</option>}
              </select> : <span>{connectionPalette.find(([hex]) => hex === selectedColor)?.[ru ? 1 : 2] ?? selectedColor}</span>}
            </label>
            {selectedColor && <span aria-hidden="true" className="h-1.5 w-7 rounded" style={{ backgroundColor: selectedColor }} />}
            {onColorConnections && !selectedColor && coloredCount >= MAX_COLORED_CONNECTIONS &&
              <span>{ru ? "Достигнут предел цветных связей" : "Colored connection limit reached"} · {MAX_COLORED_CONNECTIONS}</span>}
          </div>}
          {activeEvidence && activeEvidence.length > 0 && <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
            {ru ? "Доказательства связи" : "Connection evidence"}
            {activeEvidence.map(item => <a key={item.label} className="text-brand underline" href={item.href}>{item.label}</a>)}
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
        }} ref={nodePanel} tabIndex={-1} className={`mt-4 space-y-2 rounded-xl border border-rule p-4 text-sm ${large ? "scroll-mt-40" : "scroll-mt-20"}`}
          aria-label={ru ? "Сведения об узле" : "Node details"}>
          {workspace && <div className="flex flex-wrap items-center justify-between gap-2">{backToCanvas}{closeDetails}</div>}
          {previousPeerId && <button type="button" className="min-h-10 text-left text-sm text-brand underline" onClick={() => {
            setSelection({ id: previousPeerId, reveal: [previousPeerId], peerTrail: selection.peerTrail?.slice(0,-1), connectionsRequest: 1, scrollDetails: true });
          }}>{ru ? "← К контрагентам " : "← Back to counterparties of "}{shortAddr(networkNodes.get(previousPeerId)?.address ?? previousPeerId)}</button>}
          <h3 className="break-words font-semibold">{activeView?.label?.trim() || inspectorNode.address || inspectorNode.fullLabel || inspectorNode.label}</h3>
          {inspectorNode.address && <GraphAddressCopy address={inspectorNode.address} ru={ru} />}
          {inspectorNode.address && monitorAccess && <WalletBlockAction showStatus={!!activeNode} key={inspectorNode.address}
            address={inspectorNode.address} lang={lang} {...monitorAccess} />}
          <NodeClassification node={inspectorNode} categories={categories} lang={lang} />
          {activeView?.hidden && <p className="text-xs text-warn">{ru
            ? "Узел скрыт в настройках графа и временно показан для просмотра."
            : "This node is hidden in the graph settings and temporarily visible here."}</p>}
          {activeView?.label?.trim() && <p className="break-all text-xs text-ink-soft">{ru ? "Метка аналитика" : "Analyst label"} · {inspectorNode.address ?? inspectorNode.fullLabel ?? inspectorNode.label}</p>}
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
            notes={onEditNode ? <div className="mt-3 space-y-2">
              <label className="block">{ru ? "Метка узла" : "Node label"}
                <input className={`${field} mt-1 block w-full`} value={activeView?.label ?? ""}
                  maxLength={CASE_LIMITS.nodeLabel} disabled={viewLimit} placeholder={inspectorNode.label} onBlur={onNodeTextBlur}
                  onChange={event => onEditNode(inspectorNode, { label: event.target.value })} />
              </label>
              <label className="block">{ru ? "Заметка узла" : "Node note"}
                <textarea className={`${field} mt-1 block w-full resize-y`} value={activeView?.note ?? ""} rows={3}
                  maxLength={CASE_LIMITS.nodeNote} disabled={viewLimit} onBlur={onNodeTextBlur} onChange={event => onEditNode(inspectorNode, { note: event.target.value })} />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={controls} disabled={viewLimit} aria-pressed={Boolean(activeView?.pinned)}
                  onClick={() => onEditNode(inspectorNode, { pinned: !activeView?.pinned })}>
                  {activeView?.pinned ? (ru ? "Открепить" : "Unpin") : (ru ? "Закрепить узел" : "Pin node")}
                </button>
                <button type="button" className={controls} disabled={viewLimit} onClick={() => {
                  onEditNode(inspectorNode, { hidden: !activeView?.hidden });
                  if (!activeView?.hidden) {
                    setSelection({ id: "" });
                    if (pathElements.nodes.has(inspectorNode.id)) onClearPath?.();
                  }
                }}>{activeView?.hidden ? (ru ? "Вернуть узел" : "Restore node") : (ru ? "Скрыть узел" : "Hide node")}</button>
              </div>
              {viewLimit && <p className="text-xs text-ink-soft">{ru ? "Достигнут лимит настроенных узлов." : "The customized-node limit has been reached."}</p>}
            </div> : activeView?.note && <div className="mt-3">
              <h4 className="font-medium">{ru ? "Заметка узла" : "Node note"}</h4>
              <p className="whitespace-pre-wrap break-words">{activeView.note}</p>
            </div>}>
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
            {inspectorNode.address && monitorAccess && <GraphWalletMonitor key={`monitor:${inspectorNode.id}`} address={inspectorNode.address} lang={lang} {...monitorAccess} onChanged={() => setMonitorRevision(value => value + 1)} />}
            {branchAction && inspectorNode.address && <button type="button" className={`${controls} mt-2`}
              disabled={Boolean(branch?.pending)} onClick={() => { if (inspectorNode.address) branch?.expand(inspectorNode.address); }}>
              {expandAddressLabel}
            </button>}
            {!branchAction && branch?.refresh && inspectorNode.address && <button type="button" className={`${controls} mt-2`}
              disabled={Boolean(branch.pending)} onClick={() => { if (inspectorNode.address) branch.refresh?.(inspectorNode.address); }}>
              {ru ? "Загрузить свежие переводы" : "Refresh transfers"}
            </button>}
            {onArrangePeers && activeTransfers.peers > 0 && <button type="button" className={`${controls} mt-2`}
              disabled={!canArrange} onClick={arrangeSelected}>{ru ? "Разложить контрагентов вокруг адреса" : "Arrange counterparties around address"}</button>}
            {workspace && activeTransfers.links.some(link => link.peer === inspectorNode.id || !inspectorNode.address) && <ul className="mt-3 max-h-64 divide-y divide-rule overflow-auto border-y border-rule"
              aria-label={ru ? "Переводы узла на графе" : "Node transfers on the graph"}>
              {activeTransfers.links.filter(link => link.peer === inspectorNode.id || !inspectorNode.address).map(({ edge, peer, direction }) => {
                const node = visibleNodes.get(peer);
                const movement = direction === "out" ? (ru ? "Исходящий" : "Outgoing")
                  : direction === "in" ? (ru ? "Входящий" : "Incoming") : (ru ? "Самоперевод" : "Self-transfer");
                return <li key={edge.id}>
                  <button type="button" className="block min-h-11 w-full rounded-md px-1 py-2 text-left hover:bg-surface-2 focus-visible:outline"
                    onClick={() => setSelection({ id: edge.id, fromNode: inspectorNode.id })}>
                    <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <span className="text-xs text-ink-soft">{movement}</span>
                      {edge.asset && edge.volume !== undefined && <span className="font-medium tabular-nums">{edgeAmount(edge, d.locale)} {edge.asset}</span>}
                    </span>
                    <span className="block break-all text-xs text-brand" title={node?.address}>{node ? displayNodeLabel(node, nodeViews) : peer}</span>
                  </button>
                </li>;
              })}
            </ul>}
            {inspectorNode.address && <p className="mt-2"><a className="text-brand underline" target="_blank" rel="noreferrer"
              href={href("/entities?address=" + encodeURIComponent(inspectorNode.address), lang)}>
              {ru ? "Метки адреса в каталоге ↗" : "Address labels in catalog ↗"}
            </a></p>}
            {inspectorNode.address && (!checkId || inspectorNode.type !== "address") && <a className="mt-1 inline-block text-brand underline" href={href(`/report/${inspectorNode.address}`, lang)}>{ru ? "Открыть отдельную проверку" : "Open a separate check"}</a>}
            {inspectorNode.type === "entity" && <a className="mt-1 inline-block text-brand underline" target="_blank" rel="noreferrer" href={`https://www.opensanctions.org/entities/${encodeURIComponent(inspectorNode.id.slice(2))}/`}>OpenSanctions</a>}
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
      {workspace && !addingAnnotation && !activeAnnotation && annotationList}
      {!!storedHiddenNodes.length && <details className="mt-3 rounded-lg border border-rule px-3 py-2 text-sm">
        <summary className="cursor-pointer">{ru ? "Скрытые узлы" : "Hidden nodes"} · {storedHiddenNodes.length}</summary>
        <ul className="mt-2 max-h-48 space-y-2 overflow-auto">{storedHiddenNodes.map(node =>
          <li key={node.id} className="min-w-0 border-t border-rule pt-2">
            <p className="break-all">{nodeViews?.[node.id]?.label || node.address || node.label}</p>
            {nodeViews?.[node.id].note && <p className="break-words text-xs text-ink-soft">{nodeViews[node.id].note}</p>}
            {onEditNode && <button type="button" className={`${controls} mt-1`} onClick={() => onEditNode(node, { hidden: false })}>
              {ru ? "Вернуть узел" : "Restore node"}
            </button>}
          </li>)}</ul>
      </details>}
      {workspace && hiddenNodes.size > 0 && <button type="button" className={`${controls} mt-3`} onClick={() => {
        viewport.current = null;
        setHiddenNodes(new Set());
      }}>{ru ? `Вернуть скрытые (${hiddenNodes.size})` : `Restore hidden (${hiddenNodes.size})`}</button>}
      </div>
      {workspace && <div className="min-w-0 lg:col-start-1"><GraphConnectionTable annotations={annotations} ref={connectionTable} lang={lang} visible={flowEdges} matching={matchingFlows} labels={labels}
        onLocate={ready && !mapError ? locateConnection : undefined} /></div>}
      </div>
      </div>
    </div>
  );
}

"use client";

import { FileText, Plus, Redo2, RotateCw, Save, Undo2 } from "lucide-react";
import { GraphEntityPicker } from "./AddressEntities";

import { edgeAmount } from "@/lib/risk/graph-transfer-filter";
import { loadGraphHistory } from "@/lib/cases/load-graph-history";

import { use, useCallback, useEffect, useEffectEvent, useMemo, useReducer, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CasePaths } from "@/components/CasePaths";
import { ownerFetch, ownerJson, retryAfterDelay } from "@/lib/api/client";
import { CaseConclusion } from "@/components/CaseConclusion";
import { CaseDraftComparison } from "@/components/CaseDraftComparison";
import { CASE_ANNOTATION_LIMIT, type CaseAnnotation } from "@/lib/cases/annotations";
import { caseGraphViewsEqual, type CaseGraphView } from "@/lib/cases/graph-view";
import { CaseVersionChanges } from "@/components/CaseVersionChanges";
import { CaseEvidence } from "@/components/CaseEvidence";
import { CaseDeepChecks } from "@/components/CaseDeepChecks";
import { CaseRiskProfile } from "@/components/CaseRiskProfile";
import { TransferDecisionForm, type TransferDecisionInput } from "./TransferDecisionForm";
import { GraphDeskCanvas, type GraphCanvasProps, type GraphDeskInput, type GraphDeskMarks } from "@/components/RelationGraph";
import {
    GRAPH_ADDRESS_INPUT_LIMIT, captureCaseDraft, caseDraftStorageKey, openBrowserCaseDraft, restoreCaseDraft, sameCaseCheckpoint,
    caseEditRequest, submittedCaseEdit, followingCaseDraft, type SubmittedCaseEdit, type BrowserCaseDraft, type DraftStorageStatus,
} from "@/lib/cases/browser-draft";
import { needsSnapshotBalances, withSavedBalances, type SnapshotBalanceSource, buildCaseGraph, CASE_LIMITS, type CaseAddress, type CaseDocument, type CaseNodeView, type CasePosition, type CaseSnapshot, type CaseView } from "@/lib/cases/model";
import { reportSourceQuery, type CaseReportSource } from "@/lib/cases/report-source";
import { canvasMatchIndex, type CanvasMatch } from "@/lib/cases/canvas-search";
import { arrangeCounterparties, buildCaseCanvas, caseAddressConnections, caseBranchAction, savedBitcoinPeers, type SnapshotPeer } from "@/lib/cases/graph-layout";
import { caseGraphHistory, emptyGraphHistory, hasCaseDraftEdits } from "@/lib/cases/graph-history";
import { mergeCaseDraft, type CaseMergeChoices } from "@/lib/cases/merge-draft";
import { copyCaseGraph, graphCopyPath, type GraphImportSource, GRAPH_IMPORT_BYTES, parseGraphImport } from "@/lib/cases/graph-import";
import { graphListPath, readGraphSearch, withGraphReturn, type GraphLibrarySearch, graphLibraryFocusQuery, type GraphLibraryFocus } from "@/lib/cases/graph-library";
import { graphRouteKey, type GraphDraftDocument } from "@/lib/cases/graph-route-input";
import { matchesGraphRoute } from "@/lib/cases/graph-route";
import type { GraphRouteSelection } from "@/lib/risk/graph-indirect";
import type { CasePathInput } from "@/lib/cases/paths";
import { buildCaseReportGraph, shortAddr, type GraphNode, type ReportGraph } from "@/lib/risk/graph";
import type { RiskReport } from "@/lib/risk/types";
import { validateAddress } from "@/lib/chains/address";
import { dossierFilename, DOSSIER_FORMATS, type DossierFormat } from "@/lib/cases/dossier";
import { defaultGraphReport, GRAPH_REPORT_FORMAT, graphReportFilename, graphReportNodes } from "@/core/cases/graph-report";
import { assistantPath, caseVersionPath } from "@/lib/cases/assistant-location";
import { caseFocusHash, caseSectionFromHash, caseSections, type CaseSection } from "@/lib/cases/evidence";
import type { CaseConclusionInput } from "@/lib/cases/conclusion";
import { fmtDateTime, href, plural, type Lang } from "@/lib/i18n";
import { useBrowserSession } from "@/lib/storage/use-session";
import { downloadBlob } from "@/lib/browser/download";
import { chainLabel } from "@/lib/chains/chain";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { MoreMenu } from "@/components/ui/MoreMenu";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink, buttonClass } from "@/components/ui/Button";
import { Disclosure } from "@/components/ui/Disclosure";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { PageHeader } from "@/components/ui/PageHeader";
import { Tabs } from "@/components/ui/Tabs";
import { BRAND } from "@/lib/site/config";
import { casePath, confirmedSaveText, lifecycleHistory, savedGraphPath, statusText } from "@/lib/cases/workspace-text";
import { CaseHeaderBadges, CaseLifecycleDialog, type LifecycleDialog, type LifecycleRequest } from "@/components/CaseLifecycle";
import { CaseHistory } from "@/programs/relay/audit/AuditJournal";
import { CaseList, type SignedProps } from "@/components/CaseList";

const emptyDraft: CaseDocument = { title: "", notes: "", addresses: [], snapshots: [], positions: {} };
type Props = { initialWallet?: CaseAddress; librarySearch?: GraphLibrarySearch; newGraph?: boolean; importGraph?: boolean; copyFrom?: GraphImportSource; url: string; publicKey: string; lang: Lang; id?: string; source?: CaseReportSource; initialVersion?: number; threadId?: string; graphLibrary?: boolean; showInitialPath?: boolean; focus?: GraphLibraryFocus };
export function CasesWorkspace({ initialWallet, url, publicKey, lang, id, source, initialVersion, threadId, graphLibrary, librarySearch, showInitialPath, newGraph, importGraph, copyFrom, focus }: Props) {
  const session = useBrowserSession(url, publicKey);
  const ru = lang === "ru";

  const header = id || newGraph ? <PageHeader title={id ? (ru ? "Кейс" : "Case") : importGraph ? (ru ? "Импорт графа" : "Import graph") : (ru ? "Новое расследование" : "New investigation")} /> : null;
  if (session === undefined) return <>{header}<p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p></>;
  if (!session) {
    const fragment = caseFocusHash(window.location.hash);
    const next = id && initialVersion ? withGraphReturn(`${href(caseVersionPath(id, initialVersion, threadId), lang)}${showInitialPath ? "&trace=1" : ""}${focus ? `&${graphLibraryFocusQuery(focus)}` : ""}${fragment || (showInitialPath ? "#deep-check" : "#case-graph")}`, librarySearch)
      : id ? withGraphReturn(casePath(lang, id) + (showInitialPath ? "?trace=1" : "") + fragment, librarySearch)
      : graphLibrary ? href(graphListPath(librarySearch ?? readGraphSearch({}), source && reportSourceQuery(source)), lang)
      : newGraph ? withGraphReturn(href(copyFrom ? graphCopyPath(copyFrom) : "/graphs/new" + (importGraph ? "?import=1" : source ? "?" + reportSourceQuery(source) : initialWallet ? "?address=" + initialWallet.address : ""), lang), librarySearch)
      : source && !id ? href(`/cases?${reportSourceQuery(source)}`, lang) : undefined;
    const what = id ? (ru ? "Кейс" : "The case") : graphLibrary || newGraph ? (ru ? "Расследования" : "Investigations") : (ru ? "Кейсы" : "Cases");
    return <>{header}<SignInPrompt lang={lang} what={what} next={(next ?? href("/cases", lang)).replace(/^\/(?:ru|en)(?=\/|$)/, "") || "/"} /></>;
  }

  if (newGraph) return <CaseEditor initialWallet={initialWallet} key={`${session.user.id}:new-graph:${copyFrom ? graphCopyPath(copyFrom) : importGraph ? "import" : source ? reportSourceQuery(source) : initialWallet?.address ?? ""}`}
    token={session.access_token} ownerId={session.user.id} lang={lang} source={source} importGraph={importGraph} copyFrom={copyFrom} librarySearch={librarySearch} />;
  return id
    ? <CaseEditor key={`${session.user.id}:${id}:${initialVersion ?? "current"}:${focus?.kind ?? ""}:${focus?.value ?? ""}`} id={id}
      token={session.access_token} ownerId={session.user.id} lang={lang} source={source} initialVersion={initialVersion} threadId={threadId} librarySearch={librarySearch} showInitialPath={showInitialPath} focus={focus} />
    : <CaseList key={`${session.user.id}:${source ? reportSourceQuery(source) : ""}:${librarySearch ? graphListPath(librarySearch) : ""}`} token={session.access_token} lang={lang} source={source} initialSearch={librarySearch} graphLibrary={graphLibrary} />;
}

/** The canvas of the case screen: with the investigation desk when the workspace frame provides it. */
function CaseCanvas(props: GraphCanvasProps) {
  return use(GraphDeskCanvas)(props);
}

function snapshotFromInput(input: string): string {
  const value = input.trim();
  return value.match(/\/report\/([a-f0-9-]{36})(?:[/?#]|$)/)?.[1] ?? value;
}

function subscribeToCaseHash(notify: () => void) {
  window.addEventListener("hashchange", notify);
  return () => window.removeEventListener("hashchange", notify);
}

function CaseEditor({ initialWallet, token, ownerId, lang, source, id, initialVersion, threadId, librarySearch, showInitialPath, importGraph, copyFrom, focus }: SignedProps & {
  initialWallet?: CaseAddress; ownerId: string; id?: string; librarySearch?: GraphLibrarySearch; initialVersion?: number; threadId?: string; showInitialPath?: boolean; importGraph?: boolean; copyFrom?: GraphImportSource; focus?: GraphLibraryFocus;
}) {
  const ru = lang === "ru";
  const router = useRouter();
  const endpoint = id ? `/api/cases/${id}` : "/api/cases";
  const creationId = useRef<string | null>(null);
  const graphRequestRunning = useRef(false);
  const [findingLinks, setFindingLinks] = useState(false);
  const groupRequest = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => groupRequest.current?.abort(), []);
  const draftRouteList = useRef<HTMLDetailsElement>(null);
  const graphSection = useRef<HTMLElement>(null);
  const hash = useSyncExternalStore(subscribeToCaseHash, () => window.location.hash, () => "");
  // Граф › Расследование is the desk (a new graph, or a case opened from «Расследования»); Relay › Кейс is the case without its canvas.
  const desk = !id || Boolean(librarySearch);
  const target = desk ? "graph" : caseSectionFromHash(caseFocusHash(hash), showInitialPath);
  const section = target === "assistant" ? "overview" : target;
  const [importPreview, setImportPreview] = useState<{ name: string; source?: GraphImportSource; document: CaseDocument }>();
  const [naming, setNaming] = useState(false);
  const [current, setCurrent] = useState<CaseView>();
  const [requestedPreview, setPreview] = useState<CaseView>();
  const locked = Boolean(current?.item.closed || current?.item.archived);
  const preview = requestedPreview ?? (locked ? current : undefined);
  const [lifecycleError, setLifecycleError] = useState("");
  const [lifecycleDialog, setLifecycleDialog] = useState<LifecycleDialog>();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [searchPreview, setSearchPreview] = useState<{ scope: string; focus: GraphLibraryFocus }>();
  const [peerPreview, setPeerPreview] = useState<{ scope: string; choice: SnapshotPeer }>();
  const [pathSelection, setPathSelection] = useState<{ scope: string; id?: string }>();
  const [graphHistory, updateGraphHistory] = useReducer(caseGraphHistory, emptyGraphHistory);
  const working = graphHistory.draft;
  const draft = working?.document;
  const addresses = working?.addressText ?? "";
  const [newAddress, setNewAddress] = useState("");
  const attemptedAddresses = useRef(new Set<string>());
  const retryOnReconnect = useRef(new Set<string>());
  const connectionGeneration = useRef(0);
  const [checkRetryAt, setCheckRetryAt] = useState<number>();
  // A queued effect can run before React renders the response to the previous request.
  const graphBlockedUntil = useRef(0);
  const [retryStopped, setRetryStopped] = useState(false);
  const offlineGraphMessage = ru ? "Нет сети. Загрузка переводов продолжится при подключении."
    : "Offline. Transfers will load when the connection returns.";
  const [addressMessage, setAddressMessage] = useState("");
  const [checkingAddress, setCheckingAddress] = useState<string>();
  const [snapshot, setSnapshot] = useState(id && source?.kind === "check" ? source.id : "");
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<{ scope: string; manifest: string; archive: string }>();
  const [exporting, setExporting] = useState<DossierFormat | typeof GRAPH_REPORT_FORMAT>();
  // The report assembly (wave G2) is open while the address says `?report=graph`; any other value counts as absent (CA-2).
  const searchParams = useSearchParams();
  const reportOpen = Boolean(id) && desk && searchParams.get("report") === "graph";
  const [reportStatus, setReportStatus] = useState("");
  const [message, setMessage] = useState("");
  const [conflict, setConflict] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [downloadableAfterFailure, setDownloadableAfterFailure] = useState(false);
  const [loadRevision, setLoadRevision] = useState(0);
  const [restored, setRestored] = useState(false);
  const [olderDraft, setOlderDraft] = useState<BrowserCaseDraft>();
  const [comparison, setComparison] = useState<{ base: CaseView; local: GraphDraftDocument; latest: CaseView }>();
  const [mergeChoices, setMergeChoices] = useState<CaseMergeChoices>({});
  const [mergeAddressText, setMergeAddressText] = useState<string>();
  const [mergeAttachmentText, setMergeAttachmentText] = useState<string>();
  const [createdElsewhere, setCreatedElsewhere] = useState<string>();
  const [draftStatus, setDraftStatus] = useState<{ status: DraftStorageStatus; at: string }>();
  const submittedEdit = useRef<SubmittedCaseEdit | undefined>(undefined);
  const [needsRetry, setNeedsRetry] = useState(false);
  const draftStore = useRef<ReturnType<typeof openBrowserCaseDraft>>(null);
  const pendingDraft = useRef<BrowserCaseDraft | undefined>(undefined);
  const latestStored = useRef<BrowserCaseDraft | undefined>(undefined);
  const sourceQuery = source ? reportSourceQuery(source) : "";
  const draftKey = caseDraftStorageKey(ownerId, id ?? (copyFrom ? graphCopyPath(copyFrom) : importGraph ? "new:import" : initialWallet ? `new:wallet:${initialWallet.address}` : `new:${sourceQuery}`));
  const accept = useCallback((view: CaseView) => {
    setCurrent(view);
    updateGraphHistory({ type: "reset", document: view.document });
    setPreview(undefined);
    setConflict(false);
    setComparison(undefined);
  }, []);

  const confirmEdit = useCallback((checkpoint: BrowserCaseDraft, submitted: CaseView, latest: CaseView) => {
    const next = checkpoint.submitted && followingCaseDraft(checkpoint, checkpoint.submitted, submitted.document, submitted.version);
    submittedEdit.current = undefined;
    setNeedsRetry(false);
    pendingDraft.current = next;
    latestStored.current = next;
    accept(latest);
    setNewAddress(next?.fields.nextAddress ?? "");
    setSnapshot(next?.fields.snapshotInput ?? "");
    if (!next) {
      draftStore.current?.clear();
      setDraftStatus(undefined);
      setMessage(confirmedSaveText(submitted.version, latest.version, ru));
      return;
    }
    const status = draftStore.current?.write(next);
    if (status) setDraftStatus({ status, at: next.savedAt });
    if (latest.version > submitted.version) {
      setOlderDraft(next);
      setConflict(true);
    } else {
      updateGraphHistory({ type: "reset", document: restoreCaseDraft(submitted.document, next), addressText: next.fields.addressText });
    }
    setMessage(ru ? `Версия ${submitted.version} подтверждена. Последующие правки сохранены в черновике.`
      : `Version ${submitted.version} confirmed. Your later edits are in the draft.`);
  }, [accept, ru]);

  useEffect(() => {
    if (loaded) return;
    const controller = new AbortController();
    const storage = (key: "localStorage" | "sessionStorage") => {
      try { return window[key]; } catch { return undefined; }
    };
    const store = openBrowserCaseDraft(draftKey, { tab: storage("sessionStorage"), browser: storage("localStorage") });
    draftStore.current = store;
    latestStored.current = store.data;
    const savedDraft = store.data;
    function restore(base: CaseDocument) {
      if (!savedDraft) return;
      updateGraphHistory({ type: "reset", document: restoreCaseDraft(base, savedDraft), addressText: savedDraft.fields.addressText });
      setNewAddress(savedDraft.fields.nextAddress);
      setSnapshot(savedDraft.fields.snapshotInput);
      setNaming(savedDraft.fields.naming);
      creationId.current = savedDraft.creationId ?? null;
      submittedEdit.current = savedDraft.submitted;
      setNeedsRetry(Boolean(savedDraft.submitted));
      setRestored(true);
      if (store.status) setDraftStatus({ status: store.status, at: savedDraft.savedAt });
    }
    async function open() {
      if (id) {
        const view = await ownerJson<CaseView>(endpoint, token, { signal: controller.signal });
        const selected = initialVersion
          ? initialVersion === view.version ? view
            : await ownerJson<CaseView>(`${endpoint}?version=${initialVersion}`, token, { signal: controller.signal })
          : undefined;
        if (controller.signal.aborted) return;
        accept(view);
        if (selected) setPreview(selected);
        if (savedDraft?.baseVersion === view.version) restore(view.document);
        else if (savedDraft) {
          const target = savedDraft.baseVersion + 1;
          const attempt = savedDraft.submitted?.attemptId ?? savedDraft.attemptId;
          const submitted = attempt && view.version >= target
            ? view.version === target ? view : await ownerJson<CaseView>(`${endpoint}?version=${target}`, token, { signal: controller.signal })
            : undefined;
          if (controller.signal.aborted) return;
          const receipt = submitted?.document.editReceipt;
          if (submitted && receipt && receipt.version === target && receipt.attemptId === attempt) {
            confirmEdit(savedDraft, submitted, view);
            if (selected) setPreview(selected);
          } else { setOlderDraft(savedDraft); setConflict(true); }
        }
      } else if (savedDraft || copyFrom) {
        const origin = copyFrom ?? savedDraft?.editable.importedFrom;
        const original = origin ? await ownerJson<CaseView>(`/api/cases/${origin.caseId}?version=${origin.version}`, token, { signal: controller.signal }) : undefined;
        if (controller.signal.aborted) return;
        const base = original && origin ? copyCaseGraph(original.document, origin) : emptyDraft;
        if (savedDraft) restore(base);
        else updateGraphHistory({ type: "reset", document: { ...base,
          title: (ru ? "Копия · " : "Copy · ").concat(base.title).slice(0, CASE_LIMITS.title) } });
      } else if (sourceQuery) {
        const { snapshot } = await ownerJson<{ snapshot: CaseSnapshot }>(`/api/cases/report?${sourceQuery}`, token, { signal: controller.signal });
        if (controller.signal.aborted) return;
        updateGraphHistory({ type: "reset", document: { ...emptyDraft, addresses: [{ address: snapshot.address, chain: snapshot.chain }], snapshots: [snapshot] } });
      } else {
        await Promise.resolve();
        if (controller.signal.aborted) return;
        updateGraphHistory({ type: "reset", document: initialWallet ? { ...emptyDraft, addresses: [initialWallet] } : emptyDraft });
      }
      setLoaded(true);
      setLoadFailed(false);
    }
    void open().catch(error => {
      if (!controller.signal.aborted) {
        setLoadFailed(true);
        setDownloadableAfterFailure(Boolean(savedDraft));
        setMessage(statusText(error, ru));
      }
    });
    return () => controller.abort();
  }, [loaded, loadRevision, id, endpoint, token, accept, confirmEdit, ru, initialVersion, sourceQuery, draftKey, copyFrom, initialWallet]);

  useEffect(() => {
    if (!loaded) return;
    if (!caseFocusHash(hash)) return;
    if (hash === "#case-graph") graphSection.current?.focus({ preventScroll: true });
    const target = window.document.getElementById(hash.slice(1));
    if (target instanceof HTMLDetailsElement) target.open = true;
    target?.scrollIntoView({ block: "start" });
  }, [loaded, hash]);

  // Links to the old «Граф» and «Помощник» tabs of the case: the desk and the assistant page took them over.
  useEffect(() => {
    if (!id || desk) return;
    if (target === "graph") router.replace(withGraphReturn(window.location.pathname + window.location.search + window.location.hash, readGraphSearch({})), { scroll: false });
    else if (target === "assistant" && current) router.replace(href(assistantPath({ id, version: current.version }, current.item.archived), lang));
  }, [id, desk, target, current, router, lang]);

  const dirty = Boolean(current && working && (hasCaseDraftEdits(working, current.document) || snapshot.trim()));
  const draftFields = useMemo(() => ({ addressText: addresses, nextAddress: newAddress, snapshotInput: snapshot, naming }), [addresses, newAddress, snapshot, naming]);
  const meaningfulDraft = Boolean(draft && (dirty || needsRetry || newAddress.trim() || (!id && (draft.addresses.length || draft.annotations?.length || draft.title.trim() || draft.notes.trim() || naming))));

  const flushDraft = useCallback((showStatus: boolean) => {
    const pending = pendingDraft.current;
    if (!pending || !draftStore.current) return;
    const status = draftStore.current.write(pending);
    if (status !== "unavailable") {
      pendingDraft.current = undefined;
      latestStored.current = pending;
    }
    if (showStatus) setDraftStatus({ status, at: pending.savedAt });
  }, []);

  useEffect(() => {
    if (!loaded || !draft || olderDraft) return;
    if (!meaningfulDraft) {
      pendingDraft.current = undefined;
      latestStored.current = undefined;
      draftStore.current?.clear();
      return;
    }
    const checkpoint = captureCaseDraft(draft, current?.document, current?.version ?? 0, draftFields, creationId.current ?? undefined);
    checkpoint.submitted = submittedEdit.current;
    const previousCheckpoint = latestStored.current;
    if (previousCheckpoint && sameCaseCheckpoint(previousCheckpoint, checkpoint)) {
      pendingDraft.current = undefined;
      return;
    }
    pendingDraft.current = checkpoint;
    const timer = window.setTimeout(() => flushDraft(true), 250);
    return () => window.clearTimeout(timer);
  }, [loaded, draft, meaningfulDraft, olderDraft, current, draftFields, flushDraft]);

  useEffect(() => {
    const flush = () => flushDraft(false);
    const flushWhenHidden = () => { if (window.document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush);
    window.document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.document.removeEventListener("visibilitychange", flushWhenHidden);
      flush();
    };
  }, [flushDraft]);

  function forgetDraft() {
    submittedEdit.current = undefined;
    setNeedsRetry(false);
    pendingDraft.current = undefined;
    latestStored.current = undefined;
    draftStore.current?.clear();
    setRestored(false);
    setOlderDraft(undefined);
    setDraftStatus(undefined);
    setMergeAddressText(undefined);
    setMergeAttachmentText(undefined);
  }

  function exportDraft() {
    const copy = pendingDraft.current ?? latestStored.current;
    if (!copy) return;
    downloadBlob(new Blob([JSON.stringify(copy, null, 2)], { type: "application/json" }), `nexus-graph-draft${id ? `-${id}` : ""}.json`);
  }

  const document = preview?.document ?? draft;
  // «Все узлы, кроме скрытых» in the report assembly counts as the PDF does: nodes of the version's graph that are not hidden.
  const reportVisible = useMemo(() => reportOpen && document
    ? graphReportNodes(buildCaseGraph(document), document.nodeViews, { nodes: "visible" }).total : 0, [reportOpen, document]);
  const graphAddresses = document?.addresses;
  const versionForBalances = preview?.version ?? current?.version;
  const balanceScope = id && versionForBalances ? `${id}/${versionForBalances}` : undefined;
  const [balanceSource, setBalanceSource] = useState<{ scope: string; sources: SnapshotBalanceSource[]; partial: boolean }>();
  const [balanceAttempt, setBalanceAttempt] = useState(0);
  const needsBalances = Boolean(document?.snapshots.some(needsSnapshotBalances));
  useEffect(() => {
    if (!balanceScope || !needsBalances || !token || !id || !versionForBalances) return;
    const controller = new AbortController();
    void ownerJson<{ balances: SnapshotBalanceSource[]; partial: boolean }>(`/api/cases/${id}?version=${versionForBalances}&include=balances`,
      token, { signal: controller.signal }).then(({ balances, partial }) => {
      if (!controller.signal.aborted) setBalanceSource({ scope: balanceScope, sources: balances, partial });
    }).catch(() => {
      if (!controller.signal.aborted) setBalanceSource(previous => ({
        scope: balanceScope, sources: previous?.scope === balanceScope ? previous.sources : [], partial: true,
      }));
    });
    return () => controller.abort();
  }, [id, versionForBalances, balanceScope, needsBalances, token, balanceAttempt]);
  const graphSnapshots = useMemo(() => balanceSource && balanceSource.scope === balanceScope && balanceSource.sources.length
    ? document?.snapshots.map(s => withSavedBalances(s, balanceSource.sources)) : document?.snapshots,
    [document?.snapshots, balanceSource, balanceScope]);
  const graphPositions = document?.positions;
  const graphChecks = document?.deepChecks;
  const graphPaths = document?.paths;
  const pathScope = preview ? `version:${preview.version}` : `editing:${current?.version ?? 0}`;
  const highlightedPathId = pathSelection?.scope === pathScope ? pathSelection.id
    : preview?.version === initialVersion && focus ? undefined : document?.graphView?.pathId;
  const selectPath = (id?: string) => setPathSelection({ scope: pathScope, id });
  const highlightedPath = graphPaths?.find(path => path.id === highlightedPathId);
  const versionFocus = preview && preview.version === initialVersion ? focus : undefined;
  const peerScope = JSON.stringify([id, pathScope, graphSnapshots?.map(s => s.id)]);
  const selectedPeer = peerPreview?.scope === peerScope ? peerPreview.choice : undefined;
  const canvasDocument = useMemo(() => graphAddresses && graphSnapshots && graphPositions
    ? { addresses: graphAddresses, snapshots: graphSnapshots, positions: graphPositions, deepChecks: graphChecks, paths: graphPaths }
    : undefined, [graphAddresses, graphSnapshots, graphPositions, graphChecks, graphPaths]);
  const localFocus = searchPreview?.scope === peerScope ? searchPreview.focus : undefined;
  const canvasFocus = localFocus ?? versionFocus;
  const graph = useMemo(() => canvasDocument && buildCaseCanvas(canvasDocument, canvasFocus, selectedPeer),
    [canvasDocument, canvasFocus, selectedPeer]);
  const snapshotSearch = useMemo(() => {
    if (!canvasDocument || !canvasDocument.snapshots.some(s => s.chain === "bitcoin" && s.graph.additionalBitcoinTransfers?.length
      && canvasDocument.addresses.some(wallet => wallet.address === s.address))) return;
    return {
      read: () => buildCaseCanvas(canvasDocument, "allSavedTransfers"),
      reveal: (match: CanvasMatch) => {
        const focus: GraphLibraryFocus = match.txId ? { kind: "transaction", value: match.txId }
          : { kind: "address", value: match.id.slice(2) };
        const resolved = canvasMatchIndex(buildCaseCanvas(canvasDocument, focus, selectedPeer))(match);
        if (resolved) setSearchPreview({ scope: peerScope, focus });
        return resolved;
      },
    };
  }, [canvasDocument, selectedPeer, peerScope]);

  const directLinks = useMemo(() => graph && graphAddresses && graphSnapshots
    ? caseAddressConnections({ addresses: graphAddresses, snapshots: graphSnapshots, deepChecks: graphChecks }, graph) : undefined,
  [graph, graphAddresses, graphSnapshots, graphChecks]);

  async function previewGraphFile(file: File) {
    if (!importGraph || !draft || meaningfulDraft || busy || checkingAddress) return;
    setBusy(true);
    setImportPreview(undefined);
    setMessage("");
    try {
      if (file.size > GRAPH_IMPORT_BYTES) throw new Error("import_size");
      const parsed = await parseGraphImport(await file.text());
      const origin = parsed.source;
      const imported = origin
        ? await ownerJson<CaseView>(`/api/cases/${origin.caseId}?version=${origin.version}`, token)
          .then(view => copyCaseGraph(view.document, origin))
          .catch(error => {
            if (error instanceof Error && error.message === "not_found") return parsed.document;
            throw error;
          })
        : parsed.document;
      setImportPreview({ name: file.name, source: origin, document: imported });
    } catch (error) {
      setMessage(statusText(error, ru));
    } finally {
      setBusy(false);
    }
  }

  function addGraphAddresses(wallets: CaseAddress[], source?: CaseSnapshot) {
    updateGraphHistory({ type: "edit", apply: before => {
      const { document, addressText } = before;
      const entries = new Set(addressText.split(/[\s,;]+/).filter(Boolean));
      const placed = new Set(document.addresses.map(entry => entry.address));
      const additions = wallets.filter(wallet => !placed.has(wallet.address));
      const missingText = wallets.filter(wallet => !entries.has(wallet.address));
      let nodeViews = document.nodeViews;
      for (const wallet of wallets) {
        const id = `a:${wallet.address}`;
        const view = nodeViews?.[id];
        if (view?.hidden) nodeViews = { ...nodeViews, [id]: { ...view, hidden: false } };
      }
      return { addressText: missingText.length ? [...entries, ...missingText.map(wallet => wallet.address)].join("\n") : addressText,
        document: { ...document, addresses: additions.length ? [...document.addresses, ...additions] : document.addresses,
          snapshots: source ? [...document.snapshots.filter(item => item.address !== source.address), source] : document.snapshots,
          nodeViews,
        } };
    } });
  }

  async function fetchGraphReport(wallet: CaseAddress, signal?: AbortSignal, allowSaved = true) {
    const generation = connectionGeneration.current;
    if (Date.now() < graphBlockedUntil.current) throw new Error("graph_wait");
    if (!navigator.onLine) {
      retryOnReconnect.current.add(wallet.address);
      throw new Error("graph_network");
    }
    retryOnReconnect.current.delete(wallet.address);
    let result: { id: string; report: RiskReport; fromSaved?: boolean };
    try {
      const loaded = await loadGraphHistory(wallet, () => ownerFetch("/api/check", token, { method: "POST", json: { address: wallet.address, lang }, signal }), () => setAddressMessage(ru ? "Источник временно недоступен. Повторяем загрузку переводов…" : "Source temporarily unavailable. Retrying transfer history…"), signal, allowSaved ? () => ownerFetch("/api/cases/report?" + new URLSearchParams({ historyAddress: wallet.address }), token, { signal }) : undefined);
      if (!loaded.ok && loaded.response.status === 429) {
        const now = Date.now();
        const delay = retryAfterDelay(loaded.response.headers.get("Retry-After"), now);
        if (delay === undefined) throw new Error("rate_limit");
        graphBlockedUntil.current = now + delay;
        setCheckRetryAt(graphBlockedUntil.current);
        setRetryStopped(false);
        throw new Error("graph_wait");
      }
      if (!loaded.ok) throw new Error("graph_source");
      result = loaded.snapshot;
    } catch (error) {
      if (error instanceof TypeError && !signal?.aborted) {
        if (generation === connectionGeneration.current) retryOnReconnect.current.add(wallet.address);
        else attemptedAddresses.current.delete(wallet.address);
        throw new Error("graph_network");
      }
      throw error;
    }
    return result;
  }

  async function connectPlacedAddresses(pending = directLinks?.missing) {
    if (!draft || !pending?.length || !directLinks?.capacity || busy || preview || conflict || graphRequestRunning.current) return;
    const controller = new AbortController();
    graphRequestRunning.current = true;
    groupRequest.current = controller;
    setFindingLinks(true);
    setAddressMessage("");
    let loaded = 0;
    const savedDates: string[] = [];
    const failed: string[] = [];
    let limited = false;
    try {
      for (const [index, wallet] of pending.entries()) {
        if (controller.signal.aborted || !navigator.onLine || loaded >= directLinks.capacity) break;
        attemptedAddresses.current.add(wallet.address);
        setCheckingAddress(wallet.address);
        try {
          const { report, id: snapshotId, fromSaved } = await fetchGraphReport(wallet, controller.signal);
          if (controller.signal.aborted) break;
          const snapshot = { id: snapshotId, ...wallet, checkedAt: report.generatedAt, graph: buildCaseReportGraph(report) };
          updateGraphHistory({ type: "edit", apply: before => {
            const current = before.document;
            if (!current.addresses.some(entry => entry.address === wallet.address) || caseBranchAction(current, wallet.address) !== "load") return before;
            return { ...before, document: { ...current, snapshots: [...current.snapshots, snapshot] } };
          } });
          if (fromSaved) savedDates.push(shortAddr(wallet.address) + " · " + fmtDateTime(report.generatedAt, lang) + " UTC");
          loaded++;
        } catch (error) {
          if (controller.signal.aborted) break;
          if (error instanceof Error && error.message === "graph_wait") {
            for (const waiting of pending.slice(index)) attemptedAddresses.current.delete(waiting.address);
            break;
          }
          if (error instanceof Error && error.message === "rate_limit") { limited = true; break; }
          failed.push(shortAddr(wallet.address));
        }
      }
      if (limited || controller.signal.aborted) {
        for (const wallet of pending) {
          attemptedAddresses.current.add(wallet.address);
          retryOnReconnect.current.delete(wallet.address);
        }
      }
      const messages = [ru ? `Загружено проверок: ${loaded}.` : `Checks loaded: ${loaded}.`];
      if (controller.signal.aborted) messages.push(ru ? "Поиск остановлен." : "Search stopped.");
      if (failed.length) messages.push((ru ? "Не удалось загрузить: " : "Could not load: ") + failed.join(", ") + ".");
      if (savedDates.length) messages.push((ru ? "Из сохранённых отчётов: " : "From saved reports: ") + savedDates.join(", "));
      if (limited) messages.push(statusText(new Error("rate_limit"), ru));
      if (!navigator.onLine && !controller.signal.aborted && !limited) messages.push(offlineGraphMessage);
      setAddressMessage(messages.join(" "));
    } finally {
      groupRequest.current = undefined;
      setFindingLinks(false);
      graphRequestRunning.current = false;
      setCheckingAddress(undefined);
    }
  }

  const connectMissing = useEffectEvent(() => {
    if (!draft || !loaded || section !== "graph" || preview || busy || conflict || createdElsewhere
      || initialVersion || draft.travelRuleDemo || Date.now() < graphBlockedUntil.current || graphRequestRunning.current) return;
    const pending = draft.addresses.filter(wallet => !attemptedAddresses.current.has(wallet.address)
      && caseBranchAction(draft, wallet.address) === "load");
    if (!pending.length || !directLinks?.capacity) return;
    if (!navigator.onLine) { setAddressMessage(offlineGraphMessage); return; }
    void connectPlacedAddresses(pending);
  });

  useEffect(() => {
    function reconnect() {
      connectionGeneration.current++;
      for (const address of retryOnReconnect.current) attemptedAddresses.current.delete(address);
      retryOnReconnect.current.clear();
      connectMissing();
    }
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(connectMissing, 0);
    return () => clearTimeout(timer);
  }, [graphAddresses, graphSnapshots, graphChecks, loaded, section, busy, preview, conflict, checkingAddress, createdElsewhere, checkRetryAt]);

  useEffect(() => {
    if (!checkRetryAt) return;
    const timer = window.setTimeout(() => setCheckRetryAt(current => current === checkRetryAt ? undefined : current),
      Math.max(0, checkRetryAt - Date.now()));
    return () => clearTimeout(timer);
  }, [checkRetryAt]);

  function stopWaitingSearch() {
    for (const wallet of draft?.addresses ?? []) {
      attemptedAddresses.current.add(wallet.address);
      retryOnReconnect.current.delete(wallet.address);
    }
    setRetryStopped(true);
    setAddressMessage(ru ? "Поиск остановлен." : "Search stopped.");
  }

  async function buildAtAddress(input: string, mode: "add" | "paste" | "expand" | "refresh") {
    if (!draft || !input.trim() || busy || graphRequestRunning.current || preview || conflict) return;
    graphRequestRunning.current = true;
    const fromNode = mode === "expand";
    const adding = mode === "add" || mode === "paste";
    setAddressMessage("");
    try {
      const tokens = adding ? input.trim().split(/[\s,;]+/).filter(Boolean) : [input];
      if (tokens.length > 1) {
        if (input.length > GRAPH_ADDRESS_INPUT_LIMIT) {
          setAddressMessage(ru ? "Список слишком длинный. В графе помещается до 40 адресов." : "This list is too long. A graph holds up to 40 addresses.");
          return;
        }
        const wallets = new Map<string, CaseAddress>();
        for (const [index, token] of tokens.entries()) {
          const valid = token.length <= 100 && await validateAddress(token);
          if (!valid || !valid.ok) {
            setAddressMessage(ru ? `Проверьте адрес № ${index + 1}. Список не добавлен.` : `Check address #${index + 1}. The list was not added.`);
            return;
          }
          wallets.set(valid.address, { address: valid.address, chain: valid.chain });
        }
        const combined = new Set([...addresses.split(/[\s,;]+/).filter(Boolean), ...draft.addresses.map(entry => entry.address), ...wallets.keys()]);
        if (combined.size > CASE_LIMITS.addresses) {
          setAddressMessage(ru ? "В графе помещается до 40 адресов. Сократите список." : "A graph holds up to 40 addresses. Shorten the list.");
          return;
        }
        const placedAfter = new Set([...draft.addresses.map(entry => entry.address), ...wallets.keys()]);
        if (draft.snapshots.filter(snapshot => placedAfter.has(snapshot.address)).length > CASE_LIMITS.snapshots) {
          setAddressMessage(statusText(new Error("case_limit"), ru));
          return;
        }
        const batch = [...wallets.values()];
        if (checkRetryAt) setRetryStopped(false);
        const alreadyPlaced = batch.every(wallet => draft.addresses.some(entry => entry.address === wallet.address));
        addGraphAddresses(batch);
        if (mode === "add") setNewAddress(current => current === input ? "" : current);
        setAddressMessage(ru ? `Адресов в списке: ${wallets.size}.` : `Addresses in the list: ${wallets.size}.`);
        if (alreadyPlaced && !checkRetryAt) {
          const pending = batch.filter(wallet => caseBranchAction(draft, wallet.address) === "load");
          if (pending.length) {
            graphRequestRunning.current = false;
            await connectPlacedAddresses(pending);
          }
        } else {
          for (const wallet of batch) attemptedAddresses.current.delete(wallet.address);
        }
        return wallets.keys().next().value;
      }
      const address = tokens.length === 1 && tokens[0].length <= 100 ? await validateAddress(tokens[0]) : { ok: false } as const;
      if (!address.ok) {
        setAddressMessage(ru ? "Проверьте адрес TRON или BTC." : "Check the TRON or BTC address.");
        return;
      }
      const wallet = { address: address.address, chain: address.chain };
      const entries = new Set(addresses.split(/[\s,;]+/).filter(Boolean));
      if ((!entries.has(wallet.address) && entries.size >= CASE_LIMITS.addresses)
        || (!draft.addresses.some(entry => entry.address === wallet.address) && draft.addresses.length >= CASE_LIMITS.addresses)) {
        setAddressMessage(statusText(new Error("case_limit"), ru));
        return;
      }
      const action = mode === "refresh" ? "load" : caseBranchAction(draft, wallet.address);
      const hasSnapshot = draft.snapshots.some(item => item.address === wallet.address);
      const activeSnapshots = draft.snapshots.filter(item => draft.addresses.some(entry => entry.address === item.address));
      if (adding && !draft.addresses.some(entry => entry.address === wallet.address)) {
        const node = `a:${wallet.address}`;
        const onGraph = graph?.edges.some(edge => edge.kind === "transfer" && edge.transactions?.length
          && (edge.source === node || edge.target === node));
        const inSnapshot = draft.snapshots.some(snapshot => snapshot.chain === wallet.chain
          && snapshot.graph.additionalBitcoinTransfers?.some(row => row.peer === wallet.address)
          && draft.addresses.some(entry => entry.address === snapshot.address));
        if (onGraph || inSnapshot) {
          attemptedAddresses.current.delete(wallet.address);
          addGraphAddresses([wallet]);
          if (mode === "add") setNewAddress(current => current === input ? "" : current);
          setAddressMessage(ru ? "Адрес добавлен. Перевод уже есть в материалах графа." : "Address added. The graph already contains transfer evidence.");
          return wallet.address;
        }
      }
      if ((hasSnapshot || action === "load") && activeSnapshots.length >= CASE_LIMITS.snapshots
        && !activeSnapshots.some(item => item.address === wallet.address)) {
        if (adding && !hasSnapshot) addGraphAddresses([wallet]);
        setAddressMessage(statusText(new Error("case_limit"), ru));
        return;
      }
      if (action !== "load") {
        const duplicate = entries.has(wallet.address) && draft.addresses.some(entry => entry.address === wallet.address)
          && !draft.nodeViews?.[`a:${wallet.address}`]?.hidden;
        if (!duplicate) addGraphAddresses([wallet]);
        if (adding && mode !== "paste") setNewAddress(current => current === input ? "" : current);
        setAddressMessage(ru ? "Граф использует сохранённую проверку адреса." : "The graph is using the saved address check.");
        return wallet.address;
      }
      attemptedAddresses.current.add(wallet.address);
      setCheckingAddress(wallet.address);
      try {
        const controller = new AbortController();
        groupRequest.current = controller;
        const { report, id: snapshotId, fromSaved } = await fetchGraphReport(wallet, controller.signal, !hasSnapshot);
        if (mode === "refresh" && report.facts.indexedHistory) {
          const date = fmtDateTime(report.facts.indexedHistory.updatedAt, lang);
          setAddressMessage(ru
            ? `Источник вернул данные из индекса от ${date} UTC. На графе осталась сохранённая проверка.`
            : `The source returned indexed data from ${date} UTC. The graph kept the saved check.`);
          return;
        }
        const snapshot = { id: snapshotId, address: report.address, chain: report.chain, checkedAt: report.generatedAt, graph: buildCaseReportGraph(report) };
        addGraphAddresses([wallet], snapshot);
        if (adding && mode !== "paste") setNewAddress(current => current === input ? "" : current);
        if (fromSaved) {
          setAddressMessage((ru ? `Источник недоступен. Показаны переводы из отчёта от ${fmtDateTime(report.generatedAt, lang)} UTC.` : `Source unavailable. Showing transfers from the report dated ${fmtDateTime(report.generatedAt, lang)} UTC.`));
        } else if (!snapshot.graph.edges.some(edge => edge.kind === "transfer")) {
          setAddressMessage(ru ? "В проверенном окне нет переводов для графа." : "No transfers to plot in the checked window.");
        } else if (mode === "refresh") {
          setAddressMessage(ru ? "Переводы обновлены в черновике графа." : "Transfers updated in the graph draft.");
        } else if (adding) {
          setAddressMessage(ru ? "Связи по переводам добавлены на граф." : "Transfer connections added to the graph.");
        }
        return wallet.address;
      } catch (error) {
        if (adding) {
          addGraphAddresses([wallet]);
          if (error instanceof Error && error.message === "graph_wait") {
            attemptedAddresses.current.delete(wallet.address);
            setRetryStopped(false);
            if (mode === "add") setNewAddress(current => current === input ? "" : current);
            return wallet.address;
          }
          if (error instanceof Error && error.message === "graph_network") {
            if (mode === "add") setNewAddress(current => current === input ? "" : current);
            setAddressMessage(navigator.onLine
              ? (ru ? "Адрес на графе. При восстановлении соединения загрузка повторится." : "Address placed. Transfers will retry when the connection returns.")
              : offlineGraphMessage);
            return wallet.address;
          }
        }
        if (error instanceof Error && error.message === "graph_wait") return;
        setAddressMessage(error instanceof Error && error.message === "rate_limit"
          ? statusText(error, ru)
          : mode === "refresh" ? (ru ? "Обновить переводы не удалось. На графе осталась сохранённая проверка." : "Transfers could not be refreshed. The saved check is still on the graph.")
          : fromNode ? (ru ? "Не удалось раскрыть переводы. Попробуйте ещё раз." : "Transfers could not be expanded. Try again.")
          : (ru ? "Источник недоступен. Адрес остаётся на графе, попробуйте ещё раз." : "The source is unavailable. The address remains on the graph. Try again."));
      }
    } finally {
      graphRequestRunning.current = false;
      setCheckingAddress(undefined);
    }
  }

  function removeGraphAddress(address: string) {
    if (!draft || busy || graphRequestRunning.current || preview || conflict) return false;
    const remaining = draft.addresses.filter(entry => entry.address !== address);
    const keep = new Set(remaining.map(entry => entry.address));
    const id = `a:${address}`;
    const remainsInEvidence = buildCaseGraph({ ...draft, addresses: remaining,
      snapshots: draft.snapshots.filter(item => keep.has(item.address)) }).nodes.some(node => node.id === id);
    if (remainsInEvidence && !draft.nodeViews?.[id] && Object.keys(draft.nodeViews ?? {}).length >= CASE_LIMITS.nodeViews) {
      setAddressMessage(statusText(new Error("case_limit"), ru));
      return false;
    }
    attemptedAddresses.current.delete(address);
    retryOnReconnect.current.delete(address);
    updateGraphHistory({ type: "edit", apply: before => ({
      addressText: before.addressText.split(/[\s,;]+/).filter(item => item && item !== address).join("\n"),
      document: { ...before.document, addresses: remaining, nodeViews: remainsInEvidence
        ? { ...before.document.nodeViews, [id]: { ...before.document.nodeViews?.[id], hidden: true } } : before.document.nodeViews },
    }) });
    if (highlightedPath?.hops.some(hop => hop.from === address || hop.to === address)) selectPath();
    setAddressMessage("");
    return true;
  }
  const moveNode = useCallback((node: string, point: CasePosition) => {
    updateGraphHistory({ type: "edit", apply: before => before.document.nodeViews?.[node]?.pinned ? before
      : { ...before, document: { ...before.document, positions: { ...before.document.positions, [node]: point } } } });
  }, []);

  const editNode = useCallback((node: GraphNode, change: CaseNodeView) => {
    const field = "label" in change ? "label" : "note" in change ? "note" : undefined;
    updateGraphHistory({ type: "edit", group: field ? `${node.id}:${field}` : undefined, apply: before => {
      const { document } = before;
      const nodeViews = { ...document.nodeViews };
      const positions = document.positions;
      const previous = nodeViews[node.id];
      if (Object.entries(change).every(([field, value]) => previous?.[field as keyof CaseNodeView] === value)) return before;
      const view = { ...nodeViews[node.id], ...change };
      const keep = Boolean(view.label || view.note || view.hidden || view.pinned);
      if (keep && !nodeViews[node.id] && Object.keys(nodeViews).length >= CASE_LIMITS.nodeViews) return before;
      if (change.pinned && !positions[node.id] && Object.keys(positions).length >= CASE_LIMITS.positions) return before;
      if (keep) nodeViews[node.id] = view;
      else delete nodeViews[node.id];
      return { ...before, document: { ...document, nodeViews, positions: change.pinned && !positions[node.id]
        ? { ...positions, [node.id]: { x: node.x, y: node.y } } : positions } };
    } });
  }, []);

  const changeAnnotation = useCallback((id: string, change: CaseAnnotation | null) => {
    updateGraphHistory({ type: "edit", apply: before => {
      const items = before.document.annotations ?? [];
      const previous = items.find(item => item.id === id);
      if (!previous && (!change || items.length >= CASE_ANNOTATION_LIMIT)) return before;
      if (previous && change && previous.text === change.text && previous.x === change.x && previous.y === change.y) return before;
      const annotations = !change ? items.filter(item => item.id !== id)
        : previous ? items.map(item => item.id === id ? change : item) : [...items, change];
      return { ...before, document: { ...before.document, annotations } };
    } });
  }, []);

  function editConnectionColors(keys: string[], color?: string) {
    updateGraphHistory({ type: "edit", apply: before => {
      const colors = { ...before.document.connectionColors };
      if (keys.every(key => colors[key] === color)) return before;
      for (const key of keys) {
        if (color) colors[key] = color;
        else delete colors[key];
      }
      return { ...before, document: { ...before.document, connectionColors: colors } };
    } });
  }
  const rememberGraphView = useCallback((view: CaseGraphView | null) => {
    updateGraphHistory({ type: "edit", apply: before => caseGraphViewsEqual(before.document.graphView, view) ? before
      : { ...before, document: { ...before.document, graphView: view } } });
    setMessage(view ? (ru ? "Вид добавлен в черновик. Сохраните версию, чтобы открыть его позже."
      : "View added to the draft. Save the version to reopen it later.") : (ru ? "Вид убран из черновика." : "Remembered view cleared from the draft."));
    setAddressMessage("");
  }, [ru]);

  const finishGraphText = useCallback(() => updateGraphHistory({ type: "endGroup" }), []);
  const graphEditingBlocked = Boolean(preview || busy || conflict || checkingAddress);

  // The investigation desk (wave G1): groups, colours and «Расставить» are graph edits of the draft.
  const deskMarks = useMemo<GraphDeskMarks>(() => ({ groups: document?.groups ?? [], nodeColors: document?.nodeColors ?? {} }),
    [document?.groups, document?.nodeColors]);
  const placedAddresses = useMemo(() => new Set(graphAddresses?.map(entry => entry.address)), [graphAddresses]);
  // A cleared mark is stored as [] or {}: an absent field keeps the previous version's marks on save.
  const changeMarks = useCallback((next: GraphDeskMarks) => {
    updateGraphHistory({ type: "edit", apply: before => before.document.groups === next.groups && before.document.nodeColors === next.nodeColors ? before
      : { ...before, document: { ...before.document, groups: next.groups, nodeColors: next.nodeColors } } });
  }, []);
  // «Расставить»: the order goes into the remembered view, and nodes leave their dragged places unless pinned. One undo step.
  const arrangeGraph = useCallback((view: CaseGraphView) => {
    updateGraphHistory({ type: "edit", apply: before => ({ ...before, document: { ...before.document, graphView: view,
      positions: Object.fromEntries(Object.entries(before.document.positions).filter(([node]) => before.document.nodeViews?.[node]?.pinned)) } }) });
    setMessage(view.order ? (ru ? "Узлы расставлены по времени. Правку можно отменить." : "Nodes arranged by time. You can undo this edit.")
      : (ru ? "Узлы расставлены по шагам. Правку можно отменить." : "Nodes arranged by steps. You can undo this edit."));
    setAddressMessage("");
  }, [ru]);
  function hideNodes(ids: string[]) {
    const views = draft?.nodeViews ?? {};
    if (!draft || graphEditingBlocked || Object.keys(views).length + ids.filter(node => !views[node]).length > CASE_LIMITS.nodeViews) return false;
    updateGraphHistory({ type: "edit", apply: before => ({ ...before, document: { ...before.document, nodeViews: { ...before.document.nodeViews,
      ...Object.fromEntries(ids.map(node => [node, { ...before.document.nodeViews?.[node], hidden: true }])) } } }) });
    if (highlightedPath?.hops.some(hop => ids.includes("a:" + hop.from) || ids.includes("a:" + hop.to))) selectPath();
    return true;
  }
  function arrangePeers(visible: ReportGraph, centerId: string) {
    if (!draft || graphEditingBlocked) return false;
    const result = arrangeCounterparties(visible, centerId, draft);
    if (result.status !== "arranged") {
      const messages = {
        unchanged: ru ? "Контрагенты уже расположены по кругу." : "Counterparties are already arranged.",
        limit: ru ? "В кейсе можно сохранить позиции до 300 узлов." : "A case can store positions for up to 300 nodes.",
        space: ru ? "В этой области недостаточно места для раскладки." : "There is insufficient space for this layout.",
      };
      setAddressMessage(messages[result.status]);
      return false;
    }
    updateGraphHistory({ type: "edit", apply: before => ({ ...before, document: { ...before.document,
      positions: { ...before.document.positions, ...result.positions } } }) });
    setAddressMessage(ru ? "Контрагенты разложены. Правку можно отменить." : "Counterparties arranged. You can undo this edit.");
    return true;
  }
  function stepGraph(type: "undo" | "redo") {
    const history = type === "undo" ? graphHistory.past : graphHistory.future;
    if (graphEditingBlocked || graphRequestRunning.current || !history.length) return false;
    updateGraphHistory({ type });
    setAddressMessage("");
    setMessage("");
    return true;
  }

  function graphShortcut(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.altKey || (!event.metaKey && !event.ctrlKey)
      || (event.target instanceof HTMLElement && event.target.closest("dialog[open], input, textarea, select, [contenteditable]"))) return;
    const key = event.code === "KeyZ" ? "z" : event.code === "KeyY" ? "y" : event.key.toLowerCase();
    const step = key === "z" ? (event.shiftKey ? "redo" : "undo") : key === "y" && !event.shiftKey ? "redo" : undefined;
    if (step && stepGraph(step)) event.preventDefault();
  }

  async function showVersion(version?: number) {
    if (graphRequestRunning.current) return;
    if (id && version !== undefined) {
      flushDraft(true);
      if (!pendingDraft.current) {
        router.push(withGraphReturn(casePath(lang, id) + `?version=${version}#case-tab-versions`, librarySearch), { scroll: false });
        return;
      }
    }
    setBusy(true);
    setMessage("");
    try {
      if (version === current?.version) setPreview(undefined);
      else {
        const view = await ownerJson<CaseView>(`${endpoint}${version === undefined ? "" : `?version=${version}`}`, token);
        if (version === undefined) {
          forgetDraft();
          accept(view);
          setNewAddress("");
          setSnapshot("");
          setAddressMessage("");
        }
        else setPreview(view);
      }
    } catch (error) {
      setMessage(statusText(error, ru));
    } finally {
      setBusy(false);
    }
  }

  async function compareDraft() {
    if (!olderDraft || busy || graphRequestRunning.current) return;
    const checkpoint = olderDraft;
    setBusy(true);
    setMessage("");
    try {
      const input = mergeAddressText ?? checkpoint.fields.addressText;
      const tokens = [...new Set(input.split(/[\s,;]+/).filter(Boolean))];
      if (tokens.length > CASE_LIMITS.addresses) {
        setMergeAddressText(input);
        throw new Error("case_limit");
      }
      const checked = await Promise.all(tokens.map(validateAddress));
      const selected = new Map<string, CaseAddress>();
      for (const entry of checked) {
        if (!entry.ok) {
          setMergeAddressText(input);
          throw new Error("invalid_address");
        }
        selected.set(entry.address, { address: entry.address, chain: entry.chain });
      }
      const attachmentText = mergeAttachmentText ?? checkpoint.fields.snapshotInput;
      const attachment = snapshotFromInput(attachmentText);
      const [latest, base] = await Promise.all([
        ownerJson<CaseView>(endpoint, token),
        current?.version === checkpoint.baseVersion ? current : ownerJson<CaseView>(`${endpoint}?version=${checkpoint.baseVersion}`, token),
      ]);
      const local = restoreCaseDraft(base.document, checkpoint);
      if (attachment) {
        const { snapshot } = await ownerJson<{ snapshot: CaseSnapshot }>(`/api/cases/report?${reportSourceQuery({ kind: "check", id: attachment })}`, token)
          .catch(error => { setMergeAttachmentText(attachmentText); throw error; });
        const { address, chain } = snapshot;
        selected.set(address, { address, chain });
        local.snapshots = [...local.snapshots.filter(item => item.address !== address), snapshot];
      }
      local.addresses = [...selected.values()];
      setMergeChoices({});
      setComparison({ base, local, latest });
      setMergeAddressText(undefined);
    } catch (error) {
      setMessage(statusText(error, ru));
    } finally {
      setBusy(false);
    }
  }

  const merged = useMemo(() => comparison
    ? mergeCaseDraft(comparison.base.document, comparison.local, comparison.latest.document, mergeChoices)
    : undefined, [comparison, mergeChoices]);

  useEffect(() => {
    if (comparison && !preview) window.document.getElementById("case-draft-comparison")?.focus();
  }, [comparison, preview]);

  function applyMergedDraft() {
    if (!comparison || !merged || !olderDraft || busy || merged.exceedsLimit || merged.conflicts.some(item => !mergeChoices[item.id])) return;
    const { latest } = comparison;
    const fields = { ...olderDraft.fields, snapshotInput: "", addressText: merged.document.addresses.map(entry => entry.address).join("\n") };
    pendingDraft.current = captureCaseDraft(merged.document, latest.document, latest.version, fields);
    flushDraft(true);
    accept(latest);
    updateGraphHistory({ type: "reset", document: merged.document, addressText: fields.addressText });
    setOlderDraft(undefined);
    setMergeAttachmentText(undefined);
    setNewAddress(fields.nextAddress);
    setSnapshot("");
    setRestored(false);
    setAddressMessage("");
    setMessage(merged.document === latest.document
      ? (ru ? `Открыта сохранённая версия ${latest.version}.` : `Saved version ${latest.version} is open.`)
      : (ru ? `Правки перенесены в черновик версии ${latest.version}. Нажмите «Сохранить версию».` : `Edits moved into a draft based on version ${latest.version}. Select Save version.`));
    graphSection.current?.focus();
  }

  /** Saves a version; gives the number of the version the server accepted. */
  async function save(asSeparateGraph = false): Promise<number | undefined> {
    if (!draft || busy || graphRequestRunning.current || conflict || (createdElsewhere && !asSeparateGraph) || (id && !current)) return;
    if (!id && !draft.addresses.length) return;
    setBusy(true);
    setAddressMessage("");
    setMessage(ru ? "Сохраняем версию на сервере…" : "Saving version to the server…");
    try {
      if (!id) {
        if (asSeparateGraph) {
          creationId.current = null;
          setCreatedElsewhere(undefined);
        }
        creationId.current ??= crypto.randomUUID();
        pendingDraft.current = captureCaseDraft(draft, undefined, 0, draftFields, creationId.current);
        flushDraft(true);
        const activeAddresses = new Set(draft.addresses.map(entry => entry.address));
        const snapshots = draft.snapshots.filter(item => activeAddresses.has(item.address));
        const reportSource = source && snapshots.some(item => item.id === source.id) ? source : undefined;
        const created = await ownerJson<{ id: string; version: number }>(endpoint, token, {
          method: "POST", body: JSON.stringify({
            id: creationId.current, title: draft.title, notes: draft.notes, addresses: [...activeAddresses],
            graph: { positions: draft.positions, routes: draft.pendingRoutes?.length ? draft.pendingRoutes : undefined, connectionColors: draft.connectionColors, nodeViews: draft.nodeViews, annotations: draft.annotations, graphView: draft.graphView,
              snapshotIds: snapshots.filter(item => item.id !== reportSource?.id).map(item => item.id), reportSource, importFrom: draft.importedFrom },
          }),
        });
        forgetDraft();
        // A graph saved on the desk stays on the desk.
        router.replace(withGraphReturn(reportSource ? savedGraphPath(lang, created.id, created.version) : casePath(lang, created.id) + "#case-graph", librarySearch ?? readGraphSearch({})));
        return;
      }
      const checkpoint = captureCaseDraft(draft, current!.document, current!.version, draftFields);
      const previous = pendingDraft.current ?? latestStored.current;
      const attempt = previous?.attemptId && sameCaseCheckpoint(previous, checkpoint) ? previous.attemptId : crypto.randomUUID();
      const sent = submittedEdit.current ?? submittedCaseEdit(checkpoint, attempt);
      submittedEdit.current = sent;
      checkpoint.submitted = sent;
      pendingDraft.current = checkpoint;
      flushDraft(true);
      const latest = await ownerJson<CaseView & { confirmedVersion?: number }>(endpoint, token, {
        method: "PUT", body: JSON.stringify(caseEditRequest(sent)),
      });
      const target = latest.confirmedVersion ?? latest.version;
      const accepted = latest.version === target ? latest : await ownerJson<CaseView>(`${endpoint}?version=${target}`, token);
      confirmEdit(checkpoint, accepted, latest);
      return accepted.version;
    } catch (error) {
      const code = error instanceof Error ? error.message : undefined;
      const uncertain = error instanceof TypeError || error instanceof SyntaxError || code === "unavailable";
      if (id && submittedEdit.current) {
        if (uncertain) setNeedsRetry(true);
        else {
          submittedEdit.current = undefined;
          setNeedsRetry(false);
          pendingDraft.current = captureCaseDraft(draft, current!.document, current!.version, draftFields);
          flushDraft(true);
        }
      }
      if (code === "already_created" && creationId.current) setCreatedElsewhere(creationId.current);
      else if (code === "conflict" && current) {
        const checkpoint = captureCaseDraft(draft, current.document, current.version, draftFields);
        pendingDraft.current = checkpoint;
        flushDraft(true);
        setOlderDraft(checkpoint);
        setConflict(true);
      }
      if (code === "path_missing" && draftRouteList.current) {
        draftRouteList.current.open = true;
        draftRouteList.current.scrollIntoView({ block: "center" });
        setMessage(ru ? "В выбранных отчётах нет одного из переводов. Уберите устаревший путь и сохраните граф снова."
          : "A selected transfer is missing from the snapshots. Remove the outdated path and save again.");
        return;
      }
      setMessage(code === "already_created" ? (ru ? "Первая версия уже сохранена. Последующие изменения остались в черновике."
        : "The first version already exists. Later changes are still in the draft.")
        : error instanceof TypeError || error instanceof SyntaxError || code === "unavailable"
          ? (ru ? "Подтверждение сохранения не получено. Повторите сохранение версии, когда появится связь."
            : "Save confirmation was not received. Retry saving the version when connected.")
          : statusText(error, ru));
    } finally {
      setBusy(false);
    }
  }

  const back = {
    href: librarySearch ? href(graphListPath(librarySearch, source && reportSourceQuery(source)), lang) : id ? casePath(lang) : href("/graphs", lang),
    label: librarySearch || !id ? (ru ? "Расследования" : "Investigations") : (ru ? "Кейсы" : "Cases"),
  };
  const fallbackTitle = id ? (ru ? "Кейс" : "Case") : importGraph ? (ru ? "Импорт графа" : "Import graph") : (ru ? "Новое расследование" : "New investigation");
  if ((id && !current) || !document || !graph || !draft) {
    const loadingText = id ? (ru ? "Загружаем кейс…" : "Loading the case…")
      : (ru ? "Загружаем отчёт…" : "Loading the report…");
    return <div className="space-y-3">
      <PageHeader back={back} title={fallbackTitle} />
      <p role="status" className="text-ink-soft">{message || loadingText}</p>
      {loadFailed && <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => { setMessage(""); setLoadFailed(false); setLoadRevision(value => value + 1); }}>
          {ru ? "Загрузить заново" : "Retry loading"}
        </Button>
        {downloadableAfterFailure && <Button size="sm" onClick={exportDraft}>{ru ? "Скачать черновик" : "Download draft"}</Button>}
      </div>}
    </div>;
  }
  const displayed = preview?.version ?? current?.version ?? 0;
  const pngSaved = Boolean(preview || (displayed && !dirty));
  const pngDetails = pngSaved ? (ru ? `Сохранённая версия ${displayed}` : `Saved version ${displayed}`)
    : displayed ? (ru ? `Черновик на основе версии ${displayed}` : `Draft based on version ${displayed}`) : (ru ? "Черновик" : "Draft");
  const latestVersion = comparison?.latest.version ?? current?.version;
  const versionLabel = conflict && !comparison ? (ru ? "Открыта версия" : "Open version") : (ru ? "На сервере: версия" : "Server: version");
  const serverVersion = latestVersion ? `${versionLabel} ${latestVersion}` : "";
  const historyMessage = graphHistory.lastStep === "undo" ? (ru ? "Правка графа отменена." : "Graph edit undone.")
    : graphHistory.lastStep === "redo" ? (ru ? "Правка графа повторена." : "Graph edit redone.") : "";
  const draftSavedTime = draftStatus ? new Date(draftStatus.at).toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";
  const localDraftStatus = draftStatus?.status === "browser"
    ? (ru ? `Черновик в браузере · ${draftSavedTime}` : `Browser draft · ${draftSavedTime}`)
    : draftStatus?.status === "tab" ? (ru ? `Черновик в этой вкладке · ${draftSavedTime}` : `Draft in this tab · ${draftSavedTime}`)
      : draftStatus?.status === "unavailable" ? (ru ? "Хранилище браузера недоступно. Скачайте черновик или сохраните версию." : "Browser storage is unavailable. Download the draft or save a version.")
        : (ru ? "Сохраняем черновик…" : "Saving draft…");

  function discardDraft() {
    if (graphRequestRunning.current) return;
    if (id) { void showVersion(); return; }
    forgetDraft();
    updateGraphHistory({ type: "reset", document: sourceQuery || copyFrom ? undefined : emptyDraft });
    setNewAddress("");
    setSnapshot("");
    setNaming(false);
    setCreatedElsewhere(undefined);
    setAddressMessage("");
    creationId.current = null;
    if (sourceQuery || copyFrom) setLoaded(false);
  }

  // A change of the header carries the revision this page shows; a stale one is refused (ADR-003, core test 18).
  async function transition(request: LifecycleRequest) {
    if (!current || requestedPreview || busy || checkingAddress || (!locked && (meaningfulDraft || conflict))) return;
    setBusy(true);
    setLifecycleError("");
    try {
      const next = await ownerJson<CaseView>(endpoint + "/lifecycle", token, {
        method: "POST", body: JSON.stringify({ ...request, rev: current.item.rev ?? 0 }),
      });
      accept(next);
      setLifecycleDialog(undefined);
      if (olderDraft) setConflict(true);
    } catch (error) {
      setLifecycleError(statusText(error, ru));
    } finally { setBusy(false); }
  }

  function toggleDraftRoute(selection: GraphRouteSelection) {
    if (graphEditingBlocked) return;
    const key = graphRouteKey(selection);
    updateGraphHistory({ type: "edit", apply: before => {
      const routes = before.document.pendingRoutes ?? [];
      const filtered = routes.filter(route => graphRouteKey(route) !== key);
      if (filtered.length === routes.length) {
        if (routes.length + (before.document.paths?.length ?? 0) >= CASE_LIMITS.paths) return before;
        filtered.push(selection);
      }
      return { ...before, document: { ...before.document, pendingRoutes: filtered.length ? filtered : undefined } };
    } });
  }

  async function persistPath(input: { from: string; to: string; key: string; criteria?: CasePathInput } | { graphRoute: GraphRouteSelection }) {
    if (busy || dirty || preview || conflict || !current) return;
    setBusy(true);
    setMessage("");
    try {
      const view = await ownerJson<CaseView>(`${endpoint}/paths`, token, {
        method: "POST", body: JSON.stringify({ baseVersion: current.version, ...input }),
      });
      accept(view);
      setMessage(ru ? "Путь и транзакции сохранены в кейсе." : "Path and transactions saved to the case.");
    } catch (error) {
      setConflict(error instanceof Error && error.message === "conflict");
      setMessage(statusText(error, ru));
    } finally {
      setBusy(false);
    }
  }

  async function saveTransferDecision(input: TransferDecisionInput) {
    if (!current || graphEditingBlocked || meaningfulDraft) throw new Error(ru ? "Сначала сохраните правки графа." : "Save your graph edits first.");
    setBusy(true);
    try {
      const view = await ownerJson<CaseView>(`${endpoint}/transfer-review`, token, {
        method: "POST", body: JSON.stringify({ ...input, baseVersion: current.version }),
      });
      accept(view);
    } catch (error) {
      if (error instanceof Error && error.message === "conflict") setConflict(true);
      throw new Error(statusText(error, ru));
    } finally { setBusy(false); }
  }

  async function saveConclusion(input: CaseConclusionInput): Promise<CaseView> {
    setBusy(true);
    try {
      const saved = await ownerJson<CaseView>(`${endpoint}/conclusion`, token, { method: "PUT", body: JSON.stringify(input) });
      if (saved.item.current_version > saved.version) {
        accept(await ownerJson<CaseView>(endpoint, token));
        setPreview(saved);
      } else accept(saved);
      return saved;
    } finally {
      setBusy(false);
    }
  }

  async function downloadDossier(format: DossierFormat) {
    if (!id || exporting || (format === "xlsx" && !preview && dirty)) return;
    setExporting(format);
    setMessage("");
    try {
      const params = new URLSearchParams({ version: String(displayed), format, lang });
      const response = await ownerFetch(`${endpoint}/dossier?${params}`, token, { method: format === "zip" ? "POST" : "GET" });
      if (!response.ok) throw new Error((await response.json()).error ?? "unavailable");
      downloadBlob(await response.blob(), dossierFilename(id, displayed, format));
      if (format === "zip") {
        const manifest = response.headers.get("X-Manifest-SHA256");
        const archive = response.headers.get("X-Archive-SHA256");
        if (manifest && archive) setReceipt({ scope: `${id}/${displayed}/${lang}`, manifest, archive });
      }
    } catch (error) {
      setMessage(statusText(error, ru));
    } finally {
      setExporting(undefined);
    }
  }

  function showReport(open: boolean) {
    const url = new URL(window.location.href);
    if (open) url.searchParams.set("report", "graph");
    else url.searchParams.delete("report");
    window.history.replaceState(null, "", url);
    setReportStatus("");
  }

  /**
   * The graph report PDF of a saved version (ADR-046). The assembly saves unsaved edits as a version first; the menu of the case,
   * like «Досье PDF», takes the version on screen.
   */
  async function downloadGraphReport(saveFirst: boolean) {
    if (!id || exporting || busy) return;
    const say = reportOpen ? setReportStatus : setMessage;
    let version = displayed;
    if (saveFirst && !preview && dirty) {
      say(ru ? "Сначала сохраняем версию…" : "Saving a version first…");
      const saved = await save();
      if (!saved) { say(ru ? "Версия не сохранена, PDF не собран." : "The version was not saved; no PDF was built."); return; }
      version = saved;
    }
    setExporting(GRAPH_REPORT_FORMAT);
    say("");
    try {
      const params = new URLSearchParams({ version: String(version), format: GRAPH_REPORT_FORMAT, lang });
      const response = await ownerFetch(`${endpoint}/dossier?${params}`, token);
      if (!response.ok) throw new Error((await response.json()).error ?? "unavailable");
      downloadBlob(await response.blob(), graphReportFilename(id, version));
      say(ru ? `PDF отчёта по графу скачан: версия ${version}.` : `Graph report PDF downloaded: version ${version}.`);
    } catch (error) {
      say(statusText(error, ru));
    } finally {
      setExporting(undefined);
    }
  }

  const title = document.title || fallbackTitle;
  const draftActions = !preview && Boolean(meaningfulDraft || olderDraft);
  const discardDialog = <ConfirmDialog open={confirmDiscard} cancelLabel={ru ? "Отмена" : "Cancel"}
    title={ru ? "Отбросить черновик?" : "Discard the draft?"} confirmLabel={ru ? "Отбросить черновик" : "Discard draft"}
    onCancel={() => setConfirmDiscard(false)} onConfirm={() => { setConfirmDiscard(false); discardDraft(); }}>
    {ru ? "Правки, которые не сохранены в версии, пропадут." : "Edits that are not saved in a version will be lost."}
  </ConfirmDialog>;

  // Граф › Расследование (05-app.md, г): the desk takes the whole screen; its header, panels and menus are drawn by the canvas.
  const canSave = !preview && Boolean(id || (!naming && document.addresses.length > 0));
  const saveDisabled = busy || Boolean(checkingAddress) || conflict || Boolean(createdElsewhere)
    || (id ? !needsRetry && (!dirty || !draft.title.trim()) : !document.addresses.length);
  // While the report assembly is open, its «Скачать PDF» is the one accent of the screen.
  const saveButton = (narrow: boolean) => canSave && <Button variant={reportOpen ? "secondary" : "primary"} size={narrow ? "sm" : "md"} disabled={saveDisabled}
    icon={narrow ? undefined : needsRetry ? <RotateCw aria-hidden className="size-4" /> : <Save aria-hidden className="size-4" />}
    onClick={() => { if (id) void save(); else setNaming(true); }}>
    {narrow ? (ru ? "Сохранить" : "Save") : id ? (needsRetry ? (ru ? "Повторить сохранение" : "Retry save") : (ru ? "Сохранить версию" : "Save version"))
      : (ru ? "Сохранить граф" : "Save graph")}
  </Button>;
  const unsaved = dirty ? Math.max(graphHistory.past.length, 1) : 0;
  const importPath = withGraphReturn(href("/graphs/new?import=1", lang), librarySearch ?? readGraphSearch({}));
  const status = <div className="space-y-2 rounded-md border border-rule bg-surface p-3 text-sm shadow-pop empty:hidden">
    {preview && <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-ink-soft">{ru ? `Сохранённая версия ${preview.version}` : `Saved version ${preview.version}`}</span>
      {requestedPreview && <Button size="sm" disabled={busy} onClick={() => {
        setPreview(undefined);
        if (initialVersion && id) router.replace(withGraphReturn(casePath(lang, id) + "#case-graph", librarySearch), { scroll: false });
      }}>{locked ? (ru ? "К текущему состоянию кейса" : "Back to current case") : (ru ? "Редактировать кейс" : "Edit case")}</Button>}
    </div>}
    {document.travelRuleDemo && <Notice kind="warn">{ru ? "Синтетические данные." : "Synthetic data."}</Notice>}
    {document.importedFrom && <a className="link inline-flex min-h-11 items-center"
      href={withGraphReturn(savedGraphPath(lang, document.importedFrom.caseId, document.importedFrom.version), librarySearch ?? readGraphSearch({}))}>
      {ru ? `Исходный граф · версия ${document.importedFrom.version}` : `Source graph · version ${document.importedFrom.version}`}
    </a>}
    {importGraph && !meaningfulDraft && <div className="space-y-3">
      <Field label={ru ? `JSON-файл ${BRAND.name[lang]}` : `${BRAND.name[lang]} JSON file`}
        hint={ru ? "Сохранённое досье или скачанный черновик, до 8 МБ." : "A saved dossier or a downloaded draft, up to 8 MB."}>
        <Input type="file" accept=".json,application/json" disabled={busy || Boolean(checkingAddress)}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void previewGraphFile(file);
          }} />
      </Field>
      {importPreview && <section aria-label={ru ? "Предпросмотр импорта" : "Import preview"} className="space-y-2 border-t border-rule pt-3">
        <h2 className="break-all font-bold">{importPreview.name}</h2>
        <p>{importPreview.source
          ? (ru ? `JSON-досье · версия ${importPreview.source.version}` : `JSON dossier · version ${importPreview.source.version}`)
          : (ru ? "JSON-черновик" : "JSON draft")}</p>
        <p className="text-ink-soft">{ru ? "Адреса" : "Addresses"} · {importPreview.document.addresses.length}
          {" · "}{ru ? "Отчёты" : "Reports"} · {importPreview.document.snapshots.length}
          {" · "}{ru ? "Заметки" : "Notes"} · {importPreview.document.annotations?.length ?? 0}</p>
        {Boolean(importPreview.document.transferDecisions?.length || importPreview.document.receiptReviews?.length) &&
          <p className="text-ink-soft">{ru ? "Решения по событиям" : "Event decisions"} · {importPreview.document.transferDecisions?.length ?? 0}
            {" · "}{ru ? "Сверки переводов" : "Transfer reviews"} · {importPreview.document.receiptReviews?.length ?? 0}</p>}
        {importPreview.source && <p>{importPreview.document.importedFrom
          ? (ru ? "Отчёты взяты из доступной вам версии кейса." : "Reports come from the case version you can access.")
          : (ru ? "Исходная версия недоступна. Будет импортирована раскладка из файла." : "The source version is unavailable. The layout will be imported from the file.")}</p>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy || Boolean(checkingAddress)} onClick={() => {
            updateGraphHistory({ type: "reset", document: importPreview.document });
            setImportPreview(undefined);
          }}>{ru ? "Импортировать в граф" : "Import into graph"}</Button>
          <Button variant="quiet" size="sm" onClick={() => setImportPreview(undefined)}>{ru ? "Отмена" : "Cancel"}</Button>
        </div>
      </section>}
    </div>}
    {importGraph && document.addresses.length > 0 && <p className="text-ink-soft" role="status">{document.importedFrom
      ? (ru ? `Скопирована сохранённая версия ${document.importedFrom.version}. Изменения можно сохранить в отдельный кейс.`
        : `Saved version ${document.importedFrom.version} was copied. Save changes as a separate case.`)
      : (ru ? "Из файла загружены адреса и раскладка. Чтобы добавить переводы, постройте связи по адресу."
        : "Addresses and layout were loaded from the file. Build from an address to add transfers.")}</p>}
    {!preview && comparison && merged && <CaseDraftComparison ru={ru} base={comparison.base.version} version={comparison.latest.version}
      conflicts={merged.conflicts} choices={mergeChoices} exceedsLimit={merged.exceedsLimit}
      onChoose={(id, value) => setMergeChoices(current => ({ ...current, [id]: value }))}
      onApply={applyMergedDraft} onCancel={() => { setComparison(undefined); graphSection.current?.focus(); }} />}
    {!preview && draft?.pendingRoutes && draft.pendingRoutes.length > 0 && <details ref={draftRouteList} className="rounded-md border border-rule px-3">
      <summary className="flex min-h-11 cursor-pointer items-center font-medium">{id ? (ru ? "Пути к сохранению" : "Paths to save") : (ru ? "Пути в первой версии" : "Paths in first version")} · {draft.pendingRoutes.length}</summary>
      <ul className="mt-2 space-y-2">{draft.pendingRoutes.map(route => <li key={graphRouteKey(route)} className="break-all">
        <span>{[route.hops[0].from, ...route.hops.map(h => h.to)].join(" → ")} · {route.asset}</span>
        <span className="block font-mono text-xs text-ink-soft">{route.hops.map(h => h.txId).join(" → ")}</span>
        <Button variant="quiet" size="sm" disabled={graphEditingBlocked} onClick={() => toggleDraftRoute(route)}>
          {ru ? "Убрать путь" : "Remove path"}</Button>
      </li>)}</ul>
    </details>}
    {needsBalances && balanceSource?.scope === balanceScope && balanceSource?.partial && <p role="status" className="text-ink-soft">
      {ru ? "Не удалось загрузить все балансы из исходных отчётов." : "Some original balances could not be loaded."}{" "}
      <Button variant="quiet" size="sm" onClick={() => setBalanceAttempt(n => n + 1)}>{ru ? "Повторить" : "Retry"}</Button>
    </p>}
    {!preview && (olderDraft || conflict && serverVersion) && <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {serverVersion && <span className="text-ink-soft">{serverVersion}</span>}
      {olderDraft && <p role="alert" className="text-warn-text">{ru
        ? `Черновик сделан на основе версии ${olderDraft.baseVersion}. Последняя версия кейса уже обновилась.`
        : `The draft is based on version ${olderDraft.baseVersion}. The case has since been updated.`}</p>}
      {olderDraft && <Button size="sm" disabled={busy || Boolean(comparison)} onClick={() => void compareDraft()}>
        {ru ? "Сравнить версии" : "Compare versions"}
      </Button>}
    </div>}
    {!preview && meaningfulDraft && !olderDraft && draftStatus?.status === "unavailable" && <p role="status" className="text-warn-text">{localDraftStatus}</p>}
    {!preview && conflict && !olderDraft && <Button size="sm" disabled={busy} onClick={() => void showVersion()}>
      {ru ? "Загрузить последнюю версию" : "Load the latest version"}
    </Button>}
    {!preview && olderDraft && mergeAddressText !== undefined && <Field label={ru ? "Исправьте адреса в черновике перед сравнением" : "Fix the draft addresses before comparing"}>
      <Textarea className="w-full font-mono" rows={3} maxLength={100_000} disabled={busy} value={mergeAddressText} spellCheck={false}
        onChange={event => setMergeAddressText(event.target.value)} />
    </Field>}
    {!preview && olderDraft && mergeAttachmentText !== undefined && <Field label={ru ? "Исправьте ссылку на проверку или очистите поле" : "Fix the check link or clear the field"}>
      <Input className="w-full" maxLength={350} disabled={busy} value={mergeAttachmentText} spellCheck={false}
        onChange={event => setMergeAttachmentText(event.target.value)} />
    </Field>}
    {createdElsewhere && <div className="flex flex-wrap gap-2">
      <ButtonLink size="sm" href={withGraphReturn(casePath(lang, createdElsewhere), librarySearch ?? readGraphSearch({}))}>{ru ? "Открыть сохранённый кейс" : "Open saved case"}</ButtonLink>
      <Button size="sm" disabled={busy || Boolean(checkingAddress) || !draft.title.trim() || !document.addresses.length}
        onClick={() => void save(true)}>{ru ? "Сохранить правки как отдельный граф" : "Save edits as a separate graph"}</Button>
    </div>}
    {!id && naming && <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="min-w-0 flex-1 basis-56"><Field label={ru ? "Название расследования" : "Investigation name"} required>
        <Input autoFocus className="w-full" value={draft.title} maxLength={CASE_LIMITS.title} disabled={busy}
          onChange={event => updateGraphHistory({ type: "caseText", field: "title", text: event.target.value })} />
      </Field></div>
      <Button type="submit" variant="primary" size="sm" disabled={busy || Boolean(checkingAddress) || Boolean(createdElsewhere) || !draft.title.trim() || !document.addresses.length}>{ru ? "Сохранить версию 1" : "Save version 1"}</Button>
      <Button variant="quiet" size="sm" onClick={() => setNaming(false)}>{ru ? "Отмена" : "Cancel"}</Button>
    </form>}
    {checkRetryAt && !preview && <p role="status" className="text-ink-soft">
      {ru ? "Лимит запросов. Следующая проверка возможна после " : "Request limit reached. Next check available after "}
      <time dateTime={new Date(checkRetryAt).toISOString()}>{fmtDateTime(new Date(checkRetryAt).toISOString(), lang, true)} UTC</time>.
    </p>}
    {(findingLinks || checkRetryAt && !preview && !retryStopped && document.addresses.some(wallet => caseBranchAction(document, wallet.address) === "load")) &&
      <Button size="sm" onClick={() => findingLinks ? groupRequest.current?.abort() : stopWaitingSearch()}>
        {ru ? "Остановить поиск" : "Stop search"}</Button>}
    {(addressMessage || checkingAddress || message || (!preview && historyMessage)) && <p className="text-ink-soft" role="status">
      {checkingAddress ? addressMessage || (ru ? `Загружаем переводы для ${shortAddr(checkingAddress)}…` : `Loading transfers for ${shortAddr(checkingAddress)}…`) : addressMessage || message || historyMessage}
    </p>}
  </div>;
  const unsavedText = ru ? `${unsaved} ${plural(unsaved, ["правка не сохранена", "правки не сохранены", "правок не сохранено"], lang)}`
    : `${unsaved} unsaved ${plural(unsaved, ["edit", "edits"], lang)}`;
  if (desk) return <section ref={graphSection} id="case-graph" data-fullscreen tabIndex={-1} onKeyDown={graphShortcut} aria-labelledby="case-graph-title"
    className="flex h-[calc(100dvh-4rem)] min-h-0 flex-col outline-none">
    {discardDialog}
    <CaseCanvas key={preview?.version ?? "editing"} graph={graph} lang={lang} workspace monitorAccess={{ token }}
      header={{
        start: <>
          <Link href={back.href} title={back.label} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full px-3 text-sm font-bold text-ink transition-colors duration-150 hover:bg-surface-2 max-lg:px-0">
            <span aria-hidden>←</span><span className="max-lg:sr-only">{back.label}</span>
          </Link>
          <h1 id="case-graph-title" className="type-h3 min-w-0 truncate">{title}</h1>
          <span className="flex shrink-0 items-center gap-2 max-lg:hidden">
            <Badge tone="neutral">{displayed ? `${ru ? "Версия" : "Version"} ${displayed}` : (ru ? "Черновик" : "Draft")}</Badge>
            {unsaved > 0 && <Badge tone="neutral" icon={<span aria-hidden className="size-1.5 rounded-full bg-ink" />}>{unsavedText}</Badge>}
            {id && <ButtonLink size="sm" href={casePath(lang, id)} className="max-w-52"><span className="truncate">{ru ? "Кейс" : "Case"}: {title}</span><span aria-hidden>→</span></ButtonLink>}
          </span>
          <span role="status" className="sr-only">{!preview && meaningfulDraft && !olderDraft
            ? (restored ? (ru ? "Черновик восстановлен. " : "Draft restored. ") : "") + localDraftStatus : ""}</span>
        </>,
        end: <>
          {id && current && <Button icon={<FileText aria-hidden className="size-4" />} aria-expanded={reportOpen} onClick={() => showReport(!reportOpen)}>
            {ru ? "Собрать отчёт" : "Build report"}</Button>}
          {saveButton(false)}
        </>,
        narrowEnd: saveButton(true),
      }}
      caseMenu={{
        narrow: id && current ? [{ key: "report", label: ru ? "Собрать отчёт" : "Build report", checked: reportOpen, onSelect: () => showReport(!reportOpen) }] : [],
        start: id ? [{ key: "versions", label: ru ? "Версии и сравнение" : "Versions and comparison", href: casePath(lang, id) + "#case-tab-versions" }] : [],
        files: [
          ...id ? [{ key: "xlsx", label: exporting === "xlsx" ? (ru ? "Готовим XLSX…" : "Preparing XLSX…") : (ru ? "Выгрузить XLSX" : "Export XLSX"),
            disabled: Boolean(exporting) || busy || (!preview && dirty), onSelect: () => void downloadDossier("xlsx") }] : [],
          { key: "draft-download", label: ru ? "Скачать черновик" : "Download draft", disabled: busy || !draftActions, onSelect: exportDraft },
          { key: "import", label: ru ? "Импорт из файла" : "Import from file", href: importPath },
          ...id ? [
            { key: "paths", label: ru ? "Пути между адресами" : "Paths between addresses", href: casePath(lang, id) + "#case-paths" },
            { key: "case", label: ru ? "Открыть кейс" : "Open case", href: casePath(lang, id) },
            { key: "pdf", label: exporting === "pdf" ? (ru ? "Готовим PDF…" : "Preparing PDF…") : (ru ? "Досье PDF" : "Dossier PDF"),
              disabled: Boolean(exporting) || busy, onSelect: () => void downloadDossier("pdf") },
          ] : [],
        ],
        end: [{ key: "draft-discard", label: ru ? "Отбросить черновик…" : "Discard draft…", disabled: busy || Boolean(checkingAddress) || !draftActions,
          onSelect: () => setConfirmDiscard(true) }],
      }}
      toolbar={status}
      deskInput={{ marks: deskMarks, order: document.graphView?.order,
        edit: graphEditingBlocked ? undefined : { marks: changeMarks, arrange: arrangeGraph, hide: hideNodes,
          expand: addresses => void buildAtAddress(addresses.join("\n"), "paste") },
        expansion: { placed: placedAddresses, addresses: document.addresses.length, slots: directLinks?.capacity ?? 0,
          pending: Boolean(checkingAddress || findingLinks) },
        report: id ? { open: reportOpen, value: document.graphReport ?? defaultGraphReport(document.title), visible: reportVisible,
          edit: graphEditingBlocked ? undefined : report => updateGraphHistory({ type: "report", report }),
          toggle: showReport, download: () => void downloadGraphReport(true),
          save: preview ? undefined : () => void save().then(version => setReportStatus(version
            ? (ru ? `Состав сохранён в версии ${version}.` : `Composition saved in version ${version}.`) : (ru ? "Версия не сохранена." : "The version was not saved."))),
          state: { busy, downloading: exporting === GRAPH_REPORT_FORMAT, dirty, message: reportStatus } } : undefined } satisfies GraphDeskInput}
      pngSource={{
        title: document.title || (ru ? "Граф расследования" : "Investigation graph"),
        details: id ? `${pngDetails} · ${id}` : pngDetails,
        filename: `nexus-graph${id ? `-${id}` : ""}-${pngSaved ? `v${displayed}` : "draft"}.png`,
      }}
      snapshotSearch={snapshotSearch && { ...snapshotSearch, reset: localFocus ? () => setSearchPreview(undefined) : undefined }}
      renderSnapshotPeers={root => {
        const peers = savedBitcoinPeers(document, root);
        if (!peers.length) return null;
        return <div className="mb-3"><Field label={`${ru ? "Другие контрагенты Bitcoin в отчёте" : "Other Bitcoin counterparties in the report"} · ${peers.length}`}>
          <Select className="w-full min-w-0" value={selectedPeer?.root === root ? selectedPeer.peer : ""}
            onChange={event => setPeerPreview(event.target.value ? { scope: peerScope, choice: { root, peer: event.target.value } } : undefined)}>
            <option value="">{ru ? "Начальный граф" : "Initial graph"}</option>
            {peers.map(peer => <option key={peer} value={peer}>{peer}</option>)}
          </Select>
        </Field></div>;
      }}
      renderTransferDecision={event => <TransferDecisionForm txId={event.txId} eventIndex={event.eventIndex} lang={lang}
        decision={document.transferDecisions?.find(row => row.txId === event.txId && row.eventIndex === event.eventIndex)}
        onSave={id && !preview && !document.travelRuleDemo ? saveTransferDecision : undefined}
        disabled={graphEditingBlocked || meaningfulDraft} />}
      initialFocus={versionFocus}
      annotations={document.annotations}
      onChangeAnnotation={graphEditingBlocked ? undefined : changeAnnotation}
      graphView={document.graphView} manualPositions={document.positions}
      onRememberView={graphEditingBlocked ? undefined : rememberGraphView}
      onRestorePath={selectPath}
      pathAction={selection => {
        const saved = document.paths?.find(path => matchesGraphRoute(path, selection));
        if (saved) return id ? <a className="link inline-flex min-h-11 items-center" href={`${casePath(lang, id)}#saved-path-${saved.id}`}>
          {ru ? "Открыть сохранённый путь" : "Open saved path"}</a> : <span>{ru ? "Путь включён в копию" : "Path included in copy"}</span>;
        if (preview) return null;
        if (!id || dirty) {
          const routes = draft?.pendingRoutes ?? [];
          const included = routes.some(route => graphRouteKey(route) === graphRouteKey(selection));
          const full = !included && routes.length + (document.paths?.length ?? 0) >= CASE_LIMITS.paths;
          return <Button aria-pressed={included} disabled={graphEditingBlocked || full}
            size="sm" onClick={() => toggleDraftRoute(selection)}>
            {included ? (ru ? "Убрать путь из черновика" : "Remove path from draft")
              : full ? (ru ? "Достигнут лимит путей" : "Path limit reached")
              : id ? (ru ? "Сохранить вместе с правками" : "Include with graph edits")
              : (ru ? "Включить путь в первую версию" : "Include path in first version")}</Button>;
        }
        return <Button size="sm" disabled={graphEditingBlocked}
          onClick={() => void persistPath({ graphRoute: selection })}>
          {ru ? "Сохранить путь в кейсе" : "Save path to case"}</Button>;
      }}
      onArrangePeers={graphEditingBlocked ? undefined : arrangePeers}
      onMove={graphEditingBlocked ? undefined : moveNode}
      branch={!preview && !busy && !conflict ? {
        action: address => caseBranchAction(document, address), pending: checkingAddress,
        expand: address => void buildAtAddress(address, "expand"),
        refresh: address => void buildAtAddress(address, "refresh"),
      } : undefined}
      onPasteAddress={graphEditingBlocked ? undefined : address => buildAtAddress(address, "paste")}
      unloadedAddresses={document.addresses.filter(wallet => !document.snapshots.some(check => check.address === wallet.address)
        && !document.deepChecks?.some(check => check.address === wallet.address && check.facts?.historyStatus === "checked")).map(wallet => wallet.address)}
      onRemoveAddress={graphEditingBlocked ? undefined : removeGraphAddress}
      connectionColors={document.connectionColors}
      onColorConnections={graphEditingBlocked ? undefined : editConnectionColors}
      nodeViews={document.nodeViews ?? {}}
      onEditNode={graphEditingBlocked ? undefined : editNode}
      onNodeTextBlur={finishGraphText}
      highlightedPath={highlightedPath}
      onClearPath={() => selectPath()}
      emptyHint={graph.nodes.length || preview ? undefined : (ru ? "Вставьте один или несколько адресов TRON или BTC. Связи по переводам появятся автоматически." : "Paste one or more TRON or BTC addresses. Matching transfers appear automatically.")}
      editControls={!preview && <>
        <Button variant="quiet" size="icon" disabled={graphEditingBlocked || !graphHistory.past.length}
          aria-label={ru ? "Отменить" : "Undo"} title={ru ? "Отменить (Ctrl+Z)" : "Undo (Ctrl+Z)"}
          aria-keyshortcuts="Control+Z Meta+Z" onClick={() => stepGraph("undo")}>
          <Undo2 size={18} aria-hidden="true" />
        </Button>
        <Button variant="quiet" size="icon" disabled={graphEditingBlocked || !graphHistory.future.length}
          aria-label={ru ? "Повторить" : "Redo"} title={ru ? "Повторить (Ctrl+Shift+Z)" : "Redo (Ctrl+Shift+Z)"}
          aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y" onClick={() => stepGraph("redo")}>
          <Redo2 size={18} aria-hidden="true" />
        </Button>
      </>}
      addressField={!preview && <DeskAddressField lang={lang} value={newAddress} onValue={setNewAddress} disabled={graphEditingBlocked}
        add={address => void buildAtAddress(address, "add")}
        tooLong={() => setAddressMessage(ru ? "Список слишком длинный. В графе помещается до 40 адресов." : "This list is too long. A graph holds up to 40 addresses.")} />}
      addressList={!preview && <DeskGraphAddresses lang={lang} token={token} disabled={graphEditingBlocked} addresses={document.addresses}
        removing={busy || Boolean(checkingAddress) || conflict} add={address => void buildAtAddress(address, "add")} remove={removeGraphAddress} />}
      footer={showConnection => directLinks && document.addresses.length > 1 && <Disclosure tone="panel" summary={ru ? "Связи между адресами кейса" : "Connections between case addresses"} count={directLinks.connections.length}>
        {directLinks.connections.length > 0 && <ul className="max-h-48 space-y-1 overflow-auto">
          {directLinks.connections.map(edge => <li key={edge.id}><Button variant="quiet" size="sm" onClick={() => showConnection(edge)}
            className="h-auto justify-start break-words text-left">
            <span className="font-mono" title={edge.source.slice(2)}>{shortAddr(edge.source.slice(2))}</span> → {" "}
            <span className="font-mono" title={edge.target.slice(2)}>{shortAddr(edge.target.slice(2))}</span>
            {" · "}{edgeAmount(edge, ru ? "ru-RU" : "en-US")} {edge.asset} · {ru ? "Хешей" : "Hashes"}: {edge.transactions?.length ?? 0}
          </Button></li>)}
        </ul>}
        {!directLinks.connections.length && <p className="mt-2 text-ink-soft">{!directLinks.paired
          ? (ru ? "Для поиска нужны два адреса одной сети." : "Place two addresses on the same network to look for transfers.")
          : (ru ? "В данных кейса пока нет прямых переводов между этими адресами." : "The case data has no direct transfers between these addresses yet.")}</p>}
        {!preview && directLinks.missing.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={graphEditingBlocked || !directLinks.capacity || Boolean(checkRetryAt)} onClick={() => void connectPlacedAddresses()}>
            {ru ? "Найти переводы между адресами" : "Find transfers between addresses"}</Button>
          <span className="text-xs text-ink-soft">{ru ? "Адресов без проверки" : "Addresses without a check"} · {directLinks.missing.length}
            {directLinks.missing.length > directLinks.capacity && " · " + (ru ? "Свободно мест для отчётов" : "Report slots available") + " · " + directLinks.capacity}</span>
        </div>}
      </Disclosure>} />
  </section>;

  // Relay › Кейс (05-app.md): the case without its canvas — «Открыть граф» opens the desk; the assistant has its own page.
  const view = preview ?? current;
  if (!view) return null;
  const deskHref = withGraphReturn(casePath(lang, view.item.id), readGraphSearch({}));
  const assistantHref = href(assistantPath({ id: view.item.id, version: displayed, thread: initialVersion === displayed ? threadId : undefined }, view.item.archived), lang);
  const lifecycleBlocked = busy || Boolean(checkingAddress) || (!locked && (meaningfulDraft || conflict));
  const onCanvas = graph.nodes.filter(node => !document.nodeViews?.[node.id]?.hidden);
  const shown = new Set(onCanvas.map(node => node.id));
  const exportLabel = (format: Exclude<DossierFormat, "pdf">) => exporting === format ? `${format.toUpperCase()}…`
    : format === "zip" ? (ru ? "Пакет ZIP" : "ZIP package") : (ru ? "Досье " : "Dossier ") + format.toUpperCase();
  const overview = <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22.5rem]">
    <div className="min-w-0 space-y-5">
      <Panel title={ru ? "Вывод" : "Conclusion"} titleId="case-overview-conclusion"
        aside={<a className="link inline-flex min-h-11 items-center text-sm" href="#case-tab-notes">{document.conclusion ? (ru ? "Открыть вывод" : "Open conclusion") : (ru ? "Записать вывод" : "Write a conclusion")}</a>}>
        {document.conclusion ? <p className="whitespace-pre-wrap wrap-anywhere">{document.conclusion.text}</p>
          : <p className="text-ink-soft">{ru ? "Вывод ещё не записан." : "No conclusion yet."}</p>}
        {document.notes && <p className="mt-3 whitespace-pre-wrap wrap-anywhere text-sm text-ink-soft">{document.notes}</p>}
      </Panel>
      <Panel title={`${ru ? "Адреса" : "Addresses"} · ${document.addresses.length}`} titleId="case-overview-addresses">
        {document.addresses.length ? <ul className="divide-y divide-rule">{document.addresses.map(entry => <li key={entry.address} className="flex min-h-11 items-center gap-3 py-2">
          <Badge tone="neutral">{chainLabel(entry.chain)}</Badge>
          <span className="min-w-0 font-mono text-sm wrap-anywhere" translate="no">{entry.address}</span>
        </li>)}</ul> : <p className="text-ink-soft">{ru ? "Адресов пока нет. Добавьте их на графе." : "No addresses yet. Add them on the graph."}</p>}
      </Panel>
    </div>
    <div className="space-y-5">
      <Panel title={ru ? "Граф" : "Graph"} titleId="case-overview-graph">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          {([[ru ? "Узлы" : "Nodes", onCanvas.length], [ru ? "Связи" : "Links", graph.edges.filter(edge => edge.kind === "transfer" && shown.has(edge.source) && shown.has(edge.target)).length],
            [ru ? "Группы" : "Groups", document.groups?.length ?? 0], [ru ? "Заметки" : "Notes", document.annotations?.length ?? 0]] as const).map(([name, value]) =>
            <div key={name}><dt className="text-ink-soft">{name}</dt><dd className="type-h3 tabular-nums">{value}</dd></div>)}
        </dl>
        {document.importedFrom && <a className="link mt-3 inline-flex min-h-11 items-center text-sm"
          href={withGraphReturn(savedGraphPath(lang, document.importedFrom.caseId, document.importedFrom.version), readGraphSearch({}))}>
          {ru ? `Исходный граф · версия ${document.importedFrom.version}` : `Source graph · version ${document.importedFrom.version}`}
        </a>}
      </Panel>
      <Panel title={displayed ? `${ru ? "Версия" : "Version"} ${displayed}` : (ru ? "Черновик" : "Draft")} titleId="case-overview-version">
        <p className="text-sm text-ink-soft">{ru ? "Сохранена" : "Saved"} {fmtDateTime(view.versionCreatedAt, lang)} UTC</p>
        <a className="link inline-flex min-h-11 items-center text-sm" href="#case-tab-versions">{ru ? "История и сравнение версий" : "History and version comparison"}</a>
        {document.monitorAlert && <p className="text-sm text-ink-soft">
          <a className="link" href={href(`/inbox?signal=${document.monitorAlert.id}`, lang)}>{ru ? "Сигнал радара" : "Radar signal"}</a>
          {" · "}{fmtDateTime(document.monitorAlert.at, lang)} UTC
        </p>}
      </Panel>
    </div>
  </div>;

  return (
    <div className="space-y-5 sm:[&_[id]]:scroll-mt-32">
      <PageHeader back={back} title={title}
        action={<ButtonLink variant="primary" href={deskHref}>{ru ? "Открыть граф" : "Open graph"}</ButtonLink>}
        secondary={current && <>
          {/* A phone keeps «Ещё» and «Открыть граф» in one row; the two second buttons open the menu there. */}
          <Button className="max-sm:hidden" disabled={Boolean(exporting) || busy} loading={exporting === "pdf"} loadingLabel={ru ? "Готовим PDF…" : "Preparing PDF…"}
            onClick={() => void downloadDossier("pdf")}>{ru ? "Досье PDF" : "Dossier PDF"}</Button>
          <ButtonLink className="max-sm:hidden" href={assistantHref}>{ru ? "Спросить помощника" : "Ask the assistant"}</ButtonLink>
          <MoreMenu label={ru ? "Ещё" : "More"}>
            <Button variant="quiet" size="sm" className="sm:hidden" disabled={Boolean(exporting) || busy}
              onClick={() => void downloadDossier("pdf")}>{exporting === "pdf" ? (ru ? "Готовим PDF…" : "Preparing PDF…") : (ru ? "Досье PDF" : "Dossier PDF")}</Button>
            <ButtonLink variant="quiet" size="sm" className="sm:hidden" href={assistantHref}>{ru ? "Спросить помощника" : "Ask the assistant"}</ButtonLink>
            {DOSSIER_FORMATS.filter(format => format !== "pdf").map(format => <Button key={format} variant="quiet" size="sm"
              disabled={Boolean(exporting) || busy || (format === "xlsx" && !preview && dirty)} onClick={() => void downloadDossier(format)}>{exportLabel(format)}</Button>)}
            <Button variant="quiet" size="sm" disabled={Boolean(exporting) || busy} onClick={() => void downloadGraphReport(false)}>
              {exporting === GRAPH_REPORT_FORMAT ? (ru ? "Готовим PDF…" : "Preparing PDF…") : (ru ? "Отчёт графа PDF" : "Graph report PDF")}</Button>
            <a href={`/verify-case.html?lang=${lang}`} download="nexus-verify.html" className={buttonClass("quiet", "sm")}>{ru ? "Файл проверки ZIP" : "ZIP verifier file"}</a>
            {!requestedPreview && <span role="separator" className="my-1 h-px bg-rule" />}
            {!requestedPreview && !current.item.archived && <Button variant="quiet" size="sm" className={current.item.closed ? undefined : "text-danger-text!"}
              disabled={lifecycleBlocked} onClick={() => { setLifecycleError(""); setLifecycleDialog(current.item.closed ? "reopen" : "close"); }}>
              {current.item.closed ? (ru ? "Вернуть в работу…" : "Return to work…") : (ru ? "Закрыть кейс…" : "Close case…")}</Button>}
            {!requestedPreview && <Button variant="quiet" size="sm" className={current.item.archived ? undefined : "text-danger-text!"} disabled={lifecycleBlocked}
              onClick={() => { setLifecycleError(""); if (current.item.archived) void transition({ action: "restore" }); else setLifecycleDialog("archive"); }}>
              {current.item.archived ? (ru ? "Вернуть из архива" : "Restore from archive") : (ru ? "В архив…" : "Archive…")}</Button>}
          </MoreMenu>
        </>}
        tabs={current && <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="neutral">{displayed ? `${ru ? "Версия" : "Version"} ${displayed}` : (ru ? "Черновик" : "Draft")}</Badge>
            <CaseHeaderBadges item={current.item} lang={lang} />
          </div>
          <Tabs label={ru ? "Разделы кейса" : "Case sections"} current={section}
            items={(Object.keys(caseSections) as CaseSection[]).map(key => ({ id: key, label: caseSections[key][ru ? 0 : 1] }))}
            onSelect={key => { window.location.hash = "case-tab-" + key; }} />
        </div>} />
      {lifecycleError && !lifecycleDialog && <Notice kind="error" live>{lifecycleError}</Notice>}
      {current && !requestedPreview && !locked && (meaningfulDraft || conflict) && <p className="text-sm text-ink-soft">{ru
        ? "Закрыть кейс или отправить его в архив можно после сохранения или разбора правок черновика." : "Close or archive the case once draft changes are saved or resolved."}</p>}
      {discardDialog}
      {current && <CaseLifecycleDialog key={`${lifecycleDialog}:${current.item.rev ?? 0}`} open={lifecycleDialog} title={document.title} busy={busy}
        error={lifecycleError} lang={lang} onCancel={() => setLifecycleDialog(undefined)} onSubmit={request => void transition(request)} />}
      {receipt?.scope === `${id}/${displayed}/${lang}` && <Notice kind="info" title={ru ? "Как проверить ZIP без сети" : "How to verify the ZIP offline"}>
        <p className="text-sm">{ru ? "Скачайте квитанцию и файл проверки («Ещё»). Откройте файл проверки в браузере и выберите в нём ZIP и квитанцию." : "Download the checksum receipt and the verifier («More»). Open the verifier in your browser and select the ZIP and receipt."}</p>
        <p className="mt-2 break-all text-sm">SHA-256 {ru ? "описи" : "of manifest"} · <code>{receipt.manifest}</code></p>
        <a className="link inline-flex min-h-11 items-center text-sm" download={`nexus-case-${id}-v${displayed}-${lang}-receipt.json`}
          href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify({caseId:id,version:displayed,lang,
            manifest_sha256:receipt.manifest, archive_sha256:receipt.archive}))}`}>{ru ? "Скачать квитанцию" : "Download checksum receipt"}</a>
      </Notice>}
      {message && <p role="status" className="text-sm text-ink-soft">{message}</p>}
      {document.travelRuleDemo && <Notice kind="warn">{ru ? "Синтетические данные." : "Synthetic data."}</Notice>}
      {current && <>
      <div hidden={section !== "overview"}>{overview}</div>
      <div hidden={section !== "evidence"} className="space-y-5">
        <CaseEvidence key={`evidence:${displayed}`} view={preview ?? current} lang={lang}
          threadId={initialVersion === displayed ? threadId : undefined} initialSearch={preview?.version === initialVersion && focus?.kind !== "node" ? focus?.value : undefined} />
        <CaseDeepChecks
          receiptEndpoint={preview || document.travelRuleDemo ? undefined : endpoint + "/receipts"}
          lang={lang} document={document} historyEndpoint={`${endpoint}/deep-check/jobs`} endpoint={preview || document.travelRuleDemo ? undefined : `${endpoint}/deep-check/jobs`}
          caseHref={casePath(lang, id)} version={preview?.version ?? current.version}
          token={token} disabled={graphEditingBlocked} dirty={dirty}
          setBusy={running => { setBusy(running); if (running) setMessage(""); }}
          refresh={async () => accept(await ownerJson<CaseView>(endpoint, token))} errorText={statusText}
        />
        <CasePaths document={document} lang={lang} disabled={busy || conflict || Boolean(checkingAddress)} dirty={dirty}
          save={preview ? undefined : (from, to, key, criteria) => persistPath({ from, to, key, criteria })} showInitialPath={showInitialPath}
          onHighlight={path => {
            selectPath(path.id);
            window.location.hash = "case-graph";
          }} />
        {document.riskProfile && <CaseRiskProfile profile={document.riskProfile} lang={lang} />}
      </div>
      <div hidden={section !== "notes"} className="space-y-5">
        {preview ? (
          <section className="rounded-md border border-rule bg-surface p-5">
            <h3 id="case-saved-notes" className="scroll-mt-24 font-semibold">{ru ? "Сохранённые заметки" : "Saved notes"}</h3>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm">{document.notes || "—"}</p>
            <h3 className="mt-4 font-semibold">{ru ? "Адреса" : "Addresses"}</h3>
            <ul className="mt-2 space-y-1 break-all font-mono text-sm">{document.addresses.map(entry => <li key={entry.address}>{entry.address}</li>)}</ul>
          </section>
        ) : (
          <form id="case-saved-notes" className="rounded-md border border-rule bg-surface scroll-mt-24 space-y-4 p-5" onSubmit={event => { event.preventDefault(); void save(); }}>
            <fieldset disabled={graphEditingBlocked} className="space-y-4">
              <Field label={ru ? "Название" : "Title"} required>
                <Input className="w-full" value={draft.title} maxLength={CASE_LIMITS.title}
                  onChange={event => updateGraphHistory({ type: "caseText", field: "title", text: event.target.value })} />
              </Field>
              <Field label={ru ? "Адреса TRON и Bitcoin, по одному в строке" : "TRON and Bitcoin addresses, one per line"}>
                <Textarea className="w-full font-mono" value={addresses} rows={4} spellCheck={false} onBlur={finishGraphText} onChange={event => {
                  const addressText = event.target.value;
                  updateGraphHistory({ type: "edit", group: "addressText", apply: before => ({ ...before, addressText }) });
                }} />
              </Field>
              <Field label={ru ? "Заметки" : "Notes"}>
                <Textarea className="w-full" value={draft.notes} maxLength={CASE_LIMITS.notes} rows={4}
                  onChange={event => updateGraphHistory({ type: "caseText", field: "notes", text: event.target.value })} />
              </Field>
              <Field label={ru ? "Ссылка или ID проверки" : "Check URL or ID"}
                hint={ru ? "Граф этой проверки добавится в кейс." : "The graph of this check is added to the case."}>
                <Input className="w-full" value={snapshot} maxLength={350} spellCheck={false} onChange={event => setSnapshot(event.target.value)} />
              </Field>
              <Button type="submit" size="sm" formNoValidate={needsRetry} disabled={!needsRetry && !draft.title.trim() || conflict}>{needsRetry ? (ru ? "Повторить сохранение" : "Retry save") : (ru ? "Сохранить версию" : "Save version")}</Button>
            </fieldset>
          </form>
        )}
        <CaseConclusion view={preview ?? current} lang={lang} readOnly={Boolean(preview)} busy={busy || Boolean(checkingAddress)}
          dirty={dirty || conflict} save={saveConclusion} refresh={async () => {
            setBusy(true);
            try { accept(await ownerJson<CaseView>(endpoint, token)); }
            finally { setBusy(false); }
          }} />
      </div>
      <div hidden={section !== "versions"} className="space-y-5">
        {id && section === "versions" && <CaseHistory key={`${current.item.rev ?? 0}:${current.item.current_version}`} caseId={id} token={token} lang={lang}
          version={(preview ?? current).version} versionSha256={(preview ?? current).sha256} />}
        {id && displayed > 0 && (preview ?? current)?.document.addresses.length ? <ButtonLink size="sm"
          href={withGraphReturn(href(graphCopyPath({ caseId: id, version: displayed }), lang), librarySearch)}>
          {ru ? `Копировать граф из версии ${displayed}` : `Copy graph from version ${displayed}`}
        </ButtonLink> : null}
        <aside className="rounded-md border border-rule bg-surface h-fit p-5">
          <h3 className="font-semibold">{ru ? "История версий" : "Version history"}</h3>
          {current.version > 1 && <a className="link inline-flex min-h-11 items-center text-sm" href="#case-version-changes" onClick={() => {
            const panel = window.document.querySelector<HTMLDetailsElement>("#case-version-changes");
            if (panel) panel.open = true;
          }}>{ru ? "Сравнить сохранённые версии" : "Compare saved versions"}</a>}
          <ul className="mt-3 divide-y divide-rule">
            {current.history.map(entry => (
              <li key={entry.version} className="py-2">
                <Button variant="quiet" size="sm" className="-ml-3" aria-current={displayed === entry.version || undefined}
                  disabled={busy || Boolean(checkingAddress) || displayed === entry.version} onClick={() => void showVersion(entry.version)}>
                  {ru ? "Открыть версию" : "Open version"} {entry.version}
                </Button>
                {entry.lifecycle_action && <span className="ml-2 text-sm">{lifecycleHistory[entry.lifecycle_action][ru ? 0 : 1]}</span>}
                <p className="text-sm text-ink-soft">{fmtDateTime(entry.created_at, lang)}&nbsp;UTC</p>
              </li>
            ))}
          </ul>
          {displayed > 1 && !current.history.some(entry => entry.version === displayed - 1) && <Button size="sm" className="mt-2" disabled={busy} onClick={() => void showVersion(displayed - 1)}>{ru ? "Предыдущая версия" : "Previous version"}</Button>}
        </aside>
        {current.version > 1 && <CaseVersionChanges key={`${current.version}:${displayed}`} current={current} opened={preview ?? current} lang={lang}
          base={casePath(lang, id)} load={version => ownerJson<CaseView>(`${endpoint}?version=${version}`, token)} />}
      </div>
      </>}
    </div>
  );
}

/** The first rows of «Узлы» on the desk: an address to add, a name to look up in the catalog, the addresses of the graph. */
/** The first row of the desk's «Узлы» panel (05-app.md, г): an address, or several pasted at once, joins the graph. */
function DeskAddressField({ lang, value, onValue, disabled, add, tooLong }: {
  lang: Lang; value: string; onValue: (value: string) => void; disabled: boolean; add: (address: string) => void; tooLong: () => void;
}) {
  const ru = lang === "ru";
  return <form className="flex min-w-0 items-center gap-2" onSubmit={event => { event.preventDefault(); add(value); }}>
    <Input mono value={value} maxLength={GRAPH_ADDRESS_INPUT_LIMIT} disabled={disabled} className="w-full min-w-0 placeholder:font-sans"
      aria-label={ru ? "Адрес TRON или Bitcoin" : "TRON or Bitcoin address"} placeholder={ru ? "Добавить адрес TRON или Bitcoin" : "Add a TRON or Bitcoin address"}
      autoComplete="off" spellCheck={false}
      onPaste={event => {
        const pasted = event.clipboardData.getData("text/plain");
        const field = event.currentTarget;
        const start = field.selectionStart ?? field.value.length;
        const end = field.selectionEnd ?? start;
        const next = field.value.slice(0, start) + pasted.replace(/[\r\n]+/g, " ") + field.value.slice(end);
        if (next.length > GRAPH_ADDRESS_INPUT_LIMIT) {
          event.preventDefault();
          tooLong();
        } else if (/[\r\n]/.test(pasted)) {
          event.preventDefault();
          onValue(next);
        }
      }}
      onChange={event => onValue(event.target.value)} />
    <Button type="submit" size="icon" className="shrink-0" aria-label={ru ? "Добавить адрес" : "Add address"} title={ru ? "Добавить адрес" : "Add address"}
      disabled={disabled || !value.trim()}>
      <Plus size={20} aria-hidden="true" />
    </Button>
  </form>;
}

/** Under the node list: the search of an address by name and the addresses of the graph with their removal. */
function DeskGraphAddresses({ lang, token, disabled, addresses, removing, add, remove }: {
  lang: Lang; token: string; disabled: boolean; addresses: CaseAddress[]; removing: boolean; add: (address: string) => void; remove: (address: string) => void;
}) {
  const ru = lang === "ru";
  return <div className="space-y-2">
    <GraphEntityPicker token={token} lang={lang} chain={addresses.at(-1)?.chain}
      pick={{ disabled, placed: new Set(addresses.map(entry => entry.address)), select: add }} />
    {addresses.length > 0 && <div className="text-sm"><Disclosure summary={ru ? "Адреса графа" : "Graph addresses"} count={addresses.length}>
      <ul className="flex flex-wrap gap-1.5" aria-label={ru ? "Адреса графа" : "Graph addresses"}>
        {addresses.map(entry => <li key={entry.address} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rule pl-2" title={entry.address}>
          <span className="font-mono">{chainLabel(entry.chain)} · {shortAddr(entry.address)}</span>
          <Button variant="quiet" size="sm" className="size-11 p-0 text-lg text-ink-soft hover:text-danger-text"
            disabled={removing} onClick={() => remove(entry.address)}
            aria-label={`${ru ? "Убрать адрес" : "Remove address"} ${entry.address}`} title={ru ? "Убрать адрес" : "Remove address"}>×</Button>
        </li>)}
      </ul>
    </Disclosure></div>}
  </div>;
}

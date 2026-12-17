import { qualityLines } from "@/lib/risk/check-quality";
import { receiptStatusText } from "@/lib/cases/receipt-review";
import { Document, Link, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { CaseDossier } from "@/lib/cases/dossier";
import { conclusionEvidenceUrl } from "@/lib/cases/conclusion";
import { pathCriteriaText } from "@/lib/cases/paths";
import { transactionUrl } from "@/lib/risk/evidence";
import { getDict, type Lang } from "@/lib/i18n";
import { graphNodeTransfers } from "@/lib/risk/graph";
import { caseEvidenceTransfers, evidenceKindLabels, formatEvidenceAmount } from "@/lib/cases/evidence";
import { graphTxTime } from "@/lib/risk/graph-timeline";
import { graphNodeActivity } from "@/lib/risk/graph-counterparties";
import { formatGraphUnits, type GraphAsset } from "@/lib/risk/graph-transfer-filter";
import { BrandLine, GraphSvg } from "./ReportDocument";
import { chainLabel } from "@/lib/chains/chain";
import { FONT, REPORT } from "@/lib/ui/palette";
import { decisionRows } from "@/core/cases/decision";
import { taskSignalLines } from "@/core/tasks/dossier";
import { APPROVAL_LABEL } from "@/core/codes";
import { POLICY_LABEL, QUALITY_LABELS, RUN_EVIDENCE_LABEL, RUN_STATE_LABELS } from "@/core/evidence/run";

const s = StyleSheet.create({
  page: { paddingHorizontal: 42, paddingTop: 52, paddingBottom: 52, fontFamily: FONT.sans, fontSize: 9, color: REPORT.ink, lineHeight: 1.4 },
  head: { position: "absolute", top: 24, left: 42, right: 42, flexDirection: "row", justifyContent: "space-between", alignItems: "center", fontSize: 8, color: REPORT.inkSoft },
  footer: { position: "absolute", top: 807, left: 42, right: 42, fontSize: 8, color: REPORT.inkSoft },
  title: { fontFamily: [FONT.serif, FONT.sans], fontSize: 24, fontWeight: 500, lineHeight: 1.2, marginBottom: 10 },
  section: { fontSize: 13, fontWeight: 600, lineHeight: 1.2, marginTop: 14, marginBottom: 8 },
  muted: { color: REPORT.inkSoft, marginBottom: 5 },
  row: { paddingVertical: 6, borderBottomWidth: 0.5, borderColor: REPORT.rule },
  hash: { fontFamily: [FONT.mono, FONT.sans], fontSize: 8 },
  link: { fontFamily: [FONT.mono, FONT.sans], fontSize: 8, color: REPORT.link, textDecoration: "underline", marginTop: 2 },
  notes: { marginTop: 3 },
  finding: { marginTop: 3, fontFamily: [FONT.serif, FONT.sans], fontSize: 11, lineHeight: 1.45 },
});

export function CaseDossierDocument({ dossier, lang }: { dossier: CaseDossier; lang: Lang }) {
  const ru = lang === "ru";
  const version = `${ru ? "Версия" : "Version"} ${dossier.version}`;
  const title = ru ? "Досье кейса" : "Case dossier";
  const { conclusion, annotations = [] } = dossier;
  const { locale } = getDict(lang);
  const sum = (units: string | bigint, asset: GraphAsset) => `${formatGraphUnits(String(units), asset, locale)} ${asset}`;
  const eventNames = {
    collection_stopped: ru ? "Сбор остановлен" : "Collection stopped",
    attached_check: evidenceKindLabels.attached_check[lang],
    deep_check: evidenceKindLabels.deep_check[lang],
    path_saved: ru ? "Путь сохранён" : "Path saved",
    path_transfer: ru ? "Перевод на сохранённом пути" : "Transfer on a saved path",
    scheme_run: RUN_EVIDENCE_LABEL[lang],
  };
  const runReferences = new Map(dossier.evidence.filter(item => item.type === "run").map(item => [item.id, item.reference]));
  const pathReferences = new Map(dossier.evidence.filter(item => item.type === "path_saved").map(item => [item.id, item.reference]));
  const utc = (at?: string) => at ? `${new Date(at).toISOString().slice(0, 19).replace("T", " ")} UTC` : "—";
  const head = <View fixed style={s.head}><BrandLine />
    <Text>{title} · {version}{dossier.travelRuleDemo && (ru ? " · ДЕМО TRAVEL RULE" : " · TRAVEL RULE DEMO")}</Text></View>;
  const footer = <Text fixed style={s.footer} render={({ pageNumber, totalPages }) => `${dossier.caseId} · ${pageNumber} / ${totalPages}`} />;
  const nodeViews = dossier.graph.nodes.flatMap(node => {
    const view = dossier.nodeViews?.[node.id];
    return view ? [{ node, view }] : [];
  });
  const transfers = caseEvidenceTransfers(dossier.graph);
  const transferGroups = (["USDT", "TRX", "BTC"] as const).map(asset => ({
    asset, rows: transfers.filter(row => row.asset === asset),
  })).filter(group => group.rows.length);
  const disputes = dossier.graph.tronTransferConflicts ?? [];
  const decisions = new Map(dossier.transferDecisions?.map(row => [row.txId + ":" + row.eventIndex, row]));
  const eventKeys = new Map(disputes.map(event => [event.txId + ":" + event.eventIndex, event]));
  const reviewKeys = new Set([...eventKeys.keys(), ...decisions.keys()]);
  const taskLines = taskSignalLines(dossier.tasks ?? [], dossier.signals ?? [], lang);
  const sourceLabels = {
    snapshot: ru ? "Снимок" : "Snapshot", account_history: ru ? "История адреса" : "Address history",
    transaction_events: ru ? "Журнал транзакции" : "Transaction events",
  };
  return <Document creationDate={new Date(dossier.versionCreatedAt)} title={`${title} · ${dossier.title}`} subject={`${dossier.caseId} · ${version}`} language={lang}>
    <Page size="A4" style={s.page}>
      {head}{footer}
      <Text style={s.title}>{dossier.title}</Text>
      <Text style={s.muted}>{version} · {utc(dossier.versionCreatedAt)}</Text>
      <Text style={s.hash}>{dossier.caseId}</Text>
      <Text>{ru ? "Цель досье — исследование переводов и связей адресов этой версии кейса." : "Purpose of this dossier: examine transfers and address connections in this case version."}</Text>
      <Text style={s.section} minPresenceAhead={28}>{ru ? "Решение по кейсу" : "Case decision"}</Text>
      {decisionRows(dossier.decision, lang).map(([label, value]) => <Text key={label}>{label} · {value}</Text>)}
      {taskLines.length > 0 && <>
        <Text style={s.section} minPresenceAhead={28}>{ru ? "Задачи и сигналы" : "Tasks and signals"}</Text>
        {taskLines.map(line => <View key={line.type + line.id} style={s.row} wrap={false}>
          <Text>{line.reference && `${line.reference} · `}{line.type === "task" ? (ru ? "Задача" : "Task") : (ru ? "Сигнал" : "Signal")} · {utc(line.at)}</Text>
          <Text style={s.notes} hyphenationCallback={word => word.match(/.{1,48}/gu) ?? [word]}>{line.label}</Text>
          {line.status && <Text style={s.muted}>{line.status}</Text>}
          {line.text.map((text, index) => <Text key={index} style={s.notes} hyphenationCallback={word => word.match(/.{1,48}/gu) ?? [word]}>
            {line.type === "task" ? `${ru ? "Причина" : "Reason"} · ` : ""}{text}</Text>)}
          <Text style={s.hash}>{line.id}{line.sha256 && ` · SHA-256 ${line.sha256}`}</Text>
        </View>)}
      </>}
      {dossier.checks.map(check => <View key={check.type + check.id}>
        <Text style={s.section} minPresenceAhead={28}>{eventNames[check.type]} · {chainLabel(check.chain)}</Text>
        <Text style={s.hash}>{check.address} · {check.id}</Text>
        <Text>{ru ? "Получено" : "Retrieved"} · {utc(check.checkedAt)}</Text>
        {qualityLines(check.quality, check.chain, dossier.receiptReviews?.find(r => r.runId === check.id), lang,
          dossier.tronReceipts?.filter(r => r.runId === check.id).length).map(line => <Text key={line}>{line}</Text>)}
      </View>)}
      {!!dossier.runs?.length && <>
        <Text style={s.section} minPresenceAhead={30}>{ru ? "Запуски схем" : "Scheme runs"}</Text>
        <Text style={s.muted}>{ru ? "Итог схемы — ваша политика, а не балл риска публичной проверки." : "A scheme's outcome is your policy, not the risk score of the public check."}</Text>
        {dossier.runs.map(run => <View key={run.id} style={s.row} wrap={false}>
          <Text>{runReferences.get(run.id)} · {run.scheme} · {ru ? "версия" : "version"} {run.version}{run.approval === "self" ? ` · ${APPROVAL_LABEL[lang]}` : ""}</Text>
          <Text>{run.outcome === null ? RUN_STATE_LABELS[run.state][lang] : `${ru ? "Итог" : "Outcome"} · ${run.outcome} (${POLICY_LABEL[lang]})`} · {QUALITY_LABELS[run.quality][lang]}</Text>
          {run.rows.length > 0 && <Text>{ru ? "Сработавшие строки" : "Fired rows"} · {run.rows.join(", ")}</Text>}
          <Text>{utc(run.startedAt)} — {utc(run.finishedAt)} · {chainLabel(run.chain)}</Text>
          <Text style={s.hash}>{run.address}</Text>
          <Text style={s.hash}>{ru ? "Запуск" : "Run"} {run.id} · SHA-256 {run.sha256}</Text>
          <Text style={s.hash}>{ru ? "Сумма версии" : "Version SHA-256"} {run.versionSha256}</Text>
        </View>)}
      </>}
      {dossier.receiptReviews?.map(review => <View key={review.id}>
        <Text style={s.section} minPresenceAhead={30}>{ru ? "Сверка переводов" : "Transfer review"} · {ru ? "версия" : "version"} {review.version}{review.copied && ` · ${ru ? "из исходного кейса" : "from the source case"}`}</Text>
        <Text style={s.muted}>{utc(review.checkedAt)} · {review.runId}</Text>
        {review.results.map(result => <View key={result.txId} style={s.row} wrap={false}>
          <Text>{receiptStatusText[result.status][ru ? 0 : 1]}</Text>
          <Link style={s.link} src={transactionUrl({ txId: result.txId, asset: "USDT" })}>{result.txId}</Link>
        </View>)}
      </View>)}
      {!!dossier.tronReceipts?.length && <>
        <Text style={s.section}>{ru ? "Подтверждения переводов TRON" : "TRON transfer receipts"}</Text>
        {dossier.tronReceipts.map(proof => <View key={proof.runId + proof.txId} style={s.row} wrap={false}>
          <Link style={s.link} src={transactionUrl({ txId: proof.txId, asset: "USDT" })}>{proof.txId}</Link>
          <Text>{ru ? "Блок" : "Block"} {proof.block} · {ru ? "Индексы событий" : "Log indexes"} {proof.indexes.join(", ")}</Text>
          <Text>{ru ? "Получено" : "Retrieved"} · {utc(proof.savedAt)} · TronGrid</Text>
        </View>)}
      </>}
      <Text style={s.section} minPresenceAhead={28}>{ru ? "Адреса" : "Addresses"}</Text>
      {dossier.addresses.map(({ address, chain }) => <Text style={s.hash} key={address}>{chainLabel(chain)} · {address}</Text>)}
      {!dossier.addresses.length && <Text>—</Text>}
      {dossier.addresses.map(({ address, chain }) => {
        const summary = graphNodeTransfers("a:" + address, dossier.graph.edges);
        const { totals } = graphNodeActivity(summary.links);
        if (!totals.length) return null;
        return <View key={address}>
          <Text style={s.section} minPresenceAhead={30}>{ru ? "Оборот по сохранённым связям" : "Flow on saved links"} · {chainLabel(chain)}</Text>
          <Text style={s.hash}>{address}</Text>
          <Text>{ru ? "Каждая связь учтена один раз по направлению и активу." : "Each link counts once by direction and asset."}</Text>
          {totals.map(({ direction, asset, units }) => <Text key={direction + asset}>{direction === "in" ? (ru ? "Получено" : "Received") : direction === "out" ? (ru ? "Отправлено" : "Sent") : (ru ? "Самоперевод" : "Self-transfer")} · {asset && units !== undefined ? sum(units, asset) : `— ${asset ?? ""}`}</Text>)}
          <Text>{ru ? "Уникальные хеши" : "Distinct transaction hashes"} · {summary.hashes}</Text>
          {chain === "tron" && <Text>{ru ? "События USDT с индексом" : "Indexed USDT events"} · {summary.indexedEvents} · {ru ? "Хеши с неполным перечнем индексов" : "Hashes with incomplete event indexes"} · {summary.unindexedHashes}</Text>}
        </View>;
      })}
      <Text style={s.section} minPresenceAhead={24}>{ru ? "Заметки" : "Notes"}</Text>
      <Text style={s.notes} hyphenationCallback={word => word.match(/.{1,48}/gu) ?? [word]}>{dossier.notes || "—"}</Text>
      {conclusion && <>
        <Text style={s.section} minPresenceAhead={36}>{ru ? "Вывод аналитика" : "Analyst conclusion"}</Text>
        <Text style={s.muted}>
          {ru ? "Записан в версии" : "Recorded in version"} {conclusion.savedInVersion} · {utc(conclusion.savedAt)}
        </Text>
        <Text style={s.finding} hyphenationCallback={word => word.match(/.{1,48}/gu) ?? [word]}>{conclusion.text}</Text>
        {conclusion.citations.map(item => {
          const sourceVersion = conclusion.evidenceVersion;
          return <View key={item.reference} wrap={false} style={s.row}>
            <Link style={s.link} src={conclusionEvidenceUrl(dossier.caseId, sourceVersion, item.reference, lang)}>
              {item.reference} · {ru ? "версия" : "version"} {sourceVersion} · {chainLabel(item.chain)}
            </Link>
            <Text style={s.hash}>{item.id}</Text>
          </View>;
        })}
      </>}
    </Page>
    <Page size="A4" style={s.page}>
      {head}{footer}
      <Text style={s.title}>{ru ? "Граф кейса" : "Case graph"}</Text>
      <Text style={s.muted}>{ru ? "Узлы" : "Nodes"} {dossier.graph.nodes.length} · {ru ? "Связи" : "Edges"} {dossier.graph.edges.length}</Text>
      {annotations.some(note => note.hypothesis) && <Text style={s.muted}>
        {ru ? "Пунктирная стрелка обозначает гипотезу аналитика. Адреса и пояснения приведены в аннотациях."
          : "A dashed arrow marks an analyst hypothesis. The annotations list its addresses and rationale."}
      </Text>}
      {dossier.graph.nodes.length || annotations.length ? <GraphSvg graph={{ ...dossier.graph, nodes: dossier.graph.nodes.map(node => ({
        ...node, label: dossier.nodeViews?.[node.id]?.label ?? node.label,
      })) }} maxHeight={620} annotations={annotations} connectionColors={dossier.connectionColors} /> : <Text>—</Text>}
      <Text style={[s.muted, { marginTop: 5 }]}>{getDict(lang).pdf.graphLegend}</Text>
      {annotations.length > 0 && <Text style={s.section} minPresenceAhead={32}>{ru ? "Аннотации графа" : "Graph annotations"}</Text>}
      {annotations.map(({ id, text, transfer, hypothesis }, index) => <View key={id} wrap={false} style={s.row}>
        <Text style={s.notes} hyphenationCallback={word => word.match(/.{1,48}/gu) ?? [word]}>{`A${index + 1} · ${text}`}</Text>
        {hypothesis && <Text style={s.hash}>{ru ? "Гипотеза" : "Hypothesis"} · {hypothesis.from} → {hypothesis.to}</Text>}
        {transfer && <><Text style={s.hash}>{transfer.asset} · {transfer.from} → {transfer.to}</Text>
          <Link style={s.hash} src={transactionUrl(transfer)}>{transfer.txId}</Link></>}
      </View>)}
      {nodeViews.length > 0 && <Text style={s.section} minPresenceAhead={32}>{ru ? "Метки и заметки узлов" : "Node settings and notes"}</Text>}
      {nodeViews.map(({ node, view }) => <View key={node.id} wrap={false} style={s.row}>
        <Text style={s.hash}>{node.address ?? node.label}{view.pinned ? (ru ? " · Закреплён" : " · Pinned") : ""}
          {view.hidden ? (ru ? " · Скрыт на экране" : " · Hidden on screen") : ""}</Text>
        {view.label && <Text>{view.label}</Text>}
        {view.note && <Text style={s.notes} hyphenationCallback={word => word.match(/.{1,48}/gu) ?? [word]}>{view.note}</Text>}
      </View>)}
    </Page>
    <Page size="A4" style={s.page}>
      {head}{footer}
      <Text style={s.title}>{ru ? "Хронология" : "Timeline"}</Text>
      {!dossier.chronology.length && <Text>—</Text>}
      {dossier.chronology.map((event, index) => <View key={index} wrap={false} style={s.row}>
        <Text>{event.evidenceRef && `${event.evidenceRef} · `}{utc(event.at)} · {chainLabel(event.chain)} · {eventNames[event.type]}</Text>
        {event.historyPeriod && <Text>{ru ? "Период переводов" : "Transfer period"} · {event.historyPeriod.from} — {event.historyPeriod.to} UTC</Text>}
        {event.address && <Text style={s.hash}>{event.address}</Text>}
        {event.txId && <Text style={s.hash}>{event.txId}</Text>}
        <Text style={s.hash}>{event.reference}</Text>
      </View>)}
      <Text style={s.section} minPresenceAhead={38}>{ru ? "Сохранённые пути" : "Saved paths"}</Text>
      {!dossier.paths.length && <Text>—</Text>}
      {dossier.paths.map(path => {
        const asset = path.criteria?.asset ?? (path.chain === "bitcoin" ? "BTC" : "USDT");
        return <View key={path.id} wrap={false} style={s.row}>
          <Text>{pathReferences.get(path.id)} · {chainLabel(path.chain)} · {path.id} · {utc(path.savedAt)}</Text>
          {path.criteria && <Text style={s.muted}>{pathCriteriaText(path.criteria, lang)}</Text>}
          {path.hops.map((hop, index) => <View key={index} style={{ marginTop: 5 }}>
            <Text>{index + 1}. {hop.amount.toLocaleString(locale, { maximumFractionDigits: asset === "BTC" ? 8 : 6 })} {asset} · {utc(hop.timestamp ? new Date(hop.timestamp).toISOString() : undefined)}</Text>
            <Text style={s.hash}>{hop.from} →</Text>
            <Text style={s.hash}>{hop.to}</Text>
            <Link style={s.link} src={transactionUrl({ asset, txId: hop.txId })}>{hop.txId}</Link>
            <Text style={s.hash}>{ru ? "Проверка" : "Check"} {hop.reportId}</Text>
          </View>)}
        </View>;
      })}
    </Page>
    {transferGroups.length > 0 && <Page size="A4" style={s.page}>
      {head}{footer}
      <Text style={s.title}>{ru ? "Переводы на связях" : "Transfers on graph connections"}</Text>
      <Text>{ru ? "До 20 строк на актив, от поздних к ранним. Полный перечень сохранённых строк доступен в CSV этой версии." : "Up to 20 rows per asset, newest first. The CSV for this version contains all saved rows."}</Text>
      {transferGroups.map(({ asset, rows }) => <View key={asset}>
        <Text style={s.section} minPresenceAhead={45}>{asset} · {Math.min(rows.length, 20)} / {rows.length}</Text>
        {rows.slice(0, 20).map(row => {
          const time = graphTxTime(row);
          return <View key={row.edgeId + row.txId} style={s.row} wrap={false}>
            <Text>{formatEvidenceAmount(row, ru ? "ru-RU" : "en-US")} · {time === undefined ? (ru ? "Без даты" : "Undated") : utc(new Date(time).toISOString())}</Text>
            <Text style={s.hash}>{row.from} → {row.to}</Text>
            <Link style={s.link} src={transactionUrl(row)}>{row.txId}</Link>
            {!!row.indexedEvents?.length && <Text>{ru ? "Индексы событий" : "Event indexes"} · {row.indexedEvents.map(e => e.index).join(", ")}</Text>}
          </View>;
        })}
      </View>)}
    </Page>}
    {reviewKeys.size > 0 && <Page size="A4" style={s.page}>
      {head}{footer}
      <Text style={s.title}>{ru ? "Спорные события USDT" : "Disputed USDT events"}</Text>
      <Text style={s.muted}>{ru ? "Варианты одного события приведены для сверки. Граф исключает спорное событие из оборота."
        : "The observations describe the same event. Graph totals exclude disputed events."}</Text>
      {[...reviewKeys].map(key => {
        const event = eventKeys.get(key);
        const decision = decisions.get(key);
        const { txId, eventIndex } = (event ?? decision)!;
        const match = decision?.match;
        return <View key={key} style={s.row}>
          <View wrap={false} minPresenceAhead={30}>
            <Text style={s.section}>{ru ? "Событие" : "Event"} {eventIndex} · TRON</Text>
            <Link style={s.link} src={transactionUrl({ txId, asset: "USDT" })}>{txId}</Link>
          </View>
          {event?.observations.map((row, index) => <View key={index} wrap={false} style={s.row}>
            <Text>{sourceLabels[row.source]} · {sum(row.amountUnits, "USDT")}</Text>
            <Text style={s.hash}>{row.from} → {row.to}</Text>
            {row.checkedAt && <Text style={s.muted}>{ru ? "Дата снимка" : "Snapshot date"} · {utc(row.checkedAt)}</Text>}
            {row.timestamp !== undefined && <Text>{ru ? "Время перевода" : "Transfer time"} · {utc(new Date(row.timestamp).toISOString())}</Text>}
          </View>)}
          {decision ? <>
            <View wrap={false} minPresenceAhead={18} style={s.notes}>
              <Text>{match ? (ru ? "Подтверждено квитанцией" : "Receipt matched") : (ru ? "Требует проверки" : "Follow-up needed")}</Text>
              {match && <>
                <Text>{sum(match.observation.amountUnits, "USDT")} · {ru ? "Блок" : "Block"} {match.block} · {utc(new Date(match.blockTime).toISOString())}</Text>
                <Text style={s.hash}>{match.observation.from} → {match.observation.to}</Text>
              </>}
              <Text style={s.muted}>{ru ? "Решение записано в версии" : "Decision recorded in version"} {decision.version}{decision.copied && (ru ? " исходного кейса" : " of the source case")} · {utc(decision.savedAt)}</Text>
            </View>
            <Text style={s.notes} hyphenationCallback={word => word.match(/.{1,48}/gu) ?? [word]}>{decision.note}</Text>
          </> : <Text style={s.notes}>{ru ? "Ожидает решения аналитика" : "Awaiting analyst review"}</Text>}
        </View>;
      })}
    </Page>}
    {dossier.collections?.map(run => {
      const asset = run.asset;
      return <Page size="A4" style={s.page} key={run.id}>
        {head}{footer}
        <Text style={s.title}>{run.state === "stopped" ? (ru ? "Остановленный сбор" : "Stopped collection")
          : (ru ? "Результат продолженной проверки" : "Continued check result")}</Text>
        <Text>{chainLabel(run.chain)} · {run.address}</Text>
        <Text style={s.hash}>ID · {run.id}</Text>
        <Text>{ru ? "История переводов по" : "Transfer history through"} {utc(run.historyCutoff)}</Text>
        <Text>{run.state === "stopped" ? (ru ? "Остановлено" : "Stopped") : (ru ? "Результат получен" : "Result generated")} · {utc(run.at)}</Text>
        {run.stoppedInVersion !== undefined && <Text>{ru ? "Версия при остановке" : "Version at stop"} · {run.stoppedInVersion}</Text>}
        {run.parentId && <Text style={s.hash}>{ru ? "Продолжение сбора" : "Continues collection"} · {run.parentId}</Text>}
        <Text>{ru ? "Записей в этом результате" : "Records in this result"} · {run.recordCount}</Text>
        {run.parentId && <Text>{ru ? "В число записей входит история исходного сбора." : "This count includes records from the original collection."}</Text>}
        <Text>{run.state === "stopped" ? (ru ? "История частичная. Итоговая оценка риска отсутствует." : "Partial history. No final risk assessment.")
          : (run.reportComplete ? (ru ? "Проверка завершена" : "Check complete") : (ru ? "Покрытие проверки неполное" : "Partial check coverage"))}</Text>
        {run.score !== null && <Text>{ru ? "Балл риска" : "Risk score"} · {run.score}/100</Text>}
        {run.rows.length > 0 && <Text style={s.section} minPresenceAhead={34}>{run.chain === "bitcoin"
          ? (ru ? "Изменение баланса адреса по транзакциям" : "Net address change per transaction")
          : (ru ? "Переводы USDT" : "USDT transfers")}</Text>}
        {run.rows.map((row, index) => <View style={s.row} wrap={false} key={index}>
          <Text>{index + 1}. {utc(row.timestamp === undefined ? undefined : new Date(row.timestamp).toISOString())} · {
            row.direction === "incoming" ? (ru ? "Входящий" : "Incoming") : row.direction === "outgoing" ? (ru ? "Исходящий" : "Outgoing")
              : run.chain === "bitcoin" ? (ru ? "Нулевое изменение" : "Zero net change") : (ru ? "Себе" : "Self")
          } · {sum(row.amountUnits, asset)}</Text>
          {row.from && row.to && <Text style={s.hash}>{row.from} → {row.to}</Text>}
          <Link style={s.link} src={transactionUrl({ asset, txId: row.txId })}>{row.txId}</Link>
          {row.eventIndex !== undefined && <Text>{ru ? "Индекс события" : "Event index"} · {row.eventIndex}</Text>}
        </View>)}
      </Page>;
    })}
  </Document>;
}

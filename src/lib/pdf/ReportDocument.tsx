import { connectionColorKey, type ConnectionColors } from "@/lib/cases/connection-colors";
import path from "node:path";
import { Fragment } from "react";
import type { CaseAnnotation } from "@/lib/cases/annotations";
import {
  Circle,
  Document,
  Font,
  Line,
  Polygon,
  Link,
  Page,
  Path,
  Rect,
  StyleSheet,
  Svg,
  Text,
  View,
} from "@react-pdf/renderer";
import {
  fmtDate as fmtDateI18n,
  fmtDateTime,
  fmtBalance,
  fmtUsdt as fmtUsdtI18n,
  getDict,
  type Lang,
} from "@/lib/i18n";
import {
  adviceFor,
  countryName,
  flagText,
  reportNumber,
  reportPresentation,
  riskEvidenceItems,
  reportScoringNote,
  usdtTotalsAvailable,
  verdictHeadline,
} from "@/lib/i18n/report";
import { buildGraph, rankTronCounterparties, TRON_VISIBLE_COUNTERPARTIES, visibleTronGraph, type CounterpartyCategory, type NodeRisk, type ReportGraph } from "@/lib/risk/graph";
import { observationsByPeer } from "@/lib/risk/graph-counterparties";
import { categoryPriority } from "@/lib/risk/graph-network-badge";
import type {
  EntityProfile,
  RiskFlag,
  RiskReport,
  Severity,
} from "@/lib/risk/types";
import { BRAND } from "@/lib/site/config";
import { MARK_LINKS, MARK_NODES, WORDMARK, WORDMARK_BOX } from "@/lib/site/mark";
import { CONSOLE, FONT, GRAPH, REPORT, RISK } from "@/lib/ui/palette";

/* ---------- шрифты (полные TTF с кириллицей, OFL) ---------- */
const FONT_DIR = path.join(process.cwd(), "assets", "fonts");
Font.register({
  family: FONT.sans,
  fonts: [
    { src: path.join(FONT_DIR, "Inter-400.ttf"), fontWeight: 400 },
    { src: path.join(FONT_DIR, "Inter-500.ttf"), fontWeight: 500 },
    { src: path.join(FONT_DIR, "Inter-600.ttf"), fontWeight: 600 },
  ],
});
Font.register({
  family: FONT.serif,
  fonts: [
    { src: path.join(FONT_DIR, "Spectral-400.ttf"), fontWeight: 400 },
    { src: path.join(FONT_DIR, "Spectral-500.ttf"), fontWeight: 500 },
  ],
});
Font.register({ family: FONT.display, src: path.join(FONT_DIR, "Unbounded-500.ttf"), fontWeight: 500 });
Font.register({
  family: FONT.mono,
  fonts: [
    { src: path.join(FONT_DIR, "JetBrainsMono-400.ttf"), fontWeight: 400 },
    { src: path.join(FONT_DIR, "JetBrainsMono-500.ttf"), fontWeight: 500 },
  ],
});
// не переносить слова по слогам — адреса и суммы должны оставаться целыми
Font.registerHyphenationCallback((word) => [word]);
// Часть шрифтов собирает кириллицу из латинских глифов. Если подмножество шрифта встречает такой глиф
// раньше самой латинской буквы, fontkit запоминает его без кода символа, и в следующих PDF процесса буква
// пропадает при копировании и поиске. Один проход по символам шрифта (латиница первой) это исключает.
// Области частного использования пропускаем: через них шрифт отдаёт альтернативные глифы, их коды задаёт вёрстка.
const privateUse = (code: number) => (code >= 0xe000 && code <= 0xf8ff) || code >= 0xf0000;
for (const [fontFamily, weights] of [[FONT.sans, [400, 500, 600]], [FONT.serif, [400, 500]], [FONT.display, [500]], [FONT.mono, [400, 500]]] as const) {
  for (const fontWeight of weights) {
    const source = Font.getFont({ fontFamily, fontWeight });
    source.load().then(() => {
      const font = source.data;
      const codes = font?.characterSet?.filter((code: number) => code >= 32 && !privateUse(code));
      if (codes) font?.glyphsForString(String.fromCodePoint(...codes));
    }).catch(() => {}); // ошибку чтения шрифта покажет сама отрисовка PDF
  }
}

/* ---------- светлая тема REPORT (src/lib/ui/palette.ts) на белом листе ---------- */
const C = {
  paper: REPORT.surface,
  ink: REPORT.ink,
  soft: REPORT.inkSoft,
  rule: REPORT.rule,
  band: REPORT.paper,
  link: REPORT.link,
};
const SEV: Record<Severity, string> = {
  high: RISK.high.fill,
  medium: RISK.medium.fill,
  low: RISK.low.fill,
  info: RISK.unknown.fill,
};

const s = StyleSheet.create({
  page: {
    fontFamily: FONT.sans,
    fontSize: 9.5,
    color: C.ink,
    paddingTop: 56,
    paddingBottom: 56,
    paddingHorizontal: 44,
    lineHeight: 1.45,
  },
  header: {
    position: "absolute",
    top: 22,
    left: 44,
    right: 44,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 8,
    color: C.soft,
  },
  footer: {
    position: "absolute",
    top: 806,
    left: 44,
    right: 44,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7.5,
    color: C.soft,
  },
  h1: { fontFamily: FONT.serif, fontSize: 21, fontWeight: 500, lineHeight: 1.2 },
  h2: { fontSize: 11.5, fontWeight: 600, marginBottom: 8 },
  kicker: { fontFamily: FONT.display, fontSize: 6, fontWeight: 500, letterSpacing: 0.5, textTransform: "uppercase" },
  box: { borderRadius: 6, borderWidth: 0.75, borderColor: C.rule },
  section: { marginTop: 20 },
  rule: { borderTopWidth: 0.75, borderTopColor: C.rule },
  soft: { color: C.soft },
  mono: { fontFamily: FONT.mono },
  row: { flexDirection: "row" },
});

export interface PdfMeta {
  reportHash: string;
  onlineUrl: string;
  savedSnapshotId?: string;
}

export function ReportDocument({
  report,
  lang,
  meta,
}: {
  report: RiskReport;
  lang: Lang;
  meta: PdfMeta;
}) {
  const d = getDict(lang);
  const t = d.pdf;
  const fmtDate = (ms?: number) => fmtDateI18n(ms, lang);
  const btc = report.chain === "bitcoin";
  const fmtUsdt = (n: number) => btc ? n.toLocaleString(d.locale, { maximumFractionDigits: 8 }) : fmtUsdtI18n(n, lang);
  const level = report.verdict === "insufficient" ? "unknown" : report.level;
  // Карточка вывода — как на странице: низкий и без оценки белая с линией, средний жёлтая, высокий красная.
  const tinted = level === "medium" || level === "high" ? { backgroundColor: RISK[level].tint, borderColor: RISK[level].tint } : {};
  const headline = verdictHeadline(report, lang);
  const advice = adviceFor(report, lang);
  const summary = reportPresentation(report, lang, meta.savedSnapshotId);
  const { risks, notes } = summary;
  const scoringNote = reportScoringNote(report, lang);
  const f = report.facts;
  const usdtTotals = usdtTotalsAvailable(report);
  const groups = report.address.match(/.{1,4}/g) ?? [report.address];
  const shortId = reportNumber(summary.snapshotId ?? meta.reportHash);

  return (
    <Document
      title={t.title(report.address)}
      author={BRAND.name[lang]}
      subject={t.subject(summary.network)}
      language={d.htmlLang}
      creator={BRAND.name[lang]}
      producer={BRAND.name[lang]}
    >
      <Page size="A4" style={s.page}>
        {/* колонтитулы на каждой странице */}
        <View style={s.header} fixed>
          <BrandLine />
          <Text>{t.header(shortId)}</Text>
        </View>
        <View style={s.footer} fixed>
          <Text>{t.footer}</Text>
          <Text
            render={({ pageNumber, totalPages }) =>
              `${pageNumber} / ${totalPages}`
            }
          />
        </View>

        {/* заголовок */}
        <Text style={[s.soft, { fontSize: 9 }]}>
          {t.kicker(summary.network, `${fmtDateTime(report.generatedAt, lang)} UTC`)}
        </Text>

        {/* вывод */}
        <View style={[s.box, tinted, { marginTop: 10, padding: 16 }]}>
          <View style={[s.row, { justifyContent: "space-between", alignItems: "flex-start", gap: 16 }]}>
            <View style={{ flex: 1, alignItems: "flex-start" }}>
              <Text style={[{ borderRadius: 3, paddingVertical: 2, paddingHorizontal: 6, marginBottom: 7, fontSize: 8, fontWeight: 500, lineHeight: 1.3 },
                level === "high" ? { color: REPORT.onDanger, backgroundColor: RISK.high.fill } : { color: RISK[level].text, backgroundColor: level === "medium" ? C.paper : RISK[level].tint }]}>
                {level === "unknown" ? d.report.tabVerdict.insufficient : d.level[level]}
              </Text>
              <Text style={s.h1}>{headline.title}</Text>
              {headline.rest && <Text style={{ marginTop: 4 }}>{headline.rest}</Text>}
            </View>
            {summary.score !== null && (
              <Text style={{ fontSize: 34, fontWeight: 600, lineHeight: 1, letterSpacing: -1 }}>
                {summary.score}
                <Text style={{ fontSize: 9, fontWeight: 500, letterSpacing: 0 }}>{" "}{d.report.outOf}</Text>
              </Text>
            )}
          </View>
          {summary.score !== null && <Scale score={summary.score} />}
          {summary.partial && <Text style={s.soft}>{summary.partial}</Text>}
          <View
            style={[
              s.rule,
              { marginTop: 12, paddingTop: 10 },
            ]}
          >
            <Text style={[s.soft, { fontSize: 8, marginBottom: 3 }]}>
              {t.addressLabel}
            </Text>
            <View style={[s.row, { flexWrap: "wrap", columnGap: 6, rowGap: 2 }]}>
              {groups.map((group, index) => (
                <Text key={index} style={[s.mono, { fontSize: 12, letterSpacing: 0.3 }]}>{group}</Text>
              ))}
            </View>
          </View>
        </View>

        {/* что делать: синяя панель вывода, как на странице; совет «сохраните PDF» здесь не нужен — это третий шаг */}
        <View style={{ marginTop: 10, borderRadius: 6, padding: 16, backgroundColor: REPORT.navy, color: REPORT.onNavy }} wrap={false}>
          <Text style={[s.kicker, { color: CONSOLE.inkSoft, marginBottom: 6 }]}>{d.report.adviceTitle}</Text>
          <Text style={{ fontSize: 11.5, fontWeight: 600 }}>{advice.title[0].toUpperCase() + advice.title.slice(1)}</Text>
          {advice.steps.slice(0, 2).map((step, index) => (
            <Text key={step} style={index ? { color: CONSOLE.inkSoft, marginTop: 4 } : { fontFamily: FONT.serif, fontSize: 12, lineHeight: 1.45, marginTop: 4 }}>{step}</Text>
          ))}
        </View>

        <View style={s.section}>
          <Text style={s.h2}>{d.report.coverageTitle}</Text>
          {summary.snapshotId && <Text>{d.report.snapshotId} · <Text style={s.mono}>{summary.snapshotId}</Text></Text>}
          <Text>{d.report.methodologyVersion} · {summary.methodology}</Text>
          <Text>{summary.coverageStatus}</Text>
          <Text style={s.soft}>{summary.historyWindow}</Text>
          {summary.limitedHistory && <Text style={s.soft}>{summary.limitedHistory}</Text>}
          <Text style={[s.soft, { marginTop: 6 }]}>{d.report.sourcesTitle}</Text>
          {summary.sources.map(source => (
            <Text key={source.id} style={[s.soft, { color: source.status === "error" ? RISK.high.text : source.status === "unavailable" ? RISK.medium.text : C.soft, marginTop: 2 }]}>
              <Text style={{ fontWeight: 500 }}>{source.label}</Text> · {source.text}
            </Text>
          ))}
        </View>

        {/* факты: сначала деньги, затем даты — как плитки на странице */}
        <View style={[s.section, s.row, { flexWrap: "wrap", rowGap: 10 }]}>
          {btc ? <>
            <Fact label={d.report.facts.btcIn} value={f.btcIn === undefined ? "—" : fmtUsdt(f.btcIn)} />
            <Fact label={d.report.facts.btcOut} value={f.btcOut === undefined ? "—" : fmtUsdt(f.btcOut)} />
            <Fact label={d.report.facts.btcBalance} value={fmtBalance(f.btcBalance, "BTC", lang)} />
            <Fact label={d.report.facts.confirmedTransactions} value={String(f.confirmedTransactions ?? "—")} />
          </> : <>
            <Fact label={d.report.facts.usdtIn} value={usdtTotals ? fmtUsdt(f.usdtIn) : "—"} />
            <Fact label={d.report.facts.usdtOut} value={usdtTotals ? fmtUsdt(f.usdtOut) : "—"} />
            <Fact label={d.report.facts.usdtBalance} value={fmtBalance(f.usdtBalance, "USDT", lang)} />
            <Fact label={d.report.facts.trxBalance} value={fmtBalance(f.trxBalance, "TRX", lang)} />
            <Fact label={d.report.facts.activatedAt} value={fmtDate(f.activatedAt)} />
          </>}
          <Fact label={d.report.facts.firstSeen} value={fmtDate(f.windowFrom)} />
          <Fact label={d.report.facts.lastSeen} value={fmtDate(f.lastSeen)} />
        </View>
        {/* находки */}
        <View style={s.section}>
          {/* заголовок не отрывается от первой находки */}
          <View wrap={false}>
            <Text style={s.h2}>{t.findings}</Text>
            {risks[0] ? <FlagRow flag={risks[0]} lang={lang} report={report} />
              : <Text style={s.soft}>{report.complete ? d.report.noFindings : d.verdict.insufficient}</Text>}
          </View>
          {risks.slice(1).map((fl) => <FlagRow key={fl.code} flag={fl} lang={lang} report={report} />)}
          {notes.length > 0 && (
            <View style={{ marginTop: 10 }}>
              <Text style={[s.soft, { fontSize: 8.5, marginBottom: 4 }]}>
                {t.notes}
              </Text>
              {notes.map((fl) => (
                <FlagRow key={fl.code} flag={fl} lang={lang} report={report} />
              ))}
            </View>
          )}
        </View>

        {/* кто стоит за адресом */}
        {report.entity ? (
          <EntityBlock
            entity={report.entity}
            address={report.address}
            lang={lang}
          />
        ) : report.watchlist ? (
          <View style={s.section} wrap={false}>
            <Text style={s.h2}>{t.entity}</Text>
            <Text style={s.soft}>{d.entity.noOwner}</Text>
          </View>
        ) : null}

        {summary.keyTransactions.length > 0 && (
          <View style={s.section} wrap={false}>
            <Text style={s.h2}>{d.report.keyTransactions}</Text>
            {summary.keyTransactions.map(tx => (
              <View key={tx.href} wrap={false} style={[s.row, { justifyContent: "space-between", gap: 8, paddingVertical: 3 }]}>
                <Link src={tx.href} style={[s.mono, { color: C.link, textDecoration: "underline", fontSize: 7.5 }]}>{tx.txId}</Link>
                {tx.timestamp && <Text style={[s.soft, { fontSize: 7.5 }]}>{fmtDate(tx.timestamp)}</Text>}
              </View>
            ))}
          </View>
        )}

        {/* карта связей */}
        {(report.counterparties.length > 0 || report.entity) && (
          <View style={s.section} wrap={false}>
            <Text style={s.h2}>{t.graph}</Text>
            <GraphSvg graph={buildGraph(report)} />
            <Text style={[s.soft, { fontSize: 7.5, marginTop: 4 }]}>{t.graphLegend}</Text>
          </View>
        )}

        {/* контрагенты */}
        <View style={s.section}>
          <Text style={s.h2} minPresenceAhead={70}>{t.counterparties}</Text>
          {report.counterparties.length === 0 ? (
            <Text style={s.soft}>{summary.noCounterparties}</Text>
          ) : (
            <View>
              {/* fixed: шапка повторяется на каждой странице таблицы */}
              <View
                fixed
                style={[
                  s.row,
                  {
                    borderBottomWidth: 0.75,
                    borderBottomColor: C.rule,
                    paddingBottom: 4,
                    fontSize: 7.5,
                    color: C.soft,
                  },
                ]}
              >
                <Text style={{ width: "44%" }}>{d.report.table.address}</Text>
                <Text style={{ width: "15%", textAlign: "right" }}>
                  {btc ? (lang === "ru" ? "Получено BTC" : "Received BTC") : d.report.table.received}
                </Text>
                <Text style={{ width: "15%", textAlign: "right" }}>
                  {btc ? (lang === "ru" ? "Отправлено BTC" : "Sent BTC") : d.report.table.sent}
                </Text>
                <Text style={{ width: "10%", textAlign: "right" }}>
                  {d.report.table.txCount}
                </Text>
                <Text style={{ width: "16%", textAlign: "right" }}>
                  {d.report.table.last}
                </Text>
              </View>
              {report.counterparties.map((c) => (
                <View
                  key={c.address}
                  wrap={false}
                  style={[
                    s.row,
                    {
                      borderBottomWidth: 0.5,
                      borderBottomColor: C.rule,
                      paddingVertical: 4,
                      alignItems: "center",
                    },
                  ]}
                >
                  <View style={{ width: "44%" }}>
                    <Text style={[s.mono, { fontSize: 7.6 }]}>{c.address}</Text>
                    {c.serviceLabels?.length ? <Text style={s.soft}>{c.serviceLabels.join("; ")}</Text> : null}
                    {c.blacklistStatus && <Text style={s.soft}>{d.blacklistStatus[c.blacklistStatus]}</Text>}
                    {c.flags.length > 0 && (
                      <Text
                        style={{ fontSize: 7, color: RISK.high.text, marginTop: 1 }}
                      >
                        {[
                          c.flags.includes("OFAC_SDN") &&
                            t.ofacTag(c.ofacName ?? "SDN"),
                          c.flags.includes("USDT_FROZEN") && t.frozenTag,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                    )}
                  </View>
                  <Text style={{ width: "15%", textAlign: "right" }}>
                    {(btc ? c.btcIn : c.inUsdt) ? fmtUsdt((btc ? c.btcIn : c.inUsdt)!) : "—"}
                  </Text>
                  <Text style={{ width: "15%", textAlign: "right" }}>
                    {(btc ? c.btcOut : c.outUsdt) ? fmtUsdt((btc ? c.btcOut : c.outUsdt)!) : "—"}
                  </Text>
                  <Text style={{ width: "10%", textAlign: "right" }}>
                    {c.txCount}
                  </Text>
                  <Text
                    style={{ width: "16%", textAlign: "right", color: C.soft }}
                  >
                    {fmtDate(c.lastSeen)}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>

        {/* Personal list matches are never printed: a PDF leaves the account, the labels must not (also for saved reports that hold them). */}
        <View style={s.section} wrap={false}>
          <Text style={s.h2}>{t.methodTitle}</Text>
          <Text style={s.soft}>{btc ? (lang === "ru" ? "Проверка санкционных и сервисных списков. Анализ последних 50 подтверждённых транзакций Bitcoin. Общие входы не считаются доказательством владения. Контрагенты агрегируются только при одном адресе входа." : "Sanctions and service-list screening. Latest 50 confirmed Bitcoin transactions. Shared inputs do not establish ownership. Counterparties are aggregated only for single-input-address transactions.") : t.method}</Text>
          {scoringNote && <Text style={s.soft}>{scoringNote}</Text>}
        </View>

        {/* подлинность */}
        <View
          style={[
            s.section,
            s.box,
            { backgroundColor: C.band, padding: 12 },
          ]}
          wrap={false}
        >
          <Text style={{ fontWeight: 600, marginBottom: 4 }}>
            {t.authTitle}
          </Text>
          <Text style={s.soft}>{t.authHash}</Text>
          <Text style={[s.mono, { fontSize: 7.5, marginTop: 2 }]}>
            {meta.reportHash}
          </Text>
          <Text style={[s.soft, { marginTop: 6 }]}>
            {t.authLink}{" "}
            <Link src={meta.onlineUrl} style={{ color: C.link }}>
              {meta.onlineUrl}
            </Link>
          </Text>
        </View>

        <Text style={[s.soft, { fontSize: 7.5, marginTop: 16 }]}>
          {d.site.disclaimer}
        </Text>
      </Page>
    </Document>
  );
}

/** Знак и имя для колонтитула всех документов, как `BrandMark` и `BrandName` на сайте. */
export function BrandLine() {
  const line = { stroke: C.ink, strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <View style={[s.row, { alignItems: "center", gap: 6 }]}>
      <Svg width={11} height={11} viewBox="0 0 24 24">
        {MARK_NODES.map(([cx, cy], index) => <Circle key={index} cx={cx} cy={cy} r={2.5} fill={index === 3 ? REPORT.signal : "none"} {...line} />)}
        <Path d={MARK_LINKS} fill="none" {...line} />
      </Svg>
      <Svg width={37.6} height={5.6} viewBox={`${WORDMARK_BOX.x} ${WORDMARK_BOX.y} ${WORDMARK_BOX.width} ${WORDMARK_BOX.height}`}><Path d={WORDMARK} fill={C.ink} /></Svg>
    </View>
  );
}

/** Шкала 0–100, как `RiskScale` на странице: серая, жёлтая и красная зоны, отметка на балле. */
function Scale({ score }: { score: number }) {
  return (
    <View style={{ marginTop: 14, height: 12 }}>
      <View style={[s.row, { position: "absolute", top: 4, left: 0, right: 0, height: 4, gap: 1.5, borderRadius: 2, overflow: "hidden" }]}>
        <View style={{ flex: 35, backgroundColor: REPORT.lineStrong }} />
        <View style={{ flex: 35, backgroundColor: RISK.medium.fill }} />
        <View style={{ flex: 30, backgroundColor: RISK.high.fill }} />
      </View>
      <View style={{ position: "absolute", top: 0, left: `${Math.min(99, Math.max(1, score))}%`, marginLeft: -3.5, width: 7, height: 12,
        borderRadius: 3, borderWidth: 1.5, borderColor: C.paper, backgroundColor: C.ink }} />
    </View>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ width: "25%", paddingRight: 8, justifyContent: "space-between" }}>
      <Text style={[s.soft, { fontSize: 7.5 }]}>{label}</Text>
      <Text style={{ fontSize: 12, fontWeight: 500, marginTop: 1 }}>
        {value}
      </Text>
    </View>
  );
}

function FlagRow({ flag, lang, report }: { flag: RiskFlag; lang: Lang; report: RiskReport }) {
  const d = getDict(lang);
  const txt = flagText(flag, lang, report.chain);
  const evidence = riskEvidenceItems(flag, report, lang);
  const shown = evidence.slice(0, 4);
  const sevColor = SEV[flag.severity];
  return (
    <View
      wrap={false}
      style={[
        s.row,
        {
          gap: 8,
          paddingVertical: 6,
          borderBottomWidth: 0.5,
          borderBottomColor: C.rule,
        },
      ]}
    >
      <View
        style={{
          width: 7,
          height: 7,
          borderRadius: 3.5,
          marginTop: 3.5,
          backgroundColor: flag.severity === "info" ? C.paper : sevColor,
          borderWidth: flag.severity === "info" ? 1 : 0,
          borderColor: C.soft,
        }}
      />
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: 600 }}>
          {txt.title}
          <Text style={{ fontWeight: 400, color: C.soft, fontSize: 8 }}>
            {"   "}
            {d.severity[flag.severity]} · {d.sourceLabel[flag.source]}
          </Text>
        </Text>
        {txt.detail && (
          <Text style={[s.soft, { marginTop: 1.5 }]}>{txt.detail}</Text>
        )}
        {shown.map(({ label, href }, index) => (
          <Text key={index} style={[s.soft, { marginTop: 1.5 }]}>
            {href ? <Link src={href} style={{ color: C.link }}>{label}</Link> : label}
          </Text>
        ))}
        {evidence.length > shown.length && <Text style={s.soft}>
          {lang === "ru" ? "Остальные основания в онлайн-отчёте" : "More evidence in the online report"} · +{evidence.length - shown.length}
        </Text>}
      </View>
    </View>
  );
}

/* ---------- кто стоит за адресом ---------- */

function EntityBlock({
  entity,
  address,
  lang,
}: {
  entity: EntityProfile;
  address: string;
  lang: Lang;
}) {
  const d = getDict(lang);
  const t = d.entity;
  const topics = entity.topics.map((x) => t.topics[x]).filter(Boolean);
  const wallets = entity.wallets.filter((w) => w.address !== address);
  const facts = [
    entity.countries.length
      ? [
          t.countries,
          entity.countries.map((c) => countryName(c, lang)).join(", "),
        ]
      : null,
    entity.birthDate ? [t.born, entity.birthDate.slice(0, 10)] : null,
    entity.incorporationDate
      ? [t.founded, entity.incorporationDate.slice(0, 10)]
      : null,
    entity.aliases.length
      ? [t.aliases, entity.aliases.slice(0, 4).join(" · ")]
      : null,
  ].filter((x): x is string[] => Boolean(x));

  return (
    <View style={s.section}>
      {/* заголовок не отрывается от карточки */}
      <View wrap={false}>
        <Text style={s.h2}>{d.pdf.entity}</Text>
        <View style={[s.box, { backgroundColor: C.band, padding: 12 }]}>
          <Text style={[s.soft, { fontSize: 8 }]}>
            {t.type[entity.schema] ?? entity.schema}
          </Text>
          <Text style={{ fontSize: 13, fontWeight: 600, marginTop: 2 }}>
            {entity.name}
          </Text>
          {topics.length > 0 && (
            <Text style={{ color: RISK.high.text, fontSize: 8.5, marginTop: 3 }}>
              {topics.join(" · ")}
            </Text>
          )}
          {facts.map(([k, v]) => (
            <Text key={k} style={{ marginTop: 4 }}>
              <Text style={s.soft}>{k}: </Text>
              {v}
            </Text>
          ))}
        </View>
      </View>

      {entity.sanctions.length > 0 && (
        <View style={{ marginTop: 10 }}>
          <Text style={{ fontWeight: 600, marginBottom: 3 }}>
            {t.sanctionsTitle(entity.sanctions.length)}
          </Text>
          {entity.sanctions.slice(0, 10).map((x, i) => (
            <View
              key={i}
              wrap={false}
              style={[
                s.row,
                {
                  justifyContent: "space-between",
                  paddingVertical: 2.5,
                  borderBottomWidth: 0.5,
                  borderBottomColor: C.rule,
                },
              ]}
            >
              <Text style={{ width: "62%" }}>
                {x.authority ??
                  (x.country ? countryName(x.country, lang) : "—")}
                {x.country && x.authority ? (
                  <Text style={s.soft}> · {countryName(x.country, lang)}</Text>
                ) : null}
              </Text>
              <Text style={[s.soft, { width: "38%", textAlign: "right" }]}>
                {[
                  x.program,
                  x.listingDate && `${t.since} ${x.listingDate.slice(0, 10)}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            </View>
          ))}
          {entity.sanctions.length > 10 && (
            <Text style={[s.soft, { fontSize: 8 }]}>
              {t.more(entity.sanctions.length - 10)}
            </Text>
          )}
        </View>
      )}

      {entity.links.length > 0 && (
        <View style={{ marginTop: 10 }} wrap={false}>
          <Text style={{ fontWeight: 600, marginBottom: 3 }}>
            {t.linksTitle(entity.links.length)}
          </Text>
          {entity.links.slice(0, 12).map((l) => (
            <Text
              key={`${l.entity.id}${l.kind}${l.direction}`}
              style={{ marginTop: 1.5 }}
            >
              <Text style={s.soft}>{t.link[l.kind][l.direction]}: </Text>
              {l.entity.name}
              {l.kind === "other" && l.role ? (
                <Text style={s.soft}> ({l.role})</Text>
              ) : null}
            </Text>
          ))}
        </View>
      )}

      {wallets.length > 0 && (
        <View style={{ marginTop: 10 }} wrap={false}>
          <Text style={{ fontWeight: 600, marginBottom: 3 }}>
            {t.walletsTitle(wallets.length)}
          </Text>
          {wallets.slice(0, 10).map((w) => (
            <Text
              key={w.address}
              style={[s.mono, { fontSize: 7.6, marginTop: 1 }]}
            >
              {w.address}
              {w.currency ? `  ${w.currency}` : ""}
            </Text>
          ))}
        </View>
      )}

      <Text style={[s.soft, { fontSize: 7.5, marginTop: 8 }]}>
        {t.note} {entity.url}
      </Text>
    </View>
  );
}

/* ---------- карта связей: та же раскладка, что на сайте ---------- */

const G = GRAPH.report;

/**
 * Узел адреса в документе — как на холсте (graph-canvas-style.ts): кошелёк — серый круг, сервис — синий скруглённый
 * квадрат, санкции и заморозка — красная заливка с кольцом, риск — обводка; у проверяемого адреса кольцо цвета текста.
 */
export function AddressNode({ x, y, r, gap = 2.4, checked, risk, category }: {
  x: number; y: number; r: number; gap?: number; checked: boolean; risk: NodeRisk; category?: CounterpartyCategory;
}) {
  const critical = category === "ofac" || category === "frozen";
  const look = {
    fill: critical ? G.critical : category === "service" ? G.service : G.nodeFill,
    stroke: critical ? G.critical : risk === "high" ? G.riskHigh : risk === "medium" ? G.riskMedium : category === "service" ? G.serviceBorder : G.nodeBorder,
    strokeWidth: critical || risk === "high" || risk === "medium" ? 1.6 : 0.8,
  };
  return <>
    {(checked || critical) && <Circle cx={x} cy={y} r={r + gap} fill="none" stroke={critical ? G.riskHigh : G.root} strokeWidth={1} />}
    {category === "service" ? <Rect x={x - r} y={y - r} width={2 * r} height={2 * r} rx={r * 0.4} ry={r * 0.4} {...look} /> : <Circle cx={x} cy={y} r={r} {...look} />}
  </>;
}

/**
 * Подпись узла: под ним; если её пересечёт линия к соседу — над ним; если линии с обеих сторон — ниже стрелки.
 * Белая подложка шириной в текст: линия не идёт по буквам. height — высота рисунка, r — радиус узла с кольцом.
 */
export function NodeCaption({ x, y, r, height, size, bold = false, peers, children: text }: {
  x: number; y: number; r: number; height: number; size: number; bold?: boolean; peers: { x: number; y: number }[]; children: string;
}) {
  const half = captionWidth(text, size) / 2 + 2;
  const crossed = (side: 1 | -1) => peers.some(peer => (peer.y - y) * side > r && Math.abs((peer.x - x) / (peer.y - y)) * r < half);
  const place = !crossed(1) ? { top: y + r + 1 } : !crossed(-1) ? { bottom: height - y + r + 2 } : { top: y + r + 7 };
  return <View style={{ position: "absolute", left: x - CAPTION / 2, width: CAPTION, alignItems: "center", ...place }}>
    <Text style={{ textAlign: "center", paddingHorizontal: 1.5, backgroundColor: C.paper, fontSize: size, fontWeight: bold ? 500 : 400,
      fontFamily: [FONT.mono, FONT.sans], color: C.ink }}>{text}</Text>
  </View>;
}
const CAPTION = 90;
/** Знак моноширинного шрифта занимает 0,6 кегля; длинная подпись переносится на вторую строку. */
export const captionWidth = (text: string, size: number) => Math.min(CAPTION, text.length * size * 0.6);

/** Главная метка каждого адреса графа: санкции, затем заморозка, затем сервис. */
export function graphCategories(graph: ReportGraph): Map<string, CounterpartyCategory> {
  const found = observationsByPeer(graph.categoryObservations ?? []);
  return new Map([...found].flatMap(([id, items]) => {
    const category = categoryPriority.find(key => items.some(item => item.category === key));
    return category ? [[id, category] as const] : [];
  }));
}

type PrintNode = { x: number; y: number; radius: number };

function HypothesisArrow({ from, to, width, height }: { from: PrintNode; to: PrintNode; width: number; height: number }) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  if (distance <= from.radius + to.radius) return null;
  // Bend away from the direct transfer. Keep the control point inside the printable canvas.
  const bend = Math.min(48, distance / 3);
  const cx = Math.max(3, Math.min(width - 3, (from.x + to.x) / 2 - (to.y - from.y) / distance * bend));
  const cy = Math.max(3, Math.min(height - 3, (from.y + to.y) / 2 + (to.x - from.x) / distance * bend));
  const startLength = Math.hypot(cx - from.x, cy - from.y);
  const endLength = Math.hypot(to.x - cx, to.y - cy);
  if (!startLength || !endLength) return null;
  const startX = from.x + (cx - from.x) / startLength * from.radius;
  const startY = from.y + (cy - from.y) / startLength * from.radius;
  const dx = (to.x - cx) / endLength;
  const dy = (to.y - cy) / endLength;
  const tipX = to.x - dx * to.radius;
  const tipY = to.y - dy * to.radius;
  const baseX = tipX - dx * 6;
  const baseY = tipY - dy * 6;
  const ink = G.path;
  return <>
    <Path d={`M ${startX} ${startY} Q ${cx} ${cy} ${tipX} ${tipY}`} fill="none" stroke={ink} strokeWidth={1.25} strokeDasharray="4,3" />
    <Path d={`M ${baseX - dy * 3} ${baseY + dx * 3} L ${tipX} ${tipY} L ${baseX + dy * 3} ${baseY - dx * 3}`}
      fill="none" stroke={ink} strokeWidth={1.4} />
  </>;
}

export function GraphSvg({ graph: snapshot, maxHeight, annotations = [], connectionColors }: { graph: ReportGraph; maxHeight?: number; annotations?: CaseAnnotation[]; connectionColors?: ConnectionColors }) {
  const remaining = rankTronCounterparties(snapshot).slice(TRON_VISIBLE_COUNTERPARTIES);
  const graph = visibleTronGraph(snapshot, new Set(remaining.map(item => item.id)));
  const W = 507; // ширина колонки A4 минус поля
  const positioned = [...graph.nodes, ...annotations];
  const fitCase = maxHeight !== undefined && positioned.length > 0;
  const minX = fitCase ? Math.min(...positioned.map(node => node.x)) : 0;
  const maxX = fitCase ? Math.max(...positioned.map(node => node.x)) : graph.width;
  const minY = fitCase ? Math.min(...positioned.map(node => node.y)) : 0;
  const maxY = fitCase ? Math.max(...positioned.map(node => node.y)) : graph.height;
  const width = maxX - minX;
  const height = maxY - minY;
  // Fixed print margins accommodate endpoint labels and curved arrows even on a very wide graph.
  const padX = fitCase ? (graph.nodes.some(node => node.type === "entity") ? 78 : 48) : 0;
  const padY = fitCase ? 36 : 0;
  const k = Math.min((W - 2 * padX) / Math.max(1, width), ((maxHeight ?? Infinity) - 2 * padY) / Math.max(1, height),
    fitCase ? 2 : Infinity);
  const H = Math.max(annotations.length ? 28 : 0, height * k + 2 * padY);
  const offsetX = (W - width * k) / 2;
  const offsetY = (H - height * k) / 2;
  const pos = new Map(
    graph.nodes.map(n => [n.id, { x: (n.x - minX) * k + offsetX, y: (n.y - minY) * k + offsetY, radius: n.type === "address" ? 13 : 8 }]),
  );
  const hypotheses = new Map<string, { from: PrintNode; to: PrintNode }>();
  for (const { hypothesis } of annotations) {
    if (!hypothesis) continue;
    const from = pos.get("a:" + hypothesis.from);
    const to = pos.get("a:" + hypothesis.to);
    if (from && to) hypotheses.set(hypothesis.from + ":" + hypothesis.to, { from, to });
  }
  const markers = annotations.map(({ id, x, y }) => ({ id,
    x: Math.max(10, Math.min(W - 10, (x - minX) * k + offsetX)),
    y: Math.max(10, Math.min(H - 10, (y - minY) * k + offsetY)),
  }));
  const maxVol = Math.max(1, ...graph.edges.map((e) => e.volume ?? 0));
  const categories = graphCategories(graph);

  return (
    <View style={[s.box, { marginTop: 2 }]}>
      <Svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        {graph.edges.map((e) => {
          const a = pos.get(e.source)!;
          const b = pos.get(e.target)!;
          const owner = e.kind === "owner";
          if (e.kind === "transfer") {
            const length = Math.hypot(b.x - a.x, b.y - a.y);
            if (length === 0) return null;
            const dx = (b.x - a.x) / length;
            const dy = (b.y - a.y) / length;
            const offset = graph.edges.some(reverse => reverse.kind === "transfer" && reverse.source === e.target && reverse.target === e.source) ? 3 : 0;
            const buffer = graph.nodes.find(node => node.id === e.target)?.type === "address" ? 13 : 8;
            const tipX = b.x - dx * buffer - dy * offset;
            const tipY = b.y - dy * buffer + dx * offset;
            const baseX = tipX - dx * 5;
            const baseY = tipY - dy * 5;
            const color = connectionColors?.[connectionColorKey(e) ?? ""] ?? (e.direction === "in" ? G.edge : G.outflow);
            return (
              <Fragment key={e.id}>
                <Line x1={a.x - dy * offset} y1={a.y + dx * offset} x2={baseX} y2={baseY}
                  stroke={color} strokeWidth={0.8 + 1.7 * Math.sqrt((e.volume ?? 0) / maxVol)} />
                <Polygon points={`${tipX},${tipY} ${baseX - dy * 2.5},${baseY + dx * 2.5} ${baseX + dy * 2.5},${baseY - dx * 2.5}`} fill={color} />
              </Fragment>
            );
          }
          return (
            <Line
              key={e.id}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={owner ? G.entity : G.nodeBorder}
              strokeWidth={
                e.volume
                  ? 0.6 + 2.4 * Math.sqrt(e.volume / maxVol)
                  : owner
                    ? 1.4
                    : 0.8
              }
              strokeDasharray={owner ? "3,2" : undefined}
            />
          );
        })}
        {Array.from(hypotheses, ([key, ends]) => <HypothesisArrow key={key} from={ends.from} to={ends.to} width={W} height={H} />)}
        {graph.nodes.map((n) => {
          const p = pos.get(n.id)!;
          if (n.type === "entity") {
            const w = Math.min(150, 14 + n.label.length * 4.2);
            return (
              <Rect
                key={n.id}
                x={p.x - w / 2}
                y={p.y - 9}
                width={w}
                height={18}
                rx={4}
                ry={4}
                fill={C.paper}
                stroke={n.risk === "high" ? G.riskHigh : G.entity}
                strokeWidth={1.2}
              />
            );
          }
          const checked = n.type === "address";
          return <AddressNode key={n.id} x={p.x} y={p.y} r={checked ? 10 : 6} checked={checked} risk={n.risk} category={categories.get(n.id)} />;
        })}
        {markers.map(({ id, x, y }) => <Circle key={id} cx={x} cy={y} r={9} fill={G.note} stroke={G.noteBorder} strokeWidth={1} />)}
      </Svg>
      {markers.map(({ id, x, y }, index) => <Text key={id} style={{ position: "absolute", left: x - 9, top: y - 4,
        width: 18, textAlign: "center", fontSize: 6.8, fontWeight: 600, color: C.ink }}>A{index + 1}</Text>)}
      {/* подписи — обычным текстом поверх SVG, чтобы работали шрифты с кириллицей */}
      {graph.nodes.map((n) => {
        const { x, y, radius } = pos.get(n.id)!;
        if (n.type !== "entity") return <NodeCaption key={`t${n.id}`} x={x} y={y} r={radius} height={H} size={6.2} bold={n.type === "address"}
          peers={graph.edges.flatMap(e => e.source === n.id ? pos.get(e.target)! : e.target === n.id ? pos.get(e.source)! : [])}>{n.label}</NodeCaption>;
        const w = Math.min(150, 14 + n.label.length * 4.2);
        return (
          <Text key={`t${n.id}`} style={{ position: "absolute", left: x - w / 2, top: y - 5, width: w, textAlign: "center", fontSize: 6.6, fontWeight: 600, color: C.ink }}>
            {n.label}
          </Text>
        );
      })}
    </View>
  );
}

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
  countryName,
  flagText,
  reportPresentation,
  riskEvidenceItems,
  reportScoringNote,
  usdtTotalsAvailable,
  verdictText,
} from "@/lib/i18n/report";
import { buildGraph, rankTronCounterparties, TRON_VISIBLE_COUNTERPARTIES, visibleTronGraph, type ReportGraph } from "@/lib/risk/graph";
import type {
  EntityProfile,
  RiskFlag,
  RiskLevel,
  RiskReport,
  Severity,
} from "@/lib/risk/types";
import { BRAND } from "@/lib/site/config";
import { FONT, GRAPH, PALETTE, RISK } from "@/lib/ui/palette";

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
  family: FONT.display,
  fonts: [
    { src: path.join(FONT_DIR, "CormorantGaramond-500.ttf"), fontWeight: 500 },
    { src: path.join(FONT_DIR, "CormorantGaramond-600.ttf"), fontWeight: 600 },
  ],
});
Font.register({
  family: FONT.mono,
  fonts: [
    { src: path.join(FONT_DIR, "JetBrainsMono-400.ttf"), fontWeight: 400 },
    { src: path.join(FONT_DIR, "JetBrainsMono-500.ttf"), fontWeight: 500 },
  ],
});
// не переносить слова по слогам — адреса и суммы должны оставаться целыми
Font.registerHyphenationCallback((word) => [word]);
// Inter и Cormorant собирают кириллицу из латинских глифов. Если подмножество шрифта встречает такой глиф
// раньше самой латинской буквы, fontkit запоминает его без кода символа, и в следующих PDF процесса буква
// пропадает при копировании и поиске. Один проход по символам шрифта (латиница первой) это исключает.
// Области частного использования пропускаем: через них шрифт отдаёт альтернативные глифы, их коды задаёт вёрстка.
const privateUse = (code: number) => (code >= 0xe000 && code <= 0xf8ff) || code >= 0xf0000;
for (const [fontFamily, weights] of [[FONT.sans, [400, 500, 600]], [FONT.display, [500, 600]], [FONT.mono, [400, 500]]] as const) {
  for (const fontWeight of weights) {
    const source = Font.getFont({ fontFamily, fontWeight });
    source.load().then(() => {
      const font = source.data;
      const codes = font?.characterSet?.filter((code: number) => code >= 32 && !privateUse(code));
      if (codes) font?.glyphsForString(String.fromCodePoint(...codes));
    }).catch(() => {}); // ошибку чтения шрифта покажет сама отрисовка PDF
  }
}

/* ---------- палитра сайта (src/lib/ui/palette.ts) ---------- */
const C = {
  paper: PALETTE.surface,
  ink: PALETTE.ink,
  soft: PALETTE.inkSoft,
  rule: PALETTE.rule,
  band: PALETTE.surface2,
  link: PALETTE.ink,
};
// fill — точки, полосы и подложки; text — подписи на светлом фоне.
const LEVEL: Record<RiskLevel, { fill: string; tint: string; text: string }> = {
  low: RISK.low,
  medium: RISK.medium,
  high: RISK.high,
};
const SEV: Record<Severity, string> = {
  high: RISK.high.fill,
  medium: RISK.medium.fill,
  low: C.soft,
  info: C.soft,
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
  h1: { fontFamily: FONT.display, fontSize: 24, fontWeight: 600, lineHeight: 1.1 },
  h2: { fontSize: 11.5, fontWeight: 600, marginBottom: 8 },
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
  const lvl = LEVEL[report.verdict === "insufficient" ? "medium" : report.level];
  const summary = reportPresentation(report, lang, meta.savedSnapshotId);
  const { risks, notes } = summary;
  const scoringNote = reportScoringNote(report, lang);
  const f = report.facts;
  const usdtTotals = usdtTotalsAvailable(report);
  const groups = report.address.match(/.{1,4}/g) ?? [report.address];
  const shortId = (summary.snapshotId ?? meta.reportHash).slice(0, 12).toUpperCase();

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
          <View style={[s.row, { alignItems: "center", gap: 6 }]}>
            <BrandMark />
            <Text style={{ fontWeight: 600, color: C.ink }}>{BRAND.name[lang]}</Text>
          </View>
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

        {/* вердикт */}
        <View
          style={{
            marginTop: 10,
            backgroundColor: lvl.tint,
            borderRadius: 6,
            padding: 16,
          }}
        >
          <View
            style={[
              s.row,
              {
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: 16,
              },
            ]}
          >
            <Text style={[s.h1, { flex: 1 }]}>{verdictText(report, lang)}</Text>
            {summary.score !== null && <View style={{ alignItems: "flex-end", width: 110 }}>
              <Text style={{ color: lvl.text, fontWeight: 600, fontSize: 10 }}>
                {d.level[report.level]}
              </Text>
              <Text style={{ fontFamily: FONT.display, fontSize: 32, fontWeight: 600, lineHeight: 1.1, marginTop: 2 }}>
                {summary.score}
                <Text style={{ fontFamily: FONT.sans, fontSize: 9, fontWeight: 400, color: C.soft }}>
                  {" "}
                  {d.report.outOf}
                </Text>
              </Text>
            </View>}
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

        {/* факты */}
        <View style={[s.section, s.row, { flexWrap: "wrap", rowGap: 10 }]}>
          {!btc && <Fact label={d.report.facts.activatedAt} value={fmtDate(f.activatedAt)} />}
          <Fact label={d.report.facts.firstSeen} value={fmtDate(f.windowFrom)} />
          <Fact label={d.report.facts.lastSeen} value={fmtDate(f.lastSeen)} />
          {btc ? <>
            <Fact label={lang === "ru" ? "Баланс BTC" : "BTC balance"} value={fmtBalance(f.btcBalance, "BTC", lang)} />
            <Fact label={lang === "ru" ? "Подтверждённых транзакций" : "Confirmed transactions"} value={String(f.confirmedTransactions ?? "—")} />
            <Fact label={lang === "ru" ? "Получено BTC" : "BTC received"} value={f.btcIn === undefined ? "—" : fmtUsdt(f.btcIn)} />
            <Fact label={lang === "ru" ? "Отправлено BTC (с комиссией)" : "BTC sent (including fees)"} value={f.btcOut === undefined ? "—" : fmtUsdt(f.btcOut)} />
          </> : <>
          <Fact
            label={d.report.facts.usdtBalance}
            value={fmtBalance(f.usdtBalance, "USDT", lang)}
          />
          <Fact
            label={d.report.facts.trxBalance}
            value={fmtBalance(f.trxBalance, "TRX", lang)}
          />
          <Fact label={d.report.facts.usdtIn} value={usdtTotals ? fmtUsdt(f.usdtIn) : "—"} />
          <Fact
            label={d.report.facts.usdtOut}
            value={usdtTotals ? fmtUsdt(f.usdtOut) : "—"}
          />
          </>}
        </View>
        {/* находки */}
        <View style={s.section}>
          <Text style={s.h2}>{t.findings}</Text>
          {risks.length === 0 ? (
            <Text style={s.soft}>{report.complete ? d.report.noFindings : d.verdict.insufficient}</Text>
          ) : (
            risks.map((fl) => <FlagRow key={fl.code} flag={fl} lang={lang} report={report} />)
          )}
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
          </View>
        )}

        {/* контрагенты */}
        <View style={s.section} break={report.counterparties.length > 6}>
          <Text style={s.h2}>{t.counterparties}</Text>
          {report.counterparties.length === 0 ? (
            <Text style={s.soft}>{summary.noCounterparties}</Text>
          ) : (
            <View>
              <View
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
            { backgroundColor: C.band, borderRadius: 6, padding: 12 },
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
            <Link src={meta.onlineUrl} style={{ color: C.ink }}>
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

/** Знак Nexus для колонтитула: четыре узла графа, связанные в букву N, как `BrandMark` на сайте. */
function BrandMark() {
  const line = { fill: "none", stroke: PALETTE.ink, strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <Svg width={11} height={11} viewBox="0 0 24 24">
      {[[6, 18], [6, 6], [18, 18], [18, 6]].map(([cx, cy]) => <Circle key={`${cx}:${cy}`} cx={cx} cy={cy} r={2.5} {...line} />)}
      <Path d="M6 15.5 L6 8.5 M7.77 7.77 L16.23 16.23 M18 15.5 L18 8.5" {...line} />
    </Svg>
  );
}

function Scale({ score }: { score: number }) {
  return (
    <View style={{ marginTop: 12, height: 14 }}>
      <View
        style={[
          s.row,
          {
            position: "absolute",
            top: 4,
            left: 0,
            right: 0,
            height: 5,
            borderRadius: 3,
            overflow: "hidden",
          },
        ]}
      >
        <View
          style={{ width: "35%", backgroundColor: RISK.low.fill, opacity: 0.75 }}
        />
        <View
          style={{ width: "35%", backgroundColor: RISK.medium.fill, opacity: 0.75 }}
        />
        <View
          style={{ width: "30%", backgroundColor: RISK.high.fill, opacity: 0.75 }}
        />
      </View>
      <View
        style={{
          position: "absolute",
          top: 0,
          left: `${Math.min(99, Math.max(1, score))}%`,
          marginLeft: -6,
          width: 12,
          height: 13,
          borderRadius: 6.5,
          borderWidth: 2.5,
          borderColor: C.ink,
          backgroundColor: C.paper,
        }}
      />
    </View>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ width: "33.33%" }}>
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
            {href ? <Link src={href}>{label}</Link> : label}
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
        <View style={{ backgroundColor: C.band, borderRadius: 6, padding: 12 }}>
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

const RISK_FILL: Record<string, string> = {
  high: GRAPH.riskHigh,
  medium: GRAPH.riskMedium,
  low: GRAPH.riskLow,
  none: GRAPH.nodeFill,
};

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
  const ink = GRAPH.path;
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

  return (
    <View
      style={{
        borderWidth: 0.75,
        borderColor: C.rule,
        borderRadius: 6,
        marginTop: 2,
      }}
    >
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
            const color = connectionColors?.[connectionColorKey(e) ?? ""] ?? (e.direction === "in" ? GRAPH.edge : GRAPH.selected);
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
              stroke={owner ? GRAPH.riskHigh : GRAPH.nodeFill}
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
                stroke={n.risk === "high" ? GRAPH.riskHigh : GRAPH.entity}
                strokeWidth={1.2}
              />
            );
          }
          const r = n.type === "address" ? 11 : 6;
          return (
            <Circle
              key={n.id}
              cx={p.x}
              cy={p.y}
              r={r}
              fill={RISK_FILL[n.risk]}
              stroke={
                n.type === "address"
                  ? C.ink
                  : n.risk === "high"
                    ? GRAPH.riskHigh
                    : GRAPH.nodeBorder
              }
              strokeWidth={n.type === "address" ? 2 : 0.9}
            />
          );
        })}
        {markers.map(({ id, x, y }) => <Circle key={id} cx={x} cy={y} r={9} fill={RISK.medium.tint} stroke={RISK.medium.fill} strokeWidth={1} />)}
      </Svg>
      {markers.map(({ id, x, y }, index) => <Text key={id} style={{ position: "absolute", left: x - 9, top: y - 4,
        width: 18, textAlign: "center", fontSize: 6.8, fontWeight: 600, color: C.ink }}>A{index + 1}</Text>)}
      {/* подписи — обычным текстом поверх SVG, чтобы работали шрифты с кириллицей */}
      {graph.nodes.map((n) => {
        const p = pos.get(n.id)!;
        const entity = n.type === "entity";
        const w = entity ? Math.min(150, 14 + n.label.length * 4.2) : 90;
        return (
          <Text
            key={`t${n.id}`}
            style={{
              position: "absolute",
              left: p.x - w / 2,
              top: entity ? p.y - 5 : p.y + (n.type === "address" ? 13 : 8),
              width: w,
              textAlign: "center",
              fontSize: entity ? 6.6 : 6.2,
              fontWeight: entity || n.type === "address" ? 600 : 400,
              fontFamily: entity ? FONT.sans : fitCase ? [FONT.mono, FONT.sans] : FONT.mono,
              color: C.ink,
            }}
          >
            {n.label}
          </Text>
        );
      })}
    </View>
  );
}

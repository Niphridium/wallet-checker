import path from "node:path";
import {
  Circle,
  Document,
  Font,
  Line,
  Link,
  Page,
  Rect,
  StyleSheet,
  Svg,
  Text,
  View,
} from "@react-pdf/renderer";
import {
  fmtDate as fmtDateI18n,
  fmtUsdt as fmtUsdtI18n,
  getDict,
  type Lang,
} from "@/lib/i18n";
import {
  countryName,
  flagText,
  sourceNoteText,
  verdictText,
} from "@/lib/i18n/report";
import { buildGraph, type ReportGraph } from "@/lib/risk/graph";
import type {
  EntityProfile,
  RiskFlag,
  RiskLevel,
  RiskReport,
  Severity,
} from "@/lib/risk/types";

/* ---------- шрифты (полные TTF с кириллицей, OFL) ---------- */
const FONT_DIR = path.join(process.cwd(), "assets", "fonts");
Font.register({
  family: "Onest",
  fonts: [
    { src: path.join(FONT_DIR, "Onest-400.ttf"), fontWeight: 400 },
    { src: path.join(FONT_DIR, "Onest-500.ttf"), fontWeight: 500 },
    { src: path.join(FONT_DIR, "Onest-600.ttf"), fontWeight: 600 },
  ],
});
Font.register({
  family: "Mono",
  fonts: [
    { src: path.join(FONT_DIR, "JetBrainsMono-400.ttf"), fontWeight: 400 },
    { src: path.join(FONT_DIR, "JetBrainsMono-500.ttf"), fontWeight: 500 },
  ],
});
// не переносить слова по слогам — адреса и суммы должны оставаться целыми
Font.registerHyphenationCallback((word) => [word]);

/* ---------- палитра «реестр», та же что на сайте ---------- */
const C = {
  paper: "#ffffff",
  ink: "#14213d",
  soft: "#5b6475",
  rule: "#d5dae3",
  band: "#f2f4f7",
  safe: "#1f7a5a",
  warn: "#a96b12",
  danger: "#b42318",
  safeTint: "#e3f1ea",
  warnTint: "#f8eedb",
  dangerTint: "#fbe7e5",
};
const LEVEL: Record<RiskLevel, { color: string; tint: string }> = {
  low: { color: C.safe, tint: C.safeTint },
  medium: { color: C.warn, tint: C.warnTint },
  high: { color: C.danger, tint: C.dangerTint },
};
const SEV: Record<Severity, string> = {
  high: C.danger,
  medium: C.warn,
  low: C.soft,
  info: C.soft,
};

const s = StyleSheet.create({
  page: {
    fontFamily: "Onest",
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
  brand: { flexDirection: "row", alignItems: "flex-end", gap: 2 },
  bar: { width: 3.5, borderRadius: 0.5 },
  h1: { fontSize: 19, fontWeight: 600, lineHeight: 1.2, letterSpacing: -0.2 },
  h2: { fontSize: 11.5, fontWeight: 600, marginBottom: 8 },
  section: { marginTop: 20 },
  rule: { borderTopWidth: 0.75, borderTopColor: C.rule },
  soft: { color: C.soft },
  mono: { fontFamily: "Mono" },
  row: { flexDirection: "row" },
});

const fmtDateTime = (iso: string, lang: Lang) =>
  new Date(iso).toLocaleString(getDict(lang).locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }) + " UTC";

export interface PdfMeta {
  reportHash: string;
  onlineUrl: string;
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
  const risks = report.flags.filter((f) => f.severity !== "info");
  const notes = report.flags.filter((f) => f.severity === "info");
  const f = report.facts;
  const groups = report.address.match(/.{1,4}/g) ?? [report.address];
  const shortId = meta.reportHash.slice(0, 12).toUpperCase();

  return (
    <Document
      title={t.title(report.address)}
      author={d.site.name}
      subject={t.subject}
      language={d.htmlLang}
      creator={d.site.name}
      producer={d.site.name}
    >
      <Page size="A4" style={s.page}>
        {/* колонтитулы на каждой странице */}
        <View style={s.header} fixed>
          <View style={[s.row, { alignItems: "center", gap: 6 }]}>
            <View style={s.brand}>
              <View style={[s.bar, { height: 5, backgroundColor: C.safe }]} />
              <View style={[s.bar, { height: 8, backgroundColor: C.warn }]} />
              <View
                style={[s.bar, { height: 11, backgroundColor: C.danger }]}
              />
            </View>
            <Text style={{ fontWeight: 600, color: C.ink }}>{d.site.name}</Text>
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
          {t.kicker(fmtDateTime(report.generatedAt, lang))}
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
            <View style={{ alignItems: "flex-end", width: 110 }}>
              <Text style={{ color: lvl.color, fontWeight: 600, fontSize: 10 }}>
                {report.verdict === "insufficient" ? d.verdict.insufficient : d.level[report.level]}
              </Text>
              <Text style={{ fontSize: 22, fontWeight: 600, marginTop: 2 }}>
                {report.verdict === "insufficient" ? "—" : report.score}
                <Text style={{ fontSize: 9, fontWeight: 400, color: C.soft }}>
                  {" "}
                  {d.report.outOf}
                </Text>
              </Text>
            </View>
          </View>
          {report.verdict !== "insufficient" && <Scale score={report.score} />}
          {!report.complete && <Text style={s.soft}>{d.report.partial(report.sources.filter((src) => src.status === "error").map((src) => d.sourceName[src.id]).join(", "))}</Text>}
          <View
            style={[
              s.rule,
              { borderTopColor: "#14213d22", marginTop: 12, paddingTop: 10 },
            ]}
          >
            <Text style={[s.soft, { fontSize: 8, marginBottom: 3 }]}>
              {t.addressLabel}
            </Text>
            <Text style={[s.mono, { fontSize: 12, letterSpacing: 0.3 }]}>
              {groups.join("  ")}
            </Text>
          </View>
        </View>

        {/* факты */}
        <View style={[s.section, s.row, { flexWrap: "wrap", rowGap: 10 }]}>
          {!btc && <Fact label={d.report.facts.activatedAt} value={fmtDate(f.activatedAt)} />}
          <Fact label={d.report.facts.firstSeen} value={fmtDate(f.windowFrom)} />
          <Fact label={d.report.facts.lastSeen} value={fmtDate(f.lastSeen)} />
          {btc ? <>
            <Fact label={lang === "ru" ? "Баланс BTC" : "BTC balance"} value={f.btcBalance === undefined ? "—" : fmtUsdt(f.btcBalance)} />
            <Fact label={lang === "ru" ? "Подтверждённых транзакций" : "Confirmed transactions"} value={String(f.confirmedTransactions ?? "—")} />
            <Fact label={lang === "ru" ? "Получено BTC*" : "BTC received*"} value={f.btcIn === undefined ? "—" : fmtUsdt(f.btcIn)} />
            <Fact label={lang === "ru" ? "Отправлено BTC (с комиссией)*" : "BTC sent (including fees)*"} value={f.btcOut === undefined ? "—" : fmtUsdt(f.btcOut)} />
          </> : <>
          <Fact
            label={d.report.facts.usdtBalance}
            value={f.usdtBalance !== undefined ? fmtUsdt(f.usdtBalance) : "—"}
          />
          <Fact
            label={d.report.facts.trxBalance}
            value={f.trxBalance !== undefined ? fmtUsdt(f.trxBalance) : "—"}
          />
          <Fact label={`${d.report.facts.usdtIn}*`} value={report.sources.some((src) => src.id === "onchain" && src.status === "error") ? "—" : fmtUsdt(f.usdtIn)} />
          <Fact
            label={`${d.report.facts.usdtOut}*`}
            value={report.sources.some((src) => src.id === "onchain" && src.status === "error") ? "—" : fmtUsdt(f.usdtOut)}
          />
          </>}
        </View>
        <Text style={[s.soft, { fontSize: 7.5, marginTop: 6 }]}>
          {f.transfersAnalyzed
            ? t.windowNote(
                f.transfersAnalyzed,
                f.windowTruncated,
                fmtDate(f.windowFrom),
                fmtDate(f.windowTo),
              )
            : t.noTransfers}
        </Text>

        {/* находки */}
        <View style={s.section}>
          <Text style={s.h2}>{t.findings}</Text>
          {risks.length === 0 ? (
            <Text style={s.soft}>{t.noFindings}</Text>
          ) : (
            risks.map((fl) => <FlagRow key={fl.code} flag={fl} lang={lang} chain={report.chain} />)
          )}
          {notes.length > 0 && (
            <View style={{ marginTop: 10 }}>
              <Text style={[s.soft, { fontSize: 8.5, marginBottom: 4 }]}>
                {t.notes}
              </Text>
              {notes.map((fl) => (
                <FlagRow key={fl.code} flag={fl} lang={lang} chain={report.chain} />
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
            <Text style={s.soft}>{t.noCounterparties}</Text>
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
                        style={{ fontSize: 7, color: C.danger, marginTop: 1 }}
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

        {/* источники и методика */}
        <View style={s.section} wrap={false}>
          {report.personalMatches?.length ? <View style={{ marginBottom: 16 }}><Text style={s.h2}>{lang === 'ru' ? 'Мои личные списки' : 'My personal lists'}</Text><Text style={s.soft}>{lang === 'ru' ? 'Личные метки не являются официальными санкциями и не меняют общий балл риска.' : 'Personal labels are not official sanctions and do not change the public risk score.'}</Text>{report.personalMatches.map(m=><View key={m.address} style={{ marginTop: 8 }}><Text>{m.label} · {m.category}</Text><Text style={s.soft}>{m.address}</Text><Text>{m.reason}</Text><Text style={s.soft}>{m.source}</Text></View>)}</View> : null}
          <Text style={s.h2}>{t.sources}</Text>
          {report.sources.map((src) => (
            <View
              key={src.id}
              style={[
                s.row,
                {
                  justifyContent: "space-between",
                  paddingVertical: 3,
                  borderBottomWidth: 0.5,
                  borderBottomColor: C.rule,
                },
              ]}
            >
              <Text style={{ fontWeight: 500 }}>{btc && src.id === "onchain" ? "Bitcoin · Blockstream" : d.sourceName[src.id]}</Text>
              <Text
                style={{ color: src.status === "error" ? C.danger : C.soft }}
              >
                {sourceNoteText(src, lang, report.chain, report.generatedAt)}
              </Text>
            </View>
          ))}
        </View>

        <View style={s.section} wrap={false}>
          <Text style={s.h2}>{t.methodTitle}</Text>
          <Text style={s.soft}>{btc ? (lang === "ru" ? "Проверка санкционных и сервисных списков. Анализ последних 50 подтверждённых транзакций Bitcoin. Общие входы не считаются доказательством владения. Контрагенты агрегируются только при одном адресе входа." : "Sanctions and service-list screening. Latest 50 confirmed Bitcoin transactions. Shared inputs do not establish ownership. Counterparties are aggregated only for single-input-address transactions.") : `${t.method} ${d.about.sourceLimits}`}</Text>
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
          style={{ width: "35%", backgroundColor: C.safe, opacity: 0.75 }}
        />
        <View
          style={{ width: "35%", backgroundColor: C.warn, opacity: 0.75 }}
        />
        <View
          style={{ width: "30%", backgroundColor: C.danger, opacity: 0.75 }}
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

function FlagRow({ flag, lang, chain }: { flag: RiskFlag; lang: Lang; chain: RiskReport["chain"] }) {
  const d = getDict(lang);
  const txt = flagText(flag, lang, chain);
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
            <Text style={{ color: C.danger, fontSize: 8.5, marginTop: 3 }}>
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
  high: C.danger,
  medium: C.warn,
  low: C.safe,
  none: "#ffffff",
};

function GraphSvg({ graph }: { graph: ReportGraph }) {
  const W = 507; // ширина колонки A4 минус поля
  const k = W / graph.width;
  const H = graph.height * k;
  const pos = new Map(
    graph.nodes.map((n) => [n.id, { x: n.x * k, y: n.y * k }]),
  );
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
          return (
            <Line
              key={e.id}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={owner ? C.danger : "#b9c0cc"}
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
                fill="#ffffff"
                stroke={n.risk === "high" ? C.danger : C.safe}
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
                    ? C.danger
                    : C.soft
              }
              strokeWidth={n.type === "address" ? 2 : 0.9}
            />
          );
        })}
      </Svg>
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
              fontFamily: entity ? "Onest" : "Mono",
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

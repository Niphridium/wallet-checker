import { Document, Link, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { handoffPresentation, type CaseHandoff } from "@/lib/cases/handoff";
import type { Lang } from "@/lib/i18n";
import "./ReportDocument";

const styles = StyleSheet.create({
  page: { fontFamily: "Onest", fontSize: 10, color: "#14213d", paddingHorizontal: 42, paddingTop: 38, paddingBottom: 44, lineHeight: 1.4 },
  label: { color: "#536379", fontSize: 9, marginBottom: 6 },
  title: { fontSize: 21, fontWeight: 600, marginBottom: 8 },
  heading: { fontSize: 15, fontWeight: 600, marginTop: 15, marginBottom: 7 },
  row: { marginTop: 8, paddingVertical: 6, borderTopWidth: 0.5, borderColor: "#d5dae3" },
  item: { fontWeight: 600, marginBottom: 4 },
  mono: { fontFamily: "Mono", fontSize: 8 },
  link: { fontFamily: "Mono", fontSize: 8, color: "#146346" },
  footer: { position: "absolute", left: 42, right: 42, bottom: 20, color: "#536379", fontSize: 8 },
});
const wrapWords = (word: string) => word.match(/.{1,45}/gu) ?? [word];

export function CaseHandoffDocument({ draft, lang }: { draft: CaseHandoff; lang: Lang }) {
  const details = handoffPresentation(draft, lang);
  const { copy } = details;
  return <Document title={copy.title} language={lang}>
    <Page size="A4" style={styles.page}>
      <Text style={styles.label}>{copy.title}</Text>
      <Text style={styles.title} hyphenationCallback={wrapWords}>{draft.title}</Text>
      <Text>{details.version}</Text>
      <Text style={styles.mono}>{draft.caseId}</Text>
      <Text style={styles.heading} minPresenceAhead={34}>{copy.conclusion}</Text>
      <Text hyphenationCallback={wrapWords}>{draft.conclusion}</Text>
      <Text style={styles.heading} minPresenceAhead={48}>{copy.approval}</Text>
      <Text style={styles.label}>{details.approvedAt} · {draft.approval.id}</Text>
      <Text hyphenationCallback={wrapWords}>{draft.approval.note}</Text>
      {details.accessRevoked && <Text style={styles.label}>{details.accessRevoked}</Text>}
      <Text style={styles.heading} minPresenceAhead={56}>{copy.evidence}</Text>
      {details.evidence.map(item => <View key={item.reference} style={styles.row}>
        <View wrap={false}>
          <Text style={styles.item}>{item.title}</Text>
          {item.addresses && <Text style={styles.mono} hyphenationCallback={wrapWords}>{item.addresses}</Text>}
          <Text style={styles.label}>{item.at} · {item.sourceId}</Text>
          <Link src={item.url} style={styles.link}>{copy.source} {item.reference}</Link>
          {item.risk && <Text hyphenationCallback={wrapWords}>{item.risk}</Text>}
          <Text>{item.coverage}</Text>
        </View>
        {item.transfers.map(tx => <View key={tx.key} wrap={false} style={{ marginTop: 5 }}>
          <Text style={styles.mono} hyphenationCallback={wrapWords}>{tx.addresses}</Text>
          <Text>{tx.amount}{tx.at && ` · ${tx.at}`}</Text>
          <Link style={styles.link} src={tx.url}>{tx.hash}</Link>
        </View>)}
      </View>)}
      <Text fixed style={styles.footer} render={({ pageNumber, totalPages }) => `${draft.caseId} · ${pageNumber} / ${totalPages}`} />
    </Page>
  </Document>;
}

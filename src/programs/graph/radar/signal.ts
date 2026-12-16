import { createHash } from "node:crypto";
import { LIST_CODES, walletKey, type ListCode, type RiseFact, type SignalDraft } from "@/core/signals/model";
import type { RiskReport } from "@/lib/risk/types";
import { untrustedText } from "@/shared/untrusted-text";
import type { RiseReason } from "./rise";

/** Kinds of a rise from the strongest: the first names the rule of the signal, the others are its co-rules. */
const ORDER = ["list", "flag", "level", "score"] as const;

const listCode = (code: string): code is ListCode => (LIST_CODES as readonly string[]).includes(code);

/**
 * The signal of a radar check whose risk rose (ADR-047), without `sourceRef`: the SQL that saves the report adds it. A new list
 * match is strong (`wallet.listed`), a new factor or a higher level medium, a score rise weak (`wallet.risk_changed`). Personal
 * list matches never enter a signal (C-33), so a rise made of them alone sends none. `wallet.new_transfer` does not exist.
 * `baseline` is the saved report the check was compared with.
 */
export function radarSignal(report: RiskReport, rise: RiseReason[] | undefined, baseline: string): SignalDraft | null {
  const reasons = (rise ?? []).flatMap((reason): RiseFact[] => {
    switch (reason.kind) {
      case "list": {
        // The radar's lists are OFAC and the USDT freeze list; a match in another list would be a new factor.
        if (!listCode(reason.code)) return [{ kind: "flag", code: reason.code }];
        // The entry name comes from a public list: untrusted text (C-15), kept as plain text of at most 200 characters.
        const raw = report.flags.find(flag => flag.code === reason.code)?.params.name;
        const name = typeof raw === "string" ? untrustedText(raw, 200) : "";
        return [{ kind: "list", code: reason.code, ...(name && { name }) }];
      }
      case "flag": return [{ kind: "flag", code: reason.code }];
      case "level": return [{ kind: "level", before: reason.before, after: reason.after }];
      case "score": return [{ kind: "score", reference: reason.reference, score: reason.score }];
      case "personal_list": return [];
    }
  });
  if (!reasons.length) return null;
  const kinds = ORDER.filter(kind => reasons.some(reason => reason.kind === kind));
  const rule = (kind: (typeof ORDER)[number]) => ({ code: `monitor.${kind}` as const, version: 1 as const });
  const group = walletKey(report.chain, report.address);
  // The same rise against the same baseline is the same signal (01-core-cases.md, «Конверт сигнала»): the key holds the
  // baseline and the public reasons only, never the time of the check or the owner's personal matches (review of C2, L3).
  const facts = reasons.slice(0, 20).map(reason => reason.kind === "list" ? { kind: reason.kind, code: reason.code } : reason);
  const rose = createHash("sha256").update(JSON.stringify(facts)).digest("hex");
  const score = report.verdict !== "insufficient" && Number.isFinite(report.score) && report.score >= 0 && report.score <= 100 ? report.score : null;
  return {
    v: 1, source: "monitor",
    kind: kinds[0] === "list" ? "wallet.listed" : "wallet.risk_changed",
    rule: rule(kinds[0]), coRules: kinds.slice(1).map(rule),
    severity: kinds[0] === "list" ? "high" : kinds[0] === "score" ? "low" : "medium",
    dataKind: "public", subjects: [group], occurredAt: null,
    detectedAt: new Date(report.generatedAt).toISOString(),
    coverage: { state: "complete", notes: [] },
    dedupeKey: `monitor:${group.slice("wallet:".length)}:${baseline}:${rose}`,
    groupKey: group,
    facts: { level: report.level, score, reasons: reasons.slice(0, 20) },
  };
}

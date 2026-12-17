import { ownerFetch } from "@/lib/api/client";
import { requestDeepChecks, type DeepCheckRun } from "@/lib/cases/deep-check-jobs";
import { chainLabel } from "@/lib/chains/chain";
import type { Lang } from "@/lib/i18n";
import type { Chain } from "@/lib/risk/types";

/** The case a deep check or a trace is opening: a retry with the same input reuses its id and runs. */
export type PendingCase = { key: string; id: string; runs: DeepCheckRun[] };

type CaseCheck = {
  token: string; userId: string; lang: Lang; chain: Chain;
  /** One address for a deep check, sender and recipient for a trace. */
  addresses: string[]; notes: string; trace: boolean;
  /** Called once the case exists, before its checks start: the case can be opened even if they fail. */
  onCase: (id: string) => void;
};

/** A new private case with deep checks of its addresses (spec: «Глубокая — создаст кейс», «Связь двух адресов»). Returns the case id. */
export async function startCaseCheck(pending: { current: PendingCase | null }, { token, userId, lang, chain, addresses, notes, trace, onCase }: CaseCheck) {
  const key = JSON.stringify([userId, addresses, notes]);
  if (pending.current?.key !== key)
    pending.current = { key, id: crypto.randomUUID(), runs: addresses.map(address => ({ address, runId: crypto.randomUUID() })) };
  const { id, runs } = pending.current;
  const ru = lang === "ru";
  const title = trace ? (ru ? "Трассировка" : "Transfer tracing") : (ru ? "Глубокая проверка" : "Deep check");
  const response = await ownerFetch("/api/cases", token, {
    method: "POST", json: { id, addresses, notes, title: `${title} · ${chainLabel(chain)} · ${addresses[0].slice(0, 10)}…` },
  });
  if (!response.ok) throw new Error("case_unavailable");
  onCase(id);
  await requestDeepChecks(`/api/cases/${id}/deep-check/jobs`, token, runs);
  pending.current = null;
  return id;
}

export function caseCheckError(failure: unknown, lang: Lang) {
  const ru = lang === "ru";
  return failure instanceof Error && failure.message === "rate_limit"
    ? (ru ? "Дневной лимит проверок исчерпан. Новые проверки — после 00:00\u00A0UTC." : "The daily check limit is used up. New checks start after 00:00\u00A0UTC.")
    : (ru ? "Анализ не завершился. Можно повторить запуск или открыть созданный кейс, если он уже доступен."
      : "The analysis did not finish. Retry, or open the case if one was created.");
}

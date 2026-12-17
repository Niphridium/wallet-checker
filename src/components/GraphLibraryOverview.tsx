"use client";

import { useEffect, useState } from "react";
import { ownerJson } from "@/lib/api/client";
import { withGraphReturn, type GraphLibrarySearch } from "@/lib/cases/graph-library";
import type { CaseListItem } from "@/lib/cases/model";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";

type Overview = { total: number; recent: number; latest: CaseListItem | null };

export function GraphLibraryOverview({ token, lang, search }: { token: string; lang: Lang; search: GraphLibrarySearch }) {
  const ru = lang === "ru";
  const [data, setData] = useState<Overview>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void ownerJson<Overview>("/api/graphs/overview", token, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [token, attempt]);

  if (failed) return <Notice kind="error" live action={<Button size="sm" onClick={() => { setFailed(false); setAttempt(value => value + 1); }}>
    {ru ? "Повторить" : "Retry"}</Button>}>
    {ru ? "Не удалось загрузить сводку графов." : "The graph overview could not be loaded."}
  </Notice>;

  // One line over the cards (rule: tiles on top are filters, and these figures filter nothing).
  const figure = (value: number | undefined) => <span className="font-semibold text-ink tabular-nums">{value ?? "—"}</span>;
  return <section aria-label={ru ? "Обзор моих графов" : "My graph overview"} aria-busy={!data}>
    <p className="text-sm text-ink-soft">
      {ru ? "Мои графы" : "My graphs"}: {figure(data?.total)} · {ru ? "обновлены за 7 дней" : "updated in 7 days"}: {figure(data?.recent)}
      {data?.latest ? <> · {ru ? "последнее изменение" : "most recently updated"}:{" "}
        <a className="link font-semibold text-ink" href={withGraphReturn(
          href(`/cases/${data.latest.id}?version=${data.latest.current_version}#case-graph`, lang), search)}>{data.latest.title}</a>
        {" "}({ru ? "версия" : "version"} {data.latest.current_version},{" "}
        <time dateTime={data.latest.updated_at}>{fmtDateTime(data.latest.updated_at, lang)} UTC</time>)
      </> : data && <> · {ru ? "сохранённых графов пока нет" : "no saved graphs yet"}</>}
    </p>
  </section>;
}

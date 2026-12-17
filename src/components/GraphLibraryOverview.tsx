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

  return <section aria-label={ru ? "Обзор моих графов" : "My graph overview"} aria-busy={!data}
    className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-rule bg-rule md:grid-cols-[1fr_1fr_2fr]">
    <dl className="bg-surface p-3 sm:p-4">
      <dt className="text-sm text-ink-soft">{ru ? "Мои графы" : "My graphs"}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{data?.total ?? "—"}</dd>
    </dl>
    <dl className="bg-surface p-3 sm:p-4">
      <dt className="text-sm text-ink-soft">{ru ? "Обновлены за 7 дней" : "Updated in 7 days"}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{data?.recent ?? "—"}</dd>
    </dl>
    <div className="col-span-2 min-w-0 bg-surface p-3 sm:p-4 md:col-span-1">
      <p className="text-sm text-ink-soft">{ru ? "Последнее изменение" : "Most recently updated"}</p>
      {data?.latest ? <>
        <a className="link inline-flex min-h-11 items-center font-semibold wrap-anywhere" href={withGraphReturn(
          href(`/cases/${data.latest.id}?version=${data.latest.current_version}#case-graph`, lang), search)}>
          {data.latest.title}
        </a>
        <p className="text-xs text-ink-soft">{ru ? "Версия" : "Version"} {data.latest.current_version} ·{" "}
          <time dateTime={data.latest.updated_at}>{fmtDateTime(data.latest.updated_at, lang)} UTC</time>
        </p>
      </> : <p className="text-sm">{data ? (ru ? "Сохранённых графов пока нет." : "No saved graphs yet.") : "—"}</p>}
    </div>
  </section>;
}

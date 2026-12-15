"use client";

import { RuleTaskInbox } from "./RuleTaskInbox";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { useBrowserSession } from "@/lib/storage/use-session";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { caseReviewStatusText, reviewGraphAnchor } from "@/lib/cases/review";
import { reviewDetailPath, reviewListOrigin, reviewInboxLabels, reviewInboxPath, reviewInboxQuery, reviewInboxStatuses, type ReviewInboxEntry, type ReviewInboxFilter } from "@/lib/cases/review-inbox";

const button = "inline-flex min-h-10 items-center rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand";
const field = "mt-1 block w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm";

export function CaseReviewInbox({ filter, lang, url, publicKey, graphs = false }: {
  filter: ReviewInboxFilter; lang: Lang; url: string; publicKey: string; graphs?: boolean;
}) {
  const session = useBrowserSession(url, publicKey);
  const ru = lang === "ru";
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    const query = new URLSearchParams({ next: href(reviewInboxPath(filter, graphs), lang) });
    return <Link className={button} href={`${href("/account", lang)}?${query}`}>{ru ? "Войти через кабинет" : "Sign in through your account"}</Link>;
  }
  return <div className="space-y-4">
    {!graphs && <RuleTaskInbox key={session.user.id} token={session.access_token} owner={session.user.id} lang={lang} />}
    <Inbox key={`${session.user.id}:${reviewInboxPath(filter, graphs)}`} filter={filter} lang={lang} token={session.access_token} graphs={graphs} />
  </div>;
}

function Inbox({ filter, lang, token, graphs }: { filter: ReviewInboxFilter; lang: Lang; token: string; graphs: boolean }) {
  const ru = lang === "ru";
  const router = useRouter();
  const [fields, setFields] = useState({ status: filter.status, q: filter.q });
  const [data, setData] = useState<{ entries: ReviewInboxEntry[]; more: boolean }>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const query = reviewInboxQuery(filter);
  const defaultStatus = graphs ? "all" : "pending";
  const base = href(reviewInboxPath({ status: defaultStatus, q: "", page: 0 }, graphs), lang);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/case-review/inbox?${query}`, {
      cache: "no-store", headers: { Authorization: `Bearer ${token}` }, signal: controller.signal,
    }).then(async response => {
      if (!response.ok) throw new Error("unavailable");
      const result = await response.json();
      if (!controller.signal.aborted) { setData(result); setFailed(false); }
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt, query, token]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const next = { status: fields.status, q: fields.q.trim(), page: 0 };
    if (reviewInboxQuery(next) === query) {
      setData(undefined);
      setFailed(false);
      setAttempt(value => value + 1);
    } else router.push(href(reviewInboxPath(next, graphs), lang));
  }

  const prev = href(reviewInboxPath({ ...filter, page: filter.page - 1 }, graphs), lang);
  const next = href(reviewInboxPath({ ...filter, page: filter.page + 1 }, graphs), lang);
  return <div className="space-y-4">
    <form className="glass flex flex-wrap items-end gap-3 rounded-xl p-4" onSubmit={submit}>
      <label className="min-w-0 flex-1 basis-56 text-sm">{ru ? "Название кейса" : "Case title"}
        <input type="search" className={field} value={fields.q} maxLength={100} onChange={event => setFields({ ...fields, q: event.target.value })} />
      </label>
      <label className="w-full text-sm sm:w-52">{ru ? "Статус" : "Status"}
        <select className={field} value={fields.status} onChange={event => setFields({ ...fields, status: event.target.value as ReviewInboxFilter["status"] })}>
          {reviewInboxStatuses.map(status => <option value={status} key={status}>{reviewInboxLabels[status][lang]}</option>)}
        </select>
      </label>
      <button className={`${button} bg-brand font-semibold text-brand-ink`}>{ru ? "Применить" : "Apply"}</button>
      {(filter.status !== defaultStatus || filter.q || filter.page > 0) && <Link className={button} href={base}>{ru ? "Сбросить" : "Reset"}</Link>}
    </form>
    {failed ? <p role="alert">{ru ? "Не удалось загрузить рецензии. Попробуйте ещё раз." : "Could not load reviews. Please try again."}</p>
      : !data ? <p role="status">{ru ? "Загружаем рецензии…" : "Loading reviews…"}</p>
        : data.entries.length === 0 ? <p role="status" className="glass rounded-xl p-4 text-sm">
          {filter.status === "pending" && !filter.q && filter.page === 0
            ? (ru ? "Рецензий на рассмотрении нет." : "There are no pending reviews.")
            : graphs && filter.status === "all" && !filter.q && filter.page === 0
              ? (ru ? "Вам пока не назначили рецензии." : "No reviews have been assigned to you.")
              : (ru ? "Рецензий по этим условиям нет." : "No reviews match these filters.")}
        </p> : <ul className="glass divide-y divide-rule rounded-xl px-4" aria-label={ru ? "Назначенные рецензии" : "Assigned reviews"}>
          {data.entries.map(entry => <li key={entry.id} className="flex flex-wrap items-start justify-between gap-3 py-4">
            <div className="min-w-0 space-y-1">
              <Link className="break-words font-semibold text-brand underline" href={href(reviewDetailPath(entry.id, reviewListOrigin(filter, graphs), graphs ? `#${reviewGraphAnchor}` : ""), lang)}>{entry.title}</Link>
              <p className="text-sm">{ru ? "Версия" : "Version"} {entry.case_version} · {caseReviewStatusText[entry.status][lang]}
                {entry.chains.length > 0 && ` · ${entry.chains.map(chain => chain === "tron" ? "TRON" : "BTC").join(", ")}`}</p>
            </div>
            <p className="text-xs text-ink-soft">
              {entry.decided_at ? (ru ? "Решение" : "Decision") : (ru ? "Назначено" : "Assigned")} · {fmtDateTime(entry.decided_at ?? entry.created_at, lang)} UTC
            </p>
          </li>)}
        </ul>}
    {!failed && data && (filter.page > 0 || data.more) && <nav aria-label={ru ? "Страницы рецензий" : "Review pages"} className="flex flex-wrap items-center gap-2">
      {filter.page > 0 && <Link className={button} href={prev}>{ru ? "Назад" : "Previous"}</Link>}
      <span className="px-1 text-sm">{ru ? "Страница" : "Page"} {filter.page + 1}</span>
      {data.more && <Link className={button} href={next}>{ru ? "Далее" : "Next"}</Link>}
    </nav>}
  </div>;
}

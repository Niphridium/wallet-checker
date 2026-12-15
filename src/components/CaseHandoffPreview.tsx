"use client";

import { useEffect, useMemo, useState } from "react";
import { useBrowserSession } from "@/lib/storage/use-session";
import { handoffFilename, handoffFormats, handoffPresentation, type CaseHandoff, type HandoffFormat } from "@/lib/cases/handoff";
import { caseEvidencePath } from "@/lib/cases/evidence";
import { href, type Lang } from "@/lib/i18n";

const button = "inline-flex min-h-10 items-center rounded-lg border border-rule px-3 py-2 text-sm hover:border-brand disabled:opacity-50";

export function CaseHandoffPreview({ id, lang, url, publicKey }: { id: string; lang: Lang; url: string; publicKey: string }) {
  const session = useBrowserSession(url, publicKey);
  const ru = lang === "ru";
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    const query = new URLSearchParams({ next: href(`/review/case/handoff?id=${id}`, lang) });
    return <a className={button} href={`${href("/account", lang)}?${query}`}>{ru ? "Войти через кабинет" : "Sign in through your account"}</a>;
  }
  return <Preview key={`${session.user.id}:${id}`} id={id} lang={lang} token={session.access_token} />;
}

function Preview({ id, lang, token }: { id: string; lang: Lang; token: string }) {
  const ru = lang === "ru";
  const path = `/api/case-review/${id}/handoff`;
  const [draft, setDraft] = useState<CaseHandoff>();
  const [failed, setFailed] = useState<"missing" | "approval" | "unavailable">();
  const [loading, setLoading] = useState<HandoffFormat>();
  const [downloadFailed, setDownloadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const view = useMemo(() => draft && handoffPresentation(draft, lang), [draft, lang]);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(path, { cache: "no-store", headers: { Authorization: `Bearer ${token}` }, signal: controller.signal })
      .then(async response => {
        if (controller.signal.aborted) return;
        if (response.status === 409) { setFailed("approval"); return; }
        if (response.status === 404) { setFailed("missing"); return; }
        if (!response.ok) throw new Error("unavailable");
        const body = await response.json();
        if (!controller.signal.aborted) { setDraft(body); setFailed(undefined); }
      }).catch(() => { if (!controller.signal.aborted) setFailed("unavailable"); });
    return () => controller.abort();
  }, [attempt, path, token]);

  async function download(format: HandoffFormat) {
    if (!draft || loading) return;
    setLoading(format); setDownloadFailed(false);
    try {
      const params = new URLSearchParams({ format, lang });
      const response = await fetch(`${path}?${params}`, { cache: "no-store", headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error("unavailable");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = handoffFilename(draft.caseId, draft.approval.version, format);
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setDownloadFailed(true); }
    finally { setLoading(undefined); }
  }

  if (failed) return <div className="space-y-3">
    <p role="alert">{failed === "approval" ? (ru ? "Для черновика требуется одобрение рецензента." : "Reviewer approval is required for this draft.")
      : failed === "missing" ? (ru ? "Черновик недоступен для этого аккаунта." : "The draft is unavailable for this account.")
        : (ru ? "Не удалось загрузить черновик." : "Could not load the draft.")}</p>
    {failed === "unavailable" && <button type="button" className={button} onClick={() => {
      setFailed(undefined); setAttempt(value => value + 1);
    }}>{ru ? "Загрузить снова" : "Load again"}</button>}
  </div>;
  if (!draft || !view) return <p role="status">{ru ? "Загружаем черновик…" : "Loading the draft…"}</p>;
  return <div className="space-y-4">
    <a className="text-sm text-brand underline" href={href(`/cases/${draft.caseId}?version=${draft.approval.version}#case-conclusion`, lang)}>
      {ru ? "К одобренной версии кейса" : "Back to the approved case version"}
    </a>
    <article className="glass min-w-0 space-y-5 rounded-xl p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words text-xl font-semibold">{draft.title}</h2>
          <p className="mt-1 text-sm text-ink-soft">{view.version}</p>
        </div>
        <div className="flex flex-wrap gap-2" aria-label={ru ? "Скачать черновик" : "Download draft"}>
          {handoffFormats.map(format => <button className={button} key={format} type="button" onClick={() => void download(format)} disabled={Boolean(loading)}>
            {format === "md" ? "Markdown" : format.toUpperCase()}{loading === format && "…"}
          </button>)}
        </div>
      </div>
      {downloadFailed && <p role="alert" className="text-warn">{ru ? "Не удалось скачать черновик. Попробуйте ещё раз." : "Could not download the draft. Try again."}</p>}
      <section className="space-y-2">
        <h3 className="font-semibold">{view.copy.conclusion}</h3>
        <p className="whitespace-pre-wrap break-words text-sm">{draft.conclusion}</p>
      </section>
      <section className="space-y-2">
        <h3 className="font-semibold">{view.copy.approval}</h3>
        <p className="text-sm text-ink-soft">{view.approvedAt}</p>
        <p className="whitespace-pre-wrap break-words text-sm">{draft.approval.note}</p>
        {view.accessRevoked && <p className="text-sm text-ink-soft">{view.accessRevoked}</p>}
      </section>
      <section className="space-y-2">
        <h3 className="font-semibold">{view.copy.evidence}</h3>
        {view.evidence.map(item => <details key={item.reference} className="rounded-lg border border-rule p-3 text-sm">
          <summary className="cursor-pointer font-medium">{item.title}</summary>
          <div className="mt-2 space-y-2">
            <p className="break-all font-mono text-xs">{item.addresses}</p>
            <p className="text-ink-soft">{item.at}</p>
            <a className="text-brand underline" href={href(caseEvidencePath(draft.caseId, draft.evidenceVersion, item.reference), lang)}>{view.copy.source} {item.reference}</a>
            {item.risk && <p>{item.risk}</p>}
            <p className="text-ink-soft">{item.coverage}</p>
            {item.transfers.map(tx => <div key={tx.key} className="space-y-1 border-t border-rule pt-2">
              <p className="break-all font-mono text-xs">{tx.addresses}</p>
              <p>{tx.amount}{tx.at && ` · ${tx.at}`}</p>
              <a className="break-all text-brand underline" href={tx.url} target="_blank" rel="noreferrer">{tx.hash}</a>
            </div>)}
          </div>
        </details>)}
      </section>
    </article>
  </div>;
}

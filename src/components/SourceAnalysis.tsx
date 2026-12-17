"use client";

import { useEffect, useState } from "react";
import Form from "next/form";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { fmtDateTime, href, type Lang } from "@/lib/i18n";
import { fundSourcePath, sourceLocation, type SourceLocation, type SnapshotMode } from "@/lib/reports/fund-source-location";
import type { SavedRiskSummary } from "@/lib/reports/saved-risk";
import { useBrowserSession } from "@/lib/storage/use-session";
import { ReadRiskSnapshot } from "./SavedRiskReports";
import { ownerFetch } from "@/lib/api/client";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Input, Select, Field } from "@/components/ui/Field";
import { SignInPrompt } from "@/components/ui/EmptyState";

export function SourceAnalysis({ url, publicKey, lang, mode }: { url: string; publicKey: string; lang: Lang; mode: SnapshotMode }) {
  const session = useBrowserSession(url, publicKey);
  const params = sourceLocation(useSearchParams());
  const location = { ...params, chain: mode === "coinjoin" ? "bitcoin" as const : params.chain, mode };
  const ru = lang === "ru";
  if (session === undefined) return <p role="status">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) {
    return <SignInPrompt lang={lang} next={fundSourcePath(location)} what={ru ? "Сохранённые отчёты" : "Saved reports"} />;
  }
  const key = session.user.id + fundSourcePath(location);
  if (location.report) return <ReadRiskSnapshot key={key} id={location.report} token={session.access_token} lang={lang}
    mode={mode} sourcesBack={href(fundSourcePath({ ...location, report: undefined }), lang)} />;
  return <div className="space-y-4">
    <Form key={key} action={href(fundSourcePath({ chain: "tron", address: "", page: 0, mode }), lang)} className="rounded-md border border-rule bg-surface grid gap-3 p-5 text-sm sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-end">
      <Field label={ru ? "Сеть" : "Network"}><Select className="w-full" name="chain" defaultValue={location.chain}>
        {mode !== "coinjoin" && <option value="tron">TRON</option>}<option value="bitcoin">Bitcoin</option>
      </Select></Field>
      <Field label={ru ? "Адрес" : "Address"} required>
        <Input mono className="w-full" name="address" defaultValue={location.address} maxLength={100} spellCheck={false} autoComplete="off" /></Field>
      <Button type="submit" size="sm">{ru ? "Найти отчёты" : "Find reports"}</Button>
    </Form>
    {location.address && <SourceMatches key={key} location={location} token={session.access_token} lang={lang} />}
  </div>;
}

function SourceMatches({ location, token, lang }: { location: SourceLocation; token: string; lang: Lang }) {
  const { chain, address, page } = location;
  const ru = lang === "ru";
  const [data, setData] = useState<{ reports: SavedRiskSummary[]; more: boolean }>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ kind: "address", chain, q: address, direction: "all", page: String(page) });
    void ownerFetch(`/api/risk-reports?${params}`, token, { signal: controller.signal })
      .then(async response => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error);
        if (!controller.signal.aborted) setData(body);
      }).catch(failure => {
        if (!controller.signal.aborted) setError(failure instanceof Error && failure.message === "invalid_address" ? "address" : "storage");
      });
    return () => controller.abort();
  }, [token, chain, address, page, attempt]);
  if (error) return <div role="alert" className="space-y-2 text-sm">
    <p>{error === "address" ? (ru ? "Проверьте адрес и выбранную сеть." : "Check the address and selected network.")
      : (ru ? "Не удалось загрузить сохранённые отчёты." : "Could not load saved reports.")}</p>
    {error !== "address" && <Button size="sm" onClick={() => { setError(""); setAttempt(n => n + 1); }}>{ru ? "Повторить" : "Retry"}</Button>}
  </div>;
  if (!data) return <p role="status">{ru ? "Ищем сохранённые отчёты…" : "Finding saved reports…"}</p>;
  return <section className="rounded-md border border-rule bg-surface space-y-3 p-5">
    <h2 className="text-lg font-semibold">{ru ? "Сохранённые отчёты" : "Saved reports"}</h2>
    {!data.reports.length && <p>{page > 0 ? (ru ? "На этой странице отчётов нет." : "No reports on this page.")
      : (ru ? "Сохранённых отчётов по этому адресу нет. Сначала проверьте адрес и сохраните отчёт." : "There are no saved reports for this address. Check the address and save a report first.")}</p>}
    {!data.reports.length && page === 0 && <Link className="link inline-flex min-h-11 items-center text-sm"
      href={href("/analysis/wallet?" + new URLSearchParams({ address }), lang)}>
      {ru ? "Открыть форму проверки" : "Open wallet check form"}
    </Link>}
    <ul className="divide-y divide-rule">{data.reports.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
      <div className="min-w-0"><p>{fmtDateTime(row.generated_at, lang)} UTC</p>
        <p className="text-sm text-ink-soft">{row.complete === true ? (ru ? "Завершена в пределах охвата" : "Complete within scope")
          : row.complete === false ? (ru ? "Частичный охват проверки" : "Partial check coverage") : (ru ? "Охват не указан" : "Coverage unrecorded")}</p>
        <code className="break-all text-xs text-ink-soft">{row.id}</code></div>
      <ButtonLink size="sm" href={href(fundSourcePath({ ...location, report: row.id }), lang)}>{location.mode === "coinjoin" ? (ru ? "Посмотреть признаки" : "Review patterns") : location.mode === "fund-destinations" ? (ru ? "Открыть списания" : "View outflows") : (ru ? "Открыть поступления" : "View inflows")}</ButtonLink>
    </li>)}</ul>
    {(page > 0 || data.more) && <nav className="flex gap-3">
      {page > 0 && <ButtonLink size="sm" href={href(fundSourcePath({ ...location, page: page - 1 }), lang)}>{ru ? "Назад" : "Previous"}</ButtonLink>}
      {data.more && <ButtonLink size="sm" href={href(fundSourcePath({ ...location, page: page + 1 }), lang)}>{ru ? "Далее" : "Next"}</ButtonLink>}
    </nav>}
  </section>;
}

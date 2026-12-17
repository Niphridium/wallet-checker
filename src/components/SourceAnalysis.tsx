"use client";

import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import Form from "next/form";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { href, type Lang } from "@/lib/i18n";
import { fundSourcePath, sourceLocation, type SourceLocation, type SnapshotMode } from "@/lib/reports/fund-source-location";
import type { SavedRiskSummary } from "@/lib/reports/saved-risk";
import type { Chain } from "@/lib/risk/types";
import { useBrowserSession } from "@/lib/storage/use-session";
import { ReadRiskSnapshot, SavedReportRow } from "./SavedRiskReports";
import { ownerFetch } from "@/lib/api/client";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Input, Field } from "@/components/ui/Field";
import { SignInPrompt } from "@/components/ui/EmptyState";
import { Notice } from "@/components/ui/Notice";
import { Panel } from "@/components/ui/Panel";
import { Tabs } from "@/components/ui/Tabs";
import { Choice, NETWORK_CHOICES } from "@/programs/graph/Choice";

/**
 * Отчёты → «Разборы» (раскладка 17.12): одна страница на три разбора сохранённого отчёта. Выбор «Источники средств · Куда ушли ·
 * CoinJoin» — ссылки в виде сегментов внутри формы: они сохраняют адрес и открытый отчёт; ниже — адрес, его сохранённые отчёты и
 * сам разбор.
 */
const ANALYSES = [
  { mode: "fund-sources", ru: "Источники средств", en: "Where funds came from" },
  { mode: "fund-destinations", ru: "Куда ушли", en: "Where funds went" },
  { mode: "coinjoin", ru: "CoinJoin", en: "CoinJoin" },
] as const;

export function SourceAnalysis({ url, publicKey, lang, mode }: { url: string; publicKey: string; lang: Lang; mode: SnapshotMode }) {
  const session = useBrowserSession(url, publicKey);
  const params = sourceLocation(useSearchParams());
  const location = { ...params, chain: mode === "coinjoin" ? "bitcoin" as const : params.chain, mode };
  const ru = lang === "ru";
  if (session === undefined) return <p role="status" className="text-ink-soft">{ru ? "Проверяем вход…" : "Checking your session…"}</p>;
  if (!session) return <SignInPrompt lang={lang} next={fundSourcePath(location)} what={ru ? "Сохранённые отчёты" : "Saved reports"} />;
  const key = session.user.id + fundSourcePath(location);
  // CoinJoin reads Bitcoin reports only: a TRON report stays behind when the choice moves there.
  const choices = ANALYSES.map(item => ({ id: item.mode, label: item[lang], href: href(fundSourcePath({ ...params, mode: item.mode, page: 0,
    chain: item.mode === "coinjoin" ? "bitcoin" : params.chain, report: item.mode === "coinjoin" && params.chain !== "bitcoin" ? undefined : params.report }), lang) }));
  return <div className="space-y-6">
    <Panel as="section" title={ru ? "Разбор сохранённого отчёта" : "Review of a saved report"} titleId="analysis-choice">
      <div className="space-y-4">
        <AnalysisChoice mode={mode} items={choices} label={ru ? "Что показать" : "What to show"} />
        {!location.report && <AnalysisForm key={key} location={location} lang={lang} />}
      </div>
    </Panel>
    {location.report ? <ReadRiskSnapshot key={key} id={location.report} token={session.access_token} lang={lang}
      mode={mode} sourcesBack={href(fundSourcePath({ ...location, report: undefined }), lang)} />
      : location.address && <SourceMatches key={key} location={location} token={session.access_token} lang={lang} />}
  </div>;
}

/** The choice of the analysis. A phone's track is narrower than the three names, so the open one is scrolled into view. */
function AnalysisChoice({ mode, items, label }: { mode: SnapshotMode; items: { id: string; label: string; href: string }[]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [mode]);
  return <div ref={box} className="space-y-2">
    <p className="text-sm font-medium">{label}</p>
    <Tabs label={label} current={mode} items={items} />
  </div>;
}

/** The address of the analysis: the network (Bitcoin only for CoinJoin) and the address, sent as a plain form to this page. */
function AnalysisForm({ location, lang }: { location: SourceLocation & { mode: SnapshotMode }; lang: Lang }) {
  const ru = lang === "ru";
  const [chain, setChain] = useState<Chain>(location.chain);
  const coinjoin = location.mode === "coinjoin";
  return <Form action={href(`/analysis/${location.mode}`, lang)} className="space-y-4 border-t border-rule pt-4">
    {coinjoin ? <p className="type-small text-ink-soft"><input type="hidden" name="chain" value="bitcoin" />
      {ru ? "Сеть — Bitcoin: признаки CoinJoin ищем только в Bitcoin." : "Network: Bitcoin. CoinJoin patterns are Bitcoin only."}</p>
      : <Choice name="chain" label={ru ? "Сеть" : "Network"} value={chain} options={NETWORK_CHOICES} onChange={setChain} />}
    <Field label={ru ? "Адрес" : "Address"} required>
      <Input mono name="address" defaultValue={location.address} maxLength={100} spellCheck={false} autoComplete="off"
        placeholder={coinjoin || chain === "bitcoin" ? "bc1… / 1… / 3…" : "T…"} />
    </Field>
    <Button type="submit" variant="primary" className="max-sm:w-full">{ru ? "Найти отчёты" : "Find reports"}</Button>
  </Form>;
}

function SourceMatches({ location, token, lang }: { location: SourceLocation & { mode: SnapshotMode }; token: string; lang: Lang }) {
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
  if (error) return <Notice kind={error === "address" ? "warn" : "error"} live action={error !== "address"
    ? <Button size="sm" onClick={() => { setError(""); setAttempt(n => n + 1); }}>{ru ? "Повторить" : "Retry"}</Button> : undefined}>
    {error === "address" ? (ru ? "Проверьте адрес и выбранную сеть." : "Check the address and selected network.")
      : (ru ? "Не удалось загрузить сохранённые отчёты." : "Could not load saved reports.")}</Notice>;
  if (!data) return <p role="status" className="text-ink-soft">{ru ? "Ищем сохранённые отчёты…" : "Finding saved reports…"}</p>;
  const open = location.mode === "coinjoin" ? (ru ? "Признаки" : "Patterns") : location.mode === "fund-destinations" ? (ru ? "Списания" : "Outflows") : (ru ? "Поступления" : "Inflows");
  return <Panel as="section" title={ru ? "Сохранённые отчёты адреса" : "Saved reports of the address"} titleId="analysis-reports">
    <p className="font-mono text-sm break-all text-ink-soft" translate="no">{address}</p>
    {data.reports.length ? <ul className="divide-y divide-rule">{data.reports.map(row => <SavedReportRow key={row.id} report={row} lang={lang} showAddress={false}
      action={<ButtonLink variant="quiet" size="sm" href={href(fundSourcePath({ ...location, report: row.id }), lang)}>{open}<ChevronRight aria-hidden className="-ml-1.5 size-4" /></ButtonLink>} />)}</ul>
      : <div className="space-y-1 pt-3">
        <p>{page > 0 ? (ru ? "На этой странице отчётов нет." : "No reports on this page.")
          : (ru ? "Сохранённых отчётов по этому адресу нет. Сначала проверьте адрес и сохраните отчёт." : "There are no saved reports for this address. Check the address and save a report first.")}</p>
        {page === 0 && <Link className="link inline-flex tap items-center text-sm font-medium" href={href("/analysis/wallet?" + new URLSearchParams({ address }), lang)}>
          {ru ? "Проверить адрес" : "Check the address"}</Link>}
      </div>}
    {(page > 0 || data.more) && <nav aria-label={ru ? "Страницы" : "Pages"} className="mt-3 flex gap-2">
      {page > 0 && <ButtonLink size="sm" href={href(fundSourcePath({ ...location, page: page - 1 }), lang)}>{ru ? "Назад" : "Previous"}</ButtonLink>}
      {data.more && <ButtonLink size="sm" href={href(fundSourcePath({ ...location, page: page + 1 }), lang)}>{ru ? "Далее" : "Next"}</ButtonLink>}
    </nav>}
  </Panel>;
}

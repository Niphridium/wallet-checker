import { validateAddress } from "@/lib/chains/address";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { graphCopySource } from "@/lib/cases/graph-import";
import { CasesWorkspace } from "@/components/CasesWorkspace";
import { CaseReviewInbox } from "@/components/CaseReviewInbox";
import { href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { parseCaseReportSource, parseGraphLibraryFocus } from "@/lib/cases/server";
import { parseThreadId } from "@/lib/cases/assistant-location";
import { readGraphSearch } from "@/lib/cases/graph-library";
import { reviewGraphFilter } from "@/lib/cases/review-inbox";

type PageProps = {
  graphLibrary?: boolean;
  detail?: boolean;
  newGraph?: boolean;
  params: Promise<{ lang: string; id?: string }>;
  searchParams: Promise<{
    checkId?: string | string[]; reportId?: string | string[]; version?: string | string[]; trace?: string | string[]; thread?: string | string[];
    copy?: string | string[]; import?: string | string[]; address?: string | string[]; tx?: string | string[]; node?: string | string[];
    scope?: string | string[]; from?: string | string[]; mode?: string | string[]; q?: string | string[]; status?: string | string[]; page?: string | string[];
  }>;
};

export function CasesPage(props: PageProps) {
  return (
    <main className={`mx-auto w-full flex-1 px-4 py-6 sm:px-7 ${props.detail ? "max-w-[1600px]" : "max-w-6xl"}`}>
      <Suspense>
        <CasesContent {...props} />
      </Suspense>
    </main>
  );
}

async function CasesContent({ params, searchParams, graphLibrary, detail, newGraph }: PageProps) {
  const lang = await langFrom(params);
  const { id } = await params;
  const query = await searchParams;
  const { checkId, reportId, version, trace, import: importFile, address, tx, node } = query;
  const reviewGraphs = graphLibrary && query.scope === "review";
  const copyFrom = newGraph ? graphCopySource(query.copy, version) : undefined;
  if (newGraph && query.copy !== undefined && !copyFrom) notFound();
  const importGraph = newGraph && !copyFrom && importFile === "1";
  const source = importGraph || copyFrom ? undefined : parseCaseReportSource(checkId, reportId);
  const initial = newGraph && !source && !copyFrom && !importGraph && typeof address === "string" && address.length <= 100
    ? await validateAddress(address) : undefined;
  const fromReport = !detail && !graphLibrary ? source : undefined;
  const ru = lang === "ru";
  const title = graphLibrary ? (ru ? "Графы расследований" : "Investigation graphs")
    : newGraph ? (importGraph ? (ru ? "Импорт графа" : "Import graph") : (ru ? "Новый граф" : "New graph"))
    : fromReport ? (ru ? "Добавить отчёт в кейс" : "Add report to a case")
    : (ru ? "Расследования" : "Investigations");
  const selectedVersion = typeof version === "string" && /^[1-9][0-9]{0,9}$/.test(version) && Number(version) <= 2_147_483_647 ? Number(version) : undefined;
  const focus = id && selectedVersion ? await parseGraphLibraryFocus(address, tx, node) : undefined;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  return (
    <>
      {fromReport && <a className="mb-3 inline-block text-sm text-brand underline" href={href(
        fromReport.kind === "check" ? `/report/${fromReport.id}` : `/risk-reports?report=${fromReport.id}`, lang,
      )}>
        {ru ? "Вернуться к отчёту" : "Back to report"}
      </a>}
      <h1 className={detail ? "sr-only" : "mb-6 text-3xl font-semibold"}>{title}</h1>
      {graphLibrary && <nav className="mb-5 flex flex-wrap gap-2" aria-label={ru ? "Доступ к графам" : "Graph access"}>
        <Link className={`rounded-lg border border-rule px-4 py-2 text-sm ${!reviewGraphs ? "bg-brand-tint text-brand" : "hover:border-brand"}`}
          aria-current={!reviewGraphs ? "page" : undefined} href={href("/graphs", lang)}>{ru ? "Мои графы" : "My graphs"}</Link>
        <Link className={`rounded-lg border border-rule px-4 py-2 text-sm ${reviewGraphs ? "bg-brand-tint text-brand" : "hover:border-brand"}`}
          aria-current={reviewGraphs ? "page" : undefined} href={href("/graphs?scope=review", lang)}>{ru ? "На моей рецензии" : "Assigned to me"}</Link>
      </nav>}
      {url && publicKey
        ? reviewGraphs ? <CaseReviewInbox filter={reviewGraphFilter(query)} lang={lang} url={url} publicKey={publicKey} graphs />
          : <CasesWorkspace initialWallet={initial?.ok ? { chain: initial.chain, address: initial.address } : undefined} url={url} publicKey={publicKey} lang={lang} id={id} newGraph={newGraph} importGraph={importGraph} copyFrom={copyFrom}
          librarySearch={graphLibrary || query.from === "graphs" ? readGraphSearch(query) : undefined}
          graphLibrary={graphLibrary} threadId={detail && selectedVersion ? parseThreadId(query.thread) : undefined} initialVersion={selectedVersion} showInitialPath={trace === "1"} source={source} focus={focus} />
        : <p>{lang === "ru" ? "Хранилище кейсов ещё не подключено." : "Case storage is not connected yet."}</p>}
    </>
  );
}

import { validateAddress } from "@/lib/chains/address";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { graphCopySource } from "@/lib/cases/graph-import";
import { CasesWorkspace } from "@/components/CasesWorkspace";
import { OwnerOnly } from "@/components/OwnerOnly";
import { ButtonLink, buttonClass } from "@/components/ui/Button";
import { MoreMenu } from "@/components/ui/MoreMenu";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice } from "@/components/WorkspacePage";
import { href } from "@/lib/i18n";
import { langFrom } from "@/lib/i18n/params";
import { parseCaseReportSource, parseGraphLibraryFocus } from "@/lib/cases/server";
import { parseThreadId } from "@/lib/cases/assistant-location";
import { readGraphSearch, withGraphReturn } from "@/lib/cases/graph-library";
import { reportSourceQuery } from "@/lib/cases/report-source";

/** What Next gives to the four pages that show this component. */
export type CasesRouteProps = {
  params: Promise<{ lang: string; id?: string }>;
  searchParams: Promise<{
    checkId?: string | string[]; reportId?: string | string[]; version?: string | string[]; trace?: string | string[]; thread?: string | string[];
    copy?: string | string[]; import?: string | string[]; address?: string | string[]; tx?: string | string[]; node?: string | string[];
    from?: string | string[]; mode?: string | string[]; q?: string | string[]; page?: string | string[];
  }>;
};
/** Set by the page files, never by the address bar. */
type CasesPageProps = CasesRouteProps & { graphLibrary?: boolean; detail?: boolean; newGraph?: boolean };

/** Кейс и новый граф — во всю ширину (data-wide расширяет колонку WorkspaceShell); заголовок кейса рисует CasesWorkspace. */
export function CasesPage(props: CasesPageProps) {
  return (
    <div data-wide={props.detail ? "" : undefined}>
      <Suspense>
        <CasesContent {...props} />
      </Suspense>
    </div>
  );
}

async function CasesContent({ params, searchParams, graphLibrary, detail, newGraph }: CasesPageProps) {
  const lang = await langFrom(params);
  const { id } = await params;
  const query = await searchParams;
  const { checkId, reportId, version, trace, import: importFile, address, tx, node } = query;
  const copyFrom = newGraph ? graphCopySource(query.copy, version) : undefined;
  if (newGraph && query.copy !== undefined && !copyFrom) notFound();
  const importGraph = newGraph && !copyFrom && importFile === "1";
  const source = importGraph || copyFrom ? undefined : parseCaseReportSource(checkId, reportId);
  const initial = newGraph && !source && !copyFrom && !importGraph && typeof address === "string" && address.length <= 100
    ? await validateAddress(address) : undefined;
  const fromReport = !detail && !graphLibrary ? source : undefined;
  const ru = lang === "ru";
  const librarySearch = graphLibrary || query.from === "graphs" ? readGraphSearch(query) : undefined;
  const selectedVersion = typeof version === "string" && /^[1-9][0-9]{0,9}$/.test(version) && Number(version) <= 2_147_483_647 ? Number(version) : undefined;
  const focus = id && selectedVersion ? await parseGraphLibraryFocus(address, tx, node) : undefined;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  // Граф › Расследования (05-app.md): «Новое расследование» is the main button, the import from a file waits in «Ещё».
  const header = detail ? null : graphLibrary ? <PageHeader title={ru ? "Расследования" : "Investigations"}
    purpose={ru ? "Сохранённые графы: найдите нужный или начните новое расследование с адреса." : "Saved graphs: find one or start a new investigation from an address."}
    action={url && publicKey && <OwnerOnly url={url} publicKey={publicKey}>
      <ButtonLink variant="primary" href={withGraphReturn(href(`/graphs/new${source ? `?${reportSourceQuery(source)}` : ""}`, lang), librarySearch)}>{ru ? "Новое расследование" : "New investigation"}</ButtonLink>
    </OwnerOnly>}
    secondary={url && publicKey && <OwnerOnly url={url} publicKey={publicKey}>
      <MoreMenu label={ru ? "Ещё" : "More"}>
        <ButtonLink variant="quiet" href={withGraphReturn(href("/graphs/new?import=1", lang), librarySearch)}>{ru ? "Импорт из файла" : "Import from file"}</ButtonLink>
      </MoreMenu>
    </OwnerOnly>} />
    : fromReport ? <PageHeader title={ru ? "Добавить отчёт в кейс" : "Add the report to a case"}
      back={{ href: href(fromReport.kind === "check" ? `/report/${fromReport.id}` : `/risk-reports?report=${fromReport.id}`, lang), label: ru ? "К отчёту" : "Back to the report" }}
      purpose={ru ? "Выберите кейс или создайте новый: в него попадут адрес и переводы из отчёта." : "Choose a case or create one: it will get the address and transfers from the report."} />
    // Relay › Кейсы: one «Новый кейс» (a plain hash link: the list opens the window that asks the title) and the assistant.
    : <PageHeader title={ru ? "Кейсы" : "Cases"} purpose={ru ? "Кейс хранит адреса, связи, доказательства и вывод." : "A case keeps addresses, links, evidence and the conclusion."}
      action={url && publicKey && <OwnerOnly url={url} publicKey={publicKey}>
        <a href="#case-new" className={buttonClass("primary")}>{ru ? "Новый кейс" : "New case"}</a>
      </OwnerOnly>}
      secondary={url && publicKey && <OwnerOnly url={url} publicKey={publicKey}>
        <ButtonLink href={href("/assistant", lang)}>{ru ? "Спросить помощника" : "Ask the assistant"}</ButtonLink>
      </OwnerOnly>} />;
  return (
    <>
      {header}
      {url && publicKey
        ? <CasesWorkspace initialWallet={initial?.ok ? { chain: initial.chain, address: initial.address } : undefined} url={url} publicKey={publicKey} lang={lang} id={id} newGraph={newGraph} importGraph={importGraph} copyFrom={copyFrom}
          librarySearch={librarySearch}
          graphLibrary={graphLibrary} threadId={detail && selectedVersion ? parseThreadId(query.thread) : undefined} initialVersion={selectedVersion} showInitialPath={trace === "1"} source={source} focus={focus} />
        : <>{detail && <PageHeader title={newGraph ? (ru ? "Новое расследование" : "New investigation") : (ru ? "Кейс" : "Case")} />}<StorageNotice lang={lang} /></>}
    </>
  );
}

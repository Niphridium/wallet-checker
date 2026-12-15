import { reportSourceQuery, type CaseReportSource } from "@/lib/cases/report-source";
import { href, type Lang } from "@/lib/i18n";

const button = "inline-flex h-11 items-center rounded-lg border border-rule px-4 text-sm font-medium hover:border-brand";

export function ReportInvestigationLinks({ source, lang }: { source: CaseReportSource; lang: Lang }) {
  const query = reportSourceQuery(source);
  return <>
    <a className={button} href={href(`/graphs/new?${query}`, lang)}>
      {lang === "ru" ? "Открыть в графе" : "Open in graph"}
    </a>
    <a className={button} href={href(`/cases?${query}`, lang)}>
      {lang === "ru" ? "Добавить в кейс" : "Add to case"}
    </a>
  </>;
}

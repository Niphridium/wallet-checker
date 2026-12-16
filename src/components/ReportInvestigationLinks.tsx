import { reportSourceQuery, type CaseReportSource } from "@/lib/cases/report-source";
import { href, type Lang } from "@/lib/i18n";
import { buttonClass } from "@/components/ui/Button";

export function ReportInvestigationLinks({ source, lang }: { source: CaseReportSource; lang: Lang }) {
  const query = reportSourceQuery(source);
  return <>
    <a className={buttonClass("secondary", "sm")} href={href(`/graphs/new?${query}`, lang)}>
      {lang === "ru" ? "Открыть в графе" : "Open in graph"}
    </a>
    <a className={buttonClass("secondary", "sm")} href={href(`/cases?${query}`, lang)}>
      {lang === "ru" ? "Добавить в кейс" : "Add to case"}
    </a>
  </>;
}

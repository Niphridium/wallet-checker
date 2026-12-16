import type { CaseReportSource } from "@/lib/cases/report-source";
import type { Lang } from "@/lib/i18n";

export const button = "inline-flex items-center rounded-lg border border-rule px-4 py-2 text-sm hover:border-brand disabled:opacity-50";
export const primary = `${button} bg-brand text-brand-ink font-semibold`;
export const field = "mt-2 block w-full rounded-lg border border-rule bg-paper px-3 py-2";
export type SignedProps = { token: string; lang: Lang; source?: CaseReportSource };

import { graphCopyPath, graphCopySource } from "@/lib/cases/graph-import";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Account } from "@/components/Account";
import { PageHeader } from "@/components/ui/PageHeader";
import { StorageNotice } from "@/components/WorkspacePage";
import { langFrom } from "@/lib/i18n/params";
import { href, type Lang } from "@/lib/i18n";
import { validateAddress } from "@/lib/chains/address";
import { monitorAddressPath } from "@/programs/graph/radar/model";
import { TASK_STATES, taskPath } from "@/core/tasks/model";
import { INBOX_SOURCES, inboxPath } from "@/core/tasks/inbox";
import { reportSourceQuery } from "@/lib/cases/report-source";
import { parseCaseReportSource, parseGraphLibraryFocus } from "@/lib/cases/server";
import { graphLibraryFocusQuery, readGraphSearch, graphListPath, withGraphReturn } from "@/lib/cases/graph-library";
import { normalizeTransactionHash, transactionSearchQuery } from "@/lib/transactions/model";
import { assistantPath, caseVersionPath, parseThreadId, parseAssistantLocation } from "@/lib/cases/assistant-location";
import { fundSourcePath, sourceLocation } from "@/lib/reports/fund-source-location";
import { historyPath, readHistoryLocation } from "@/lib/analysis/history";
import { workspaceSearchModes, workspaceSearchPath } from "@/lib/analysis/workspace-search";
import { caseFocusHash } from "@/lib/cases/evidence";
import { Today } from "./Today";
export const instant = false;

type Props = { params: Promise<{ lang: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** The owner sees «Сегодня», a guest the sign-in; the tab names the place for both (the session is known only in the browser). */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await langFrom(params)) === "ru" ? "Рабочее место" : "Workspace" };
}

export default async function AccountPage({ params, searchParams }: Props) {
  const lang = await langFrom(params);
  const query = await searchParams;
  // An entry of a personal list opened here before «Списки» had its own page.
  const personal = z.uuid().safeParse(query.personal).data;
  if (personal) redirect(href(`/lists?entry=${personal}`, lang));
  const report = typeof query.report === "string" ? query.report : undefined;
  const next = typeof query.next === "string" ? await requestedPage(query.next, lang) : undefined;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const ru = lang === "ru";
  return url && publicKey ? <Account url={url} publicKey={publicKey} lang={lang} reportId={report} next={next}>
    <Today lang={lang} url={url} publicKey={publicKey} />
  </Account>
    : <><PageHeader title={ru ? "Вход для владельца" : "Owner sign-in"} /><StorageNotice lang={lang} /></>;
}

async function requestedPage(next: string, lang: Lang): Promise<string | undefined> {
  const [pathWithQuery, hash] = next.split("#", 2);
  const [returnPath, returnQuery] = pathWithQuery.split("?", 2);
  const reportId = /^\/(?:ru|en)\/report\/([^/]+)$/.exec(returnPath)?.[1];
  if (reportId && z.uuid().safeParse(reportId).success) return href(`/report/${reportId}`, lang);
  const caseId = /^\/(?:ru|en)\/cases\/([^/]+)$/.exec(returnPath)?.[1];
  if (caseId && z.uuid().safeParse(caseId).success) {
    const params = new URLSearchParams(returnQuery);
    const version = params.get("version");
    const search = params.get("from") === "graphs" ? readGraphSearch(Object.fromEntries(params)) : undefined;
    const trace = params.get("trace") === "1";
    if (version === null) return href(withGraphReturn(`/cases/${caseId}${trace ? "?trace=1" : ""}${caseFocusHash(`#${hash ?? ""}`)}`, search), lang);
    if (!version || !/^[1-9]\d{0,9}$/.test(version) || Number(version) > 2_147_483_647) return undefined;
    const focus = await parseGraphLibraryFocus(params.get("address") ?? undefined, params.get("tx") ?? undefined, params.get("node") ?? undefined);
    return href(withGraphReturn(`${caseVersionPath(caseId, Number(version), parseThreadId(params.get("thread")))}${trace ? "&trace=1" : ""}${focus ? `&${graphLibraryFocusQuery(focus)}` : ""}${caseFocusHash(`#${hash ?? ""}`)}`, search), lang);
  }
  const destination = returnPath.match(/^\/(?:ru|en)\/(entities|address-history|assistant|cases|graphs(?:\/new)?|risk-reports|analysis\/(?:history|sanctions|transaction|batch|fund-sources|fund-destinations|coinjoin)|radar|monitoring(?:\/radar)?|inbox|search|lists)$/)?.[1];
  const returnParams = new URLSearchParams(returnQuery);
  switch (destination) {
    case "assistant":
      return href(assistantPath(parseAssistantLocation(returnParams.get("case"), returnParams.get("version"), returnParams.get("thread")), returnParams.get("archived") === "1"), lang);
    case "graphs": {
      const source = parseCaseReportSource(returnParams.get("checkId") ?? undefined, returnParams.get("reportId") ?? undefined);
      return href(graphListPath(readGraphSearch(Object.fromEntries(returnParams)), source && reportSourceQuery(source)), lang);
    }
    case "entities":
    case "address-history": {
      const raw = returnParams.get("address");
      const wallet = raw && raw.length <= 100 && await validateAddress(raw);
      return href("/" + destination + (wallet && wallet.ok ? "?address=" + encodeURIComponent(wallet.address) : ""), lang);
    }
    case "monitoring/radar":
      return href("/radar", lang);
    case "analysis/sanctions":
      return href(`/${destination}`, lang);
    case "search": {
      const query = (returnParams.get("q") ?? "").trim().slice(0, 100);
      const mode = workspaceSearchModes.find(value => value === returnParams.get("mode")) ?? "auto";
      const page = /^\d{1,4}$/.test(returnParams.get("page") ?? "") ? Math.min(1000, Number(returnParams.get("page"))) : 0;
      return href(workspaceSearchPath(query, mode, page), lang);
    }
    case "inbox": {
      const task = z.uuid().safeParse(returnParams.get("task")).data;
      const signal = z.uuid().safeParse(returnParams.get("signal")).data;
      if ((returnParams.has("task") && !task) || (returnParams.has("signal") && !signal)) return undefined;
      if (task) return href(taskPath(task), lang);
      if (signal) return href(`/inbox?signal=${signal}`, lang);
      const state = TASK_STATES.find(value => value === returnParams.get("state"));
      return href(inboxPath({ state, source: INBOX_SOURCES.find(value => value === returnParams.get("source")) }), lang);
    }
    case "radar":
    case "monitoring": {
      // The radar's tab «Сигналы» became «Входящие» filtered by the radar.
      if (returnParams.get("view") === "signals") return href(inboxPath({ state: TASK_STATES.find(value => value === returnParams.get("state")), source: "radar" }), lang);
      const wallet = z.uuid().safeParse(returnParams.get("wallet")).data;
      if (wallet) return href(`/radar?wallet=${wallet}`, lang);
      const address = returnParams.get("address");
      if (address === null) return href("/radar", lang);
      const target = address.length <= 100 ? await validateAddress(address) : undefined;
      return target?.ok ? href(monitorAddressPath(target.address), lang) : undefined;
    }
    case "lists": {
      const entry = z.uuid().safeParse(returnParams.get("entry")).data;
      const address = (returnParams.get("address") ?? "").trim().slice(0, 100);
      const query = new URLSearchParams(entry ? { entry } : address ? { address } : {});
      return href(query.size ? `/lists?${query}` : "/lists", lang);
    }
    case "cases":
    case "graphs/new": {
      const search = destination === "graphs/new" && returnParams.get("from") === "graphs" ? readGraphSearch(Object.fromEntries(returnParams)) : undefined;
      if (destination === "graphs/new" && returnParams.has("copy")) {
        const origin = graphCopySource(returnParams.get("copy"), returnParams.get("version"));
        return origin ? href(withGraphReturn(graphCopyPath(origin), search), lang) : undefined;
      }
      if (destination === "graphs/new" && returnParams.get("import") === "1") return href(withGraphReturn("/graphs/new?import=1", search), lang);
      const source = parseCaseReportSource(returnParams.get("checkId"), returnParams.get("reportId"));
      if (destination === "graphs/new" && !source && returnParams.has("address")) {
        const raw = returnParams.get("address") ?? "";
        const wallet = raw.length <= 100 && await validateAddress(raw);
        if (wallet && wallet.ok) return href(withGraphReturn("/graphs/new?address=" + encodeURIComponent(wallet.address), search), lang);
      }
      if (destination === "cases" && !returnParams.has("checkId") && !returnParams.has("reportId")) return href("/cases", lang);
      return source || destination === "graphs/new" ? href(withGraphReturn(`/${destination}${source ? "?" + reportSourceQuery(source) : ""}`, search), lang) : undefined;
    }
    case "risk-reports": {
      const chain = returnParams.get("chain");
      const hash = normalizeTransactionHash(returnParams.get("tx") ?? "");
      const snapshot = z.uuid().safeParse(returnParams.get("report")).data;
      const query = new URLSearchParams(hash && (chain === "tron" || chain === "bitcoin") ? transactionSearchQuery(chain, hash) : "");
      if (snapshot) query.set("report", snapshot);
      return href(query.size ? `/risk-reports?${query}` : "/risk-reports", lang);
    }
    case "analysis/coinjoin":
    case "analysis/fund-destinations":
    case "analysis/fund-sources":
      return href(fundSourcePath({ ...sourceLocation(returnParams), mode: destination === "analysis/coinjoin" ? "coinjoin" : destination === "analysis/fund-destinations" ? "fund-destinations" : "fund-sources" }), lang);
    case "analysis/history": {
      const { kind, search } = readHistoryLocation(returnParams);
      return href(historyPath(kind, search), lang);
    }
    case "analysis/batch": {
      const batch = z.uuid().safeParse(returnParams.get("batch")).data;
      return href(batch ? `/analysis/batch?batch=${batch}` : "/analysis/batch", lang);
    }
    case "analysis/transaction": {
      const saved = z.uuid().safeParse(returnParams.get("saved")).data;
      return saved ? href(`/analysis/transaction?saved=${saved}`, lang) : undefined;
    }
  }
}

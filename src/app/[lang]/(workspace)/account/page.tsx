import { graphCopyPath, graphCopySource } from "@/lib/cases/graph-import";
import { z } from "zod";
import { Account } from "@/components/Account";
import { langFrom } from "@/lib/i18n/params";
import { href, type Lang } from "@/lib/i18n";
import { validateAddress } from "@/lib/chains/address";
import { ALERT_STATUSES, alertQueuePath, monitorAddressPath, type AlertStatus } from "@/lib/monitor/model";
import { reportSourceQuery } from "@/lib/cases/report-source";
import { parseCaseReportSource, parseGraphLibraryFocus } from "@/lib/cases/server";
import { graphLibraryFocusQuery, readGraphSearch, graphListPath, withGraphReturn } from "@/lib/cases/graph-library";
import { normalizeTransactionHash, transactionSearchQuery } from "@/lib/transactions/model";
import { assistantPath, caseVersionPath, parseThreadId, parseAssistantLocation } from "@/lib/cases/assistant-location";
import { fundSourcePath, sourceLocation } from "@/lib/reports/fund-source-location";
import { historyPath, readHistoryLocation } from "@/lib/analysis/history";
import { workspaceSearchModes, workspaceSearchPath } from "@/lib/analysis/workspace-search";
import { demoTransferIds } from "@/lib/travel-rule/demo";
import { findDemoApplication } from "@/lib/onboarding/demo-review";
import { caseFocusHash } from "@/lib/cases/evidence";
import { reviewGraphFilter, reviewInboxPath, reviewInboxSearch } from "@/lib/cases/review-inbox";
import { reviewGraphAnchor } from "@/lib/cases/review";
export const instant = false;

type Props = { params: Promise<{ lang: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function AccountPage({ params, searchParams }: Props) {
  const lang = await langFrom(params);
  const query = await searchParams;
  const alert = typeof query.alert === "string" ? query.alert : undefined;
  const personal = typeof query.personal === "string" ? query.personal : undefined;
  const report = typeof query.report === "string" ? query.report : undefined;
  const monitor = typeof query.monitor === "string" ? query.monitor : undefined;
  const next = typeof query.next === "string" ? await requestedPage(query.next, lang) : undefined;
  const alertStatus = ALERT_STATUSES.find(value => value === query.status) as AlertStatus | undefined;
  const url = process.env.SUPABASE_URL;
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const ru = lang === "ru";
  return <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-7 sm:py-8">
    <h1 className="mb-6 text-3xl font-semibold">{ru ? "Обзор" : "Overview"}</h1>
    {url && publicKey ? <Account url={url} publicKey={publicKey} lang={lang} reportId={report} personal={personal} monitor={monitor} alert={alert} alertStatus={alertStatus} next={next} />
      : <p>{ru ? "База ещё не подключена." : "Storage is not connected yet."}</p>}
  </main>;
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
  const destination = returnPath.match(/^\/(?:ru|en)\/(entities|address-history|settings\/risk|travel-rule|assistant|cases|graphs(?:\/new)?|risk-reports|analysis\/(?:history|sanctions|transaction|batch|fund-sources|fund-destinations|coinjoin)|radar|monitoring(?:\/(?:alerts|radar))?|search|lists|integrations|review\/case(?:\/(?:handoff|inbox))?|review\/(?:kyc|kyb)(?:\/workflow)?)$/)?.[1];
  const returnParams = new URLSearchParams(returnQuery);
  switch (destination) {
    case "travel-rule": {
      const transfer = demoTransferIds.find(id => id === returnParams.get("transfer"));
      if (!transfer) return undefined;
      const resume = z.uuid().safeParse(returnParams.get("resume")).data;
      return href(`/travel-rule?transfer=${transfer}${resume ? `&resume=${resume}` : ""}#transfer-details`, lang);
    }
    case "assistant":
      return href(assistantPath(parseAssistantLocation(returnParams.get("case"), returnParams.get("version"), returnParams.get("thread")), returnParams.get("archived") === "1"), lang);
    case "graphs": {
      const source = parseCaseReportSource(returnParams.get("checkId") ?? undefined, returnParams.get("reportId") ?? undefined);
      return href(returnParams.get("scope") === "review" ? reviewInboxPath(reviewGraphFilter(Object.fromEntries(returnParams)), true) : graphListPath(readGraphSearch(Object.fromEntries(returnParams)), source && reportSourceQuery(source)), lang);
    }
    case "review/case/inbox": {
      const filter = reviewInboxSearch.safeParse(Object.fromEntries(returnParams)).data;
      return href(filter ? reviewInboxPath(filter) : "/review/case/inbox", lang);
    }
    case "review/case":
    case "review/case/handoff": {
      const review = z.uuid().safeParse(returnParams.get("id")).data;
      const focusGraph = destination === "review/case" && hash === reviewGraphAnchor;
      return review ? href(`/${destination}?id=${review}${focusGraph ? `#${reviewGraphAnchor}` : ""}`, lang) : undefined;
    }
    case "entities":
    case "address-history": {
      const raw = returnParams.get("address");
      const wallet = raw && raw.length <= 100 && await validateAddress(raw);
      return href("/" + destination + (wallet && wallet.ok ? "?address=" + encodeURIComponent(wallet.address) : ""), lang);
    }
    case "monitoring/radar":
      return href("/radar", lang);
    case "settings/risk":
    case "analysis/sanctions":
    case "integrations":
    case "review/kyc/workflow":
    case "review/kyb/workflow":
      return href(`/${destination}`, lang);
    case "review/kyc":
    case "review/kyb": {
      const kind = destination === "review/kyc" ? "kyc" : "kyb";
      const application = findDemoApplication(returnParams.get("application"), kind);
      return href(`/${destination}${application ? `?${new URLSearchParams({ application: application.id })}` : ""}`, lang);
    }
    case "search": {
      const query = (returnParams.get("q") ?? "").trim().slice(0, 100);
      const mode = workspaceSearchModes.find(value => value === returnParams.get("mode")) ?? "auto";
      const page = /^\d{1,4}$/.test(returnParams.get("page") ?? "") ? Math.min(1000, Number(returnParams.get("page"))) : 0;
      return href(workspaceSearchPath(query, mode, page), lang);
    }
    case "monitoring/alerts": {
      const alert = z.uuid().safeParse(returnParams.get("alert")).data;
      const monitor = z.uuid().safeParse(returnParams.get("monitor")).data;
      if ((returnParams.has("alert") && !alert) || (returnParams.has("monitor") && !monitor)) return undefined;
      const status = ALERT_STATUSES.find(value => value === returnParams.get("status"));
      return href(alertQueuePath(alert, monitor, status), lang);
    }
    case "radar":
    case "monitoring": {
      const wallet = z.uuid().safeParse(returnParams.get("wallet")).data;
      if (wallet) return href(`/radar?wallet=${wallet}`, lang);
      const address = returnParams.get("address");
      const target = address && address.length <= 100 ? await validateAddress(address) : undefined;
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
